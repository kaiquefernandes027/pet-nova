import { BadRequestException, Body, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { CurrentAccount, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { activity, audit, checkArea, cityDay, endInteractions, isOpen, lockPublication, must, myPath, publicPath, publicStates, requireState, setUploads, uuidParam, type Tx } from '../core/domain';
import { environment } from '../core/env';
import { Prisma, type PetType } from '../generated/prisma/client';
import { CatalogQuery, CloseDto, colors, PublicationDto, ReasonDto, SubmitDto, type PublicationData } from './publication.dto';

const neighborhoodSelect = { id: true, name: true, city: true, publicLat: true, publicLng: true } as const;
const mediaSelect = { id: true, caption: true } as const;
const publicSelect = {
  publicCode: true, type: true, status: true, species: true, name: true, sex: true, size: true, color: true, breed: true, traits: true,
  eventDate: true, description: true, behavior: true, identification: true, custodyStatus: true,
  estimatedAge: true, vaccinationStatus: true, neuterStatus: true, conditions: true, publicOwnerName: true,
  displayResolved: true, reviewDueAt: true, updatedAt: true, publishedAt: true,
  neighborhood: { select: neighborhoodSelect },
  images: { where: { status: 'READY' }, orderBy: { createdAt: 'asc' }, select: mediaSelect },
} satisfies Prisma.PublicationSelect;
type PublicRow = Prisma.PublicationGetPayload<{ select: typeof publicSelect }>;
const privateInclude = {
  neighborhood: { select: neighborhoodSelect },
  images: { where: { status: 'READY' }, orderBy: { createdAt: 'asc' }, select: mediaSelect },
  reviews: { orderBy: { createdAt: 'desc' }, take: 1, select: { reason: true, action: true } },
} satisfies Prisma.PublicationInclude;

export function publicView(row: PublicRow) {
  const { reviewDueAt, publishedAt, displayResolved, ...fields } = row;
  const status = ['ACTIVE', 'RESERVED'].includes(row.status) && reviewDueAt && reviewDueAt <= new Date() ? 'EXPIRED' : row.status;
  if (!['ACTIVE', 'RESERVED'].includes(status) && !displayResolved) {
    return { publicCode: fields.publicCode, status, type: fields.type, species: fields.species, updatedAt: fields.updatedAt,
      images: [], name: null, neighborhood: null };
  }
  return { ...fields, status };
}

function independentType(req: Request): PetType[] {
  return req.path.startsWith('/api/v1/adoptions') || req.path.startsWith('/api/v1/me/adoptions') ? ['ADOPTION'] : ['LOST', 'FOUND'];
}

function ensureType(expected: PetType[], type: PetType) {
  if (!expected.includes(type)) throw new NotFoundException();
}

function fields(input: PublicationData, isNew: boolean) {
  const adoption = input.type === 'ADOPTION';
  const today = cityDay();
  const eventDate = input.eventDate ?? (adoption ? new Date(today + 'T00:00:00Z') : null);
  if (!eventDate || eventDate.toISOString().slice(0, 10) > today) throw new BadRequestException('Informe uma data válida até hoje.');
  if (input.type === 'FOUND' && !input.custodyStatus) throw new BadRequestException('Informe a situação atual do animal encontrado.');
  if (adoption && ((isNew && !input.responsible) || !input.description || !input.estimatedAge)) {
    throw new BadRequestException('Informe a idade estimada, descreva o animal e declare a responsabilidade pela adoção.');
  }
  return {
    species: input.species, name: input.name ?? null, sex: input.sex ?? null, size: input.size ?? null,
    color: input.color, breed: input.breed ?? null, traits: input.traits, neighborhoodId: input.neighborhoodId,
    eventDate, description: input.description ?? null, behavior: input.behavior ?? null, identification: input.identification ?? null,
    custodyStatus: input.type === 'FOUND' ? input.custodyStatus : null, privateNotes: adoption ? null : input.privateNotes ?? null,
    estimatedAge: adoption ? input.estimatedAge : null, vaccinationStatus: adoption ? input.vaccinationStatus ?? 'UNKNOWN' : null,
    neuterStatus: adoption ? input.neuterStatus ?? 'UNKNOWN' : null, conditions: adoption ? input.conditions ?? null : null,
    publicOwnerName: adoption ? input.publicOwnerName ?? null : null,
  };
}

@Injectable()
export class Publications {
  constructor(private readonly db: Database) {}

  async list(query: CatalogQuery, allowed: PetType[]) {
    const types = query.type ? allowed.filter((value) => value === query.type) : allowed;
    if (!types.length) return { items: [], page: query.page, limit: query.limit, total: 0 };
    const status = query.status;
    const active = Prisma.sql`p.status IN ('ACTIVE','RESERVED') AND p."reviewDueAt" > now()`;
    const resolved = Prisma.sql`p.status IN ('REUNITED','ADOPTED','CLOSED','EXPIRED') AND p."displayResolved"`;
    const filters = [
      Prisma.sql`u.status = 'ACTIVE'`,
      Prisma.sql`p.type IN (${Prisma.join(types.map((type) => Prisma.sql`${type}::"PetType"`))})`,
      !status ? active : status === 'RESOLVED' ? resolved : ['ACTIVE', 'RESERVED'].includes(status)
        ? Prisma.sql`(${active}) AND p.status = ${status}::"PetStatus"`
        : Prisma.sql`(${resolved}) AND p.status = ${status}::"PetStatus"`,
    ];
    if (query.species) filters.push(Prisma.sql`p.species = ${query.species}::"Species"`);
    if (query.sex) filters.push(Prisma.sql`(p.sex = ${query.sex} OR p.sex IS NULL)`);
    if (query.size) filters.push(Prisma.sql`(p.size = ${query.size} OR p.size IS NULL)`);
    if (query.color) filters.push(Prisma.sql`p.color = ${query.color}`);
    if (query.neighborhoodId) filters.push(Prisma.sql`p."neighborhoodId" = ${query.neighborhoodId}::uuid`);
    if (query.from) filters.push(Prisma.sql`p."eventDate" >= ${query.from.toISOString().slice(0, 10)}::date`);
    if (query.to) filters.push(Prisma.sql`p."eventDate" <= ${query.to.toISOString().slice(0, 10)}::date`);
    const search = query.q ? Prisma.sql`websearch_to_tsquery('portuguese', unaccent(${query.q}))` : null;
    if (search && query.q) {
      const colorMatch = Object.entries(colors).filter(([, label]) => label === query.q?.toLowerCase()).map(([key]) => key);
      filters.push(colorMatch[0] ? Prisma.sql`(p."searchVector" @@ ${search} OR p.color = ${colorMatch[0]})` : Prisma.sql`p."searchVector" @@ ${search}`);
    }
    const from = Prisma.sql`FROM "Publication" p JOIN "User" u ON u.id=p."authorId" WHERE ${Prisma.join(filters, ' AND ')}`;
    const order = query.sort === 'relevance' && search ? Prisma.sql`ts_rank(p."searchVector", ${search}) DESC, p."updatedAt" DESC, p.id`
      : Prisma.sql`p."updatedAt" DESC, p.id`;
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      SELECT p.id ${from} ORDER BY ${order} LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}
    `;
    const [total] = await this.db.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count ${from}`;
    const items = await this.db.publication.findMany({ where: {
      id: { in: rows.map(({ id }) => id) }, author: { status: 'ACTIVE' },
      OR: [
        { status: { in: ['ACTIVE', 'RESERVED'] }, reviewDueAt: { gt: new Date() } },
        { status: { in: ['REUNITED', 'ADOPTED', 'CLOSED', 'EXPIRED'] }, displayResolved: true },
      ],
    }, select: { id: true, ...publicSelect } });
    const mapped = new Map(items.map(({ id, ...row }) => [id, publicView(row)]));
    return { items: rows.flatMap(({ id }) => mapped.get(id) ?? []), page: query.page, limit: query.limit, total: total.count };
  }

  async detail(code: string, allowed: PetType[]) {
    return publicView(must(await this.db.publication.findFirst({
      where: { publicCode: code.toUpperCase(), type: { in: allowed }, status: { in: publicStates }, publishedAt: { not: null }, author: { status: 'ACTIVE' } },
      select: publicSelect,
    })));
  }

  async map() {
    const rows = await this.db.publication.findMany({
      where: { type: { in: ['LOST', 'FOUND'] }, status: 'ACTIVE', reviewDueAt: { gt: new Date() }, author: { status: 'ACTIVE' } },
      orderBy: { updatedAt: 'desc' }, take: 200, select: { publicCode: true, type: true, species: true, name: true, neighborhood: { select: neighborhoodSelect } },
    });
    return { items: rows };
  }

  own(ownerId: string, types: PetType[]) {
    return this.db.publication.findMany({ where: { authorId: ownerId, type: { in: types } }, include: {
      ...privateInclude, _count: { select: { sightings: true, applications: true } },
      reunionsLost: { where: { revokedAt: null }, select: { id: true, confirmedAt: true, declaredById: true }, take: 1 },
      reunionsFound: { where: { revokedAt: null }, select: { id: true, confirmedAt: true, declaredById: true }, take: 1 },
    }, orderBy: { updatedAt: 'desc' } });
  }

  async ownOne(ownerId: string, id: string) {
    return must(await this.db.publication.findFirst({ where: { id, authorId: ownerId }, include: privateInclude }));
  }

  create(account: Account, allowed: PetType[], input: PublicationData) {
    ensureType(allowed, input.type);
    return this.db.$transaction(async (tx) => {
      await checkArea(tx, input.neighborhoodId);
      const row = await tx.publication.create({
        data: { ...fields(input, true), authorId: account.id, type: input.type, publicCode: 'PN-' + randomBytes(6).toString('hex').toUpperCase() },
        select: { id: true, publicCode: true, status: true, reviewDueAt: true, type: true },
      });
      await setUploads(tx, input.uploadIds, account.id, { publicationId: row.id });
      await activity(tx, account.id);
      return row;
    });
  }

  edit(account: Account, id: string, allowed: PetType[], input: PublicationData) {
    return this.db.$transaction(async (tx) => {
      const row = await this.ownLocked(tx, account.id, id, allowed);
      requireState(row.type === input.type, 'O tipo da publicação permanece o mesmo.');
      requireState(['DRAFT', 'REJECTED', 'IN_REVIEW', 'ACTIVE', 'EXPIRED'].includes(row.status), 'Peça a revisão ou encerre a reserva antes de editar.');
      await checkArea(tx, input.neighborhoodId);
      await setUploads(tx, input.uploadIds, account.id, { publicationId: id });
      await tx.upload.updateMany({
        where: { publicationId: id, ownerId: account.id, status: 'READY', id: { notIn: input.uploadIds } }, data: { status: 'REMOVING' },
      });
      const review = ['ACTIVE', 'IN_REVIEW'].includes(row.status);
      if (review && input.type !== 'FOUND' && !input.uploadIds.length) throw new BadRequestException('Mantenha ao menos uma foto para revisar o registro.');
      if (review) await deactivateMatches(tx, id);
      await activity(tx, account.id);
      return tx.publication.update({
        where: { id }, data: { ...fields(input, false), status: review ? 'IN_REVIEW' : 'DRAFT', submittedAt: review ? new Date() : null },
        select: { id: true, publicCode: true, status: true, type: true },
      });
    });
  }

  transition(account: Account, id: string, allowed: PetType[], action: 'submit' | 'renew' | 'close', input: SubmitDto | ReasonDto | CloseDto) {
    return this.db.$transaction(async (tx) => {
      const row = await this.ownLocked(tx, account.id, id, allowed);
      const now = new Date();
      let data: Prisma.PublicationUpdateInput;
      if (action === 'submit') {
        requireState(row.status === 'DRAFT');
        const exception = 'photoException' in input ? input.photoException : null;
        const photos = await tx.upload.count({ where: { publicationId: id, status: 'READY' } });
        if (row.type === 'ADOPTION' && !photos || row.type === 'LOST' && !photos && !exception) {
          throw new BadRequestException('Adicione uma foto. Para animal perdido, também é possível pedir análise excepcional.');
        }
        if (!photos && exception && row.type === 'LOST') await tx.publicationReview.create({ data: { publicationId: id, action: 'PHOTO_EXCEPTION', reason: exception } });
        data = { status: 'IN_REVIEW', submittedAt: now };
      } else if (action === 'renew' && 'reason' in input) {
        requireState(['ACTIVE', 'EXPIRED', 'REUNITED', 'ADOPTED', 'CLOSED', 'REJECTED', 'HIDDEN'].includes(row.status));
        if (row.status === 'ACTIVE') await deactivateMatches(tx, id);
        await tx.publicationReview.create({ data: { publicationId: id, action: 'REOPEN_REQUEST', reason: input.reason } });
        await audit(tx, account.id, 'REOPEN_REQUEST', 'PUBLICATION', id);
        data = { status: 'IN_REVIEW', submittedAt: now };
      } else if (action === 'close' && 'keepPublic' in input) {
        requireState(isOpen(row));
        await deactivateMatches(tx, id);
        await endInteractions(tx, id);
        await audit(tx, account.id, 'CLOSE', 'PUBLICATION', id);
        data = { status: 'CLOSED', displayResolved: input.keepPublic, closeReason: input.reason };
      } else throw new BadRequestException();
      await activity(tx, account.id);
      return tx.publication.update({ where: { id }, data, select: { id: true, status: true, publicCode: true } });
    });
  }

  private async ownLocked(tx: Tx, ownerId: string, id: string, allowed: PetType[]) {
    const row = await lockPublication(tx, id);
    if (row.authorId !== ownerId) throw new NotFoundException();
    ensureType(allowed, row.type);
    return row;
  }

  async share(code: string, res: Response) {
    const item = await this.detail(code, ['LOST', 'FOUND', 'ADOPTION']);
    const url = new URL(publicPath(item), environment().WEB_URL).toString();
    const title = (item.name ?? item.publicCode) + ' · Pet Nova';
    const description = item.status === 'REUNITED' ? 'Reencontro informado na comunidade.' :
      item.type === 'LOST' ? 'Ocorrência de animal perdido em Nova Andradina.' :
        item.type === 'FOUND' ? 'Ocorrência de animal encontrado em Nova Andradina.' : 'Publicação de adoção responsável em Nova Andradina.';
    const escape = (value: string) => value.replace(/[&<>"']/g, (key) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[key]!);
    const image = item.images[0] ? new URL('/api/v1/uploads/' + item.images[0].id + '/public', environment().WEB_URL).toString()
      : new URL('/icon-512.png', environment().WEB_URL).toString();
    res.type('html').send('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>' + escape(title) +
      '</title><meta property="og:title" content="' + escape(title) + '"><meta property="og:description" content="' + escape(description) +
      '"><meta property="og:image" content="' + escape(image) + '"><meta property="og:url" content="' + escape(url) +
      '"><meta http-equiv="refresh" content="0;url=' + escape(url) + '"><main><a href="' + escape(url) + '">Abrir publicação no Pet Nova</a></main></html>');
  }
}

export async function deactivateMatches(tx: Tx, id: string) {
  await tx.matchCandidate.updateMany({ where: { OR: [{ lostCaseId: id }, { foundCaseId: id }], valid: true }, data: { valid: false } });
}

@Controller()
@ApiTags('Ocorrências e adoção')
class PublicationController {
  constructor(private readonly service: Publications) {}
  @Get(['cases', 'adoptions'])
  list(@Query() query: CatalogQuery, @Req() req: Request) { return this.service.list(query, independentType(req)); }

  @Get('cases/map')
  map() { return this.service.map(); }

  @Get(['cases/:code', 'adoptions/:code', 'cases/:code/poster', 'adoptions/:code/poster'])
  detail(@Param('code') code: string, @Req() req: Request) { return this.service.detail(code, independentType(req)); }

  @Get('share/:code')
  share(@Param('code') code: string, @Res() res: Response) { return this.service.share(code, res); }

  @Get(['me/cases', 'me/adoptions'])
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  own(@CurrentAccount() user: Account, @Req() req: Request) { return this.service.own(user.id, independentType(req)); }

  @Get('me/publications/:id')
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  ownOne(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string) { return this.service.ownOne(user.id, id); }

  @Post(['cases', 'adoptions'])
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  create(@CurrentAccount() user: Account, @Body() input: PublicationDto, @Req() req: Request) { return this.service.create(user, independentType(req), input); }

  @Patch(['cases/:id', 'adoptions/:id'])
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  edit(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: PublicationDto, @Req() req: Request) {
    return this.service.edit(user, id, independentType(req), input);
  }

  @Post(['cases/:id/submit', 'adoptions/:id/submit'])
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  submit(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: SubmitDto, @Req() req: Request) {
    return this.service.transition(user, id, independentType(req), 'submit', input);
  }

  @Post(['cases/:id/renew', 'adoptions/:id/renew'])
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  renew(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: ReasonDto, @Req() req: Request) {
    return this.service.transition(user, id, independentType(req), 'renew', input);
  }

  @Post(['cases/:id/close', 'adoptions/:id/close'])
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  close(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: CloseDto, @Req() req: Request) {
    return this.service.transition(user, id, independentType(req), 'close', input);
  }
}

@Module({ controllers: [PublicationController], providers: [Publications] })
export class PublicationsModule {}

