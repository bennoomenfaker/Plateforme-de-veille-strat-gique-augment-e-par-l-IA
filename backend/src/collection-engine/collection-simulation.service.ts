/**
 * Configuration, simulation et traçabilité du filtrage avancé par plan de collecte.
 *
 * Les règles sont stockées dans `Project.qualification_config.collection_plan_rules[planId]`
 * (aucune migration destructive ; cette clé n'est pas incluse dans le `config_hash`
 * de qualification et n'affecte ni CRAAP ni QCV).
 */
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrgAccessService } from '../common/org-access.service';
import {
  CollectionFilterRules,
  ConnectorQueryAdaptation,
  FilterDecision,
  FilterEvaluationTrace,
  SimulationComparisonResult,
  adaptQueryForConnector,
  compareSimulationEvaluations,
  computeRulesHash,
  evaluateCollectionRules,
} from './filters/advanced-query';

const MAX_RULES_HISTORY = 20;

export interface FilterRuleVersionSnapshot {
  version: number;
  rules_hash: string;
  saved_at: string;
  saved_by: string;
  rules: CollectionFilterRules;
}

export interface SimulationSummary {
  plan_id: string;
  project_id: string;
  rules_version: number | null;
  rules_hash: string;
  total_evaluated: number;
  counts: Record<FilterDecision, number>;
  connector_adaptations: ConnectorQueryAdaptation[];
  noise_by_source: Array<{
    source_name: string;
    total: number;
    keep: number;
    review: number;
    reject: number;
    noise_ratio: number;
  }>;
  items: Array<{
    id: string;
    title: string | null;
    source_name: string | null;
    source_type: string | null;
    url: string | null;
    published_at: string | null;
    trace: FilterEvaluationTrace;
  }>;
}

@Injectable()
export class CollectionSimulationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orgAccess: OrgAccessService,
  ) {}

  private async resolvePlanWithProject(planId: string) {
    const plan = await this.prisma.collectionPlan.findUnique({
      where: { id: planId },
      include: {
        sources: { select: { id: true, source_type: true, source_label: true, source_url: true } },
        hypothesis: {
          include: {
            axis: {
              include: {
                objective: {
                  include: {
                    project: {
                      select: { id: true, qualification_config: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!plan) throw new NotFoundException('Plan de collecte introuvable');
    const project = plan.hypothesis?.axis?.objective?.project;
    if (!project) throw new NotFoundException('Projet du plan introuvable');
    return { plan, project };
  }

  extractRulesFromConfig(rawConfig: unknown, planId: string): CollectionFilterRules {
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
      return {};
    }
    const rulesMap = (rawConfig as Record<string, any>).collection_plan_rules;
    if (!rulesMap || typeof rulesMap !== 'object' || Array.isArray(rulesMap)) {
      return {};
    }
    const planRules = rulesMap[planId];
    return planRules && typeof planRules === 'object' && !Array.isArray(planRules)
      ? (planRules as CollectionFilterRules)
      : {};
  }

  async getPlanFilterRules(planId: string, userId: string) {
    const { plan, project } = await this.resolvePlanWithProject(planId);
    await this.orgAccess.assertProjectRead(project.id, userId);

    const rules = this.extractRulesFromConfig(project.qualification_config, planId);
    const sourceTypes = [...new Set(plan.sources.map((s) => (s.source_type || 'WEB').toUpperCase()))];
    return {
      plan_id: planId,
      project_id: project.id,
      rules,
      rules_version: rules.version ?? null,
      rules_hash: computeRulesHash(rules),
      connector_adaptations: sourceTypes.map((type) =>
        adaptQueryForConnector(rules, type),
      ),
    };
  }

  async getPlanFilterVersions(planId: string, userId: string): Promise<FilterRuleVersionSnapshot[]> {
    const { project } = await this.resolvePlanWithProject(planId);
    await this.orgAccess.assertProjectRead(project.id, userId);

    const rawConfig = project.qualification_config;
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
      return [];
    }
    const historyMap = (rawConfig as Record<string, any>).collection_plan_rules_history;
    const entries = historyMap && typeof historyMap === 'object' ? historyMap[planId] : null;
    return Array.isArray(entries) ? (entries as FilterRuleVersionSnapshot[]) : [];
  }

  async savePlanFilterRules(
    planId: string,
    userId: string,
    rules: CollectionFilterRules,
  ) {
    const { plan, project } = await this.resolvePlanWithProject(planId);
    await this.orgAccess.assertProjectWrite(project.id, userId);

    const currentConfig =
      project.qualification_config &&
      typeof project.qualification_config === 'object' &&
      !Array.isArray(project.qualification_config)
        ? { ...(project.qualification_config as Record<string, any>) }
        : {};

    const rulesMap =
      currentConfig.collection_plan_rules &&
      typeof currentConfig.collection_plan_rules === 'object' &&
      !Array.isArray(currentConfig.collection_plan_rules)
        ? { ...currentConfig.collection_plan_rules }
        : {};

    const previousRules =
      rulesMap[planId] && typeof rulesMap[planId] === 'object'
        ? (rulesMap[planId] as CollectionFilterRules)
        : null;
    const previousVersion =
      previousRules && Number.isInteger(previousRules.version)
        ? (previousRules.version as number)
        : 0;
    const nextVersion =
      Number.isInteger(rules?.version) && (rules.version as number) > previousVersion
        ? (rules.version as number)
        : previousVersion + 1;

    const sanitized: CollectionFilterRules = {
      version: nextVersion,
      ...(typeof rules?.name === 'string' && rules.name.trim()
        ? { name: rules.name.trim() }
        : {}),
      query: typeof rules?.query === 'string' ? rules.query.trim() : '',
      fields: Array.isArray(rules?.fields) && rules.fields.length
        ? rules.fields.filter((f): f is 'title' | 'summary' | 'content' =>
            f === 'title' || f === 'summary' || f === 'content',
          )
        : ['title', 'summary', 'content'],
      required: this.cleanStringList(rules?.required),
      alternatives: this.cleanStringList(rules?.alternatives),
      context: this.cleanStringList(rules?.context),
      contextLogic:
        rules?.contextLogic === 'AND' || rules?.contextLogic === 'OR'
          ? rules.contextLogic
          : 'NONE',
      priority: this.cleanStringList(rules?.priority),
      exactPhrases: this.cleanStringList(rules?.exactPhrases),
      exactPhrasesLogic: rules?.exactPhrasesLogic === 'AND' ? 'AND' : 'OR',
      enabledGroups: this.sanitizeEnabledGroups(rules?.enabledGroups),
      synonyms: Array.isArray(rules?.synonyms)
        ? rules.synonyms
            .filter((g) => g && typeof g.canonical === 'string' && g.canonical.trim())
            .map((g) => ({
              canonical: g.canonical.trim(),
              aliases: this.cleanStringList(g.aliases),
            }))
        : [],
      exclusions: Array.isArray(rules?.exclusions)
        ? rules.exclusions
            .filter((e) => e && typeof e.term === 'string' && e.term.trim())
            .map((e) => ({
              term: e.term.trim(),
              severity:
                e.severity === 'SOFT' || e.severity === 'CONTEXTUAL'
                  ? e.severity
                  : 'STRICT',
              ...(typeof e.note === 'string' && e.note.trim() ? { note: e.note.trim() } : {}),
              ...(e.severity === 'CONTEXTUAL'
                ? {
                    contextTerms: this.cleanStringList(e.contextTerms),
                    unlessContext: this.cleanStringList(e.unlessContext),
                    strictWhenContextMatched: e.strictWhenContextMatched === true,
                  }
                : {}),
            }))
        : [],
      languages: this.cleanStringList(rules?.languages).map((l) => l.toLowerCase()),
      dateFrom: typeof rules?.dateFrom === 'string' && rules.dateFrom.trim() ? rules.dateFrom.trim() : null,
      dateTo: typeof rules?.dateTo === 'string' && rules.dateTo.trim() ? rules.dateTo.trim() : null,
      documentTypes: this.cleanStringList(rules?.documentTypes).map((t) => t.toUpperCase()),
      allowedDomains: this.cleanStringList(rules?.allowedDomains).map((d) => d.toLowerCase()),
      blockedDomains: this.cleanStringList(rules?.blockedDomains).map((d) => d.toLowerCase()),
      authors: this.cleanStringList(rules?.authors),
      publishers: this.cleanStringList(rules?.publishers),
      geographies: this.cleanStringList(rules?.geographies),
    };

    const rulesHash = computeRulesHash(sanitized);
    const historyMap =
      currentConfig.collection_plan_rules_history &&
      typeof currentConfig.collection_plan_rules_history === 'object' &&
      !Array.isArray(currentConfig.collection_plan_rules_history)
        ? { ...currentConfig.collection_plan_rules_history }
        : {};
    const existingHistory = Array.isArray(historyMap[planId])
      ? (historyMap[planId] as FilterRuleVersionSnapshot[])
      : [];
    const snapshot: FilterRuleVersionSnapshot = {
      version: nextVersion,
      rules_hash: rulesHash,
      saved_at: new Date().toISOString(),
      saved_by: userId,
      rules: sanitized,
    };
    historyMap[planId] = [snapshot, ...existingHistory].slice(0, MAX_RULES_HISTORY);

    rulesMap[planId] = sanitized;
    currentConfig.collection_plan_rules = rulesMap;
    currentConfig.collection_plan_rules_history = historyMap;

    await this.prisma.project.update({
      where: { id: project.id },
      data: { qualification_config: currentConfig as any },
    });

    const sourceTypes = [...new Set(plan.sources.map((s) => (s.source_type || 'WEB').toUpperCase()))];
    return {
      plan_id: planId,
      project_id: project.id,
      rules: sanitized,
      rules_version: nextVersion,
      rules_hash: rulesHash,
      connector_adaptations: sourceTypes.map((type) =>
        adaptQueryForConnector(sanitized, type),
      ),
    };
  }

  /**
   * Simule les règles sur les `RawItem` déjà collectés pour le plan.
   * Aucun document n'est modifié ni supprimé.
   */
  async simulatePlanFilterRules(
    planId: string,
    userId: string,
    rulesOverride?: CollectionFilterRules,
    limit = 200,
  ): Promise<SimulationSummary> {
    const { plan, project } = await this.resolvePlanWithProject(planId);
    await this.orgAccess.assertProjectRead(project.id, userId);

    const rules =
      rulesOverride ?? this.extractRulesFromConfig(project.qualification_config, planId);

    const take = Math.min(Math.max(Number.isFinite(limit) ? Math.trunc(limit) : 200, 1), 500);
    const rawItems = await this.prisma.rawItem.findMany({
      where: { project_id: project.id, collection_plan_id: planId },
      orderBy: { fetched_at: 'desc' },
      take,
      select: {
        id: true,
        title: true,
        content_raw: true,
        article_url: true,
        source_url: true,
        source_name: true,
        source_type: true,
        published_at: true,
        metadata: true,
      },
    });

    const counts: Record<FilterDecision, number> = { KEEP: 0, REVIEW: 0, REJECT: 0 };
    const sourceStats = new Map<
      string,
      { source_name: string; total: number; keep: number; review: number; reject: number }
    >();

    const evaluatedItems = rawItems.map((item) => {
      const meta = (item.metadata as Record<string, any> | null) ?? {};
      const trace = evaluateCollectionRules(
        {
          id: item.id,
          title: item.title,
          summary: meta.description ?? meta.summary ?? null,
          content_raw: item.content_raw,
          article_url: item.article_url,
          source_url: item.source_url,
          source_name: item.source_name,
          source_type: item.source_type,
          language: meta.language ?? null,
          document_type: meta.document_type ?? meta.documentType ?? null,
          author: meta.author ?? null,
          publisher: meta.publisher ?? null,
          geography: meta.geography ?? null,
          published_at: item.published_at,
        },
        rules,
      );

      counts[trace.decision] += 1;
      const srcName = item.source_name || item.source_type || 'Source inconnue';
      let stat = sourceStats.get(srcName);
      if (!stat) {
        stat = { source_name: srcName, total: 0, keep: 0, review: 0, reject: 0 };
        sourceStats.set(srcName, stat);
      }
      stat.total += 1;
      if (trace.decision === 'KEEP') stat.keep += 1;
      else if (trace.decision === 'REVIEW') stat.review += 1;
      else stat.reject += 1;

      return {
        id: item.id,
        title: item.title,
        source_name: item.source_name,
        source_type: item.source_type,
        url: item.article_url || item.source_url || null,
        published_at: item.published_at ? item.published_at.toISOString() : null,
        trace,
      };
    });

    const noiseBySource = Array.from(sourceStats.values())
      .map((s) => ({
        ...s,
        noise_ratio: s.total > 0 ? Math.round((s.reject / s.total) * 1000) / 1000 : 0,
      }))
      .sort((a, b) => b.noise_ratio - a.noise_ratio || b.reject - a.reject);

    const sourceTypes = [...new Set(plan.sources.map((s) => (s.source_type || 'WEB').toUpperCase()))];

    return {
      plan_id: planId,
      project_id: project.id,
      rules_version: rules.version ?? null,
      rules_hash: computeRulesHash(rules),
      total_evaluated: evaluatedItems.length,
      counts,
      connector_adaptations: sourceTypes.map((type) =>
        adaptQueryForConnector(rules, type),
      ),
      noise_by_source: noiseBySource,
      items: evaluatedItems,
    };
  }

  /**
   * Compare deux jeux de règles (ex. version enregistrée vs brouillon modifié)
   * sur les mêmes `RawItem` collectés.
   */
  async comparePlanSimulations(
    planId: string,
    userId: string,
    beforeRules: CollectionFilterRules | undefined,
    afterRules: CollectionFilterRules | undefined,
    limit = 200,
  ): Promise<{
    plan_id: string;
    project_id: string;
    before_rules_version: number | null;
    after_rules_version: number | null;
    before_rules_hash: string;
    after_rules_hash: string;
    comparison: SimulationComparisonResult;
    before: SimulationSummary;
    after: SimulationSummary;
  }> {
    const { project } = await this.resolvePlanWithProject(planId);
    await this.orgAccess.assertProjectRead(project.id, userId);

    const savedRules = this.extractRulesFromConfig(project.qualification_config, planId);
    const effectiveBefore = beforeRules ?? savedRules;
    const effectiveAfter = afterRules ?? savedRules;

    const [before, after] = await Promise.all([
      this.simulatePlanFilterRules(planId, userId, effectiveBefore, limit),
      this.simulatePlanFilterRules(planId, userId, effectiveAfter, limit),
    ]);

    return {
      plan_id: planId,
      project_id: project.id,
      before_rules_version: before.rules_version,
      after_rules_version: after.rules_version,
      before_rules_hash: before.rules_hash,
      after_rules_hash: after.rules_hash,
      comparison: compareSimulationEvaluations(before.items, after.items),
      before,
      after,
    };
  }

  async getPlanFilterHistory(planId: string, userId: string) {
    const { project } = await this.resolvePlanWithProject(planId);
    await this.orgAccess.assertProjectRead(project.id, userId);

    const jobs = await this.prisma.collectionJob.findMany({
      where: { collection_plan_id: planId },
      orderBy: { created_at: 'desc' },
      take: 25,
      select: {
        id: true,
        status: true,
        trigger_type: true,
        started_at: true,
        finished_at: true,
        logs: true,
      },
    });

    return jobs.map((job) => {
      const logs = (job.logs as Record<string, any> | null) ?? {};
      const sources = Array.isArray(logs.sources) ? logs.sources : [];
      let filtering = logs.filtering ?? null;
      if (!filtering && sources.some((s: any) => s?.filtering)) {
        const agg = {
          mode: 'legacy' as string,
          rules_version: null as number | null,
          total_fetched: 0,
          keep: 0,
          review: 0,
          reject: 0,
        };
        for (const src of sources) {
          const f = src?.filtering;
          if (!f) continue;
          if (f.mode === 'advanced') agg.mode = 'advanced';
          if (typeof f.rules_version === 'number') agg.rules_version = f.rules_version;
          agg.total_fetched += Number(f.total_fetched ?? 0);
          agg.keep += Number(f.keep ?? 0);
          agg.review += Number(f.review ?? 0);
          agg.reject += Number(f.reject ?? 0);
        }
        filtering = agg;
      }
      return {
        job_id: job.id,
        status: job.status,
        trigger_type: job.trigger_type,
        started_at: job.started_at,
        finished_at: job.finished_at,
        collected: logs.collected ?? 0,
        duplicates: logs.duplicates ?? 0,
        failed: logs.failed ?? 0,
        filtering,
        sources: sources.map((s: any) => ({
          source_id: s?.source_id ?? null,
          source: s?.source ?? null,
          type: s?.type ?? null,
          status: s?.status ?? (s?.errors > 0 ? 'FAILED' : 'OK'),
          items: s?.items ?? 0,
          errors: s?.errors ?? 0,
          error_message: s?.error_message ?? null,
          filtering: s?.filtering ?? null,
        })),
      };
    });
  }

  private cleanStringList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const unique = new Set<string>();
    for (const entry of value) {
      if (typeof entry === 'string' && entry.trim()) unique.add(entry.trim());
    }
    return Array.from(unique);
  }

  private sanitizeEnabledGroups(value: unknown): CollectionFilterRules['enabledGroups'] {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const validKeys = [
      'required',
      'alternatives',
      'context',
      'priority',
      'exactPhrases',
      'exclusions',
      'synonyms',
    ] as const;
    const result: NonNullable<CollectionFilterRules['enabledGroups']> = {};
    for (const key of validKeys) {
      const enabled = (value as Record<string, unknown>)[key];
      if (typeof enabled === 'boolean') result[key] = enabled;
    }
    return result;
  }
}
