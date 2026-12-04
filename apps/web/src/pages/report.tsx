import { Flag } from 'lucide-react';
import { post } from '../api';
import { formValues, LoginLink, Options, Result, textValue, useAction, useSession } from '../common';
import type { ReportTarget } from '../types';
import { Button, Field } from '../ui';

export const reasons = {
  FRAUD: 'Golpe ou fraude', ABUSE: 'Abuso ou ameaça', UNSAFE: 'Exposição indevida ou risco', COMMERCIAL: 'Venda ou cobrança', INCORRECT: 'Informação incorreta', OTHER: 'Outro motivo',
};
export function ReportForm({ target, label = 'Denunciar conteúdo' }: { target: ReportTarget; label?: string }) {
  const { user } = useSession();
  const send = useAction((form: FormData) => post('/reports', {
    target, reason: textValue(form, 'reason'), description: textValue(form, 'description'),
  }));
  return <details className="report-box">
    <summary><Flag size={16} /> {label}</summary>
    {!user ? <LoginLink>Entrar para denunciar</LoginLink> : send.isSuccess ? <Result action={send} message="Denúncia privada enviada para análise." /> :
      <form className="stack" onSubmit={(event) => send.mutate(formValues(event))}>
        <Field label="Motivo"><select name="reason"><Options items={reasons} /></select></Field>
        <Field label="Descrição da denúncia"><textarea name="description" rows={3} minLength={10} maxLength={1500} required /></Field>
        <div><Button type="submit" variant="outline" disabled={send.isPending}>Enviar denúncia</Button></div><Result action={send} />
      </form>}
  </details>;
}
