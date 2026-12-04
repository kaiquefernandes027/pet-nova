import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, MapPin, PawPrint } from 'lucide-react';
import { useEffect, useId, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { get, http, post, session } from './api';
import { Badge, Button, Empty, ErrorNotice, Loading, Notice } from './ui';
import type { Area, Pet, PetStatus, PetType, Role, User } from './types';

export const useSession = () => useSyncExternalStore(session.subscribe, session.snapshot);
export const allowed = (user: User | null, ...roles: Role[]) => !!user?.roles.some(({ role }) => roles.includes(role));
export const published = (row: { status: string }) => ['ACTIVE', 'RESERVED'].includes(row.status);
export const petName = (row: { name: string | null; species?: string }) => row.name || (row.species === 'CAT' ? 'Gato sem nome informado' : 'Cão sem nome informado');
export const petPath = (row: { type: PetType; publicCode: string }) => (row.type === 'ADOPTION' ? '/adocao/' : '/animais/') + row.publicCode;
export const petApi = (type: PetType) => type === 'ADOPTION' ? '/adoptions' : '/cases';
export const date = (value?: string | null, clock = false) => value ? new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'medium', ...(clock ? { timeStyle: 'short' as const } : {}), timeZone: clock ? 'America/Campo_Grande' : 'UTC',
}).format(new Date(value)) : '—';
export const textValue = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
export const nullText = (form: FormData, key: string) => textValue(form, key) || null;
export const fileValue = (form: FormData, key: string) => { const file = form.get(key); return file instanceof File && file.size ? file : null; };
export const formValues = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return new FormData(event.currentTarget);
};

export const speciesNames = { DOG: 'Cão', CAT: 'Gato' } as const;
export const sizes = { SMALL: 'Pequeno', MEDIUM: 'Médio', LARGE: 'Grande' };
export const sexes = { MALE: 'Macho', FEMALE: 'Fêmea' };
export const colors = { BLACK: 'Preto', WHITE: 'Branco', BROWN: 'Marrom', GRAY: 'Cinza', GOLDEN: 'Caramelo', MULTICOLOR: 'Multicolorido', OTHER: 'Outra' };
export const custody = { SIGHTED: 'Apenas avistado', IN_CARE: 'Sob cuidados temporários', RETURNED: 'Devolvido ao tutor', OTHER: 'Outro encaminhamento' };
export const identification = { COLLAR: 'Coleira', MICROCHIP_DECLARED: 'Microchip informado', BOTH: 'Coleira e microchip informado', NONE: 'Sem identificação informada' };
export const triState = { YES: 'Sim', NO: 'Não', UNKNOWN: 'Não informado' };
export const typeLabels = { LOST: 'Perdido', FOUND: 'Encontrado', ADOPTION: 'Para adoção' };
export const statuses: Record<string, string> = {
  DRAFT: 'Rascunho', IN_REVIEW: 'Em revisão', ACTIVE: 'Ativo', RESERVED: 'Reservado', REUNITED: 'Reencontrado', ADOPTED: 'Adotado',
  CLOSED: 'Encerrado', EXPIRED: 'Expirado', REJECTED: 'Reprovado', HIDDEN: 'Oculto', NEW: 'Novo', USEFUL: 'Útil', DISCARDED: 'Descartado',
  POSSIBLE_MATCH: 'Possível correspondência', PENDING: 'Pendente', REVIEWING: 'Em análise', DECLINED: 'Recusado', CANCELLED: 'Cancelado',
  COMPLETED: 'Concluído', ACCEPTED: 'Aceito', OPEN: 'Aberta', RESOLVED: 'Resolvida', DISMISSED: 'Arquivada', FULFILLED: 'Atendida', DENIED: 'Indeferida',
  SUSPENDED: 'Suspenso',
};
export const labeled = (values: Record<string, string>, key?: string | null) => key ? values[key] ?? key : 'Não informado';
export function TypeBadge({ type }: { type: PetType }) { return <span className={'pet-badge pet-' + type.toLowerCase()}>{typeLabels[type]}</span>; }
export function Status({ value }: { value: string }) {
  return <Badge kind={['ACTIVE', 'REUNITED', 'ADOPTED', 'ACCEPTED', 'USEFUL', 'FULFILLED', 'COMPLETED'].includes(value) ? 'good'
    : ['RESERVED', 'IN_REVIEW', 'PENDING', 'OPEN'].includes(value) ? 'warm' : ['HIDDEN', 'SUSPENDED', 'REJECTED'].includes(value) ? 'bad' : 'neutral'}>{statuses[value] ?? value}</Badge>;
}

export function Require({ children, roles }: { children: ReactNode; roles?: Role[] }) {
  const { user, loading } = useSession();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/entrar" replace state={{ next: location.pathname + location.search }} />;
  if (roles && !allowed(user, ...roles)) return <Empty title="Acesso restrito">Sua conta não tem acesso a esta página.</Empty>;
  return children;
}

export function LoginLink({ children }: { children: ReactNode }) {
  const location = useLocation();
  return <Button asChild><Link to="/entrar" state={{ next: location.pathname + location.search }}>{children}</Link></Button>;
}

export function usePrivate<T>(path: string, enabled = true) {
  const { user } = useSession();
  return useQuery({ queryKey: ['private', user?.id, path], queryFn: () => get<T>(path), enabled: !!user && enabled });
}

export function useAction<T>(fn: (data: T) => Promise<unknown>, onSuccess?: () => void) {
  const queries = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => { await queries.invalidateQueries({ predicate: (item) => item.queryKey[0] !== 'private-image' }); onSuccess?.(); },
  });
}

export function Result({ action, message }: { action: { isSuccess: boolean; error: unknown }; message?: string }) {
  return <><ErrorNotice error={action.error} />{message && action.isSuccess && <Notice kind="success">{message}</Notice>}</>;
}
export function Options({ items, blank }: { items: Record<string, string>; blank?: string }) {
  return <>{blank && <option value="">{blank}</option>}{Object.entries(items).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</>;
}
export function useAreas() { return useQuery({ queryKey: ['areas'], queryFn: () => get<Area[]>('/neighborhoods') }); }
export function areaOptions(areas?: Area[]) { return Object.fromEntries((areas ?? []).map((area) => [area.id, area.name])); }

export function PetCard({ row }: { row: Pet }) {
  const name = petName(row);
  return <article className="animal-card">
    <div className={'animal-media animal-media-' + row.type.toLowerCase()}>
      {row.images[0] ? <img src={'/api/v1/uploads/' + row.images[0].id + '/thumbnail'} loading="lazy" alt={row.images[0].caption || 'Imagem de ' + name} width="460" height="320" /> : <PawPrint size={42} />}
      <span className="card-status">{row.status === 'ACTIVE' ? <TypeBadge type={row.type} /> : <Status value={row.status} />}</span>
    </div>
    <div className="animal-body">
      <h3><Link to={petPath(row)}>{name}</Link></h3>
      <p>{speciesNames[row.species]}{row.size ? ' · ' + labeled(sizes, row.size) : ''}{row.color ? ' · ' + labeled(colors, row.color) : ''}</p>
      <div className="animal-meta"><span className="icon-text"><MapPin size={15} />{row.neighborhood?.name ?? 'Nova Andradina'}</span>
        <ArrowRight size={19} /></div>
    </div>
  </article>;
}

export async function upload(file: File) {
  if (file.size > 5 * 1024 * 1024) throw new Error('Use uma foto de até 5 MB.');
  const form = new FormData();
  form.set('file', file);
  return (await post<{ id: string }>('/uploads', form)).id;
}

export function PrivateImage({ id, alt = 'Imagem enviada' }: { id: string; alt?: string }) {
  const { user } = useSession();
  const query = useQuery({ queryKey: ['private-image', user?.id, id], staleTime: Infinity, gcTime: 0, queryFn: async () => (
    await http.get<Blob>('/uploads/' + id + '/private', { responseType: 'blob' })
  ).data });
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!query.data) return;
    const next = URL.createObjectURL(query.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [query.data]);
  return url ? <img src={url} alt={alt} /> : query.isPending ? <Loading /> : <ErrorNotice error={query.error} />;
}

export function Search({ query, submit }: { query: string; submit: (value: string) => void }) {
  const [value, setValue] = useState(query);
  const id = useId();
  return <form role="search" className="searchbox" onSubmit={(event) => { event.preventDefault(); submit(value.trim()); }}>
    <label htmlFor={id} className="sr-only">Buscar animais</label>
    <input id={id} type="search" value={value} onChange={(event) => setValue(event.target.value)} placeholder="Nome, raça ou característica" maxLength={100} />
    <Button type="submit">Buscar <ArrowRight size={17} /></Button>
  </form>;
}

