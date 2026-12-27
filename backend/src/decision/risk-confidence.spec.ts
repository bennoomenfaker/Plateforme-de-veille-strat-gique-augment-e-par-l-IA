import { assessRiskConfidence } from './risk-confidence';

describe('risk information confidence', () => {
  it('déduplique les reprises d’une même source', () => {
    const result = assessRiskConfidence([
      { verified: true, reliability_grade: 'A', independence_key: 'wire:1', polarity: 'SUPPORT' },
      { verified: true, reliability_grade: 'A', independence_key: 'wire:1', polarity: 'SUPPORT' },
    ]);
    expect(result.level).toBe('FAIBLE');
    expect(result.independent_source_count).toBe(1);
    expect(result.verified_evidence_count).toBe(2);
  });

  it('classe plusieurs sources de qualité sans modifier P×I', () => {
    const result = assessRiskConfidence([
      { verified: true, reliability_grade: 'A', independence_key: 'official', polarity: 'SUPPORT' },
      { verified: true, reliability_grade: 'B', independence_key: 'academic', polarity: 'SUPPORT' },
      { verified: true, reliability_grade: 'A', independence_key: 'company', polarity: 'SUPPORT' },
    ]);
    expect(result.level).toBe('ELEVEE');
    expect(result.independent_source_count).toBe(3);
  });

  it('plafonne une contradiction à MOYENNE', () => {
    const result = assessRiskConfidence([
      { verified: true, reliability_grade: 'A', independence_key: 'official', polarity: 'SUPPORT' },
      { verified: true, reliability_grade: 'A', independence_key: 'academic', polarity: 'CONTRADICT' },
      { verified: true, reliability_grade: 'A', independence_key: 'company', polarity: 'SUPPORT' },
    ]);
    expect(result.level).toBe('MOYENNE');
    expect(result.contradictory_evidence).toBe(true);
  });
});
