import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { get, patch, post, session } from '../api';
import { date, formValues, nullText, Options, Result, Status, textValue, useAction, usePrivate, useSession } from '../common';
import type { User } from '../types';
import { Button, Empty, ErrorNotice, Field, Loading, PageTitle } from '../ui';

type Notification = { id: string; title: string; path: string; createdAt: string; readAt: string | null };
type Privacy = { id: string; type: string; status: string; resolution?: string; createdAt: string };
type Channel = { id: string; title: string; url: string; checkedAt: string };
export const privacyNames = { ACCESS: 'Acesso aos meus dados', CORRECTION: 'Correção de dados', DELETION: 'Exclusão de conta' };

export function MyAccount() {
  const { user } = useSession();
  const edit = useAction(async (displayName: string) => { session.setUser(await patch<User>('/users/me', { displayName })); });
  return <section className="section-page info-page">
    <PageTitle title="Minha conta" description="Gerencie seu nome de exibição e seus pedidos de privacidade." />
    <form className="panel stack" onSubmit={(event) => edit.mutate(textValue(formValues(event), 'displayName'))}>
      <Field label="Nome de exibição"><input name="displayName" maxLength={100} minLength={2} required defaultValue={user?.displayName} /></Field>
      <Field label="E-mail verificado"><input readOnly value={user?.email ?? ''} /></Field>
      <div><Button type="submit" disabled={edit.isPending}>Salvar alteração</Button></div><Result action={edit} message="Nome atualizado." />
    </form><Link className="text-link" to="/privacidade">Acessar solicitações de privacidade</Link>
  </section>;
}

export function Notifications() {
  const query = usePrivate<Notification[]>('/notifications');
  const read = useAction((id: string) => patch('/notifications/' + id + '/read'));
  return <section className="section-page"><PageTitle title="Notificações" description="Atualizações de casos, contatos e adoções." />
    <ErrorNotice error={query.error} /><Result action={read} />{query.isPending && <Loading />}
    {query.data?.length === 0 && <Empty title="Nenhuma notificação" />}
    <div className="stack">{query.data?.map((row) => <article key={row.id} className="panel list-row">
      <div><h2>{row.title}</h2><p>{date(row.createdAt, true)} · {row.readAt ? 'Lida' : 'Nova'}</p></div>
      <div className="actions"><Button asChild variant="ghost" size="small"><Link to={row.path}>Abrir <ArrowRight size={16} /></Link></Button>
        {!row.readAt && <Button variant="outline" size="small" disabled={read.isPending} onClick={() => read.mutate(row.id)}>Marcar como lida</Button>}</div>
    </article>)}</div>
  </section>;
}

export function PrivacyPage() {
  const { user } = useSession();
  const mine = usePrivate<Privacy[]>('/users/me/privacy-requests');
  const request = useAction((data: FormData) => post('/users/me/privacy-requests', { type: data.get('type'), details: nullText(data, 'details') }));
  return <section className="section-page info-page"><PageTitle title="Privacidade" />
    <article className="panel stack prose-copy">
      <h2>Visibilidade dos dados</h2><p>O portal usa seu nome de exibição e e-mail para administrar a conta. A publicação aprovada mostra apenas os dados destinados ao catálogo, com região aproximada.</p>
      <p>Avistamentos, respostas de adoção e mensagens são privados e têm acesso restrito. O compartilhamento de telefone é opcional e limitado à conversa em que você autorizar.</p>
      <h2>Exercício de direitos</h2><p>Solicite acesso, correção ou exclusão pelo formulário. A equipe registra a resposta. Atender à exclusão encerra a conta e retira suas publicações da consulta pública.</p>
    </article>
    {user ? <section className="panel stack"><h2>Minha solicitação</h2>
      <form className="stack" onSubmit={(event) => request.mutate(formValues(event))}>
        <Field label="Tipo de solicitação"><select name="type"><Options items={privacyNames} /></select></Field>
        <Field label="Detalhes (opcional)"><textarea name="details" rows={3} maxLength={1500} /></Field>
        <div><Button type="submit" disabled={request.isPending}>Registrar solicitação</Button></div>
      </form><Result action={request} message="Solicitação registrada." /><ErrorNotice error={mine.error} />
      {mine.data?.map((row) => <article className="bordered-row stack gap-small" key={row.id}><div className="list-row">
        <strong>{privacyNames[row.type as keyof typeof privacyNames]} · {date(row.createdAt)}</strong><Status value={row.status} /></div>{row.resolution && <p className="pre-line">{row.resolution}</p>}</article>)}
    </section> : <Button asChild><Link to="/entrar" state={{ next: '/privacidade' }}>Entrar para registrar solicitação</Link></Button>}
  </section>;
}

export function Guidance({ terms = false }: { terms?: boolean }) {
  const channels = useQuery({ queryKey: ['guidance'], queryFn: () => get<Channel[]>('/guidance'), enabled: !terms });
  return <section className="section-page info-page"><PageTitle title={terms ? 'Termos e regras comunitárias' : 'Orientações de segurança'} />
    <article className="panel stack prose-copy">
      <span className="discovery-icon tone-adoption"><ShieldCheck size={24} /></span>
      {terms ? <>
        <h2>Participação na comunidade</h2><p>O Pet Nova reúne registros comunitários de animais perdidos, encontrados e disponíveis para adoção em Nova Andradina. Contas são destinadas a maiores de 18 anos.</p>
        <h2>Publicações e contato</h2><p>Use fotos e descrições autorizadas, mantenha os casos atualizados e preserve endereços e dados pessoais. Adoções são gratuitas e exigem responsabilidade legítima pelo animal.</p>
        <p>A moderação pode solicitar correções, ocultar conteúdo ou suspender contas que exponham terceiros, incentivem maus-tratos ou façam cobranças indevidas.</p>
      </> : <>
        <h2>Encontre uma forma segura de ajudar</h2><ul>
          <li>Se o animal estiver vulnerável ou assustado, mantenha distância segura e busque orientação profissional.</li>
          <li>Converse pelo portal e confirme a relação com o animal por características privadas antes de combinarem a entrega.</li>
          <li>Evite pagamentos antecipados e pedidos de códigos de verificação ou documentos.</li>
          <li>Use o botão de denúncia para sinalizar conteúdo abusivo. O relato entra na fila privada da moderação.</li>
        </ul><p>O Pet Nova organiza publicações comunitárias. Casos que exigem atendimento devem seguir os canais oficiais da cidade.</p>
      </>}
      <Link className="text-link" to="/privacidade">Consultar aviso de privacidade</Link>
    </article>
    {!terms && <article className="panel stack"><h2>Canais oficiais</h2>
      <ErrorNotice error={channels.error} />{channels.isPending && <Loading />}
      <a className="text-link" href="https://pmna.ms.gov.br/" target="_blank" rel="noopener noreferrer">Portal oficial da Prefeitura de Nova Andradina</a>
      {channels.data?.map((channel) => <div key={channel.id}><a className="text-link" href={channel.url} target="_blank" rel="noopener noreferrer">{channel.title}</a>
        <p className="muted">Conferido em {date(channel.checkedAt, true)}.</p></div>)}
    </article>}
  </section>;
}
