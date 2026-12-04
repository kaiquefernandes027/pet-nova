import { BadRequestException, ConflictException, NotFoundException, ParseUUIDPipe } from '@nestjs/common';
import type { PetStatus, PetType, Prisma } from '../generated/prisma/client';

export type Tx = Prisma.TransactionClient;
export const uuidParam = new ParseUUIDPipe();
export const day = 86_400_000;
export const publicStates: PetStatus[] = ['ACTIVE', 'RESERVED', 'REUNITED', 'ADOPTED', 'CLOSED', 'EXPIRED'];
export const activeStates: PetStatus[] = ['ACTIVE', 'RESERVED'];
export const isOpen = (row: { status: PetStatus; reviewDueAt: Date | null }) =>
  activeStates.includes(row.status) && !!row.reviewDueAt && row.reviewDueAt > new Date();
export const publicPath = (item: { type: PetType; publicCode: string }) =>
  (item.type === 'ADOPTION' ? '/adocao/' : '/animais/') + item.publicCode;
export const myPath = (type: PetType) => type === 'ADOPTION' ? '/minhas-adocoes' : '/meus-casos';
export const cityDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Campo_Grande', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export function must<T>(value: T | null | undefined, message = 'Registro não encontrado.'): T {
  if (value == null) throw new NotFoundException(message);
  return value;
}
export function requireState(ok: boolean, message = 'A situação atual não permite esta ação.') {
  if (!ok) throw new ConflictException(message);
}
export async function activity(tx: Tx, userId: string) {
  await tx.activity.createMany({ data: { userId, day: new Date(cityDay() + 'T00:00:00Z') }, skipDuplicates: true });
}
export async function audit(tx: Tx, actorId: string, action: string, entityType: string, entityId: string, reason?: string) {
  await tx.auditLog.create({ data: { actorId, action, entityType, entityId, reason } });
}
export async function notify(tx: Tx, userId: string, type: string, title: string, path: string, deduplicationKey?: string) {
  await tx.notification.createMany({ data: { userId, type, title, path, deduplicationKey }, skipDuplicates: true });
}
export async function lockPublication(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "Publication" WHERE id = ${id}::uuid FOR UPDATE`;
  return must(await tx.publication.findUnique({ where: { id } }));
}
export async function lockUsers(tx: Tx, ...ids: string[]) {
  const distinct = [...new Set(ids)].sort();
  for (const id of distinct) await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id}::uuid FOR UPDATE`;
}
export async function assertActiveUser(tx: Tx, id: string) {
  if (!(await tx.user.findFirst({ where: { id, status: 'ACTIVE' }, select: { id: true } }))) throw new NotFoundException();
}
export async function isBlocked(tx: Tx, a: string, b: string) {
  return !!await tx.userBlock.findFirst({ where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] } });
}
export async function endInteractions(tx: Tx, publicationId: string) {
  const contacts = await tx.contactThread.findMany({ where: { publicationId, status: { in: ['PENDING', 'ACCEPTED'] } }, select: { id: true } });
  await tx.contactThread.updateMany({ where: { id: { in: contacts.map(({ id }) => id) } }, data: { status: 'CLOSED' } });
  await tx.contactShare.deleteMany({ where: { threadId: { in: contacts.map(({ id }) => id) } } });
  const pending = await tx.adoptionApplication.findMany({
    where: { listingId: publicationId, status: { in: ['PENDING', 'REVIEWING', 'RESERVED'] } }, select: { id: true, applicantId: true },
  });
  await tx.adoptionApplication.updateMany({ where: { id: { in: pending.map(({ id }) => id) } }, data: { status: 'DECLINED', reservedUntil: null } });
  await tx.notification.createMany({ data: pending.map((item) => ({
    userId: item.applicantId, type: 'ADOPTION_CLOSED', title: 'A publicação de adoção foi encerrada.', path: '/minhas-adocoes',
  })) });
}
export async function checkArea(tx: Tx, id: string) {
  if (!(await tx.neighborhood.findFirst({ where: { id, active: true }, select: { id: true } }))) throw new BadRequestException('Selecione um bairro ativo.');
}
export async function setUploads(tx: Tx, ids: string[], ownerId: string, target: { publicationId: string } | { sightingId: string }) {
  if (!ids.length) return;
  const where = 'publicationId' in target ? { OR: [{ publicationId: null }, target], sightingId: null } :
    { OR: [{ sightingId: null }, target], publicationId: null };
  const changed = await tx.upload.updateMany({ where: { ...where, id: { in: ids }, ownerId, status: 'READY' }, data: target });
  if (changed.count !== ids.length) throw new BadRequestException('Uma imagem está indisponível ou pertence a outro registro.');
}
