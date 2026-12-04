import { compare, defaultRules } from './matching.rules';

const date = new Date('2027-03-08T00:00:00Z');
const area = { publicLat: -22.23, publicLng: -53.34 };
const animal = { species: 'DOG', neighborhoodId: 'centro', eventDate: date, color: 'BROWN', sex: null, size: null, traits: [], neighborhood: area };
describe('correspondências explicáveis', () => {
  it('retira atributos desconhecidos do denominador', () => {
    const result = compare(animal, animal, defaultRules);
    expect(result).toMatchObject({ score: 100, coverage: 75 });
    expect(result?.reasons.map(({ label }) => label)).toEqual(['Região aproximada', 'Compatibilidade de datas', 'Cor predominante']);
  });
  it('não transforma cor desconhecida em compatibilidade', () => {
    const result = compare({ ...animal, color: 'OTHER' }, { ...animal, color: 'OTHER' }, defaultRules);
    expect(result).toMatchObject({ score: 100, coverage: 55 });
  });
  it('modela a incerteza temporal, distingue espécies e rejeita conflitos claros', () => {
    expect(compare(animal, { ...animal, species: 'CAT' }, defaultRules)).toBeNull();
    expect(compare({ ...animal, sex: 'FEMALE' }, { ...animal, sex: 'MALE' }, defaultRules)).toBeNull();
    expect(compare(animal, { ...animal, eventDate: new Date('2027-03-01') }, defaultRules)).toBeNull();
    expect(compare(animal, { ...animal, eventDate: new Date('2027-03-07') }, defaultRules)?.score).toBeLessThan(100);
  });
});

