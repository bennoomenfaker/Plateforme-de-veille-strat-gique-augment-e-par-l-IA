import { BadRequestException } from '@nestjs/common';
import { SourceRegistryService } from './source-registry.service';

function buildPrisma(overrides: any = {}) {
  return {
    sourceRegistry: {
      findUnique: jest.fn(),
      ...overrides.sourceRegistry,
    },
    projectSourceOverride: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
      ...overrides.projectSourceOverride,
    },
    project: {
      findUnique: jest.fn(),
      ...overrides.project,
    },
  } as any;
}

describe('SourceRegistryService', () => {
  it('normalise un domaine (protocole, www, casse, chemin)', () => {
    const service = new SourceRegistryService(buildPrisma());
    expect(service.normalizeDomain('https://www.Leaders.com.tn/article/1')).toBe(
      'leaders.com.tn',
    );
    expect(service.normalizeDomain('LEGACY.TN')).toBe('legacy.tn');
    expect(service.normalizeDomain(null)).toBeNull();
    expect(service.normalizeDomain('   ')).toBeNull();
  });

  it('lit la note globale du registre', async () => {
    const prisma = buildPrisma({
      sourceRegistry: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'src-1',
          domain: 'legislation.tn',
          category: 'OFFICIAL',
          reliability_grade: 'A',
          reliability_score: 0.9,
          version: 3,
          is_official: true,
          justification: 'Portail officiel des textes juridiques.',
          last_evaluated_at: new Date('2026-12-01'),
        }),
      },
      projectSourceOverride: { findUnique: jest.fn().mockResolvedValue(null) },
    });
    const service = new SourceRegistryService(prisma);
    const res = await service.resolveForUrl('https://legislation.tn/fr', 'p1');
    expect(res.grade).toBe('A');
    expect(res.score).toBe(0.9);
    expect(res.category).toBe('OFFICIAL');
    expect(res.is_official).toBe(true);
    expect(res.version).toBe(3);
  });

  it('applique la surcharge du projet avant la note globale', async () => {
    const prisma = buildPrisma({
      sourceRegistry: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'src-2',
          domain: 'leaders.com.tn',
          category: 'MEDIA',
          reliability_grade: 'C',
          reliability_score: 0.6,
          version: 1,
          is_official: false,
          justification: 'Média économique tunisien.',
          last_evaluated_at: new Date(),
        }),
      },
      projectSourceOverride: {
        findUnique: jest.fn().mockResolvedValue({
          reliability_grade: 'B',
          reliability_score: null,
          justification: 'Vérifications internes régulières sur ce projet.',
        }),
      },
    });
    const service = new SourceRegistryService(prisma);
    const res = await service.resolveForUrl('leaders.com.tn', 'p1');
    expect(res.grade).toBe('B');
    expect(res.score).toBe(0.75);
    // Le registre global n'est pas modifié par la surcharge.
    expect(res.registry_id).toBe('src-2');
  });

  it('retombe sur UNKNOWN explicite pour une source inconnue', async () => {
    const prisma = buildPrisma({
      sourceRegistry: { findUnique: jest.fn().mockResolvedValue(null) },
    });
    const service = new SourceRegistryService(prisma);
    const res = await service.resolveForUrl('inconnu.example', 'p1');
    expect(res.grade).toBe('UNKNOWN');
    expect(res.score).toBe(0.5);
    expect(res.registry_id).toBeNull();
    expect(res.is_official).toBe(false);
  });

  it('lit les seuils QCV du projet et applique des valeurs par défaut', async () => {
    const prisma = buildPrisma({
      project: {
        findUnique: jest.fn().mockResolvedValue({
          qcv_config: {
            min_independent: 2,
            allow_single_official: false,
            official_min_grade: 'B',
            min_relevance: 0.7,
          },
        }),
      },
    });
    const service = new SourceRegistryService(prisma);
    const cfg = await service.getQcvConfig('p1');
    expect(cfg).toEqual({
      minIndependent: 2,
      allowSingleOfficial: false,
      officialMinGrade: 'B',
      minRelevance: 0.7,
      minExploitable: 1,
      thresholds: {
        supported: 0.4,
        partiallySupported: 0.1,
        contradicted: -0.4,
      },
    });
  });

  it('lit les seuils QCV complets et retombe sur les défauts historiques', async () => {
    const prisma = buildPrisma({
      project: {
        findUnique: jest.fn().mockResolvedValue({
          qcv_config: {
            min_independent: 4,
            allow_single_official: true,
            official_min_grade: 'A',
            min_relevance: 0.6,
            min_exploitable: 2,
            thresholds: {
              supported: 0.5,
              partially_supported: 0.2,
              contradicted: -0.5,
            },
          },
        }),
      },
    });
    const cfg = await new SourceRegistryService(prisma).getQcvConfig('p1');
    expect(cfg).toMatchObject({
      minIndependent: 4,
      minExploitable: 2,
      minRelevance: 0.6,
      thresholds: { supported: 0.5, partiallySupported: 0.2, contradicted: -0.5 },
    });

    const empty = buildPrisma({
      project: { findUnique: jest.fn().mockResolvedValue({ qcv_config: null }) },
    });
    const defaults = await new SourceRegistryService(empty).getQcvConfig('p1');
    expect(defaults).toEqual({
      minIndependent: 3,
      allowSingleOfficial: true,
      officialMinGrade: 'A',
      minRelevance: 0.5,
      minExploitable: 1,
      thresholds: {
        supported: 0.4,
        partiallySupported: 0.1,
        contradicted: -0.4,
      },
    });
  });

  it('refuse une note non justifiée ou invalide', async () => {
    const service = new SourceRegistryService(buildPrisma());
    await expect(
      service.upsert({
        domain: 'exemple.tn',
        name: 'Exemple',
        reliability_grade: 'A',
        justification: 'trop court',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.upsert({
        domain: 'exemple.tn',
        name: 'Exemple',
        reliability_grade: 'Z',
        justification: 'Une justification suffisamment longue pour être traçable.',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
