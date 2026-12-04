import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Binoculars, HeartHandshake, Plus } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get, http, patch, post } from '../api';
import { areaOptions, date, fileValue, formValues, Options, petApi, petName, petPath, PrivateImage, Result, Status, textValue, TypeBadge, upload, useAction, useAreas, usePrivate, useSession } from '../common';
import type { ImageRef, OwnPet, Pet, PetType } from '../types';
import { BackLink, Button, Empty, ErrorNotice, Field, Loading, Notice, PageTitle } from '../ui';

export function OwnPublication({ row }: { row: OwnPet }) {
  const { user } = useSession();
  const root = petApi(row.type) + '/' + row.id;
  const adoption = row.type === 'ADOPTION';
  const active = row.status === 'ACTIVE' || row.status === 'RESERVED';
  const editable = ['DRAFT', 'REJECTED', 'IN_REVIEW', 'ACTIVE', 'EXPIRED'].includes(row.status);
  const outcome = row.reunionsLost?.[0] ?? row.reunionsFound?.[0];
  const action = useAction(({ endpoint, data }: { endpoint: string; data?: unknown }) => post(root + '/' + endpoint, data));
  const reunion = useAction((keepPublic: boolean) => post('/reunions', { caseId: row.id, keepPublic }));
  const confirm = useAction((keepPublic: boolean) => post('/reunions/' + outcome?.id + '/confirm', { keepPublic }));
  return <article className="panel stack">
    <div className="list-row"><div><div className="actions"><TypeBadge type={row.type} /><small className="muted">{row.publicCode}</small></div>
      <h2 className="record-title">{petName(row)}</h2><p>{row.neighborhood?.name} · atualizada em {date(row.updatedAt, true)}</p></div><Status value={row.status} /></div>
    {row.reviewDueAt && active && <p className="muted">Prazo de revisão {date(row.reviewDueAt, true)}</p>}
    {row.reviews[0]?.reason && <Notice>{row.reviews[0].reason}</Notice>}
    {!!outcome && <Notice kind="success">{outcome.confirmedAt ? 'Reencontro confirmado pelas duas partes.' : 'Reencontro declarado, aguardando confirmação quando houver outra parte.'}</Notice>}
    <div className="actions">
      {editable && <Button asChild size="small" variant="outline"><Link to={'/meus-casos/' + row.id + '/editar'}>Editar publicação</Link></Button>}
      {row.publishedAt && ['ACTIVE','RESERVED','REUNITED','ADOPTED','EXPIRED','CLOSED'].includes(row.status) && <Button asChild size="small" variant="ghost"><Link to={petPath(row)}>Abrir página pública <ArrowRight size={15} /></Link></Button>}
      {row.status === 'DRAFT' && (row.images.length || row.type === 'FOUND') ? <Button size="small" disabled={action.isPending} onClick={() => action.mutate({ endpoint: 'submit', data: {} })}>Enviar para revisão</Button> : null}
      {row.type === 'LOST' && <Button asChild size="small" variant="outline"><Link to={'/meus-casos/' + row.id + '/avistamentos'}>Avistamentos ({row._count?.sightings ?? 0})</Link></Button>}
      {!adoption && active && <Button asChild size="small" variant="outline"><Link to={'/meus-casos/' + row.id + '/correspondencias'}>Correspondências</Link></Button>}
      {adoption && row.publishedAt && <Button asChild size="small" variant="outline"><Link to={'/minhas-adocoes/' + row.id}>Interessados ({row._count?.applications ?? 0})</Link></Button>}
    </div>
    {!adoption && active && (!outcome || (!outcome.confirmedAt && outcome.declaredById !== user?.id)) && <details>
      <summary>{outcome ? 'Confirmar reencontro' : 'Declarar reencontro'}</summary>
      <form className="stack gap-small" onSubmit={(event) => {
        const keep = formValues(event).has('keep');
        if (outcome) confirm.mutate(keep); else reunion.mutate(keep);
      }}><label className="checkbox"><input name="keep" type="checkbox" /> Autorizo divulgar o reencontro e as informações já públicas.</label>
        <div><Button size="small" type="submit" disabled={reunion.isPending || confirm.isPending}>{outcome ? 'Confirmar que o animal foi reencontrado' : 'Registrar reencontro'}</Button></div>
      </form>
    </details>}
    {active && <details><summary>Encerrar publicação</summary>
      <form className="stack gap-small" onSubmit={(event) => {
        const data = formValues(event);
        action.mutate({ endpoint: 'close', data: { reason: textValue(data, 'reason'), keepPublic: data.has('keep') } });
      }}><Field label="Motivo do encerramento"><textarea name="reason" rows={2} required minLength={5} maxLength={600} /></Field>
        <label className="checkbox"><input name="keep" type="checkbox" /> Autorizo manter o conteúdo original na página encerrada.</label>
        <div><Button size="small" variant="danger" type="submit" disabled={action.isPending}>Confirmar encerramento</Button></div></form>
    </details>}
    {['ACTIVE','EXPIRED','REUNITED','ADOPTED','CLOSED','REJECTED','HIDDEN'].includes(row.status) && <details><summary>Solicitar renovação ou revisão</summary>
      <form className="stack gap-small" onSubmit={(event) => action.mutate({ endpoint: 'renew', data: { reason: textValue(formValues(event), 'reason') } })}>
        <Field label="Justificativa"><textarea name="reason" rows={2} required minLength={5} maxLength={600} /></Field>
        <div><Button size="small" type="submit" variant="outline" disabled={action.isPending}>Enviar pedido</Button></div></form>
    </details>}
    <Result action={action} /><Result action={reunion} message="Reencontro registrado." /><Result action={confirm} message="Reencontro confirmado." />
  </article>;
}

export function Casework() {
  const query = usePrivate<OwnPet[]>('/me/cases');
  return <section className="section-page">
    <PageTitle title="Meus casos" description="Acompanhe publicações, avistamentos e possíveis reencontros."
      action={<Button asChild><Link to="/publicar"><Plus size={17} /> Nova publicação</Link></Button>} />
    <div className="actions"><Button asChild variant="outline"><Link to="/meus-avistamentos"><Binoculars size={17} /> Relatos que enviei</Link></Button>
      <Button asChild variant="outline"><Link to="/notificacoes">Notificações</Link></Button></div>
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}
    {query.data?.length === 0 && <Empty title="Nenhum caso registrado"><Link to="/publicar" className="text-link">Registrar um caso</Link></Empty>}
    <div className="stack">{query.data?.map((row) => <OwnPublication row={row} key={row.id} />)}</div>
  </section>;
}

type Sighting = {
  id: string; caseId: string; observedAt: string; neighborhoodId: string; description: string; status: string;
  neighborhood: { name: string }; images: ImageRef[];
  publication?: { name: string | null; publicCode: string; status: string; reviewDueAt: string | null };
};
function initialLocal(value?: string) { return value ? new Date(new Date(value).getTime() - 4 * 3600_000).toISOString().slice(0, 16) : ''; }

function SightingForm({ code, existing }: { code: string; existing?: Sighting }) {
  const areas = useAreas();
  const navigate = useNavigate();
  const action = useAction(async (data: FormData) => {
    const file = fileValue(data, 'photo');
    const image = file ? await upload(file) : data.has('removePhoto') ? null : existing?.images[0]?.id ?? null;
    const payload = {
      observedAt: textValue(data, 'observedAt') + ':00-04:00', neighborhoodId: textValue(data, 'neighborhoodId'),
      description: textValue(data, 'description'), uploadId: image,
    };
    try {
      return existing ? await patch('/sightings/' + existing.id, payload) : await post('/cases/' + code + '/sightings', payload);
    } catch (error) { if (file && image) await http.delete('/uploads/' + image).catch(() => undefined); throw error; }
  }, () => navigate('/meus-avistamentos'));
  return <form className="panel stack" onSubmit={(event) => action.mutate(formValues(event))}>
    <Notice>O relato é privado. Não se aproxime de um animal em risco nem entre em propriedade privada para fotografá-lo.</Notice>
    <ErrorNotice error={areas.error} />
    <div className="form-grid two">
      <Field label="Data e horário aproximados" help="Horário de Nova Andradina."><input name="observedAt" type="datetime-local" required defaultValue={initialLocal(existing?.observedAt)} /></Field>
      <Field label="Bairro do avistamento"><select name="neighborhoodId" required defaultValue={existing?.neighborhoodId ?? ''}><Options items={areaOptions(areas.data)} blank="Selecione" /></select></Field>
    </div>
    <Field label="O que você observou?"><textarea name="description" rows={5} required minLength={10} maxLength={1500} defaultValue={existing?.description} /></Field>
    <Field label="Foto privada (opcional)"><input name="photo" type="file" accept="image/jpeg,image/png,image/webp" /></Field>
    {!!existing?.images.length && <label className="checkbox"><input name="removePhoto" type="checkbox" /> Remover imagem anterior</label>}
    <div><Button type="submit" disabled={action.isPending || areas.isPending}>{existing ? 'Salvar correção' : 'Enviar relato privado'}</Button></div><Result action={action} />
  </form>;
}

export function SightingPage() {
  const { code, id } = useParams();
  const cases = useQuery({ queryKey: ['publication', '/cases', code], queryFn: () => get<Pet>('/cases/' + code), enabled: !!code });
  const own = usePrivate<Sighting[]>('/me/sightings', !!id);
  const existing = own.data?.find((item) => item.id === id);
  const open = id ? existing?.publication?.status === 'ACTIVE' && existing.status !== 'DISCARDED'
    : cases.data?.type === 'LOST' && cases.data.status === 'ACTIVE';
  return <section className="section-page info-page">
    <BackLink to={code ? '/animais/' + code : '/meus-avistamentos'}>Voltar</BackLink>
    <PageTitle title={id ? 'Corrigir avistamento' : 'Registrar um avistamento'} description={cases.data?.name ? 'Relato sobre ' + cases.data.name : undefined} />
    <ErrorNotice error={own.error ?? cases.error} />
    {(code && cases.isPending || id && own.isPending) && <Loading />}
    {open ? <SightingForm code={code ?? ''} existing={existing} /> :
      ((!!id && !own.isPending) || (!!code && !cases.isPending)) && <Empty title="Este caso não recebe avistamentos agora" />}
  </section>;
}

function SightingCard({ row, own }: { row: Sighting; own: boolean }) {
  const action = useAction((status: string) => patch('/sightings/' + row.id + '/status', { status }));
  return <article className="panel stack">
    <div className="list-row"><div><h2>{own && row.publication?.name ? 'Relato sobre ' + row.publication.name : row.neighborhood.name}</h2>
      <p>{row.neighborhood.name} · {date(row.observedAt, true)}</p></div><Status value={row.status} /></div>
    <p className="pre-line">{row.description}</p>
    {!!row.images.length && <div className="media-grid">{row.images.map(({ id }) => <PrivateImage key={id} id={id} alt="Foto privada do avistamento" />)}</div>}
    <div className="actions">{own
      ? row.publication?.status === 'ACTIVE' && row.status !== 'DISCARDED' && <Button asChild size="small" variant="outline"><Link to={'/meus-avistamentos/' + row.id + '/editar'}>Corrigir relato</Link></Button>
      : Object.entries({ USEFUL: 'Marcar como útil', POSSIBLE_MATCH: 'Possível correspondência', DISCARDED: 'Descartar' }).map(([key, label]) =>
        <Button key={key} size="small" variant="outline" disabled={action.isPending || row.status === key} onClick={() => action.mutate(key)}>{label}</Button>)}</div>
    <Result action={action} />
  </article>;
}
export function Sightings({ own = false }: { own?: boolean }) {
  const { id } = useParams();
  const query = usePrivate<Sighting[]>(own ? '/me/sightings' : '/cases/' + id + '/sightings');
  return <section className="section-page">
    <BackLink to="/meus-casos">Meus casos</BackLink>
    <PageTitle title={own ? 'Avistamentos que enviei' : 'Avistamentos recebidos'} description="Relatos privados vinculados ao caso." />
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}
    {query.data?.length === 0 && <Empty title="Nenhum avistamento registrado" />}
    <div className="stack">{query.data?.map((row) => <SightingCard key={row.id} row={row} own={own} />)}</div>
  </section>;
}

type Match = { id: string; score: number; coverage: number; decision: string | null;
  reasons: { label: string; contribution: number; max: number }[];
  counterpart: Pick<Pet, 'name' | 'type' | 'publicCode' | 'species' | 'neighborhood' | 'images' | 'eventDate'> };
function MatchCard({ row, caseId }: { row: Match; caseId: string }) {
  const action = useAction((decision: string) => post<{ contactId?: string }>('/matches/' + row.id + '/decision', { decision }));
  const reunion = useAction((keepPublic: boolean) => post('/reunions', { caseId, matchId: row.id, keepPublic }));
  const contactId = (action.data as { contactId?: string } | undefined)?.contactId;
  return <article className="panel stack">
    <div className="list-row"><div><h2>{petName(row.counterpart)}</h2><p>{row.counterpart.neighborhood?.name} · {date(row.counterpart.eventDate)}</p></div><TypeBadge type={row.counterpart.type} /></div>
    <div className="scoring"><span><strong>{row.score}/100</strong> Pontuação</span><span><strong>{row.coverage}%</strong> Cobertura dos dados</span></div>
    <details><summary>Entenda a pontuação</summary><ul className="stack gap-small">{row.reasons.map((bit) =>
      <li key={bit.label}>{bit.label} <strong>{bit.contribution}/{bit.max}</strong></li>)}</ul></details>
    <div className="actions"><Button asChild variant="outline" size="small"><Link to={petPath(row.counterpart)}>Ver ocorrência</Link></Button>
      <Button size="small" disabled={action.isPending} onClick={() => action.mutate('ACCEPT')}>{row.decision === 'ACCEPT' ? 'Abrir contato associado' : 'Aceitar para iniciar contato'}</Button>
      <Button variant="ghost" size="small" disabled={action.isPending} onClick={() => action.mutate('DISMISS')}>Descartar sugestão</Button></div>
    {contactId && <Notice kind="success"><Link className="text-link" to={'/mensagens/' + contactId}>Acompanhar conversa</Link></Notice>}
    {row.decision === 'ACCEPT' && <details><summary>Declarar reencontro entre os casos</summary>
      <form className="stack gap-small" onSubmit={(event) => reunion.mutate(formValues(event).has('keep'))}>
        <label className="checkbox"><input type="checkbox" name="keep" /> Autorizo manter minhas informações públicas após a declaração.</label>
        <div><Button type="submit" variant="outline" size="small" disabled={reunion.isPending}><HeartHandshake size={17} /> Registrar reencontro</Button></div></form></details>}
    <Result action={action} /><Result action={reunion} message="O outro responsável recebeu um pedido de confirmação." />
  </article>;
}
export function Matches() {
  const { id } = useParams();
  const query = usePrivate<Match[]>('/cases/' + id + '/matches');
  return <section className="section-page">
    <BackLink to="/meus-casos">Meus casos</BackLink><PageTitle title="Possíveis correspondências" />
    <Notice>A pontuação compara as informações disponíveis. A identidade do animal depende de verificação entre as partes.</Notice>
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}
    {query.data?.length === 0 && <Empty title="Nenhuma sugestão disponível" />}
    <div className="stack">{query.data?.map((row) => <MatchCard row={row} key={row.id} caseId={id!} />)}</div>
  </section>;
}

