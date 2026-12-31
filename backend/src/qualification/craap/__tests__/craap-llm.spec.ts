import { isTrusted, CRAAP_MIN, CRAAP_MAX } from '../../../common/craap-weight';
import { toLlmDimension } from '../craap-llm.service';

describe('CRAAP proposé par le LLM', () => {
  const content = 'Rapport publié par l’Institut National de la Statistique en 2026.';

  it('retient une note justifiée par un extrait réel', () => {
    const d = toLlmDimension({ score: 2, rationale: 'Organisme public', quote: 'Institut National de la Statistique' }, content);
    expect(d).toMatchObject({ status: 'KNOWN', score: 2, origin: 'LLM' });
  });

  it('refuse un extrait inventé ou une note hors échelle', () => {
    expect(toLlmDimension({ score: 2, rationale: 'x', quote: 'phrase totalement absente' }, content).status).toBe('UNKNOWN');
    expect(toLlmDimension({ score: 4, rationale: 'x', quote: 'Institut National' }, content).score).toBeNull();
  });

  it('n’utilise une proposition IA qu’après validation humaine', () => {
    expect(isTrusted({ origin: 'PROPOSED_MIXED', reviews: [] })).toBe(false);
    expect(isTrusted({ origin: 'PROPOSED_MIXED', reviews: [{ action: 'VALIDATED' }] })).toBe(true);
    expect(isTrusted({ origin: 'PROPOSED_RULE', reviews: [{ action: 'REJECTED' }] })).toBe(false);
    expect(CRAAP_MIN).toBeLessThan(CRAAP_MAX);
  });
});
