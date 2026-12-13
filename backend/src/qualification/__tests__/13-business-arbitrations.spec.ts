import { qualifyDocument } from '../qualification.engine';
import { buildConfig, document, keyword, perimeter, reasonCodes } from './test-fixtures';

/**
 * Arbitrages métier validés le 2026-12-12.
 *
 * 1. Un document dont le seul signal est « hors périmètre géographique » ne
 *    doit jamais être supprimé automatiquement : la décision reste `REVIEW`.
 * 2. Un quasi-doublon `SUSPECTED` (T-4.5) plafonne un `KEEP` à `REVIEW` ; il
 *    ne supprime rien et ne dégrade pas un `EXCLUDE` déjà décidé.
 */
describe('13. Arbitrages métier — hors-périmètre et quasi-doublon', () => {
  const nearDuplicate = {
    status: 'SUSPECTED' as const,
    score: 0.844,
    of_processed_item_id: 'pi-original',
    method: 'CONTENT_SHINGLE',
    version: 't4.5-v1',
  };

  function keepReadyConfig() {
    return buildConfig({
      keywords: [keyword({ phrase: 'acquisition', group: 'REQUIRED' })],
      perimeters: [perimeter({ name: 'Tunisie' })],
    });
  }

  const keepReadyDocument = () =>
    document({
      title: 'Stratégie d’acquisition en Tunisie',
      contentClean:
        'Un groupe hôtelier annonce une nouvelle stratégie d’acquisition en Tunisie.',
    });

  it('(a) hors périmètre seul : REVIEW, jamais EXCLUDE', () => {
    const config = buildConfig({
      perimeters: [perimeter({ name: 'Tunisie' })],
    });

    const result = qualifyDocument({
      projectId: 'p-arb-a',
      config,
      document: document({
        title: 'Acquisition au Maroc',
        contentClean: 'Une acquisition est annoncée au Maroc.',
      }),
    });

    expect(result.geoDecision).toBe('OUT_OF_SCOPE');
    expect(result.decision).toBe('REVIEW');
    expect(result.decision).not.toBe('EXCLUDE');
    expect(reasonCodes(result)).toContain('GEO_OUT_OF_SCOPE');
  });

  it('(b) REQUIRED satisfait mais géographie hors périmètre : REVIEW (KEEP bloqué)', () => {
    const result = qualifyDocument({
      projectId: 'p-arb-b',
      config: keepReadyConfig(),
      document: document({
        title: 'Stratégie d’acquisition au Maroc',
        contentClean:
          'Un groupe hôtelier annonce une nouvelle stratégie d’acquisition au Maroc.',
      }),
    });

    expect(result.foundRequired).toEqual(['acquisition']);
    expect(result.geoDecision).toBe('OUT_OF_SCOPE');
    expect(result.decision).toBe('REVIEW');
  });

  it('(c) quasi-doublon SUSPECTED : un KEEP devient REVIEW avec un motif dédié', () => {
    const result = qualifyDocument({
      projectId: 'p-arb-c',
      config: keepReadyConfig(),
      document: keepReadyDocument(),
      nearDuplicate,
    });

    expect(result.decision).toBe('REVIEW');
    expect(result.signals.nearDuplicateSuspected).toBe(true);
    expect(reasonCodes(result)).toContain('NEAR_DUPLICATE_SUSPECTED');
    expect(result.matches.meta.near_duplicate).toMatchObject({
      status: 'SUSPECTED',
      score: 0.844,
      method: 'CONTENT_SHINGLE',
      of_processed_item_id: 'pi-original',
    });

    const reason = result.reasons.find(
      (item) => item.code === 'NEAR_DUPLICATE_SUSPECTED',
    );
    expect(reason?.severity).toBe('DECISION');
  });

  it('(d) sans suspicion, le même document reste KEEP (témoin)', () => {
    const result = qualifyDocument({
      projectId: 'p-arb-d',
      config: keepReadyConfig(),
      document: keepReadyDocument(),
      nearDuplicate: { ...nearDuplicate, status: 'NONE', score: null },
    });

    expect(result.decision).toBe('KEEP');
    expect(result.signals.nearDuplicateSuspected).toBe(false);
    expect(reasonCodes(result)).not.toContain('NEAR_DUPLICATE_SUSPECTED');
    expect(result.matches.meta.near_duplicate).toMatchObject({ status: 'NONE' });
  });

  it('(e) quasi-doublon SUSPECTED : un EXCLUDE reste EXCLUDE', () => {
    const config = buildConfig({
      project: {
        qualification_config: { auto_exclude: true },
        qualification_config_version: 1,
      },
      keywords: [
        keyword({ phrase: 'acquisition', group: 'REQUIRED' }),
        keyword({ phrase: 'promotion', group: 'EXCLUDED' }),
      ],
      perimeters: [perimeter({ name: 'Tunisie' })],
    });

    const result = qualifyDocument({
      projectId: 'p-arb-e',
      config,
      document: document({
        title: 'Promotion au Maroc',
        contentClean:
          'Une promotion commerciale est annoncée au Maroc.',
      }),
      nearDuplicate,
    });

    expect(result.decision).toBe('EXCLUDE');
    expect(reasonCodes(result)).toContain('EXCLUDED_PRESENT');
    expect(reasonCodes(result)).toContain('NEAR_DUPLICATE_SUSPECTED');
  });
});
