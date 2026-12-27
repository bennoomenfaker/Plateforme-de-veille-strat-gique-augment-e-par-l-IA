import { groupIndependentDocuments } from '../independence';

const text = (n: number) =>
  Array.from({ length: 80 }, (_, i) => `mot${n}x${i}`).join(' ');
const doc = (id: string, host: string, body: number, title = `Titre ${id}`) => ({
  id,
  articleUrl: `https://${host}/article/${id}`,
  title,
  content: text(body),
});
const count = (docs: Parameters<typeof groupIndependentDocuments>[0]) =>
  groupIndependentDocuments(docs).groupCount;

describe('groupIndependentDocuments', () => {
  it('une dépêche reprise sur 10 sites = 1 corroboration', () => {
    expect(count(Array.from({ length: 10 }, (_, i) => doc(`${i}`, `s${i}.com`, 1, 'Depeche')))).toBe(1);
  });
  it('cinq articles d’un même site = 1 corroboration', () => {
    expect(count([1, 2, 3, 4, 5].map((i) => doc(`${i}`, 'a.com', i)))).toBe(1);
  });
  it('sources réellement indépendantes comptées séparément', () => {
    expect(count([1, 2, 3].map((i) => doc(`${i}`, `s${i}.com`, i)))).toBe(3);
  });
  it('une reprise légèrement modifiée reste une seule corroboration', () => {
    const original = doc('1', 'a.com', 1);
    const copy = { ...doc('2', 'b.com', 1), content: `${text(1)} ajout` };
    expect(count([original, copy])).toBe(1);
  });
  it('provenance inconnue jamais comptée, source unique conservée', () => {
    const result = groupIndependentDocuments([{ id: 'x', title: 't' }, doc('1', 'a.com', 1)]);
    expect(result.groupCount).toBe(1);
    expect(result.unknownIds).toEqual(['x']);
  });
  it('ne fusionne pas des URL différant par un paramètre métier', () => {
    const g = groupIndependentDocuments([
      { id: '1', articleUrl: 'https://a.com/n?id=1', title: 'a' },
      { id: '2', articleUrl: 'https://a.com/n?id=2&utm_source=x', title: 'b' },
    ]);
    expect(g.groupCount).toBe(1); // même éditeur
  });
});
