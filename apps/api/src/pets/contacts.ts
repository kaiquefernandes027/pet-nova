import { Body, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentAccount, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { activity, assertActiveUser, isBlocked, isOpen, lockPublication, lockUsers, must, notify, requireState, uuidParam, type Tx } from '../core/domain';
import { text, uuid } from '../core/http';
import { publicCode } from './publication.dto';

class ContactDto extends createZodDto(z.strictObject({ publicCode, introduction: text(10, 500) })) {}
class StatusDto extends createZodDto(z.strictObject({ status: z.enum(['ACCEPTED', 'DECLINED', 'CLOSED']) })) {}
class MessageDto extends createZodDto(z.strictObject({ body: text(1, 1200) })) {}
class ShareDto extends createZodDto(z.strictObject({
  phone: z.string().transform((value) => value.replace(/\D/g, '')).pipe(z.string().regex(/^55[1-9][0-9][2-9][0-9]{7,8}$/, 'Use 55, DDD e número.')),
})) {}

export async function openContact(tx: Tx, requesterId: string, publicationId: string, introduction: string) {
  const reference = must(await tx.publication.findUnique({ where: { id: publicationId }, select: { authorId: true } }));
  const recipientId = reference.authorId;
  if (requesterId === recipientId) throw new ForbiddenException('Esta publicação já é sua.');
  await lockUsers(tx, requesterId, recipientId);
  await assertActiveUser(tx, requesterId);
  await assertActiveUser(tx, recipientId);
  const publication = await lockPublication(tx, publicationId);
  requireState(isOpen(publication), 'Esta publicação não recebe novos contatos.');
  if (await isBlocked(tx, requesterId, recipientId)) throw new ForbiddenException('Este contato está indisponível.');
  if (publication.type === 'ADOPTION') {
    const application = await tx.adoptionApplication.findFirst({
      where: { listingId: publicationId, applicantId: requesterId, status: { in: ['PENDING', 'REVIEWING', 'RESERVED'] } },
    });
    requireState(!!application, 'Registre interesse na adoção antes de abrir uma conversa.');
  }
  const keys = { publicationId, requesterId, recipientId };
  const thread = await tx.contactThread.upsert({
    where: { publicationId_requesterId_recipientId: keys }, create: { ...keys, introduction }, update: {},
  });
  await notify(tx, recipientId, 'CONTACT', 'Você recebeu uma solicitação de contato.', '/mensagens/' + thread.id, 'contact:' + thread.id);
  await activity(tx, requesterId);
  return thread;
}

const summary = {
  id: true, publicationId: true, requesterId: true, recipientId: true, status: true, introduction: true, createdAt: true, updatedAt: true,
  requester: { select: { id: true, displayName: true, status: true } }, recipient: { select: { id: true, displayName: true, status: true } },
  publication: { select: { publicCode: true, name: true, status: true, reviewDueAt: true, type: true } },
} as const;

@Injectable()
class Contacts {
  constructor(private readonly db: Database) {}

  create(user: Account, body: ContactDto) {
    return this.db.$transaction(async (tx) => {
      const row = must(await tx.publication.findUnique({ where: { publicCode: body.publicCode }, select: { id: true } }));
      const result = await openContact(tx, user.id, row.id, body.introduction);
      return { id: result.id, status: result.status };
    });
  }

  list(user: Account) {
    return this.db.contactThread.findMany({
      where: { OR: [{ requesterId: user.id }, { recipientId: user.id }] }, orderBy: { updatedAt: 'desc' }, select: summary,
    });
  }

  async read(user: Account, id: string) {
    const row = must(await this.db.contactThread.findFirst({
      where: { id, OR: [{ requesterId: user.id }, { recipientId: user.id }] },
      select: { ...summary, shared: { select: { userId: true, phone: true } },
        messages: { where: { hiddenAt: null }, take: 100, orderBy: { createdAt: 'desc' }, select: {
          id: true, senderId: true, body: true, createdAt: true,
        } } },
    }));
    const counterpartId = row.requesterId === user.id ? row.recipientId : row.requesterId;
    const blocked = await isBlocked(this.db, user.id, counterpartId);
    const ownBlock = !!await this.db.userBlock.findUnique({ where: { blockerId_blockedId: { blockerId: user.id, blockedId: counterpartId } } });
    const canInteract = !blocked && isOpen(row.publication) && row.requester.status === 'ACTIVE' && row.recipient.status === 'ACTIVE';
    return { ...row, counterpartId, ownBlock, canInteract, shared: canInteract && row.status === 'ACCEPTED' ? row.shared : [], messages: row.messages.reverse() };
  }

  status(user: Account, id: string, input: StatusDto) {
    return this.db.$transaction(async (tx) => {
      const { row, publication } = await this.lockThread(tx, user.id, id);
      if (input.status === 'CLOSED') requireState(row.status === 'PENDING' || row.status === 'ACCEPTED');
      else {
        if (row.recipientId !== user.id) throw new NotFoundException();
        requireState(row.status === 'PENDING');
        if (input.status === 'ACCEPTED') await this.checkInteraction(tx, row, publication);
      }
      const updated = await tx.contactThread.update({ where: { id }, data: input });
      if (input.status === 'CLOSED') await tx.contactShare.deleteMany({ where: { threadId: id } });
      const receiver = user.id === row.recipientId ? row.requesterId : row.recipientId;
      await notify(tx, receiver, 'CONTACT_STATUS', 'A situação de um contato foi atualizada.', '/mensagens/' + id);
      return { id, status: updated.status };
    });
  }

  message(user: Account, id: string, input: MessageDto) {
    return this.db.$transaction(async (tx) => {
      const { row, publication } = await this.lockThread(tx, user.id, id);
      await this.checkInteraction(tx, row, publication);
      requireState(row.status === 'ACCEPTED', 'A conversa precisa ser aceita primeiro.');
      const result = await tx.message.create({ data: { threadId: id, senderId: user.id, body: input.body }, select: { id: true } });
      await tx.contactThread.update({ where: { id }, data: { updatedAt: new Date() } });
      await notify(tx, row.requesterId === user.id ? row.recipientId : row.requesterId, 'MESSAGE', 'Você recebeu uma mensagem privada.', '/mensagens/' + id);
      await activity(tx, user.id);
      return result;
    });
  }

  share(user: Account, id: string, phone: string | null) {
    return this.db.$transaction(async (tx) => {
      const { row, publication } = await this.lockThread(tx, user.id, id);
      const keys = { threadId: id, userId: user.id };
      if (phone) {
        await this.checkInteraction(tx, row, publication);
        requireState(row.status === 'ACCEPTED');
        await tx.contactShare.upsert({ where: { threadId_userId: keys }, create: { ...keys, phone }, update: { phone } });
      } else await tx.contactShare.deleteMany({ where: keys });
      return { id };
    });
  }

  async block(user: Account, id: string, enabled: boolean) {
    if (user.id === id) throw new ForbiddenException('Escolha outro participante.');
    return this.db.$transaction(async (tx) => {
      await lockUsers(tx, user.id, id);
      const connected = await tx.contactThread.findFirst({
        where: { OR: [{ requesterId: user.id, recipientId: id }, { requesterId: id, recipientId: user.id }] }, select: { id: true },
      });
      if (!connected) throw new NotFoundException();
      const keys = { blockerId: user.id, blockedId: id };
      if (enabled) await tx.userBlock.upsert({ where: { blockerId_blockedId: keys }, create: keys, update: {} });
      else await tx.userBlock.deleteMany({ where: keys });
      if (enabled) await tx.contactShare.deleteMany({ where: { thread: {
        OR: [{ requesterId: user.id, recipientId: id }, { requesterId: id, recipientId: user.id }],
      } } });
      return { id, blocked: enabled };
    });
  }

  private async lockThread(tx: Tx, userId: string, id: string) {
    const ref = must(await tx.contactThread.findFirst({ where: { id, OR: [{ requesterId: userId }, { recipientId: userId }] } }));
    await lockUsers(tx, ref.requesterId, ref.recipientId);
    const publication = await lockPublication(tx, ref.publicationId);
    const row = must(await tx.contactThread.findUnique({ where: { id } }));
    return { row, publication };
  }

  private async checkInteraction(tx: Tx, row: { requesterId: string; recipientId: string }, publication: Parameters<typeof isOpen>[0]) {
    requireState(isOpen(publication), 'O caso ou anúncio foi encerrado.');
    await assertActiveUser(tx, row.requesterId);
    await assertActiveUser(tx, row.recipientId);
    if (await isBlocked(tx, row.requesterId, row.recipientId)) throw new ForbiddenException('Este contato está indisponível.');
  }
}

@Controller()
@ApiTags('Contato')
@ApiBearerAuth()
@UseGuards(SessionGuard)
class ContactsController {
  constructor(private readonly service: Contacts) {}
  @Post('contacts')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  create(@CurrentAccount() user: Account, @Body() input: ContactDto) { return this.service.create(user, input); }
  @Get('contacts')
  list(@CurrentAccount() user: Account) { return this.service.list(user); }
  @Get('contacts/:id/messages')
  read(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string) { return this.service.read(user, id); }
  @Patch('contacts/:id/status')
  status(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: StatusDto) { return this.service.status(user, id, input); }
  @Post('contacts/:id/messages')
  @Throttle({ default: { limit: 28, ttl: 60_000 } })
  message(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: MessageDto) { return this.service.message(user, id, input); }
  @Post('contacts/:id/share-phone')
  share(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: ShareDto) { return this.service.share(user, id, input.phone); }
  @Delete('contacts/:id/share-phone')
  unshare(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string) { return this.service.share(user, id, null); }
  @Post('users/:id/block')
  block(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string) { return this.service.block(user, id, true); }
  @Delete('users/:id/block')
  unblock(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string) { return this.service.block(user, id, false); }
}
@Module({ controllers: [ContactsController], providers: [Contacts] })
export class ContactsModule {}
