import { expect, request as connect, test as base, type APIRequestContext, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import pg from 'pg';
import QRCode from 'qrcode';
import sharp from 'sharp';

const test = base.extend({
  request: async ({ baseURL }, use, testInfo) => {
    const hash = createHash('sha256').update(testInfo.title).digest();
    const client = await connect.newContext({ baseURL, extraHTTPHeaders: { 'X-Forwarded-For': '198.18.' + hash[0] + '.' + Math.max(1, hash[1]) } });
    try { await use(client); }
    finally { await client.dispose(); }
  },
});
const password = 'PetNova2027!';
const api = (path: string) => '/api/v1' + path;
const lostCode = 'PN-A00000000001';
const foundCode = 'PN-A00000000002';
const adoptionCode = 'PN-A00000000003';

async function login(request: APIRequestContext, name: string) {
  const response = await request.post(api('/auth/login'), { data: { email: name + '@petnova.example', password } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const result = await response.json();
  return { headers: { Authorization: 'Bearer ' + result.accessToken }, id: result.user.id };
}
async function loginUi(page: Page, name: string) {
  await page.goto('/entrar');
  await page.getByLabel('E-mail', { exact: true }).fill(name + '@petnova.example');
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page).toHaveURL(/\/meus-casos/);
}
async function putPhoto(request: APIRequestContext, headers: Record<string, string>, data: Buffer) {
  return request.post(api('/uploads'), { headers, multipart: { file: { name: 'imagem.jpg', mimeType: 'image/jpeg', buffer: data } } });
}
const pastDay = (days: number) => new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);

test('catálogo a 360 px, mapa por bairro e cartaz com QR para o link oficial', async ({ page, request, baseURL }) => {
  await page.setViewportSize({ width: 360, height: 840 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Reencontre seu pet com ajuda da cidade.' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Pular para o conteúdo' })).toBeFocused();
  await page.getByRole('link', { name: 'Perdidos', exact: true }).click();
  await page.getByRole('searchbox').fill('coleira azul');
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Mel', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Nina', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByRole('link', { name: 'Mel', exact: true }).click();
  await page.getByRole('link', { name: 'Abrir cartaz' }).click();
  const canvas = page.getByRole('img', { name: /Cartaz de Mel/ });
  await expect(canvas).toBeVisible();
  const png = Buffer.from((await canvas.getAttribute('src'))!.split(',')[1], 'base64');
  const { data, info } = await sharp(png).extract({ left: 679, top: 895, width: 173, height: 173 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const qr = QRCode.create(new URL('/p/' + lostCode, baseURL!).toString(), { errorCorrectionLevel: 'M' }).modules;
  let errors = 0;
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) {
    const px = Math.floor((x + 2.5) * info.width / (qr.size + 4));
    const py = Math.floor((y + 2.5) * info.height / (qr.size + 4));
    if ((data[(py * info.width + px) * info.channels] < 128) !== !!qr.get(y, x)) errors++;
  }
  expect(errors).toBe(0);
  const share = await request.get('/p/' + lostCode);
  expect(await share.text()).toContain('property="og:title" content="Mel · Pet Nova"');
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  await page.goto('/mapa');
  await expect(page.getByRole('region', { name: 'Mapa de regiões aproximadas' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Lista equivalente ao mapa' })).toBeVisible();
  const points = (await (await request.get(api('/cases/map'))).json()).items;
  expect(points.some((row: { publicCode: string }) => row.publicCode === lostCode)).toBeTruthy();
  expect(Object.keys(points[0]).sort()).toEqual(['name','neighborhood','publicCode','species','type'].sort());
  expect(points[0].neighborhood.publicLat * 100).toBeCloseTo(Math.round(points[0].neighborhood.publicLat * 100), 6);
});

test('publicação pelo navegador, revisão, upload validado e acesso por proprietário', async ({ page, request, browser }) => {
  const third = await login(request, 'morador');
  await loginUi(page, 'tutor');
  await page.goto('/publicar/perdido');
  await page.getByLabel('Nome do animal (opcional)').fill('Safira da Vila');
  await page.getByLabel('Espécie').selectOption('DOG');
  await page.getByLabel('Cor predominante').selectOption('BROWN');
  await page.getByLabel('Bairro ou região').selectOption({ label: 'Centro' });
  await page.getByLabel('Data do desaparecimento').fill(pastDay(2));
  await page.getByLabel('Descrição pública').fill('Foi vista na região central, usando uma coleira colorida.');
  await page.getByLabel('Observações privadas').fill('Detalhe que só o tutor pode consultar.');
  await page.getByLabel('Adicionar fotos').setInputFiles('apps/web/public/demo/mel.webp');
  await page.getByRole('button', { name: 'Enviar para revisão' }).click();
  const own = page.getByRole('article').filter({ hasText: 'Safira da Vila' });
  await expect(own.getByText('Em revisão', { exact: true })).toBeVisible();
  const code = (await own.getByText(/^PN-/).textContent())!;
  expect((await request.get(api('/cases/' + code))).status()).toBe(404);
  const invalid = await putPhoto(request, third.headers, Buffer.from('arquivo disfarçado de imagem'));
  expect(invalid.status()).toBe(400);

  const origin = new URL(page.url()).origin;
  const moderator = await browser.newPage();
  try {
    await moderator.goto(origin + '/entrar');
    await moderator.getByLabel('E-mail', { exact: true }).fill('moderador@petnova.example');
    await moderator.getByLabel('Senha', { exact: true }).fill(password);
    await moderator.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(moderator).toHaveURL(/\/meus-casos/);
    await moderator.goto(origin + '/admin/moderacao');
    const target = moderator.getByRole('article').filter({ hasText: 'Safira da Vila' });
    await expect(target.getByRole('img', { name: 'Imagem enviada' })).toBeVisible();
    const edit = await own.getByRole('link', { name: 'Editar publicação' }).getAttribute('href');
    const id = edit!.split('/')[2];
    expect((await request.post(api('/cases/' + id + '/close'), { headers: third.headers, data: { reason: 'Não posso encerrar este caso.' } })).status()).toBe(404);
    await target.getByLabel('Justificativa da decisão').fill('Fotos e descrição conferidas para publicação.');
    await target.getByRole('button', { name: 'Registrar decisão' }).click();
    await expect(target).toHaveCount(0);
    const row = await (await request.get(api('/cases/' + code))).json();
    expect(row.name).toEqual('Safira da Vila');
    expect(row).not.toHaveProperty('privateNotes');
    expect(row).not.toHaveProperty('authorId');
    expect((await request.get(api('/uploads/' + row.images[0].id + '/public'))).ok()).toBeTruthy();
    const report = await request.post(api('/reports'), { headers: third.headers, data: {
      target: { kind: 'PUBLICATION', id: code }, reason: 'INCORRECT', description: 'Este relato de teste solicita uma revisão de dados.',
    } });
    expect(report.ok(), await report.text()).toBeTruthy();
    const staff = await login(request, 'moderador');
    const hidden = await request.post(api('/admin/moderation/actions'), { headers: staff.headers, data: {
      target: { kind: 'PUBLICATION', id }, action: 'HIDE', reason: 'Ocultação de demonstração após análise.',
    } });
    expect(hidden.ok(), await hidden.text()).toBeTruthy();
    expect((await request.get(api('/cases/' + code))).status()).toBe(404);
    expect((await request.get(api('/uploads/' + row.images[0].id + '/public'))).status()).toBe(404);
  } finally { await moderator.close(); }
});

test('relato privado, fotos recodificadas, bloqueio e reencontro sem dupla contagem', async ({ request }) => {
  const tutor = await login(request, 'tutor');
  const neighbor = await login(request, 'morador');
  const other = await login(request, 'protetor');
  const admin = await login(request, 'admin');
  const cases = await (await request.get(api('/me/cases'), { headers: tutor.headers })).json();
  const lost = cases.find((row: { publicCode: string }) => row.publicCode === lostCode);
  const found = (await (await request.get(api('/me/cases'), { headers: neighbor.headers })).json()).find((row: { publicCode: string }) => row.publicCode === foundCode);
  const match = (await (await request.get(api('/cases/' + lost.id + '/matches'), { headers: tutor.headers })).json()).find((row: { counterpart: { publicCode: string } }) => row.counterpart.publicCode === foundCode);
  expect(match.coverage).toBeLessThan(100);
  expect(match.score).toBeGreaterThanOrEqual(60);

  const inputImage = await sharp({ create: { width: 48, height: 32, channels: 3, background: 'purple' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  expect((await sharp(inputImage).metadata()).exif).toBeTruthy();
  const upload = await putPhoto(request, neighbor.headers, inputImage);
  expect(upload.ok(), await upload.text()).toBeTruthy();
  const photo = (await upload.json()).id;
  const sighting = await request.post(api('/cases/' + lostCode + '/sightings'), { headers: neighbor.headers, data: {
    observedAt: new Date(Date.now() - 3600_000).toISOString(), neighborhoodId: found.neighborhoodId, description: 'Visto perto da praça sem qualquer aproximação.', uploadId: photo,
  } });
  expect(sighting.ok(), await sighting.text()).toBeTruthy();
  expect((await request.get(api('/cases/' + lost.id + '/sightings'), { headers: other.headers })).status()).toBe(404);
  expect((await request.get(api('/uploads/' + photo + '/public'))).status()).toBe(404);
  const encoded = await request.get(api('/uploads/' + photo + '/private'), { headers: tutor.headers });
  expect(encoded.ok(), await encoded.text()).toBeTruthy();
  expect((await sharp(await encoded.body()).metadata()).exif).toBeUndefined();

  const accept = await request.post(api('/matches/' + match.id + '/decision'), { headers: tutor.headers, data: { decision: 'ACCEPT' } });
  expect(accept.ok(), await accept.text()).toBeTruthy();
  const thread = (await accept.json()).contactId;
  expect((await request.patch(api('/contacts/' + thread + '/status'), { headers: neighbor.headers, data: { status: 'ACCEPTED' } })).ok()).toBeTruthy();
  const message = await request.post(api('/contacts/' + thread + '/messages'), { headers: tutor.headers, data: { body: 'Posso descrever a coleira em particular.' } });
  expect(message.ok(), await message.text()).toBeTruthy();
  expect((await request.get(api('/contacts/' + thread + '/messages'), { headers: other.headers })).status()).toBe(404);
  expect((await request.post(api('/users/' + tutor.id + '/block'), { headers: neighbor.headers })).ok()).toBeTruthy();
  expect((await request.post(api('/contacts/' + thread + '/messages'), { headers: tutor.headers, data: { body: 'Outra tentativa de contato.' } })).status()).toBe(403);
  const before = await (await request.get(api('/admin/metrics'), { headers: admin.headers })).json();
  const declare = await request.post(api('/reunions'), { headers: tutor.headers, data: { caseId: lost.id, matchId: match.id } });
  expect(declare.ok(), await declare.text()).toBeTruthy();
  const event = (await declare.json()).id;
  expect((await (await request.get(api('/cases/' + foundCode))).json()).status).toBe('ACTIVE');
  expect((await request.post(api('/reunions/' + event + '/confirm'), { headers: neighbor.headers, data: {} })).ok()).toBeTruthy();
  const after = await (await request.get(api('/admin/metrics'), { headers: admin.headers })).json();
  expect(after.declaredReunions).toBe(before.declaredReunions + 1);
  expect(after.confirmedReunions).toBe(before.confirmedReunions + 1);
  expect((await (await request.get(api('/cases/' + foundCode))).json()).status).toBe('REUNITED');
  expect((await request.get('/p/' + lostCode)).ok()).toBeTruthy();
});

test('reserva concorrente de adoção, encerramento e confirmação com permissões', async ({ request }) => {
  const owner = await login(request, 'protetor');
  const first = await login(request, 'tutor');
  const second = await login(request, 'morador');
  const answers = { availability: 'Posso cuidar de manhã e à noite todos os dias.', householdAgrees: true, otherAnimals: 'Não', safeSpace: 'Ambiente interno seguro com janelas protegidas.' };
  const [a, b] = await Promise.all([first, second].map(({ headers }) => request.post(api('/adoptions/' + adoptionCode + '/applications'), { headers, data: answers })));
  expect(a.ok(), await a.text()).toBeTruthy();
  expect(b.ok(), await b.text()).toBeTruthy();
  const one = await a.json();
  const two = await b.json();
  const [left, right] = await Promise.all([one, two].map((row) => request.patch(api('/adoption-applications/' + row.id + '/status'), {
    headers: owner.headers, data: { status: 'RESERVED' },
  })));
  expect([left.status(), right.status()].sort()).toEqual([200, 409]);
  const [selected, adopter, other] = left.ok() ? [one, first, second] : [two, second, first];
  const mine = (await (await request.get(api('/me/adoption-applications'), { headers: other.headers })).json());
  expect(mine.some((row: { id: string }) => row.id === selected.id)).toBeFalsy();
  expect((await request.post(api('/adoption-applications/' + selected.id + '/complete'), { headers: other.headers, data: {} })).status()).toBe(404);
  const completed = await request.post(api('/adoption-applications/' + selected.id + '/complete'), { headers: owner.headers, data: {} });
  expect(completed.ok(), await completed.text()).toBeTruthy();
  const outcome = (await completed.json()).id;
  expect((await request.post(api('/adoption-outcomes/' + outcome + '/confirm'), { headers: adopter.headers })).ok()).toBeTruthy();
  const detail = await (await request.get(api('/adoptions/' + adoptionCode))).json();
  expect(detail.status).toBe('ADOPTED');
  expect(detail.name).toBeNull();
});

test('expiração bloqueia interação, privacidade registra pedido e a PWA informa que está offline', async ({ request, page, context }) => {
  const user = await login(request, 'tutor');
  const requestPrivacy = await request.post(api('/users/me/privacy-requests'), { headers: user.headers, data: { type: 'DELETION', details: 'Pedido de teste para conferência da equipe.' } });
  expect(requestPrivacy.ok(), await requestPrivacy.text()).toBeTruthy();
  const database = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await database.connect();
  try {
    await database.query('UPDATE "Publication" SET "reviewDueAt" = now() WHERE "publicCode" = $1 AND "status" = \'ACTIVE\'', ['PN-A00000000004']);
  } finally { await database.end(); }
  expect((await (await request.get(api('/cases/PN-A00000000004'))).json()).status).toBe('EXPIRED');
  const active = (await (await request.get(api('/cases'))).json()).items;
  expect(active.some((item: { publicCode: string }) => item.publicCode === 'PN-A00000000004')).toBeFalsy();
  await page.goto('/');
  const operator = await login(request, 'admin');
  const privacyId = (await requestPrivacy.json()).id;
  const decision = await request.patch(api('/admin/privacy-requests/' + privacyId), {
    headers: operator.headers, data: { status: 'FULFILLED', resolution: 'Conta de demonstração excluída a pedido do titular.' },
  });
  expect(decision.ok(), await decision.text()).toBeTruthy();
  expect((await request.get(api('/users/me'), { headers: user.headers })).status()).toBe(401);
  expect((await request.get(api('/cases/PN-A00000000004'))).status()).toBe(404);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Você está sem conexão' })).toBeVisible();
  expect(await page.evaluate(() => caches.match('/api/v1/notifications').then(Boolean))).toBeFalsy();
});



test('cadastro exige maioridade, e-mail verificado e sessões revogadas após recuperação', async ({ request }) => {
  const credentials = { email: 'leitor-teste@petnova.example', password: 'PetNovaSenhaTeste123!' };
  const fields = { ...credentials, displayName: 'Moradora de teste' };
  expect((await request.post(api('/auth/register'), { data: { ...fields, adult: false } })).status()).toBe(400);
  const created = await request.post(api('/auth/register'), { data: { ...fields, adult: true } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const url = new URL((await created.json()).verificationUrl);
  expect((await request.post(api('/auth/login'), { data: credentials })).status()).toBe(403);
  const verify = new URLSearchParams(url.hash.slice(1)).get('token');
  expect((await request.post(api('/auth/verify-email'), { data: { token: verify } })).ok()).toBeTruthy();
  const login = await request.post(api('/auth/login'), { data: credentials });
  expect(login.ok(), await login.text()).toBeTruthy();
  const firstToken = (await login.json()).accessToken;
  const refreshed = await request.post(api('/auth/refresh'));
  expect(refreshed.ok(), await refreshed.text()).toBeTruthy();
  const resetUrl = new URL((await (await request.post(api('/auth/forgot-password'), { data: { email: credentials.email } })).json()).resetUrl);
  const reset = new URLSearchParams(resetUrl.hash.slice(1)).get('token');
  const replaced = 'PetNovaNovaSenha456!';
  expect((await request.post(api('/auth/reset-password'), { data: { token: reset, password: replaced } })).ok()).toBeTruthy();
  expect((await request.get(api('/users/me'), { headers: { Authorization: 'Bearer ' + firstToken } })).status()).toBe(401);
  expect((await request.post(api('/auth/login'), { data: { email: credentials.email, password: replaced } })).ok()).toBeTruthy();
});
