import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  groupIndependentDocuments,
  INDEPENDENCE_VERSION,
} from '../common/independence';
import { CRAAP_GAMMA, CRAAP_MAX, CRAAP_MIN, craapScoresByDocument, mean } from '../common/craap-weight';
import { robustZScore, RobustZ, shareGrowth } from '../common/temporal-stats';

export const SIGNAL_METHOD_VERSION = `${INDEPENDENCE_VERSION}+corpus-share-v1+craap-quality-v2`;

export interface WeakSignalCandidate {
  name: string;
  entityType: 'ENTITY' | 'TOPIC';
  currentCount: number;
  previousCount: number;
  /** Variation relative de fréquence entre fenêtres, en %. null si la période
   * de référence est à zéro (nouvelle apparition : aucun taux calculable,
   * jamais de valeur infinie). */
  growthRate: number | null;
  sourceCount: number;
  sourceNames: string[];
  firstSeenDays: number;
  mentionCount: number;
  /** Score heuristique de détection [0,1]. Ce n'est PAS une probabilité. */
  score: number;
  subScores: {
    novelty: number;
    growth: number;
    crossSource: number;
    frequency: number;
  };
  /** Métriques temporelles normalisées (Mission 1 — Lot 1).
   * Les fréquences sont des mentions par jour observé, jamais des volumes
   * bruts comparés entre fenêtres de durées différentes. */
  temporal: {
    windowDays: number;
    referenceDays: number;
    currentStart: string;
    previousStart: string;
    previousEnd: string;
    now: string;
    currentFrequencyPerDay: number;
    previousFrequencyPerDay: number;
    absoluteVariationPerDay: number;
    growthRatePercent: number | null;
    referenceZero: boolean;
    corpusDocumentsCurrent: number;
    corpusDocumentsPrevious: number;
    dataLimitations: string[];
  };
  /** Traçabilité des dates utilisées (Mission 1 — Lot 2). La date de
   * publication réelle est préférée ; le repli (enrichissement) est toujours
   * identifié, jamais mélangé silencieusement. */
  dateProvenance: {
    basis: 'published_at' | 'enriched_at';
    publishedAtCount: number;
    fallbackCount: number;
    fallbackRatio: number;
    lateCollectedCount: number;
  };
  /** Indépendance des sources (Mission 1 — Lot 3). Un contenu recopié ou
   * syndiqué ne compte jamais comme une corroboration indépendante. Les
   * documents originaux ne sont jamais supprimés : seuls les compteurs de
   * corroboration sont corrigés. */
  sourceIndependence: {
    level: 'CONFIRMED' | 'PROBABLE' | 'UNKNOWN';
    distinctDomains: number;
    domains: string[];
    canonicalUrls: number;
    contentClusters: number;
    duplicateGroups: number;
    duplicatedDocuments: number;
    /** Documents confirmés indépendants : un par cluster de contenu distinct
     * disposant d'une provenance exploitable (domaine ou empreinte).
     * Les documents de provenance inconnue ne sont jamais comptés ici. */
    independentDocuments: number;
    /** Documents récents sans domaine ni empreinte exploitable : affichés
     * séparément, jamais convertis en corroboration confirmée. */
    unknownProvenanceDocuments: number;
  };
  /** Cycle de vie du signal (Mission 1 — Lot 4). Un événement ponctuel n'est
   * jamais qualifié automatiquement de tendance durable. */
  lifecycle: {
    state:
      | 'NEW_APPEARANCE'
      | 'ONE_OFF_EVENT'
      | 'EMERGING_SIGNAL'
      | 'PERSISTENT_TREND';
    activeDaysCurrent: number;
    activeWeeksCurrent: number;
    activeWeeksPrevious: number;
    recurrencePrevious: boolean;
    persistenceRatio: number;
    rationale: string;
  };
  /** Part de corpus (lot 2) : seule base du sous-score de croissance. */
  corpusShare: {
    current: number | null;
    previous: number | null;
    growth: number | null;
    /** Informatif, hors score : dernière semaine comparée aux précédentes. */
    robustZ: RobustZ;
  };
  /** Documents ayant contribué à la détection, avec leur fenêtre. */
  documents: { processedItemId: string; window: 'CURRENT' | 'REFERENCE' | 'HISTORY' }[];
  /** Ancien calcul conservé pour comparaison avec la version courante. */
  legacy: { crossSource: number; score: number };
  /** Identifiants d'hypothèses réellement liés via EnrichedItem.hypothesis_id.
   * Vide quand aucun lien n'existe : rien n'est jamais inventé. */
  hypothesisIds: string[];
}

/** Paramètres de détection configurables par l'appelant (défauts métier
 * centralisés ici, pas de constantes éparses dans le service). */
export interface WeakSignalDetectOptions {
  /** Fenêtre récente, en jours. Défaut 14. */
  windowDays?: number;
  /** Fenêtre de référence précédant la fenêtre récente, en jours.
   * Défaut : égal à windowDays (fenêtres comparables). */
  referenceDays?: number;
  /** Historique total chargé pour la nouveauté/persistance, en jours. Défaut 90. */
  lookbackDays?: number;
  /** Horloge injectable pour les tests. Défaut : date système. */
  now?: Date;
}

export const WEAK_SIGNAL_DEFAULTS = {
  windowDays: 14,
  lookbackDays: 90,
  /** Seuil de sélection inchangé (comportement historique conservé). */
  scoreThreshold: 0.3,
} as const;

/** Normalise un texte pour empreinte de contenu : minuscules, accents
 * retirés, ponctuation/espaces compressés. Déterministe, sans dépendance. */
export function normalizeContentFingerprintText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Empreinte d'un document : titre + début d'extrait normalisés. Deux
 * reprises du même communiqué donnent la même empreinte même sur des
 * domaines différents ; deux articles originaux distincts divergent. */
export function contentFingerprint(title: string | null, excerpt: string | null): string {
  const t = normalizeContentFingerprintText(title ?? '');
  const e = normalizeContentFingerprintText((excerpt ?? '').slice(0, 600));
  return `${t}|${e}`;
}

/** Domaine d'un document : hostname de l'URL article/source, sinon null. */
export function documentDomain(
  articleUrl: string | null,
  sourceUrl: string | null,
): string | null {
  for (const raw of [articleUrl, sourceUrl]) {
    if (!raw) continue;
    try {
      const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
      if (host) return host;
    } catch {
      // URL non parsable : on tente la suivante, puis null (inconnue).
    }
  }
  return null;
}

/** URL canonique approchée : schéma+host+chemin sans paramètres de suivi. */
export function canonicalDocumentUrl(
  articleUrl: string | null,
  sourceUrl: string | null,
): string | null {
  for (const raw of [articleUrl, sourceUrl]) {
    if (!raw) continue;
    try {
      const u = new URL(raw);
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      const path = u.pathname.replace(/\/+$/, '') || '/';
      return `${u.protocol.toLowerCase()}//${host}${path}`;
    } catch {
      // ignore, tente la suivante
    }
  }
  return null;
}

@Injectable()
export class WeakSignalService {
  private readonly logger = new Logger(WeakSignalService.name);
  constructor(private prisma: PrismaService) {}

  async detectWeakSignals(
    projectId: string,
    options: WeakSignalDetectOptions = {},
  ): Promise<WeakSignalCandidate[]> {
    const now = options.now ?? new Date();
    const windowDays = options.windowDays ?? WEAK_SIGNAL_DEFAULTS.windowDays;
    const referenceDays = options.referenceDays ?? windowDays;
    const lookbackDays = options.lookbackDays ?? WEAK_SIGNAL_DEFAULTS.lookbackDays;
    const dayMs = 24 * 60 * 60 * 1000;
    // Fenêtres comparables : la référence précède immédiatement la fenêtre
    // récente et a la même durée par défaut. Comparer des volumes bruts sur
    // des durées différentes (ex. 14 j vs 46 j) conclurait à tort à un recul
    // quand la fréquence quotidienne augmente : on compare des fréquences.
    const currentStart = new Date(now.getTime() - windowDays * dayMs);
    const previousEnd = new Date(now.getTime() - windowDays * dayMs);
    const previousStart = new Date(previousEnd.getTime() - referenceDays * dayMs);
    const lookbackStart = new Date(now.getTime() - lookbackDays * dayMs);

    const loadedItems = await this.prisma.enrichedItem.findMany({
      where: { project_id: projectId, enriched_at: { gte: lookbackStart, lte: now } },
    });

    // Filtre CRAAP : un document évalué sous le seuil n'alimente aucun signal.
    // Un document non évalué est conservé (aucun score inventé).
    const craap = await craapScoresByDocument(
      this.prisma,
      projectId,
      loadedItems.map((i) => i.processed_item_id),
    );
    const enrichedItems = loadedItems.filter(
      (i) => (craap.get(i.processed_item_id) ?? CRAAP_MIN) >= CRAAP_MIN,
    );

    const allItemIds = enrichedItems.map(i => i.processed_item_id);
    const processedItems = allItemIds.length
      ? await this.prisma.processedItem.findMany({
          where: { id: { in: allItemIds } },
          select: {
            id: true,
            source_name: true,
            published_at: true,
            processed_at: true,
            source_url: true,
            article_url: true,
            title: true,
            content_excerpt: true,
            content_clean: true,
          },
        })
      : [];
    const itemSource = new Map(processedItems.map(p => [p.id, p.source_name]));
    const itemDates = new Map(
      processedItems.map((p) => {
        const sourceUrl = p.source_url ?? null;
        const articleUrl = p.article_url ?? null;
        const title = p.title ?? null;
        const contentExcerpt = p.content_excerpt ?? null;
        return [
          p.id,
          {
            publishedAt: p.published_at ? new Date(p.published_at) : null,
            processedAt: p.processed_at ? new Date(p.processed_at) : null,
            sourceUrl,
            articleUrl,
            title,
            contentExcerpt,
            content: p.content_clean || contentExcerpt,
            sourceName: p.source_name ?? null,
            domain: documentDomain(articleUrl, sourceUrl),
            canonicalUrl: canonicalDocumentUrl(articleUrl, sourceUrl),
            fingerprint: contentFingerprint(title, contentExcerpt),
          },
        ] as const;
      }),
    );

    // Résolution de la date de référence d'un document (Lot 2) :
    //  1. published_at si valide et non future (> now toléré à 1 jour) ;
    //  2. sinon enriched_at, explicitement identifié comme repli.
    // Un document ancien publié il y a longtemps mais enrichi récemment est
    // donc compté à sa date de publication, pas à sa date de collecte.
    const resolveReferenceDate = (
      processedId: string,
      enrichedAt: Date,
    ): { date: Date; basis: 'published_at' | 'enriched_at' } => {
      const pub = itemDates.get(processedId)?.publishedAt;
      if (pub) {
        const pubMs = pub.getTime();
        if (!Number.isNaN(pubMs) && pubMs <= now.getTime() + dayMs) {
          return { date: pub, basis: 'published_at' };
        }
      }
      return { date: enrichedAt, basis: 'enriched_at' };
    };

    type EntityAccum = {
      name: string;
      type: 'ENTITY' | 'TOPIC';
      current: number;
      previous: number;
      firstSeen: Date;
      sources: Set<string>;
      // P0.2 — identifiants réels des ProcessedItem, jamais des timestamps.
      allItemIds: Set<string>;
      windows: Map<string, 'CURRENT' | 'REFERENCE' | 'HISTORY'>;
      publishedAtCount: number;
      fallbackCount: number;
      lateCollectedCount: number;
      domains: Set<string>;
      canonicalUrls: Set<string>;
      fingerprints: Map<string, Set<string>>;
      unknownProvenanceCount: number;
      activeDaysCurrent: Set<string>;
      activeWeeksCurrent: Set<number>;
      activeWeeksPrevious: Set<number>;
      hypothesisIds: Set<string>;
    };
    const entityData = new Map<string, EntityAccum>();

    const track = (
      name: string,
      type: 'ENTITY' | 'TOPIC',
      refDate: Date,
      basis: 'published_at' | 'enriched_at',
      processedId: string,
      hypothesisId: string | null,
    ) => {
      // Le type fait partie de la clé : un même libellé TOPIC et ENTITY ne
      // fusionne pas et chaque signal garde son vrai type.
      const key = `${type}:${name}`;
      if (!entityData.has(key)) {
        entityData.set(key, {
          name,
          type,
          current: 0,
          previous: 0,
          firstSeen: refDate,
          sources: new Set(),
          allItemIds: new Set(),
          windows: new Map(),
          publishedAtCount: 0,
          fallbackCount: 0,
          lateCollectedCount: 0,
          domains: new Set(),
          canonicalUrls: new Set(),
          fingerprints: new Map(),
          unknownProvenanceCount: 0,
          activeDaysCurrent: new Set(),
          activeWeeksCurrent: new Set(),
          activeWeeksPrevious: new Set(),
          hypothesisIds: new Set(),
        });
      }
      const d = entityData.get(key)!;
      const ts = refDate.getTime();
      if (ts >= currentStart.getTime() && ts <= now.getTime()) d.current++;
      else if (ts >= previousStart.getTime() && ts <= previousEnd.getTime()) d.previous++;
      if (ts < d.firstSeen.getTime()) d.firstSeen = refDate;
      if (basis === 'published_at') d.publishedAtCount++;
      else d.fallbackCount++;
      // Document ancien (publié avant la fenêtre récente) enrichi/collecté
      // récemment : il ne doit pas créer une fausse nouveauté récente.
      const pub = itemDates.get(processedId)?.publishedAt;
      if (
        pub &&
        !Number.isNaN(pub.getTime()) &&
        pub.getTime() < currentStart.getTime() &&
        ts >= currentStart.getTime()
      ) {
        d.lateCollectedCount++;
      }
      const src = itemSource.get(processedId);
      if (src) d.sources.add(src);
      d.allItemIds.add(processedId);
      d.windows.set(
        processedId,
        ts >= currentStart.getTime() && ts <= now.getTime()
          ? 'CURRENT'
          : ts >= previousStart.getTime() && ts <= previousEnd.getTime()
            ? 'REFERENCE'
            : 'HISTORY',
      );
      if (hypothesisId) d.hypothesisIds.add(hypothesisId);
      // Persistance (Lot 4) : jours/semaines actifs distincts par fenêtre,
      // sur la date de référence résolue (publication ou repli tracé).
      const dayKey = refDate.toISOString().slice(0, 10);
      const weekKey = Math.floor(refDate.getTime() / (7 * 24 * 60 * 60 * 1000));
      if (ts >= currentStart.getTime() && ts <= now.getTime()) {
        d.activeDaysCurrent.add(dayKey);
        d.activeWeeksCurrent.add(weekKey);
      } else if (
        ts >= previousStart.getTime() &&
        ts <= previousEnd.getTime()
      ) {
        d.activeWeeksPrevious.add(weekKey);
      }
      // Indépendance (Lot 3) : seules les mentions de la fenêtre récente
      // fondent la corroboration courante. Un même contenu (empreinte)
      // publié sur plusieurs domaines = un seul cluster, jamais plusieurs
      // corroborations indépendantes. Aucun document n'est supprimé.
      const inCurrent =
        ts >= currentStart.getTime() && ts <= now.getTime();
      if (inCurrent) {
        const meta = itemDates.get(processedId);
        const fp = meta?.fingerprint ?? '';
        const hasText = fp.replace('|', '').trim().length > 0;
        if (meta?.domain) d.domains.add(meta.domain);
        if (meta?.canonicalUrl) d.canonicalUrls.add(meta.canonicalUrl);
        if (hasText) {
          const bucket = d.fingerprints.get(fp) ?? new Set<string>();
          bucket.add(processedId);
          d.fingerprints.set(fp, bucket);
        }
        if (!meta?.domain && !meta?.canonicalUrl && !hasText) {
          d.unknownProvenanceCount++;
        }
      }
    };

    const corpusCurrentIds = new Set<string>();
    const corpusPreviousIds = new Set<string>();

    for (const item of enrichedItems) {
      const enrichedAt = new Date(item.enriched_at);
      const { date: refDate, basis } = resolveReferenceDate(
        item.processed_item_id,
        enrichedAt,
      );
      const tsMs = refDate.getTime();
      if (!Number.isNaN(tsMs)) {
        if (tsMs >= currentStart.getTime() && tsMs <= now.getTime()) {
          corpusCurrentIds.add(item.processed_item_id);
        } else if (tsMs >= previousStart.getTime() && tsMs <= previousEnd.getTime()) {
          corpusPreviousIds.add(item.processed_item_id);
        }
      }
      const hypothesisId =
        typeof (item as any).hypothesis_id === 'string'
          ? (item as any).hypothesis_id
          : null;
      if (Array.isArray(item.topics)) {
        for (const t of item.topics as string[]) track(t, 'TOPIC', refDate, basis, item.processed_item_id, hypothesisId);
      }
      if (Array.isArray(item.entities)) {
        for (const e of item.entities as string[]) track(e, 'ENTITY', refDate, basis, item.processed_item_id, hypothesisId);
      }
    }

    const nowMs = now.getTime();

    const weekMs = 7 * dayMs;
    const weeklyCorpus = Array.from(
      { length: Math.floor(lookbackDays / 7) },
      () => new Set<string>(),
    );
    for (const item of enrichedItems) {
      const { date } = resolveReferenceDate(item.processed_item_id, new Date(item.enriched_at));
      const week = Math.floor((nowMs - date.getTime()) / weekMs);
      weeklyCorpus[Math.max(0, week)]?.add(item.processed_item_id);
    }

    const candidates: WeakSignalCandidate[] = [];

    for (const [, data] of entityData.entries()) {
      const name = data.name;
      const currentCount = data.current;
      const previousCount = data.previous;
      // Normalisation temporelle : fréquences journalières sur les jours
      // observés de chaque fenêtre, puis variation relative des fréquences.
      //   frequence = mentions / jours_observes
      //   variation_relative = (frequence_recente - frequence_reference)
      //                        / frequence_reference * 100
      const currentFrequencyPerDay = currentCount / windowDays;
      const previousFrequencyPerDay = previousCount / referenceDays;
      const referenceZero = previousFrequencyPerDay === 0;
      const growthRatePercent = referenceZero
        ? null
        : ((currentFrequencyPerDay - previousFrequencyPerDay) /
            previousFrequencyPerDay) *
          100;
      const sourceCount = data.sources.size;
      // Lot 3 — clusters de contenu distincts sur la fenêtre récente.
      const fingerprintClusters = [...data.fingerprints.values()].filter(
        (s) => s.size > 0,
      );
      const duplicateGroups = fingerprintClusters.filter(
        (s) => s.size > 1,
      ).length;
      const duplicatedDocuments = fingerprintClusters
        .filter((s) => s.size > 1)
        .reduce((acc, s) => acc + (s.size - 1), 0);
      // Lot 2 — croissance de la part de corpus, en documents distincts.
      const idsIn = (window: string) =>
        [...data.windows].filter(([, w]) => w === window).map(([id]) => id);
      const currentDocs = idsIn('CURRENT').length;
      const previousDocs = idsIn('REFERENCE').length;
      const growthRate = shareGrowth(
        currentDocs,
        corpusCurrentIds.size,
        previousDocs,
        corpusPreviousIds.size,
      );
      // Semaines complètes glissantes (0 = la plus récente) ; les semaines
      // sans collecte sont ignorées, pas comptées comme des zéros.
      const weeklyShares = weeklyCorpus.map((corpus) =>
        corpus.size
          ? [...corpus].filter((id) => data.windows.has(id)).length / corpus.size
          : null,
      );
      const robustZ: RobustZ =
        weeklyShares[0] === null || weeklyShares[0] === undefined
          ? { value: null, reason: 'INSUFFICIENT_HISTORY' }
          : robustZScore(
              weeklyShares[0],
              weeklyShares.slice(1).filter((v): v is number => v !== null),
            );
      // Règle unique d'indépendance (common/independence) sur les documents
      // de la fenêtre récente.
      const currentIds = [...data.windows]
        .filter(([, window]) => window === 'CURRENT')
        .map(([id]) => id);
      const independence = groupIndependentDocuments(
        currentIds.map((id) => ({ id, ...itemDates.get(id) })),
      );
      const independentDocuments = independence.groupCount;
      const unknownProvenanceDocuments = independence.unknownIds.length;
      const distinctDomains = data.domains.size;
      const independenceLevel: 'CONFIRMED' | 'PROBABLE' | 'UNKNOWN' =
        independentDocuments >= 2 && distinctDomains >= 2
          ? 'CONFIRMED'
          : independentDocuments >= 1
            ? 'PROBABLE'
            : 'UNKNOWN';
      const crossSourceScore = Math.min(1, independentDocuments / 5);
      // Ancien calcul (contenus distincts, même éditeur compris).
      const clusteredDocuments = fingerprintClusters.reduce(
        (acc, c) => acc + c.size,
        0,
      );
      const legacyCrossSource = Math.min(
        1,
        (fingerprintClusters.length +
          Math.max(0, currentCount - clusteredDocuments - data.unknownProvenanceCount)) /
          5,
      );
      const firstSeenMs = data.firstSeen.getTime();
      const firstSeenDays = Math.round((nowMs - firstSeenMs) / (24 * 60 * 60 * 1000));
      const mentionCount = data.allItemIds.size;
      // P0.2 — le type vient de la donnée réelle (topics vs entities).
      const entityType = data.type;

      // Lot 4 — classification du cycle de vie, règles déterministes :
      //  - référence à zéro et apparition récente : NEW_APPEARANCE ;
      //  - mentions concentrées sur 1-2 jours sans récurrence : ONE_OFF_EVENT ;
      //  - croissance de fréquence avec présence sur >= 2 semaines :
      //    EMERGING_SIGNAL ;
      //  - présence mesurée des deux côtés (>= 2 semaines distinctes en
      //    référence, >= 3 mentions de référence, >= 2 semaines récentes) :
      //    PERSISTENT_TREND. Une seule mention ancienne ne suffit jamais.
      //  - sinon : EMERGING_SIGNAL si croissance, ONE_OFF_EVENT sinon.
      const activeDaysCurrent = data.activeDaysCurrent.size;
      const activeWeeksCurrent = data.activeWeeksCurrent.size;
      const activeWeeksPrevious = data.activeWeeksPrevious.size;
      const recurrencePrevious = previousCount > 0;
      const persistentBothSides =
        activeWeeksPrevious >= 2 &&
        previousCount >= 3 &&
        activeWeeksCurrent >= 2;
      const persistenceRatio =
        windowDays > 0
          ? Math.round((activeDaysCurrent / windowDays) * 100) / 100
          : 0;
      let lifecycleState:
        | 'NEW_APPEARANCE'
        | 'ONE_OFF_EVENT'
        | 'EMERGING_SIGNAL'
        | 'PERSISTENT_TREND';
      let lifecycleRationale: string;
      // La concentration ponctuelle prime sur la nouveauté : une apparition
      // sur un seul jour sans récurrence est un événement, pas une émergence.
      if (activeDaysCurrent <= 2 && !recurrencePrevious) {
        lifecycleState = 'ONE_OFF_EVENT';
        lifecycleRationale =
          'Mentions concentrées sur un à deux jours sans récurrence en référence : événement ponctuel, non qualifié de tendance durable.';
      } else if (referenceZero && firstSeenDays <= windowDays) {
        lifecycleState = 'NEW_APPEARANCE';
        lifecycleRationale =
          'Aucune mention sur la période de référence et première apparition dans la fenêtre récente : nouvelle apparition potentielle, à corroborer avant de conclure.';
      } else if (persistentBothSides) {
        lifecycleState = 'PERSISTENT_TREND';
        lifecycleRationale =
          'Présence mesurée sur les deux périodes (au moins deux semaines distinctes en référence avec au moins trois mentions, et au moins deux semaines en fenêtre récente) : tendance persistante.';
      } else if (
        growthRate !== null &&
        growthRate > 0 &&
        activeWeeksCurrent >= 2
      ) {
        lifecycleState = 'EMERGING_SIGNAL';
        lifecycleRationale =
          'Fréquence quotidienne en hausse et présence sur au moins deux semaines distinctes : signal émergent.';
      } else if (growthRate !== null && growthRate > 0) {
        lifecycleState = 'EMERGING_SIGNAL';
        lifecycleRationale =
          'Fréquence quotidienne en hausse sur la fenêtre récente : signal émergent à surveiller et à corroborer.';
      } else {
        lifecycleState = 'ONE_OFF_EVENT';
        lifecycleRationale =
          "Aucune croissance de fréquence établie ni persistance multi-semaines : événement ponctuel jusqu'à preuve contraire.";
      }

      if (currentCount < 1) continue;

      const noveltyScore = Math.min(1, Math.max(0, 1 - firstSeenDays / lookbackDays));
      // Croissance indéfinie si la référence est nulle : la composante vaut 0
      // (inconnue, jamais inventée) et le signal est classé « nouvelle
      // apparition » dans les métriques temporelles. Pondérations inchangées.
      const growthScore =
        growthRate === null
          ? 0
          : Math.min(1, Math.max(0, growthRate / 5));
      // Ancienne croissance (mentions par jour), pour la comparaison.
      const legacyGrowthScore =
        growthRatePercent === null
          ? 0
          : Math.min(1, Math.max(0, growthRatePercent / 100 / 5));
      // Échelle historique « 10 mentions » rapportée à la fenêtre configurée :
      // identique à l'ancien calcul pour la fenêtre par défaut de 14 jours.
      const frequencyScore = Math.min(
        1,
        currentCount / (10 * (windowDays / WEAK_SIGNAL_DEFAULTS.windowDays)),
      );

      const rawScore = noveltyScore * 0.3 + growthScore * 0.3 + crossSourceScore * 0.25 + frequencyScore * 0.15;
      // Pondération qualité : S × (CRAAP moyen / 2)^1,5, si au moins un document est évalué.
      const meanCraap = mean(
        currentIds.map((id) => craap.get(id)).filter((v): v is number => v !== undefined),
      );
      const score = meanCraap === null ? rawScore : rawScore * Math.pow(meanCraap / CRAAP_MAX, CRAAP_GAMMA);
      const legacyScore =
        score +
        (legacyCrossSource - crossSourceScore) * 0.25 +
        (legacyGrowthScore - growthScore) * 0.3;

      if (score >= WEAK_SIGNAL_DEFAULTS.scoreThreshold) {
        const dataLimitations: string[] = [];
        if (meanCraap !== null) {
          dataLimitations.push(
            `Score pondéré par la qualité CRAAP (moyenne ${meanCraap.toFixed(2)}/${CRAAP_MAX}, brut ${rawScore.toFixed(2)}).`,
          );
        }
        if (growthRate === null && previousCount > 0) {
          dataLimitations.push(
            `Croissance non calculable : corpus insuffisant (${corpusCurrentIds.size} document(s) récents, ${corpusPreviousIds.size} en référence).`,
          );
        }
        if (robustZ.reason === 'MAD_ZERO') {
          dataLimitations.push('Z robuste indéfini : dispersion historique nulle (MAD = 0).');
        }
        if (robustZ.reason === 'INSUFFICIENT_HISTORY') {
          dataLimitations.push('Z robuste indisponible : moins de 6 semaines de référence.');
        }
        if (corpusPreviousIds.size === 0) {
          dataLimitations.push('Historique trop court : la nouveauté est peu fiable.');
        }
        if (referenceZero) {
          dataLimitations.push(
            'Aucune mention sur la période de référence : variation relative non calculable, nouvelle apparition potentielle à confirmer par des preuves supplémentaires.',
          );
        }
        if (corpusPreviousIds.size === 0) {
          dataLimitations.push(
            'Aucun document du corpus sur la période de référence : la comparaison temporelle est non concluante.',
          );
        }
        if (corpusCurrentIds.size < 5) {
          dataLimitations.push(
            `Corpus récent faible (${corpusCurrentIds.size} document(s) sur la fenêtre) : détection indicative, à corroborer.`,
          );
        }
        if (data.fallbackCount > 0) {
          dataLimitations.push(
            `${data.fallbackCount} mention(s) datée(s) par la date d'enrichissement (date de publication absente ou invalide), identifiées comme repli.`,
          );
        }
        if (duplicateGroups > 0) {
          dataLimitations.push(
            `${duplicateGroups} groupe(s) de reprises du même contenu détecté(s) (${duplicatedDocuments} document(s) en double) : comptés comme une seule corroboration, documents conservés.`,
          );
        }
        if (unknownProvenanceDocuments > 0 && independenceLevel !== 'UNKNOWN') {
          dataLimitations.push(
            `${unknownProvenanceDocuments} document(s) récent(s) de provenance inconnue : exclus des corroborations indépendantes confirmées.`,
          );
        }
        if (independenceLevel === 'UNKNOWN') {
          dataLimitations.push(
            'Indépendance des sources inconnue : ni domaine ni empreinte de contenu exploitables sur la fenêtre récente.',
          );
        }
        if (lifecycleState === 'ONE_OFF_EVENT') {
          dataLimitations.push(
            'État ponctuel : mentions concentrées sans persistance établie — ne pas interpréter comme une tendance durable.',
          );
        }
        if (data.lateCollectedCount > 0) {
          dataLimitations.push(
            `${data.lateCollectedCount} document(s) ancien(s) collecté(s)/enrichi(s) récemment : comptés à leur date de publication, sans créer de fausse nouveauté.`,
          );
        }
        candidates.push({
          name,
          entityType,
          currentCount,
          previousCount,
          growthRate: growthRate === null ? null : Math.round(growthRate * 100),
          corpusShare: {
            current: corpusCurrentIds.size ? currentDocs / corpusCurrentIds.size : null,
            previous: corpusPreviousIds.size ? previousDocs / corpusPreviousIds.size : null,
            growth: growthRate,
            robustZ,
          },
          sourceCount,
          sourceNames: [...data.sources],
          firstSeenDays,
          mentionCount,
          score: Math.round(score * 100) / 100,
          subScores: {
            novelty: Math.round(noveltyScore * 100) / 100,
            growth: Math.round(growthScore * 100) / 100,
            crossSource: Math.round(crossSourceScore * 100) / 100,
            frequency: Math.round(frequencyScore * 100) / 100,
          },
          temporal: {
            windowDays,
            referenceDays,
            currentStart: currentStart.toISOString(),
            previousStart: previousStart.toISOString(),
            previousEnd: previousEnd.toISOString(),
            now: now.toISOString(),
            currentFrequencyPerDay:
              Math.round(currentFrequencyPerDay * 10000) / 10000,
            previousFrequencyPerDay:
              Math.round(previousFrequencyPerDay * 10000) / 10000,
            absoluteVariationPerDay:
              Math.round(
                (currentFrequencyPerDay - previousFrequencyPerDay) * 10000,
              ) / 10000,
            growthRatePercent:
              growthRatePercent === null
                ? null
                : Math.round(growthRatePercent * 100) / 100,
            referenceZero,
            corpusDocumentsCurrent: corpusCurrentIds.size,
            corpusDocumentsPrevious: corpusPreviousIds.size,
            dataLimitations,
          },
          dateProvenance: {
            basis:
              data.publishedAtCount >= data.fallbackCount
                ? 'published_at'
                : 'enriched_at',
            publishedAtCount: data.publishedAtCount,
            fallbackCount: data.fallbackCount,
            fallbackRatio:
              data.publishedAtCount + data.fallbackCount > 0
                ? Math.round(
                    (data.fallbackCount /
                      (data.publishedAtCount + data.fallbackCount)) *
                      100,
                  ) /
                  100
                : 0,
            lateCollectedCount: data.lateCollectedCount,
          },
          sourceIndependence: {
            level: independenceLevel,
            distinctDomains,
            domains: [...data.domains].sort(),
            canonicalUrls: data.canonicalUrls.size,
            contentClusters: fingerprintClusters.length,
            duplicateGroups,
            duplicatedDocuments,
            independentDocuments,
            unknownProvenanceDocuments,
          },
          lifecycle: {
            state: lifecycleState,
            activeDaysCurrent,
            activeWeeksCurrent,
            activeWeeksPrevious,
            recurrencePrevious,
            persistenceRatio,
            rationale: lifecycleRationale,
          },
          hypothesisIds: [...data.hypothesisIds],
          documents: [...data.windows].map(([processedItemId, window]) => ({
            processedItemId,
            window,
          })),
          legacy: {
            crossSource: Math.round(legacyCrossSource * 100) / 100,
            score: Math.round(legacyScore * 100) / 100,
          },
        });
      }
    }

    let sorted = candidates.sort((a, b) => b.score - a.score);
    // Seuil adaptatif (percentile 85), seulement avec assez de candidats ;
    // le seuil historique reste le plancher.
    if (sorted.length >= 20) {
      const threshold = sorted[Math.floor(sorted.length * 0.15)].score;
      sorted = sorted.filter((c) => c.score >= threshold);
    }
    await this.persistWeakSignals(projectId, sorted);
    return sorted;
  }

  /**
   * P0.2 — persistance sans destruction d'historique.
   * Un signal existant (même projet, même nom, même type) est mis à jour ;
   * un nouveau est créé. Les signaux absents de la passe restent en base.
   * Relancer la détection ne crée aucun doublon.
   */
  private async persistWeakSignals(projectId: string, signals: WeakSignalCandidate[]) {
    const existing = await this.prisma.weakSignal.findMany({
      where: { project_id: projectId },
      orderBy: { created_at: 'desc' },
    });
    const existingByKey = new Map<string, any>();
    for (const row of existing) {
      const key = `${row.entity_type}:${row.entity_name}`;
      if (!existingByKey.has(key)) existingByKey.set(key, row);
    }

    // Signaux plus détectés : conservés avec leur dernier score, mais datés
    // comme périmés (ils ne déclenchent plus d'alerte).
    const detected = new Set(signals.map((s) => `${s.entityType}:${s.name}`));
    const staleIds = existing
      .filter((row) => !row.stale_since && row.method_version !== 'criticality-v1' && !detected.has(`${row.entity_type}:${row.entity_name}`))
      .map((row) => row.id);
    if (staleIds.length) {
      await this.prisma.weakSignal.updateMany({
        where: { project_id: projectId, id: { in: staleIds } },
        data: { stale_since: new Date() },
      });
    }

    // Création limitée aux 20 premiers ; tout signal existant est actualisé.
    for (const [rank, s] of signals.entries()) {
      const key = `${s.entityType}:${s.name}`;
      const current = existingByKey.get(key);
      const computedFirstSeen = new Date(
        Date.now() - s.firstSeenDays * 24 * 60 * 60 * 1000,
      );
      const data = {
        entity_type: s.entityType,
        score: s.score,
        novelty_score: s.subScores.novelty,
        growth_score: s.subScores.growth,
        cross_source_score: s.subScores.crossSource,
        frequency_score: s.subScores.frequency,
        explanation: this.buildExplanation(s),
        source_count: s.sourceCount,
        mention_count: s.mentionCount,
        last_seen_at: new Date(),
        independent_source_count: s.sourceIndependence.independentDocuments,
        legacy_score: s.legacy.score,
        method_version: SIGNAL_METHOD_VERSION,
        stale_since: null,
      };

      if (!current && rank >= 20) continue;
      let signalId: string;
      if (current) {
        signalId = current.id;
        await this.prisma.weakSignal.update({
          where: { id: current.id },
          data: {
            ...data,
            // Conserver la première observation historique si elle est plus
            // ancienne que le recalcul.
            first_seen_at:
              current.first_seen_at &&
              new Date(current.first_seen_at).getTime() <
                computedFirstSeen.getTime()
                ? current.first_seen_at
                : computedFirstSeen,
          },
        });
      } else {
        const created = await this.prisma.weakSignal.create({
          data: {
            project_id: projectId,
            entity_name: s.name,
            ...data,
            first_seen_at: computedFirstSeen,
          },
        });
        existingByKey.set(key, created);
        signalId = created.id;
      }
      await this.linkDocuments(projectId, signalId, s.documents, data.last_seen_at);
    }
  }

  /** Liens additifs : un document déjà lié n'est jamais supprimé. */
  private async linkDocuments(
    projectId: string,
    signalId: string,
    documents: WeakSignalCandidate['documents'],
    detectedAt: Date,
  ) {
    for (const doc of documents) {
      await this.prisma.weakSignalDocument.upsert({
        where: {
          weak_signal_id_processed_item_id: {
            weak_signal_id: signalId,
            processed_item_id: doc.processedItemId,
          },
        },
        update: { window: doc.window, last_detected_at: detectedAt },
        create: {
          project_id: projectId,
          weak_signal_id: signalId,
          processed_item_id: doc.processedItemId,
          window: doc.window,
          last_detected_at: detectedAt,
        },
      });
    }
  }

  private buildExplanation(s: WeakSignalCandidate): string {
    const parts: string[] = [];
    if (s.entityType === 'ENTITY') parts.push(`Entité "${s.name}"`);
    else parts.push(`Sujet "${s.name}"`);

    if (s.subScores.novelty > 0.5) parts.push('récemment apparu(e)');
    if (s.growthRate === null && s.previousCount === 0) {
      parts.push('nouvelle apparition (aucune mention sur la période de référence, croissance non calculable)');
    } else if (s.growthRate === null) {
      parts.push('croissance non calculable (corpus insuffisant)');
    } else if (s.subScores.growth > 0.5) {
      parts.push(`en forte croissance (+${s.growthRate}% de part du corpus)`);
    }
    if (s.subScores.crossSource > 0.5) parts.push(`présent sur ${s.sourceCount} sources`);
    parts.push(`(score heuristique de détection: ${s.score} — pas une probabilité)`);

    // Traçabilité complète (Lot 4) : périodes, fréquences, indépendance,
    // cycle de vie, limites. Aucun score n'est fusionné avec CRAAP/QCV.
    const t = s.temporal;
    parts.push(
      `Période récente ${t.currentStart.slice(0, 10)}→${t.now.slice(0, 10)} ` +
        `(${t.windowDays} j, ${s.currentCount} mentions, ${t.currentFrequencyPerDay}/j) ; ` +
        `référence ${t.previousStart.slice(0, 10)}→${t.previousEnd.slice(0, 10)} ` +
        `(${t.referenceDays} j, ${s.previousCount} mentions, ${t.previousFrequencyPerDay}/j)`,
    );
    if (t.growthRatePercent !== null) {
      parts.push(`variation brute de fréquence ${t.growthRatePercent}% (non corrigée du volume, hors score)`);
    }
    parts.push(
      `${s.mentionCount} document(s), ${s.sourceCount} source(s) nommée(s), ` +
        `indépendance ${s.sourceIndependence.level} ` +
        `(${s.sourceIndependence.distinctDomains} domaine(s), ` +
        `${s.sourceIndependence.contentClusters} contenu(s) distinct(s), ` +
        `${s.sourceIndependence.duplicatedDocuments} reprise(s) dédupliquée(s) en corroboration)`,
    );
    parts.push(
      `état: ${s.lifecycle.state} — ${s.lifecycle.rationale}`,
    );
    parts.push(
      `dates: base ${s.dateProvenance.basis} ` +
        `(${s.dateProvenance.publishedAtCount} publication, ` +
        `${s.dateProvenance.fallbackCount} repli enrichissement)`,
    );
    if (s.corpusShare.growth !== null) {
      parts.push(`variation de la part du corpus ${Math.round(s.corpusShare.growth * 100)}%`);
    }
    if (s.corpusShare.robustZ.value !== null) {
      parts.push(`Z robuste hebdomadaire ${s.corpusShare.robustZ.value.toFixed(2)} (indicatif)`);
    }
    if (s.hypothesisIds.length) {
      parts.push(`hypothèse(s) liée(s): ${s.hypothesisIds.join(', ')}`);
    }
    for (const lim of t.dataLimitations) parts.push(`limite: ${lim}`);

    return parts.join(' — ');
  }

  async getStoredSignals(projectId: string) {
    return this.prisma.weakSignal.findMany({
      where: { project_id: projectId },
      orderBy: { score: 'desc' },
    });
  }

  /**
   * Validation humaine d'un signal faible (Mission 1 — Lot 5).
   * Statuts : PROPOSED (détecté, en attente) | TO_VERIFY (à vérifier) |
   * VALIDATED (confirmé par l'analyste) | REJECTED (rejeté, justification
   * obligatoire) | WATCHING (à surveiller / collecte supplémentaire).
   * Une détection automatique n'est jamais une conclusion stratégique :
   * elle reste PROPOSED jusqu'à revue explicite.
   */
  async updateReviewStatus(
    projectId: string,
    signalId: string,
    status: string,
    note?: string | null,
    userId?: string | null,
    snapshot?: { confidence: string } | null,
  ) {
    if (!WEAK_SIGNAL_REVIEW_STATUSES.includes(status as WeakSignalReviewStatus)) {
      throw new BadRequestException(
        `status doit être l'un de : ${WEAK_SIGNAL_REVIEW_STATUSES.join(', ')}`,
      );
    }
    const cleanNote =
      typeof note === 'string' && note.trim()
        ? note.trim().slice(0, 1000)
        : null;
    if (status === 'REJECTED' && !cleanNote) {
      throw new BadRequestException(
        'Une justification est requise pour rejeter un signal faible',
      );
    }
    const existing = await this.prisma.weakSignal.findFirst({
      where: { id: signalId, project_id: projectId },
      select: { id: true, review_status: true, score: true },
    });
    if (!existing) {
      throw new NotFoundException('Signal faible introuvable pour ce projet');
    }
    return this.prisma.weakSignal.update({
      where: { id: existing.id },
      data: {
        review_status: status,
        review_note: cleanNote,
        // Écriture imbriquée : décision et historique sont atomiques.
        review_history: {
          create: {
            previous_status: existing.review_status,
            new_status: status,
            note: cleanNote,
            user_id: userId ?? null,
            emergence_score: existing.score ?? null,
            confidence_level: snapshot?.confidence ?? null,
          },
        },
      },
      select: {
        id: true,
        project_id: true,
        entity_name: true,
        entity_type: true,
        score: true,
        review_status: true,
        review_note: true,
        updated_at: true,
      },
    });
  }
}

export type WeakSignalReviewStatus =
  | 'PROPOSED'
  | 'TO_VERIFY'
  | 'VALIDATED'
  | 'REJECTED'
  | 'WATCHING';

export const WEAK_SIGNAL_REVIEW_STATUSES: WeakSignalReviewStatus[] = [
  'PROPOSED',
  'TO_VERIFY',
  'VALIDATED',
  'REJECTED',
  'WATCHING',
];
