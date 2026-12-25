import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Échappement HTML systématique.
 *
 * Le rapport est généré par interpolation de chaînes, puis ouvert dans un
 * document de même origine (`blob:`). Toute valeur non échappée provenant de
 * la base (nom de projet, contenu d'hypothèse, libellé de source, réponse IA)
 * devient donc un vecteur de XSS stocké capable d'agir au nom de l'utilisateur.
 */
export function esc(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface DecisionRecommendation {
  priority: 'HIGH' | 'MEDIUM' | 'INFO';
  category:
    | 'SCOPING'
    | 'REVIEW'
    | 'HYPOTHESIS'
    | 'THREAT'
    | 'OPPORTUNITY'
    | 'SIGNAL'
    | 'QUALITY';
  title: string;
  rationale: string;
  action: string;
}

export interface DecisionBrief {
  generated_at: string;
  project: {
    id: string;
    nom: string;
    description: string | null;
    problematique: string | null;
    monitoring_type: string;
    keywords: string[];
    frequency: string;
    start_date: string;
  };
  scoping: {
    objectives_count: number;
    axes_count: number;
    hypotheses_count: number;
    plans_count: number;
    sources_count: number;
    perimeters: Array<{ id: string; name: string; type: string; value: string }>;
    stakeholders: Array<{ id: string; role: string; nom: string; email: string }>;
    competitors: Array<{ id: string; name: string; type: string; website: string | null }>;
    keyword_counts: { required: number; context: number; excluded: number };
    objectives: Array<{
      id: string;
      content: string;
      priority: number;
      axes: Array<{
        id: string;
        name: string;
        description: string | null;
        hypotheses: Array<{
          id: string;
          content: string;
          qcv_status: string;
          qcv_score: number | null;
          qcv_reason: string | null;
          verified_evidence_count: number;
          exploitable_evidence_count: number;
          excluded_low_relevance_count: number;
          independent_evidence_count: number;
          plans_count: number;
          sources: Array<{ label: string; type: string; url: string | null }>;
        }>;
      }>;
    }>;
  };
  pipeline: {
    total_raw: number;
    total_processed: number;
    total_skipped: number;
    total_enriched: number;
    avg_relevance: number;
    qualification_counts: { KEEP: number; REVIEW: number; EXCLUDE: number };
    pending_reviews: number;
    hypotheses_supported: number;
    hypotheses_contradicted: number;
    hypotheses_partial: number;
    hypotheses_open: number;
    hypotheses_research: number;
  };
  craap: {
    evaluated_count: number;
    dimensions: Record<
      'currency' | 'relevance' | 'authority' | 'accuracy' | 'purpose',
      { assessed: number; unknown: number; other: number }
    >;
  };
  strategic: {
    summary: {
      total: number;
      by_category: {
        OPPORTUNITY: number;
        THREAT: number;
        RISK: number;
        ADVANTAGE: number;
      };
      by_status: { PROPOSED: number; VALIDATED: number; REJECTED: number };
    };
    opportunities: Array<StrategicBriefItem>;
    threats: Array<StrategicBriefItem>;
    risks: Array<StrategicBriefItem>;
    advantages: Array<StrategicBriefItem>;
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
  }>;
  trends: Array<{
    entity_name: string;
    entity_type: string;
    frequency: number;
    source_count: number;
    date: string;
  }>;
  top_insights: Array<{
    id: string;
    summary: string | null;
    answer: string | null;
    sentiment: string | null;
    hypothesis_impact: string | null;
    relevance_score: number | null;
  }>;
  recommendations: DecisionRecommendation[];
}

interface StrategicBriefItem {
  id: string;
  category: string;
  status: string;
  title: string;
  description: string;
  evidence_count: number;
  created_at: string;
  evidence: Array<{
    id: string;
    claim: string;
    quote: string;
    polarity: string | null;
    source_url: string | null;
  }>;
}

const IMPACT_LABELS: Record<string, string> = {
  OPEN: 'Ouverte',
  PARTIALLY_SUPPORTED: 'Partiellement supportée',
  SUPPORTED: 'Supportée',
  CONTRADICTED: 'Contredite',
  NEEDS_MORE_RESEARCH: 'À approfondir',
};

const IMPACT_COLORS: Record<string, string> = {
  OPEN: '#64748b',
  PARTIALLY_SUPPORTED: '#d97706',
  SUPPORTED: '#059669',
  CONTRADICTED: '#dc2626',
  NEEDS_MORE_RESEARCH: '#7c3aed',
};

const STATUS_LABELS: Record<string, string> = {
  PROPOSED: 'Proposé',
  VALIDATED: 'Validé',
  REJECTED: 'Rejeté',
};

function safeHref(url?: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

@Injectable()
export class ReportsService {
  constructor(private prisma: PrismaService) {}

  async getProjectName(projectId: string) {
    return this.prisma.project.findUnique({
      where: { id: projectId },
      select: { nom: true },
    });
  }

  /**
   * Construit le dossier complet d'analyse et d'aide à la décision à partir
   * des seules données persistées du projet.
   *
   * Principes respectés :
   * - aucune fusion d'indicateurs (Qualification ≠ QCV ≠ CRAAP ≠ Signaux faibles) ;
   * - aucune donnée inventée : chaque recommandation s'appuie sur un comptage réel ;
   * - isolation stricte par `project_id`.
   */
  async buildDecisionBrief(projectId: string): Promise<DecisionBrief> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        objectives: {
          include: {
            axes: {
              include: {
                hypotheses: {
                  include: {
                    collection_plans: { include: { sources: true } },
                  },
                },
              },
            },
          },
          orderBy: { priority: 'asc' },
        },
        perimeters: true,
        stakeholders: {
          include: { user: { select: { id: true, nom: true, email: true } } },
        },
        qualification_competitors: {
          where: { is_active: true },
          orderBy: { name: 'asc' },
        },
        qualification_keywords: {
          where: { is_active: true },
          select: { group: true },
        },
      },
    });

    if (!project) throw new NotFoundException('Projet introuvable');

    const [
      totalRaw,
      totalProcessed,
      totalSkipped,
      totalEnriched,
      enrichedItems,
      hypothesisEvals,
      latestQualifications,
      craapRows,
      strategicRows,
      weakSignals,
      trendPoints,
    ] = await Promise.all([
      this.prisma.rawItem.count({ where: { project_id: projectId } }),
      this.prisma.processedItem.count({ where: { project_id: projectId } }),
      this.prisma.processedItem.count({
        where: { project_id: projectId, processing_status: 'SKIPPED' },
      }),
      this.prisma.enrichedItem.count({ where: { project_id: projectId } }),
      this.prisma.enrichedItem.findMany({
        where: { project_id: projectId },
        orderBy: { relevance_score: 'desc' },
        take: 50,
      }),
      this.prisma.hypothesisEvaluation.findMany({
        where: { project_id: projectId },
      }),
      this.prisma.documentQualification.findMany({
        where: { project_id: projectId },
        orderBy: [{ evaluated_at: 'desc' }, { created_at: 'desc' }],
        select: {
          id: true,
          processed_item_id: true,
          decision: true,
          reviews: { select: { id: true }, take: 1 },
        },
      }),
      this.prisma.craapEvaluation.findMany({
        where: { project_id: projectId },
        select: {
          currency_status: true,
          relevance_status: true,
          authority_status: true,
          accuracy_status: true,
          purpose_status: true,
        },
      }),
      this.prisma.insight.findMany({
        where: { project_id: projectId, type: 'STRATEGIC' },
        orderBy: [{ created_at: 'desc' }],
        include: {
          evidenceLinks: {
            include: {
              evidence: {
                select: {
                  id: true,
                  claim: true,
                  quote: true,
                  polarity: true,
                  source_url: true,
                },
              },
            },
            take: 5,
          },
        },
      }),
      this.prisma.weakSignal.findMany({
        where: { project_id: projectId },
        orderBy: { score: 'desc' },
        take: 15,
      }),
      this.prisma.trendPoint.findMany({
        where: { project_id: projectId },
        orderBy: [{ date: 'desc' }, { frequency: 'desc' }],
        take: 60,
      }),
    ]);

    // Dernière qualification par document (append-only).
    const qualByItem = new Map<
      string,
      { decision: string; reviewed: boolean }
    >();
    for (const q of latestQualifications) {
      if (!qualByItem.has(q.processed_item_id)) {
        qualByItem.set(q.processed_item_id, {
          decision: q.decision,
          reviewed: q.reviews.length > 0,
        });
      }
    }
    const qualificationCounts = { KEEP: 0, REVIEW: 0, EXCLUDE: 0 };
    let pendingReviews = 0;
    for (const q of qualByItem.values()) {
      if (q.decision === 'KEEP') qualificationCounts.KEEP++;
      else if (q.decision === 'REVIEW') {
        qualificationCounts.REVIEW++;
        if (!q.reviewed) pendingReviews++;
      } else if (q.decision === 'EXCLUDE') qualificationCounts.EXCLUDE++;
    }

    // CRAAP — comptes strictement par dimension, jamais fusionnés en score global.
    const countDim = (values: string[]) => {
      let assessed = 0;
      let unknown = 0;
      let other = 0;
      for (const v of values) {
        if (v === 'ASSESSED' || v === 'SCORED' || v === 'OK') assessed++;
        else if (v === 'UNKNOWN') unknown++;
        else other++;
      }
      return { assessed, unknown, other };
    };
    const craapSummary = {
      evaluated_count: craapRows.length,
      dimensions: {
        currency: countDim(craapRows.map((c) => c.currency_status)),
        relevance: countDim(craapRows.map((c) => c.relevance_status)),
        authority: countDim(craapRows.map((c) => c.authority_status)),
        accuracy: countDim(craapRows.map((c) => c.accuracy_status)),
        purpose: countDim(craapRows.map((c) => c.purpose_status)),
      },
    };

    // Structuration du cadrage (objectifs → axes → hypothèses → plans/sources).
    let axesCount = 0;
    let hypothesesCount = 0;
    let plansCount = 0;
    let sourcesCount = 0;
    const hypStatusCounts = {
      SUPPORTED: 0,
      CONTRADICTED: 0,
      PARTIALLY_SUPPORTED: 0,
      OPEN: 0,
      NEEDS_MORE_RESEARCH: 0,
    };

    const objectives = (project.objectives ?? []).map((obj) => ({
      id: obj.id,
      content: obj.content,
      priority: obj.priority,
      axes: (obj.axes ?? []).map((axe) => {
        axesCount++;
        return {
          id: axe.id,
          name: axe.name,
          description: axe.description ?? null,
          hypotheses: (axe.hypotheses ?? []).map((hyp) => {
            hypothesesCount++;
            const eval_ = hypothesisEvals.find(
              (e) => e.hypothesis_id === hyp.id,
            );
            const status = eval_?.status ?? 'OPEN';
            if (status in hypStatusCounts) {
              hypStatusCounts[status as keyof typeof hypStatusCounts]++;
            }
            const plans = hyp.collection_plans ?? [];
            plansCount += plans.length;
            const sources = plans.flatMap((p) =>
              (p.sources ?? []).map((s) => ({
                label: s.source_label,
                type: s.source_type,
                url: s.source_url ?? null,
              })),
            );
            sourcesCount += sources.length;
            return {
              id: hyp.id,
              content: hyp.content,
              qcv_status: status,
              qcv_score:
                eval_?.weighted_score != null
                  ? Number(eval_.weighted_score)
                  : null,
              qcv_reason: eval_?.status_reason ?? null,
              verified_evidence_count:
                eval_?.verified_evidence_count ?? eval_?.evidence_count ?? 0,
              exploitable_evidence_count:
                eval_?.exploitable_evidence_count ??
                eval_?.verified_evidence_count ??
                0,
              excluded_low_relevance_count:
                eval_?.excluded_low_relevance_count ?? 0,
              independent_evidence_count:
                eval_?.independent_evidence_count ?? 0,
              plans_count: plans.length,
              sources: sources.slice(0, 8),
            };
          }),
        };
      }),
    }));

    // Mots-clés de qualification par groupe.
    const keywordCounts = { required: 0, context: 0, excluded: 0 };
    for (const kw of project.qualification_keywords ?? []) {
      if (kw.group === 'REQUIRED') keywordCounts.required++;
      else if (kw.group === 'CONTEXT') keywordCounts.context++;
      else if (kw.group === 'EXCLUDED') keywordCounts.excluded++;
    }

    // Insights stratégiques (Opportunités, Menaces, Risques, Avantages).
    const toBriefItem = (row: (typeof strategicRows)[number]): StrategicBriefItem => ({
      id: row.id,
      category: row.category ?? 'OPPORTUNITY',
      status: row.status ?? 'PROPOSED',
      title: row.title,
      description: row.description,
      evidence_count: row.evidenceLinks.length || row.evidence_count,
      created_at: row.created_at.toISOString(),
      evidence: row.evidenceLinks.map((l) => ({
        id: l.evidence.id,
        claim: l.evidence.claim,
        quote: l.evidence.quote,
        polarity: l.evidence.polarity ?? null,
        source_url: l.evidence.source_url ?? null,
      })),
    });

    const strategicItems = strategicRows.map(toBriefItem);
    const opportunities = strategicItems.filter((i) => i.category === 'OPPORTUNITY');
    const threats = strategicItems.filter((i) => i.category === 'THREAT');
    const risks = strategicItems.filter((i) => i.category === 'RISK');
    const advantages = strategicItems.filter((i) => i.category === 'ADVANTAGE');

    const byStatus = { PROPOSED: 0, VALIDATED: 0, REJECTED: 0 };
    for (const i of strategicItems) {
      if (i.status === 'PROPOSED') byStatus.PROPOSED++;
      else if (i.status === 'VALIDATED') byStatus.VALIDATED++;
      else if (i.status === 'REJECTED') byStatus.REJECTED++;
    }

    // Tendances uniques les plus récentes (une ligne par entité/sujet).
    const latestTrendByKey = new Map<
      string,
      {
        entity_name: string;
        entity_type: string;
        frequency: number;
        source_count: number;
        date: string;
      }
    >();
    for (const tp of trendPoints) {
      const key = `${tp.entity_type}:${tp.entity_name}`;
      if (!latestTrendByKey.has(key)) {
        latestTrendByKey.set(key, {
          entity_name: tp.entity_name,
          entity_type: tp.entity_type,
          frequency: tp.frequency,
          source_count: tp.source_count,
          date: tp.date.toISOString(),
        });
      }
    }
    const trends = [...latestTrendByKey.values()]
      .sort((a, b) => b.frequency - a.frequency)
      .slice(0, 12);

    const avgRelevance =
      enrichedItems.length > 0
        ? Math.round(
            (enrichedItems.reduce((acc, i) => acc + (i.relevance_score ?? 0), 0) /
              enrichedItems.length) *
              1000,
          ) / 1000
        : 0;

    // Recommandations déterministes d'aide à la décision (zéro hallucination).
    const recommendations: DecisionRecommendation[] = [];

    if (!project.problematique || objectives.length === 0 || hypothesesCount === 0) {
      recommendations.push({
        priority: 'HIGH',
        category: 'SCOPING',
        title: 'Compléter le cadrage stratégique du projet',
        rationale:
          'Une problématique, au moins un objectif et une hypothèse testable sont nécessaires pour orienter la collecte et l’évaluation QCV.',
        action:
          'Renseigner la problématique, les objectifs, les axes et les hypothèses depuis la fiche projet.',
      });
    }
    if ((project.perimeters ?? []).length === 0) {
      recommendations.push({
        priority: 'MEDIUM',
        category: 'SCOPING',
        title: 'Définir le périmètre de veille',
        rationale:
          'Aucun périmètre (géographique, sectoriel, temporel) n’est déclaré, ce qui affaiblit le filtrage du bruit.',
        action: 'Ajouter un ou plusieurs périmètres dans la configuration du projet.',
      });
    }
    if (pendingReviews > 0) {
      recommendations.push({
        priority: 'HIGH',
        category: 'REVIEW',
        title: `Arbitrer ${pendingReviews} document(s) en attente de revue humaine`,
        rationale:
          'Des documents qualifiés REVIEW bloquent potentiellement l’enrichissement IA tant qu’ils ne sont pas approuvés ou rejetés.',
        action: 'Ouvrir la file « Documents à examiner » et motiver chaque décision.',
      });
    }
    if (hypStatusCounts.CONTRADICTED > 0) {
      recommendations.push({
        priority: 'HIGH',
        category: 'HYPOTHESIS',
        title: `Réviser ${hypStatusCounts.CONTRADICTED} hypothèse(s) contredite(s)`,
        rationale:
          'Les preuves vérifiées collectées contredisent au moins une hypothèse stratégique active.',
        action:
          'Examiner les preuves contradictoires et ajuster la stratégie ou les plans de collecte.',
      });
    }
    if (hypStatusCounts.NEEDS_MORE_RESEARCH > 0 || hypStatusCounts.OPEN > 0) {
      const n = hypStatusCounts.NEEDS_MORE_RESEARCH + hypStatusCounts.OPEN;
      recommendations.push({
        priority: 'MEDIUM',
        category: 'HYPOTHESIS',
        title: `Renforcer la collecte sur ${n} hypothèse(s) non tranchée(s)`,
        rationale:
          'Les preuves indépendantes sont encore insuffisantes pour conclure via QCV.',
        action:
          'Diversifier les sources indépendantes (RSS, Web, PDF, API) ou uploader des rapports de référence.',
      });
    }
    const activeThreats = threats.filter((t) => t.status !== 'REJECTED');
    const activeRisks = risks.filter((r) => r.status !== 'REJECTED');
    if (activeThreats.length > 0 || activeRisks.length > 0) {
      recommendations.push({
        priority: 'HIGH',
        category: 'THREAT',
        title: `Traiter ${activeThreats.length} menace(s) et ${activeRisks.length} risque(s) sourcés`,
        rationale:
          'Des menaces ou risques appuyés par des citations vérifiées ont été persistés et requièrent une validation analyste.',
        action:
          'Valider/rejeter chaque item dans « Synthèse stratégique » et affecter un plan d’atténuation aux parties prenantes.',
      });
    }
    const activeOpps = opportunities.filter((o) => o.status !== 'REJECTED');
    if (activeOpps.length > 0) {
      recommendations.push({
        priority: 'MEDIUM',
        category: 'OPPORTUNITY',
        title: `Prioriser ${activeOpps.length} opportunité(s) identifiée(s)`,
        rationale:
          'Des opportunités stratégiques reliées à des preuves vérifiées peuvent alimenter la feuille de route décisionnelle.',
        action:
          'Valider les opportunités majeures et les confronter aux capacités/avantages identifiés.',
      });
    }
    const strongWeakSignals = weakSignals.filter((w) => w.score >= 0.5);
    if (strongWeakSignals.length > 0) {
      recommendations.push({
        priority: 'MEDIUM',
        category: 'SIGNAL',
        title: `Surveiller ${strongWeakSignals.length} signal(aux) faible(s) à fort potentiel`,
        rationale:
          'Ces entités ou sujets cumulent nouveauté, croissance ou recouvrement multi-sources (score ≥ 0,50).',
        action:
          'Créer des mots-clés dédiés ou un plan de collecte ciblé pour suivre leur confirmation.',
      });
    }
    if (totalProcessed > 0 && totalSkipped / totalProcessed >= 0.25) {
      const pct = Math.round((totalSkipped / totalProcessed) * 100);
      recommendations.push({
        priority: 'MEDIUM',
        category: 'QUALITY',
        title: `Réduire le bruit technique (${pct}% de documents ignorés)`,
        rationale: `${totalSkipped} document(s) sur ${totalProcessed} ont été écartés au prétraitement (vides, incomplets ou parasites).`,
        action:
          'Consulter l’écran « Bruit » et ajuster les sources peu fiables ou trop généralistes.',
      });
    }
    if (totalEnriched > 0 && craapRows.length === 0) {
      recommendations.push({
        priority: 'INFO',
        category: 'QUALITY',
        title: 'Compléter l’évaluation de crédibilité CRAAP',
        rationale:
          'Aucune évaluation CRAAP n’est enregistrée ; la crédibilité du contenu reste distincte du QCV et de la fiabilité des sources.',
        action:
          'Lancer des évaluations CRAAP sur les documents clés depuis l’onglet CRAAP.',
      });
    }

    return {
      generated_at: new Date().toISOString(),
      project: {
        id: project.id,
        nom: project.nom,
        description: project.description ?? null,
        problematique: project.problematique ?? null,
        monitoring_type: project.monitoring_type,
        keywords: project.keywords ?? [],
        frequency: project.frequency,
        start_date: project.start_date.toISOString(),
      },
      scoping: {
        objectives_count: objectives.length,
        axes_count: axesCount,
        hypotheses_count: hypothesesCount,
        plans_count: plansCount,
        sources_count: sourcesCount,
        perimeters: (project.perimeters ?? []).map((p) => ({
          id: p.id,
          name: p.name,
          type: p.type,
          value: p.value,
        })),
        stakeholders: (project.stakeholders ?? []).map((s) => ({
          id: s.id,
          role: s.role,
          nom: s.user?.nom ?? 'Utilisateur',
          email: s.user?.email ?? '',
        })),
        competitors: (project.qualification_competitors ?? []).map((c) => ({
          id: c.id,
          name: c.name,
          type: c.type,
          website: c.website ?? null,
        })),
        keyword_counts: keywordCounts,
        objectives,
      },
      pipeline: {
        total_raw: totalRaw,
        total_processed: totalProcessed,
        total_skipped: totalSkipped,
        total_enriched: totalEnriched,
        avg_relevance: avgRelevance,
        qualification_counts: qualificationCounts,
        pending_reviews: pendingReviews,
        hypotheses_supported: hypStatusCounts.SUPPORTED,
        hypotheses_contradicted: hypStatusCounts.CONTRADICTED,
        hypotheses_partial: hypStatusCounts.PARTIALLY_SUPPORTED,
        hypotheses_open: hypStatusCounts.OPEN,
        hypotheses_research: hypStatusCounts.NEEDS_MORE_RESEARCH,
      },
      craap: craapSummary,
      strategic: {
        summary: {
          total: strategicItems.length,
          by_category: {
            OPPORTUNITY: opportunities.length,
            THREAT: threats.length,
            RISK: risks.length,
            ADVANTAGE: advantages.length,
          },
          by_status: byStatus,
        },
        opportunities,
        threats,
        risks,
        advantages,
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
        explanation: w.explanation ?? null,
        first_seen_at: w.first_seen_at.toISOString(),
        last_seen_at: w.last_seen_at.toISOString(),
      })),
      trends,
      top_insights: enrichedItems
        .filter((i) => i.answer || i.summary)
        .slice(0, 12)
        .map((i) => ({
          id: i.id,
          summary: i.summary ?? null,
          answer: i.answer ?? null,
          sentiment: i.sentiment ?? null,
          hypothesis_impact: i.hypothesis_impact ?? null,
          relevance_score: i.relevance_score ?? null,
        })),
      recommendations,
    };
  }

  async generateProjectReport(projectId: string): Promise<string> {
    const brief = await this.buildDecisionBrief(projectId);
    const { project, scoping, pipeline, craap, strategic, weak_signals, trends, top_insights, recommendations } = brief;

    const now = new Date(brief.generated_at).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });

    const renderStrategicBucket = (
      label: string,
      color: string,
      bg: string,
      items: StrategicBriefItem[],
    ) => `
      <div style="border:1px solid #e2e8f0;border-top:3px solid ${color};border-radius:8px;padding:16px;background:#ffffff;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <h3 style="font-size:14px;font-weight:700;color:${color};text-transform:uppercase;letter-spacing:0.5px;">${esc(label)}</h3>
          <span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:${bg};color:${color};">${items.length}</span>
        </div>
        ${
          items.length === 0
            ? '<p style="font-size:12px;color:#94a3b8;font-style:italic;">Aucun élément persisté avec preuve vérifiée.</p>'
            : items
                .slice(0, 8)
                .map(
                  (item) => `
          <div style="margin-bottom:12px;padding:10px;background:#f8fafc;border-radius:6px;border:1px solid #e2e8f0;">
            <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:4px;">
              <strong style="font-size:12px;color:#0f172a;">${esc(item.title)}</strong>
              <span style="font-size:10px;font-weight:600;color:#475569;white-space:nowrap;">${esc(STATUS_LABELS[item.status] ?? item.status)}</span>
            </div>
            <p style="font-size:11px;color:#475569;margin-bottom:6px;">${esc(item.description)}</p>
            ${
              item.evidence.length > 0
                ? `<div style="border-left:2px solid ${color};padding-left:8px;margin-top:6px;">
                    ${item.evidence
                      .slice(0, 2)
                      .map((e) => {
                        const href = safeHref(e.source_url);
                        return `<p style="font-size:10px;color:#64748b;font-style:italic;margin:2px 0;">« ${esc(e.quote.slice(0, 180))}${e.quote.length > 180 ? '…' : ''} »${href ? ` <a href="${esc(href)}" style="color:#2563eb;">source</a>` : ''}</p>`;
                      })
                      .join('')}
                  </div>`
                : ''
            }
          </div>`,
                )
                .join('')
        }
      </div>`;

    const objectivesHtml = scoping.objectives
      .map(
        (obj) => `
        <div style="margin-bottom:20px;padding:16px;background:white;border:1px solid #e2e8f0;border-radius:8px;">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;padding-bottom:8px;border-bottom:2px solid #0f172a;">
            <span style="font-size:11px;font-weight:700;padding:2px 10px;border-radius:999px;background:#e2e8f0;color:#0f172a;">Objectif ${obj.priority}</span>
            <span style="font-size:14px;font-weight:700;color:#0f172a;">${esc(obj.content)}</span>
          </div>
          ${obj.axes
            .map(
              (axe) => `
            <div style="margin-left:12px;margin-bottom:10px;">
              <p style="font-size:13px;font-weight:600;color:#1e293b;margin-bottom:6px;">Axe — ${esc(axe.name)}</p>
              ${axe.hypotheses
                .map((hyp) => {
                  const color = IMPACT_COLORS[hyp.qcv_status] ?? '#64748b';
                  const label = IMPACT_LABELS[hyp.qcv_status] ?? 'Ouverte';
                  const qcv =
                    hyp.qcv_score != null ? hyp.qcv_score.toFixed(2) : '—';
                  return `
                  <div style="margin-left:14px;margin-bottom:10px;padding:12px;background:#f8fafc;border-left:3px solid ${color};border-radius:4px;">
                    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:4px;">
                      <span style="font-size:10px;font-weight:700;padding:2px 8px;border-radius:999px;background:${color}1f;color:${color};">${esc(label)}</span>
                      <span style="font-size:10px;color:#475569;">QCV ${qcv} · ${hyp.exploitable_evidence_count}/${hyp.verified_evidence_count} preuve(s) exploitable(s) · ${hyp.independent_evidence_count} source(s) indép.</span>
                    </div>
                    <p style="font-size:12px;color:#0f172a;">${esc(hyp.content)}</p>
                    ${hyp.qcv_reason ? `<p style="font-size:10px;color:#64748b;margin-top:4px;">Motif : ${esc(hyp.qcv_reason)}</p>` : ''}
                  </div>`;
                })
                .join('')}
            </div>`,
            )
            .join('')}
        </div>`,
      )
      .join('');

    const signalsHtml = weak_signals
      .map(
        (s) => `
        <tr>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:600;color:#0f172a;">${esc(s.entity_name)}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:11px;color:#64748b;">${esc(s.entity_type)}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:700;color:#0f766e;">${s.score.toFixed(2)}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:11px;color:#475569;">N:${s.novelty_score.toFixed(2)} · C:${s.growth_score.toFixed(2)} · MS:${s.cross_source_score.toFixed(2)} · F:${s.frequency_score.toFixed(2)}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:11px;color:#475569;">${s.mention_count} mention(s) / ${s.source_count} source(s)</td>
        </tr>`,
      )
      .join('');

    const recColor: Record<string, string> = {
      HIGH: '#dc2626',
      MEDIUM: '#d97706',
      INFO: '#2563eb',
    };
    const recLabel: Record<string, string> = {
      HIGH: 'Priorité haute',
      MEDIUM: 'Priorité moyenne',
      INFO: 'Information',
    };
    const recsHtml = recommendations
      .map(
        (r) => `
        <div style="padding:12px 14px;border:1px solid #e2e8f0;border-left:4px solid ${recColor[r.priority] ?? '#64748b'};border-radius:6px;margin-bottom:10px;background:#ffffff;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">
            <strong style="font-size:13px;color:#0f172a;">${esc(r.title)}</strong>
            <span style="font-size:10px;font-weight:700;color:${recColor[r.priority] ?? '#64748b'};text-transform:uppercase;">${esc(recLabel[r.priority] ?? r.priority)}</span>
          </div>
          <p style="font-size:12px;color:#475569;margin-bottom:4px;">${esc(r.rationale)}</p>
          <p style="font-size:11px;color:#0f172a;"><strong>Action :</strong> ${esc(r.action)}</p>
        </div>`,
      )
      .join('');

    const insightsHtml = top_insights
      .map((item, i) => {
        const pct = Math.round((item.relevance_score ?? 0) * 100);
        const impact = item.hypothesis_impact ?? 'OPEN';
        const color = IMPACT_COLORS[impact] ?? '#64748b';
        return `
        <tr style="background:${i % 2 === 0 ? '#ffffff' : '#f8fafc'};">
          <td style="padding:8px 10px;font-size:11px;color:#1e293b;border-bottom:1px solid #e2e8f0;">${esc((item.summary ?? item.answer ?? 'Sans résumé').slice(0, 140))}</td>
          <td style="padding:8px 10px;font-size:11px;font-weight:700;color:${color};border-bottom:1px solid #e2e8f0;">${esc(IMPACT_LABELS[impact] ?? impact)}</td>
          <td style="padding:8px 10px;font-size:11px;font-weight:700;color:#059669;border-bottom:1px solid #e2e8f0;">${pct}%</td>
        </tr>`;
      })
      .join('');

    return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <title>Rapport décisionnel de veille — ${esc(project.nom)}</title>
  <style>
    * { margin:0; padding:0; box-sizing:border-box; }
    body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; color:#0f172a; background:#ffffff; font-size:13px; line-height:1.55; }
    h2 { font-size:16px; font-weight:700; color:#0f172a; margin-bottom:14px; padding-bottom:6px; border-bottom:2px solid #e2e8f0; }
    section { margin-bottom:28px; page-break-inside: avoid; }
    table { width:100%; border-collapse:collapse; }
    th { padding:8px 10px; text-align:left; font-size:10px; font-weight:700; color:#64748b; text-transform:uppercase; background:#f1f5f9; border-bottom:1px solid #e2e8f0; }
    .grid-2 { display:grid; grid-template-columns:1fr 1fr; gap:14px; }
    .kpi-grid { display:grid; grid-template-columns:repeat(4, 1fr); gap:12px; margin-top:18px; }
    .kpi { background:rgba(255,255,255,0.1); padding:10px 12px; border-radius:8px; }
    @media print {
      body { padding:16px !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .grid-2 { grid-template-columns:1fr 1fr; }
    }
  </style>
</head>
<body style="padding:36px;max-width:980px;margin:0 auto;">

  <!-- En-tête exécutif -->
  <div style="background:#0f172a;color:#ffffff;padding:28px;border-radius:12px;margin-bottom:28px;">
    <p style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:2px;color:#94a3b8;margin-bottom:6px;">Rapport d'analyse & d'aide à la décision — VeilleAI</p>
    <h1 style="font-size:26px;font-weight:800;margin-bottom:6px;">${esc(project.nom)}</h1>
    <p style="font-size:12px;color:#cbd5e1;">Type : ${esc(project.monitoring_type)} · Fréquence : ${esc(project.frequency)} · Généré le ${now}</p>
    <div class="kpi-grid">
      <div class="kpi"><p style="font-size:10px;color:#94a3b8;text-transform:uppercase;">Collectés / Traités</p><p style="font-size:20px;font-weight:700;">${pipeline.total_raw} / ${pipeline.total_processed}</p></div>
      <div class="kpi"><p style="font-size:10px;color:#94a3b8;text-transform:uppercase;">Enrichis IA</p><p style="font-size:20px;font-weight:700;">${pipeline.total_enriched}</p></div>
      <div class="kpi"><p style="font-size:10px;color:#94a3b8;text-transform:uppercase;">Insights stratégiques</p><p style="font-size:20px;font-weight:700;">${strategic.summary.total}</p></div>
      <div class="kpi"><p style="font-size:10px;color:#94a3b8;text-transform:uppercase;">Signaux faibles</p><p style="font-size:20px;font-weight:700;">${weak_signals.length}</p></div>
    </div>
  </div>

  <!-- 1. Cadrage du projet -->
  <section>
    <h2>1. Cadrage stratégique du projet</h2>
    ${project.problematique ? `<p style="margin-bottom:10px;"><strong>Problématique :</strong> ${esc(project.problematique)}</p>` : '<p style="margin-bottom:10px;color:#64748b;font-style:italic;">Problématique non renseignée.</p>'}
    ${project.description ? `<p style="margin-bottom:10px;color:#475569;">${esc(project.description)}</p>` : ''}
    <div class="grid-2" style="margin-top:12px;">
      <div style="padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
        <p style="font-size:11px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Périmètres (${scoping.perimeters.length})</p>
        ${scoping.perimeters.length ? scoping.perimeters.map((p) => `<p style="font-size:12px;">• <strong>${esc(p.name)}</strong> <span style="color:#64748b;">(${esc(p.type)}${p.value && p.value !== p.name ? ` : ${esc(p.value)}` : ''})</span></p>`).join('') : '<p style="font-size:11px;color:#94a3b8;">Aucun périmètre défini.</p>'}
      </div>
      <div style="padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
        <p style="font-size:11px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Parties prenantes (${scoping.stakeholders.length}) & Concurrents (${scoping.competitors.length})</p>
        ${scoping.stakeholders.map((s) => `<p style="font-size:12px;">• ${esc(s.nom)} <span style="color:#64748b;">(${esc(s.role)})</span></p>`).join('') || '<p style="font-size:11px;color:#94a3b8;">Aucune partie prenante assignée.</p>'}
        ${scoping.competitors.length ? `<p style="font-size:11px;color:#475569;margin-top:6px;"><strong>Concurrents suivis :</strong> ${scoping.competitors.map((c) => esc(c.name)).join(', ')}</p>` : ''}
      </div>
    </div>
  </section>

  <!-- 2. Matrice stratégique (Opportunités / Menaces / Risques / Avantages) -->
  <section>
    <h2>2. Opportunités, menaces, risques et avantages (sourcés)</h2>
    <p style="font-size:11px;color:#64748b;margin-bottom:12px;">Indicateur qualitatif distinct de la Qualification, du QCV et de CRAAP. Aucun score global n'est calculé.</p>
    <div class="grid-2">
      ${renderStrategicBucket('Opportunités', '#059669', '#ecfdf5', strategic.opportunities)}
      ${renderStrategicBucket('Menaces', '#dc2626', '#fef2f2', strategic.threats)}
      ${renderStrategicBucket('Risques', '#d97706', '#fffbeb', strategic.risks)}
      ${renderStrategicBucket('Avantages', '#2563eb', '#eff6ff', strategic.advantages)}
    </div>
  </section>

  <!-- 3. Signaux faibles & Tendances -->
  <section>
    <h2>3. Signaux faibles et tendances émergentes</h2>
    ${
      weak_signals.length > 0
        ? `<table>
            <thead>
              <tr>
                <th>Entité / Sujet</th>
                <th>Type</th>
                <th>Score</th>
                <th>Décomposition (N/C/MS/F)</th>
                <th>Couverture</th>
              </tr>
            </thead>
            <tbody>${signalsHtml}</tbody>
          </table>`
        : '<p style="font-size:12px;color:#94a3b8;font-style:italic;">Aucun signal faible détecté pour le moment.</p>'
    }
    ${
      trends.length > 0
        ? `<div style="margin-top:14px;padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
            <p style="font-size:11px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Principales tendances observées</p>
            <p style="font-size:12px;color:#1e293b;">${trends.map((t) => `<strong>${esc(t.entity_name)}</strong> (${t.frequency} occ. / ${t.source_count} src)`).join(' · ')}</p>
          </div>`
        : ''
    }
  </section>

  <!-- 4. Structure stratégique & Hypothèses QCV -->
  <section>
    <h2>4. Objectifs, axes et évaluations QCV des hypothèses</h2>
    ${objectivesHtml || '<p style="color:#94a3b8;font-style:italic;">Aucun objectif défini.</p>'}
  </section>

  <!-- 5. Qualité des données, bruit & crédibilité CRAAP (séparés) -->
  <section>
    <h2>5. Qualité des données, bruit et crédibilité CRAAP</h2>
    <div class="grid-2">
      <div style="padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
        <p style="font-size:11px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Qualification & Bruit (indicateurs séparés)</p>
        <p style="font-size:12px;">KEEP : <strong>${pipeline.qualification_counts.KEEP}</strong> · REVIEW : <strong>${pipeline.qualification_counts.REVIEW}</strong> (dont <strong>${pipeline.pending_reviews}</strong> non arbitré(s)) · EXCLUDE : <strong>${pipeline.qualification_counts.EXCLUDE}</strong></p>
        <p style="font-size:12px;margin-top:4px;">Ignorés au prétraitement : <strong>${pipeline.total_skipped}</strong> / ${pipeline.total_processed}</p>
        <p style="font-size:12px;margin-top:4px;">Pertinence documentaire moyenne (non QCV) : <strong>${Math.round(pipeline.avg_relevance * 100)}%</strong></p>
      </div>
      <div style="padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
        <p style="font-size:11px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Crédibilité CRAAP (${craap.evaluated_count} évaluation(s))</p>
        <p style="font-size:11px;color:#475569;">Currency : ${craap.dimensions.currency.assessed} évalué(s) / ${craap.dimensions.currency.unknown} inconnu(s)</p>
        <p style="font-size:11px;color:#475569;">Relevance : ${craap.dimensions.relevance.assessed} évalué(s) / ${craap.dimensions.relevance.unknown} inconnu(s)</p>
        <p style="font-size:11px;color:#475569;">Authority : ${craap.dimensions.authority.assessed} évalué(s) / ${craap.dimensions.authority.unknown} inconnu(s)</p>
        <p style="font-size:11px;color:#475569;">Accuracy : ${craap.dimensions.accuracy.assessed} évalué(s) / ${craap.dimensions.accuracy.unknown} inconnu(s)</p>
        <p style="font-size:11px;color:#475569;">Purpose : ${craap.dimensions.purpose.assessed} évalué(s) / ${craap.dimensions.purpose.unknown} inconnu(s)</p>
      </div>
    </div>
  </section>

  <!-- 6. Aide à la prise de décision -->
  <section>
    <h2>6. Recommandations et plan d'actions décisionnel</h2>
    ${recsHtml || '<p style="color:#64748b;font-style:italic;">Aucune alerte ni action prioritaire identifiée sur les données actuelles.</p>'}
  </section>

  ${
    top_insights.length > 0
      ? `<section>
          <h2>7. Principaux contenus enrichis</h2>
          <table>
            <thead>
              <tr>
                <th>Synthèse</th>
                <th>Impact LLM (non QCV)</th>
                <th>Pertinence doc.</th>
              </tr>
            </thead>
            <tbody>${insightsHtml}</tbody>
          </table>
        </section>`
      : ''
  }

  <footer style="text-align:center;padding-top:16px;border-top:1px solid #e2e8f0;font-size:10px;color:#94a3b8;">
    VeilleAI — Rapport décisionnel généré automatiquement depuis les données persistées · ${now}
  </footer>

</body>
</html>`;
  }
}
