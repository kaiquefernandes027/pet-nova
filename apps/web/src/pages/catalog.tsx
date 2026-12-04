import { useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowRight, Binoculars, ChevronLeft, ChevronRight, HeartHandshake, MapPin, PawPrint, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { get } from '../api';
import { areaOptions, colors, formValues, Options, petApi, PetCard, Search, sexes, sizes, speciesNames, useAreas } from '../common';
import type { Listing, Pet, PetType } from '../types';
import { Button, Empty, ErrorNotice, Field, Loading, PageTitle } from '../ui';

const actions = [
  { title: 'Perdi meu animal', detail: 'Registrar desaparecimento', to: '/publicar/perdido', icon: MapPin, tone: 'lost' },
  { title: 'Encontrei um animal', detail: 'Avisar a comunidade', to: '/publicar/encontrado', icon: PawPrint, tone: 'found' },
  { title: 'Quero adotar', detail: 'Conhecer os animais', to: '/adocao', icon: HeartHandshake, tone: 'adoption' },
  { title: 'Vi um animal perdido', detail: 'Enviar um avistamento', to: '/animais/perdidos?relatar=1', icon: Binoculars, tone: 'sighting' },
] as const;

export function Actions() {
  return <div className="discovery-grid pet-actions">{actions.map(({ title, detail, to, icon: Icon, tone }) => <Link className="discovery-card" to={to} key={to}>
    <span className={'discovery-icon tone-' + tone}><Icon size={23} /></span><span><strong>{title}</strong><small>{detail}</small></span><ArrowDownRight className="discovery-arrow" size={17} />
  </Link>)}</div>;
}

export function Home() {
  const recent = useQuery({ queryKey: ['publications', 'home'], queryFn: async () => {
    const lists = await Promise.all([get<Listing<Pet>>('/cases', { limit: 4 }), get<Listing<Pet>>('/adoptions', { limit: 3 }),
      get<Listing<Pet>>('/cases', { status: 'REUNITED', limit: 3 })]);
    const items = [...lists[0].items, ...lists[1].items]
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)).slice(0, 3);
    return { items, reunions: lists[2].items };
  } });
  return <div className="home">
    <section className="hero">
      <div className="hero-body"><div className="hero-location"><MapPin size={16} /> NOVA ANDRADINA, MS</div>
        <h1>Reencontre seu pet <em>com ajuda da cidade.</em></h1>
        <p>Publique um caso, envie um avistamento ou encontre um novo companheiro.</p>
        <div className="actions"><Button asChild variant="warm"><Link to="/publicar/perdido">Registrar desaparecimento <ArrowRight size={18} /></Link></Button>
          <Link className="hero-link" to="/animais/perdidos">Ver animais perdidos</Link></div>
      </div>
      <div className="hero-media" aria-hidden="true"><img src="/pet-hero.webp" alt="" width="880" height="560" fetchPriority="high" /></div>
    </section>
    <section aria-label="O que você precisa fazer"><Actions /></section>
    <section className="recent">
      <header className="section-title"><div><h2>Publicações recentes</h2><p>Ocorrências e adoções compartilhadas pela comunidade.</p></div>
        <Link className="arrow-link" to="/animais">Ver catálogo <ArrowRight size={17} /></Link>
      </header>
      <ErrorNotice error={recent.error} retry={() => void recent.refetch()} />{recent.isPending && <Loading />}
      {recent.data && (recent.data.items.length ? <div className="card-grid">{recent.data.items.map((row) => <PetCard row={row} key={row.publicCode} />)}</div>
        : <Empty title="Nenhuma publicação disponível">Os casos aparecem aqui após a revisão.</Empty>)}
    </section>
    {!!recent.data?.reunions.length && <section className="recent"><div className="section-title"><div><h2>De volta para casa</h2><p>Reencontros que seus responsáveis autorizaram compartilhar.</p></div></div>
      <div className="card-grid">{recent.data.reunions.map((row) => <PetCard row={row} key={row.publicCode} />)}</div></section>}
    <section className="safety-strip"><span className="discovery-icon tone-adoption"><ShieldCheck size={25} /></span><div><h2>Ajude com segurança</h2>
      <p>Proteja seus dados e converse pela plataforma antes de combinar um encontro.</p></div><Link className="arrow-link" to="/orientacoes">Ver orientações <ArrowRight size={17} /></Link></section>
  </div>;
}

const titles = { LOST: 'Animais perdidos', FOUND: 'Animais encontrados', ADOPTION: 'Adoção responsável', ALL: 'Catálogo de animais' };
export function Catalog({ mode }: { mode: PetType | 'ALL' }) {
  const [params, setParams] = useSearchParams();
  const [advanced, setAdvanced] = useState(false);
  const areas = useAreas();
  const q = params.get('q') || '';
  const page = Math.min(10000, Math.max(1, Math.floor(Number(params.get('page'))) || 1));
  const filters = {
    q: q || undefined, type: mode === 'ALL' ? undefined : mode, species: params.get('species') || undefined,
    neighborhoodId: params.get('neighborhoodId') || undefined, sex: params.get('sex') || undefined, size: params.get('size') || undefined,
    color: params.get('color') || undefined, status: params.get('status') || undefined, from: params.get('from') || undefined, to: params.get('to') || undefined,
    sort: params.get('sort') || (q ? 'relevance' : 'recent'), page,
  };
  const results = useQuery({ queryKey: ['publications', mode, filters], queryFn: () => get<Listing<Pet>>(mode === 'ALL' ? '/cases' : petApi(mode), filters) });
  function update(values: Record<string, string>) {
    const next = new URLSearchParams(params);
    if (!('page' in values)) next.delete('page');
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value); else next.delete(key);
    }
    setParams(next);
  }
  const sight = params.get('relatar') === '1';
  return <section className="section-page">
    <PageTitle title={titles[mode]} description={sight ? 'Selecione o animal e use a opção de enviar um avistamento privado.'
      : mode === 'ADOPTION' ? 'Conheça os animais sob responsabilidade de moradores e protetores.' : 'Consulte ocorrências publicadas em Nova Andradina, MS.'}
      action={<Button asChild variant="outline"><Link to={mode === 'ADOPTION' ? '/publicar/adocao' : '/mapa'}>{mode === 'ADOPTION' ? 'Publicar para adoção' : 'Ver mapa'} <MapPin size={16} /></Link></Button>} />
    <div className="panel stack">
      <Search key={q} query={q} submit={(value) => update({ q: value })} />
      <form key={params.toString()} className="stack" onSubmit={(event) => update(Object.fromEntries(Array.from(formValues(event), ([key, value]) => [key, String(value)])))}>
        <div className="form-grid">
          <Field label="Espécie"><select name="species" defaultValue={filters.species ?? ''}><Options items={speciesNames} blank="Todas as espécies" /></select></Field>
          <Field label="Bairro"><select name="neighborhoodId" defaultValue={filters.neighborhoodId ?? ''}><Options items={areaOptions(areas.data)} blank="Todos os bairros" /></select></Field>
          <Field label="Situação"><select name="status" defaultValue={filters.status ?? ''}><option value="">Publicações em aberto</option><option value="ACTIVE">Ativos ou disponíveis</option>
            {mode === 'ADOPTION' ? <><option value="RESERVED">Reservados</option><option value="ADOPTED">Adotados</option></> : <option value="REUNITED">Reencontrados</option>}
            <option value="RESOLVED">Encerrados com divulgação autorizada</option></select></Field>
        </div>
        {advanced && <div className="form-grid">
          <Field label="Sexo"><select name="sex" defaultValue={filters.sex ?? ''}><Options items={sexes} blank="Todos" /></select></Field>
          <Field label="Porte"><select name="size" defaultValue={filters.size ?? ''}><Options items={sizes} blank="Todos" /></select></Field>
          <Field label="Cor"><select name="color" defaultValue={filters.color ?? ''}><Options items={colors} blank="Todas" /></select></Field>
          <Field label="A partir de"><input type="date" name="from" defaultValue={filters.from ?? ''} /></Field>
          <Field label="Até"><input type="date" name="to" defaultValue={filters.to ?? ''} /></Field>
          <Field label="Ordenar por"><select name="sort" defaultValue={filters.sort}><option value="recent">Atualização recente</option><option value="relevance">Relevância</option></select></Field>
        </div>}
        <div className="actions"><Button type="submit">Aplicar filtros</Button><Button variant="outline" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>{advanced ? 'Recolher filtros' : 'Mais filtros'}</Button>
          {params.size > Number(sight) && <Button variant="ghost" onClick={() => setParams(sight ? { relatar: '1' } : {})}>Limpar filtros</Button>}
          {mode === 'ALL' && <Link className="text-link" to="/adocao">Consultar adoções</Link>}</div>
      </form>
    </div>
    <ErrorNotice error={results.error ?? areas.error} retry={() => void results.refetch()} />{results.isPending && <Loading />}
    {results.data && (results.data.items.length ? <div className="card-grid">{results.data.items.map((row) => <PetCard key={row.publicCode} row={row} />)}</div>
      : <Empty title="Nenhum animal encontrado">Tente ajustar os filtros ou consultar outro bairro.</Empty>)}
    {(page > 1 || (results.data?.total ?? 0) > page * (results.data?.limit ?? 20)) && <nav className="pagination" aria-label="Paginação">
      <Button variant="outline" disabled={page === 1} onClick={() => update({ page: String(page - 1) })}><ChevronLeft size={18} /> Anterior</Button>
      <span>Página {page}</span><Button variant="outline" disabled={!results.data || results.data.total <= page * results.data.limit} onClick={() => update({ page: String(page + 1) })}>Próxima <ChevronRight size={18} /></Button>
    </nav>}
  </section>;
}

