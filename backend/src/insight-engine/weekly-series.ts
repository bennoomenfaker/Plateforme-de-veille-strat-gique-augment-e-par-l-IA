/**
 * Série hebdomadaire à fenêtres calendaires UTC disjointes.
 * Valeur = documents correspondant au sujet / documents traités dans la semaine.
 * La semaine UTC en cours et les semaines sous-échantillonnées sont omises.
 */
import { MIN_CORPUS_DOCUMENTS } from '../common/temporal-stats';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

export interface DatedDocument {
  id: string;
  date: Date;
  matches: boolean;
}

function mondayUtc(date: Date): Date {
  const monday = new Date(date);
  monday.setUTCHours(0, 0, 0, 0);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return monday;
}

export function weeklyShareSeries(documents: DatedDocument[], now: Date, days: number) {
  const rangeStart = new Date(now.getTime() - days * DAY_MS);
  const currentWeekStart = mondayUtc(now);
  const buckets = new Map<number, { all: Set<string>; hits: Set<string> }>();

  // Exclut la semaine partielle à gauche et la semaine UTC en cours.
  const firstWeek = mondayUtc(rangeStart);
  if (firstWeek.getTime() < rangeStart.getTime()) {
    firstWeek.setTime(firstWeek.getTime() + WEEK_MS);
  }
  for (
    let weekStart = firstWeek;
    weekStart.getTime() < currentWeekStart.getTime();
    weekStart = new Date(weekStart.getTime() + WEEK_MS)
  ) {
    buckets.set(weekStart.getTime(), { all: new Set(), hits: new Set() });
  }

  for (const doc of documents) {
    const timestamp = doc.date.getTime();
    if (!Number.isFinite(timestamp) || timestamp < rangeStart.getTime() || timestamp >= now.getTime()) continue;
    const bucket = buckets.get(mondayUtc(doc.date).getTime());
    if (!bucket) continue;
    bucket.all.add(doc.id);
    if (doc.matches) bucket.hits.add(doc.id);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([start, bucket]) => ({
      date: new Date(start),
      corpusDocuments: bucket.all.size,
      matchingDocuments: bucket.hits.size,
      value: bucket.hits.size / Math.max(1, bucket.all.size),
    }))
    .filter((point) => point.corpusDocuments >= MIN_CORPUS_DOCUMENTS);
}
