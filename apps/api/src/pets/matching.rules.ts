const day = 86_400_000;
const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '')
  .toLocaleLowerCase('pt-BR').trim().replace(/\s+/g, ' ');

type MatchInput = {
  species: string; neighborhoodId: string; eventDate: Date; color: string; size: string | null; sex: string | null; traits: string[];
  neighborhood: { publicLat: number; publicLng: number };
};
export const defaultRules = { minimumScore: 60, minimumCoverage: 55, areaWeight: 30, dateWeight: 25, colorWeight: 20, sizeWeight: 10, sexWeight: 10, traitsWeight: 5 };
type Rules = typeof defaultRules;
export function compare(lost: MatchInput, found: MatchInput, rules: Rules) {
  if (lost.species !== found.species) return null;
  const age = (found.eventDate.getTime() - lost.eventDate.getTime()) / day;
  if (age < -2 || age > 60 || (lost.sex && found.sex && lost.sex !== found.sex)) return null;
  const reasons: { label: string; contribution: number; max: number }[] = [];
  const add = (label: string, weight: number, similarity: number) => {
    if (weight > 0) reasons.push({ label, contribution: Math.round(weight * similarity), max: weight });
  };
  const dLat = (lost.neighborhood.publicLat - found.neighborhood.publicLat) * 111;
  const dLng = (lost.neighborhood.publicLng - found.neighborhood.publicLng) * 111 * Math.cos(lost.neighborhood.publicLat * Math.PI / 180);
  add('Região aproximada', rules.areaWeight, lost.neighborhoodId === found.neighborhoodId ? 1 : Math.hypot(dLat, dLng) < 3 ? .65 : .15);
  add('Compatibilidade de datas', rules.dateWeight, age < 0 ? .5 : age <= 7 ? 1 : age <= 21 ? .75 : .4);
  if (lost.color !== 'OTHER' && found.color !== 'OTHER') add('Cor predominante', rules.colorWeight, Number(lost.color === found.color));
  if (lost.size && found.size) add('Porte', rules.sizeWeight, Number(lost.size === found.size));
  if (lost.sex && found.sex) add('Sexo', rules.sexWeight, Number(lost.sex === found.sex));
  if (lost.traits.length && found.traits.length) {
    const left = new Set(lost.traits.map(normalize));
    const right = new Set(found.traits.map(normalize));
    const shared = [...left].filter((value) => right.has(value)).length;
    add('Características distintivas', rules.traitsWeight, shared / new Set([...left, ...right]).size);
  }
  const coverage = reasons.reduce((sum, part) => sum + part.max, 0);
  if (!coverage) return null;
  const score = Math.round(reasons.reduce((sum, part) => sum + part.contribution, 0) * 100 / coverage);
  return { score, coverage, reasons };
}


