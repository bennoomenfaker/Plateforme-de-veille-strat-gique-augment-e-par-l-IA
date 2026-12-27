import { ProjectContextService } from '../project-context.service';
import { ProjectContext } from '../project-context.types';

/**
 * A2 — contexte CRAAP facultatif et non normatif dans la sérialisation.
 * Aucun score CRAAP n'est injecté dans le prompt, aucun gate n'est appliqué.
 */
function emptyContext(): ProjectContext {
  return {
    projectId: 'proj-1',
    identity: {
      projectId: 'proj-1',
      name: 'Projet test',
      description: null,
      problematique: null,
      monitoringType: 'COMPETITIVE',
      perimeters: [],
      competitors: [],
    },
    objectives: [],
    axes: [],
    hypotheses: [],
    questions: [],
    keywords: [],
    availability: {
      objectives: false,
      axes: false,
      hypotheses: false,
      questions: false,
      keywords: false,
      perimeters: false,
      competitors: false,
    },
    absent: ['description du projet'],
  };
}

describe('A2 — ProjectContextService.serialize (contexte CRAAP)', () => {
  const service = new ProjectContextService({} as any);

  it('n’ajoute aucune section CRAAP sans indice (compatibilité des prompts existants)', () => {
    const text = service.serialize(emptyContext());
    expect(text).not.toContain('ÉVALUATION CRAAP');
  });

  it('expose l’incertitude NO_REVIEWS sans score ni consigne normative', () => {
    const text = service.serialize(emptyContext(), {
      craapHint: {
        processedItemId: 'item-1',
        state: 'NO_REVIEWS',
        unknownDimensions: ['authority', 'accuracy'],
        limitations: ['Fraîcheur non établie'],
        uncertainty: true,
      },
    });

    expect(text).toContain('ÉVALUATION CRAAP (CONTEXTE INFORMATIF — NON NORMATIF)');
    expect(text).toContain('État effectif: NO_REVIEWS');
    expect(text).toContain('Incertitude explicite');
    expect(text).toContain('Dimensions non établies (UNKNOWN): authority, accuracy');
    expect(text).toContain('Limite signalée: Fraîcheur non établie');
    expect(text).toContain('ne modifie ni la pertinence, ni les poids de preuve, ni la qualification QCV');
    expect(text).not.toMatch(/CRAAP.*score|score.*CRAAP/i);
  });

  it('signale explicitement une résolution incomplète sans condamner le document', () => {
    const text = service.serialize(emptyContext(), {
      craapHint: {
        processedItemId: 'item-1',
        state: 'REJECTED',
        unknownDimensions: [],
        limitations: [],
        uncertainty: true,
        resolutionIssue: 'INVALID_REFERENCE',
      },
    });

    expect(text).toContain('État effectif: REJECTED');
    expect(text).toContain('Résolution incomplète: INVALID_REFERENCE');
    expect(text).toContain('ne pas en déduire que le document est mauvais');
  });

  it('n’affiche pas d’incertitude après validation humaine', () => {
    const text = service.serialize(emptyContext(), {
      craapHint: {
        processedItemId: 'item-1',
        state: 'VALIDATED',
        unknownDimensions: ['purpose'],
        limitations: [],
        uncertainty: false,
      },
    });

    expect(text).toContain('État effectif: VALIDATED');
    expect(text).toContain('Dimensions non établies (UNKNOWN): purpose');
    expect(text).not.toContain('Incertitude explicite');
  });
});
