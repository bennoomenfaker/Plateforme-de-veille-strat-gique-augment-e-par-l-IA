import { QualificationExplainabilityService } from '../qualification-explainability.service';

function makeService(qualification: any, reviews: any[] = [], current: any = null) {
  const prisma: any = {
    documentQualification: {
      findFirst: jest.fn()
        .mockResolvedValueOnce(qualification)
        .mockResolvedValueOnce(current ?? (qualification ? { id: qualification.id, decision: qualification.decision } : null)),
    },
    documentQualificationReview: { findMany: jest.fn().mockResolvedValue(reviews) },
  };
  return new QualificationExplainabilityService(prisma);
}

const baseQualification = {
  id: 'q1', project_id: 'p1', processed_item_id: 'doc1',
  decision: 'REVIEW', geo_decision: 'UNKNOWN', trigger: 'COLLECTION',
  evaluated_at: new Date(), config_version: 3, config_hash: 'abc',
  supersedes_id: null, relevance_score: 0.42, keyword_score: 0.5,
  geo_score: 0, competitor_score: 0.3,
  found_required: ['ia'], found_context: [], found_excluded: ['crypto'],
  found_perimeters: [], found_competitors: ['Acme'],
  reasons: [
    { code: 'REQUIRED_SATISFIED' },
    { code: 'EXCLUDED_PRESENT' },
    { code: 'CONFLICT_REQUIRED_EXCLUDED' },
  ],
  processed_item: { id: 'doc1', title: 'Doc', source_name: 'Src' },
};

describe('CH-5 — explicabilité qualification', () => {
  it('expose scores, preuves et ambiguïté sans recalculer la décision', async () => {
    const service = makeService(baseQualification);
    const out: any = await service.explainQualification('p1', 'q1');
    expect(out.automatic.decision).toBe('REVIEW');
    expect(out.automatic.scores).toMatchObject({ relevance: 0.42, keyword: 0.5 });
    expect(out.automatic.evidence.found_required).toEqual(['ia']);
    expect(out.ambiguity.is_ambiguous).toBe(true);
    expect(out.ambiguity.flags.map((f: any) => f.code)).toContain('CONFLICT_REQUIRED_EXCLUDED');
    expect(out.ambiguity.requires_human_review).toBe(true);
    expect(out.enrichment_eligible_now).toBe(false);
    expect(out.is_current).toBe(true);
  });

  it('trace la décision humaine et autorise l’enrichissement après approbation sur la qualification courante', async () => {
    const reviews = [{ id: 'r1', decision: 'APPROVED', qualification_id: 'q1', comment: 'ok', created_at: new Date(), reviewer: { id: 'u1', nom: 'A' } }];
    const service = makeService(baseQualification, reviews);
    const out: any = await service.explainQualification('p1', 'q1');
    expect(out.human_traceability.latest_decision).toMatchObject({ decision: 'APPROVED', qualification_id: 'q1' });
    expect(out.human_traceability.reviews).toHaveLength(1);
    // REVIEW + approbation valide sur la qualification courante ⇒ éligible.
    expect(out.enrichment_eligible_now).toBe(true);
  });

  it('lève NotFound hors projet (isolation multi-tenant)', async () => {
    const service = makeService(null);
    await expect(service.explainQualification('autre-projet', 'q1')).rejects.toThrow(/introuvable/);
  });
});
