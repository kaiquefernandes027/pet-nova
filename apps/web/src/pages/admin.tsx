import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { http, patch, post } from '../api';
import { allowed, date, formValues, Options, petName, PrivateImage, Result, Status, textValue, TypeBadge, useAction, usePrivate, useSession } from '../common';
import type { Area, ImageRef, PetType, ReportTarget, User } from '../types';
import { Button, Empty, ErrorNotice, Field, Loading, Notice, PageTitle } from '../ui';
import { privacyNames } from './account';
import { reasons } from './report';

export function AdminLayout() {
  const { user } = useSession();
  return <section className="section-page">
    <nav className="panel-nav" aria-label="Administração"><NavLink to="/admin" end>Indicadores</NavLink>
      <NavLink to="/admin/moderacao">Revisões</NavLink><NavLink to="/admin/denuncias">Denúncias</NavLink>
      {allowed(user, 'ADMIN') && <><NavLink to="/admin/usuarios">Usuários</NavLink><NavLink to="/admin/governanca">Configurações</NavLink></>}
    </nav><Outlet />
  </section>;
}

const metrics = {
  publishedCases: 'Casos publicados em 30 dias', activeCases: 'Casos ativos', declaredReunions: 'Reencontros declarados',
  confirmedReunions: 'Reencontros confirmados', reunionRate: 'Taxa de reencontro (coorte de 30 dias)', reunionHours: 'Mediana até reencontro',
  usefulSightings: 'Avistamentos úteis', declaredAdoptions: 'Adoções declaradas', confirmedAdoptions: 'Adoções confirmadas',
  moderationHours: 'Mediana até decisão', expirationRate: 'Proporção de expirados', activeUsers: 'Usuários ativos na semana',
};
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
export function Metrics() {
  const query = usePrivate<Record<string, number | null>>('/admin/metrics');
  const items = query.data ? [
    { label: 'Reencontros', declarados: query.data.declaredReunions ?? 0, confirmados: query.data.confirmedReunions ?? 0 },
    { label: 'Adoções', declarados: query.data.declaredAdoptions ?? 0, confirmados: query.data.confirmedAdoptions ?? 0 },
  ] : [];
  return <><PageTitle title="Indicadores de impacto" description="Acompanhe o volume de casos e os resultados informados na plataforma." />
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}
    {query.data && <><div className="metric-grid">{Object.entries(metrics).map(([key, label]) => {
      const value = query.data[key];
      return <article className="panel metric" key={key}><span>{label}</span><strong>{value == null ? '—' :
        key.endsWith('Rate') ? percent.format(value) : number.format(value) + (key.endsWith('Hours') ? ' h' : '')}</strong></article>;
    })}</div>
    <div className="panel stack"><h2>Declarações e confirmações</h2><div className="actions chart-key"><span>■ Declarados</span><span>■ Confirmados</span></div>
      <div aria-hidden="true"><ResponsiveContainer width="100%" height={270}><BarChart data={items}>
        <CartesianGrid strokeDasharray="4 4" vertical={false} /><XAxis dataKey="label" /><YAxis allowDecimals={false} />
        <Tooltip /><Bar dataKey="declarados" name="Declarados" fill="#4d3171" radius={[5, 5, 0, 0]} />
        <Bar dataKey="confirmados" name="Confirmados" fill="#287768" radius={[5, 5, 0, 0]} />
      </BarChart></ResponsiveContainer></div></div></>}
    <Notice>Declarações e confirmações são registradas pelos participantes. Um reencontro vinculado a dois casos conta como um único evento.</Notice>
  </>;
}

const decisions = { APPROVE: 'Aprovar', REJECT: 'Rejeitar', REQUEST_CHANGES: 'Solicitar correções', HIDE: 'Ocultar publicação', REOPEN: 'Retornar para revisão', HIDE_MESSAGE: 'Ocultar mensagem' };
type Decision = keyof typeof decisions;
function Decide({ target, choices, exception }: { target: ReportTarget; choices: Decision[]; exception?: boolean }) {
  const action = useAction((data: FormData) => post('/admin/moderation/actions', {
    target, action: data.get('action'), reason: textValue(data, 'reason'), approveWithoutPhoto: data.has('exception'),
  }));
  return <form className="stack gap-small" onSubmit={(event) => action.mutate(formValues(event))}>
    <div className="form-grid two"><Field label="Decisão"><select name="action"><Options items={Object.fromEntries(choices.map((item) => [item, decisions[item]]))} /></select></Field>
      <Field label="Justificativa da decisão"><input name="reason" required minLength={5} maxLength={1000} /></Field></div>
    {exception && <label className="checkbox"><input name="exception" type="checkbox" /> Aprovar publicação de perdido sem foto neste caso excepcional.</label>}
    <div><Button type="submit" size="small" disabled={action.isPending}>Registrar decisão</Button></div><Result action={action} message="Decisão registrada." />
  </form>;
}
type ReviewItem = { id: string; publicCode: string; name: string | null; species: string; status: string; eventDate: string; type: PetType;
  description?: string; behavior?: string; conditions?: string; custodyStatus?: string; images: ImageRef[];
  neighborhood: { name: string }; reviews: { action: string; reason: string }[] };
export function Reviews() {
  const query = usePrivate<ReviewItem[]>('/admin/moderation');
  return <><PageTitle title="Fila de revisão" description="Confira informações, imagens e pedidos de correção antes da publicação." />
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}{query.data?.length === 0 && <Empty title="Fila vazia" />}
    <div className="stack">{query.data?.map((row) => <article className="panel stack" key={row.id}>
      <div className="list-row"><div><div className="actions"><TypeBadge type={row.type} /><small>{row.publicCode}</small></div>
        <h2 className="record-title">{petName(row)}</h2><p>{row.neighborhood.name} · {date(row.eventDate)}</p></div><Status value={row.status} /></div>
        {row.description && <p className="pre-line">{row.description}</p>}{row.behavior && <p>{row.behavior}</p>}{row.conditions && <p>{row.conditions}</p>}
        {row.reviews.map(({ reason, action }, index) => <Notice key={action + index}>{reason}</Notice>)}
        {row.images.length > 0 && <div className="media-grid">{row.images.map(({ id }) => <PrivateImage id={id} key={id} />)}</div>}
        <Decide target={{ kind: 'PUBLICATION', id: row.id }} choices={row.status === 'HIDDEN' ? ['REOPEN'] : ['APPROVE','REQUEST_CHANGES','REJECT','HIDE']}
          exception={row.type === 'LOST' && !row.images.length} />
    </article>)}</div>
  </>;
}

type Report = { id: string; reason: keyof typeof reasons; description: string; status: string; resolution?: string; createdAt: string;
  publication?: { id: string; name: string | null; publicCode: string; status: string }; message?: { id: string; body: string; hiddenAt?: string };
  reportedUser?: { id: string; displayName: string; status: string };
};
function ReportCard({ row }: { row: Report }) {
  const resolve = useAction((data: FormData) => patch('/admin/reports/' + row.id, { status: data.get('status'), reason: textValue(data, 'reason') }));
  return <article className="panel stack">
    <div className="list-row"><div><h2>{row.publication?.name ?? row.reportedUser?.displayName ?? (row.message ? 'Mensagem privada' : row.publication?.publicCode)}</h2>
      <p>{reasons[row.reason]} · {date(row.createdAt, true)}</p></div><Status value={row.status} /></div>
    <p className="pre-line">{row.description}</p>
    {row.message && <blockquote className="bubble">{row.message.body}</blockquote>}
    {row.resolution && <Notice>{row.resolution}</Notice>}
    {row.status === 'OPEN' && <>
      {row.publication && ['ACTIVE','RESERVED','REUNITED','ADOPTED','EXPIRED','CLOSED','IN_REVIEW'].includes(row.publication.status) &&
        <details><summary>Ocultar publicação denunciada</summary><Decide target={{ kind: 'PUBLICATION', id: row.publication.id }} choices={['HIDE']} /></details>}
      {row.message && !row.message.hiddenAt && <details><summary>Ocultar mensagem denunciada</summary><Decide target={{ kind: 'MESSAGE', id: row.message.id }} choices={['HIDE_MESSAGE']} /></details>}
      {row.reportedUser && <Link className="text-link" to="/admin/usuarios">Gerenciar usuário denunciado</Link>}
      <form className="stack" onSubmit={(event) => resolve.mutate(formValues(event))}>
        <div className="form-grid two"><Field label="Conclusão"><select name="status"><option value="RESOLVED">Resolver</option><option value="DISMISSED">Arquivar</option></select></Field>
          <Field label="Justificativa da conclusão"><input name="reason" required minLength={5} maxLength={1000} /></Field></div>
        <div><Button type="submit" variant="outline" size="small" disabled={resolve.isPending}>Concluir denúncia</Button></div><Result action={resolve} />
      </form>
    </>}
  </article>;
}
export function Reports() {
  const query = usePrivate<Report[]>('/admin/reports');
  return <><PageTitle title="Denúncias privadas" description="Revise os relatos e registre a decisão da moderação." />
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}{query.data?.length === 0 && <Empty title="Nenhuma denúncia registrada" />}
    <div className="stack">{query.data?.map((row) => <ReportCard key={row.id} row={row} />)}</div>
  </>;
}

function UserCard({ row }: { row: User & { status: string } }) {
  const action = useAction((data: FormData) => {
    const field = data.get('action');
    return patch('/admin/users/' + row.id + '/status', {
      ...(field === 'grant' || field === 'revoke' ? { moderator: field === 'grant' } : { status: field }),
      reason: textValue(data, 'reason'),
    });
  });
  return <article className="panel stack"><div className="list-row"><div><h2>{row.displayName}</h2><p>{row.email} · {row.roles.map(({ role }) => ({ ADMIN: 'Administrador', MODERATOR: 'Moderador', RESIDENT: 'Morador' })[role]).join(', ')}</p></div><Status value={row.status} /></div>
    {!allowed(row, 'ADMIN') && <form className="stack gap-small" onSubmit={(event) => action.mutate(formValues(event))}>
      <div className="form-grid two"><Field label="Ação na conta"><select name="action">
        {row.status === 'ACTIVE' ? <option value="SUSPENDED">Suspender conta</option> : <option value="ACTIVE">Reativar conta</option>}
        {allowed(row, 'MODERATOR') ? <option value="revoke">Revogar moderação</option> : <option value="grant">Conceder moderação</option>}
      </select></Field><Field label="Motivo administrativo"><input name="reason" minLength={5} maxLength={1000} required /></Field></div>
      <div><Button type="submit" size="small" variant="outline" disabled={action.isPending}>Aplicar ação</Button></div><Result action={action} />
    </form>}
  </article>;
}
export function Users() {
  const query = usePrivate<(User & { status: string })[]>('/admin/users');
  return <><PageTitle title="Usuários e permissões" /><ErrorNotice error={query.error} />{query.isPending && <Loading />}
    <div className="stack">{query.data?.map((row) => <UserCard key={row.id} row={row} />)}</div></>;
}

const settingFields = {
  reviewDays: 'Revisão de casos (dias)', adoptionDays: 'Revisão de adoções (dias)', reserveDays: 'Validade da reserva (dias)',
  minimumScore: 'Pontuação mínima', minimumCoverage: 'Cobertura mínima (%)', areaWeight: 'Peso da região', dateWeight: 'Peso das datas',
  colorWeight: 'Peso da cor', sizeWeight: 'Peso do porte', sexWeight: 'Peso do sexo', traitsWeight: 'Peso das características',
};
type Config = Record<keyof typeof settingFields, number>;
type Privacy = { id: string; type: keyof typeof privacyNames; status: string; details?: string; resolution?: string; user: { displayName: string } };
type Audit = { id: string; action: string; entityType: string; reason?: string; createdAt: string };
type Channel = { id: string; title: string; url: string; active: boolean; checkedAt: string };
function SettingsForm({ row }: { row: Config }) {
  const change = useAction((form: FormData) => http.put('/admin/settings', Object.fromEntries(Object.keys(settingFields).map((field) => [field, Number(form.get(field))]))));
  return <form className="panel stack" onSubmit={(event) => change.mutate(formValues(event))}>
    <h2>Prazos e correspondências</h2><p>Os pesos devem somar 100. As sugestões ativas são recalculadas após salvar.</p>
    <div className="form-grid">{Object.entries(settingFields).map(([key, label]) => <Field label={label} key={key}><input type="number" min={key.endsWith('Days') ? 1 : 0}
      max={key.endsWith('Days') ? key === 'reserveDays' ? 60 : 365 : 100} required name={key} defaultValue={row[key as keyof Config]} /></Field>)}</div>
    <Button type="submit" disabled={change.isPending}>Salvar parâmetros</Button><Result action={change} message="Parâmetros atualizados." />
  </form>;
}

function AreaForm({ row }: { row?: Area }) {
  const action = useAction((form: FormData) => {
    const payload = { name: textValue(form, 'name'), publicLat: Number(form.get('lat')), publicLng: Number(form.get('lng')), active: form.has('active') };
    return row ? patch('/admin/neighborhoods/' + row.id, payload) : post('/admin/neighborhoods', payload);
  });
  return <form className="stack gap-small" onSubmit={(event) => {
    const element = event.currentTarget;
    action.mutate(formValues(event), { onSuccess: () => { if (!row) element.reset(); } });
  }}><div className="form-grid"><Field label={row ? 'Nome de ' + row.name : 'Novo bairro'}><input name="name" minLength={2} maxLength={100} required defaultValue={row?.name} /></Field>
    <Field label="Latitude pública aproximada"><input type="number" name="lat" step="any" required defaultValue={row?.publicLat} /></Field>
    <Field label="Longitude pública aproximada"><input type="number" name="lng" step="any" required defaultValue={row?.publicLng} /></Field></div>
    <div className="actions"><label className="checkbox"><input type="checkbox" name="active" defaultChecked={row?.active ?? true} /> Ativo</label>
      <Button type="submit" size="small" variant="outline" disabled={action.isPending}>{row ? 'Salvar bairro' : 'Adicionar bairro'}</Button></div><Result action={action} />
  </form>;
}
function ChannelForm({ row }: { row?: Channel }) {
  const action = useAction((form: FormData) => {
    const payload = { title: textValue(form, 'title'), url: textValue(form, 'url'), active: form.has('active'), verified: form.has('verified') };
    return row ? patch('/admin/guidance/' + row.id, payload) : post('/admin/guidance', payload);
  });
  return <form className="stack gap-small" onSubmit={(event) => action.mutate(formValues(event))}>
    <div className="form-grid two"><Field label="Nome do canal oficial"><input name="title" required minLength={3} maxLength={140} defaultValue={row?.title} /></Field>
      <Field label="Link HTTPS"><input type="url" name="url" required defaultValue={row?.url} /></Field></div>
    <div className="actions"><label className="checkbox"><input type="checkbox" name="verified" required /> Conferi a fonte antes de publicar</label>
      <label className="checkbox"><input type="checkbox" name="active" defaultChecked={row?.active ?? true} /> Visível</label>
      <Button type="submit" variant="outline" size="small" disabled={action.isPending}>{row ? 'Salvar canal' : 'Adicionar canal'}</Button></div><Result action={action} />
  </form>;
}
function PrivacyCard({ row }: { row: Privacy }) {
  const decide = useAction((form: FormData) => patch('/admin/privacy-requests/' + row.id, { status: form.get('status'), resolution: textValue(form, 'resolution') }));
  return <article className="bordered-row stack"><div className="list-row"><h3>{privacyNames[row.type]} · {row.user.displayName}</h3><Status value={row.status} /></div>
    {row.details && <p className="pre-line">{row.details}</p>}{row.resolution && <p className="pre-line">{row.resolution}</p>}
    {row.status === 'OPEN' && <form className="stack" onSubmit={(event) => {
      const form = formValues(event);
      if (row.type !== 'DELETION' || form.get('status') !== 'FULFILLED' || window.confirm('Atender à exclusão e encerrar a conta?')) decide.mutate(form);
    }}><div className="form-grid two"><Field label="Decisão de privacidade"><select name="status"><option value="FULFILLED">Atender</option><option value="DENIED">Indeferir</option></select></Field>
      <Field label="Resposta ao titular"><textarea name="resolution" required minLength={8} maxLength={2000} rows={2} /></Field></div>
      <div><Button type="submit" size="small" variant="outline" disabled={decide.isPending}>Registrar resposta</Button></div><Result action={decide} /></form>}
  </article>;
}
export function Governance() {
  const settings = usePrivate<Config>('/admin/settings');
  const areas = usePrivate<Area[]>('/admin/neighborhoods');
  const channels = usePrivate<Channel[]>('/admin/guidance');
  const privacy = usePrivate<Privacy[]>('/admin/privacy-requests');
  const audit = usePrivate<Audit[]>('/admin/audit');
  return <><PageTitle title="Configurações e auditoria" />
    <ErrorNotice error={settings.error ?? areas.error ?? channels.error ?? privacy.error ?? audit.error} />{settings.isPending && <Loading />}
    {settings.data && <SettingsForm row={settings.data} />}
    <section className="panel stack"><h2>Bairros e pontos aproximados</h2><p>Use somente centros de regiões públicas.</p>
      <AreaForm />{areas.data?.map((row) => <details className="bordered-row" key={row.id}><summary>{row.name}</summary><AreaForm row={row} /></details>)}</section>
    <section className="panel stack"><h2>Canais verificados</h2><ChannelForm />
      {channels.data?.map((row) => <details className="bordered-row" key={row.id}><summary>{row.title}</summary><ChannelForm row={row} /></details>)}</section>
    <section className="panel stack"><h2>Solicitações de privacidade</h2>{privacy.data?.length === 0 && <p>Nenhuma solicitação.</p>}
      {privacy.data?.map((row) => <PrivacyCard row={row} key={row.id} />)}</section>
    <section className="panel stack"><h2>Auditoria</h2>{audit.data?.length === 0 && <p>Nenhuma ação registrada.</p>}
      {audit.data?.map((row) => <div className="bordered-row" key={row.id}><strong>{row.action} · {row.entityType}</strong>
        <p className="muted">{date(row.createdAt, true)}{row.reason ? ' · ' + row.reason : ''}</p></div>)}</section>
  </>;
}
