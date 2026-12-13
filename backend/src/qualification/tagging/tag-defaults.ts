/**
 * Valeurs de base fournies par la convention §3.4 (T-5.10).
 *
 * Elles sont amorcées par projet via `TaggingService.seedSystemDefinitions`.
 * Elles ne sont **pas** codées en dur dans le moteur d'étiquetage : ce fichier
 * n'est qu'un jeu de départ `is_system = true`, que le projet peut compléter
 * (thématiques libres, alias, catégories) sans modifier le code.
 *
 * La dimension `ATTACHMENT` n'a pas de valeur fixe : sa valeur dépend de la
 * cible (objectif / axe / hypothèse / question) et est fournie à l'étiquetage.
 */
import { TagDimension } from '../../../generated/prisma';

export interface SystemTagDefinition {
  dimension: TagDimension;
  value: string;
  category?: string;
  sortOrder?: number;
}

export const SYSTEM_TAG_DEFINITIONS: SystemTagDefinition[] = [
  // Nature de l'information
  { dimension: TagDimension.NATURE, value: 'INFORMATION', sortOrder: 10 },
  { dimension: TagDimension.NATURE, value: 'SIGNAL', sortOrder: 20 },
  { dimension: TagDimension.NATURE, value: 'EVENEMENT', sortOrder: 30 },
  { dimension: TagDimension.NATURE, value: 'INDICATEUR', sortOrder: 40 },

  // Force du signal (intensité, jamais une conclusion)
  { dimension: TagDimension.SIGNAL_STRENGTH, value: 'FAIBLE', sortOrder: 10 },
  { dimension: TagDimension.SIGNAL_STRENGTH, value: 'MOYEN', sortOrder: 20 },
  { dimension: TagDimension.SIGNAL_STRENGTH, value: 'FORT', sortOrder: 30 },

  // Orientation stratégique proposée
  { dimension: TagDimension.ORIENTATION, value: 'OPPORTUNITE', sortOrder: 10 },
  { dimension: TagDimension.ORIENTATION, value: 'MENACE', sortOrder: 20 },
  { dimension: TagDimension.ORIENTATION, value: 'NEUTRE', sortOrder: 30 },

  // Type d'effet possible sur l'organisation
  { dimension: TagDimension.EFFECT_TYPE, value: 'AVANTAGE', sortOrder: 10 },
  { dimension: TagDimension.EFFECT_TYPE, value: 'FAIBLESSE', sortOrder: 20 },
  { dimension: TagDimension.EFFECT_TYPE, value: 'RISQUE', sortOrder: 30 },

  // Thématique : libre par projet. Ces trois valeurs ne sont que des exemples.
  {
    dimension: TagDimension.THEME,
    value: 'CONCURRENCE',
    category: 'Marché',
    sortOrder: 10,
  },
  {
    dimension: TagDimension.THEME,
    value: 'REGLEMENTATION',
    category: 'Cadre légal',
    sortOrder: 20,
  },
  {
    dimension: TagDimension.THEME,
    value: 'TECHNOLOGIE',
    category: 'Innovation',
    sortOrder: 30,
  },

  // Temporalité de l'information
  { dimension: TagDimension.TEMPORALITY, value: 'PASSE', sortOrder: 10 },
  { dimension: TagDimension.TEMPORALITY, value: 'ACTUEL', sortOrder: 20 },
  { dimension: TagDimension.TEMPORALITY, value: 'EMERGENT', sortOrder: 30 },
  { dimension: TagDimension.TEMPORALITY, value: 'PROSPECTIF', sortOrder: 40 },

  // Statut d'analyse (le LLM ne peut produire que A_EXAMINER / A_CONFIRMER)
  { dimension: TagDimension.REVIEW_STATUS, value: 'A_EXAMINER', sortOrder: 10 },
  {
    dimension: TagDimension.REVIEW_STATUS,
    value: 'A_CONFIRMER',
    sortOrder: 20,
  },
  { dimension: TagDimension.REVIEW_STATUS, value: 'VALIDE', sortOrder: 30 },
  { dimension: TagDimension.REVIEW_STATUS, value: 'REJETE', sortOrder: 40 },
];
