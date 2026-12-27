import { TagDimension, TagSource } from '../../../../generated/prisma';
import { EvidenceTaggingBridgeService } from '../evidence-tagging-bridge.service';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';

function makeDefs() {
  return [
    {
      id: 'def-review',
      project_id: PROJECT_ID,
      dimension: TagDimension.REVIEW_STATUS,
      value: 'A_EXAMINER',
      normalized_value: 'a examiner',
      aliases: [],
      is_active: true,
    },
    {
      id: 'def-nature',
      project_id: PROJECT_ID,
      dimension: TagDimension.NATURE,
      value: 'INFORMATION',
      normalized_value: 'information',
      aliases: [],
      is_active: true,
    },
    {
      id: 'def-orientation',
      project_id: PROJECT_ID,
      dimension: TagDimension.ORIENTATION,
      value: 'NEUTRE',
      normalized_value: 'neutre',
      aliases: [],
      is_active: true,
    },
  ];
}

function makeEvidence(overrides: Record<string, any> = {}) {
  return {
    id: 'ev-1',
    polarity: 'NEUTRAL',
    reliability_grade: 'A',
    is_official: true,
    source_category: 'OFFICIEL',
    claim: 'Fait vérifié',
    quote: 'Citation exacte',
    paragraph_index: 0,
    verified: true,
    ...overrides,
  };
}

function buildService(options: {
  evidence?: any[];
  definitions?: any[];
  existing?: any[];
  proposeTags?: jest.Mock;
  seedError?: Error;
} = {}) {
  const prisma = {
    evidence: {
      findMany: jest.fn().mockResolvedValue(options.evidence ?? [makeEvidence()]),
    },
    projectTagDefinition: {
      findMany: jest.fn().mockResolvedValue(options.definitions ?? makeDefs()),
    },
    informationTag: {
      findMany: jest.fn().mockResolvedValue(options.existing ?? []),
    },
  };
  const tagging = {
    seedSystemDefinitions: jest
      .fn()
      .mockImplementation(async () => {
        if (options.seedError) throw options.seedError;
      }),
    proposeTags:
      options.proposeTags ??
      jest.fn().mockImplementation(async (_projectId, _evidenceId, proposals) => ({
        applied: proposals.map((p: any) => ({
          evidence_id: 'ev-1',
          dimension: p.dimension,
          tag_value: p.tagValue,
          target_id: '',
        })),
        rejected: [],
        skipped: [],
      })),
  };
  const bridge = new EvidenceTaggingBridgeService(prisma as any, tagging as any);
  return { bridge, prisma, tagging };
}

describe('B2 — EvidenceTaggingBridgeService', () => {
  it('filtre strictement par project_id et propose des tags RULE non validés', async () => {
    const { bridge, prisma, tagging } = buildService();
    const result = await bridge.tagPersistedEvidence(PROJECT_ID, ['ev-1', 'ev-1']);

    expect(result).toEqual({
      evidences: 1,
      proposed: 3,
      applied: 3,
      skipped: 0,
      rejected: 0,
      failed: 0,
    });
    expect(prisma.evidence.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { project_id: PROJECT_ID, id: { in: ['ev-1'] } },
      }),
    );
    expect(prisma.projectTagDefinition.findMany).toHaveBeenCalledWith({
      where: { project_id: PROJECT_ID },
    });
    expect(prisma.informationTag.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ project_id: PROJECT_ID }) }),
    );
    expect(tagging.seedSystemDefinitions).toHaveBeenCalledWith(PROJECT_ID);
    const [projectId, evidenceId, proposals, options] = tagging.proposeTags.mock.calls[0];
    expect(projectId).toBe(PROJECT_ID);
    expect(evidenceId).toBe('ev-1');
    expect(options).toEqual({ strict: false, requireDefinition: true });
    expect(proposals.every((p: any) => p.source === TagSource.RULE && !p.validated)).toBe(true);
  });

  it('ne réécrit jamais un tag existant (ANALYST / RULE / validated)', async () => {
    const existing = [
      { evidence_id: 'ev-1', dimension: TagDimension.REVIEW_STATUS, tag_value: 'A_EXAMINER', target_id: '' },
      { evidence_id: 'ev-1', dimension: TagDimension.NATURE, tag_value: 'INFORMATION', target_id: '' },
    ];
    const { bridge, tagging } = buildService({ existing });
    const result = await bridge.tagPersistedEvidence(PROJECT_ID, ['ev-1']);

    expect(result.proposed).toBe(1);
    expect(result.skipped).toBe(2);
    expect(tagging.proposeTags).toHaveBeenCalledTimes(1);
    expect(tagging.proposeTags.mock.calls[0][2]).toHaveLength(1);
  });

  it('renvoie un résultat vide sans erreur si aucune evidence n’est fournie', async () => {
    const { bridge, prisma } = buildService();
    const result = await bridge.tagPersistedEvidence(PROJECT_ID, []);
    expect(result.evidences).toBe(0);
    expect(prisma.evidence.findMany).not.toHaveBeenCalled();
  });

  it('isole une erreur par preuve et ne remonte pas l’échec', async () => {
    const tagging = {
      seedSystemDefinitions: jest.fn().mockResolvedValue(undefined),
      proposeTags: jest.fn().mockRejectedValue(new Error('contrainte base')),
    };
    const { bridge } = buildService({ proposeTags: tagging.proposeTags });
    // Remplacer le service simulé pour forcer l'échec contrôlé
    const service = new EvidenceTaggingBridgeService(
      {
        evidence: { findMany: jest.fn().mockResolvedValue([makeEvidence()]) },
        projectTagDefinition: { findMany: jest.fn().mockResolvedValue(makeDefs()) },
        informationTag: { findMany: jest.fn().mockResolvedValue([]) },
      } as any,
      tagging as any,
    );
    const result = await service.tagPersistedEvidence(PROJECT_ID, ['ev-1']);
    expect(result.failed).toBe(1);
    expect(result.evidences).toBe(1);
    expect(bridge).toBeDefined();
  });

  it('ne propose rien si l’amorçage des définitions échoue (aucune valeur inventée)', async () => {
    const { bridge, tagging } = buildService({ seedError: new Error('RBAC') });
    const result = await bridge.tagPersistedEvidence(PROJECT_ID, ['ev-1']);
    expect(result.evidences).toBe(0);
    expect(tagging.proposeTags).not.toHaveBeenCalled();
  });
});
