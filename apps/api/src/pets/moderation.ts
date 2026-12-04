import { Body, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentAccount, Roles, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { activity, assertActiveUser, audit, day, endInteractions, lockPublication, must, myPath, notify, publicStates, requireState, uuidParam } from '../core/domain';
import { text, uuid } from '../core/http';
import { recalculateMatches } from './matching';
import { deactivateMatches } from './publications';

const target = z.object({ kind: z.enum(['PUBLICATION', 'MESSAGE', 'USER']), id: text(3, 60) });
class ReportDto extends createZodDto(z.strictObject({
  target, reason: z.enum(['FRAUD', 'ABUSE', 'UNSAFE', 'COMMERCIAL', 'INCORRECT', 'OTHER']), description: text(10, 1500),
})) {}
class ResolveDto extends createZodDto(z.strictObject({ status: z.enum(['RESOLVED', 'DISMISSED']), reason: text(5, 1000) })) {}
class ModerationDto extends createZodDto(z.strictObject({
  target, action: z.enum(['APPROVE', 'REJECT', 'REQUEST_CHANGES', 'HIDE', 'REOPEN', 'HIDE_MESSAGE']),
  reason: text(5, 1000), approveWithoutPhoto: z.boolean().default(false),
})) {}

@Injectable()
class Moderation {
  constructor(private readonly db: Database) {}

  report(account: Account, input: ReportDto) {
    return this.db.$transaction(async (tx) => {
      const { kind, id } = input.target;
      let fields: { publicationId?: string; messageId?: string; reportedUserId?: string };
      if (kind === 'PUBLICATION') {
        const item = must(await tx.publication.findFirst({
          where: { publicCode: id.toUpperCase(), status: { in: publicStates }, publishedAt: { not: null }, author: { status: 'ACTIVE' } }, select: { id: true },
        }));
        fields = { publicationId: item.id };
      } else {
        if (!uuid.safeParse(id).success) throw new NotFoundException();
        const peers = [{ requesterId: account.id }, { recipientId: account.id }];
        if (kind === 'MESSAGE') {
          must(await tx.message.findFirst({ where: { id, thread: { OR: peers } }, select: { id: true } }));
          fields = { messageId: id };
        } else {
          must(await tx.contactThread.findFirst({ where: {
            OR: [{ requesterId: account.id, recipientId: id }, { recipientId: account.id, requesterId: id }],
          }, select: { id: true } }));
          fields = { reportedUserId: id };
        }
      }
      const result = await tx.report.create({ data: { ...fields, reporterId: account.id, reason: input.reason, description: input.description }, select: { id: true, status: true } });
      await activity(tx, account.id);
      return result;
    });
  }

  queue() {
    return this.db.publication.findMany({
      where: { status: { in: ['IN_REVIEW', 'HIDDEN'] }, author: { status: 'ACTIVE' } }, take: 150, orderBy: { submittedAt: 'asc' },
      select: {
        id: true, type: true, species: true, publicCode: true, name: true, status: true, color: true, traits: true,
        eventDate: true, description: true, behavior: true, identification: true, custodyStatus: true,
        publicOwnerName: true, estimatedAge: true, vaccinationStatus: true, neuterStatus: true, conditions: true,
        neighborhood: { select: { name: true } }, images: { where: { status: 'READY' }, select: { id: true } },
        reviews: { orderBy: { createdAt: 'desc' }, take: 2, select: { action: true, reason: true } },
      },
    });
  }

  decide(user: Account, input: ModerationDto) {
    return this.db.$transaction(async (tx) => {
      const { id, kind } = input.target;
      if (!uuid.safeParse(id).success) throw new NotFoundException();
      if (kind === 'MESSAGE' && input.action === 'HIDE_MESSAGE') {
        const linked = await tx.report.findFirst({ where: { messageId: id }, select: { id: true } });
        if (!linked) throw new NotFoundException();
        const changed = await tx.message.updateMany({ where: { id, hiddenAt: null }, data: { hiddenAt: new Date() } });
        requireState(!!changed.count);
        await audit(tx, user.id, input.action, kind, id, input.reason);
        return { id, status: 'HIDDEN' };
      }
      if (kind !== 'PUBLICATION') throw new NotFoundException();
      // Serializa aprovações e mudanças nas regras do motor de correspondências.
      await tx.$queryRaw`SELECT id FROM "Settings" WHERE id = 1 FOR UPDATE`;
      const row = await lockPublication(tx, id);
      await assertActiveUser(tx, row.authorId);
      const now = new Date();
      const settings = await tx.settings.findUnique({ where: { id: 1 } });
      const action = input.action;
      let status;
      if (action === 'APPROVE') {
        requireState(row.status === 'IN_REVIEW');
        const count = await tx.upload.count({ where: { publicationId: id, status: 'READY' } });
        requireState(row.type === 'FOUND' || count > 0 || (row.type === 'LOST' && input.approveWithoutPhoto), 'O anúncio exige uma imagem ou aprovação de exceção.');
        status = 'ACTIVE' as const;
      } else if (action === 'HIDE') {
        requireState(publicStates.includes(row.status) || row.status === 'IN_REVIEW');
        status = 'HIDDEN' as const;
        await endInteractions(tx, id);
        await deactivateMatches(tx, id);
      } else if (action === 'REOPEN') {
        requireState(row.status === 'HIDDEN');
        status = 'IN_REVIEW' as const;
      } else {
        requireState(['REJECT', 'REQUEST_CHANGES'].includes(action) && row.status === 'IN_REVIEW');
        status = 'REJECTED' as const;
        await endInteractions(tx, id);
      }
      await tx.publication.update({ where: { id }, data: {
        status,
        ...(status === 'ACTIVE' ? {
          publishedAt: row.publishedAt ?? now, reviewDueAt: new Date(now.getTime() + (row.type === 'ADOPTION' ? settings?.adoptionDays ?? 60 : settings?.reviewDays ?? 30) * day),
          remindedAt: null, displayResolved: false, closeReason: null,
        } : status === 'IN_REVIEW' ? { submittedAt: now } : {}),
      } });
      if (status === 'ACTIVE') {
        await tx.reunion.updateMany({ where: { revokedAt: null, OR: [{ lostCaseId: id }, { foundCaseId: id }] }, data: { revokedAt: now } });
        await tx.adoptionOutcome.updateMany({ where: { revokedAt: null, application: { listingId: id } }, data: { revokedAt: now } });
        await recalculateMatches(tx, id, settings ?? undefined);
      }
      await tx.publicationReview.create({ data: { publicationId: id, action, reason: input.reason, submittedAt: row.submittedAt } });
      await audit(tx, user.id, action, 'PUBLICATION', id, input.reason);
      await notify(tx, row.authorId, 'MODERATION', 'A moderação atualizou sua publicação.', myPath(row.type));
      return { id, status };
    }, { timeout: 20_000 });
  }

  async reports(actor: Account) {
    const items = await this.db.report.findMany({
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 150, select: {
        id: true, reason: true, description: true, status: true, resolution: true, createdAt: true,
        publication: { select: { id: true, name: true, publicCode: true, status: true, type: true } },
        message: { select: { id: true, body: true, hiddenAt: true } },
        reportedUser: { select: { id: true, displayName: true, status: true } },
      },
    });
    await this.db.auditLog.createMany({ data: items.flatMap(({ message, id }) => message
      ? [{ actorId: actor.id, entityType: 'REPORT', entityId: id, action: 'READ_REPORTED_MESSAGE' }] : []) });
    return items;
  }

  resolve(actor: Account, id: string, input: ResolveDto) {
    return this.db.$transaction(async (tx) => {
      const row = must(await tx.report.findUnique({ where: { id } }));
      const changed = await tx.report.updateMany({ where: { id, status: 'OPEN' }, data: { status: input.status, resolution: input.reason } });
      requireState(!!changed.count);
      await audit(tx, actor.id, input.status, 'REPORT', id, input.reason);
      await notify(tx, row.reporterId, 'REPORT', 'Sua denúncia foi analisada.', '/notificacoes');
      return { id, status: input.status };
    });
  }
}

@Controller()
@ApiTags('Moderação')
@ApiBearerAuth()
@UseGuards(SessionGuard)
class ModerationController {
  constructor(private readonly service: Moderation) {}
  @Post('reports')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  report(@CurrentAccount() user: Account, @Body() input: ReportDto) { return this.service.report(user, input); }
  @Get('admin/moderation')
  @Roles('MODERATOR', 'ADMIN')
  queue() { return this.service.queue(); }
  @Post('admin/moderation/actions')
  @Roles('MODERATOR', 'ADMIN')
  decide(@CurrentAccount() user: Account, @Body() input: ModerationDto) { return this.service.decide(user, input); }
  @Get('admin/reports')
  @Roles('MODERATOR', 'ADMIN')
  reports(@CurrentAccount() user: Account) { return this.service.reports(user); }
  @Patch('admin/reports/:id')
  @Roles('MODERATOR', 'ADMIN')
  resolve(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: ResolveDto) { return this.service.resolve(user, id, input); }
}
@Module({ controllers: [ModerationController], providers: [Moderation] })
export class ModerationModule {}
