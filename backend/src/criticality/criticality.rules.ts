export type Zone = 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED';
export const NATURES = [
  'OPPORTUNITY',
  'THREAT',
  'WEAK_SIGNAL',
  'NEUTRAL',
] as const;
const ZONE_RANK: Zone[] = ['GREEN', 'YELLOW', 'ORANGE', 'RED'];
const HOURS: Record<Zone, number | null> = {
  RED: 4,
  ORANGE: 48,
  YELLOW: 168,
  GREEN: null,
};

/** Grille 4×4 : ACTIONS[urgence - 1][impact - 1]. Un même score peut avoir deux actions. */
const ACTIONS = [
  ['Ignorer', 'Ignorer', 'Archiver', 'Surveiller'],
  ['Ignorer', 'Archiver', 'Surveiller', 'Analyser'],
  ['Archiver', 'Surveiller', 'Analyser', 'Alerte'],
  ['Surveiller', 'Analyser', 'Alerte', 'Urgence absolue'],
];

export interface Thresholds { red: number; orange: number; yellow: number }
export const DEFAULT_THRESHOLDS: Thresholds = { red: 12, orange: 8, yellow: 4 };

/** Seuils du projet ; toute valeur incohérente revient aux seuils par défaut. */
export function parseThresholds(v: unknown): Thresholds {
  const t = v as Thresholds;
  const ok = t && [t.red, t.orange, t.yellow].every((n) => Number.isInteger(n) && n >= 2 && n <= 16);
  return ok && t.red > t.orange && t.orange > t.yellow
    ? { red: t.red, orange: t.orange, yellow: t.yellow }
    : DEFAULT_THRESHOLDS;
}

export const zoneOf = (score: number, t: Thresholds = DEFAULT_THRESHOLDS): Zone =>
  score >= t.red ? 'RED' : score >= t.orange ? 'ORANGE' : score >= t.yellow ? 'YELLOW' : 'GREEN';
/**
 * La zone officielle vient toujours du score brut. La variante AMDEC
 * (× CRAAP / 2) est un avertissement ; sans CRAAP fiable elle reste null.
 */
export function assess(impact: number, urgency: number, craap: number | null, t: Thresholds = DEFAULT_THRESHOLDS) {
  const score = impact * urgency;
  const adjusted =
    craap === null ? null : Math.round(score * (craap / 2) * 10) / 10;
  return {
    score,
    zone: zoneOf(score, t),
    action: ACTIONS[urgency - 1][impact - 1],
    adjusted_score: adjusted,
    adjusted_zone: adjusted === null ? null : zoneOf(adjusted, t),
    weak_source: craap !== null && craap < 1,
  };
}

export const deadlineOf = (zone: Zone, from = new Date()): Date | null =>
  HOURS[zone] === null
    ? null
    : new Date(from.getTime() + HOURS[zone]! * 3_600_000);

export function summarize(rows: { impact: number; urgency: number; status?: string }[], t: Thresholds = DEFAULT_THRESHOLDS) {
  const out = {
    RED: 0,
    ORANGE: 0,
    YELLOW: 0,
    GREEN: 0,
    pending: 0,
    total: rows.length,
  };
  for (const r of rows) {
    out[zoneOf(r.impact * r.urgency, t)]++;
    if (r.status === 'PENDING') out.pending++;
  }
  return out;
}

export const maxZone = (zones: Zone[]): Zone | null =>
  zones.length
    ? ZONE_RANK[Math.max(...zones.map((z) => ZONE_RANK.indexOf(z)))]
    : null;

/** Cellule CSV sûre : neutralise aussi les formules de tableur. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
