import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SourceRegistryService } from '../source-registry/source-registry.service';
import { groupIndependentDocuments } from '../common/independence';
import { SIGNAL_METHOD_VERSION } from './weak-signal.service';
import { CraapService } from '../qualification/craap/craap.service';
import { assessConfidence, orientation } from '../common/confidence';

const CRAAP_DIMENSIONS = ['currency', 'relevance', 'authority', 'accuracy', 'purpose'] as const;

/**
 * Lecture seule : signal → documents → preuves, source et CRAAP.
 * Les trois évaluations restent séparées ; aucun score global n'est calculé.
 */
@Injectable()
export class SignalProvenanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sources: SourceRegistryService,
    private readonly craap: CraapService,
  ) {}

  /** Signaux actifs avec les deux axes séparés ; rien n'est persisté. */
  async getMatrix(projectId: string, userId: string) {
    const signals = await this.prisma.weakSignal.findMany({
      where: { project_id: projectId, stale_since: null, review_status: { not: 'REJECTED' } },
      orderBy: { score: 'desc' },
      take: 50,
    });
    const rows = [];
    for (const signal of signals) {
      const { confidence, orientation: next } = await this.getProvenance(projectId, signal.id, userId);
      rows.push({
        signal_id: signal.id,
        entity_name: signal.entity_name,
        emergence_score: signal.score,
        review_status: signal.review_status,
        confidence,
        orientation: next,
      });
    }
    return rows;
  }

  /** Évaluation après revue humaine ; une évaluation rejetée n'est pas utilisée. */
  private async effectiveCraap(projectId: string, documentId: string, userId: string, latest: any) {
    if (!latest) return null;
    const result: any = await this.craap.getEffectiveEvaluation(projectId, documentId, userId);
    if (result.state === 'NO_REVIEWS') return { evaluation: latest, review_state: 'NO_REVIEWS' };
    if (result.state === 'REJECTED' || !result.effectiveEvaluation) return null;
    return { evaluation: result.effectiveEvaluation, review_state: result.state };
  }

  async getProvenance(projectId: string, signalId: string, userId: string) {
    const signal = await this.prisma.weakSignal.findFirst({
      where: { id: signalId, project_id: projectId },
    });
    if (!signal) throw new NotFoundException('Signal faible introuvable pour ce projet');

    const links = await this.prisma.weakSignalDocument.findMany({
      where: { project_id: projectId, weak_signal_id: signalId },
    });
    // Seuls les liens de la dernière détection décrivent le signal actuel.
    const latest = links.filter(
      (l) => l.last_detected_at.getTime() === signal.last_seen_at.getTime(),
    );
    const ids = latest.map((l) => l.processed_item_id);

    const [documents, enriched, craap] = await Promise.all([
      this.prisma.processedItem.findMany({ where: { project_id: projectId, id: { in: ids } } }),
      this.prisma.enrichedItem.findMany({
        where: { project_id: projectId, processed_item_id: { in: ids } },
        select: { id: true, processed_item_id: true, analysis_version: true },
      }),
      this.prisma.craapEvaluation.findMany({
        where: { project_id: projectId, processed_item_id: { in: ids } },
        orderBy: { created_at: 'desc' },
      }),
    ]);
    const enrichedById = new Map(enriched.map((e) => [e.id, e]));
    const evidence = (
      await this.prisma.evidence.findMany({
        where: {
          project_id: projectId,
          enriched_item_id: { in: [...enrichedById.keys()] },
          verified: true,
        },
      })
    ).filter(
      (ev) => enrichedById.get(ev.enriched_item_id)?.analysis_version === ev.analysis_version,
    );

    const windowOf = new Map(latest.map((l) => [l.processed_item_id, l.window]));
    const independence = groupIndependentDocuments(
      documents
        .filter((d) => windowOf.get(d.id) === 'CURRENT')
        .map((d) => ({
          id: d.id,
          articleUrl: d.article_url,
          sourceUrl: d.source_url,
          sourceName: d.source_name,
          title: d.title,
          content: d.content_clean || d.content_excerpt,
        })),
    );

    const rows = await Promise.all(
      documents.map(async (d) => {
        const url = d.article_url || d.source_url || null;
        const source = await this.sources.resolveForUrl(url, projectId);
        const effective = await this.effectiveCraap(
          projectId,
          d.id,
          userId,
          craap.find((c) => c.processed_item_id === d.id),
        );
        const evaluation: any = effective?.evaluation;
        return {
          processed_item_id: d.id,
          title: d.title,
          url,
          source_name: d.source_name,
          published_at: d.published_at,
          window: windowOf.get(d.id),
          independence_group: independence.groupOf.get(d.id) ?? null,
          source_reliability: { grade: source.grade, justification: source.justification },
          craap: evaluation
            ? {
                evaluation_id: evaluation.id,
                review_state: effective!.review_state,
                dimensions: Object.fromEntries(
                  CRAAP_DIMENSIONS.map((dim) => [
                    dim,
                    {
                      status: evaluation[`${dim}_status`],
                      score: evaluation[`${dim}_score`],
                      rationale: evaluation[`${dim}_rationale`],
                      origin: evaluation[`${dim}_origin`],
                    },
                  ]),
                ),
              }
            : null,
          evidence: evidence
            .filter((ev) => enrichedById.get(ev.enriched_item_id)?.processed_item_id === d.id)
            .map((ev) => ({
              id: ev.id,
              hypothesis_id: ev.hypothesis_id,
              claim: ev.claim,
              quote: ev.quote,
              polarity: ev.polarity,
              reliability_grade_at_analysis: ev.reliability_grade,
            })),
        };
      }),
    );

    const limitations: string[] = [];
    if (!latest.length) {
      limitations.push('Aucun lien documentaire : relancer la détection pour ce signal.');
    }
    if (evidence.some((ev) => ev.polarity === 'CONTRADICT')) {
      limitations.push(
        'Des preuves contredisent une hypothèse liée ; ce n’est pas forcément une contradiction du signal.',
      );
    }

    const confidence = assessConfidence(
      rows
        .filter((r) => r.window === 'CURRENT')
        .map((r) => ({
          group: r.independence_group,
          sourceGrade: r.source_reliability.grade,
          accuracy: (r.craap?.dimensions.accuracy as any)?.score ?? null,
          authority: (r.craap?.dimensions.authority as any)?.score ?? null,
          evidence: r.evidence.map((e) => ({ hypothesisId: e.hypothesis_id, polarity: e.polarity })),
        })),
    );
    const review_history = await this.prisma.weakSignalReviewHistory.findMany({
      where: { project_id: projectId, weak_signal_id: signalId },
      orderBy: { created_at: 'asc' },
    });

    return {
      confidence,
      orientation: orientation(signal.score, confidence.level),
      review_history,
      signal_id: signal.id,
      method_version: signal.method_version,
      current_method_version: SIGNAL_METHOD_VERSION,
      independent_sources: independence.groupCount,
      unknown_provenance_documents: independence.unknownIds.length,
      documents: rows,
      limitations,
    };
  }
}
