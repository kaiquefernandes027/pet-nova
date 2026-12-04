import { LockKeyhole, MessageCircle } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { http, patch, post } from '../api';
import { date, formValues, Result, Status, textValue, useAction, usePrivate, useSession } from '../common';
import type { PetType } from '../types';
import { BackLink, Button, Empty, ErrorNotice, Field, Loading, Notice, PageTitle } from '../ui';
import { ReportForm } from './report';

type Person = { id: string; displayName: string };
type Summary = { id: string; requester: Person; recipient: Person; status: string; introduction: string; updatedAt: string;
  publication: { type: PetType; publicCode: string; name: string | null; status: string };
};
type Thread = Summary & { counterpartId: string; ownBlock: boolean; canInteract: boolean;
  shared: { userId: string; phone: string }[];
  messages: { id: string; senderId: string; body: string; createdAt: string }[];
};

export function Messages() {
  const { id } = useParams();
  const { user } = useSession();
  const inbox = usePrivate<Summary[]>('/contacts', !id);
  if (id) return <Conversation id={id} key={id} />;
  return <section className="section-page"><PageTitle title="Mensagens" description="Converse com participantes de casos e anúncios em que você tem contato." />
    <ErrorNotice error={inbox.error} />{inbox.isPending && <Loading />}
    {inbox.data?.length === 0 && <Empty title="Nenhuma conversa"><Link className="text-link" to="/animais">Consultar o catálogo</Link></Empty>}
    <div className="stack">{inbox.data?.map((row) => <article className="panel list-row" key={row.id}>
      <div><h2><Link className="text-link" to={'/mensagens/' + row.id}>{row.requester.id === user?.id ? row.recipient.displayName : row.requester.displayName}</Link></h2>
        <p>{row.publication.name ?? row.publication.publicCode} · {date(row.updatedAt, true)}</p></div><Status value={row.status} />
    </article>)}</div>
  </section>;
}

function Conversation({ id }: { id: string }) {
  const { user } = useSession();
  const query = usePrivate<Thread>('/contacts/' + id + '/messages');
  const root = '/contacts/' + id;
  const status = useAction((status: string) => patch(root + '/status', { status }));
  const send = useAction((body: string) => post(root + '/messages', { body }));
  const share = useAction((phone: string) => post(root + '/share-phone', { phone }));
  const revoke = useAction(() => http.delete(root + '/share-phone'));
  const block = useAction(({ peer, enabled }: { peer: string; enabled: boolean }) =>
    enabled ? post('/users/' + peer + '/block') : http.delete('/users/' + peer + '/block'));
  const row = query.data;
  const recipient = row?.requester.id === user?.id ? row?.recipient : row?.requester;
  const theirNumber = row?.shared.find(({ userId }) => userId !== user?.id)?.phone;
  const myNumber = row?.shared.find(({ userId }) => userId === user?.id)?.phone;
  return <section className="section-page info-page"><BackLink to="/mensagens">Minhas conversas</BackLink>
    <PageTitle title={recipient?.displayName ?? 'Conversa privada'} description={row && (row.publication.name ?? row.publication.publicCode)} />
    <ErrorNotice error={query.error} />{query.isPending && <Loading />}
    {row && <div className="panel stack">
      <div className="list-row"><span className="icon-text"><LockKeyhole size={18} /> Conversa vinculada à publicação</span><Status value={row.status} /></div>
      <p className="contact-introduction pre-line">{row.introduction}</p>
      {row.status === 'PENDING' && row.recipient.id === user?.id && row.canInteract && <div className="actions">
        <Button disabled={status.isPending} onClick={() => status.mutate('ACCEPTED')}>Aceitar contato</Button>
        <Button variant="outline" disabled={status.isPending} onClick={() => status.mutate('DECLINED')}>Recusar contato</Button></div>}
      {!row.canInteract && <Notice kind="warning">Novas mensagens estão indisponíveis para esta conversa.</Notice>}
      <div className="conversation-messages" aria-label="Mensagens enviadas">
        {row.messages.map((message) => <article className={'bubble ' + (message.senderId === user?.id ? 'bubble-own' : '')} key={message.id}>
          <p className="pre-line">{message.body}</p><small>{date(message.createdAt, true)}</small>
          {message.senderId !== user?.id && <ReportForm label="Denunciar mensagem" target={{ kind: 'MESSAGE', id: message.id }} />}
        </article>)}
      </div>
      {row.canInteract && row.status === 'ACCEPTED' && <>
        <form className="stack" onSubmit={(event) => {
          const element = event.currentTarget;
          const text = textValue(formValues(event), 'body');
          send.mutate(text, { onSuccess: () => element.reset() });
        }}><Field label="Mensagem"><textarea name="body" rows={3} maxLength={1200} required /></Field>
          <div><Button type="submit" disabled={send.isPending}><MessageCircle size={17} /> Enviar mensagem</Button></div></form>
        {theirNumber && <Button asChild variant="outline"><a href={'https://wa.me/' + theirNumber} target="_blank" rel="noopener noreferrer">Abrir WhatsApp autorizado</a></Button>}
        <details><summary>Compartilhar meu WhatsApp</summary>
          <form className="stack" onSubmit={(event) => share.mutate(textValue(formValues(event), 'phone'))}>
            <Field label="Seu número com DDD e código 55" help="Ao salvar, você autoriza mostrar este número apenas à outra pessoa desta conversa."><input name="phone" type="tel" defaultValue={myNumber} required /></Field>
            <div className="actions"><Button type="submit" size="small" variant="outline" disabled={share.isPending}>Autorizar compartilhamento</Button>
              {myNumber && <Button size="small" variant="ghost" disabled={revoke.isPending} onClick={() => revoke.mutate()}>Retirar autorização</Button>}</div>
          </form></details>
      </>}
      <div className="actions">
        {['PENDING','ACCEPTED'].includes(row.status) && <Button variant="ghost" size="small" disabled={status.isPending} onClick={() => status.mutate('CLOSED')}>Encerrar contato</Button>}
        <Button variant="outline" size="small" disabled={block.isPending} onClick={() => block.mutate({ peer: row.counterpartId, enabled: !row.ownBlock })}>
          {row.ownBlock ? 'Desbloquear pessoa' : 'Bloquear pessoa'}</Button>
      </div><ReportForm target={{ kind: 'USER', id: row.counterpartId }} label="Denunciar usuário" />
      <Result action={status} /><Result action={send} /><Result action={share} message="Número compartilhado nesta conversa." /><Result action={revoke} />
      <Result action={block} message={row.ownBlock ? 'Usuário bloqueado.' : 'Usuário desbloqueado.'} />
    </div>}
  </section>;
}

