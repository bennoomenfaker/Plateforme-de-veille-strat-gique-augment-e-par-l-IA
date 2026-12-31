import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NoiseService } from '../noise/noise.service';

@Injectable()
export class AnalyseService {
  private readonly logger = new Logger(AnalyseService.name);
  constructor(
    private prisma: PrismaService,
    @Optional() private readonly noiseService?: NoiseService,
  ) {}

  async getProjectDashboard(projectId: string) {
    const [
      rawItemsCount,
      processedItemsCount,
      enrichedItemsCount,
      enrichedItems,
      hypothesisEvals,
      project,
      noiseStats,
    ] = await Promise.all([
      this.prisma.rawItem.count({ where: { project_id: projectId } }),
      this.prisma.processedItem.count({ where: { project_id: projectId } }),
      this.prisma.enrichedItem.count({ where: { project_id: projectId } }),
      this.prisma.enrichedItem.findMany({
        where: { project_id: projectId },
        orderBy: { enriched_at: 'desc' },
        take: 100,
      }),
      this.prisma.hypothesisEvaluation.findMany({
        where: { project_id: projectId },
      }),
      this.prisma.project.findUnique({
        where: { id: projectId },
        include: {
          objectives: {
            include: {
              axes: {
                include: {
                  hypotheses: {
                    include: {
                      collection_plans: {
                        include: { sources: true, keywords: true },
                      },
                    },
                  },
                },
              },
            },
          },
          perimeters: true,
        },
      }),
      this.noiseService?.getStats(projectId) ?? Promise.resolve(null),
    ]);

    // Sentiments
    const sentiments = { POSITIF: 0, NEGATIF: 0, NEUTRE: 0 };
    const impacts: Record<string, number> = {};
    const entityMap: Record<string, number> = {};
    const topicMap: Record<string, number> = {};
    const sourceMap: Record<string, number> = {};
    let totalRelevance = 0;
    let relevanceCount = 0;

    for (const item of enrichedItems) {
      if (item.sentiment && sentiments[item.sentiment] !== undefined)
        sentiments[item.sentiment]++;
      if (item.hypothesis_impact)
        impacts[item.hypothesis_impact] =
          (impacts[item.hypothesis_impact] || 0) + 1;
      if (item.relevance_score !== null && item.relevance_score !== undefined) {
        totalRelevance += item.relevance_score;
        relevanceCount++;
      }
      if (Array.isArray(item.entities)) {
        for (const e of item.entities as string[])
          entityMap[e] = (entityMap[e] || 0) + 1;
      }
      if (Array.isArray(item.topics)) {
        for (const t of item.topics as string[])
          topicMap[t] = (topicMap[t] || 0) + 1;
      }
    }

    const processedForSources = enrichedItems.length
      ? await this.prisma.processedItem.findMany({
          where: { id: { in: enrichedItems.map((i) => i.processed_item_id) } },
          select: { id: true, source_name: true, source_type: true },
        })
      : [];
    const processedById = Object.fromEntries(
      processedForSources.map((p) => [p.id, p]),
    );
    for (const item of enrichedItems) {
      const proc = processedById[item.processed_item_id];
      const src = proc?.source_name || proc?.source_type || 'Inconnu';
      sourceMap[src] = (sourceMap[src] || 0) + 1;
    }

    const topEntities = Object.entries(entityMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name, count]) => ({ name, count }));
    const topTopics = Object.entries(topicMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => ({ name, count }));
    const topSources = Object.entries(sourceMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({ name, count }));

    // Hypotheses avec évaluations
    const hypothesesWithEval =
      project?.objectives?.flatMap(
        (obj) =>
          obj.axes?.flatMap(
            (axe) =>
              axe.hypotheses?.map((hyp) => {
                const eval_ = hypothesisEvals.find(
                  (e) => e.hypothesis_id === hyp.id,
                );
                return {
                  id: hyp.id,
                  content: hyp.content,
                  objective: obj.content,
                  axe: axe.name,
                  status: eval_?.status || 'OPEN',
                  status_reason: eval_?.status_reason || null,
                  weighted_score: eval_?.weighted_score ?? null,
                  verified_evidence_count: eval_?.verified_evidence_count ?? 0,
                  exploitable_evidence_count:
                    eval_?.exploitable_evidence_count ?? 0,
                  excluded_low_relevance_count:
                    eval_?.excluded_low_relevance_count ?? 0,
                  independent_evidence_count:
                    eval_?.independent_evidence_count ?? 0,
                  evidence_count: eval_?.evidence_count || 0,
                  support_count: eval_?.support_count || 0,
                  against_count: eval_?.against_count || 0,
                  neutral_count: eval_?.neutral_count || 0,
                };
              }) || [],
          ) || [],
      ) || [];

    // Items enrichis avec answers
    const insightsWithAnswers = enrichedItems
      .filter((i) => i.answer)
      .slice(0, 20)
      .map((i) => ({
        id: i.id,
        answer: i.answer,
        summary: i.summary,
        sentiment: i.sentiment,
        relevance_score: i.relevance_score,
        hypothesis_impact: i.hypothesis_impact,
        confidence_score: i.confidence_score,
        enriched_at: i.enriched_at,
        topics: i.topics,
      }));

    // Données graphiques timeline agrégées par jour calendaire (UTC)
    const rawItemsByDate = await this.prisma.rawItem.groupBy({
      by: ['fetched_at'],
      where: { project_id: projectId },
      _count: { id: true },
      orderBy: { fetched_at: 'asc' },
    });
    const dailyCounts = new Map<string, number>();
    for (const d of rawItemsByDate) {
      const dayKey = new Date(d.fetched_at).toISOString().slice(0, 10);
      dailyCounts.set(dayKey, (dailyCounts.get(dayKey) ?? 0) + d._count.id);
    }
    const timeline = [...dailyCounts.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-30)
      .map(([date, count]) => ({ date, count }));

    // Indicateurs réels du cycle décisionnel (aucune valeur fictive).
    const [
      verifiedEvidenceCount,
      evidenceIndependenceRows,
      weakSignalsCount,
      strategicInsightsByCategory,
      risksByLevelRows,
      recommendationsByStatusRows,
      actionItemsByStatusRows,
      latestQualifications,
    ] = await Promise.all([
      this.prisma.evidence.count({
        where: { project_id: projectId, verified: true },
      }),
      this.prisma.evidence.findMany({
        where: { project_id: projectId, verified: true },
        select: { independence_key: true, source_url: true },
      }),
      this.prisma.weakSignal.count({ where: { project_id: projectId } }),
      this.prisma.insight.groupBy({
        by: ['category'],
        where: {
          project_id: projectId,
          type: 'STRATEGIC',
          category: { not: null },
        },
        _count: { id: true },
      }),
      this.prisma.risk.groupBy({
        by: ['level'],
        where: { project_id: projectId },
        _count: { id: true },
      }),
      this.prisma.recommendation.groupBy({
        by: ['status'],
        where: { project_id: projectId },
        _count: { id: true },
      }),
      this.prisma.actionItem.groupBy({
        by: ['status'],
        where: { project_id: projectId },
        _count: { id: true },
      }),
      this.prisma.documentQualification.findMany({
        where: { project_id: projectId },
        orderBy: { evaluated_at: 'desc' },
        distinct: ['processed_item_id'],
        select: { decision: true },
      }),
    ]);

    const independentKeys = new Set(
      evidenceIndependenceRows
        .map((e) => e.independence_key || e.source_url)
        .filter(Boolean),
    );
    const qualifiedCount = latestQualifications.length;
    const excludedCount = latestQualifications.filter(
      (q) => q.decision === 'EXCLUDE',
    ).length;
    const keepCount = latestQualifications.filter(
      (q) => q.decision === 'KEEP',
    ).length;
    const reviewCount = latestQualifications.filter(
      (q) => q.decision === 'REVIEW',
    ).length;
    // Même formule canonique que /projects/:id/noise-stats. Les anciens KPI
    // ne comptaient que les éléments SKIPPED/EXCLUDE et sous-estimaient
    // quasi-doublons, contenus incomplets, publicités et doublons exacts.
    const noiseRate = noiseStats
      ? Math.round(noiseStats.noise.rate * 1000) / 10
      : null;

    const contradictionsCount = hypothesesWithEval.filter(
      (h) => h.support_count > 0 && h.against_count > 0,
    ).length;

    const strategicCounts = {
      OPPORTUNITY: 0,
      THREAT: 0,
      RISK: 0,
      ADVANTAGE: 0,
    };
    for (const row of strategicInsightsByCategory) {
      if (row.category && row.category in strategicCounts) {
        strategicCounts[row.category] = row._count.id;
      }
    }

    const risksByLevel = { LOW: 0, MODERATE: 0, HIGH: 0, CRITICAL: 0 };
    for (const row of risksByLevelRows) {
      if (row.level in risksByLevel) risksByLevel[row.level] = row._count.id;
    }

    const recsByStatus: Record<string, number> = {
      PROPOSED: 0,
      VALIDATED: 0,
      REJECTED: 0,
      IN_PROGRESS: 0,
      COMPLETED: 0,
    };
    for (const row of recommendationsByStatusRows) {
      recsByStatus[row.status] = row._count.id;
    }

    const actionsByStatus: Record<string, number> = {
      TODO: 0,
      IN_PROGRESS: 0,
      COMPLETED: 0,
      BLOCKED: 0,
      CANCELLED: 0,
    };
    for (const row of actionItemsByStatusRows) {
      actionsByStatus[row.status] = row._count.id;
    }

    return {
      overview: {
        raw_items: rawItemsCount,
        processed_items: processedItemsCount,
        qualified_items: qualifiedCount,
        keep_items: keepCount,
        review_items: reviewCount,
        excluded_items: excludedCount,
        noise_rate: noiseRate,
        enriched_items: enrichedItemsCount,
        verified_evidence: verifiedEvidenceCount,
        independent_sources: independentKeys.size,
        weak_signals: weakSignalsCount,
        contradictions: contradictionsCount,
        avg_relevance:
          relevanceCount > 0
            ? Math.round((totalRelevance / relevanceCount) * 100) / 100
            : null,
        hypotheses_count: hypothesesWithEval.length,
        supported_hypotheses: hypothesesWithEval.filter(
          (h) => h.status === 'SUPPORTED',
        ).length,
        partially_supported_hypotheses: hypothesesWithEval.filter(
          (h) => h.status === 'PARTIALLY_SUPPORTED',
        ).length,
        contradicted_hypotheses: hypothesesWithEval.filter(
          (h) => h.status === 'CONTRADICTED',
        ).length,
        needs_research_hypotheses: hypothesesWithEval.filter(
          (h) => h.status === 'NEEDS_MORE_RESEARCH' || h.status === 'OPEN',
        ).length,
        opportunities: strategicCounts.OPPORTUNITY,
        threats: strategicCounts.THREAT,
        risk_insights: strategicCounts.RISK,
        advantages: strategicCounts.ADVANTAGE,
        risks_by_level: risksByLevel,
        risks_total: Object.values(risksByLevel).reduce((a, b) => a + b, 0),
        recommendations_pending: recsByStatus.PROPOSED,
        recommendations_by_status: recsByStatus,
        actions_in_progress: actionsByStatus.IN_PROGRESS,
        actions_by_status: actionsByStatus,
      },
      sentiments,
      impacts,
      top_entities: topEntities,
      top_topics: topTopics,
      top_sources: topSources,
      hypotheses: hypothesesWithEval,
      insights: insightsWithAnswers,
      timeline,
    };
  }

  async getResults(projectId: string, page = 1, limit = 20, filters: any = {}) {
    const skip = (page - 1) * limit;
    const where: any = { project_id: projectId };
    if (filters.sentiment) where.sentiment = filters.sentiment;
    if (filters.minRelevance)
      where.relevance_score = { gte: parseFloat(filters.minRelevance) };
    if (filters.impact) where.hypothesis_impact = filters.impact;

    const [items, total] = await Promise.all([
      this.prisma.enrichedItem.findMany({
        where,
        orderBy: { relevance_score: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.enrichedItem.count({ where }),
    ]);

    const processedIds = items.map((i) => i.processed_item_id);
    const processedItems = processedIds.length
      ? await this.prisma.processedItem.findMany({
          where: { id: { in: processedIds } },
          select: {
            id: true,
            title: true,
            source_type: true,
            source_name: true,
            article_url: true,
          },
        })
      : [];
    const processedMap = Object.fromEntries(
      processedItems.map((p) => [p.id, p]),
    );

    const data = items.map((item) => {
      const proc = processedMap[item.processed_item_id];
      return {
        ...item,
        title: proc?.title ?? 'Sans titre',
        source_type: proc?.source_type,
        source_name: proc?.source_name,
        processed_item: proc ?? null,
      };
    });

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  async getStats(projectId: string) {
    const items = await this.prisma.enrichedItem.findMany({
      where: { project_id: projectId },
    });
    const total = items.length;
    const sentiments = { POSITIF: 0, NEGATIF: 0, NEUTRE: 0 };
    const impacts: Record<string, number> = {};
    let totalRel = 0;
    let relCount = 0;
    for (const i of items) {
      if (i.sentiment && sentiments[i.sentiment] !== undefined)
        sentiments[i.sentiment]++;
      if (i.hypothesis_impact)
        impacts[i.hypothesis_impact] = (impacts[i.hypothesis_impact] || 0) + 1;
      if (typeof i.relevance_score === 'number' && Number.isFinite(i.relevance_score)) {
        totalRel += i.relevance_score;
        relCount++;
      }
    }
    return {
      total,
      total_enriched: total,
      POSITIF: sentiments.POSITIF,
      NEGATIF: sentiments.NEGATIF,
      NEUTRE: sentiments.NEUTRE,
      sentiments,
      by_impact: impacts,
      avg_relevance:
        relCount > 0 ? Math.round((totalRel / relCount) * 100) / 100 : null,
    };
  }

  async analyseProject(projectId: string) {
    // Bugfix isolation multi-projets : filtrer strictement par project_id.
    const enrichedIds = await this.prisma.enrichedItem.findMany({
      where: { project_id: projectId },
      select: { processed_item_id: true },
    });
    const ids = enrichedIds.map((e) => e.processed_item_id);

    const pendingEnrichment = await this.prisma.processedItem.count({
      where: {
        project_id: projectId,
        processing_status: 'DONE',
        ...(ids.length > 0 ? { id: { notIn: ids } } : {}),
      },
    });

    return {
      analysed: 0,
      pending_enrichment: pendingEnrichment,
      message:
        pendingEnrichment > 0
          ? `${pendingEnrichment} item(s) en attente d'enrichissement IA — utilisez « Enrichissement IA »`
          : 'Aucun item en attente — consultez les insights enrichis',
    };
  }

  async getUserDashboard(
    userId: string,
    period = '30d',
    startDate?: string,
    endDate?: string,
    compareStart?: string,
    compareEnd?: string,
    projectId?: string,
  ) {
    const now = endDate ? new Date(endDate) : new Date();
    let currentStart: Date;

    if (period === 'custom' && startDate) {
      currentStart = new Date(startDate);
    } else {
      const days = period === '7d' ? 7 : period === '90d' ? 90 : 30;
      currentStart = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    }

    const accessibleProjectIds = await this.getUserProjectIds(userId);
    // A selected project is accepted only when it belongs to the caller's
    // existing project scope. An invalid ID produces an empty result.
    const projectIds = projectId
      ? accessibleProjectIds.includes(projectId) ? [projectId] : []
      : accessibleProjectIds;
    const current = await this.computeDashboardData(projectIds, currentStart, now);

    let previous = null;
    if (compareStart && compareEnd) {
      previous = await this.computeDashboardData(
        projectIds,
        new Date(compareStart),
        new Date(compareEnd),
      );
    }

    return { current, previous, period, startDate, endDate };
  }

  private async getUserProjectIds(userId: string): Promise<string[]> {
    const individual = await this.prisma.project.findMany({
      where: { owner_user_id: userId, is_deleted: false, isActive: true },
      select: { id: true },
    });
    const memberships = await this.prisma.membreOrganisation.findMany({
      where: { user_id: userId, statut: 'ACTIF' },
      select: { organisation_id: true },
    });
    let org: { id: string }[] = [];
    if (memberships.length) {
      org = await this.prisma.project.findMany({
        where: {
          organisation_id: { in: memberships.map((m) => m.organisation_id) },
          is_deleted: false,
          isActive: true,
        },
        select: { id: true },
      });
    }
    return [...new Set([...individual, ...org].map((p) => p.id))];
  }

  private async computeDashboardData(projectIds: string[], start: Date, end: Date) {
    const enrichedItems = await this.prisma.enrichedItem.findMany({
      where: {
        project_id: { in: projectIds },
        enriched_at: { gte: start, lte: end },
      },
    });

    const sentiments = { POSITIF: 0, NEGATIF: 0, NEUTRE: 0 };
    const entityFreq: Record<string, number> = {};
    const entityItems: Record<string, Set<string>> = {};
    const entityLabels: Record<string, string> = {};
    const cloudTerms = new Map<string, { text: string; type: 'ENTITY' | 'TOPIC'; documents: Set<string> }>();
    let totalRelevance = 0;

    const normalizedTerm = (value: string) => value.trim().replace(/\s+/g, ' ').normalize('NFKC').toLocaleLowerCase();
    const addCloudTerm = (value: unknown, type: 'ENTITY' | 'TOPIC', itemId: string) => {
      if (typeof value !== 'string' || !value.trim()) return;
      const normalized = normalizedTerm(value);
      const key = `${type}:${normalized}`;
      let entry = cloudTerms.get(key);
      if (!entry) {
        entry = { text: value.trim().replace(/\s+/g, ' '), type, documents: new Set() };
        cloudTerms.set(key, entry);
      }
      entry.documents.add(itemId);
    };

    for (const item of enrichedItems) {
      if (item.sentiment && sentiments[item.sentiment] !== undefined)
        sentiments[item.sentiment]++;

      if (item.relevance_score) totalRelevance += item.relevance_score;

      if (Array.isArray(item.entities)) {
        const seenEntities = new Set<string>();
        for (const e of new Set((item.entities as unknown[]).filter((value): value is string => typeof value === 'string'))) {
          if (!e.trim()) continue;
          const normalized = normalizedTerm(e);
          if (seenEntities.has(normalized)) continue;
          seenEntities.add(normalized);
          entityLabels[normalized] ??= e.trim().replace(/\s+/g, ' ');
          entityFreq[normalized] = (entityFreq[normalized] || 0) + 1;
          if (!entityItems[normalized]) entityItems[normalized] = new Set();
          entityItems[normalized].add(item.id);
          addCloudTerm(e, 'ENTITY', item.id);
        }
      }
      if (Array.isArray(item.topics)) {
        for (const t of new Set((item.topics as unknown[]).filter((value): value is string => typeof value === 'string'))) {
          addCloudTerm(t, 'TOPIC', item.id);
        }
      }
    }

    const wordCloud = [...cloudTerms.values()]
      .map(({ text, type, documents }) => ({ text, type, value: documents.size }))
      .sort((a, b) => b.value - a.value || a.text.localeCompare(b.text))
      .slice(0, 50);

    const entityNames = Object.keys(entityFreq);
    const entityNodes = entityNames.slice(0, 30).map((name, i) => ({
      id: `e-${i}`,
      name: entityLabels[name] ?? name,
      count: entityFreq[name],
    }));

    const entityEdges: { source: string; target: string; weight: number }[] = [];
    const topNames = entityNames.slice(0, 30);
    for (let i = 0; i < topNames.length; i++) {
      for (let j = i + 1; j < topNames.length; j++) {
        const a = topNames[i];
        const b = topNames[j];
        const shared = [...(entityItems[a] || [])].filter((id) =>
          (entityItems[b] || new Set()).has(id),
        ).length;
        if (shared > 0) {
          entityEdges.push({
            source: `e-${i}`,
            target: `e-${j}`,
            weight: shared,
          });
        }
      }
    }

    const enrichedCount = enrichedItems.length;
    const avgRelevance = enrichedCount > 0 ? totalRelevance / enrichedCount : 0;

    // Time series by day for dashboard charts
    const byDay: Record<string, { date: string; enriched: number; positif: number; negatif: number; neutre: number; relevanceSum: number; relevanceCount: number }> = {};
    for (const item of enrichedItems) {
      const d = new Date(item.enriched_at);
      const key = d.toISOString().slice(0, 10);
      if (!byDay[key]) byDay[key] = { date: key, enriched: 0, positif: 0, negatif: 0, neutre: 0, relevanceSum: 0, relevanceCount: 0 };
      byDay[key].enriched += 1;
      if (item.sentiment === 'POSITIF') byDay[key].positif += 1;
      else if (item.sentiment === 'NEGATIF') byDay[key].negatif += 1;
      else byDay[key].neutre += 1;
      if (item.relevance_score) { byDay[key].relevanceSum += item.relevance_score; byDay[key].relevanceCount += 1; }
    }
    const timeseries = Object.values(byDay)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(d => ({
        date: d.date,
        enriched: d.enriched,
        POSITIF: d.positif,
        NEGATIF: d.negatif,
        NEUTRE: d.neutre,
        avg_relevance: d.relevanceCount ? Math.round((d.relevanceSum / d.relevanceCount) * 100) : 0,
      }));

    // Top sources from processed items linked to enriched items
    const processedIds = enrichedItems.map(e => e.processed_item_id).filter(Boolean);
    const sourceCounts: Record<string, number> = {};
    if (processedIds.length) {
      const procs = await this.prisma.processedItem.findMany({
        where: { id: { in: processedIds } },
        select: { source_name: true },
      });
      for (const p of procs) {
        const name = p.source_name || 'Source inconnue';
        sourceCounts[name] = (sourceCounts[name] || 0) + 1;
      }
    }
    const topSources = Object.entries(sourceCounts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    return {
      overview: {
        total_enriched: enrichedCount,
        avg_relevance: Math.round(avgRelevance * 100) / 100,
        unique_entities: entityNames.length,
        sentiments_total: sentiments.POSITIF + sentiments.NEGATIF + sentiments.NEUTRE,
        period_start: start.toISOString(),
        period_end: end.toISOString(),
      },
      sentiments,
      wordCloud,
      entityNetwork: { nodes: entityNodes, edges: entityEdges },
      timeseries,
      topSources,
    };
  }

  private detectSentiment(text: string): string {
    const pos = [
      'croissance',
      'succès',
      'innovation',
      'hausse',
      'progression',
      'positif',
      'avancée',
      'opportunité',
    ];
    const neg = [
      'crise',
      'baisse',
      'problème',
      'échec',
      'risque',
      'menace',
      'déclin',
      'perte',
    ];
    const lower = text.toLowerCase();
    const posCount = pos.filter((w) => lower.includes(w)).length;
    const negCount = neg.filter((w) => lower.includes(w)).length;
    if (posCount > negCount) return 'POSITIF';
    if (negCount > posCount) return 'NEGATIF';
    return 'NEUTRE';
  }

  private detectTrend(text: string): string {
    const lower = text.toLowerCase();
    if (
      ['augmente', 'croît', 'hausse', 'progression', 'monte'].some((w) =>
        lower.includes(w),
      )
    )
      return 'HAUSSE';
    if (
      ['diminue', 'baisse', 'décline', 'chute', 'recul'].some((w) =>
        lower.includes(w),
      )
    )
      return 'BAISSE';
    return 'STABLE';
  }

  private extractKeywords(text: string): string[] {
    const stopWords = [
      'le',
      'la',
      'les',
      'de',
      'du',
      'des',
      'un',
      'une',
      'et',
      'en',
      'à',
      'que',
      'qui',
      'pour',
      'par',
    ];
    const words = text
      .toLowerCase()
      .replace(/[^a-zA-ZÀ-ÿ\s]/g, '')
      .split(/\s+/)
      .filter((w) => w.length > 4 && !stopWords.includes(w));
    const freq: Record<string, number> = {};
    for (const w of words) freq[w] = (freq[w] || 0) + 1;
    return Object.entries(freq)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([w]) => w);
  }
}
