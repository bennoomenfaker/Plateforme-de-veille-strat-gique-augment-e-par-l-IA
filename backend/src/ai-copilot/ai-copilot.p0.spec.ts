import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { AiCopilotController } from './ai-copilot.controller';

function buildHarness(options: {
  raw?: string;
  parsed?: any;
  accessError?: Error;
}) {
  const service: any = {
    generate: jest.fn().mockResolvedValue(options.raw ?? '{}'),
  };
  const llm: any = {
    parseJsonResponse: jest.fn().mockReturnValue(
      options.parsed !== undefined ? options.parsed : {},
    ),
  };
  const orgAccess: any = {
    assertProjectWrite: jest.fn().mockImplementation(() => {
      if (options.accessError) return Promise.reject(options.accessError);
      return Promise.resolve({});
    }),
  };
  const controller = new AiCopilotController(service, llm, orgAccess);
  return { controller, service, llm, orgAccess };
}

const req = { user: { userId: 'user-1' } };

describe('AiCopilotController — P0.4 accès et validation des sorties', () => {
  it('refuse l’accès à un projet d’une autre organisation', async () => {
    const { controller, service } = buildHarness({
      accessError: new ForbiddenException('Accès refusé à ce projet'),
    });

    await expect(
      controller.suggest({ prompt: 'Explique ce signal', projectId: 'p-autre' }, req),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.generate).not.toHaveBeenCalled();
  });

  it('refuse un projet d’une autre organisation sur le copilote projet', async () => {
    const { controller, service } = buildHarness({
      accessError: new ForbiddenException('Accès refusé à ce projet'),
    });

    await expect(
      controller.project(
        {
          mode: 'chat',
          project: { id: 'p-autre' },
          instruction: 'Modifie',
        },
        req,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.generate).not.toHaveBeenCalled();
  });

  it('vérifie l’accès quand un projectId est fourni', async () => {
    const { controller, orgAccess, llm } = buildHarness({
      raw: '{"options":["ok"]}',
      parsed: { options: ['ok'] },
    });

    const res = await controller.suggest(
      { prompt: 'Suggestion', projectId: 'p-1' },
      req,
    );

    expect(orgAccess.assertProjectWrite).toHaveBeenCalledWith('p-1', 'user-1');
    expect(res).toEqual({ suggestions: { options: ['ok'] } });
    expect(llm.parseJsonResponse).toHaveBeenCalled();
  });

  it('réponse LLM invalide (non JSON) : erreur contrôlée', async () => {
    const { controller } = buildHarness({
      raw: 'pas du JSON',
      parsed: null,
    });

    await expect(
      controller.suggest({ prompt: 'Suggestion' }, req),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('réponse LLM mal formée (options non tableau) : erreur contrôlée', async () => {
    const { controller } = buildHarness({
      raw: '{"options":"pas-un-tableau"}',
      parsed: { options: 'pas-un-tableau' },
    });

    await expect(
      controller.suggest({ prompt: 'Suggestion' }, req),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('réponse LLM incomplète sur refine : erreur contrôlée', async () => {
    const { controller } = buildHarness({
      raw: '{"hypotheses_corrigees":"texte"}',
      parsed: { hypotheses_corrigees: 'texte' },
    });

    await expect(
      controller.refine({ hypotheses: ['H1'], questions: [] }, req),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('réponse LLM incomplète sur generate : erreur contrôlée', async () => {
    const { controller } = buildHarness({
      raw: '{"description":"projet"}',
      parsed: { description: 'projet' },
    });

    await expect(
      controller.project({ mode: 'generate', description: 'Solaire' }, req),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('refuse un mode de copilote inconnu', async () => {
    const { controller, service } = buildHarness({});
    await expect(
      controller.project({ mode: 'inconnu' }, req),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(service.generate).not.toHaveBeenCalled();
  });
});
