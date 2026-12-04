import { Body, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentAccount, hasRole, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { activity, assertActiveUser, audit, checkArea, endInteractions, isBlocked, isOpen, lockPublication, lockUsers, must, notify, requireState, setUploads, uuidParam } from '../core/domain';
import { text, uuid } from '../core/http';
import { timestamp } from './publication.dto';
import { deactivateMatches } from './publications';

const sightingSchema = z.strictObject({
  observedAt: timestamp, neighborhoodId: uuid, description: text(10, 1500), uploadId: uuid.nullable().optional(),
});
class SightingDto extends createZodDto(sightingSchema) {}
class SightingStatusDto extends createZodDto(z.strictObject({ status: z.enum(['USEFUL', 'DISCARDED', 'POSSIBLE_MATCH']) })) {}
class ReunionDto extends createZodDto(z.strictObject({ caseId: uuid, matchId: uuid.optional(), keepPublic: z.boolean().default(false) })) {}
class ConfirmDto extends createZodDto(z.strictObject({ keepPublic: z.boolean().default(false) })) {}

@Injectable()
class ReunionService {
  constructor(private readonly db: Database) {}

  sighting(user: Account, code: string, input: SightingDto) {
    return this.db.$transaction(async (tx) => {
      const found = must(await tx.publication.findUnique({ where: { publicCode: code.toUpperCase() }, select: { id: true, authorId: true } }));
      await lockUsers(tx, found.authorId, user.id);
      await assertActiveUser(tx, user.id);
      await assertActiveUser(tx, found.authorId);
      const record = await lockPublication(tx, found.id);
      requireState(record.type === 'LOST' && isOpen(record), 'Este caso não recebe novos avistamentos.');
      requireState(record.authorId !== user.id && !await isBlocked(tx, user.id, record.authorId), 'O relato não está disponível para este caso.');
      requireState(input.observedAt.getTime() <= Date.now() + 300_000, 'O horário informado está no futuro.');
      await checkArea(tx, input.neighborhoodId);
      const { uploadId, ...data } = input;
      const row = await tx.sighting.create({ data: { ...data, authorId: user.id, caseId: record.id }, select: { id: true, status: true } });
      if (uploadId) await setUploads(tx, [uploadId], user.id, { sightingId: row.id });
      await notify(tx, record.authorId, 'SIGHTING', 'Você recebeu um avistamento privado.', '/meus-casos/' + record.id + '/avistamentos');
      await activity(tx, user.id);
      return row;
    });
  }

  async sightings(user: Account, caseId: string) {
    const row = must(await this.db.publication.findUnique({ where: { id: caseId } }));
    if (row.authorId !== user.id && !hasRole(user, 'MODERATOR', 'ADMIN')) throw new NotFoundException();
    if (row.authorId !== user.id) await audit(this.db, user.id, 'READ_SIGHTINGS', 'PUBLICATION', caseId);
    return this.db.sighting.findMany({
      where: { caseId }, orderBy: { createdAt: 'desc' }, include: {
        neighborhood: { select: { name: true } }, images: { where: { status: 'READY' }, select: { id: true } },
      },
    });
  }

  mine(user: Account) {
    return this.db.sighting.findMany({
      where: { authorId: user.id }, orderBy: { createdAt: 'desc' },
      include: { publication: { select: { name: true, publicCode: true, status: true, reviewDueAt: true } },
        neighborhood: { select: { name: true } }, images: { where: { status: 'READY' }, select: { id: true } } },
    });
  }

  editSighting(user: Account, id: string, input: SightingDto) {
    return this.db.$transaction(async (tx) => {
      const reference = must(await tx.sighting.findFirst({ where: { id, authorId: user.id }, select: { caseId: true } }));
      const publication = await lockPublication(tx, reference.caseId);
      const row = must(await tx.sighting.findUnique({ where: { id } }));
      requireState(isOpen(publication) && row.status !== 'DISCARDED', 'Este relato foi encerrado.');
      requireState(input.observedAt.getTime() <= Date.now() + 300_000, 'O horário informado está no futuro.');
      await checkArea(tx, input.neighborhoodId);
      const { uploadId, ...data } = input;
      if (uploadId) await setUploads(tx, [uploadId], user.id, { sightingId: id });
      await tx.upload.updateMany({
        where: { sightingId: id, ownerId: user.id, status: 'READY', ...(uploadId ? { id: { not: uploadId } } : {}) }, data: { status: 'REMOVING' },
      });
      const updated = await tx.sighting.update({ where: { id }, data: { ...data, status: 'NEW' }, select: { id: true, status: true } });
      await audit(tx, user.id, 'EDIT', 'SIGHTING', id);
      await notify(tx, publication.authorId, 'SIGHTING_UPDATED', 'Um avistamento recebido foi atualizado.', '/meus-casos/' + publication.id + '/avistamentos');
      return updated;
    });
  }

  sightingStatus(user: Account, id: string, input: SightingStatusDto) {
    return this.db.$transaction(async (tx) => {
      const row = must(await tx.sighting.findUnique({ where: { id } }));
      const publication = await lockPublication(tx, row.caseId);
      if (publication.authorId !== user.id) throw new NotFoundException();
      return tx.sighting.update({ where: { id }, data: { status: input.status }, select: { id: true, status: true } });
    });
  }

  declare(user: Account, input: ReunionDto) {
    return this.db.$transaction(async (tx) => {
      const own = must(await tx.publication.findFirst({ where: { id: input.caseId, authorId: user.id, type: { in: ['LOST', 'FOUND'] } } }));
      const match = input.matchId ? must(await tx.matchCandidate.findFirst({
        where: { id: input.matchId, valid: true, OR: [{ lostCaseId: own.id }, { foundCaseId: own.id }] }, include: { lost: true, found: true },
      })) : null;
      const other = match ? (match.lostCaseId === own.id ? match.found : match.lost) : null;
      const ids = (other ? [own.id, other.id] : [own.id]).sort();
      const locked = new Map();
      for (const id of ids) locked.set(id, await lockPublication(tx, id));
      requireState(isOpen(locked.get(own.id)), 'O caso precisa estar ativo.');
      if (other) {
        requireState(isOpen(locked.get(other.id)), 'A outra ocorrência precisa estar ativa.');
        await assertActiveUser(tx, other.authorId);
      }
      const lostCaseId = own.type === 'LOST' ? own.id : other?.id;
      const foundCaseId = own.type === 'FOUND' ? own.id : other?.id;
      requireState(!await tx.reunion.count({ where: { revokedAt: null, OR: [
        ...(lostCaseId ? [{ lostCaseId }] : []), ...(foundCaseId ? [{ foundCaseId }] : []),
      ] } }), 'Já existe um reencontro para uma das ocorrências.');
      const row = await tx.reunion.create({ data: { lostCaseId, foundCaseId, declaredById: user.id } });
      await tx.publication.update({ where: { id: own.id }, data: { status: 'REUNITED', displayResolved: input.keepPublic } });
      await deactivateMatches(tx, own.id);
      await endInteractions(tx, own.id);
      if (other) await notify(tx, other.authorId, 'REUNION_DECLARED', 'O outro responsável informou um reencontro. Você pode confirmar no seu caso.', '/meus-casos');
      await audit(tx, user.id, 'DECLARE', 'REUNION', row.id);
      await activity(tx, user.id);
      return { id: row.id, confirmedAt: row.confirmedAt };
    });
  }

  confirm(user: Account, id: string, keepPublic: boolean) {
    return this.db.$transaction(async (tx) => {
      const event = must(await tx.reunion.findFirst({ where: { id, revokedAt: null }, include: { lost: true, found: true } }));
      const own = [event.lost, event.found].find((row) => row?.authorId === user.id);
      if (!own || event.declaredById === user.id) throw new NotFoundException();
      const locked = await lockPublication(tx, own.id);
      requireState(!event.confirmedAt && isOpen(locked), 'Este reencontro já foi confirmado ou o caso está indisponível.');
      const changed = await tx.reunion.updateMany({
        where: { id, confirmedAt: null, revokedAt: null }, data: { confirmedAt: new Date(), confirmedById: user.id },
      });
      requireState(!!changed.count);
      await tx.publication.update({ where: { id: own.id }, data: { status: 'REUNITED', displayResolved: keepPublic } });
      await deactivateMatches(tx, own.id);
      await endInteractions(tx, own.id);
      await notify(tx, event.declaredById, 'REUNION_CONFIRMED', 'O reencontro foi confirmado pela outra parte.', '/meus-casos');
      await activity(tx, user.id);
      return { id };
    });
  }
}

@Controller()
@ApiTags('Avistamentos e reencontros')
@ApiBearerAuth()
@UseGuards(SessionGuard)
class ReunionController {
  constructor(private readonly service: ReunionService) {}
  @Post('cases/:code/sightings')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  sighting(@CurrentAccount() user: Account, @Param('code') code: string, @Body() input: SightingDto) { return this.service.sighting(user, code, input); }
  @Get('cases/:id/sightings')
  sightings(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string) { return this.service.sightings(user, id); }
  @Get('me/sightings')
  mine(@CurrentAccount() user: Account) { return this.service.mine(user); }
  @Patch('sightings/:id')
  edit(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: SightingDto) { return this.service.editSighting(user, id, input); }
  @Patch('sightings/:id/status')
  status(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: SightingStatusDto) { return this.service.sightingStatus(user, id, input); }
  @Post('reunions')
  declare(@CurrentAccount() user: Account, @Body() input: ReunionDto) { return this.service.declare(user, input); }
  @Post('reunions/:id/confirm')
  confirm(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: ConfirmDto) { return this.service.confirm(user, id, input.keepPublic); }
}
@Module({ controllers: [ReunionController], providers: [ReunionService] })
export class ReunionsModule {}
