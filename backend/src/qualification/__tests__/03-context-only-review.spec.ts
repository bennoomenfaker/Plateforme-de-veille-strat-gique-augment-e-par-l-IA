import { qualifyDocument } from '../qualification.engine';
import { buildConfig, document, keyword, perimeter, reasonCodes } from './test-fixtures';

describe('3. « Tunisie » seul → REVIEW (CONTEXT ne suffit jamais)', () => {
  it('ne produit jamais KEEP avec uniquement des CONTEXT, même en géographie directe', () => {
    const config = buildConfig({
      keywords: [
        keyword({ phrase: 'Tunisie', group: 'CONTEXT' }),
        keyword({ phrase: 'tourisme', group: 'CONTEXT' }),
      ],
      perimeters: [perimeter({ name: 'Tunisie' })],
    });

    const result = qualifyDocument({
      projectId: 'p-context',
      config,
      document: document({
        title: 'Le tourisme en Tunisie progresse',
        contentClean: 'La Tunisie attire de nouveaux voyageurs cet été.',
      }),
    });

    expect(result.decision).toBe('REVIEW');
    expect(result.foundRequired).toEqual([]);
    expect(result.geoDecision).toBe('DIRECT');

    const codes = reasonCodes(result);
    expect(codes).toContain('CONTEXT_ONLY');
    expect(codes).toContain('NO_REQUIRED_CONFIGURED');
    expect(codes).not.toContain('REQUIRED_SATISFIED');
    expect(result.decision).not.toBe('KEEP');
  });
});
