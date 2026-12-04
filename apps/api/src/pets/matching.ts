import { Body, Controller, Injectable, Module, NotFoundException, Param, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CurrentAccount, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { activity, day, isOpen, notify, requireState, uuidParam, type Tx } from '../core/domain';
import type { Settings } from '../generated/prisma/client';
import { openContact } from './contacts';

import { compare, defaultRules } from './matching.rules';

export const publicMatchFields = {
  id: true, publicCode: true, name: true, species: true, status: true, type: true, color: true, eventDate: true,
  reviewDueAt: true, neighborhood: { select: { id: true, name: true } },
  images: { where: { status: 'READY' }, take: 1, select: { id: true } },
} as const;

export async function recalculateMatches(tx: Tx, id: string, settings?: Settings) {
  const source = await tx.publication.findUnique({ where: { id }, include: { neighborhood: true } });
  if (!source || source.type === 'ADOPTION' || !isOpen(source)) return;
  const rules = settings ?? await tx.settings.findUnique({ where: { id: 1 } }) ?? defaultRules;
  const candidates = await tx.publication.findMany({
    where: {
      type: source.type === 'LOST' ? 'FOUND' : 'LOST', species: source.species, status: 'ACTIVE', reviewDueAt: { gt: new Date() },
      authorId: { not: source.authorId }, author: { status: 'ACTIVE' },
      eventDate: source.type === 'LOST'
        ? { gte: new Date(source.eventDate.getTime() - 2 * day), lte: new Date(source.eventDate.getTime() + 60 * day) }
        : { gte: new Date(source.eventDate.getTime() - 60 * day), lte: new Date(source.eventDate.getTime() + 2 * day) },
    },
    include: { neighborhood: true },
  });
  await tx.matchCandidate.updateMany({ where: { OR: [{ lostCaseId: id }, { foundCaseId: id }], valid: true }, data: { valid: false } });
  for (const candidate of candidates) {
    const [lost, found] = source.type === 'LOST' ? [source, candidate] : [candidate, source];
    const result = compare(lost, found, rules);
    if (!result || result.score < rules.minimumScore || result.coverage < rules.minimumCoverage) continue;
    const pair = { lostCaseId: lost.id, foundCaseId: found.id };
    const row = await tx.matchCandidate.upsert({
      where: { lostCaseId_foundCaseId: pair }, create: { ...pair, ...result }, update: { ...result, valid: true },
    });
    await notify(tx, lost.authorId, 'MATCH', 'Há uma possível correspondência para seu caso.', '/meus-casos/' + lost.id + '/correspondencias', 'match:' + row.id + ':' + lost.authorId);
    await notify(tx, found.authorId, 'MATCH', 'Há uma possível correspondência para seu caso.', '/meus-casos/' + found.id + '/correspondencias', 'match:' + row.id + ':' + found.authorId);
  }
}

class DecisionDto extends createZodDto(z.strictObject({ decision: z.enum(['ACCEPT', 'DISMISS']) })) {}

@Injectable()
class MatchingService {
  constructor(private readonly db: Database) {}

  async list(user: Account, caseId: string) {
    const entry = await this.db.publication.findFirst({ where: { id: caseId, authorId: user.id, type: { in: ['LOST', 'FOUND'] } } });
    if (!entry) throw new NotFoundException();
    if (!isOpen(entry)) return [];
    const found = entry.type === 'LOST';
    const allowed = { status: 'ACTIVE' as const, reviewDueAt: { gt: new Date() }, author: { status: 'ACTIVE' as const } };
    const rows = await this.db.matchCandidate.findMany({
      where: { valid: true, ...(found ? { lostCaseId: caseId, found: allowed } : { foundCaseId: caseId, lost: allowed }) },
      include: { found: { select: publicMatchFields }, lost: { select: publicMatchFields }, decisions: { where: { userId: user.id }, select: { decision: true } } },
      orderBy: [{ score: 'desc' }, { coverage: 'desc' }, { updatedAt: 'desc' }], take: 100,
    });
    return rows.filter(({ decisions }) => decisions[0]?.decision !== 'DISMISS').map((row) => ({
      id: row.id, score: row.score, coverage: row.coverage, reasons: row.reasons, decision: row.decisions[0]?.decision || null,
      counterpart: found ? row.found : row.lost,
    }));
  }

  decision(user: Account, id: string, action: DecisionDto) {
    return this.db.$transaction(async (tx) => {
      const row = await tx.matchCandidate.findUnique({ where: { id }, include: { lost: true, found: true } });
      if (!row || ![row.lost.authorId, row.found.authorId].includes(user.id)) throw new NotFoundException();
      requireState(row.valid && isOpen(row.lost) && isOpen(row.found), 'Esta sugestão está indisponível.');
      const counterpart = row.lost.authorId === user.id ? row.found : row.lost;
      const contact = action.decision === 'ACCEPT'
        ? await openContact(tx, user.id, counterpart.id, 'Gostaria de conversar sobre a possível correspondência entre os casos.') : null;
      await tx.matchDecision.upsert({
        where: { candidateId_userId: { candidateId: id, userId: user.id } },
        create: { candidateId: id, userId: user.id, decision: action.decision },
        update: { decision: action.decision },
      });
      await activity(tx, user.id);
      return { id, decision: action.decision, contactId: contact?.id };
    });
  }
}

@Controller()
@ApiTags('Correspondências')
@ApiBearerAuth()
@UseGuards(SessionGuard)
class MatchingController {
  constructor(private readonly service: MatchingService) {}
  @Get('cases/:id/matches')
  list(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string) { return this.service.list(user, id); }
  @Post('matches/:id/decision')
  decision(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string, @Body() input: DecisionDto) { return this.service.decision(user, id, input); }
}
@Module({ controllers: [MatchingController], providers: [MatchingService] })
export class MatchingModule {}

