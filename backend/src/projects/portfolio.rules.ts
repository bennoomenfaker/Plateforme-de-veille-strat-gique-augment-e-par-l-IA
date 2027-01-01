export interface ProjectCounts {
  objectives: number; raw: number; unprocessed: number; toReview: number; enriched: number;
  signalsToReview: number; risks: number; pendingRisks: number; pendingRecommendations: number;
}

/** Étape en cours = première étape qui n'est pas terminée, et l'action qui la débloque. */
export function progressOf(id: string, c: ProjectCounts) {
  const at = (stage: number, label: string, path: string) => ({
    stage,
    next: { label, to: `/projects/${id}${path}` },
  });
  if (!c.objectives && !c.raw) return at(1, 'Définir les objectifs', '');
  if (!c.raw) return at(2, 'Lancer une première collecte', '');
  if (c.unprocessed) return at(3, `Traiter ${c.unprocessed} document(s)`, '/cockpit');
  if (c.toReview) return at(3, `Examiner ${c.toReview} document(s)`, '/review');
  if (!c.enriched) return at(4, 'Lancer l’analyse IA', '/enriched');
  if (c.signalsToReview) return at(4, `Vérifier ${c.signalsToReview} signal(aux)`, '/insights');
  if (c.pendingRisks) return at(5, `Valider ${c.pendingRisks} risque(s)`, '/risks');
  if (c.pendingRecommendations) return at(5, `Valider ${c.pendingRecommendations} recommandation(s)`, '/decisions');
  return c.risks ? at(5, 'Suivre les décisions', '/decisions') : at(5, 'Identifier les risques', '/risks');
}

/** Compte par jour : `days` derniers jours, puis la période précédente de même durée. */
export function dailySeries(dates: (Date | null)[], days: number, now = new Date()) {
  const day = 86_400_000;
  const current = new Array<number>(days).fill(0);
  const previous = new Array<number>(days).fill(0);
  for (const date of dates) {
    if (!date) continue;
    const age = Math.floor((now.getTime() - date.getTime()) / day);
    if (age >= 0 && age < days) current[days - 1 - age]++;
    else if (age >= days && age < 2 * days) previous[2 * days - 1 - age]++;
  }
  return { current, previous };
}
