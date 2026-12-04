import { Injectable, Logger, Module } from '@nestjs/common';
import { Database } from '../core/database';
import { day, endInteractions, lockPublication, myPath, notify } from '../core/domain';
import { clearExpiredReservation } from './adoption';
import { deactivateMatches } from './publications';

@Injectable()
class Jobs {
  private readonly logger = new Logger(Jobs.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  constructor(private readonly db: Database) {}
  onModuleInit() {
    void this.run();
    this.timer = setInterval(() => void this.run(), 60_000);
  }
  onModuleDestroy() { clearInterval(this.timer); }
  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      const now = new Date();
      const reminder = new Date(now.getTime() + 3 * day);
      const rows = await this.db.publication.findMany({
        where: { status: { in: ['ACTIVE', 'RESERVED'] }, OR: [
          { reviewDueAt: { lte: now } }, { reviewDueAt: { lte: reminder }, remindedAt: null },
          { status: 'RESERVED', applications: { some: { status: 'RESERVED', reservedUntil: { lte: now } } } },
        ] }, orderBy: { reviewDueAt: 'asc' }, take: 175, select: { id: true },
      });
      for (const { id } of rows) {
        await this.db.$transaction(async (tx) => {
          const row = await lockPublication(tx, id);
          if (!['ACTIVE', 'RESERVED'].includes(row.status) || !row.reviewDueAt) return;
          if (row.reviewDueAt <= now) {
            await tx.publication.update({ where: { id }, data: { status: 'EXPIRED' } });
            await deactivateMatches(tx, id);
            await endInteractions(tx, id);
            await notify(tx, row.authorId, 'EXPIRED', 'Sua publicação expirou. Você pode solicitar revisão.', myPath(row.type), 'expire:' + id + ':' + row.reviewDueAt.toISOString());
            return;
          }
          if (row.status === 'RESERVED') await clearExpiredReservation(tx, row, now);
          if (row.reviewDueAt <= reminder && !row.remindedAt) {
            await tx.publication.update({ where: { id }, data: { remindedAt: now } });
            await notify(tx, row.authorId, 'REVIEW_DUE', 'O prazo de revisão da sua publicação está próximo.', myPath(row.type), 'review:' + id + ':' + row.reviewDueAt.toISOString());
          }
        });
      }
    } catch { this.logger.warn('A próxima execução retomará a verificação dos prazos.'); }
    finally { this.running = false; }
  }
}
@Module({ providers: [Jobs] })
export class JobsModule {}
