import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ProjectConfigurationService } from '../project-configuration.service';
import { parseKeywordListQuery } from '../dto/keyword.dto';

/**
 * Tests unitaires de la configuration éditable (T-5.13), sans base ni réseau.
 *
 * Ils verrouillent les règles qui comptent pour le moteur : normalisation
 * serveur, unicité par (phrase normalisée, groupe, langue), incrément de
 * version dans la transaction et refus des écritures vides.
 */
describe('T-5.13 — ProjectConfigurationService (unitaire)', () => {
  const projectId = 'projet-config';
  let prisma: any;
  let tx: any;
  let qualification: any;
  let service: ProjectConfigurationService;

  beforeEach(() => {
    tx = {
      projectKeyword: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      competitor: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      project: {
        update: jest.fn().mockResolvedValue({ qualification_config_version: 2 }),
      },
    };

    prisma = {
      projectKeyword: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
      },
      competitor: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
      projectPerimeter: { findMany: jest.fn() },
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    };

    qualification = {
      loadProjectConfig: jest.fn().mockResolvedValue({
        config: {
          configVersion: 3,
          engineVersion: 3,
          schemaVersion: 2,
          autoExclude: false,
          gateCollection: false,
        },
        configHash: 'hash-moteur',
      }),
    };

    service = new ProjectConfigurationService(prisma, qualification);
  });

  it('normalise la phrase, les alias et la langue à la création', async () => {
    prisma.projectKeyword.findFirst.mockResolvedValue(null);
    tx.projectKeyword.create.mockImplementation(({ data }: any) =>
      Promise.resolve({ id: 'kw-1', ...data }),
    );

    const result = await service.createKeyword(projectId, {
      phrase: '  Évaluation   Qualitative ',
      group: 'REQUIRED',
      language: 'FR',
      aliases: ['Évaluation  rapide', 'evaluation rapide', '   '],
    } as any);

    expect(tx.projectKeyword.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        project_id: projectId,
        phrase: 'Évaluation   Qualitative',
        normalized_phrase: 'évaluation qualitative',
        group: 'REQUIRED',
        language: 'fr',
        aliases: ['Évaluation  rapide', 'evaluation rapide'],
        match_mode: 'WORD',
        is_active: true,
      }),
    });
    expect(tx.project.update).toHaveBeenCalledWith({
      where: { id: projectId },
      data: { qualification_config_version: { increment: 1 } },
      select: { qualification_config_version: true },
    });
    expect(result.config_version).toBe(2);
    expect(result.item.id).toBe('kw-1');
  });

  it('refuse une phrase vide après normalisation', async () => {
    await expect(
      service.createKeyword(projectId, { phrase: '   ', group: 'CONTEXT' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.projectKeyword.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuse un doublon sur (phrase normalisée, groupe, langue)', async () => {
    prisma.projectKeyword.findFirst.mockResolvedValue({
      id: 'kw-existant',
      phrase: 'acquisition',
    });

    await expect(
      service.createKeyword(projectId, {
        phrase: 'Acquisition',
        group: 'REQUIRED',
      } as any),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(tx.projectKeyword.create).not.toHaveBeenCalled();
  });

  it('convertit une violation P2002 en conflit lisible', async () => {
    prisma.projectKeyword.findFirst.mockResolvedValue(null);
    tx.projectKeyword.create.mockRejectedValue(
      Object.assign(new Error('unique'), { code: 'P2002' }),
    );

    await expect(
      service.createKeyword(projectId, { phrase: 'x', group: 'CONTEXT' } as any),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('retourne 404 pour un mot-clé absent du projet', async () => {
    prisma.projectKeyword.findFirst.mockResolvedValue(null);

    await expect(
      service.updateKeyword(projectId, 'kw-inconnu', { weight: 2 } as any),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuse une mise à jour sans aucun champ', async () => {
    prisma.projectKeyword.findFirst.mockResolvedValue({
      id: 'kw-1',
      project_id: projectId,
      phrase: 'a',
      normalized_phrase: 'a',
      group: 'CONTEXT',
      language: 'und',
    });

    await expect(
      service.updateKeyword(projectId, 'kw-1', {} as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('vérifie l’unicité seulement quand la clé change, en excluant la ligne courante', async () => {
    prisma.projectKeyword.findFirst
      .mockResolvedValueOnce({
        id: 'kw-1',
        project_id: projectId,
        phrase: 'a',
        normalized_phrase: 'a',
        group: 'CONTEXT',
        language: 'und',
      })
      .mockResolvedValueOnce(null);
    tx.projectKeyword.update.mockResolvedValue({
      id: 'kw-1',
      phrase: 'b',
      normalized_phrase: 'b',
      group: 'CONTEXT',
      language: 'und',
    });

    await service.updateKeyword(projectId, 'kw-1', {
      phrase: 'B',
      weight: 3,
    } as any);

    expect(prisma.projectKeyword.findFirst).toHaveBeenNthCalledWith(2, {
      where: {
        project_id: projectId,
        normalized_phrase: 'b',
        group: 'CONTEXT',
        language: 'und',
        NOT: { id: 'kw-1' },
      },
      select: { id: true, phrase: true },
    });
    expect(tx.projectKeyword.update).toHaveBeenCalledWith({
      where: { id: 'kw-1' },
      data: {
        phrase: 'B',
        normalized_phrase: 'b',
        weight: 3,
      },
    });
  });

  it('supprime un mot-clé et incrémente la version', async () => {
    tx.projectKeyword.findFirst.mockResolvedValue({
      id: 'kw-1',
      project_id: projectId,
      phrase: 'a',
    });
    tx.projectKeyword.delete.mockResolvedValue({ id: 'kw-1' });
    tx.project.update.mockResolvedValue({ qualification_config_version: 4 });

    const result = await service.removeKeyword(projectId, 'kw-1');

    expect(result).toMatchObject({ config_version: 4, deleted: true });
    expect(tx.projectKeyword.delete).toHaveBeenCalledWith({
      where: { id: 'kw-1' },
    });
  });

  it('filtre la liste par groupe et état actif', async () => {
    prisma.projectKeyword.findMany.mockResolvedValue([]);

    await service.listKeywords(projectId, { group: 'EXCLUDED', isActive: false });

    expect(prisma.projectKeyword.findMany).toHaveBeenCalledWith({
      where: {
        project_id: projectId,
        group: 'EXCLUDED',
        is_active: false,
      },
      orderBy: [{ group: 'asc' }, { phrase: 'asc' }],
    });
  });

  it('normalise le concurrent et convertit un site vide en null', async () => {
    prisma.competitor.findFirst.mockResolvedValue(null);
    tx.competitor.create.mockImplementation(({ data }: any) =>
      Promise.resolve({ id: 'cmp-1', ...data }),
    );

    const result = await service.createCompetitor(projectId, {
      name: '  Grand  Hôtel ',
      aliases: ['GH'],
      website: '   ',
    } as any);

    expect(tx.competitor.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        project_id: projectId,
        name: 'Grand  Hôtel',
        normalized_name: 'grand hôtel',
        aliases: ['GH'],
        type: 'DIRECT',
        website: null,
        is_active: true,
      }),
    });
    expect(result.item.id).toBe('cmp-1');
  });

  it('refuse un concurrent déjà présent dans le projet', async () => {
    prisma.competitor.findFirst.mockResolvedValue({
      id: 'cmp-1',
      name: 'Rival',
    });

    await expect(
      service.createCompetitor(projectId, { name: 'RIVAL' } as any),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('efface explicitement le site d’un concurrent', async () => {
    prisma.competitor.findFirst.mockResolvedValue({
      id: 'cmp-1',
      project_id: projectId,
      name: 'Rival',
      normalized_name: 'rival',
      website: 'https://rival.test',
    });
    tx.competitor.update.mockResolvedValue({ id: 'cmp-1', website: null });

    await service.updateCompetitor(projectId, 'cmp-1', { website: null } as any);

    expect(tx.competitor.update).toHaveBeenCalledWith({
      where: { id: 'cmp-1' },
      data: { website: null },
    });
  });

  it('agrège le résumé avec le hash réel du moteur', async () => {
    prisma.projectKeyword.findMany.mockResolvedValue([
      { group: 'REQUIRED', is_active: true },
      { group: 'REQUIRED', is_active: false },
      { group: 'EXCLUDED', is_active: true },
    ]);
    prisma.competitor.findMany.mockResolvedValue([
      { is_active: true },
      { is_active: false },
    ]);
    prisma.projectPerimeter.findMany.mockResolvedValue([{ is_active: true }]);

    const summary = await service.summary(projectId);

    expect(summary).toMatchObject({
      config_version: 3,
      config_hash: 'hash-moteur',
      engine_version: 3,
      keywords: {
        total: 3,
        active: 2,
        inactive: 1,
        by_group: { REQUIRED: 2, CONTEXT: 0, EXCLUDED: 1 },
        active_by_group: { REQUIRED: 1, CONTEXT: 0, EXCLUDED: 1 },
      },
      competitors: { total: 2, active: 1, inactive: 1 },
      perimeters: { total: 1, active: 1, inactive: 0 },
    });
  });
});

describe('T-5.13 — validation des filtres de liste', () => {
  it('accepte un groupe en minuscules et un booléen explicite', () => {
    expect(parseKeywordListQuery({ group: 'excluded', active: 'false' })).toEqual({
      group: 'EXCLUDED',
      isActive: false,
    });
  });

  it('ignore les filtres vides', () => {
    expect(parseKeywordListQuery({ group: '', active: '' })).toEqual({});
    expect(parseKeywordListQuery(undefined)).toEqual({});
  });

  it('refuse un groupe inconnu et un booléen illisible', () => {
    expect(() => parseKeywordListQuery({ group: 'MAYBE' })).toThrow(
      /Groupe de mots-clés invalide/,
    );
    expect(() => parseKeywordListQuery({ active: 'oui' })).toThrow(
      /Filtre « active » invalide/,
    );
  });
});
