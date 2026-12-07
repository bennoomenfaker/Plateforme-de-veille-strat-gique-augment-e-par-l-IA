import { qualifyDocument } from '../qualification.engine';
import { buildConfig, document, keyword, perimeter, reasonCodes } from './test-fixtures';

describe('2. REQUIRED + géographie DIRECT → KEEP', () => {
  it('retient le document quand un REQUIRED et un périmètre direct sont présents', () => {
    const config = buildConfig({
      keywords: [
        keyword({ phrase: 'acquisition', group: 'REQUIRED' }),
        keyword({ phrase: 'tourisme', group: 'CONTEXT' }),
      ],
      perimeters: [perimeter({ name: 'Tunisie', aliases: ['TN', 'Tunisia'], iso_code: 'TN' })],
    });

    const result = qualifyDocument({
      projectId: 'p-keep',
      config,
      document: document({
        title: 'Stratégie d’acquisition dans le tourisme',
        contentClean:
          'Un groupe hôtelier annonce une nouvelle stratégie d’acquisition en Tunisie.',
      }),
    });

    expect(result.decision).toBe('KEEP');
    expect(result.foundRequired).toEqual(['acquisition']);
    expect(result.keywordScore).toBeGreaterThan(0);
    expect(result.geoDecision).toBe('DIRECT');
    expect(result.wouldExclude).toBe(false);

    const codes = reasonCodes(result);
    expect(codes).toContain('REQUIRED_SATISFIED');
    expect(codes).toContain('GEO_DIRECT');
    expect(result.matches.keywords.length).toBeGreaterThan(0);
    expect(result.matches.meta.document_fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });
});
