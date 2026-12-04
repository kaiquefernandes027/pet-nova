import { BadRequestException, Body, Controller, Get, Module, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentAccount, Roles, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { audit, endInteractions, lockPublication, lockUsers, must, notify, requireState, uuidParam } from '../core/domain';
import { text } from '../core/http';
import { recalculateMatches } from './matching';
import { defaultRules } from './matching.rules';
import { deactivateMatches } from './publications';

const reason = text(5, 1000);
class UserDto extends createZodDto(z.strictObject({
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(), moderator: z.boolean().optional(), reason,
}).refine((data) => !!data.status || data.moderator !== undefined)) {}
class PrivacyDto extends createZodDto(z.strictObject({ status: z.enum(['FULFILLED', 'DENIED']), resolution: text(8, 2000) })) {}
class AreaDto extends createZodDto(z.strictObject({
  name: text(2, 100), publicLat: z.number().min(-22.8).max(-21.8), publicLng: z.number().min(-54).max(-52.8), active: z.boolean().default(true),
})) {}
class GuidanceDto extends createZodDto(z.strictObject({
  title: text(3, 140), url: z.url({ protocol: /^https$/ }).max(1000).refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password;
  }), verified: z.literal(true), active: z.boolean().default(true),
})) {}
const percent = z.number().int().min(0).max(100);
class SettingsDto extends createZodDto(z.strictObject({
  reviewDays: z.number().int().min(1).max(365), adoptionDays: z.number().int().min(1).max(365), reserveDays: z.number().int().min(1).max(60),
  minimumScore: percent, minimumCoverage: percent, areaWeight: percent, dateWeight: percent, colorWeight: percent, sizeWeight: percent, sexWeight: percent, traitsWeight: percent,
}).refine((item) => item.reserveDays <= item.adoptionDays &&
  item.areaWeight + item.dateWeight + item.colorWeight + item.sizeWeight + item.sexWeight + item.traitsWeight === 100, {
  message: 'Os pesos devem somar 100 e a reserva deve caber no prazo de adoção.',
})) {}

@Controller('admin')
@ApiTags('Administração')
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Roles('ADMIN')
class AdminController {
  constructor(private readonly db: Database) {}

  @Get('metrics')
  @Roles('ADMIN', 'MODERATOR')
  async metrics() {
    const rows = await this.db.$queryRaw<Record<string, number | null>[]>`
      WITH lost_cohort AS (
        SELECT id FROM "Publication" WHERE "type"='LOST' AND "publishedAt" >= now() - interval '30 days'
      ), published AS (
        SELECT p.id, p."type", p.status FROM "Publication" p WHERE p."publishedAt" IS NOT NULL
      )
      SELECT
        (SELECT count(*)::int FROM "Publication" WHERE "type" IN ('LOST','FOUND') AND "publishedAt" >= now() - interval '30 days') AS "publishedCases",
        (SELECT count(*)::int FROM "Publication" p JOIN "User" u ON u.id=p."authorId" WHERE p.status='ACTIVE' AND p."type" IN ('LOST','FOUND') AND u.status='ACTIVE' AND p."reviewDueAt" > now()) AS "activeCases",
        (SELECT count(*)::int FROM "Reunion" WHERE "revokedAt" IS NULL) AS "declaredReunions",
        (SELECT count(*)::int FROM "Reunion" WHERE "revokedAt" IS NULL AND "confirmedAt" IS NOT NULL) AS "confirmedReunions",
        (SELECT avg((EXISTS (SELECT 1 FROM "Reunion" r WHERE r."lostCaseId" = p.id AND r."revokedAt" IS NULL))::int)::float FROM lost_cohort p) AS "reunionRate",
        (SELECT percentile_cont(.5) WITHIN GROUP (ORDER BY extract(epoch from r."declaredAt"-p."publishedAt")/3600)
          FROM "Reunion" r JOIN "Publication" p ON p.id=coalesce(r."lostCaseId",r."foundCaseId") WHERE r."revokedAt" IS NULL) AS "reunionHours",
        (SELECT count(*)::int FROM "Sighting" WHERE status='USEFUL') AS "usefulSightings",
        (SELECT count(*)::int FROM "AdoptionOutcome" WHERE "revokedAt" IS NULL) AS "declaredAdoptions",
        (SELECT count(*)::int FROM "AdoptionOutcome" WHERE "revokedAt" IS NULL AND "confirmedAt" IS NOT NULL) AS "confirmedAdoptions",
        (SELECT percentile_cont(.5) WITHIN GROUP (ORDER BY extract(epoch from "createdAt"-"submittedAt")/3600)
          FROM "PublicationReview" WHERE "submittedAt" IS NOT NULL AND action IN ('APPROVE','REJECT','REQUEST_CHANGES') AND "createdAt" >= now() - interval '30 days') AS "moderationHours",
        (SELECT avg((status='EXPIRED')::int)::float FROM published WHERE status IN ('ACTIVE','RESERVED','EXPIRED')) AS "expirationRate",
        (SELECT count(DISTINCT a."userId")::int FROM "Activity" a JOIN "User" u ON u.id=a."userId"
          WHERE a.day >= (now() AT TIME ZONE 'America/Campo_Grande')::date-6 AND u.status='ACTIVE') AS "activeUsers"
    `;
    return rows[0];
  }

  @Get('users')
  users() {
    return this.db.user.findMany({ where: { status: { not: 'DELETED' } }, take: 200, orderBy: { createdAt: 'desc' },
      select: { id: true, displayName: true, email: true, status: true, roles: { select: { role: true } } } });
  }

  @Patch('users/:id/status')
  user(@CurrentAccount() actor: Account, @Param('id', uuidParam) id: string, @Body() input: UserDto) {
    return this.db.$transaction(async (tx) => {
      await lockUsers(tx, id);
      const user = must(await tx.user.findFirst({ where: { id, status: { not: 'DELETED' } }, include: { roles: true } }));
      requireState(actor.id !== id && !user.roles.some(({ role }) => role === 'ADMIN'), 'Contas administrativas são gerenciadas pela operação.');
      if (input.status) {
        await tx.user.update({ where: { id }, data: { status: input.status } });
        if (input.status === 'SUSPENDED') {
          await tx.refreshSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
          await tx.contactShare.deleteMany({ where: { thread: { OR: [{ requesterId: id }, { recipientId: id }] } } });
        }
        await audit(tx, actor.id, input.status, 'USER', id, input.reason);
      }
      if (input.moderator === true) await tx.userRole.upsert({ where: { userId_role: { userId: id, role: 'MODERATOR' } }, create: { userId: id, role: 'MODERATOR' }, update: {} });
      if (input.moderator === false) await tx.userRole.deleteMany({ where: { userId: id, role: 'MODERATOR' } });
      if (input.moderator !== undefined) await audit(tx, actor.id, input.moderator ? 'GRANT_MODERATOR' : 'REVOKE_MODERATOR', 'USER', id, input.reason);
      return { id };
    });
  }

  @Get('audit')
  audit() { return this.db.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }); }
  @Get('settings')
  async settings() {
    return await this.db.settings.findUnique({ where: { id: 1 } }) ?? { ...defaultRules, reviewDays: 30, adoptionDays: 60, reserveDays: 7 };
  }
  @Put('settings')
  changeSettings(@CurrentAccount() actor: Account, @Body() data: SettingsDto) {
    return this.db.$transaction(async (tx) => {
      const item = await tx.settings.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
      await audit(tx, actor.id, 'UPDATE', 'SETTINGS', '00000000-0000-4000-8000-000000000001');
      const rows = await tx.publication.findMany({
        where: { status: 'ACTIVE', type: 'LOST', reviewDueAt: { gt: new Date() }, author: { status: 'ACTIVE' } }, select: { id: true },
      });
      for (const { id } of rows) await recalculateMatches(tx, id, item);
      return item;
    }, { timeout: 45_000 });
  }

  @Get('neighborhoods')
  areas() { return this.db.neighborhood.findMany({ orderBy: { name: 'asc' } }); }
  @Post('neighborhoods')
  createArea(@CurrentAccount() actor: Account, @Body() input: AreaDto) { return this.area(actor, input); }
  @Patch('neighborhoods/:id')
  editArea(@CurrentAccount() actor: Account, @Param('id', uuidParam) id: string, @Body() input: AreaDto) { return this.area(actor, input, id); }

  private area(actor: Account, input: AreaDto, id?: string) {
    // Os centros são arredondados e representam bairros, nunca a posição relatada por alguém.
    const rounded = (value: number) => Math.round(value * 100) / 100;
    const data = { ...input, publicLat: rounded(input.publicLat), publicLng: rounded(input.publicLng) };
    return this.db.$transaction(async (tx) => {
      requireState(!await tx.neighborhood.count({ where: { name: { equals: data.name, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) } }), 'Já existe um bairro com esse nome.');
      if (id) must(await tx.neighborhood.findUnique({ where: { id } }));
      const result = id ? await tx.neighborhood.update({ where: { id }, data }) : await tx.neighborhood.create({ data });
      await audit(tx, actor.id, id ? 'UPDATE' : 'CREATE', 'NEIGHBORHOOD', result.id);
      return result;
    });
  }

  @Get('guidance')
  guidance() { return this.db.guidance.findMany({ orderBy: { title: 'asc' } }); }
  @Post('guidance')
  addGuidance(@CurrentAccount() actor: Account, @Body() data: GuidanceDto) { return this.saveGuidance(actor, data); }
  @Patch('guidance/:id')
  editGuidance(@CurrentAccount() actor: Account, @Param('id', uuidParam) id: string, @Body() data: GuidanceDto) { return this.saveGuidance(actor, data, id); }
  private saveGuidance(actor: Account, input: GuidanceDto, id?: string) {
    const data = { title: input.title, url: input.url, active: input.active, checkedAt: new Date() };
    return this.db.$transaction(async (tx) => {
      if (id) must(await tx.guidance.findUnique({ where: { id } }));
      const item = id ? await tx.guidance.update({ where: { id }, data }) : await tx.guidance.create({ data });
      await audit(tx, actor.id, id ? 'UPDATE' : 'CREATE', 'GUIDANCE', item.id);
      return item;
    });
  }

  @Get('privacy-requests')
  privacy() {
    return this.db.privacyRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { user: { select: { displayName: true, email: true } } } });
  }

  @Patch('privacy-requests/:id')
  decidePrivacy(@CurrentAccount() actor: Account, @Param('id', uuidParam) id: string, @Body() input: PrivacyDto) {
    return this.db.$transaction(async (tx) => {
      const row = must(await tx.privacyRequest.findUnique({ where: { id } }));
      const deleted = row.type === 'DELETION' && input.status === 'FULFILLED';
      if (deleted) {
        await lockUsers(tx, row.userId);
        const user = must(await tx.user.findUnique({ where: { id: row.userId }, include: { roles: true } }));
        if (user.roles.some(({ role }) => role === 'ADMIN')) throw new BadRequestException('Contas administrativas são gerenciadas pela operação.');
      }
      const changed = await tx.privacyRequest.updateMany({ where: { id, status: 'OPEN' }, data: { ...input, resolvedAt: new Date() } });
      requireState(!!changed.count);
      if (deleted) {
        const userId = row.userId;
        await tx.user.update({ where: { id: userId }, data: { status: 'DELETED', displayName: 'Conta excluída',
          email: userId + '@deleted.invalid', passwordHash: 'account-erased', verifiedAt: null, staffMfaCounter: null } });
        await tx.refreshSession.deleteMany({ where: { userId } });
        await tx.emailVerification.deleteMany({ where: { userId } });
        const publications = await tx.publication.findMany({ where: { authorId: userId }, orderBy: { id: 'asc' }, select: { id: true } });
        for (const { id } of publications) {
          await lockPublication(tx, id);
          await endInteractions(tx, id);
          await deactivateMatches(tx, id);
          await tx.publication.update({ where: { id }, data: { status: 'HIDDEN', name: null, description: null, privateNotes: null, publicOwnerName: null, traits: [] } });
        }
        const applications = await tx.adoptionApplication.findMany({ where: { applicantId: userId }, select: { id: true, listingId: true } });
        for (const item of applications) {
          const listing = await lockPublication(tx, item.listingId);
          const application = must(await tx.adoptionApplication.findUnique({ where: { id: item.id } }));
          if (application.status === 'RESERVED' && listing.status === 'RESERVED') {
            await tx.publication.update({ where: { id: listing.id }, data: { status: 'ACTIVE' } });
          }
          const status = ['PENDING', 'REVIEWING', 'RESERVED'].includes(application.status) ? 'CANCELLED' : application.status;
          await tx.adoptionApplication.update({ where: { id: item.id }, data: { answers: {}, status, reservedUntil: null } });
        }
        await tx.contactShare.deleteMany({ where: { thread: { OR: [{ requesterId: userId }, { recipientId: userId }] } } });
        await tx.contactThread.updateMany({ where: { requesterId: userId }, data: { introduction: '', status: 'CLOSED' } });
        await tx.contactThread.updateMany({ where: { recipientId: userId }, data: { status: 'CLOSED' } });
        await tx.message.updateMany({ where: { senderId: userId }, data: { body: '', hiddenAt: new Date() } });
        await tx.sighting.updateMany({ where: { authorId: userId }, data: { description: 'Relato removido a pedido do titular.', status: 'DISCARDED' } });
        await tx.upload.updateMany({ where: { ownerId: userId, status: { in: ['PROCESSING', 'READY'] } }, data: { status: 'REMOVING' } });
        await tx.notification.deleteMany({ where: { userId } });
        await tx.activity.deleteMany({ where: { userId } });
      } else await notify(tx, row.userId, 'PRIVACY', 'Sua solicitação de privacidade foi respondida.', '/minha-conta');
      await audit(tx, actor.id, input.status, 'PRIVACY_REQUEST', id);
      return { id };
    }, { timeout: 30_000 });
  }
}

@Module({ controllers: [AdminController] })
export class AdminModule {}

