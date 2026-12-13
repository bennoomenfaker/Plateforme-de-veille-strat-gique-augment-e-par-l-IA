/**
 * T-6.2 — calcul du taux de bruit (logique pure, sans I/O).
 *
 * Formule de référence :
 *   bruit = (doublons exacts + quasi-doublons + incomplets + publicités +
 *            hors périmètre) / documents vus
 *
 * - Les doublons exacts ne sont jamais persistés (contrainte
 *   `(project_id, hash)`), ils sont donc lus dans `CollectionJob.logs`.
 * - Les erreurs techniques (traitement `FAILED`, qualification en échec) sont
 *   comptées **à part** : elles ne sont pas du bruit éditorial.
 * - Un document peut cumuler plusieurs motifs ; `by_category` peut donc sommer
 *   plus que `total`, qui reste un décompte de documents uniques.
 * - Aucune statistique n'est inventée : chaque compteur provient d'une ligne
 *   persistée ou d'un journal de collecte.
 */
import {
  assessContentQuality,
  ContentQualityStatus,
} from '../processing/content-quality';
import { detectAdvertisement } from '../processing/advertisement';

export const NOISE_METHODOLOGY_VERSION = 't6.2-v1';

export const NOISE_METHODOLOGY =
  'bruit = (doublons_exacts + quasi_doublons + incomplets + publicités + ' +
  'hors_périmètre) / documents_vus ; les erreurs techniques sont exclues du ' +
  'bruit et exposées séparément';

export interface NoiseQuery {
  plan_id?: string | null;
  from?: string | null;
  to?: string | null;
}

export interface NoiseProcessedRow {
  id: string;
  collection_plan_id: string | null;
  processing_status: string;
  error_message: string | null;
  title: string | null;
  content_clean: string | null;
  content_excerpt: string | null;
  metadata: unknown;
}

export interface NoiseQualificationRow {
  processed_item_id: string;
  decision: string;
  geo_decision: string | null;
  reasons: unknown;
}

export interface NoiseJobRow {
  collection_plan_id: string;
  logs: unknown;
}

export interface NoiseRawRow {
  collection_plan_id: string | null;
}

export interface NoisePlanRef {
  id: string;
  question: string;
}

export interface NoiseInput {
  projectId: string;
  planId?: string | null;
  from?: string | null;
  to?: string | null;
  rawItems: NoiseRawRow[];
  processed: NoiseProcessedRow[];
  qualifications: NoiseQualificationRow[];
  jobs: NoiseJobRow[];
  plans: NoisePlanRef[];
}

export interface NoiseCategoryCounts {
  exact_duplicates: number;
  near_duplicates: number;
  incomplete: number;
  advertisements: number;
  out_of_scope: number;
}

export interface NoiseBucket {
  plan_id: string | null;
  plan_question: string | null;
  documents_seen: number;
  raw_items: number;
  exact_duplicates: number;
  processed: { total: number; done: number; skipped: number; failed: number };
  noise: {
    total: number;
    rate: number;
    by_category: NoiseCategoryCounts;
  };
  technical: {
    processing_failures: number;
    qualification_failures: number;
    rate: number;
  };
}

export interface NoiseReasonCount {
  code: string;
  category:
    | 'exact_duplicates'
    | 'near_duplicates'
    | 'incomplete'
    | 'advertisements'
    | 'out_of_scope'
    | 'technical';
  count: number;
}

export interface NoiseResult {
  scope: {
    project_id: string;
    plan_id: string | null;
    from: string | null;
    to: string | null;
  };
  documents_seen: number;
  raw_items: number;
  exact_duplicates: number;
  processed: { total: number; done: number; skipped: number; failed: number };
  noise: {
    total: number;
    rate: number;
    by_category: NoiseCategoryCounts;
  };
  technical: {
    processing_failures: number;
    qualification_failures: number;
    rate: number;
  };
  reasons: NoiseReasonCount[];
  by_plan: NoiseBucket[];
  methodology: { version: string; formula: string };
  generated_at: string;
}

interface MutableBucket {
  plan_id: string | null;
  plan_question: string | null;
  raw_items: number;
  exact_duplicates: number;
  processed_total: number;
  processed_done: number;
  processed_skipped: number;
  processed_failed: number;
  noiseIds: Set<string>;
  near_duplicates: number;
  incomplete: number;
  advertisements: number;
  out_of_scope: number;
  processing_failures: number;
  qualification_failures: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readPath(value: unknown, path: string[]): unknown {
  let current: unknown = value;
  for (const key of path) {
    const record = asRecord(current);
    if (!record) return undefined;
    current = record[key];
  }
  return current;
}

function jobLogNumber(logs: unknown, key: string): number {
  const value = readPath(logs, [key]);
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function jobLogReasons(logs: unknown): string[] {
  const sources = readPath(logs, ['sources']);
  if (!Array.isArray(sources)) return [];
  const reasons: string[] = [];
  for (const source of sources) {
    const errors = readPath(source, ['errors']);
    const label = readPath(source, ['source']);
    if (typeof errors === 'number' && errors > 0) {
      reasons.push(`SOURCE_ERROR:${typeof label === 'string' ? label : 'inconnue'}`);
    }
  }
  return reasons;
}

const EXCLUDED_CONTENT_STATUSES: ContentQualityStatus[] = [
  'EMPTY',
  'TITLE_ONLY',
  'TOO_SHORT',
  'BOILERPLATE',
  'EXTRACTION_FAILED',
];

interface ItemSignals {
  incomplete: boolean;
  incompleteReasons: string[];
  advertisement: boolean;
  advertisementReasons: string[];
  nearDuplicate: boolean;
  nearDuplicateMethod: string | null;
  outOfScope: boolean;
  outOfScopeReasons: string[];
  processingFailed: boolean;
  qualificationFailed: boolean;
}

function extractSignals(
  row: NoiseProcessedRow,
  qualification: NoiseQualificationRow | undefined,
): ItemSignals {
  const quality = asRecord(readPath(row.metadata, ['content_quality']));
  const qualityStatus = quality?.status;
  const qualityReasons = Array.isArray(quality?.reasons)
    ? quality.reasons.filter((reason): reason is string => typeof reason === 'string')
    : [];

  let incomplete = false;
  let incompleteReasons: string[] = [];

  if (typeof qualityStatus === 'string') {
    incomplete = EXCLUDED_CONTENT_STATUSES.includes(
      qualityStatus as ContentQualityStatus,
    );
    incompleteReasons = qualityReasons.length
      ? qualityReasons.map((reason) => `${qualityStatus}:${reason}`)
      : [`${qualityStatus}:sans_detail`];
  } else if (row.error_message?.startsWith('content_quality:')) {
    incomplete = true;
    incompleteReasons = [row.error_message.replace('content_quality:', '')];
  } else if (row.error_message === 'content_too_short') {
    // Rétro-compatibilité avec les documents traités avant T-4.4.
    incomplete = true;
    incompleteReasons = ['legacy:content_too_short'];
  } else {
    // Documents historiques sans métadonnées : classification à la volée.
    const assessment = assessContentQuality({
      title: row.title,
      body: row.content_clean || row.content_excerpt || '',
    });
    incomplete = assessment.excludedFromQualification;
    if (incomplete) {
      incompleteReasons = assessment.reasons.map(
        (reason) => `${assessment.status}:${reason}`,
      );
    }
  }

  const advertisementRecord = asRecord(readPath(row.metadata, ['advertisement']));
  let advertisement = advertisementRecord?.isAdvertisement === true;
  let advertisementReasons = Array.isArray(advertisementRecord?.matches)
    ? (advertisementRecord?.matches as unknown[]).filter(
        (match): match is string => typeof match === 'string',
      )
    : [];
  if (advertisementReasons.length === 0 && !advertisementRecord) {
    const detected = detectAdvertisement(
      row.title,
      row.content_clean || row.content_excerpt || '',
    );
    advertisement = detected.isAdvertisement;
    advertisementReasons = detected.matches;
  }

  const duplicateRecord = asRecord(readPath(row.metadata, ['duplicate']));
  const nearDuplicate = duplicateRecord?.status === 'SUSPECTED';
  const nearDuplicateMethod =
    typeof duplicateRecord?.method === 'string' ? duplicateRecord.method : null;

  const qualificationRecord = asRecord(readPath(row.metadata, ['qualification']));
  const qualificationFailed = qualificationRecord?.status === 'FAILED';

  const outOfScope =
    Boolean(qualification) &&
    (qualification!.decision === 'EXCLUDE' ||
      qualification!.geo_decision === 'OUT_OF_SCOPE');
  const outOfScopeReasons: string[] = [];
  if (outOfScope) {
    const reasons = Array.isArray(qualification!.reasons)
      ? qualification!.reasons
      : [];
    for (const reason of reasons) {
      const record = asRecord(reason);
      if (typeof record?.code === 'string') outOfScopeReasons.push(record.code);
    }
    if (outOfScopeReasons.length === 0) outOfScopeReasons.push('OUT_OF_SCOPE');
  }

  return {
    incomplete,
    incompleteReasons,
    advertisement,
    advertisementReasons,
    nearDuplicate,
    nearDuplicateMethod,
    outOfScope,
    outOfScopeReasons,
    processingFailed: row.processing_status === 'FAILED',
    qualificationFailed,
  };
}

export function computeNoise(input: NoiseInput): NoiseResult {
  const planQuestions = new Map(input.plans.map((plan) => [plan.id, plan.question]));
  const buckets = new Map<string, MutableBucket>();
  const reasonCounts = new Map<string, NoiseReasonCount>();
  const qualificationByItem = new Map(
    input.qualifications.map((row) => [row.processed_item_id, row]),
  );

  const bucketKey = (planId: string | null) => planId ?? '__unassigned__';
  const bucketFor = (planId: string | null): MutableBucket => {
    const key = bucketKey(planId);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        plan_id: planId,
        plan_question: planId ? planQuestions.get(planId) ?? null : null,
        raw_items: 0,
        exact_duplicates: 0,
        processed_total: 0,
        processed_done: 0,
        processed_skipped: 0,
        processed_failed: 0,
        noiseIds: new Set(),
        near_duplicates: 0,
        incomplete: 0,
        advertisements: 0,
        out_of_scope: 0,
        processing_failures: 0,
        qualification_failures: 0,
      };
      buckets.set(key, bucket);
    }
    return bucket;
  };

  const addReason = (
    code: string,
    category: NoiseReasonCount['category'],
  ) => {
    const key = `${category}:${code}`;
    const current = reasonCounts.get(key);
    if (current) current.count += 1;
    else reasonCounts.set(key, { code, category, count: 1 });
  };

  // 1. Documents vus et doublons exacts.
  for (const raw of input.rawItems) {
    bucketFor(raw.collection_plan_id).raw_items += 1;
  }

  for (const job of input.jobs) {
    const bucket = bucketFor(job.collection_plan_id);
    const duplicates = jobLogNumber(job.logs, 'duplicates');
    bucket.exact_duplicates += duplicates;
    for (let index = 0; index < duplicates; index++) {
      addReason('EXACT_HASH_DUPLICATE', 'exact_duplicates');
    }
    for (const reason of jobLogReasons(job.logs)) {
      addReason(reason, 'exact_duplicates');
    }
  }

  // 2. Signaux par document traité.
  for (const row of input.processed) {
    const bucket = bucketFor(row.collection_plan_id);
    const qualification = qualificationByItem.get(row.id);
    const signals = extractSignals(row, qualification);

    bucket.processed_total += 1;
    if (row.processing_status === 'DONE') bucket.processed_done += 1;
    else if (row.processing_status === 'SKIPPED') bucket.processed_skipped += 1;
    else if (row.processing_status === 'FAILED') bucket.processed_failed += 1;

    if (signals.processingFailed) {
      bucket.processing_failures += 1;
      addReason('PROCESSING_FAILED', 'technical');
    }
    if (signals.qualificationFailed) {
      bucket.qualification_failures += 1;
      addReason('QUALIFICATION_FAILED', 'technical');
    }

    if (signals.nearDuplicate) {
      bucket.near_duplicates += 1;
      bucket.noiseIds.add(row.id);
      addReason(
        signals.nearDuplicateMethod
          ? `NEAR_DUPLICATE:${signals.nearDuplicateMethod}`
          : 'NEAR_DUPLICATE',
        'near_duplicates',
      );
    }
    if (signals.incomplete) {
      bucket.incomplete += 1;
      bucket.noiseIds.add(row.id);
      for (const reason of signals.incompleteReasons) {
        addReason(reason, 'incomplete');
      }
    }
    if (signals.advertisement) {
      bucket.advertisements += 1;
      bucket.noiseIds.add(row.id);
      for (const reason of signals.advertisementReasons) {
        addReason(`ADVERTISEMENT:${reason}`, 'advertisements');
      }
      if (signals.advertisementReasons.length === 0) {
        addReason('ADVERTISEMENT', 'advertisements');
      }
    }
    if (signals.outOfScope) {
      bucket.out_of_scope += 1;
      bucket.noiseIds.add(row.id);
      for (const reason of signals.outOfScopeReasons) {
        addReason(reason, 'out_of_scope');
      }
    }
  }

  const toBucket = (bucket: MutableBucket): NoiseBucket => {
    const documentsSeen = bucket.raw_items + bucket.exact_duplicates;
    const noiseTotal = bucket.noiseIds.size + bucket.exact_duplicates;
    const technicalTotal =
      bucket.processing_failures + bucket.qualification_failures;
    return {
      plan_id: bucket.plan_id,
      plan_question: bucket.plan_question,
      documents_seen: documentsSeen,
      raw_items: bucket.raw_items,
      exact_duplicates: bucket.exact_duplicates,
      processed: {
        total: bucket.processed_total,
        done: bucket.processed_done,
        skipped: bucket.processed_skipped,
        failed: bucket.processed_failed,
      },
      noise: {
        total: noiseTotal,
        rate: rate(noiseTotal, documentsSeen),
        by_category: {
          exact_duplicates: bucket.exact_duplicates,
          near_duplicates: bucket.near_duplicates,
          incomplete: bucket.incomplete,
          advertisements: bucket.advertisements,
          out_of_scope: bucket.out_of_scope,
        },
      },
      technical: {
        processing_failures: bucket.processing_failures,
        qualification_failures: bucket.qualification_failures,
        rate: rate(technicalTotal, bucket.processed_total),
      },
    };
  };

  const all = Array.from(buckets.values());
  const aggregate = all.reduce<MutableBucket>(
    (accumulator, bucket) => {
      accumulator.raw_items += bucket.raw_items;
      accumulator.exact_duplicates += bucket.exact_duplicates;
      accumulator.processed_total += bucket.processed_total;
      accumulator.processed_done += bucket.processed_done;
      accumulator.processed_skipped += bucket.processed_skipped;
      accumulator.processed_failed += bucket.processed_failed;
      for (const id of bucket.noiseIds) accumulator.noiseIds.add(id);
      accumulator.near_duplicates += bucket.near_duplicates;
      accumulator.incomplete += bucket.incomplete;
      accumulator.advertisements += bucket.advertisements;
      accumulator.out_of_scope += bucket.out_of_scope;
      accumulator.processing_failures += bucket.processing_failures;
      accumulator.qualification_failures += bucket.qualification_failures;
      return accumulator;
    },
    {
      plan_id: null,
      plan_question: null,
      raw_items: 0,
      exact_duplicates: 0,
      processed_total: 0,
      processed_done: 0,
      processed_skipped: 0,
      processed_failed: 0,
      noiseIds: new Set<string>(),
      near_duplicates: 0,
      incomplete: 0,
      advertisements: 0,
      out_of_scope: 0,
      processing_failures: 0,
      qualification_failures: 0,
    },
  );

  const global = toBucket(aggregate);
  const byPlan = all
    .map(toBucket)
    .sort((a, b) => {
      if (a.plan_id === null) return 1;
      if (b.plan_id === null) return -1;
      return a.plan_id.localeCompare(b.plan_id);
    });

  return {
    scope: {
      project_id: input.projectId,
      plan_id: input.planId ?? null,
      from: input.from ?? null,
      to: input.to ?? null,
    },
    documents_seen: global.documents_seen,
    raw_items: global.raw_items,
    exact_duplicates: global.exact_duplicates,
    processed: global.processed,
    noise: global.noise,
    technical: global.technical,
    reasons: Array.from(reasonCounts.values())
      .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
      .slice(0, 100),
    by_plan: byPlan,
    methodology: {
      version: NOISE_METHODOLOGY_VERSION,
      formula: NOISE_METHODOLOGY,
    },
    generated_at: new Date().toISOString(),
  };
}

function rate(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 10000) / 10000;
}
