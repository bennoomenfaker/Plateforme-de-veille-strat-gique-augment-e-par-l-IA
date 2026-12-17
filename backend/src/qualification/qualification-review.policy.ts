/**
 * Règle métier unique d'autorisation d'enrichissement d'un document.
 *
 * Elle est alignée sur la qualification automatique et la décision humaine :
 *  - KEEP : autorisé ;
 *  - REVIEW : autorisé seulement avec une approbation humaine valide portant
 *    sur la qualification courante ;
 *  - REVIEW refusé (dernière décision humaine REJECTED) : bloqué ;
 *  - EXCLUDE ou absence de qualification : bloqué.
 *
 * Aucune décision humaine ne modifie la décision automatique : la règle est
 * évaluée à la lecture par l'enrichissement.
 */
export type AutomaticQualificationDecision = 'KEEP' | 'REVIEW' | 'EXCLUDE';

export interface HumanReviewState {
  decision: 'APPROVED' | 'REJECTED';
  qualification_id: string;
}

export function isEnrichmentEligible(params: {
  automaticDecision: string | null | undefined;
  currentQualificationId?: string | null;
  latestReview?: HumanReviewState | null;
}): boolean {
  const { automaticDecision, currentQualificationId, latestReview } = params;
  if (automaticDecision === 'KEEP') return true;
  if (automaticDecision !== 'REVIEW') return false;
  if (!latestReview || latestReview.decision !== 'APPROVED') return false;
  if (
    !currentQualificationId ||
    latestReview.qualification_id !== currentQualificationId
  ) {
    return false;
  }
  return true;
}
