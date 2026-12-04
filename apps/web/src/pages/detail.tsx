import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Download, HeartHandshake, MapPin, MessageCircle, PawPrint, Share2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { get, post } from '../api';
import { colors, custody, date, formValues, identification, labeled, LoginLink, petApi, petName, published, Result, sexes, sizes, speciesNames, Status, textValue, triState, TypeBadge, useAction, useSession } from '../common';
import type { Pet } from '../types';
import { BackLink, Button, Empty, ErrorNotice, Field, Loading, Notice, PageTitle } from '../ui';
import { ReportForm } from './report';

export const shareUrl = (code: string) => new URL('/p/' + code, window.location.origin).toString();

function Share({ row }: { row: Pet }) {
  const [copy, setCopy] = useState<'none' | 'ok' | 'manual'>('none');
  const url = shareUrl(row.publicCode);
  return <div className="stack gap-small">
    <div className="actions">
      <Button variant="outline" onClick={() => {
        if (!navigator.clipboard) { setCopy('manual'); return; }
        void navigator.clipboard.writeText(url).then(() => setCopy('ok')).catch(() => setCopy('manual'));
      }}><Share2 size={17} /> Copiar link</Button>
      <Button asChild variant="ghost"><a href={'https://wa.me/?text=' + encodeURIComponent(url)} target="_blank" rel="noopener noreferrer"><MessageCircle size={18} /> WhatsApp</a></Button>
      {row.neighborhood && <Button asChild variant="ghost"><Link to={'/cartaz/' + row.publicCode + (row.type === 'ADOPTION' ? '?adocao=1' : '')}><Download size={17} /> Abrir cartaz</Link></Button>}
    </div>
    {copy === 'ok' && <small role="status">Link copiado.</small>}
    {copy === 'manual' && <Field label="Link da publicação"><input readOnly value={url} onFocus={(event) => event.currentTarget.select()} /></Field>}
  </div>;
}

function ContactForm({ row }: { row: Pet }) {
  const { user } = useSession();
  const [thread, setThread] = useState('');
  const contact = useAction(async (introduction: string) => {
    const output = await post<{ id: string }>('/contacts', { publicCode: row.publicCode, introduction });
    setThread(output.id);
  });
  if (!user) return <LoginLink>Entrar para pedir contato</LoginLink>;
  if (thread) return <Notice kind="success">Solicitação registrada. <Link className="text-link" to={'/mensagens/' + thread}>Ir para a conversa</Link></Notice>;
  return <form className="stack" onSubmit={(event) => contact.mutate(textValue(formValues(event), 'introduction'))}>
    <Field label="Motivo do contato" help="Os dados de contato ficam privados até autorização específica."><textarea name="introduction" minLength={10} maxLength={500} rows={3} required /></Field>
    <Button type="submit" disabled={contact.isPending}>Solicitar contato</Button><Result action={contact} />
  </form>;
}

export function PetDetail({ adoption = false }: { adoption?: boolean }) {
  const { code } = useParams();
  const root = adoption ? '/adoptions' : '/cases';
  const query = useQuery({ queryKey: ['publication', root, code], queryFn: () => get<Pet>(root + '/' + code) });
  if (query.isPending) return <Loading />;
  if (!query.data) return <div className="section-page"><BackLink to={adoption ? '/adocao' : '/animais'}>Voltar ao catálogo</BackLink><Empty title="Publicação indisponível"><ErrorNotice error={query.error} /></Empty></div>;
  const row = query.data;
  const open = published(row);
  const details = [
    ['Descrição', row.description], ['Comportamento', row.behavior], ['Raça aparente', row.breed], ['Características', row.traits?.join(' · ')],
    ['Identificação informada', row.identification ? labeled(identification, row.identification) : null],
    ['Situação informada', row.custodyStatus ? labeled(custody, row.custodyStatus) : null], ['Idade estimada', row.estimatedAge],
    ['Vacinação declarada', row.vaccinationStatus ? labeled(triState, row.vaccinationStatus) : null],
    ['Castração declarada', row.neuterStatus ? labeled(triState, row.neuterStatus) : null],
    ['Condições de adoção', row.conditions], ['Responsável público', row.publicOwnerName],
  ];
  return <article className="section-page">
    <BackLink to={row.type === 'ADOPTION' ? '/adocao' : row.type === 'LOST' ? '/animais/perdidos' : '/animais/encontrados'}>Voltar ao catálogo</BackLink>
    <div className="detail-grid"><div className="panel stack detail-main">
      <div className="actions"><TypeBadge type={row.type} /><Status value={row.status} /><small className="muted">{row.publicCode}</small></div>
      <PageTitle title={row.name ? petName(row) : row.neighborhood ? petName(row) : 'Publicação ' + row.publicCode}
        description={row.neighborhood ? [speciesNames[row.species], row.sex && labeled(sexes, row.sex), row.size && labeled(sizes, row.size), row.color && labeled(colors, row.color)].filter(Boolean).join(' · ') : undefined} />
      {row.images.length > 0 && <div className="detail-photos">{row.images.map(({ id, caption }, index) =>
        <img key={id} src={'/api/v1/uploads/' + id + '/public'} alt={caption || 'Imagem ' + (index + 1) + ' de ' + petName(row)}
          width="700" height="440" loading={index ? 'lazy' : 'eager'} />)}</div>}
      {row.neighborhood && <div className="detail-facts"><span className="icon-text"><MapPin size={17} />{row.neighborhood.name} · {row.neighborhood.city}</span>
        <span className="icon-text"><CalendarDays size={17} />{adoption ? 'Data da publicação' : 'Data da ocorrência'} {date(row.eventDate)}</span></div>}
      {row.neighborhood && <dl className="description-list">{details.filter((entry) => !!entry[1]).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
      <small className="muted">Atualizada em {date(row.updatedAt, true)}</small><Share row={row} />
    </div>
    <aside className="stack">
      {open ? <section className="panel stack"><h2>{adoption ? 'Adoção responsável' : 'Como você pode ajudar'}</h2>
        {row.type === 'LOST' && <Button asChild variant="warm"><Link to={petPathLink(row) + '/avistamento'}><PawPrint size={17} /> Enviar avistamento</Link></Button>}
        {adoption ? row.status === 'ACTIVE' ? <Button asChild><Link to={petPathLink(row) + '/interesse'}><HeartHandshake size={17} /> Tenho interesse</Link></Button>
          : <Notice kind="warning">Há uma reserva ativa para este animal.</Notice> : <ContactForm row={row} />}
        <Link to="/orientacoes" className="text-link">Veja as orientações de segurança</Link>
      </section> : <section className="panel stack"><h2>{row.status === 'REUNITED' ? 'Animal reencontrado' : row.status === 'ADOPTED' ? 'Adoção informada' : 'Publicação encerrada'}</h2>
        <p>Esta publicação permanece acessível pelo link. O recebimento de novas interações foi encerrado.</p></section>}
      <div className="panel"><ReportForm target={{ kind: 'PUBLICATION', id: row.publicCode }} /></div>
    </aside></div>
  </article>;
}
const petPathLink = (row: Pet) => petApi(row.type) === '/adoptions' ? '/adocao/' + row.publicCode : '/animais/' + row.publicCode;

export function InterestPage() {
  const { code } = useParams();
  const [thread, setThread] = useState('');
  const pet = useQuery({ queryKey: ['publication', '/adoptions', code], queryFn: () => get<Pet>('/adoptions/' + code) });
  const action = useAction(async (form: FormData) => {
    const output = await post<{ contactId: string }>('/adoptions/' + code + '/applications', {
      availability: textValue(form, 'availability'), householdAgrees: textValue(form, 'agrees') === 'yes',
      otherAnimals: textValue(form, 'otherAnimals'), safeSpace: textValue(form, 'safeSpace'),
    });
    setThread(output.contactId);
  });
  return <section className="section-page info-page">
    <BackLink to={'/adocao/' + code}>Voltar ao anúncio</BackLink>
    <PageTitle title="Manifestação de interesse" description={pet.data?.name ? 'Adoção de ' + pet.data.name : 'Responda às perguntas para o responsável pelo animal.'} />
    <ErrorNotice error={pet.error} />{pet.isPending && <Loading />}
    {thread ? <Notice kind="success">Interesse registrado. <Link className="text-link" to="/minhas-adocoes">Acompanhar solicitação</Link></Notice> : pet.data?.status === 'ACTIVE' &&
      <form className="panel stack" onSubmit={(event) => action.mutate(formValues(event))}>
        <Notice>As respostas ficam disponíveis ao responsável pelo anúncio. Informe apenas o necessário para a adoção.</Notice>
        <Field label="Disponibilidade para cuidados"><textarea name="availability" required minLength={10} maxLength={500} rows={3} /></Field>
        <Field label="Os moradores da casa concordam?"><select name="agrees" required><option value="">Selecione</option><option value="yes">Sim</option><option value="no">Ainda não</option></select></Field>
        <Field label="Há outros animais em casa?"><input name="otherAnimals" required maxLength={300} /></Field>
        <Field label="Como é o espaço disponível?"><textarea name="safeSpace" required minLength={10} maxLength={500} rows={3} placeholder="Descreva as condições gerais, sem informar endereço." /></Field>
        <Button type="submit" disabled={action.isPending}>Enviar manifestação</Button><Result action={action} />
      </form>}
    {pet.data && pet.data.status !== 'ACTIVE' && !thread && <Notice kind="warning">O anúncio está reservado ou encerrado.</Notice>}
  </section>;
}
