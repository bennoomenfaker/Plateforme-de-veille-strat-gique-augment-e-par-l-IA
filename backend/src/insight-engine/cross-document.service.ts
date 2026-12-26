import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TrendDetectionService } from './trend-detection.service';
import { WeakSignalService } from './weak-signal.service';

export interface CrossDocEvidenceRef {
  id: string;
  claim: string;
  quote: string;
  polarity: string;
  reliability_grade: string;
  relevance: number;
  source_url: string | null;
  independence_key: string;
  document_title: string | null;
  source_name: string | null;
  published_at: string | null;
}

export interface ConvergenceItem {
  id: string;
  hypothesis_id: string;
  hypothesis_content: string;
  axis_name: string;
  polarity: 'SUPPORT' | 'CONTRADICT';
  independent_sources_count: number;
  sources: string[];
  evidence_count: number;
  supporting_evidence: CrossDocEvidenceRef[];
  interpretation: string;
  strategic_importance: string;
  validation_level: 'MULTI_SOURCE_CONFIRMED' | 'OFFICIAL_SINGLE_SOURCE';
}

export interface ContradictionItem {
  id: string;
  hypothesis_id: string;
  hypothesis_content: string;
  axis_name: string;
  qcv_status: string;
  weighted_score: number | null;
  supporting_evidence: CrossDocEvidenceRef[];
  contradicting_evidence: CrossDocEvidenceRef[];
  independent_support_sources: number;
  independent_contradict_sources: number;
  interpretation: string;
  /** Lot 3 (phase analyse) : explications déterministes des divergences
   *  entre preuves favorables et défavorables (ancienneté relative,
   *  fiabilité comparée des camps, sources communes aux deux polarités,
   *  dates de publication manquantes). Additif : les compteurs et
   *  l'interprétation existants sont inchangés. */
  divergence_explanations: string[];
  uncertainties: string[];
  strategic_importance: string;
}

export interface UncertaintyItem {
  hypothesis_id: string;
  hypothesis_content: string;
  axis_name: string;
  status: string;
  status_reason: string | null;
  verified_evidence_count: number;
  exploitable_evidence_count: number;
  independent_sources_count: number;
  unknown_reliability_count: number;
  missing_description: string;
}

export interface CrossDocumentAnalysisResult {
  project_id: string;
  generated_at: string;
  summary: {
    documents_analyzed: number;
    verified_evidence_total: number;
    independent_sources_total: number;
    convergences_count: number;
    contradictions_count: number;
    weak_signals_count: number;
    trends_up_count: number;
    trends_down_count: number;
    uncertainties_count: number;
  };
  convergences: ConvergenceItem[];
  contradictions: ContradictionItem[];
  evolutions: {
    trending_up: Array<{
      name: string;
      type: string;
      current_freq: number;
      previous_freq: number;
      variation_percent: number;
      source_count: number;
    }>;
    trending_down: Array<{
      name: string;
      type: string;
      current_freq: number;
      previous_freq: number;
      variation_percent: number;
      source_count: number;
    }>;
    emerging: Array<{
      name: string;
      type: string;
      current_freq: number;
      source_count: number;
    }>;
  };
  weak_signals: Array<{
    id: string;
    entity_name: string;
    entity_type: string;
    score: number;
    novelty_score: number;
    growth_score: number;
    cross_source_score: number;
    frequency_score: number;
    source_count: number;
    mention_count: number;
    explanation: string | null;
    first_seen_at: string;
    last_seen_at: string;
    validation_level: 'WEAK_SIGNAL_MULTI_SOURCE' | 'WEAK_SIGNAL_EARLY';
  }>;
  opportunities: Array<{
    id: string;
    title: string;
    description: string;
    status: string | null;
    evidence_count: number;
    created_at: string;
  }>;
  threats: Array<{
    id: string;
    title: string;
    description: string;
    status: string | null;
    evidence_count: number;
    created_at: string;
  }>;
  uncertainties: UncertaintyItem[];
  methodological_note: string;
}

function deriveIndependenceKey(ev: {
  independence_key: string | null;
  source_url: string | null;
  source_name?: string | null;
}): string {
  if (ev.independence_key && ev.independence_key.trim()) {
    return ev.independence_key.trim().toLowerCase();
  }
  if (ev.source_url) {
    try {
      const host = new URL(ev.source_url).hostname
        .replace(/^www\./, '')
        .toLowerCase();
      if (host) return host;
    } catch {
      // Fall through to source_name
    }
  }
  if (ev.source_name && ev.source_name.trim()) {
    return ev.source_name.trim().toLowerCase();
  }
  return 'source-inconnue';
}

/** Rang de fiabilité A (meilleur) à E (plus faible) ; UNKNOWN hors échelle. */
const RELIABILITY_RANK: Record<string, number> = {
  A: 5,
  B: 4,
  C: 3,
  D: 2,
  E: 1,
};

function formatDateFr(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

function gradeSummary(refs: CrossDocEvidenceRef[]): string {
  const counts = new Map<string, number>();
  for (const r of refs) {
    const g = r.reliability_grade || 'UNKNOWN';
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([g, n]) => `${g}×${n}`)
    .join(', ');
}

/**
 * Lot 3 : explications déterministes des divergences entre preuves
 * favorables (SUPPORT) et défavorables (CONTRADICT).
 *
 * Purement descriptif : aucun compteur, score QCV ni pondération n'est
 * modifié. Chaque phrase est calculée uniquement à partir des dates de
 * publication, des grades de fiabilité et des clés d'indépendance déjà
 * exposés sur les preuves vérifiées.
 */
export function explainDivergences(
  supports: CrossDocEvidenceRef[],
  contradicts: CrossDocEvidenceRef[],
): string[] {
  const explanations: string[] = [];

  const supportDates = supports
    .map((r) => r.published_at)
    .filter((d): d is string => Boolean(d))
    .map((d) => new Date(d).getTime())
    .filter((t) => !Number.isNaN(t))
    .sort((a, b) => a - b);
  const contradictDates = contradicts
    .map((r) => r.published_at)
    .filter((d): d is string => Boolean(d))
    .map((d) => new Date(d).getTime())
    .filter((t) => !Number.isNaN(t))
    .sort((a, b) => a - b);

  // 1) Ancienneté relative des deux camps (analyse temporelle).
  if (supportDates.length && contradictDates.length) {
    const sMin = supportDates[0];
    const sMax = supportDates[supportDates.length - 1];
    const cMin = contradictDates[0];
    const cMax = contradictDates[contradictDates.length - 1];
    const fmt = (t: number) => formatDateFr(new Date(t).toISOString());
    if (sMax < cMin) {
      explanations.push(
        `Ancienneté : les preuves favorables sont antérieures aux preuves défavorables (favorables du ${fmt(sMin)} au ${fmt(sMax)} ; défavorables du ${fmt(cMin)} au ${fmt(cMax)}). Une évolution temporelle peut expliquer la divergence.`,
      );
    } else if (cMax < sMin) {
      explanations.push(
        `Ancienneté : les preuves défavorables sont antérieures aux preuves favorables (défavorables du ${fmt(cMin)} au ${fmt(cMax)} ; favorables du ${fmt(sMin)} au ${fmt(sMax)}). Une évolution temporelle peut expliquer la divergence.`,
      );
    } else {
      explanations.push(
        `Ancienneté : les preuves favorables et défavorables se recouvrent temporellement (favorables du ${fmt(sMin)} au ${fmt(sMax)} ; défavorables du ${fmt(cMin)} au ${fmt(cMax)}). La divergence ne s'explique donc pas par la seule ancienneté.`,
      );
    }
  }

  // 2) Fiabilité comparée des deux camps.
  const ranksOf = (refs: CrossDocEvidenceRef[]) =>
    refs
      .map((r) => RELIABILITY_RANK[r.reliability_grade])
      .filter((v): v is number => typeof v === 'number');
  const sRanks = ranksOf(supports);
  const cRanks = ranksOf(contradicts);
  if (sRanks.length && cRanks.length) {
    const sAvg = sRanks.reduce((a, b) => a + b, 0) / sRanks.length;
    const cAvg = cRanks.reduce((a, b) => a + b, 0) / cRanks.length;
    const detail = `Fiabilité comparée : preuves favorables ${gradeSummary(supports)} ; preuves défavorables ${gradeSummary(contradicts)}.`;
    if (sAvg > cAvg) {
      explanations.push(
        `${detail} Le camp favorable repose en moyenne sur des sources plus fiables.`,
      );
    } else if (cAvg > sAvg) {
      explanations.push(
        `${detail} Le camp défavorable repose en moyenne sur des sources plus fiables.`,
      );
    } else {
      explanations.push(
        `${detail} Les deux camps reposent sur un niveau de fiabilité comparable.`,
      );
    }
  }

  // 3) Sources communes aux deux polarités (même clé d'indépendance).
  const supportKeys = new Set(supports.map((r) => r.independence_key));
  const sharedKeys = [
    ...new Set(
      contradicts
        .map((r) => r.independence_key)
        .filter((k) => supportKeys.has(k)),
    ),
  ];
  if (sharedKeys.length) {
    explanations.push(
      `Sources communes : ${sharedKeys.join(', ')} alimente(nt) à la fois des preuves favorables et défavorables ; vérifier le périmètre ou la date de chaque affirmation avant arbitrage.`,
    );
  }

  // 4) Dates de publication manquantes (limite de comparabilité temporelle).
  const sMissing = supports.filter((r) => !r.published_at).length;
  const cMissing = contradicts.filter((r) => !r.published_at).length;
  if (sMissing > 0 || cMissing > 0) {
    explanations.push(
      `Dates manquantes : ${sMissing} preuve(s) favorable(s) et ${cMissing} preuve(s) défavorable(s) n'ont pas de date de publication ; la comparaison temporelle est partielle.`,
    );
  }

  return explanations;
}

/**
 * Analyse stratégique multidocumentaire déterministe.
 *
 * Croise les preuves vérifiées (`Evidence`), les évaluations QCV
 * (`HypothesisEvaluation`), les signaux faibles (`WeakSignal`), les tendances
 * et les insights stratégiques persistés d'un même projet.
 *
 * Principes :
 * - Ne déclare jamais un signal fort sur la seule base d'une sortie LLM.
 * - Préserve systématiquement les contradictions au lieu de les moyenner.
 * - Compte les sources réellement indépendantes via `independence_key`.
 * - Expose explicitement les incertitudes et lacunes documentaires.
 */
@Injectable()
export class CrossDocumentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly trendDetection: TrendDetectionService,
    private readonly weakSignalService: WeakSignalService,
  ) {}

  async analyzeProject(projectId: string): Promise<CrossDocumentAnalysisResult> {
    const [
      project,
      evidences,
      evaluations,
      enrichedItemsCount,
      weakSignals,
      strategicInsights,
    ] = await Promise.all([
      this.prisma.project.findUnique({
        where: { id: projectId },
        include: {
          objectives: {
            include: {
              axes: {
                include: { hypotheses: true },
              },
            },
          },
        },
      }),
      this.prisma.evidence.findMany({
        where: { project_id: projectId, verified: true },
        orderBy: [{ created_at: 'asc' }],
      }),
      this.prisma.hypothesisEvaluation.findMany({
        where: { project_id: projectId },
      }),
      this.prisma.enrichedItem.count({ where: { project_id: projectId } }),
      this.weakSignalService.getStoredSignals(projectId),
      this.prisma.insight.findMany({
        where: {
          project_id: projectId,
          type: 'STRATEGIC',
          category: { in: ['OPPORTUNITY', 'THREAT'] },
        },
        orderBy: { created_at: 'desc' },
      }),
    ]);

    const enrichedIds = [...new Set(evidences.map((e) => e.enriched_item_id))];
    const enrichedDocs = enrichedIds.length
      ? await this.prisma.enrichedItem.findMany({
          where: { project_id: projectId, id: { in: enrichedIds } },
          select: { id: true, processed_item_id: true },
        })
      : [];
    const procIds = [
      ...new Set(enrichedDocs.map((d) => d.processed_item_id)),
    ];
    const processedDocs = procIds.length
      ? await this.prisma.processedItem.findMany({
          where: { project_id: projectId, id: { in: procIds } },
          select: {
            id: true,
            title: true,
            source_name: true,
            published_at: true,
          },
        })
      : [];
    const procById = new Map(processedDocs.map((p) => [p.id, p]));
    const procIdByEnriched = new Map(
      enrichedDocs.map((d) => [d.id, d.processed_item_id]),
    );

    const hypMeta = new Map<string, { content: string; axisName: string }>();
    for (const obj of project?.objectives ?? []) {
      for (const axe of obj.axes ?? []) {
        for (const hyp of axe.hypotheses ?? []) {
          hypMeta.set(hyp.id, { content: hyp.content, axisName: axe.name });
        }
      }
    }
    const evalByHyp = new Map(evaluations.map((e) => [e.hypothesis_id, e]));

    // Group verified evidence by hypothesis
    const evByHyp = new Map<string, CrossDocEvidenceRef[]>();
    const allIndepKeys = new Set<string>();

    for (const ev of evidences) {
      const procId = procIdByEnriched.get(ev.enriched_item_id);
      const doc = procId ? procById.get(procId) : undefined;
      const indepKey = deriveIndependenceKey({
        independence_key: ev.independence_key,
        source_url: ev.source_url,
        source_name: doc?.source_name ?? null,
      });
      allIndepKeys.add(indepKey);

      const ref: CrossDocEvidenceRef = {
        id: ev.id,
        claim: ev.claim,
        quote: ev.quote,
        polarity: ev.polarity,
        reliability_grade: ev.reliability_grade || 'UNKNOWN',
        relevance: ev.relevance,
        source_url: ev.source_url,
        independence_key: indepKey,
        document_title: doc?.title ?? null,
        source_name: doc?.source_name ?? null,
        published_at: doc?.published_at
          ? doc.published_at.toISOString()
          : null,
      };
      const arr = evByHyp.get(ev.hypothesis_id) ?? [];
      arr.push(ref);
      evByHyp.set(ev.hypothesis_id, arr);
    }

    const convergences: ConvergenceItem[] = [];
    const contradictions: ContradictionItem[] = [];
    const uncertainties: UncertaintyItem[] = [];

    for (const [hypId, meta] of hypMeta.entries()) {
      const refs = evByHyp.get(hypId) ?? [];
      const eval_ = evalByHyp.get(hypId);
      const supports = refs.filter((r) => r.polarity === 'SUPPORT');
      const contradicts = refs.filter((r) => r.polarity === 'CONTRADICT');

      const supportIndep = new Set(supports.map((r) => r.independence_key));
      const contradictIndep = new Set(
        contradicts.map((r) => r.independence_key),
      );
      const allHypIndep = new Set(refs.map((r) => r.independence_key));
      const unknownRelCount = refs.filter(
        (r) => r.reliability_grade === 'UNKNOWN',
      ).length;

      // Convergences : ≥ 2 sources indépendantes allant dans le même sens.
      if (supportIndep.size >= 2) {
        convergences.push({
          id: `conv-support-${hypId}`,
          hypothesis_id: hypId,
          hypothesis_content: meta.content,
          axis_name: meta.axisName,
          polarity: 'SUPPORT',
          independent_sources_count: supportIndep.size,
          sources: [...supportIndep],
          evidence_count: supports.length,
          supporting_evidence: supports,
          interpretation: `${supportIndep.size} sources indépendantes convergent en faveur de cette hypothèse (${supports.length} preuve(s) vérifiée(s)).`,
          strategic_importance:
            'Renforce la crédibilité de la tendance observée et permet de réduire l’incertitude décisionnelle.',
          validation_level: 'MULTI_SOURCE_CONFIRMED',
        });
      }
      if (contradictIndep.size >= 2) {
        convergences.push({
          id: `conv-contradict-${hypId}`,
          hypothesis_id: hypId,
          hypothesis_content: meta.content,
          axis_name: meta.axisName,
          polarity: 'CONTRADICT',
          independent_sources_count: contradictIndep.size,
          sources: [...contradictIndep],
          evidence_count: contradicts.length,
          supporting_evidence: contradicts,
          interpretation: `${contradictIndep.size} sources indépendantes convergent pour contredire cette hypothèse (${contradicts.length} preuve(s) vérifiée(s)).`,
          strategic_importance:
            'Remet en question l’hypothèse stratégique initiale et invite à réviser le cadrage ou le plan d’action.',
          validation_level: 'MULTI_SOURCE_CONFIRMED',
        });
      }

      // Contradictions : présence simultanée de preuves SUPPORT et CONTRADICT.
      if (supports.length > 0 && contradicts.length > 0) {
        const hypUncertainties: string[] = [];
        if (unknownRelCount > 0) {
          hypUncertainties.push(
            `${unknownRelCount} preuve(s) proviennent de sources à fiabilité inconnue (UNKNOWN).`,
          );
        }
        if (supportIndep.size < 2 || contradictIndep.size < 2) {
          hypUncertainties.push(
            'Au moins un des deux points de vue repose encore sur une seule source indépendante.',
          );
        }
        contradictions.push({
          id: `contra-${hypId}`,
          hypothesis_id: hypId,
          hypothesis_content: meta.content,
          axis_name: meta.axisName,
          qcv_status: eval_?.status ?? 'OPEN',
          weighted_score: eval_?.weighted_score ?? null,
          supporting_evidence: supports,
          contradicting_evidence: contradicts,
          independent_support_sources: supportIndep.size,
          independent_contradict_sources: contradictIndep.size,
          interpretation: `Divergence factuelle détectée : ${supports.length} preuve(s) favorable(s) (${supportIndep.size} source(s) indép.) contre ${contradicts.length} preuve(s) défavorable(s) (${contradictIndep.size} source(s) indép.). Les deux positions sont conservées.`,
          divergence_explanations: explainDivergences(supports, contradicts),
          uncertainties: hypUncertainties,
          strategic_importance:
            'Signal de prudence : ne pas fonder une décision irréversible avant d’avoir arbitré la contradiction.',
        });
      }

      // Incertitudes & lacunes documentaires.
      const status = eval_?.status ?? 'OPEN';
      const exploitable =
        eval_?.exploitable_evidence_count ??
        refs.filter((r) => r.relevance >= 0.5).length;
      const isUncertain =
        refs.length === 0 ||
        status === 'OPEN' ||
        status === 'NEEDS_MORE_RESEARCH' ||
        allHypIndep.size < 2 ||
        unknownRelCount === refs.length;

      if (isUncertain) {
        let missing = 'Collecte complémentaire recommandée.';
        if (refs.length === 0) {
          missing =
            'Aucune preuve vérifiée rattachée à cette hypothèse : collecte et enrichissement requis.';
        } else if (allHypIndep.size < 2) {
          missing = `Une seule source indépendante disponible (${[...allHypIndep].join(', ')}) : corroboration externe nécessaire.`;
        } else if (unknownRelCount === refs.length) {
          missing =
            'Toutes les preuves proviennent de sources non évaluées (UNKNOWN) : qualifier la fiabilité A–E.';
        } else if (eval_?.status_reason) {
          missing = `Statut QCV non conclusif (motif : ${eval_.status_reason}).`;
        }

        uncertainties.push({
          hypothesis_id: hypId,
          hypothesis_content: meta.content,
          axis_name: meta.axisName,
          status,
          status_reason: eval_?.status_reason ?? null,
          verified_evidence_count: refs.length,
          exploitable_evidence_count: exploitable,
          independent_sources_count: allHypIndep.size,
          unknown_reliability_count: unknownRelCount,
          missing_description: missing,
        });
      }
    }

    // Tendances (recalculées en lecture à partir des données persistées).
    let trendingUp: CrossDocumentAnalysisResult['evolutions']['trending_up'] =
      [];
    let trendingDown: CrossDocumentAnalysisResult['evolutions']['trending_down'] =
      [];
    let emerging: CrossDocumentAnalysisResult['evolutions']['emerging'] = [];
    try {
      const trends = await this.trendDetection.detectTrends(projectId);
      trendingUp = trends.trendingUp.map((t) => ({
        name: t.name,
        type: t.type,
        current_freq: t.currentFreq,
        previous_freq: t.previousFreq,
        variation_percent: t.variationPercent,
        source_count: t.sourceCount,
      }));
      trendingDown = trends.trendingDown.map((t) => ({
        name: t.name,
        type: t.type,
        current_freq: t.currentFreq,
        previous_freq: t.previousFreq,
        variation_percent: t.variationPercent,
        source_count: t.sourceCount,
      }));
      emerging = trends.emerging.map((t) => ({
        name: t.name,
        type: t.type,
        current_freq: t.currentFreq,
        source_count: t.sourceCount,
      }));
    } catch {
      // Les tendances ne doivent jamais bloquer le croisement factuel.
    }

    const opportunities = strategicInsights
      .filter((i) => i.category === 'OPPORTUNITY')
      .map((i) => ({
        id: i.id,
        title: i.title,
        description: i.description,
        status: i.status,
        evidence_count: i.evidence_count,
        created_at: i.created_at.toISOString(),
      }));

    const threats = strategicInsights
      .filter((i) => i.category === 'THREAT')
      .map((i) => ({
        id: i.id,
        title: i.title,
        description: i.description,
        status: i.status,
        evidence_count: i.evidence_count,
        created_at: i.created_at.toISOString(),
      }));

    return {
      project_id: projectId,
      generated_at: new Date().toISOString(),
      summary: {
        documents_analyzed: enrichedItemsCount,
        verified_evidence_total: evidences.length,
        independent_sources_total: allIndepKeys.size,
        convergences_count: convergences.length,
        contradictions_count: contradictions.length,
        weak_signals_count: weakSignals.length,
        trends_up_count: trendingUp.length,
        trends_down_count: trendingDown.length,
        uncertainties_count: uncertainties.length,
      },
      convergences,
      contradictions,
      evolutions: {
        trending_up: trendingUp,
        trending_down: trendingDown,
        emerging,
      },
      weak_signals: weakSignals.map((w) => ({
        id: w.id,
        entity_name: w.entity_name,
        entity_type: w.entity_type,
        score: w.score,
        novelty_score: w.novelty_score,
        growth_score: w.growth_score,
        cross_source_score: w.cross_source_score,
        frequency_score: w.frequency_score,
        source_count: w.source_count,
        mention_count: w.mention_count,
        explanation: w.explanation,
        first_seen_at: w.first_seen_at.toISOString(),
        last_seen_at: w.last_seen_at.toISOString(),
        validation_level:
          w.source_count >= 2
            ? 'WEAK_SIGNAL_MULTI_SOURCE'
            : 'WEAK_SIGNAL_EARLY',
      })),
      opportunities,
      threats,
      uncertainties,
      methodological_note:
        'Analyse déterministe calculée à partir des preuves vérifiées et des évaluations QCV. Aucun signal fort n’est déclaré sans corroboration multisources indépendantes. Les opportunités et menaces restent séparées des risques P×I.',
    };
  }

  /**
   * Lot 7 (brief §10.C) : graphe des preuves en lecture seule.
   *
   * Nœuds : documents, preuves vérifiées, sources indépendantes, hypothèses.
   * Arêtes déterministes : preuve→document, preuve→source,
   * preuve→hypothèse, corroboration (même hypothèse + même polarité,
   * sources indépendantes distinctes), contradiction (même hypothèse,
   * polarités opposées), origine commune (même `quote_hash`).
   * Aucun nœud ni lien inventé ; limite explicite par hypothèse pour la
   * lisibilité (les compteurs complets restent dans l'analyse croisée).
   */
  async getEvidenceGraph(projectId: string, perHypothesisLimit = 12) {
    const limit = Math.min(
      50,
      Math.max(1, Number.isFinite(perHypothesisLimit) ? Math.trunc(perHypothesisLimit) : 12),
    );
    const [project, evidences] = await Promise.all([
      this.prisma.project.findUnique({
        where: { id: projectId },
        select: {
          objectives: {
            select: {
              axes: {
                select: {
                  name: true,
                  hypotheses: { select: { id: true, content: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.evidence.findMany({
        where: { project_id: projectId, verified: true },
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      }),
    ]);

    const hypMeta = new Map<string, { content: string; axisName: string }>();
    for (const obj of project?.objectives ?? []) {
      for (const axe of obj.axes ?? []) {
        for (const hyp of axe.hypotheses ?? []) {
          hypMeta.set(hyp.id, { content: hyp.content, axisName: axe.name });
        }
      }
    }

    // Documents via EnrichedItem → ProcessedItem (même résolution que le croisement).
    const enrichedIds = [...new Set(evidences.map((e) => e.enriched_item_id))];
    const enrichedDocs = enrichedIds.length
      ? await this.prisma.enrichedItem.findMany({
          where: { project_id: projectId, id: { in: enrichedIds } },
          select: { id: true, processed_item_id: true },
        })
      : [];
    const procIdByEnriched = new Map(enrichedDocs.map((d) => [d.id, d.processed_item_id]));
    const procIds = [...new Set(enrichedDocs.map((d) => d.processed_item_id))];
    const processedDocs = procIds.length
      ? await this.prisma.processedItem.findMany({
          where: { project_id: projectId, id: { in: procIds } },
          select: { id: true, title: true, source_name: true, published_at: true },
        })
      : [];
    const procById = new Map(processedDocs.map((p) => [p.id, p]));

    // Limite par hypothèse (les plus récentes conservées, tri chronologique ensuite).
    const byHyp = new Map<string, any[]>();
    for (const ev of evidences) {
      const arr = byHyp.get(ev.hypothesis_id) ?? [];
      arr.push(ev);
      byHyp.set(ev.hypothesis_id, arr);
    }
    const kept: any[] = [];
    for (const rows of byHyp.values()) {
      kept.push(...rows.slice(-limit));
    }

    type GNode = {
      id: string;
      type: 'document' | 'evidence' | 'source' | 'hypothesis';
      label: string;
      hypothesis_id?: string;
      polarity?: string;
      reliability_grade?: string;
      independence_key?: string;
      published_at?: string | null;
      axis_name?: string;
    };
    type GEdge = {
      id: string;
      source: string;
      target: string;
      type: 'from_document' | 'from_source' | 'supports_hypothesis' | 'corroborates' | 'contradicts' | 'common_origin';
      label: string;
    };
    const nodes = new Map<string, GNode>();
    const edges: GEdge[] = [];
    const addNode = (n: GNode) => {
      if (!nodes.has(n.id)) nodes.set(n.id, n);
    };
    const addEdge = (e: GEdge) => {
      if (!edges.some((x) => x.id === e.id)) edges.push(e);
    };

    for (const hypId of new Set(kept.map((e) => e.hypothesis_id))) {
      const meta = hypMeta.get(hypId);
      addNode({
        id: `hypothesis:${hypId}`,
        type: 'hypothesis',
        label: meta?.content ?? hypId,
        hypothesis_id: hypId,
        axis_name: meta?.axisName,
      });
    }

    for (const ev of kept) {
      const procId = procIdByEnriched.get(ev.enriched_item_id);
      const doc = procId ? procById.get(procId) : undefined;
      const indepKey = deriveIndependenceKey({
        independence_key: ev.independence_key,
        source_url: ev.source_url,
        source_name: doc?.source_name ?? null,
      });
      const evNodeId = `evidence:${ev.id}`;
      addNode({
        id: evNodeId,
        type: 'evidence',
        label: ev.claim,
        hypothesis_id: ev.hypothesis_id,
        polarity: ev.polarity,
        reliability_grade: ev.reliability_grade || 'UNKNOWN',
        independence_key: indepKey,
        published_at: doc?.published_at ? doc.published_at.toISOString() : null,
      });
      addNode({
        id: `source:${indepKey}`,
        type: 'source',
        label: doc?.source_name || indepKey,
        independence_key: indepKey,
      });
      addEdge({
        id: `e-${evNodeId}-source`,
        source: `source:${indepKey}`,
        target: evNodeId,
        type: 'from_source',
        label: 'source de la preuve',
      });
      if (doc) {
        addNode({
          id: `document:${doc.id}`,
          type: 'document',
          label: doc.title || doc.id,
          published_at: doc.published_at ? doc.published_at.toISOString() : null,
        });
        addEdge({
          id: `e-${evNodeId}-doc`,
          source: `document:${doc.id}`,
          target: evNodeId,
          type: 'from_document',
          label: 'document d’origine',
        });
      }
      addEdge({
        id: `e-${evNodeId}-hyp`,
        source: evNodeId,
        target: `hypothesis:${ev.hypothesis_id}`,
        type: 'supports_hypothesis',
        label: ev.polarity === 'CONTRADICT' ? 'contredit l’hypothèse' : 'concerne l’hypothèse',
      });
    }

    // Corroborations, contradictions, origines communes (paires déterministes).
    const sorted = [...kept].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i];
        const b = sorted[j];
        if (a.hypothesis_id !== b.hypothesis_id) continue;
        const aKey = deriveIndependenceKey({
          independence_key: a.independence_key,
          source_url: a.source_url,
          source_name: procById.get(procIdByEnriched.get(a.enriched_item_id) ?? '')?.source_name ?? null,
        });
        const bKey = deriveIndependenceKey({
          independence_key: b.independence_key,
          source_url: b.source_url,
          source_name: procById.get(procIdByEnriched.get(b.enriched_item_id) ?? '')?.source_name ?? null,
        });
        if (a.quote_hash && a.quote_hash === b.quote_hash) {
          addEdge({
            id: `common-origin:${a.id}__${b.id}`,
            source: `evidence:${a.id}`,
            target: `evidence:${b.id}`,
            type: 'common_origin',
            label: 'citation identique (origine commune possible)',
          });
          continue;
        }
        if (aKey === bKey) continue;
        const opposite =
          (a.polarity === 'SUPPORT' && b.polarity === 'CONTRADICT') ||
          (a.polarity === 'CONTRADICT' && b.polarity === 'SUPPORT');
        if (opposite) {
          addEdge({
            id: `contradicts:${a.id}__${b.id}`,
            source: `evidence:${a.id}`,
            target: `evidence:${b.id}`,
            type: 'contradicts',
            label: 'contradiction entre sources indépendantes',
          });
        } else if (a.polarity === b.polarity && a.polarity !== 'NEUTRAL') {
          addEdge({
            id: `corroborates:${a.id}__${b.id}`,
            source: `evidence:${a.id}`,
            target: `evidence:${b.id}`,
            type: 'corroborates',
            label: 'corroboration indépendante',
          });
        }
      }
    }

    return {
      project_id: projectId,
      generated_at: new Date().toISOString(),
      nodes: [...nodes.values()],
      edges,
      summary: {
        verified_evidence_total: evidences.length,
        evidence_in_graph: kept.length,
        per_hypothesis_limit: limit,
        truncated: kept.length < evidences.length,
        documents_count: [...nodes.values()].filter((n) => n.type === 'document').length,
        sources_count: [...nodes.values()].filter((n) => n.type === 'source').length,
        hypotheses_count: [...nodes.values()].filter((n) => n.type === 'hypothesis').length,
        corroborations_count: edges.filter((e) => e.type === 'corroborates').length,
        contradictions_count: edges.filter((e) => e.type === 'contradicts').length,
        common_origins_count: edges.filter((e) => e.type === 'common_origin').length,
      },
      methodological_note:
        'Graphe déterministe construit uniquement à partir des preuves vérifiées persistées. Corroboration = même hypothèse, même polarité, sources indépendantes distinctes. Origine commune = citation identique (même quote_hash). Aucun lien n’est inventé.',
    };
  }
}
