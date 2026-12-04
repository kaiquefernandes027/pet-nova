import * as argon2 from 'argon2';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Database } from './database';
import { day } from './domain';
import { environment, projectRoot } from './env';
import type { PetStatus, PetType, Role, Species } from '../generated/prisma/client';
import { recalculateMatches } from '../pets/matching';
import { imageVariants } from '../pets/media';

const db = new Database();
const env = environment();
const demoPassword = 'PetNova2027!';
const neighborhoods = [
  { name: 'Centro', publicLat: -22.23, publicLng: -53.34 },
  { name: 'Vila Operária', publicLat: -22.24, publicLng: -53.34 },
  { name: 'Jardim Universitário', publicLat: -22.25, publicLng: -53.35 },
  { name: 'Jardim Alvorada', publicLat: -22.24, publicLng: -53.36 },
];

async function user(email: string, displayName: string, roles: Role[], password = demoPassword) {
  const existing = await db.user.findUnique({ where: { email } });
  if (existing && (!existing.verifiedAt || existing.status !== 'ACTIVE')) throw new Error('A conta precisa estar ativa e verificada.');
  const row = existing ?? await db.user.create({ data: {
    email, displayName, verifiedAt: new Date(), passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
  } });
  await db.userRole.createMany({ data: roles.map((role) => ({ userId: row.id, role })), skipDuplicates: true });
  return row;
}

async function main() {
  await db.settings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  const bootstrap = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (bootstrap || password) {
    if (!bootstrap || !password || password.length < 14) throw new Error('Informe e-mail e senha forte de bootstrap.');
    await user(bootstrap, 'Administração', ['RESIDENT', 'ADMIN'], password);
  }
  const areas = await Promise.all((env.DEMO_MODE ? neighborhoods : neighborhoods.slice(0, 1)).map((area) =>
    db.neighborhood.upsert({ where: { name: area.name }, create: area, update: {} })));
  if (!env.DEMO_MODE) return;
  const admin = await user('admin@petnova.example', 'Administração Demo', ['RESIDENT', 'ADMIN']);
  await user('moderador@petnova.example', 'Moderação Demo', ['RESIDENT', 'MODERATOR']);
  const tutor = await user('tutor@petnova.example', 'Rita Alves', ['RESIDENT']);
  const neighbor = await user('morador@petnova.example', 'Hugo Nunes', ['RESIDENT']);
  const protector = await user('protetor@petnova.example', 'Lia Martins', ['RESIDENT']);
  const now = new Date();
  const fixtures: { code: string; name: string; type: PetType; species: Species; color: string; authorId: string;
    area: number; date: number; description: string; art: string; status?: PetStatus }[] = [
    { code: 'PN-A00000000001', name: 'Mel', type: 'LOST', species: 'DOG', color: 'BROWN', authorId: tutor.id, area: 0, date: 3,
      description: 'Cachorra de porte médio, com mancha branca no peito e coleira azul. Foi vista pela última vez na região central.', art: 'mel' },
    { code: 'PN-A00000000002', name: 'Cão caramelo', type: 'FOUND', species: 'DOG', color: 'BROWN', authorId: neighbor.id, area: 1, date: 2,
      description: 'Cão avistado na região da Vila Operária, tranquilo e com uma coleira azul.', art: 'mel' },
    { code: 'PN-A00000000003', name: 'Lua', type: 'ADOPTION', species: 'CAT', color: 'GRAY', authorId: protector.id, area: 2, date: 2,
      description: 'Gata adulta, calma e acostumada com ambientes internos. Procura uma família disposta a dar tempo para adaptação.', art: 'lua' },
    { code: 'PN-A00000000004', name: 'Pingo', type: 'LOST', species: 'CAT', color: 'GRAY', authorId: tutor.id, area: 2, date: 4,
      description: 'Gato de porte pequeno com peito claro. Atende pelo nome Pingo.', art: 'encontrado' },
    { code: 'PN-A00000000005', name: 'Bento', type: 'ADOPTION', species: 'DOG', color: 'GOLDEN', authorId: protector.id, area: 0, date: 4,
      description: 'Cão jovem, curioso e brincalhão. A família pode combinar uma visita pelo portal.', art: 'mel' },
    { code: 'PN-A00000000006', name: 'Nina', type: 'LOST', species: 'DOG', color: 'GOLDEN', authorId: neighbor.id, area: 3, date: 6,
      description: 'Nina voltou para casa. Sua família autorizou compartilhar a atualização.', art: 'mel', status: 'REUNITED' },
  ];
  const media = resolve(projectRoot, env.MEDIA_DIRECTORY);
  await mkdir(media, { recursive: true });
  for (const [index, item] of fixtures.entries()) {
    const key = 'demo-' + item.code.toLowerCase();
    const versions = await imageVariants(await readFile(resolve(projectRoot, 'apps/web/public/demo', item.art + '.webp')));
    await writeFile(resolve(media, key + '.webp'), versions.main);
    await writeFile(resolve(media, key + '-thumb.webp'), versions.thumb);
    const publishedAt = new Date(now.getTime() - (index + 1) * 60_000);
    const row = await db.publication.upsert({ where: { publicCode: item.code }, update: {}, create: {
      publicCode: item.code, name: item.name, type: item.type, species: item.species, color: item.color, status: item.status ?? 'ACTIVE',
      authorId: item.authorId, neighborhoodId: areas[item.area].id, eventDate: new Date(now.getTime() - item.date * day),
      sex: index === 0 ? 'FEMALE' : null, size: item.species === 'CAT' ? 'SMALL' : 'MEDIUM',
      traits: index <= 1 ? ['coleira azul'] : [], description: item.description, displayResolved: !!item.status,
      custodyStatus: item.type === 'FOUND' ? 'SIGHTED' : null,
      estimatedAge: item.type === 'ADOPTION' ? 'Cerca de 2 anos' : null, vaccinationStatus: item.type === 'ADOPTION' ? 'YES' : null,
      neuterStatus: item.type === 'ADOPTION' ? 'UNKNOWN' : null, conditions: item.type === 'ADOPTION' ? 'Conversa prévia com o responsável.' : null,
      publishedAt, submittedAt: new Date(publishedAt.getTime() - 40 * 60_000), reviewDueAt: new Date(now.getTime() + (item.type === 'ADOPTION' ? 60 : 30) * day),
      updatedAt: publishedAt,
    } });
    await db.upload.upsert({ where: { objectKey: key }, update: {}, create: {
      objectKey: key, ownerId: item.authorId, publicationId: row.id, status: 'READY', caption: 'Ilustração de demonstração',
    } });
    if (item.status === 'REUNITED' && !await db.reunion.count({ where: { lostCaseId: row.id, revokedAt: null } })) {
      await db.reunion.create({ data: { lostCaseId: row.id, declaredById: item.authorId, declaredAt: now } });
    }
    if (!await db.publicationReview.count({ where: { publicationId: row.id, action: 'APPROVE' } })) {
      await db.publicationReview.create({ data: { publicationId: row.id, action: 'APPROVE', reason: 'Dados fictícios de demonstração.', submittedAt: row.submittedAt } });
      await db.auditLog.create({ data: { actorId: admin.id, entityType: 'PUBLICATION', entityId: row.id, action: 'APPROVE' } });
    }
    if (item.type === 'FOUND') await db.$transaction((tx) => recalculateMatches(tx, row.id));
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}).finally(() => db.$disconnect());

