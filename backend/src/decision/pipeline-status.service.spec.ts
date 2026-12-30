import { PipelineStatusService } from './pipeline-status.service';

function build(counts: Record<string, number[]>) {
  const prisma: any = {};
  for (const model of ['rawItem', 'processedItem', 'documentQualification', 'enrichedItem', 'weakSignal', 'risk', 'recommendation', 'actionItem']) {
    const values = [...(counts[model] ?? [])];
    prisma[model] = { count: jest.fn().mockImplementation(async () => values.shift() ?? 0) };
  }
  return { prisma, service: new PipelineStatusService(prisma) };
}

describe('PipelineStatusService', () => {
  it('projet vide : la première étape est la collecte', async () => {
    const result = await build({}).service.getStatus('p');
    expect(result.next_steps).toEqual([{ stage: 'collecte', message: 'Lancer une collecte.' }]);
  });

  it('signale les ruptures de la chaîne, de l’amont vers l’aval, sur le seul projet', async () => {
    const { service, prisma } = build({
      rawItem: [10], processedItem: [10], enrichedItem: [8], weakSignal: [3, 0, 1],
      risk: [1, 0, 1], recommendation: [1, 0, 1], actionItem: [0, 0, 0],
    });
    const result = await service.getStatus('p');
    expect(result.next_steps.map((s) => s.stage)).toEqual(['risques', 'recommandations', 'actions']);
    for (const model of Object.values(prisma) as any[]) {
      for (const [args] of model.count.mock.calls) expect(args.where.project_id).toBe('p');
    }
  });
});
