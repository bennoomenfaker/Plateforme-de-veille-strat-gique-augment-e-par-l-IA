import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ProjectConfigurationService } from '../project-configuration.service';
import { DEFAULT_QCV_CONFIG } from '../../../common/qcv-config';

function effectiveConfig(overrides: Record<string, any> = {}) {
  return {
    schemaVersion: 2,
    configVersion: 1,
    engineVersion: 3,
    autoExclude: false,
    gateCollection: false,
    keepPolicy: 'REQUIRED_GATE',
    strongSignalCompetitor: false,
    allowIndirectGeoKeep: false,
    accentInsensitive: true,
    weights: { keyword: 0.5, geo: 0.2, competitor: 0.3 },
    thresholds: { diagnosticRelevance: 0.35 },
    geoReferenceTerms: ['france', 'tunisie'],
    keywords: [],
    perimeters: [],
    competitors: [],
    rawConfig: {},
    ...overrides,
  };
}

function build(overrides: { prisma?: any; bundles?: any[] } = {}) {
  const tx = {
    project: {
      update: jest.fn().mockResolvedValue({ qualification_config_version: 2 }),
    },
  };
  const prisma: any = {
    project: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(async (callback: any) => callback(tx)),
    ...overrides.prisma,
  };
  const bundles = overrides.bundles ?? [
    { config: effectiveConfig(), configHash: 'hash-1' },
    { config: effectiveConfig({ configVersion: 2 }), configHash: 'hash-2' },
  ];
  const qualification: any = {
    loadProjectConfig: jest.fn(),
  };
  for (const bundle of bundles) {
    qualification.loadProjectConfig.mockResolvedValueOnce(bundle);
  }
  qualification.loadProjectConfig.mockResolvedValue(bundles[bundles.length - 1]);
  const service = new ProjectConfigurationService(prisma, qualification);
  return { service, prisma, tx, qualification };
}

describe('ProjectConfigurationService — paramètres de qualification (4a-1)', () => {
  it('retourne la configuration complète', async () => {
    const { service } = build();
    const out = await service.qualificationSettings('p-1');
    expect(out).toEqual({
      project_id: 'p-1',
      config_version: 1,
      config_hash: 'hash-1',
      engine_version: 3,
      schema_version: 2,
      autoExclude: false,
      gateCollection: false,
      keepPolicy: 'REQUIRED_GATE',
      strongSignalCompetitor: false,
      allowIndirectGeoKeep: false,
      accentInsensitive: true,
      weights: { keyword: 0.5, geo: 0.2, competitor: 0.3 },
      thresholds: { diagnosticRelevance: 0.35 },
      geoReferenceTerms: ['france', 'tunisie'],
    });
  });

  it('met à jour les paramètres autorisés et incrémente la version', async () => {
    const { service, tx } = build();
    const out = await service.updateQualificationSettings('p-1', {
      autoExclude: true,
      accentInsensitive: false,
      weights: { keyword: 0.6 },
      thresholds: { diagnosticRelevance: 0.4 },
      geoReferenceTerms: [' tunisie ', 'france', 'Tunisie'],
      keepPolicy: 'REQUIRED_GATE',
    } as any);

    const call = tx.project.update.mock.calls[0][0];
    expect(call.where).toEqual({ id: 'p-1' });
    expect(call.data.qualification_config).toMatchObject({
      auto_exclude: true,
      accent_insensitive: false,
      keep_policy: 'REQUIRED_GATE',
      weights: { keyword: 0.6, geo: 0.2, competitor: 0.3 },
      thresholds: { diagnostic_relevance: 0.4 },
      geo_reference_terms: ['france', 'tunisie'],
    });
    expect(tx.project.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { qualification_config_version: { increment: 1 } },
      }),
    );
    expect(out.config_version).toBe(2);
  });

  it('préserve les clés inconnues du JSON de configuration', async () => {
    const { service, tx } = build({
      bundles: [
        {
          config: effectiveConfig({ rawConfig: { custom_key: 'keep-me', autoExclude: true } }),
          configHash: 'hash-1',
        },
        { config: effectiveConfig({ configVersion: 2 }), configHash: 'hash-2' },
      ],
    });
    await service.updateQualificationSettings('p-1', { autoExclude: true } as any);
    const raw = tx.project.update.mock.calls[0][0].data.qualification_config;
    expect(raw.custom_key).toBe('keep-me');
    expect(raw.autoExclude).toBeUndefined();
  });

  it('refuse keepPolicy différent de REQUIRED_GATE', async () => {
    const { service, tx } = build();
    await expect(
      service.updateQualificationSettings('p-1', { keepPolicy: 'FREE' } as any),
    ).rejects.toThrow(/REQUIRED_GATE/);
    expect(prismaTransactionNotCalled(tx)).toBe(true);
  });

  it('refuse les valeurs invalides avec un message explicite', async () => {
    const { service } = build();
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ autoExclude: 'yes' }, /autoExclude doit être un booléen/],
      [{ weights: { keyword: 2 } }, /weights\.keyword/],
      [{ weights: { keyword: 0, geo: 0, competitor: 0 } }, /strictement positive/],
      [{ thresholds: { diagnosticRelevance: -1 } }, /diagnosticRelevance/],
      [{ geoReferenceTerms: [] }, /tableau non vide/],
      [{ geoReferenceTerms: ['  '] }, /terme vide/],
      [{ unknown: true }, /inconnu/],
    ];
    for (const [body, pattern] of cases) {
      await expect(
        service.updateQualificationSettings('p-1', body as any),
      ).rejects.toThrow(pattern);
    }
  });

  it('refuse un patch vide', async () => {
    const { service } = build();
    await expect(
      service.updateQualificationSettings('p-1', {} as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

function prismaTransactionNotCalled(tx: any): boolean {
  return tx.project.update.mock.calls.length === 0;
}

describe('ProjectConfigurationService — configuration QCV (4a-1)', () => {
  it('retourne les défauts historiques si aucune config QCV', async () => {
    const { service } = build({
      prisma: {
        project: {
          findUnique: jest.fn().mockResolvedValue({ qcv_config: null }),
          update: jest.fn(),
        },
      },
    });
    const out = await service.qcvSettings('p-1');
    expect(out).toEqual({ project_id: 'p-1', ...DEFAULT_QCV_CONFIG });
  });

  it('retourne 404 si le projet est absent', async () => {
    const { service } = build({
      prisma: {
        project: { findUnique: jest.fn().mockResolvedValue(null), update: jest.fn() },
      },
    });
    await expect(service.qcvSettings('p-x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('persiste un patch QCV valide au format canonique snake_case', async () => {
    const update = jest.fn().mockResolvedValue({});
    const { service } = build({
      prisma: {
        project: {
          findUnique: jest.fn().mockResolvedValue({ qcv_config: null }),
          update,
        },
      },
    });
    const out = await service.updateQcvSettings('p-1', {
      minIndependent: 2,
      minExploitable: 2,
      thresholds: { supported: 0.5, partiallySupported: 0.2, contradicted: -0.5 },
    } as any);
    expect(out).toMatchObject({
      project_id: 'p-1',
      minIndependent: 2,
      minExploitable: 2,
      thresholds: { supported: 0.5, partiallySupported: 0.2, contradicted: -0.5 },
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'p-1' },
      data: {
        qcv_config: {
          min_independent: 2,
          allow_single_official: true,
          official_min_grade: 'A',
          min_relevance: 0.5,
          min_exploitable: 2,
          thresholds: {
            supported: 0.5,
            partially_supported: 0.2,
            contradicted: -0.5,
          },
        },
      },
    });
  });

  it('refuse un patch QCV invalide sans écrire en base', async () => {
    const update = jest.fn();
    const { service } = build({
      prisma: {
        project: {
          findUnique: jest.fn().mockResolvedValue({ qcv_config: null }),
          update,
        },
      },
    });
    await expect(
      service.updateQcvSettings('p-1', {
        thresholds: { supported: 0.3, partiallySupported: 0.4 },
      } as any),
    ).rejects.toThrow(/ordonnés/);
    expect(update).not.toHaveBeenCalled();
  });
});
