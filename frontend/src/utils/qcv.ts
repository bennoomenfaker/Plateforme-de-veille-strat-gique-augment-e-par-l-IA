// Libellés des motifs de statut QCV. Le backend produit un code stable ; ces
// libellés sont la seule traduction affichée. Le nombre de preuves seul ne dit
// pas pourquoi une conclusion est bloquée ou validée.
export const QCV_REASON_LABELS: Record<string, string> = {
  NO_EVIDENCE: 'Aucune preuve extraite',
  LOW_RELEVANCE_ONLY: 'Preuves hors sujet',
  NO_EXPLOITABLE_EVIDENCE: 'Aucune preuve exploitable',
  NEUTRAL_ONLY: 'Preuves neutres uniquement',
  MIXED: 'Preuves contradictoires',
  SINGLE_SOURCE_ONLY: 'Une seule voix indépendante',
  INSUFFICIENT_INDEPENDENT_SOURCES: 'Pas assez de sources indépendantes',
  NON_CONCLUSIVE: 'Preuves non concluantes',
  SUPPORTED: 'Hypothèse soutenue',
  PARTIALLY_SUPPORTED: 'Hypothèse partiellement soutenue',
  CONTRADICTED: 'Hypothèse contredite',
};

export function qcvLabel(reason?: string | null): string | null {
  if (!reason) return null;
  return QCV_REASON_LABELS[reason] ?? reason;
}

export function formatQcv(score?: number | null): string {
  return score == null ? '—' : Number(score).toFixed(2);
}
