import { KeywordFilter } from '../filters/keyword.filter';

describe('Lot 3 — KeywordFilter normalisé', () => {
  const filter = new KeywordFilter();

  it('ignore la casse et les accents', () => {
    const items = [{ title: 'ÉCONOMIE circulaire en Tunisie', content: '' }];
    expect(filter.filterInclude(items, ['economie'])).toHaveLength(1);
    expect(filter.filterInclude(items, ['ÉCONOMIE'])).toHaveLength(1);
  });

  it('respecte les limites de mots : art ne matche pas partir', () => {
    const items = [
      { title: 'Il faut partir demain', content: '' },
      { title: 'Le marché de l’art progresse', content: '' },
    ];
    const result = filter.filterInclude(items, ['art']);
    expect(result).toHaveLength(1);
    expect(result[0].title).toContain('marché de l’art');
  });

  it('accepte plusieurs mots et la ponctuation accentuée', () => {
    const items = [
      { title: 'Rapport sur l’énergie solaire', content: '' },
      { title: 'Rapport sur l’énergie éolienne', content: '' },
    ];
    const result = filter.filterInclude(items, ['énergie solaire']);
    expect(result).toHaveLength(1);
  });

  it('gère alias, mode CONTAINS et EXACT comme frontière de mots', () => {
    const items = [{ title: 'Hôtellerie : nouvelle capacité', content: '' }];
    expect(
      filter.filterInclude(items, [
        { phrase: 'hotel', aliases: ['hôtellerie'], matchMode: 'WORD' },
      ]),
    ).toHaveLength(1);
    expect(
      filter.filterInclude(items, [
        { phrase: 'hotel', aliases: ['hôtellerie'], matchMode: 'CONTAINS' },
      ]),
    ).toHaveLength(1);
    expect(
      filter.filterInclude(items, [
        { phrase: 'hôtellerie', matchMode: 'EXACT' },
      ]),
    ).toHaveLength(1);
    expect(
      filter.filterInclude(items, [{ phrase: 'ôtell', matchMode: 'WORD' }]),
    ).toHaveLength(0);
    expect(
      filter.filterInclude(items, [{ phrase: 'ôtell', matchMode: 'CONTAINS' }]),
    ).toHaveLength(1);
  });

  it('exclut avec les mêmes règles normalisées et laisse tout passer à vide', () => {
    const items = [
      { title: 'Offre d’emploi', content: '' },
      { title: 'Communiqué de presse', content: '' },
    ];
    expect(filter.filterExclude(items, ['emploi'])).toHaveLength(1);
    expect(filter.filterExclude(items, [])).toHaveLength(2);
    expect(filter.filterInclude(items, [])).toHaveLength(2);
  });

  it('explique chaque décision avec les termes d’inclusion et d’exclusion déclenchés', () => {
    expect(filter.evaluateItem(
      { title: 'Hydrogène vert en Tunisie', content: '' },
      [{ phrase: 'hydrogène', aliases: ['hydrogen'] }],
      ['emploi'],
    )).toEqual({
      decision: 'KEEP',
      matchedInclude: ['hydrogène'],
      matchedExclude: [],
      includeConfigured: true,
    });

    expect(filter.evaluateItem(
      { title: 'Offre emploi hydrogène', content: '' },
      ['hydrogène'],
      ['emploi'],
    )).toMatchObject({
      decision: 'REJECT',
      matchedInclude: ['hydrogène'],
      matchedExclude: ['emploi'],
    });
  });
});
