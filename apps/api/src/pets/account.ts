import { Body, Controller, Get, Module, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { publicUser } from '../auth/auth.service';
import { CurrentAccount, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { activity, lockUsers, must, uuidParam } from '../core/domain';
import { text } from '../core/http';
import { optionalText } from './publication.dto';

class AccountDto extends createZodDto(z.strictObject({ displayName: text(2, 100) })) {}
class PrivacyDto extends createZodDto(z.strictObject({ type: z.enum(['ACCESS', 'CORRECTION', 'DELETION']), details: optionalText(1500) })) {}

@Controller()
@ApiTags('Conta e notificações')
@ApiBearerAuth()
@UseGuards(SessionGuard)
class AccountController {
  constructor(private readonly db: Database) {}
  @Get('users/me')
  me(@CurrentAccount() user: Account) { return user; }
  @Patch('users/me')
  change(@CurrentAccount() user: Account, @Body() input: AccountDto) { return this.db.user.update({ where: { id: user.id }, data: input, select: publicUser }); }

  @Get('users/me/privacy-requests')
  privacy(@CurrentAccount() user: Account) {
    return this.db.privacyRequest.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });
  }

  @Post('users/me/privacy-requests')
  request(@CurrentAccount() user: Account, @Body() input: PrivacyDto) {
    return this.db.$transaction(async (tx) => {
      await lockUsers(tx, user.id);
      const found = await tx.privacyRequest.findFirst({ where: { userId: user.id, type: input.type, status: 'OPEN' } });
      if (found) return found;
      await activity(tx, user.id);
      return tx.privacyRequest.create({ data: { ...input, userId: user.id } });
    });
  }

  @Get('notifications')
  notifications(@CurrentAccount() user: Account) {
    return this.db.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, title: true, path: true, readAt: true, createdAt: true } });
  }

  @Patch('notifications/:id/read')
  async read(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string) {
    const notice = must(await this.db.notification.findFirst({ where: { id, userId: user.id }, select: { id: true, readAt: true } }));
    if (!notice.readAt) await this.db.notification.update({ where: { id }, data: { readAt: new Date() } });
    return { id };
  }
}
@Module({ controllers: [AccountController] })
export class AccountModule {}
