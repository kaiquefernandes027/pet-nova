import { useQuery } from '@tanstack/react-query';
import { Download, Share2 } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { get } from '../api';
import { colors, date, labeled, petName, petPath, speciesNames, typeLabels } from '../common';
import type { Pet } from '../types';
import { BackLink, Button, Empty, ErrorNotice, Loading, PageTitle } from '../ui';
import { shareUrl } from './detail';

function image(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const item = new Image();
    item.onload = () => resolve(item);
    item.onerror = () => reject(new Error('Não foi possível carregar uma imagem do cartaz.'));
    item.src = url;
  });
}
async function build(row: Pet) {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 1120;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A geração do cartaz está indisponível.');
  ctx.fillStyle = '#fff3d9'; ctx.fillRect(0, 0, 900, 1120);
  ctx.fillStyle = '#34244d'; ctx.fillRect(0, 0, 900, 170);
  ctx.fillStyle = '#f8dda0'; ctx.font = 'bold 25px sans-serif'; ctx.fillText('PET NOVA  ·  NOVA ANDRADINA, MS', 48, 57);
  ctx.fillStyle = 'white'; ctx.font = 'bold 56px sans-serif'; ctx.fillText(typeLabels[row.type].toUpperCase(), 48, 128, 805);
  const photo = await image(row.images[0] ? '/api/v1/uploads/' + row.images[0].id + '/public' : '/icon-512.png');
  const scale = Math.min(804 / photo.width, 449 / photo.height);
  ctx.fillStyle = '#ebe4f2'; ctx.fillRect(48, 198, 804, 445);
  ctx.drawImage(photo, (900 - photo.width * scale) / 2, 198 + (445 - photo.height * scale) / 2, photo.width * scale, photo.height * scale);
  ctx.fillStyle = '#272136'; ctx.font = 'bold 53px sans-serif'; ctx.fillText(petName(row), 48, 722, 804);
  ctx.font = '29px sans-serif'; ctx.fillText(speciesNames[row.species] + ' · ' + labeled(colors, row.color), 48, 775, 804);
  ctx.fillText((row.neighborhood?.name ?? 'Nova Andradina') + ' · ' + date(row.eventDate), 48, 826, 804);
  ctx.strokeStyle = '#8b7895'; ctx.beginPath(); ctx.moveTo(48, 862); ctx.lineTo(852, 862); ctx.stroke();
  ctx.font = 'bold 30px sans-serif'; ctx.fillText(row.publicCode, 48, 931, 620);
  ctx.font = '24px sans-serif'; ctx.fillText('Leia o QR Code para consultar o caso', 48, 984, 620);
  ctx.fillText('e entrar em contato pelo Pet Nova.', 48, 1019, 620);
  const url = shareUrl(row.publicCode);
  ctx.font = '21px sans-serif';
  ctx.fillText(url, 48, 1060, 620);
  const qr = await image(await QRCode.toDataURL(url, { margin: 2, width: 173, errorCorrectionLevel: 'M' }));
  ctx.drawImage(qr, 679, 895, 173, 173);
  return canvas.toDataURL('image/png');
}

export function PosterPage() {
  const { code } = useParams();
  const [params] = useSearchParams();
  const adoption = params.has('adocao');
  const query = useQuery({ queryKey: ['poster', code, adoption], queryFn: () => get<Pet>((adoption ? '/adoptions/' : '/cases/') + code + '/poster') });
  const [png, setPng] = useState('');
  const [error, setError] = useState<unknown>();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!query.data?.neighborhood) return;
    let current = true;
    setPng('');
    setError(undefined);
    void build(query.data).then((value) => { if (current) setPng(value); }).catch((err) => { if (current) setError(err); });
    return () => { current = false; };
  }, [query.data]);
  if (query.isPending) return <Loading />;
  if (!query.data?.neighborhood) return <Empty title="Cartaz indisponível"><ErrorNotice error={query.error} /></Empty>;
  const row = query.data;
  return <section className="section-page info-page">
    <BackLink to={petPath(row)}>Voltar à publicação</BackLink><PageTitle title="Cartaz digital" description="Compartilhe o cartaz para que outras pessoas possam consultar a situação atual da publicação." />
    <ErrorNotice error={error} />{!png && !error && <Loading>Gerando cartaz…</Loading>}
    {!!png && <><div className="actions"><Button asChild><a href={png} download={row.publicCode + '.png'}><Download size={18} /> Baixar PNG</a></Button>
      <Button variant="outline" onClick={() => {
        if (navigator.share) void navigator.share({ title: 'Pet Nova', url: shareUrl(row.publicCode) }).catch(() => undefined);
        else if (navigator.clipboard) void navigator.clipboard.writeText(shareUrl(row.publicCode)).then(() => setCopied(true)).catch(setError);
      }}><Share2 size={17} /> Compartilhar link</Button></div>
      {copied && <span role="status">Link copiado.</span>}
      <img className="poster-image" src={png} width="900" height="1120" alt={'Cartaz de ' + petName(row) + ' com código ' + row.publicCode} />
    </>}
  </section>;
}

