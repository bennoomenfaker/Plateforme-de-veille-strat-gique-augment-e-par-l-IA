/**
 * Producteur déterministe de propositions P9 (B1).
 *
 * Module PUR : aucune lecture/écriture base, aucun appel LLM, aucun score
 * CRAAP/QCV ni nouveau score métier. Il n'émet que des valeurs déjà définies
 * pour le projet (`ProjectTagDefinition` résolues via `resolveTagDefinition`),
 * avec `source: TagSource.RULE` et `validated: false` : la validation humaine
 * reste obligatoire. Aucune dimension `ATTACHMENT` (pas de cible valide sans
 * décision analyste), aucun statut `VALIDE` / `REJETE` fabriqué.
 *
 * Les champs disponibles sur `Evidence` servent uniquement à :
 *  - décider de façon conservatrice de 2 à 3 étiquettes non conclusives ;
 *  - documenter la traçabilité dans `justification` ;
 *  - borner la confiance de la *proposition* (champ déjà présent dans
 *    `InformationTag`, sans modifier `Evidence.weight` ni la QCV).
 */
import { TagDimension, TagSource } from '../../../generated/prisma';
import type { TagProposal } from './tagging.service';
import { ProjectTagDefinitionLike, resolveTagDefinition } from './tag-rules';

export interface EvidenceTagCandidate {
  polarity?: string | null;
  reliability_grade?: string | null;
  is_official?: boolean | null;
  source_category?: string | null;
  claim?: string | null;
  quote?: string | null;
  paragraph_index?: number | null;
  verified?: boolean | null;
}

const HIGH_GRADES = new Set(['A', 'B']);
const MAX_JUSTIFICATION = 400;

function compact(value: string | null | undefined, max: number): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * Confiance de la proposition (pas un score de fiabilité ni de pertinence).
 * Bornée dans [0, 0.95], déterministe, calculée uniquement à partir de champs
 * déjà persistés sur `Evidence`.
 */
export function computeProposalConfidence(
  evidence: EvidenceTagCandidate,
): number {
  let confidence = 0.5;
  if (evidence.verified === true) confidence += 0.1;
  if (
    typeof evidence.paragraph_index === 'number' &&
    Number.isInteger(evidence.paragraph_index) &&
    evidence.paragraph_index >= 0
  ) {
    confidence += 0.1;
  }
  if (evidence.is_official === true) confidence += 0.1;
  if (HIGH_GRADES.has(String(evidence.reliability_grade ?? '').trim().toUpperCase())) {
    confidence += 0.1;
  }
  if (compact(evidence.source_category, 40)) confidence += 0.05;
  return Math.min(0.95, Number(confidence.toFixed(2)));
}

function buildJustification(evidence: EvidenceTagCandidate): string {
  const parts = [
    'règle déterministe sur preuve vérifiée',
    `polarity=${evidence.polarity ?? 'NEUTRAL'}`,
    `grade=${evidence.reliability_grade ?? 'UNKNOWN'}`,
    `officiel=${evidence.is_official === true ? 'oui' : 'non'}`,
  ];
  const category = compact(evidence.source_category, 40);
  if (category) parts.push(`catégorie=${category}`);
  if (typeof evidence.paragraph_index === 'number') {
    parts.push(`paragraphe=${evidence.paragraph_index}`);
  }
  const claim = compact(evidence.claim, 60);
  if (claim) parts.push(`claim="${claim}"`);
  const quote = compact(evidence.quote, 60);
  if (quote) parts.push(`quote="${quote}"`);
  parts.push('validation analyste requise');
  return compact(parts.join(' ; '), MAX_JUSTIFICATION);
}

/**
 * Propose uniquement les étiquettes non conclusives autorisées par les
 * définitions du projet. Retourne `[]` si aucune définition n'est amorcée :
 * aucune valeur n'est jamais inventée.
 */
export function proposeDeterministicTags(
  projectId: string,
  evidence: EvidenceTagCandidate,
  definitions: ProjectTagDefinitionLike[],
): TagProposal[] {
  const confidence = computeProposalConfidence(evidence);
  const justification = buildJustification(evidence);
  const proposals: TagProposal[] = [];

  const add = (dimension: TagDimension, value: string) => {
    const definition = resolveTagDefinition(
      definitions,
      projectId,
      dimension,
      value,
    );
    if (!definition) return;
    proposals.push({
      dimension,
      tagValue: definition.value,
      confidence,
      source: TagSource.RULE,
      validated: false,
      justification,
    });
  };

  // Statut d'analyse : toute preuve proposée reste à examiner par un analyste.
  add(TagDimension.REVIEW_STATUS, 'A_EXAMINER');

  // Nature : une citation exacte vérifiée est une information factuelle.
  add(TagDimension.NATURE, 'INFORMATION');

  // Orientation : uniquement pour une polarité neutre, sans conclure à une
  // opportunité, une menace ou un effet stratégique.
  if (String(evidence.polarity ?? 'NEUTRAL').toUpperCase() === 'NEUTRAL') {
    add(TagDimension.ORIENTATION, 'NEUTRE');
  }

  return proposals;
}
