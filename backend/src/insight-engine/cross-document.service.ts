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
}
