import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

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

    const enrichedItems = await this.prisma.enrichedItem.findMany({
      where: { project_id: projectId, enriched_at: { gte: lookbackStart, lte: now } },
    });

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
          },
        })
      : [];
    const itemSource = new Map(processedItems.map(p => [p.id, p.source_name]));
    const itemDates = new Map(
      processedItems.map((p) => [
        p.id,
        {
          publishedAt: p.published_at ? new Date(p.published_at) : null,
          processedAt: p.processed_at ? new Date(p.processed_at) : null,
          sourceUrl: p.source_url ?? null,
          articleUrl: p.article_url ?? null,
          title: p.title ?? null,
          contentExcerpt: p.content_excerpt ?? null,
        },
      ]),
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
      publishedAtCount: number;
      fallbackCount: number;
      lateCollectedCount: number;
    };
    const entityData = new Map<string, EntityAccum>();

    const track = (
      name: string,
      type: 'ENTITY' | 'TOPIC',
      refDate: Date,
      basis: 'published_at' | 'enriched_at',
      processedId: string,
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
          publishedAtCount: 0,
          fallbackCount: 0,
          lateCollectedCount: 0,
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
      if (Array.isArray(item.topics)) {
        for (const t of item.topics as string[]) track(t, 'TOPIC', refDate, basis, item.processed_item_id);
      }
      if (Array.isArray(item.entities)) {
        for (const e of item.entities as string[]) track(e, 'ENTITY', refDate, basis, item.processed_item_id);
      }
    }

    const nowMs = now.getTime();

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
      const growthRate =
        growthRatePercent === null ? null : growthRatePercent / 100;
      const sourceCount = data.sources.size;
      const firstSeenMs = data.firstSeen.getTime();
      const firstSeenDays = Math.round((nowMs - firstSeenMs) / (24 * 60 * 60 * 1000));
      const mentionCount = data.allItemIds.size;
      // P0.2 — le type vient de la donnée réelle (topics vs entities).
      const entityType = data.type;

      if (currentCount < 1) continue;

      const noveltyScore = Math.min(1, Math.max(0, 1 - firstSeenDays / lookbackDays));
      // Croissance indéfinie si la référence est nulle : la composante vaut 0
      // (inconnue, jamais inventée) et le signal est classé « nouvelle
      // apparition » dans les métriques temporelles. Pondérations inchangées.
      const growthScore =
        growthRate === null
          ? 0
          : Math.min(1, Math.max(0, growthRate / 5));
      const crossSourceScore = Math.min(1, sourceCount / 5);
      // Échelle historique « 10 mentions » rapportée à la fenêtre configurée :
      // identique à l'ancien calcul pour la fenêtre par défaut de 14 jours.
      const frequencyScore = Math.min(
        1,
        currentCount / (10 * (windowDays / WEAK_SIGNAL_DEFAULTS.windowDays)),
      );

      const score = noveltyScore * 0.3 + growthScore * 0.3 + crossSourceScore * 0.25 + frequencyScore * 0.15;

      if (score >= WEAK_SIGNAL_DEFAULTS.scoreThreshold) {
        const dataLimitations: string[] = [];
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
          growthRate:
            growthRatePercent === null
              ? null
              : Math.round(growthRatePercent),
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
        });
      }
    }

    const sorted = candidates.sort((a, b) => b.score - a.score);
    await this.persistWeakSignals(projectId, sorted.slice(0, 20));
    return sorted;
  }

  /**
   * P0.2 — persistance sans destruction d'historique.
   * Un signal existant (même projet, même nom, même type) est mis à jour ;
   * un nouveau est créé. Les signaux absents de la passe restent en base.
   * Relancer la détection ne crée aucun doublon.
   */
  private async persistWeakSignals(projectId: string, signals: WeakSignalCandidate[]) {
    if (!signals.length) return;

    const existing = await this.prisma.weakSignal.findMany({
      where: { project_id: projectId },
      orderBy: { created_at: 'desc' },
    });
    const existingByKey = new Map<string, any>();
    for (const row of existing) {
      const key = `${row.entity_type}:${row.entity_name}`;
      if (!existingByKey.has(key)) existingByKey.set(key, row);
    }

    for (const s of signals) {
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
      };

      if (current) {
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
      }
    }
  }

  private buildExplanation(s: WeakSignalCandidate): string {
    const parts: string[] = [];
    if (s.entityType === 'ENTITY') parts.push(`Entité "${s.name}"`);
    else parts.push(`Sujet "${s.name}"`);

    if (s.subScores.novelty > 0.5) parts.push('récemment apparu(e)');
    if (s.growthRate === null) {
      parts.push('nouvelle apparition (aucune mention sur la période de référence, croissance non calculable)');
    } else if (s.subScores.growth > 0.5) {
      parts.push(`en forte croissance (+${s.growthRate}% en fréquence quotidienne)`);
    }
    if (s.subScores.crossSource > 0.5) parts.push(`présent sur ${s.sourceCount} sources`);
    parts.push(`(score: ${s.score})`);

    return parts.join(' — ');
  }

  async getStoredSignals(projectId: string) {
    return this.prisma.weakSignal.findMany({
      where: { project_id: projectId },
      orderBy: { score: 'desc' },
    });
  }
}
