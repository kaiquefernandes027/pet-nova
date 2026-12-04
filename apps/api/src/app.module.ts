import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ZodValidationPipe } from 'nestjs-zod';
import { AuthModule } from './auth/auth.module';
import { Database, DatabaseModule } from './core/database';
import { environment } from './core/env';
import { ApiExceptionFilter } from './core/http';
import { AccountModule } from './pets/account';
import { AdminModule } from './pets/admin';
import { AdoptionsModule } from './pets/adoption';
import { ContactsModule } from './pets/contacts';
import { JobsModule } from './pets/jobs';
import { MatchingModule } from './pets/matching';
import { MediaModule } from './pets/media';
import { ModerationModule } from './pets/moderation';
import { PublicationsModule } from './pets/publications';
import { ReunionsModule } from './pets/reunions';

@ApiTags('Operação e localidades')
@Controller()
class OperationsController {
  constructor(private readonly db: Database) {}
  @Get('health')
  async health() {
    try { await this.db.$queryRaw`SELECT 1`; }
    catch { throw new ServiceUnavailableException('Banco de dados indisponível.'); }
    return { status: 'ok' };
  }
  @Get('settings')
  settings() { return { demo: environment().DEMO_MODE, city: 'Nova Andradina', state: 'MS' }; }
  @Get('neighborhoods')
  areas() {
    return this.db.neighborhood.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, city: true } });
  }
  @Get('guidance')
  guidance() {
    return this.db.guidance.findMany({ where: { active: true }, orderBy: { title: 'asc' }, select: { id: true, title: true, url: true, checkedAt: true } });
  }
}

@Module({
  imports: [DatabaseModule, AuthModule, PublicationsModule, AdoptionsModule, ContactsModule, MatchingModule, ReunionsModule,
    ModerationModule, AdminModule, MediaModule, AccountModule, JobsModule, ThrottlerModule.forRoot([{ ttl: 60_000, limit: 240 }])],
  controllers: [OperationsController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule {}
