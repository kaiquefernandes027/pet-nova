import { BadRequestException, Controller, Delete, Get, Injectable, Logger, Module, NotFoundException, Param, Post, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Response } from 'express';
import sharp from 'sharp';
import { CurrentAccount, hasRole, SessionGuard, type Account } from '../auth/session.guard';
import { Database } from '../core/database';
import { audit, day, lockUsers, must, publicStates, uuidParam } from '../core/domain';
import { environment, projectRoot } from '../core/env';

export function imageVariants(bytes: Buffer) {
  const read = sharp(bytes, { limitInputPixels: 24_000_000, failOn: 'warning' });
  return read.metadata().then(async ({ format, pages }) => {
    if (!format || !['jpeg', 'png', 'webp'].includes(format) || (pages ?? 1) > 1) throw new Error('Formato inválido.');
    const source = read.rotate();
    const main = await source.clone().resize(1440, 1440, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
    const thumb = await source.resize(460, 380, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    return { main, thumb };
  });
}

@Injectable()
class Media {
  private readonly env = environment();
  private readonly local = resolve(projectRoot, this.env.MEDIA_DIRECTORY);
  private readonly logger = new Logger(Media.name);
  private readonly client = this.env.STORAGE_DRIVER === 'r2' ? new S3Client({
    region: 'auto', endpoint: 'https://' + this.env.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com',
    credentials: { accessKeyId: this.env.R2_ACCESS_KEY_ID!, secretAccessKey: this.env.R2_SECRET_ACCESS_KEY! },
  }) : null;
  private timer?: ReturnType<typeof setInterval>;
  private cleaning = false;
  constructor(private readonly db: Database) {}

  onModuleInit() { this.timer = setInterval(() => void this.cleanup(), 10 * 60_000); }
  onModuleDestroy() { clearInterval(this.timer); }

  private async store(key: string, buffer: Buffer) {
    if (this.client) {
      await this.client.send(new PutObjectCommand({ Bucket: this.env.R2_BUCKET, Key: key, Body: buffer, ContentType: 'image/webp' }));
    } else {
      await mkdir(this.local, { recursive: true });
      await writeFile(resolve(this.local, key), buffer, { flag: 'wx' });
    }
  }

  private async deleteObjects(key: string) {
    for (const variant of [key + '.webp', key + '-thumb.webp']) {
      if (this.client) await this.client.send(new DeleteObjectCommand({ Bucket: this.env.R2_BUCKET, Key: variant }));
      else await rm(resolve(this.local, variant), { force: true });
    }
  }

  async upload(user: Account, file?: Express.Multer.File) {
    if (!file?.buffer) throw new BadRequestException('Selecione uma foto de até 5 MB.');
    let versions;
    try { versions = await imageVariants(file.buffer); }
    catch { throw new BadRequestException('Use uma imagem JPG, PNG ou WebP estática e válida.'); }
    const row = await this.db.$transaction(async (tx) => {
      await lockUsers(tx, user.id);
      const count = await tx.upload.count({ where: { ownerId: user.id, publicationId: null, sightingId: null, status: { in: ['READY', 'PROCESSING'] } } });
      if (count >= 15) throw new BadRequestException('Conclua ou remova imagens anteriores antes de enviar mais.');
      return tx.upload.create({ data: { ownerId: user.id, objectKey: randomUUID() } });
    });
    try {
      await this.store(row.objectKey + '.webp', versions.main);
      await this.store(row.objectKey + '-thumb.webp', versions.thumb);
      await this.db.upload.update({ where: { id: row.id }, data: { status: 'READY' } });
    } catch (error) {
      await this.db.upload.update({ where: { id: row.id }, data: { status: 'REMOVING' } });
      throw error;
    }
    return { id: row.id, status: 'READY' };
  }

  async remove(user: Account, id: string) {
    const row = must(await this.db.upload.findFirst({ where: { id, ownerId: user.id, publicationId: null, sightingId: null, status: 'READY' } }));
    const changed = await this.db.upload.updateMany({
      where: { id, status: 'READY', publicationId: null, sightingId: null }, data: { status: 'REMOVING' },
    });
    if (!changed.count) throw new NotFoundException();
    await this.deleteObjects(row.objectKey);
    await this.db.upload.update({ where: { id }, data: { status: 'REMOVED' } });
    return { id };
  }

  async read(id: string, variant: 'main' | 'thumb', user?: Account) {
    const row = must(await this.db.upload.findUnique({ where: { id, status: 'READY' }, select: {
      ownerId: true, objectKey: true,
      publication: { select: { status: true, publishedAt: true, displayResolved: true, reviewDueAt: true, author: { select: { status: true } } } },
      sighting: { select: { caseId: true, publication: { select: { authorId: true } } } },
    } }));
    if (user) {
      if (row.ownerId !== user.id && row.sighting?.publication.authorId !== user.id) {
        if (!hasRole(user, 'ADMIN', 'MODERATOR') || (!row.publication && !row.sighting)) throw new NotFoundException();
        if (row.sighting) await audit(this.db, user.id, 'READ_SIGHTING_IMAGE', 'UPLOAD', id);
      }
    } else {
      const publication = row.publication;
      if (!publication || publication.author.status !== 'ACTIVE' || !publication.publishedAt || !publicStates.includes(publication.status)) throw new NotFoundException();
      const visible = publication.status === 'ACTIVE' || publication.status === 'RESERVED';
      if (visible ? !publication.reviewDueAt || publication.reviewDueAt <= new Date() : !publication.displayResolved) throw new NotFoundException();
    }
    const key = row.objectKey + (variant === 'thumb' ? '-thumb.webp' : '.webp');
    if (!this.client) return readFile(resolve(this.local, key)).catch(() => { throw new NotFoundException(); });
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.env.R2_BUCKET, Key: key }));
    return Buffer.from(await must(result.Body).transformToByteArray());
  }

  private async cleanup() {
    if (this.cleaning) return;
    this.cleaning = true;
    try {
      const abandoned = { publicationId: null, sightingId: null, createdAt: { lt: new Date(Date.now() - day) }, status: { in: ['READY', 'PROCESSING'] } };
      const rows = await this.db.upload.findMany({ where: { OR: [{ status: 'REMOVING' }, abandoned] }, take: 80 });
      for (const row of rows) {
        if (row.status !== 'REMOVING') {
          const changed = await this.db.upload.updateMany({ where: { id: row.id, ...abandoned }, data: { status: 'REMOVING' } });
          if (!changed.count) continue;
        }
        try {
          await this.deleteObjects(row.objectKey);
          await this.db.upload.updateMany({ where: { id: row.id, status: 'REMOVING' }, data: { status: 'REMOVED' } });
        } catch { this.logger.warn('Uma imagem aguarda nova tentativa de remoção.'); }
      }
    } catch { this.logger.warn('A limpeza de imagens será tentada novamente.'); }
    finally { this.cleaning = false; }
  }
}

@Controller('uploads')
@ApiTags('Imagens')
class MediaController {
  constructor(private readonly service: Media) {}
  @Post()
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @UseGuards(SessionGuard)
  @Throttle({ default: { limit: 18, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 } }))
  upload(@CurrentAccount() user: Account, @UploadedFile() file?: Express.Multer.File) { return this.service.upload(user, file); }

  @Delete(':id')
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  remove(@CurrentAccount() user: Account, @Param('id', uuidParam) id: string) { return this.service.remove(user, id); }

  @Get(':id/private')
  @ApiBearerAuth()
  @UseGuards(SessionGuard)
  async privateImage(@Param('id', uuidParam) id: string, @CurrentAccount() user: Account) {
    return new StreamableFile(await this.service.read(id, 'main', user), { type: 'image/webp' });
  }

  @Get(':id/public')
  async publicImage(@Param('id', uuidParam) id: string, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(await this.service.read(id, 'main'), { type: 'image/webp' });
  }

  @Get(':id/thumbnail')
  async thumbnail(@Param('id', uuidParam) id: string) {
    return new StreamableFile(await this.service.read(id, 'thumb'), { type: 'image/webp' });
  }
}
@Module({ controllers: [MediaController], providers: [Media] })
export class MediaModule {}
