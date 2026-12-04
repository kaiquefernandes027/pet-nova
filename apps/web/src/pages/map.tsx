import 'leaflet/dist/leaflet.css';
import { useQuery } from '@tanstack/react-query';
import { Circle, MapContainer, Popup, TileLayer, useMap } from 'react-leaflet';
import { Link } from 'react-router-dom';
import { MapPin } from 'lucide-react';
import { useState } from 'react';
import { get } from '../api';
import { petName, petPath, TypeBadge } from '../common';
import type { Pet } from '../types';
import { Button, Empty, ErrorNotice, Loading, Notice, PageTitle } from '../ui';

type Point = Pick<Pet, 'publicCode' | 'type' | 'species' | 'name' | 'neighborhood'>;
const center: [number, number] = [-22.235, -53.343];
const tiles = import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const attribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
function ResetMap() {
  const map = useMap();
  return <Button variant="outline" className="map-reset" size="small" onClick={() => map.setView(center, 13)}>Voltar ao centro</Button>;
}

export function MapPage() {
  const query = useQuery({ queryKey: ['map-public'], queryFn: () => get<{ items: Point[] }>('/cases/map') });
  const [type, setType] = useState<string>('');
  const points = (query.data?.items ?? []).filter((row) => !type || type === row.type);
  const groups = new Map<string, { items: Point[]; center: [number, number] }>();
  for (const row of points) {
    const area = row.neighborhood;
    if (!area || area.publicLat == null || area.publicLng == null) continue;
    const existing = groups.get(area.id);
    if (existing) existing.items.push(row);
    else groups.set(area.id, { items: [row], center: [area.publicLat, area.publicLng] });
  }
  return <section className="section-page">
    <PageTitle title="Mapa comunitário" description="Localização aproximada dos casos em aberto por bairro." />
    <div className="actions" aria-label="Filtrar casos no mapa">{Object.entries({ '': 'Todos', LOST: 'Perdidos', FOUND: 'Encontrados' }).map(([value, label]) =>
      <Button key={value} variant={type === value ? 'solid' : 'outline'} aria-pressed={type === value} onClick={() => setType(value)}>{label}</Button>)}</div>
    <Notice>Os círculos representam regiões aproximadas. Os avistamentos ficam no painel privado do responsável.</Notice>
    <div className="map-shell" role="region" aria-label="Mapa de regiões aproximadas">
      <MapContainer center={center} zoom={13} minZoom={10} maxZoom={16} scrollWheelZoom={false} className="map-canvas">
        <TileLayer url={tiles} attribution={attribution} />
        {Array.from(groups, ([key, area]) => <Circle key={key} center={area.center} radius={520} pathOptions={{ color: '#4d3171', fillOpacity: .3, weight: 2 }}>
          <Popup><strong>{area.items[0].neighborhood?.name}</strong><ul>{area.items.map((row) => <li key={row.publicCode}><Link to={petPath(row)}>{petName(row)}</Link></li>)}</ul></Popup>
        </Circle>)}<ResetMap />
      </MapContainer>
    </div>
    <ErrorNotice error={query.error} retry={() => void query.refetch()} />{query.isPending && <Loading />}
    {query.data && (points.length ? <section className="stack"><h2>Lista equivalente ao mapa</h2>{points.map((row) => <article className="panel list-row" key={row.publicCode}>
      <div><h3><Link className="text-link" to={petPath(row)}>{petName(row)}</Link></h3><p className="icon-text"><MapPin size={15} /> {row.neighborhood?.name}</p></div><TypeBadge type={row.type} />
    </article>)}</section> : <Empty title="Nenhum caso ativo para este filtro" />)}
  </section>;
}
