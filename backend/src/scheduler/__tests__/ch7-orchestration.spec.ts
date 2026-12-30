import { ConflictException } from '@nestjs/common';
import { PipelineOrchestrationService } from '../pipeline-orchestration.service';

function makeService(opts: { processingResult?: any; processingThrows?: boolean; enrichThrows?: any; reviewCount?: number } = {}) {
  const prisma: any = {
    collectionPlan: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'plan1',
        hypothesis: { axis: { objective: { project_id: 'p1' } } },
      }),
    },
    documentQualification: { count: jest.fn().mockResolvedValue(opts.reviewCount ?? 0) },
  };
  const processing: any = {
    processByPlan: opts.processingThrows
      ? jest.fn().mockRejectedValue(new Error('boom processing'))
      : jest.fn().mockResolvedValue(opts.processingResult ?? { processed: 3, skipped: 0, failed: 0, total: 3, outcome: 'DONE' }),
  };
  const ai: any = {
    enrichPlan: opts.enrichThrows
      ? jest.fn().mockRejectedValue(opts.enrichThrows)
      : jest.fn().mockResolvedValue({ status: 'DONE' }),
  };
  return { service: new PipelineOrchestrationService(prisma, processing, ai, {} as any, {} as any), processing, ai };
}

describe('CH-7 — orchestration maîtrisée', () => {
  it('processing seul par défaut : l’IA n’est jamais lancée sans activation explicite', async () => {
    const { service, ai } = makeService();
    const out: any = await service.orchestratePlan('plan1');
    expect(out.outcome).toBe('DONE');
    expect(ai.enrichPlan).not.toHaveBeenCalled();
    expect(out.steps.find((s: any) => s.step === 'AI_ENRICHMENT')?.status).toBe('SKIPPED');
    expect(out.human_review_required).toBe(false);
  });

  it('avec runAiEnrichment, enchaîne processing → enrichissement', async () => {
    const { service, ai } = makeService();
    const out: any = await service.orchestratePlan('plan1', { runAiEnrichment: true });
    expect(ai.enrichPlan).toHaveBeenCalledWith('plan1');
    expect(out.steps.map((s: any) => s.status)).toEqual(['DONE', 'DONE']);
  });

  it('fallback gracieux : indisponibilité LLM ⇒ FAILED_RETRYABLE sans perdre le processing', async () => {
    const { service } = makeService({ enrichThrows: new Error('LLM down') });
    const out: any = await service.orchestratePlan('plan1', { runAiEnrichment: true });
    expect(out.outcome).toBe('PARTIAL');
    expect(out.steps[0].status).toBe('DONE');
    expect(out.steps[1].status).toBe('FAILED_RETRYABLE');
    expect(out.notes.join(' ')).toMatch(/fallback gracieux/i);
  });

  it('idempotence : enrichissement déjà en cours ⇒ étape SKIPPED, aucun doublon', async () => {
    const { service } = makeService({ enrichThrows: new ConflictException('Un enrichissement est déjà en cours pour ce projet.') });
    const out: any = await service.orchestratePlan('plan1', { runAiEnrichment: true });
    expect(out.steps[1].status).toBe('SKIPPED');
    expect(out.notes.join(' ')).toMatch(/idempotence/i);
  });

  it('signale la validation humaine requise quand des REVIEW restent en attente', async () => {
    const { service } = makeService({ reviewCount: 2 });
    const out: any = await service.orchestratePlan('plan1');
    expect(out.human_review_required).toBe(true);
  });

  it('anti-concurrence mémoire : second appel simultané refusé', async () => {
    const { service, processing } = makeService();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    processing.processByPlan.mockImplementation(() => gate.then(() => ({ processed: 1, skipped: 0, failed: 0, total: 1, outcome: 'DONE' })));
    const first = service.orchestratePlan('plan1');
    await expect(service.orchestratePlan('plan1')).rejects.toBeInstanceOf(ConflictException);
    release();
    await first;
  });
});
