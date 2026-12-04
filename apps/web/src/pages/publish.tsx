import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { errorMessage, patch, post } from '../api';
import { areaOptions, colors, custody, formValues, identification, nullText, Options, petApi, PrivateImage, Result, sexes, sizes, speciesNames, textValue, triState, upload, useAction, useAreas, usePrivate } from '../common';
import type { OwnPet, PetType } from '../types';
import { BackLink, Button, ErrorNotice, Field, Loading, Notice, PageTitle } from '../ui';
import { Actions } from './catalog';

const modes: Record<string, PetType> = { perdido: 'LOST', encontrado: 'FOUND', adocao: 'ADOPTION' };
const titles: Record<PetType, string> = { LOST: 'Registrar animal perdido', FOUND: 'Registrar animal encontrado', ADOPTION: 'Publicar para adoção' };

export function PublishMenu() {
  return <section className="section-page"><PageTitle title="Como você quer ajudar?" description="Registre uma ocorrência, relate um avistamento ou conheça os animais para adoção." />
    <Actions /><div><Button asChild variant="outline"><a href="/publicar/adocao">Publicar animal para adoção</a></Button></div></section>;
}

function PublicationForm({ mode, row }: { mode: PetType; row?: OwnPet }) {
  const areas = useAreas();
  const [images, setImages] = useState(row?.images ?? []);
  const [draftId, setDraft] = useState(row?.id);
  const navigate = useNavigate();
  const adoption = mode === 'ADOPTION';
  const found = mode === 'FOUND';
  const save = useAction(async ({ form, submit }: { form: FormData; submit: boolean }) => {
    const files = form.getAll('photos').filter((item): item is File => item instanceof File && item.size > 0);
    if (images.length + files.length > 5) throw new Error('Selecione até cinco fotos.');
    const photoException = nullText(form, 'photoException');
    if (submit && !images.length && !files.length && (adoption || (!found && !photoException))) throw new Error('Adicione ao menos uma foto ou solicite a exceção quando disponível.');
    const added = [];
    for (const file of files) added.push({ id: await upload(file) });
    const combined = [...images, ...added];
    setImages(combined);
    const payload = {
      type: mode, species: textValue(form, 'species'), name: nullText(form, 'name'), sex: nullText(form, 'sex'),
      size: nullText(form, 'size'), color: textValue(form, 'color'), breed: nullText(form, 'breed'),
      traits: textValue(form, 'traits').split(',').map((value) => value.trim()).filter(Boolean).slice(0, 8),
      neighborhoodId: textValue(form, 'neighborhoodId'), eventDate: textValue(form, 'eventDate') || undefined,
      description: nullText(form, 'description'), behavior: nullText(form, 'behavior'), identification: nullText(form, 'identification'),
      custodyStatus: nullText(form, 'custodyStatus'), privateNotes: nullText(form, 'privateNotes'),
      estimatedAge: nullText(form, 'estimatedAge'), vaccinationStatus: nullText(form, 'vaccinationStatus'),
      neuterStatus: nullText(form, 'neuterStatus'), conditions: nullText(form, 'conditions'),
      publicOwnerName: form.has('ownerConsent') ? nullText(form, 'publicOwnerName') : null,
      responsible: form.has('responsible'), uploadIds: combined.map(({ id }) => id),
    };
    const endpoint = petApi(mode);
    const output = draftId ? await patch<{ id: string; status: string }>(endpoint + '/' + draftId, payload) :
      await post<{ id: string; status: string }>(endpoint, payload);
    setDraft(output.id);
    if (submit && output.status === 'DRAFT') {
      try { await post(endpoint + '/' + output.id + '/submit', { photoException }); }
      catch (error) { throw new Error('Rascunho salvo. ' + errorMessage(error)); }
    }
  }, () => navigate(adoption ? '/minhas-adocoes' : '/meus-casos'));

  function submit(event: FormEvent<HTMLFormElement>) {
    const form = formValues(event);
    const submit = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'review';
    const files = event.currentTarget.elements.namedItem('photos');
    if (files instanceof HTMLInputElement) files.value = '';
    save.mutate({ form, submit });
  }

  return <form className="panel stack" onSubmit={submit}>
    <ErrorNotice error={areas.error} />
    <div className="form-grid">
      <Field label="Nome do animal (opcional)"><input name="name" defaultValue={row?.name ?? ''} maxLength={60} /></Field>
      <Field label="Espécie"><select name="species" defaultValue={row?.species ?? ''} required><Options items={speciesNames} blank="Selecione" /></select></Field>
      <Field label="Cor predominante"><select name="color" defaultValue={row?.color ?? ''} required><Options items={colors} blank="Selecione" /></select></Field>
      <Field label="Sexo"><select name="sex" defaultValue={row?.sex ?? ''}><Options items={sexes} blank="Desconhecido" /></select></Field>
      <Field label="Porte"><select name="size" defaultValue={row?.size ?? ''}><Options items={sizes} blank="Desconhecido" /></select></Field>
      <Field label="Raça aparente (opcional)"><input name="breed" defaultValue={row?.breed ?? ''} maxLength={75} /></Field>
    </div>
    <div className="form-grid">
      <Field label="Bairro ou região"><select name="neighborhoodId" defaultValue={row?.neighborhoodId ?? ''} required><Options items={areaOptions(areas.data)} blank="Selecione" /></select></Field>
      {!adoption && <Field label={found ? 'Data do encontro' : 'Data do desaparecimento'}><input name="eventDate" type="date" required defaultValue={row?.eventDate?.slice(0, 10)} /></Field>}
      {found && <Field label="Situação atual"><select name="custodyStatus" required defaultValue={row?.custodyStatus ?? ''}><Options items={custody} blank="Selecione" /></select></Field>}
      {adoption && <Field label="Idade estimada"><input name="estimatedAge" required maxLength={90} defaultValue={row?.estimatedAge ?? ''} placeholder="Ex.: cerca de 2 anos" /></Field>}
    </div>
    <Field label="Características distintivas" help="Separe por vírgulas. Use características que possam ser divulgadas."><input name="traits" maxLength={720} defaultValue={row?.traits?.join(', ')} /></Field>
    <Field label="Descrição pública"><textarea name="description" rows={4} maxLength={2000} required={adoption} defaultValue={row?.description ?? ''} /></Field>
    <Field label="Comportamento e cuidados"><textarea name="behavior" rows={2} maxLength={600} defaultValue={row?.behavior ?? ''} /></Field>
    {adoption ? <>
      <div className="form-grid two">
        <Field label="Vacinação declarada"><select name="vaccinationStatus" defaultValue={row?.vaccinationStatus ?? 'UNKNOWN'}><Options items={triState} /></select></Field>
        <Field label="Castração declarada"><select name="neuterStatus" defaultValue={row?.neuterStatus ?? 'UNKNOWN'}><Options items={triState} /></select></Field>
      </div>
      <Field label="Condições para adoção"><textarea name="conditions" rows={2} maxLength={800} defaultValue={row?.conditions ?? ''} /></Field>
      <Field label="Nome público do responsável (opcional)"><input name="publicOwnerName" maxLength={90} defaultValue={row?.publicOwnerName ?? ''} /></Field>
      <label className="checkbox"><input name="ownerConsent" type="checkbox" defaultChecked={!!row?.publicOwnerName} /> Autorizo divulgar o nome informado.</label>
      {!row && <label className="checkbox"><input name="responsible" type="checkbox" required /> Declaro que sou responsável pelo animal e posso encaminhá-lo para adoção gratuita.</label>}
    </> : <>
      <Field label="Coleira ou microchip"><select name="identification" defaultValue={row?.identification ?? ''}><Options items={identification} blank="Não informado" /></select></Field>
      <Field label="Observações privadas" help="Use para guardar um detalhe de identificação. Evite endereços, documentos e números completos de microchip."><textarea name="privateNotes" rows={3} maxLength={1000} defaultValue={row?.privateNotes ?? ''} /></Field>
    </>}
    <section className="stack gap-small"><h2>Fotos do animal</h2>
      {images.length > 0 && <div className="media-grid">{images.map(({ id }) => <div className="media-item" key={id}><PrivateImage id={id} />
        <Button variant="outline" size="small" onClick={() => setImages((current) => current.filter((item) => item.id !== id))}>Remover foto</Button></div>)}</div>}
      <Field label="Adicionar fotos" help="JPG, PNG ou WebP. Até cinco fotos de 5 MB cada."><input name="photos" type="file" multiple accept="image/jpeg,image/png,image/webp" /></Field>
      {mode === 'LOST' && <Field label="Pedido de publicação sem foto (opcional)" help="Explique por que não foi possível enviar uma foto. A moderação avalia a exceção.">
        <textarea name="photoException" rows={2} maxLength={500} /></Field>}
    </section>
    <Notice>Use apenas o bairro. Não informe telefone, endereço, placa ou documento na descrição ou nas fotos.</Notice>
    <div className="actions"><Button type="submit" value="review" disabled={save.isPending || areas.isPending}>Enviar para revisão</Button>
      {(!row || !['ACTIVE', 'IN_REVIEW'].includes(row.status)) && <Button type="submit" value="draft" variant="outline" disabled={save.isPending || areas.isPending}>Salvar rascunho</Button>}</div>
    <Result action={save} />
  </form>;
}

export function PublishPage() {
  const { kind, id } = useParams();
  const own = usePrivate<OwnPet>('/me/publications/' + id, !!id);
  const mode = own.data?.type ?? (kind ? modes[kind] : undefined);
  const back = mode === 'ADOPTION' ? '/minhas-adocoes' : '/meus-casos';
  return <section className="section-page">
    <BackLink to={back}>Voltar ao meu painel</BackLink>
    <PageTitle title={id ? 'Editar publicação' : mode ? titles[mode] : 'Nova publicação'} description="O anúncio fica visível após revisão." />
    <ErrorNotice error={own.error} />{id && own.isPending && <Loading />}
    {mode && (!id || own.data) && <PublicationForm key={id ?? mode} mode={mode} row={own.data} />}
  </section>;
}


