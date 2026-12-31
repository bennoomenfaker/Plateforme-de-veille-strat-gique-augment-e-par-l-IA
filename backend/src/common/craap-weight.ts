/** Score CRAAP global d'un document : seules les dimensions KNOWN comptent
 * (pondérations renormalisées). null = non évalué, jamais de valeur inventée. */
// Les notes CRAAP vont de 0 à 2 (voir craap-validation). Seuil = moitié de
// l'échelle : choix heuristique, non calibré.
export const CRAAP_MAX = 2;
export const CRAAP_MIN = 1;
export const CRAAP_GAMMA = 1.5;
const WEIGHTS = {
  currency: 0.25,
  relevance: 0.2,
  authority: 0.25,
  accuracy: 0.2,
  purpose: 0.1,
} as const;

export function craapGlobalScore(
  evaluation: Record<string, unknown>,
): number | null {
  let sum = 0;
  let weight = 0;
  let known = 0;
  for (const [dim, w] of Object.entries(WEIGHTS)) {
    const score = evaluation[`${dim}_score`];
    if (evaluation[`${dim}_status`] !== 'KNOWN' || typeof score !== 'number')
      continue;
    sum += score * w;
    weight += w;
    known++;
  }
  // Une évaluation trop partielle (moins de 3 critères) ne filtre ni ne pondère.
  return known >= 3 ? sum / weight : null;
}

/** Une proposition IA ne compte qu'après validation ; un rejet ne compte jamais. */
export function isTrusted(row: {
  origin?: string;
  reviews?: { action: string }[];
}): boolean {
  const action = row.reviews?.[0]?.action;
  if (action === 'REJECTED' || action === 'CORRECTED') return false;
  if (row.origin === 'PROPOSED_LLM' || row.origin === 'PROPOSED_MIXED')
    return action === 'VALIDATED';
  return true;
}

/** Dernière évaluation fiable par document. */
export async function craapScoresByDocument(
  prisma: any,
  projectId: string,
  ids: string[],
): Promise<Map<string, number>> {
  const scores = new Map<string, number>();
  if (!ids.length || !prisma.craapEvaluation?.findMany) return scores;
  const rows = await prisma.craapEvaluation.findMany({
    where: { project_id: projectId, processed_item_id: { in: ids } },
    orderBy: { created_at: 'desc' },
    include: { reviews: { orderBy: { created_at: 'desc' }, take: 1 } },
  });
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.processed_item_id) || !isTrusted(row)) continue;
    seen.add(row.processed_item_id);
    const score = craapGlobalScore(row);
    if (score !== null) scores.set(row.processed_item_id, score);
  }
  return scores;
}

export function mean(values: number[]): number | null {
  return values.length
    ? values.reduce((a, b) => a + b, 0) / values.length
    : null;
}
