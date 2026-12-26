import {
  STRATEGIC_METHOD_FRAMEWORKS,
  buildMethodFrameworks,
  sanitizeMethodTags,
} from '../strategic-methods';

describe('Lot 6 — référentiel méthodes stratégiques', () => {
  it('déclare les 7 cadres du brief avec leurs facteurs', () => {
    const ids = STRATEGIC_METHOD_FRAMEWORKS.map((f) => f.id);
    expect(ids).toEqual([
      'PESTEL',
      'PORTER',
      'SWOT',
      'BENCHMARKING',
      'REGULATORY',
      'TECHNOLOGY',
      'PROSPECTIVE',
    ]);
    const pestel = STRATEGIC_METHOD_FRAMEWORKS.find((f) => f.id === 'PESTEL')!;
    expect(pestel.factors).toHaveLength(6);
    const porter = STRATEGIC_METHOD_FRAMEWORKS.find((f) => f.id === 'PORTER')!;
    expect(porter.factors).toHaveLength(5);
  });

  it('sanitizeMethodTags ne garde que les tags connus, sans doublon', () => {
    expect(
      sanitizeMethodTags(['PESTEL_LEGAL', 'INVENTE', 'PESTEL_LEGAL', 42, null]),
    ).toEqual(['PESTEL_LEGAL']);
    expect(sanitizeMethodTags(undefined)).toEqual([]);
    expect(sanitizeMethodTags('PESTEL_LEGAL')).toEqual([]);
  });

  it('agrège uniquement les insights explicitement tagués et déclare les vides', () => {
    const frameworks = buildMethodFrameworks([
      {
        id: 'i1',
        title: 'Nouvelle norme',
        description: 'Obligation sectorielle',
        category: 'THREAT',
        status: 'PROPOSED',
        evidence_count: 2,
        metadata: { method_tags: ['PESTEL_LEGAL', 'REG_OBLIGATIONS', 'TAG_INCONNU'] },
      },
      {
        id: 'i2',
        title: 'Insight sans tag',
        description: 'Non classé',
        category: 'OPPORTUNITY',
        status: 'PROPOSED',
        evidence_count: 1,
        metadata: {},
      },
    ]);
    const pestel = frameworks.find((f) => f.id === 'PESTEL')!;
    const legal = pestel.factors.find((f) => f.tag === 'PESTEL_LEGAL')!;
    expect(legal.empty).toBe(false);
    expect(legal.insights.map((i) => i.id)).toEqual(['i1']);
    const eco = pestel.factors.find((f) => f.tag === 'PESTEL_ECONOMIQUE')!;
    expect(eco.empty).toBe(true);
    expect(eco.empty_reason).toMatch(/ne pas classer automatiquement/);
    // L'insight non tagué n'apparaît dans aucun facteur.
    const allIds = frameworks.flatMap((f) =>
      f.factors.flatMap((x) => x.insights.map((i) => i.id)),
    );
    expect(allIds).toEqual(['i1', 'i1']);
  });
});
