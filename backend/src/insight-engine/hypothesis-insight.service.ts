import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface HypothesisInsight {
  hypothesisId: string;
  hypothesisContent: string;
  objective: string;
  axis: string;
  status: string;
  statusReason: string | null;
  weightedScore: number | null;
  verifiedEvidenceCount: number;
  exploitableEvidenceCount: number;
  excludedLowRelevanceCount: number;
  independentEvidenceCount: number;
  supportCount: number;
  againstCount: number;
  neutralCount: number;
  newEvidence: number;
  insight: string | null;
}

/**
 * Résumé d'une hypothèse fondé exclusivement sur l'évaluation QCV stockée.
 *
 * La `confidence` du LLM n'est jamais utilisée : ce n'est pas un niveau de
 * soutien. Le texte produit décrit uniquement ce que disent les preuves
 * exploitables et les sources indépendantes.
 */
@Injectable()
export class HypothesisInsightService {
  private readonly logger = new Logger(HypothesisInsightService.name);
  constructor(private prisma: PrismaService) {}

  async analyzeHypotheses(projectId: string): Promise<HypothesisInsight[]> {
    const project = await this.prisma.project.findUnique({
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
    });
    if (!project) return [];

    const hypothesisIds = project.objectives.flatMap(o =>
      o.axes.flatMap(a => a.hypotheses.map(h => h.id)),
    );

    const evals = await this.prisma.hypothesisEvaluation.findMany({
      where: { hypothesis_id: { in: hypothesisIds } },
    });
    const evalMap = new Map(evals.map(e => [e.hypothesis_id, e]));

    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const recentEnriched = await this.prisma.enrichedItem.findMany({
      where: {
        project_id: projectId,
        hypothesis_id: { in: hypothesisIds },
        enriched_at: { gte: sevenDaysAgo },
      },
    });
    const recentByHypothesis = new Map<string, typeof recentEnriched>();
    for (const item of recentEnriched) {
      if (!item.hypothesis_id) continue;
      if (!recentByHypothesis.has(item.hypothesis_id)) {
        recentByHypothesis.set(item.hypothesis_id, []);
      }
      recentByHypothesis.get(item.hypothesis_id)!.push(item);
    }

    const results: HypothesisInsight[] = [];

    for (const obj of project.objectives) {
      for (const ax of obj.axes) {
        for (const hyp of ax.hypotheses) {
          const ev = evalMap.get(hyp.id);
          const recent = recentByHypothesis.get(hyp.id) || [];
          const supportRecent = recent.filter(r => r.hypothesis_impact === 'SUPPORTED').length;
          const againstRecent = recent.filter(r => r.hypothesis_impact === 'CONTRADICTED').length;
          const exploitable = ev?.exploitable_evidence_count ?? 0;
          const independent = ev?.independent_evidence_count ?? 0;
          const excluded = ev?.excluded_low_relevance_count ?? 0;

          let insight: string | null = null;
          if (ev) {
            if (supportRecent > againstRecent && supportRecent > 0) {
              insight = `Les nouvelles données renforcent l'hypothèse « ${hyp.content} » (${supportRecent} article(s) récent(s) favorable(s)).`;
            } else if (againstRecent > supportRecent && againstRecent > 0) {
              insight = `De nouvelles données contredisent l'hypothèse « ${hyp.content} » (${againstRecent} article(s) récent(s) défavorable(s)).`;
            } else if (ev.status === 'SUPPORTED') {
              insight = `L'hypothèse « ${hyp.content} » est soutenue par ${exploitable} preuve(s) exploitable(s) issue(s) de ${independent} source(s) indépendante(s).`;
            } else if (ev.status === 'PARTIALLY_SUPPORTED') {
              insight = `L'hypothèse « ${hyp.content} » est partiellement soutenue par ${exploitable} preuve(s) exploitable(s) (${independent} source(s) indépendante(s)).`;
            } else if (ev.status === 'CONTRADICTED') {
              insight = `L'hypothèse « ${hyp.content} » est contredite par ${exploitable} preuve(s) exploitable(s) (${independent} source(s) indépendante(s)).`;
            } else if (ev.status === 'NEEDS_MORE_RESEARCH') {
              insight = `L'hypothèse « ${hyp.content} » ne peut pas être conclue : ${exploitable} preuve(s) exploitable(s), ${excluded} exclue(s) pour pertinence insuffisante, ${independent} source(s) indépendante(s).`;
            }
          }

          results.push({
            hypothesisId: hyp.id,
            hypothesisContent: hyp.content,
            objective: obj.content,
            axis: ax.name,
            status: ev?.status || 'OPEN',
            statusReason: ev?.status_reason ?? null,
            weightedScore: ev?.weighted_score ?? null,
            verifiedEvidenceCount: ev?.verified_evidence_count ?? 0,
            exploitableEvidenceCount: exploitable,
            excludedLowRelevanceCount: excluded,
            independentEvidenceCount: independent,
            supportCount: ev?.support_count ?? 0,
            againstCount: ev?.against_count ?? 0,
            neutralCount: ev?.neutral_count ?? 0,
            newEvidence: recent.length,
            insight,
          });
        }
      }
    }

    return results;
  }
}
