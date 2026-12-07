import { qualifyDocument } from '../qualification.engine';
import { buildConfig, document, keyword, reasonCodes } from './test-fixtures';

describe('4. EXCLUDED + auto_exclude=false → REVIEW', () => {
  it('signale wouldExclude mais ne supprime rien quand l’exclusion automatique est désactivée', () => {
    const config = buildConfig({
      project: { qualification_config: { auto_exclude: false }, qualification_config_version: 1 },
      keywords: [
        keyword({ phrase: 'acquisition', group: 'REQUIRED' }),
        keyword({ phrase: 'rumeur', group: 'EXCLUDED' }),
      ],
    });

    const result = qualifyDocument({
      projectId: 'p-excl-disabled',
      config,
      document: document({
        title: 'Une rumeur circule sur le marché',
        contentClean: 'La rumeur d’un rachat non confirmé se propage.',
      }),
    });

    expect(result.decision).toBe('REVIEW');
    expect(result.wouldExclude).toBe(true);
    expect(result.foundExcluded).toEqual(['rumeur']);

    const codes = reasonCodes(result);
    expect(codes).toContain('EXCLUDED_PRESENT');
    expect(codes).toContain('EXCLUDE_DISABLED');
    expect(result.decision).not.toBe('EXCLUDE');
  });
});
