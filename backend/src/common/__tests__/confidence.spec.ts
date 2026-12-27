import { assessConfidence, ConfidenceDocument, orientation } from '../confidence';

const doc = (group: string, extra: Partial<ConfidenceDocument> = {}): ConfidenceDocument => ({
  group, sourceGrade: 'A', accuracy: null, authority: null,
  evidence: [{ hypothesisId: 'h', polarity: 'SUPPORT' }], ...extra,
});

describe('confiance informationnelle', () => {
  it('source unique inconnue : faible, mais le signal fort reste à vérifier', () => {
    const result = assessConfidence([doc('1', { sourceGrade: 'UNKNOWN', evidence: [] })]);
    expect(result.level).toBe('FAIBLE');
    expect(orientation(0.8, result.level)).toBe('VERIFIER_ET_CORROBORER');
  });
  it('dix reprises d’un même groupe ne montent pas la confiance', () => {
    expect(assessConfidence(Array.from({ length: 10 }, () => doc('1'))).level).toBe('FAIBLE');
  });
  it('trois sources indépendantes de qualité avec preuves : élevée', () => {
    expect(assessConfidence(['1', '2', '3'].map((g) => doc(g))).level).toBe('ELEVEE');
  });
  it('une contradiction n’est pas masquée par des sources fiables', () => {
    const against = doc('4', { sourceGrade: 'E', evidence: [{ hypothesisId: 'h', polarity: 'CONTRADICT' }] });
    const result = assessConfidence([...['1', '2', '3'].map((g) => doc(g)), against]);
    expect(result.level).toBe('MOYENNE');
    expect(result.contradictedHypotheses).toEqual(['h']);
  });
  it('répétition sans aucune information de qualité : faible', () => {
    const unknown = { sourceGrade: 'UNKNOWN', evidence: [] };
    expect(assessConfidence([doc('1', unknown), doc('2', unknown)]).level).toBe('FAIBLE');
  });
  it('sans document : non déterminable', () => {
    expect(assessConfidence([]).level).toBe('NON_DETERMINABLE');
  });
});
