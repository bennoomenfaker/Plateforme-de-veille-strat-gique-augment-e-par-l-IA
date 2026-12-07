import { qualifyDocument } from '../qualification.engine';
import { buildConfig, competitor, document, keyword, perimeter, reasonCodes } from './test-fixtures';

describe('7. Concurrents, scores bornés et dimensions non configurées', () => {
  it('isole les concurrents par projet : un concurrent d’un autre projet n’est jamais compté', () => {
    const doc = document({
      title: 'Booking.com renforce sa présence',
      contentClean: 'Booking.com annonce une nouvelle offre.',
    });

    const configA = buildConfig({ competitors: [competitor({ name: 'Expedia' })] });
    const configB = buildConfig({ competitors: [competitor({ name: 'Booking.com' })] });

    const resultA = qualifyDocument({ projectId: 'p-a', config: configA, document: doc });
    const resultB = qualifyDocument({ projectId: 'p-b', config: configB, document: doc });

    expect(resultA.foundCompetitors).toEqual([]);
    expect(resultA.competitorScore).toBe(0);
    expect(resultB.foundCompetitors).toEqual(['Booking.com']);
    expect(resultB.competitorScore).toBeGreaterThan(0);

    // Même nom configuré côté A : il n'est compté que si la config de A le contient.
    const configA2 = buildConfig({ competitors: [competitor({ name: 'Booking.com' })] });
    const resultA2 = qualifyDocument({ projectId: 'p-a2', config: configA2, document: doc });
    expect(resultA2.competitorScore).toBeGreaterThan(0);
  });

  it('neutralise une dimension non configurée sans pénalité artificielle', () => {
    const config = buildConfig({
      keywords: [keyword({ phrase: 'acquisition', group: 'REQUIRED' })],
      perimeters: [perimeter({ name: 'Tunisie' })],
      competitors: [],
    });

    const result = qualifyDocument({
      projectId: 'p-no-competitor',
      config,
      document: document({
        title: 'Acquisition en Tunisie',
        contentClean: 'Une acquisition est annoncée en Tunisie.',
      }),
    });

    // (0.5*1 + 0.2*1) / (0.5+0.2) = 1.0 : le poids concurrent retiré est renormalisé.
    expect(result.keywordScore).toBe(1);
    expect(result.geoScore).toBe(1);
    expect(result.competitorScore).toBe(0);
    expect(result.relevanceScore).toBe(1);
    expect(reasonCodes(result)).toContain('COMPETITORS_NOT_CONFIGURED');
    expect(result.decision).toBe('KEEP');
  });

  it('borne tous les scores dans [0,1] et les arrondit à 3 décimales', () => {
    const config = buildConfig({
      keywords: [
        keyword({ phrase: 'acquisition', group: 'REQUIRED' }),
        keyword({ phrase: 'tourisme', group: 'CONTEXT' }),
        keyword({ phrase: 'hotellerie', group: 'CONTEXT' }),
      ],
      perimeters: [perimeter({ name: 'Tunisie' })],
      competitors: [
        competitor({ name: 'Booking.com' }),
        competitor({ name: 'Expedia' }),
      ],
    });

    const result = qualifyDocument({
      projectId: 'p-bounds',
      config,
      document: document({
        title: 'Acquisition et tourisme en Tunisie',
        contentClean: 'Booking.com investit dans l’hôtellerie en Tunisie.',
      }),
    });

    for (const score of [
      result.relevanceScore,
      result.keywordScore,
      result.geoScore,
      result.competitorScore,
    ]) {
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(1);
      expect(score).toBe(Number(score.toFixed(3)));
    }
  });

  it('produit des preuves triées et déterministes sur deux exécutions', () => {
    const config = buildConfig({
      keywords: [
        keyword({ phrase: 'acquisition', group: 'REQUIRED' }),
        keyword({ phrase: 'tourisme', group: 'CONTEXT' }),
      ],
      perimeters: [perimeter({ name: 'Tunisie' })],
      competitors: [competitor({ name: 'Booking.com' })],
    });
    const doc = document({
      title: 'Acquisition, tourisme et Booking.com en Tunisie',
      contentClean: 'Le tourisme tunisien attire Booking.com.',
    });

    const first = qualifyDocument({ projectId: 'p-det', config, document: doc });
    const second = qualifyDocument({ projectId: 'p-det', config, document: doc });

    expect(second).toEqual(first);
    const proofs = first.matches.keywords;
    const sorted = [...proofs].sort(
      (a, b) =>
        a.group.localeCompare(b.group) ||
        a.normalized.localeCompare(b.normalized) ||
        a.field.localeCompare(b.field) ||
        a.offset - b.offset,
    );
    expect(proofs).toEqual(sorted);
  });
});
