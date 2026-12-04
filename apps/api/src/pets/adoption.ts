import { Body, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentAccount, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { activity, assertActiveUser, audit, day, endInteractions, isBlocked, isOpen, lockPublication, lockUsers, must, notify, requireState, uuidParam, type Tx } from '../core/domain';
import { text } from '../core/http';
import type { ApplicationStatus, Publication } from '../generated/prisma/client';
import { openContact } from './contacts';
import { optionalText } from './publication.dto';

class ApplyDto extends createZodDto(z.strictObject({
  availability: text(10, 500), householdAgrees: z.boolean(), otherAnimals: text(1, 300), safeSpace: text(10, 500),
})) {}
class ChangeDto extends createZodDto(z.strictObject({
  status: z.enum(['REVIEWING', 'RESERVED', 'DECLINED', 'CANCELLED']), reason: optionalText(600),
})) {}
class CompleteDto extends createZodDto(z.strictObject({ keepPublic: z.boolean().default(false) })) {}
const ownerActions: Partial<Record<ApplicationStatus, ApplicationStatus[]>> = {
  PENDING: ['REVIEWING', 'RESERVED', 'DECLINED'], REVIEWING: ['RESERVED', 'DECLINED'], RESERVED: ['RESERVED', 'DECLINED'],
};
const forListing = { id: true, publicCode: true, name: true, type: true, status: true, reviewDueAt: true } as const;

export async function clearExpiredReservation(tx: Tx, listing: Publication, now = new Date()) {
  if (listing.status !== 'RESERVED') return listing;
  const reserved = await tx.adoptionApplication.findFirst({ where: { listingId: listing.id, status: 'RESERVED' } });
  if (reserved?.reservedUntil && reserved.reservedUntil > now) return listing;
  if (reserved) {
    await tx.adoptionApplication.update({ where: { id: reserved.id }, data: { status: 'REVIEWING', reservedUntil: null } });
    await notify(tx, reserved.applicantId, 'RESERVATION_EXPIRED', 'O prazo da reserva terminou.', '/minhas-adocoes');
    await notify(tx, listing.authorId, 'RESERVATION_EXPIRED', 'O prazo da reserva terminou.', '/minhas-adocoes/' + listing.id);
  }
  return tx.publication.update({ where: { id: listing.id }, data: { status: 'ACTIVE' } });
}

@Injectable()
class Adoptions {
  constructor(private readonly db: Database) {}

  apply(user: Account, code: string, answers: ApplyDto) {
    return this.db.$transaction(async (tx) => {
      const link = must(await tx.publication.findFirst({ where: { publicCode: code.toUpperCase(), type: 'ADOPTION' }, select: { id: true, authorId: true } }));
      await lockUsers(tx, user.id, link.authorId);
      await assertActiveUser(tx, user.id);
      await assertActiveUser(tx, link.authorId);
      const listing = await clearExpiredReservation(tx, await lockPublication(tx, link.id));
      requireState(isOpen(listing) && listing.status === 'ACTIVE', 'O anúncio está indisponível ou reservado.');
      requireState(user.id !== listing.authorId && !await isBlocked(tx, user.id, listing.authorId), 'A solicitação está indisponível.');
      requireState(!await tx.adoptionApplication.count({ where: { listingId: listing.id, applicantId: user.id } }), 'Você já tem uma solicitação para este anúncio.');
      const item = await tx.adoptionApplication.create({ data: { listingId: listing.id, applicantId: user.id, answers: { ...answers } }, select: { id: true, status: true } });
      const contact = await openContact(tx, user.id, listing.id, 'Enviei uma manifestação de interesse na adoção.');
      await notify(tx, listing.authorId, 'ADOPTION', 'Você recebeu uma manifestação de interesse.', '/minhas-adocoes/' + listing.id);
      await activity(tx, user.id);
      return { ...item, contactId: contact.id };
    });
  }

  async received(user: Account, id: string) {
    const listing = must(await this.db.publication.findFirst({ where: { id, type: 'ADOPTION', authorId: user.id }, select: forListing }));
    const rows = await this.db.adoptionApplication.findMany({
      where: { listingId: id, applicant: { status: 'ACTIVE' } }, orderBy: { createdAt: 'asc' },
      include: { applicant: { select: { displayName: true } }, outcome: { select: { id: true, declaredAt: true, confirmedAt: true } } },
    });
    return { listing, items: rows };
  }

  mine(user: Account) {
    return this.db.adoptionApplication.findMany({ where: { applicantId: user.id }, orderBy: { createdAt: 'desc' },
      include: { listing: { select: forListing }, outcome: { select: { id: true, declaredAt: true, confirmedAt: true, revokedAt: true } } } });
  }

  status(user: Account, id: string, input: ChangeDto) {
    return this.db.$transaction(async (tx) => {
      const summary = must(await tx.adoptionApplication.findUnique({ where: { id }, include: { listing: { select: { authorId: true } } } }));
      const owner = user.id === summary.listing.authorId;
      if (!owner && user.id !== summary.applicantId) throw new NotFoundException();
      await lockUsers(tx, summary.listing.authorId, summary.applicantId);
      await assertActiveUser(tx, summary.listing.authorId);
      await assertActiveUser(tx, summary.applicantId);
      let listing = await lockPublication(tx, summary.listingId);
      requireState(isOpen(listing));
      const now = new Date();
      listing = await clearExpiredReservation(tx, listing, now);
      const row = must(await tx.adoptionApplication.findUnique({ where: { id } }));
      if (!owner) requireState(input.status === 'CANCELLED' && ['PENDING', 'REVIEWING', 'RESERVED'].includes(row.status));
      else requireState(ownerActions[row.status]?.includes(input.status) ?? false);
      let reservedUntil: Date | null = null;
      if (input.status === 'RESERVED') {
        requireState(!await isBlocked(tx, summary.listing.authorId, summary.applicantId), 'O contato está indisponível.');
        const reserved = await tx.adoptionApplication.findFirst({ where: { listingId: listing.id, status: 'RESERVED' }, select: { id: true } });
        requireState(!reserved || reserved.id === id, 'Outro interessado já tem reserva ativa.');
        if (row.status === 'RESERVED') requireState(!!input.reason && input.reason.length >= 5, 'Justifique a renovação da reserva.');
        const settings = await tx.settings.findUnique({ where: { id: 1 } });
        reservedUntil = new Date(now.getTime() + (settings?.reserveDays ?? 7) * day);
        await tx.publication.update({ where: { id: listing.id }, data: { status: 'RESERVED' } });
      } else if (row.status === 'RESERVED') {
        await tx.publication.update({ where: { id: listing.id }, data: { status: 'ACTIVE' } });
      }
      const updated = await tx.adoptionApplication.update({ where: { id }, data: { status: input.status, reservedUntil }, select: { id: true, status: true, reservedUntil: true } });
      if (['CANCELLED', 'DECLINED'].includes(input.status)) {
        const where = { publicationId: row.listingId, requesterId: row.applicantId };
        await tx.contactThread.updateMany({ where, data: { status: 'CLOSED' } });
        await tx.contactShare.deleteMany({ where: { thread: where } });
      }
      await audit(tx, user.id, input.status, 'ADOPTION_APPLICATION', id, input.reason ?? undefined);
      await notify(tx, owner ? row.applicantId : listing.authorId, 'ADOPTION_STATUS', 'Uma solicitação de adoção mudou de situação.', owner ? '/minhas-adocoes' : '/minhas-adocoes/' + listing.id);
      await activity(tx, user.id);
      return updated;
    });
  }

  complete(user: Account, id: string, keepPublic: boolean) {
    return this.db.$transaction(async (tx) => {
      const ref = must(await tx.adoptionApplication.findFirst({ where: { id, listing: { authorId: user.id } }, select: { listingId: true, applicantId: true } }));
      await lockUsers(tx, user.id, ref.applicantId);
      await assertActiveUser(tx, user.id);
      await assertActiveUser(tx, ref.applicantId);
      const listing = await lockPublication(tx, ref.listingId);
      const row = must(await tx.adoptionApplication.findUnique({ where: { id } }));
      requireState(isOpen(listing) && listing.status === 'RESERVED' && row.status === 'RESERVED' && !!row.reservedUntil && row.reservedUntil > new Date(),
        'A adoção precisa de uma reserva ativa.');
      await tx.adoptionApplication.update({ where: { id }, data: { status: 'COMPLETED', reservedUntil: null } });
      const event = await tx.adoptionOutcome.create({ data: { applicationId: id }, select: { id: true, declaredAt: true, confirmedAt: true } });
      await endInteractions(tx, listing.id);
      await tx.publication.update({ where: { id: listing.id }, data: { status: 'ADOPTED', displayResolved: keepPublic } });
      await notify(tx, row.applicantId, 'ADOPTION_DECLARED', 'A adoção foi informada. Confirme o recebimento, se quiser.', '/minhas-adocoes');
      await audit(tx, user.id, 'DECLARE', 'ADOPTION_OUTCOME', event.id);
      await activity(tx, user.id);
      return event;
    });
  }

  confirm(user: Account, id: string) {
    return this.db.$transaction(async (tx) => {
      const row = must(await tx.adoptionOutcome.findFirst({
        where: { id, application: { applicantId: user.id }, revokedAt: null }, include: { application: { include: { listing: true } } },
      }));
      requireState(row.application.listing.status === 'ADOPTED');
      const changed = await tx.adoptionOutcome.updateMany({ where: { id, confirmedAt: null, revokedAt: null }, data: { confirmedAt: new Date() } });
      requireState(!!changed.count, 'A adoção já foi confirmada.');
      await notify(tx, row.application.listing.authorId, 'ADOPTION_CONFIRMED', 'O adotante confirmou o recebimento.', '/minhas-adocoes/' + row.application.listingId);
      await activity(tx, user.id);
      return { id };
    });
  }
}

@Controller()
@ApiTags('Solicitações de adoção')
@ApiBearerAuth()
@UseGuards(SessionGuard)
class AdoptionController {
  constructor(private readonly service: Adoptions) {}
  @Post('adoptions/:code/applications')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  apply(@CurrentAccount() user: Account, @Param('code') code: string, @Body() input: ApplyDto) { return this.service.apply(user, code, input); }
  @Get('adoptions/:id/applications')
  received(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string) { return this.service.received(user, id); }
  @Get('me/adoption-applications')
  mine(@CurrentAccount() user: Account) { return this.service.mine(user); }
  @Patch('adoption-applications/:id/status')
  status(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: ChangeDto) { return this.service.status(user, id, input); }
  @Post('adoption-applications/:id/complete')
  complete(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: CompleteDto) { return this.service.complete(user, id, input.keepPublic); }
  @Post('adoption-outcomes/:id/confirm')
  confirm(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string) { return this.service.confirm(user, id); }
}
@Module({ controllers: [AdoptionController], providers: [Adoptions] })
export class AdoptionsModule {}

