import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  ProjectContext,
  ProjectContextFocus,
  ProjectContextHypothesis,
  ProjectContextQuestion,
} from './project-context.types';

/** Bornes de sérialisation : un prompt ne doit pas exploser en taille. */
const LIMITS = {
  objectives: 10,
  axes: 15,
  hypotheses: 15,
  questions: 20,
  keywords: 30,
  perimeters: 10,
  competitors: 10,
  text: 400,
  focusText: 800,
} as const;

function truncate(value: string | null | undefined, max: number): string {
  const text = (value || '').trim();
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function orAbsent(value: string | null | undefined, placeholder = 'non renseigné'): string {
  const text = (value || '').trim();
  return text ? text : placeholder;
}

/**
 * Construit le contexte métier d'un projet en UNE requête imbriquée
 * (aucun N+1) et le sérialise pour les prompts.
 *
 * Aucun cache partagé : chaque appel repart du projet demandé. Deux projets
 * produisent donc deux contextes strictement séparés.
 */
@Injectable()
export class ProjectContextService {
  constructor(private readonly prisma: PrismaService) {}

  async build(projectId: string): Promise<ProjectContext> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, is_deleted: false },
      include: {
        perimeters: {
          where: { is_active: true },
          orderBy: [{ name: 'asc' }],
        },
        qualification_keywords: {
          where: { is_active: true },
          orderBy: [{ weight: 'desc' }, { phrase: 'asc' }],
        },
        qualification_competitors: {
          where: { is_active: true },
          orderBy: [{ name: 'asc' }],
        },
        objectives: {
          orderBy: [{ priority: 'asc' }, { created_at: 'asc' }],
          include: {
            axes: {
              orderBy: [{ priority: 'asc' }, { created_at: 'asc' }],
              include: {
                hypotheses: {
                  orderBy: [{ priority: 'asc' }, { created_at: 'asc' }],
                  include: {
                    collection_plans: {
                      orderBy: [{ priority: 'asc' }, { created_at: 'asc' }],
                      select: {
                        id: true,
                        question: true,
                        hypothesis_id: true,
                        priority: true,
                        frequency: true,
                        is_active: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Projet introuvable');
    }

    const objectives = project.objectives.map((objective) => ({
      id: objective.id,
      content: objective.content,
      priority: objective.priority,
    }));

    const axes = project.objectives.flatMap((objective) =>
      objective.axes.map((axis) => ({
        id: axis.id,
        name: axis.name,
        description: axis.description,
        priority: axis.priority,
        objectiveId: objective.id,
      })),
    );

    const hypotheses: ProjectContextHypothesis[] = project.objectives.flatMap(
      (objective) =>
        objective.axes.flatMap((axis) =>
          axis.hypotheses.map((hypothesis) => ({
            id: hypothesis.id,
            content: hypothesis.content,
            priority: hypothesis.priority,
            status: hypothesis.statut,
            axisId: axis.id,
            objectiveId: objective.id,
          })),
        ),
    );

    const questions: ProjectContextQuestion[] = project.objectives.flatMap(
      (objective) =>
        objective.axes.flatMap((axis) =>
          axis.hypotheses.flatMap((hypothesis) =>
            hypothesis.collection_plans.map((plan) => ({
              id: plan.id,
              question: plan.question,
              hypothesisId: plan.hypothesis_id,
              axisId: axis.id,
              objectiveId: objective.id,
              priority: plan.priority,
              frequency: String(plan.frequency),
              isActive: plan.is_active,
            })),
          ),
        ),
    );

    const keywords = project.qualification_keywords.map((keyword) => ({
      id: keyword.id,
      phrase: keyword.phrase,
      group: String(keyword.group),
      weight: keyword.weight,
      language: keyword.language,
      aliases: keyword.aliases,
    }));

    const identity = {
      projectId: project.id,
      name: project.nom,
      description: project.description,
      problematique: project.problematique,
      monitoringType: String(project.monitoring_type),
      perimeters: project.perimeters.map((perimeter) => ({
        id: perimeter.id,
        name: perimeter.name,
        type: String(perimeter.type),
        isoCode: perimeter.iso_code,
        value: perimeter.value,
      })),
      competitors: project.qualification_competitors.map((competitor) => ({
        id: competitor.id,
        name: competitor.name,
        type: String(competitor.type),
        aliases: competitor.aliases,
      })),
    };

    const absent: string[] = [];
    if (!project.description?.trim()) absent.push('description du projet');
    if (!project.problematique?.trim()) absent.push('problématique');
    if (objectives.length === 0) absent.push('objectifs');
    if (axes.length === 0) absent.push('axes de veille');
    if (hypotheses.length === 0) absent.push('hypothèses');
    if (questions.length === 0) absent.push('questions de veille');
    if (keywords.length === 0) absent.push('mots-clés métier');
    if (identity.perimeters.length === 0) absent.push('périmètres');
    if (identity.competitors.length === 0) absent.push('concurrents');

    return {
      projectId: project.id,
      identity,
      objectives,
      axes,
      hypotheses,
      questions,
      keywords,
      availability: {
        objectives: objectives.length > 0,
        axes: axes.length > 0,
        hypotheses: hypotheses.length > 0,
        questions: questions.length > 0,
        keywords: keywords.length > 0,
        perimeters: identity.perimeters.length > 0,
        competitors: identity.competitors.length > 0,
      },
      absent,
    };
  }

  /**
   * Sérialise le contexte pour un prompt. `focus` place l'hypothèse et la
   * question concernées en tête, avec leur contenu complet, puis résume le
   * reste. Volontairement déterministe (aucun horodatage) pour des tests
   * reproductibles.
   */
  serialize(context: ProjectContext, focus: ProjectContextFocus = {}): string {
    const lines: string[] = [];
    const push = (line = '') => lines.push(line);

    push('CONTEXTE DU PROJET DE VEILLE');
    push(`- Identifiant: ${context.identity.projectId}`);
    push(`- Nom: ${context.identity.name}`);
    push(
      `- Description: ${orAbsent(truncate(context.identity.description, LIMITS.text))}`,
    );
    push(
      `- Problématique: ${orAbsent(truncate(context.identity.problematique, LIMITS.text))}`,
    );
    push(`- Type de veille: ${context.identity.monitoringType}`);

    if (context.identity.perimeters.length > 0) {
      push(
        `- Périmètres: ${context.identity.perimeters
          .slice(0, LIMITS.perimeters)
          .map((p) => [p.name, p.isoCode].filter(Boolean).join(' / ') || p.value || p.type)
          .join(' ; ')}`,
      );
    } else {
      push('- Périmètres: aucun périmètre configuré');
    }

    if (context.identity.competitors.length > 0) {
      push(
        `- Concurrents/acteurs suivis: ${context.identity.competitors
          .slice(0, LIMITS.competitors)
          .map((c) => c.name)
          .join(' ; ')}`,
      );
    } else {
      push('- Concurrents/acteurs suivis: aucun concurrent configuré');
    }

    push();
    push('OBJECTIFS STRATÉGIQUES');
    if (context.objectives.length === 0) {
      push('- Aucun objectif enregistré');
    } else {
      for (const objective of context.objectives.slice(0, LIMITS.objectives)) {
        push(`- [${objective.id}] ${truncate(objective.content, LIMITS.text)}`);
      }
    }

    push();
    push('AXES DE VEILLE');
    if (context.axes.length === 0) {
      push('- Aucun axe enregistré');
    } else {
      for (const axis of context.axes.slice(0, LIMITS.axes)) {
        push(
          `- [${axis.id}] ${axis.name} (objectif ${axis.objectiveId})${
            axis.description ? ` — ${truncate(axis.description, LIMITS.text)}` : ''
          }`,
        );
      }
    }

    push();
    push('HYPOTHÈSES');
    if (context.hypotheses.length === 0) {
      push('- Aucune hypothèse enregistrée');
    } else {
      const focused = focus.hypothesisId
        ? context.hypotheses.find((h) => h.id === focus.hypothesisId)
        : undefined;
      if (focused) {
        push(
          `- [${focused.id}] (CONCERNÉE) ${truncate(focused.content, LIMITS.focusText)} — statut ${focused.status}`,
        );
      }
      const others = context.hypotheses
        .filter((h) => h.id !== focused?.id)
        .slice(0, LIMITS.hypotheses);
      for (const hypothesis of others) {
        push(
          `- [${hypothesis.id}] ${truncate(hypothesis.content, LIMITS.text)} — statut ${hypothesis.status}`,
        );
      }
    }

    push();
    push('QUESTIONS DE VEILLE');
    if (context.questions.length === 0) {
      push('- Aucune question enregistrée');
    } else {
      const focused = focus.questionId
        ? context.questions.find((q) => q.id === focus.questionId)
        : undefined;
      if (focused) {
        push(`- [${focused.id}] (CONCERNÉE) ${truncate(focused.question, LIMITS.focusText)}`);
      }
      const others = context.questions
        .filter((q) => q.id !== focused?.id)
        .slice(0, LIMITS.questions);
      for (const question of others) {
        push(`- [${question.id}] ${truncate(question.question, LIMITS.text)}`);
      }
    }

    push();
    push('MOTS-CLÉS MÉTIER');
    if (context.keywords.length === 0) {
      push('- Aucun mot-clé configuré');
    } else {
      push(
        context.keywords
          .slice(0, LIMITS.keywords)
          .map((keyword) => `${keyword.phrase} (${keyword.group})`)
          .join(' ; '),
      );
    }

    push();
    push('DONNÉES ABSENTES');
    if (context.absent.length === 0) {
      push('- Aucune : le contexte est complet');
    } else {
      for (const item of context.absent) {
        push(`- ${item}: non renseigné`);
      }
    }

    // A2 — contexte CRAAP effectif, facultatif, informatif et NON normatif.
    // Aucun score numérique ni consigne de modification de la pertinence,
    // des poids Evidence ou de la QCV.
    if (focus.craapHint) {
      const hint = focus.craapHint;
      push();
      push('ÉVALUATION CRAAP (CONTEXTE INFORMATIF — NON NORMATIF)');
      push(`- État effectif: ${hint.state}`);
      if (hint.uncertainty) {
        push(
          '- Incertitude explicite: évaluation non résolue par une review humaine ; ne pas en déduire que le document est mauvais.',
        );
      }
      if (hint.resolutionIssue) {
        push(`- Résolution incomplète: ${truncate(hint.resolutionIssue, LIMITS.text)}`);
      }
      if (hint.unknownDimensions.length > 0) {
        push(
          `- Dimensions non établies (UNKNOWN): ${hint.unknownDimensions
            .slice(0, 5)
            .join(', ')}`,
        );
      }
      if (hint.limitations.length > 0) {
        for (const limitation of hint.limitations.slice(0, 3)) {
          push(`- Limite signalée: ${truncate(limitation, LIMITS.text)}`);
        }
      }
      push(
        '- Ce contexte est uniquement informatif : il ne modifie ni la pertinence, ni les poids de preuve, ni la qualification QCV.',
      );
    }

    return lines.join('\n');
  }
}
