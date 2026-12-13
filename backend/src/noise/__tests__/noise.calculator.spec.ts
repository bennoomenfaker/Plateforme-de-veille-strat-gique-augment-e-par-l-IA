import {
  computeNoise,
  NoiseInput,
  NoiseProcessedRow,
} from '../noise.calculator';
import { parseNoiseQuery } from '../noise.dto';

function processed(
  overrides: Partial<NoiseProcessedRow> & { id: string },
): NoiseProcessedRow {
  return {
    collection_plan_id: 'plan-1',
    processing_status: 'DONE',
    error_message: null,
    title: 'Titre',
    content_clean: 'Contenu suffisamment long pour être analysé. '.repeat(10),
    content_excerpt: null,
    metadata: null,
    ...overrides,
  };
}

function baseInput(overrides: Partial<NoiseInput> = {}): NoiseInput {
  return {
    projectId: 'proj-1',
    planId: null,
    from: null,
    to: null,
    rawItems: [],
    processed: [],
    qualifications: [],
    jobs: [],
    plans: [{ id: 'plan-1', question: 'Quelles tendances ?' }],
    ...overrides,
  };
}

describe('T-6.2 — computeNoise', () => {
  it('calcule un taux nul sans document', () => {
    const result = computeNoise(baseInput());
    expect(result.documents_seen).toBe(0);
    expect(result.noise.rate).toBe(0);
    expect(result.methodology.version).toBe('t6.2-v1');
  });

  it('compte les doublons exacts depuis les journaux de collecte', () => {
    const result = computeNoise(
      baseInput({
        rawItems: [{ collection_plan_id: 'plan-1' }],
        jobs: [
          {
            collection_plan_id: 'plan-1',
            logs: { collected: 1, duplicates: 2, failed: 0, sources: [] },
          },
        ],
      }),
    );
    expect(result.raw_items).toBe(1);
    expect(result.exact_duplicates).toBe(2);
    expect(result.documents_seen).toBe(3);
    expect(result.noise.by_category.exact_duplicates).toBe(2);
    expect(result.noise.total).toBe(2);
    expect(result.noise.rate).toBe(0.6667);
  });

  it('lit les motifs T-4.4 stockés dans les métadonnées', () => {
    const result = computeNoise(
      baseInput({
        rawItems: [{ collection_plan_id: 'plan-1' }],
        processed: [
          processed({
            id: 'pi-1',
            processing_status: 'SKIPPED',
            error_message: 'content_quality:TITLE_ONLY',
            metadata: {
              content_quality: {
                status: 'TITLE_ONLY',
                excludedFromQualification: true,
                reasons: ['body_empty'],
              },
            },
          }),
        ],
      }),
    );
    expect(result.noise.by_category.incomplete).toBe(1);
    expect(result.reasons).toBeTruthy();
    expect(
      result.reasons.some((reason) => reason.code === 'TITLE_ONLY:body_empty'),
    ).toBe(true);
  });

  it('classe à la volée un document historique sans métadonnées', () => {
    const result = computeNoise(
      baseInput({
        rawItems: [{ collection_plan_id: 'plan-1' }],
        processed: [
          processed({
            id: 'legacy-1',
            processing_status: 'SKIPPED',
            error_message: 'content_too_short',
            content_clean: null,
            content_excerpt: null,
            title: null,
          }),
        ],
      }),
    );
    expect(result.noise.by_category.incomplete).toBe(1);
    expect(
      result.reasons.some((reason) => reason.code === 'legacy:content_too_short'),
    ).toBe(true);
  });

  it('compte les quasi-doublons sans les confondre avec les doublons exacts', () => {
    const result = computeNoise(
      baseInput({
        rawItems: [{ collection_plan_id: 'plan-1' }],
        processed: [
          processed({
            id: 'pi-1',
            metadata: {
              duplicate: {
                status: 'SUSPECTED',
                method: 'CONTENT_SHINGLE',
                of_processed_item_id: 'pi-0',
                score: 0.91,
              },
            },
          }),
        ],
      }),
    );
    expect(result.noise.by_category.near_duplicates).toBe(1);
    expect(result.noise.by_category.exact_duplicates).toBe(0);
    expect(
      result.reasons.some((reason) => reason.code === 'NEAR_DUPLICATE:CONTENT_SHINGLE'),
    ).toBe(true);
  });

  it('compte les publicités détectées', () => {
    const result = computeNoise(
      baseInput({
        rawItems: [{ collection_plan_id: 'plan-1' }],
        processed: [
          processed({
            id: 'pi-1',
            title: 'Contenu sponsorisé : nos offres',
            metadata: {
              advertisement: {
                isAdvertisement: true,
                matches: ['contenu_sponsorise'],
              },
            },
          }),
        ],
      }),
    );
    expect(result.noise.by_category.advertisements).toBe(1);
    expect(result.reasons.some((reason) => reason.code === 'ADVERTISEMENT:contenu_sponsorise')).toBe(
      true,
    );
  });

  it('compte les documents exclus du périmètre depuis la qualification courante', () => {
    const result = computeNoise(
      baseInput({
        rawItems: [{ collection_plan_id: 'plan-1' }],
        processed: [processed({ id: 'pi-1' })],
        qualifications: [
          {
            processed_item_id: 'pi-1',
            decision: 'EXCLUDE',
            geo_decision: 'OUT_OF_SCOPE',
            reasons: [{ code: 'GEO_OUT_OF_SCOPE' }],
          },
        ],
      }),
    );
    expect(result.noise.by_category.out_of_scope).toBe(1);
    expect(result.reasons.some((reason) => reason.code === 'GEO_OUT_OF_SCOPE')).toBe(true);
  });

  it('ne compte pas une erreur technique comme du bruit éditorial', () => {
    const result = computeNoise(
      baseInput({
        rawItems: [{ collection_plan_id: 'plan-1' }],
        processed: [
          processed({ id: 'pi-1', processing_status: 'FAILED' }),
          processed({
            id: 'pi-2',
            metadata: { qualification: { status: 'FAILED', error_code: 'Error' } },
          }),
        ],
      }),
    );
    expect(result.noise.total).toBe(0);
    expect(result.technical.processing_failures).toBe(1);
    expect(result.technical.qualification_failures).toBe(1);
    expect(result.technical.rate).toBe(1);
    expect(result.reasons.every((reason) => reason.category === 'technical')).toBe(true);
  });

  it('ne compte qu’une fois un document cumulant plusieurs motifs', () => {
    const result = computeNoise(
      baseInput({
        rawItems: [{ collection_plan_id: 'plan-1' }],
        processed: [
          processed({
            id: 'pi-1',
            metadata: {
              content_quality: {
                status: 'TOO_SHORT',
                excludedFromQualification: true,
                reasons: ['below_min_content_chars'],
              },
              duplicate: { status: 'SUSPECTED', method: 'EXACT_CONTENT' },
              advertisement: { isAdvertisement: true, matches: ['publicite'] },
            },
          }),
        ],
      }),
    );
    expect(result.noise.total).toBe(1);
    expect(result.noise.by_category.incomplete).toBe(1);
    expect(result.noise.by_category.near_duplicates).toBe(1);
    expect(result.noise.by_category.advertisements).toBe(1);
  });

  it('agrège par plan et expose la question du plan', () => {
    const result = computeNoise(
      baseInput({
        plans: [
          { id: 'plan-1', question: 'Tendances tourisme' },
          { id: 'plan-2', question: 'Investissements' },
        ],
        rawItems: [
          { collection_plan_id: 'plan-1' },
          { collection_plan_id: 'plan-2' },
          { collection_plan_id: 'plan-1' },
        ],
        processed: [
          processed({ id: 'pi-1', collection_plan_id: 'plan-1' }),
          processed({ id: 'pi-2', collection_plan_id: 'plan-2' }),
        ],
      }),
    );
    expect(result.by_plan).toHaveLength(2);
    const plan1 = result.by_plan.find((bucket) => bucket.plan_id === 'plan-1');
    expect(plan1?.plan_question).toBe('Tendances tourisme');
    expect(plan1?.raw_items).toBe(2);
    expect(plan1?.documents_seen).toBe(2);
  });

  it('compte séparément les échecs de source sans les imputer au bruit', () => {
    const result = computeNoise(
      baseInput({
        rawItems: [{ collection_plan_id: 'plan-1' }],
        jobs: [
          {
            collection_plan_id: 'plan-1',
            logs: {
              duplicates: 0,
              sources: [{ source: 'https://x.test', errors: 1 }],
            },
          },
        ],
      }),
    );
    expect(result.noise.total).toBe(0);
    expect(
      result.reasons.some((reason) => reason.code === 'SOURCE_ERROR:https://x.test'),
    ).toBe(true);
  });
});

describe('T-6.2 — parseNoiseQuery', () => {
  it('accepte une requête vide', () => {
    expect(parseNoiseQuery({})).toEqual({ plan_id: null, from: null, to: null });
  });

  it('normalise les dates ISO', () => {
    const query = parseNoiseQuery({
      from: '2026-01-01',
      to: '2026-02-01T00:00:00Z',
      planId: 'plan-1',
    });
    expect(query.plan_id).toBe('plan-1');
    expect(query.from).toBe(new Date('2026-01-01').toISOString());
    expect(query.to).toBe('2026-02-01T00:00:00.000Z');
  });

  it('refuse une date invalide', () => {
    expect(() => parseNoiseQuery({ from: 'pas-une-date' })).toThrow();
  });

  it('refuse une période inversée', () => {
    expect(() =>
      parseNoiseQuery({ from: '2026-03-01', to: '2026-02-01' }),
    ).toThrow();
  });
});
