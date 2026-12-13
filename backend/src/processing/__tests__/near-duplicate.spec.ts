import {
  findNearDuplicate,
  jaccardSimilarity,
  normalizeDuplicateText,
} from '../near-duplicate';

const LONG_TEXT =
  'Le marché du tourisme en Tunisie connaît une transformation profonde. ' +
  'Les groupes hôteliers investissent dans la rénovation de leurs établissements, ' +
  'tandis que les compagnies aériennes renforcent leurs liaisons vers les villes côtières. ' +
  'Les autorités publiques accompagnent ces projets par des dispositifs fiscaux et des ' +
  'programmes de formation destinés aux professionnels du secteur. Les voyagistes ' +
  'internationaux observent une reprise progressive de la demande et ajustent leurs offres ' +
  'vers des séjours plus longs. La concurrence régionale reste vive et les opérateurs ' +
  'cherchent à se différencier par la qualité de service et la diversification des produits.';

function article(id: string, title: string, content: string) {
  return { id, title, contentClean: content };
}

describe('T-4.5 — findNearDuplicate', () => {
  it('ne signale rien sans document comparable', () => {
    const result = findNearDuplicate(article('a', 'Titre', LONG_TEXT), []);
    expect(result.status).toBe('NONE');
    expect(result.of_processed_item_id).toBeNull();
  });

  it('ne compare pas un document trop court', () => {
    const result = findNearDuplicate(article('a', '', 'Texte court.'), [
      article('b', '', 'Texte court.'),
    ]);
    expect(result.status).toBe('NONE');
  });

  it('détecte un contenu strictement identique', () => {
    const result = findNearDuplicate(article('a', 'Titre A', LONG_TEXT), [
      article('b', 'Titre B', LONG_TEXT),
    ]);
    expect(result.status).toBe('SUSPECTED');
    expect(result.method).toBe('EXACT_CONTENT');
    expect(result.of_processed_item_id).toBe('b');
    expect(result.score).toBe(1);
  });

  it('détecte une syndication légèrement remaniée', () => {
    const syndicated = LONG_TEXT.replace(
      'transformation profonde',
      'mutation profonde',
    ).replace('concurrence régionale', 'concurrence locale');
    const result = findNearDuplicate(article('a', 'Titre A', syndicated), [
      article('b', 'Titre B', LONG_TEXT),
    ]);
    expect(result.status).toBe('SUSPECTED');
    expect(result.method).toBe('CONTENT_SHINGLE');
    expect(result.score).toBeGreaterThanOrEqual(0.8);
  });

  it('détecte un titre identique avec un contenu proche', () => {
    const title = 'Le tourisme tunisien accélère sa transformation';
    const close = LONG_TEXT + ' Une conclusion complémentaire est ajoutée ici.';
    const result = findNearDuplicate(article('a', title, close), [
      article('b', title, LONG_TEXT),
    ]);
    expect(result.status).toBe('SUSPECTED');
    expect(['TITLE_EXACT', 'CONTENT_SHINGLE']).toContain(result.method);
  });

  it('ne confond pas deux articles différents sur le même thème', () => {
    const other =
      'La filière solaire au Maroc attire de nouveaux investisseurs. Les projets ' +
      'photovoltaïques se multiplient dans les régions désertiques. Les entreprises ' +
      'locales développent des compétences techniques et industrielles. Le cadre ' +
      'réglementaire évolue pour faciliter le raccordement au réseau électrique. Les ' +
      'banques proposent des financements adaptés aux infrastructures de grande taille. ' +
      'Les experts soulignent la nécessité de stocker l’énergie produite et de moderniser ' +
      'les lignes de transport. La formation des ingénieurs devient un enjeu central pour ' +
      'accompagner cette croissance et réduire la dépendance aux importations.';
    const result = findNearDuplicate(article('a', 'Tourisme en Tunisie', LONG_TEXT), [
      article('b', 'Énergie solaire au Maroc', other),
    ]);
    expect(result.status).toBe('NONE');
  });

  it('ne confond pas un titre éditorial récurrent avec un doublon', () => {
    const title = 'Le journal de la semaine';
    const other =
      'Cette semaine, le parlement examine une réforme du système de santé. Les ' +
      'débats portent sur le financement des hôpitaux publics et la formation des ' +
      'médecins. Les syndicats demandent des garanties sur les effectifs. Le ' +
      'gouvernement défend un calendrier progressif et annonce des crédits ' +
      'supplémentaires. Les oppositions réclament une évaluation indépendante avant ' +
      'toute mise en œuvre. La commission parlementaire doit rendre son rapport au ' +
      'printemps et les associations de patients seront entendues.';
    const result = findNearDuplicate(article('a', title, LONG_TEXT), [
      article('b', title, other),
    ]);
    expect(result.status).toBe('NONE');
  });

  it('normalise accents, casse et ponctuation', () => {
    expect(normalizeDuplicateText('Hôtellerie, TUNISIE !')).toBe(
      'hotellerie tunisie',
    );
  });

  it('calcule une similarité Jaccard bornée', () => {
    expect(jaccardSimilarity(new Set(['a', 'b']), new Set(['a', 'b']))).toBe(1);
    expect(jaccardSimilarity(new Set(['a']), new Set(['b']))).toBe(0);
    expect(jaccardSimilarity(new Set(), new Set(['a']))).toBe(0);
  });
});
