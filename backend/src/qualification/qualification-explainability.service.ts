import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { isEnrichmentEligible } from './qualification-review.policy';

/**
 * CH-5 — Explicabilité a posteriori d'une décision de qualification.
 *
 * Lecture seule et additive : ne recalcule jamais la décision, ne modifie
 * aucune règle du moteur. Il expose, pour une qualification donnée :
 *  - la décomposition des scores déjà persistés (mots-clés / géo / concurrents)
 *    avec les preuves `found_*` et les raisons structurées ;
 *  - la traçabilité humain vs automatique (revues liées, dernière décision
 *    humaine, éligibilité actuelle à l'enrichissement) ;
 *  - le caractère ambigu du cas (conflits détectés dans les raisons :
 *    REQUIRED+EXCLUDED, quasi-doublon, absence de configuration…), qui
 *    impose une revue humaine et ne doit jamais être tranché silencieusement.
 */
@Injectable()
export class QualificationExplainabilityService {
  constructor(private readonly prisma: PrismaService) {}

  async explainQualification(projectId: string, qualificationId: string) {
    const row: any = await this.prisma.documentQualification.findFirst({
      where: { id: qualificationId, project_id: projectId },
      include: {
        processed_item: {
          select: {
            id: true, title: true, source_name: true, source_url: true,
            article_url: true, published_at: true, language: true,
          },
        },
      },
    });
    if (!row) {
      throw new NotFoundException(
        `Qualification ${qualificationId} introuvable pour le projet ${projectId}`,
      );
    }

    const current = await this.prisma.documentQualification.findFirst({
      where: { project_id: projectId, processed_item_id: row.processed_item_id, superseded_by: { none: {} } },
      select: { id: true, decision: true },
    });
    const isCurrent = current?.id === row.id;

    const reviews: any[] = await this.prisma.documentQualificationReview.findMany({
      where: { project_id: projectId, qualification_id: qualificationId },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      include: { reviewer: { select: { id: true, nom: true } } },
    });
    const latestReview = reviews.length ? reviews[reviews.length - 1] : null;

    const reasonCodes: string[] = Array.isArray(row.reasons)
      ? row.reasons.map((r: any) => r?.code).filter(Boolean)
      : [];
    const ambiguousFlags: Array<{ code: string; label: string }> = [];
    const has = (c: string) => reasonCodes.includes(c);
    if (has('CONFLICT_REQUIRED_EXCLUDED')) ambiguousFlags.push({ code: 'CONFLICT_REQUIRED_EXCLUDED', label: 'Mot-clé obligatoire et mot-clé d’exclusion présents simultanément : arbitrage humain requis.' });
    if (has('NEAR_DUPLICATE_SUSPECTED')) ambiguousFlags.push({ code: 'NEAR_DUPLICATE_SUSPECTED', label: 'Quasi-doublon suspecté : décision plafonnée à REVIEW, suppression jamais automatique.' });
    if (has('NO_QUALIFICATION_CONFIGURATION') || has('NO_REQUIRED_CONFIGURED')) ambiguousFlags.push({ code: 'CONFIG_INCOMPLETE', label: 'Configuration de qualification incomplète : le document reste en revue tant qu’elle n’est pas complétée.' });
    if (row.decision === 'REVIEW') ambiguousFlags.push({ code: 'REVIEW_REQUIRED', label: 'Décision automatique REVIEW : aucune analyse avant validation humaine explicite.' });

    // Éligibilité évaluée sur la décision COURANTE du document (pas seulement celle-ci).
    const eligible = isEnrichmentEligible({
      automaticDecision: current?.decision ?? row.decision,
      currentQualificationId: current?.id ?? null,
      latestReview: latestReview
        ? { decision: latestReview.decision, qualification_id: latestReview.qualification_id }
        : null,
    });

    return {
      qualification_id: row.id,
      project_id: projectId,
      processed_item_id: row.processed_item_id,
      is_current: isCurrent,
      automatic: {
        decision: row.decision,
        geo_decision: row.geo_decision,
        trigger: row.trigger,
        evaluated_at: row.evaluated_at,
        config_version: row.config_version,
        config_hash: row.config_hash,
        supersedes_id: row.supersedes_id ?? null,
        scores: {
          relevance: row.relevance_score,
          keyword: row.keyword_score,
          geo: row.geo_score,
          competitor: row.competitor_score,
          note: 'Scores descriptifs de classement/diagnostic : ils ne décident jamais KEEP/EXCLUDE à eux seuls.',
        },
        evidence: {
          found_required: row.found_required ?? [],
          found_context: row.found_context ?? [],
          found_excluded: row.found_excluded ?? [],
          found_perimeters: row.found_perimeters ?? [],
          found_competitors: row.found_competitors ?? [],
        },
        reasons: row.reasons,
        document: row.processed_item ?? null,
      },
      human_traceability: {
        reviews: reviews.map((r) => ({
          id: r.id, decision: r.decision, reviewer: r.reviewer ?? null,
          comment: r.comment ?? null, created_at: r.created_at,
        })),
        latest_decision: latestReview
          ? { decision: latestReview.decision, qualification_id: latestReview.qualification_id, created_at: latestReview.created_at }
          : null,
        rule: 'La décision humaine ne réécrit jamais la décision automatique ; l’éligibilité est évaluée à la lecture.',
      },
      ambiguity: {
        is_ambiguous: ambiguousFlags.length > 0,
        flags: ambiguousFlags,
        requires_human_review: row.decision === 'REVIEW' || ambiguousFlags.length > 0,
      },
      enrichment_eligible_now: eligible,
      craap_note: 'L’intégration CRAAP (Currency/Relevance déterministes + dimensions LLM ancrées) reste portée par CraapEvaluation liée à cette qualification ; elle n’est pas recalculée ici.',
    };
  }
}
