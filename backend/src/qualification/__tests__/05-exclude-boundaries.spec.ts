import { qualifyDocument } from '../qualification.engine';
import { buildConfig, document, keyword, perimeter, reasonCodes } from './test-fixtures';

function config(autoExclude: boolean) {
  return buildConfig({
    project: {
      qualification_config: { auto_exclude: autoExclude },
      qualification_config_version: 1,
    },
    keywords: [
      keyword({ phrase: 'acquisition', group: 'REQUIRED' }),
      keyword({ phrase: 'rumeur', group: 'EXCLUDED' }),
    ],
    perimeters: [perimeter({ name: 'Tunisie' })],
  });
}

describe('5. Frontière EXCLUDE et conflits', () => {
  it('(a) exclut seulement si auto_exclude=true, sans REQUIRED trouvé et sans géo DIRECT', () => {
    const result = qualifyDocument({
      projectId: 'p-excl-a',
      config: config(true),
      document: document({
        title: 'Rumeur au Maroc',
        contentClean: 'Une rumeur évoque un rachat au Maroc.',
      }),
    });

    expect(result.decision).toBe('EXCLUDE');
    expect(result.geoDecision).toBe('OUT_OF_SCOPE');
    expect(result.wouldExclude).toBe(true);
    expect(result.foundRequired).toEqual([]);
    expect(result.foundExcluded).toEqual(['rumeur']);
  });

  it('(b) un conflit REQUIRED + EXCLUDED reste en REVIEW', () => {
    const result = qualifyDocument({
      projectId: 'p-excl-b',
      config: config(true),
      document: document({
        title: 'Rumeur et acquisition au Maroc',
        contentClean:
          'Une rumeur évoque une acquisition au Maroc, confirmée par un communiqué.',
      }),
    });

    expect(result.decision).toBe('REVIEW');
    expect(result.signals.blockingConflict).toBe(true);
    expect(reasonCodes(result)).toContain('CONFLICT_REQUIRED_EXCLUDED');
  });

  it('(c) une géographie DIRECTE refuse l’exclusion automatique', () => {
    const result = qualifyDocument({
      projectId: 'p-excl-c',
      config: config(true),
      document: document({
        title: 'Rumeur en Tunisie',
        contentClean: 'Une rumeur circule en Tunisie.',
      }),
    });

    expect(result.decision).toBe('REVIEW');
    expect(result.geoDecision).toBe('DIRECT');
    expect(reasonCodes(result)).toContain('GEO_DIRECT_OVERRIDES_EXCLUDE');
  });
});
