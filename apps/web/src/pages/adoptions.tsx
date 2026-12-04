import { HeartHandshake, Plus } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { patch, post } from '../api';
import { date, formValues, petName, Result, Status, textValue, useAction, usePrivate } from '../common';
import type { OwnPet, Pet } from '../types';
import { BackLink, Button, Empty, ErrorNotice, Field, Loading, Notice, PageTitle } from '../ui';
import { OwnPublication } from './casework';

type Outcome = { id: string; declaredAt: string; confirmedAt: string | null; revokedAt?: string | null };
type Application = { id: string; status: string; reservedUntil: string | null; applicant?: { displayName: string }; createdAt: string;
  listing?: Pick<Pet, 'publicCode' | 'name' | 'status'>; outcome: Outcome | null;
  answers: { availability?: string; householdAgrees?: boolean; otherAnimals?: string; safeSpace?: string };
};

export function MyAdoptions() {
  const notices = usePrivate<OwnPet[]>('/me/adoptions');
  const sent = usePrivate<Application[]>('/me/adoption-applications');
  return <section className="section-page"><PageTitle title="Minhas adoções" description="Gerencie anúncios e acompanhe suas manifestações de interesse."
    action={<Button asChild><Link to="/publicar/adocao"><Plus size={17} /> Publicar para adoção</Link></Button>} />
    <ErrorNotice error={notices.error ?? sent.error} />{(notices.isPending || sent.isPending) && <Loading />}
    <section className="stack"><h2>Meus anúncios</h2>{notices.data?.length === 0 && <Empty title="Nenhum anúncio de adoção" />}
      {notices.data?.map((row) => <OwnPublication row={row} key={row.id} />)}</section>
    <section className="stack"><h2>Interesses que enviei</h2>{sent.data?.length === 0 && <Empty title="Nenhum interesse registrado" />}
      {sent.data?.map((row) => <ApplicationCard row={row} key={row.id} owner={false} />)}</section>
  </section>;
}

function ApplicationCard({ row, owner, open = true }: { row: Application; owner: boolean; open?: boolean }) {
  const action = useAction((body: { status: string; reason?: string }) => patch('/adoption-applications/' + row.id + '/status', body));
  const complete = useAction((keepPublic: boolean) => post('/adoption-applications/' + row.id + '/complete', { keepPublic }));
  const confirm = useAction(() => post('/adoption-outcomes/' + row.outcome?.id + '/confirm'));
  const current = ['PENDING', 'REVIEWING', 'RESERVED'].includes(row.status);
  return <article className="panel stack">
    <div className="list-row"><div><h2>{owner ? row.applicant?.displayName : row.listing?.name ?? row.listing?.publicCode}</h2><p>Solicitada em {date(row.createdAt, true)}</p></div><Status value={row.status} /></div>
    {row.reservedUntil && <Notice kind="warning">Reserva até {date(row.reservedUntil, true)}</Notice>}
    {owner && Object.keys(row.answers).length > 0 && <dl className="description-list"><div><dt>Disponibilidade</dt><dd>{row.answers.availability}</dd></div>
      <div><dt>Concordância da casa</dt><dd>{row.answers.householdAgrees ? 'Sim' : 'Ainda não'}</dd></div>
      <div><dt>Outros animais</dt><dd>{row.answers.otherAnimals}</dd></div><div><dt>Espaço disponível</dt><dd>{row.answers.safeSpace}</dd></div></dl>}
    <div className="actions">
      {!owner && row.listing && <Button asChild variant="outline" size="small"><Link to={'/adocao/' + row.listing.publicCode}>Ver anúncio</Link></Button>}
      {current && <Button asChild variant="ghost" size="small"><Link to="/mensagens">Abrir mensagens</Link></Button>}
      {owner && open && current && <>
        {row.status === 'PENDING' && <Button variant="outline" size="small" disabled={action.isPending} onClick={() => action.mutate({ status: 'REVIEWING' })}>Colocar em análise</Button>}
        {row.status !== 'RESERVED' && <Button size="small" disabled={action.isPending} onClick={() => action.mutate({ status: 'RESERVED' })}>Reservar para este interessado</Button>}
        <Button variant="ghost" size="small" disabled={action.isPending} onClick={() => action.mutate({ status: 'DECLINED' })}>Recusar solicitação</Button>
      </>}
      {!owner && current && ['ACTIVE','RESERVED'].includes(row.listing?.status ?? '') &&
        <Button variant="outline" size="small" disabled={action.isPending} onClick={() => action.mutate({ status: 'CANCELLED' })}>Cancelar minha solicitação</Button>}
    </div>
    {owner && open && row.status === 'RESERVED' && <><details><summary>Renovar reserva</summary>
      <form className="stack" onSubmit={(event) => action.mutate({ status: 'RESERVED', reason: textValue(formValues(event), 'reason') })}>
        <Field label="Justificativa da renovação"><input name="reason" minLength={5} maxLength={600} required /></Field>
        <div><Button type="submit" size="small" variant="outline" disabled={action.isPending}>Confirmar renovação</Button></div></form></details>
      <details><summary>Informar conclusão da adoção</summary><form className="stack" onSubmit={(event) => complete.mutate(formValues(event).has('keep'))}>
        <label className="checkbox"><input type="checkbox" name="keep" /> Autorizo manter o anúncio público com a situação de adoção concluída.</label>
        <div><Button type="submit" size="small" disabled={complete.isPending}><HeartHandshake size={17} /> Registrar adoção realizada</Button></div>
      </form></details></>}
    {row.outcome && !row.outcome.revokedAt && <Notice kind="success">{row.outcome.confirmedAt ? 'Adoção confirmada pelo adotante.' : 'Adoção declarada pelo responsável.'}</Notice>}
    {!owner && row.outcome && !row.outcome.confirmedAt && !row.outcome.revokedAt && <div><Button size="small" disabled={confirm.isPending} onClick={() => confirm.mutate()}>Confirmar recebimento do animal</Button></div>}
    <Result action={action} /><Result action={complete} /><Result action={confirm} />
  </article>;
}

export function ReceivedAdoptions() {
  const { id } = useParams();
  const query = usePrivate<{ listing: { name: string | null; status: string }; items: Application[] }>('/adoptions/' + id + '/applications');
  return <section className="section-page"><BackLink to="/minhas-adocoes">Minhas adoções</BackLink><PageTitle title="Interessados na adoção" description={query.data ? petName(query.data.listing) : undefined} />
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}
    {query.data?.items.length === 0 && <Empty title="Nenhum interesse recebido" />}
    <div className="stack">{query.data?.items.map((row) => <ApplicationCard row={row} key={row.id} owner open={['ACTIVE','RESERVED'].includes(query.data.listing.status)} />)}</div>
  </section>;
}
