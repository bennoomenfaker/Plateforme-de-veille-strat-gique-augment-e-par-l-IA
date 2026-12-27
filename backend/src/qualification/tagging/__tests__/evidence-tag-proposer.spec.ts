import { TagDimension, TagSource } from '../../../../generated/prisma';
import {
  EvidenceTagCandidate,
  computeProposalConfidence,
  proposeDeterministicTags,
} from '../evidence-tag-proposer';
import { ProjectTagDefinitionLike } from '../tag-rules';
import { SYSTEM_TAG_DEFINITIONS } from '../tag-defaults';

const PROJECT_A = '11111111-1111-4111-8111-111111111111';
const PROJECT_B = '22222222-2222-4222-8222-222222222222';

function definitions(projectId = PROJECT_A): ProjectTagDefinitionLike[] {
  return SYSTEM_TAG_DEFINITIONS.map((d, index) => ({
    id: `def-${index}`,
    projectId,
    dimension: d.dimension,
    value: d.value,
    normalizedValue: d.value.toLowerCase(),
    aliases: [],
    isActive: true,
  }));
}

function evidence(overrides: Partial<EvidenceTagCandidate> = {}): EvidenceTagCandidate {
  return {
    polarity: 'SUPPORT',
    reliability_grade: 'A',
    is_official: true,
    source_category: 'OFFICIEL',
    claim: 'Une nouvelle réglementation est publiée',
    quote: 'Citation exacte vérifiée dans le document',
    paragraph_index: 2,
    verified: true,
    ...overrides,
  };
}

describe('B1 — producteur déterministe de propositions P9', () => {
  it('ne invente aucune définition quand le projet n’en a pas', () => {
    expect(proposeDeterministicTags(PROJECT_A, evidence(), [])).toEqual([]);
  });

  it('produit uniquement des tags définis, RULE, non validés, sans cible', () => {
    const result = proposeDeterministicTags(PROJECT_A, evidence(), definitions());
    expect(result.map((p) => `${p.dimension}:${p.tagValue}`)).toEqual([
      'REVIEW_STATUS:A_EXAMINER',
      'NATURE:INFORMATION',
    ]);

    for (const proposal of result) {
      expect(proposal.source).toBe(TagSource.RULE);
      expect(proposal.validated).toBe(false);
      expect(proposal.targetType).toBeUndefined();
      expect(proposal.targetId).toBeUndefined();
      expect(proposal.confidence).toBeGreaterThanOrEqual(0);
      expect(proposal.confidence).toBeLessThanOrEqual(1);
      expect(proposal.justification).toContain('validation analyste requise');
    }
    expect(JSON.stringify(result)).not.toContain('VALIDE');
    expect(result.some((p) => p.dimension === TagDimension.ATTACHMENT)).toBe(false);
  });

  it('n’infère aucune orientation stratégique sauf polarité NEUTRALE', () => {
    const neutral = proposeDeterministicTags(
      PROJECT_A,
      evidence({ polarity: 'NEUTRAL' }),
      definitions(),
    );
    expect(neutral).toContainEqual(
      expect.objectContaining({
        dimension: TagDimension.ORIENTATION,
        tagValue: 'NEUTRE',
        source: TagSource.RULE,
        validated: false,
      }),
    );

    for (const polarity of ['SUPPORT', 'CONTRADICT']) {
      const result = proposeDeterministicTags(
        PROJECT_A,
        evidence({ polarity }),
        definitions(),
      );
      expect(result.some((p) => p.dimension === TagDimension.ORIENTATION)).toBe(false);
    }
  });

  it('résout les alias vers la valeur canonique et ignore les définitions inactives', () => {
    const defs = definitions().filter(
      (d) =>
        !(
          (d.dimension === TagDimension.REVIEW_STATUS && d.value === 'A_EXAMINER') ||
          (d.dimension === TagDimension.NATURE && d.value === 'INFORMATION')
        ),
    );
    defs.push({
      id: 'alias-1',
      projectId: PROJECT_A,
      dimension: TagDimension.REVIEW_STATUS,
      value: 'A_EXAMINER',
      normalizedValue: 'aexaminer',
      aliases: ['A VERIFIER'],
      isActive: false,
    });
    defs.push({
      id: 'alias-2',
      projectId: PROJECT_A,
      dimension: TagDimension.NATURE,
      value: 'INFO FACTUELLE',
      normalizedValue: 'infofactuelle',
      aliases: ['INFORMATION'],
      isActive: true,
    });
    const result = proposeDeterministicTags(PROJECT_A, evidence(), defs);
    expect(result.some((p) => p.dimension === TagDimension.REVIEW_STATUS)).toBe(false);
    expect(result.find((p) => p.dimension === TagDimension.NATURE)?.tagValue).toBe(
      'INFO FACTUELLE',
    );
  });

  it('isole les définitions par projet', () => {
    expect(proposeDeterministicTags(PROJECT_A, evidence(), definitions(PROJECT_B))).toEqual(
      [],
    );
  });

  it('borne la confiance de façon déterministe sans toucher aux scores Evidence', () => {
    const minimal: EvidenceTagCandidate = {
      polarity: 'NEUTRAL',
      reliability_grade: 'UNKNOWN',
      is_official: false,
      source_category: null,
      paragraph_index: null,
      verified: false,
    };
    const low = computeProposalConfidence(minimal);
    const high = computeProposalConfidence(evidence());
    expect(low).toBe(0.5);
    expect(high).toBe(0.95);
    expect(computeProposalConfidence(minimal)).toBe(low);
    expect(
      proposeDeterministicTags(PROJECT_A, minimal, definitions())[0].confidence,
    ).toBe(low);
  });
});
