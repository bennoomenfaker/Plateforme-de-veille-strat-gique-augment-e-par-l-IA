import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '../../generated/prisma';
import { LlmProviderService } from '../ai-enrichment/llm-provider.service';
import { normalizeQcvConfig } from '../common/qcv-config';
import { PrismaService } from '../prisma/prisma.service';

export const INSUFFICIENT_EVIDENCE_MESSAGE =
  'Les informations actuellement disponibles ne permettent pas de conclure.';

export const WATCH_QUESTION_PROMPT_VERSION = 'watch-question-v1';

const STOP_WORDS = new Set([
  'le', 'la', 'les', 'de', 'du', 'des', 'un', 'une', 'et', 'ou', 'en', 'au',
  'aux', 'par', 'pour', 'sur', 'dans', 'avec', 'sans', 'sous', 'vers', 'est',
  'sont', 'etre', 'être', 'elle', 'elles', 'ils', 'notre', 'votre', 'leur',
  'leurs', 'que', 'qui', 'quoi', 'quel', 'quelle', 'quels', 'quelles', 'plus',
  'moins', 'tres', 'très', 'tous', 'tout', 'toute', 'toutes', 'cette', 'cet',
  'ces', 'mais', 'donc', 'car', 'ni', 'ne', 'pas', 'connaît', 'connait', 't',
  'd', 'l', 'n', 's', 'c', 'm', 'qu', 'the', 'and', 'for', 'with', 'from',
  'that', 'this', 'are', 'was', 'were', 'has', 'have', 'not', 'but', 'about',
  'into', 'our', 'your', 'their', 'what', 'which', 'will', 'can', 'may',
]);

export function tokenizeQuestion(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

function matchScore(haystack: string, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  const norm = haystack
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  let hits = 0;
  for (const token of tokens) {
    if (norm.includes(token)) hits++;
  }
  return hits / tokens.length;
}

function extractIndepKey(ev: {
  independence_key: string | null;
  source_url: string | null;
  source_name?: string | null;
}): string {
  if (ev.independence_key?.trim()) return ev.independence_key.trim().toLowerCase();
  if (ev.source_url) {
    try {
      return new URL(ev.source_url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      // fallthrough
    }
  }
  return ev.source_name?.trim().toLowerCase() || 'source-inconnue';
}

export interface WatchQuestionInput {
  question: string;
  hypothesis_id?: string;
  collection_plan_id?: string;
  use_llm?: boolean;
}

export interface RankedEvidenceItem {
  id: string;
  claim: string;
  quote: string;
  polarity: 'SUPPORT' | 'CONTRADICT' | 'NEUTRAL';
  reliability_grade: string;
  relevance: number;
  weight: number;
  source_url: string | null;
  source_name: string | null;
  document_title: string | null;
  published_at: string | null;
  independence_key: string;
  match_score: number;
  hypothesis_id: string;
}

/**
 * Service de réponse sourcée aux questions de veille stratégique.
 *
 * Principe fondamental :
 * - Le backend recherche les preuves vérifiées, calcule la suffisance et
 *   produit un verdict déterministe.
 * - Si les preuves sont insuffisantes, la réponse synthétique est EXPLICITE :
 *   « Les informations actuellement disponibles ne permettent pas de conclure. »
 * - L'interprétation LLM est optionnelle, strictement séparée du verdict
 *   déterministe, et ne bloque jamais le service si le fournisseur LLM est hors ligne.
 */
@Injectable()
export class WatchQuestionService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly llmProvider?: LlmProviderService,
  ) {}

  async answerQuestion(
    projectId: string,
    actorUserId: string,
    input: WatchQuestionInput,
  ) {
    const question = input.question?.trim();
    if (!question || question.length < 5) {
      throw new BadRequestException(
        'La question de veille doit comporter au moins 5 caractères.',
      );
    }

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        nom: true,
        problematique: true,
        qcv_config: true,
      },
    });
    if (!project) {
      throw new BadRequestException('Projet introuvable.');
    }

    const qcvCfg = normalizeQcvConfig(project.qcv_config);
    const tokens = tokenizeQuestion(question);

    const evidenceWhere: Prisma.EvidenceWhereInput = {
      project_id: projectId,
      verified: true,
      ...(input.hypothesis_id ? { hypothesis_id: input.hypothesis_id } : {}),
    };

    const [evidences, evaluations] = await Promise.all([
      this.prisma.evidence.findMany({
        where: evidenceWhere,
        orderBy: [{ created_at: 'desc' }],
        take: 250,
      }),
      this.prisma.hypothesisEvaluation.findMany({
        where: {
          project_id: projectId,
          ...(input.hypothesis_id ? { hypothesis_id: input.hypothesis_id } : {}),
        },
      }),
    ]);

    const enrichedIds = [...new Set(evidences.map((e) => e.enriched_item_id))];
    const enrichedDocs = enrichedIds.length
      ? await this.prisma.enrichedItem.findMany({
          where: { project_id: projectId, id: { in: enrichedIds } },
          select: { id: true, processed_item_id: true, summary: true },
        })
      : [];
    const procIds = [...new Set(enrichedDocs.map((d) => d.processed_item_id))];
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
    const summaryByEnriched = new Map(
      enrichedDocs.map((d) => [d.id, d.summary ?? '']),
    );

    // Ranking des preuves pertinentes par rapport à la question (ou liées à l'hypothèse ciblée).
    const ranked: RankedEvidenceItem[] = evidences
      .map((ev) => {
        const procId = procIdByEnriched.get(ev.enriched_item_id);
        const doc = procId ? procById.get(procId) : undefined;
        const haystack = [
          ev.claim,
          ev.quote,
          doc?.title ?? '',
          summaryByEnriched.get(ev.enriched_item_id) ?? '',
        ].join(' ');
        const score = matchScore(haystack, tokens);
        return {
          id: ev.id,
          claim: ev.claim,
          quote: ev.quote,
          polarity: ev.polarity,
          reliability_grade: ev.reliability_grade || 'UNKNOWN',
          relevance: ev.relevance,
          weight: ev.weight,
          source_url: ev.source_url,
          source_name: doc?.source_name ?? null,
          document_title: doc?.title ?? null,
          published_at: doc?.published_at ? doc.published_at.toISOString() : null,
          independence_key: extractIndepKey({
            independence_key: ev.independence_key,
            source_url: ev.source_url,
            source_name: doc?.source_name ?? null,
          }),
          match_score: Math.round(score * 100) / 100,
          hypothesis_id: ev.hypothesis_id,
        };
      })
      .filter((item) =>
        input.hypothesis_id
          ? true
          : tokens.length === 0 || item.match_score >= 0.15,
      )
      .sort((a, b) => b.match_score - a.match_score || b.weight - a.weight);

    const exploitable = ranked.filter(
      (r) => r.relevance >= qcvCfg.minRelevance && r.weight > 0,
    );
    const lowRelevanceExcluded = ranked.length - exploitable.length;

    const supporting = exploitable.filter((r) => r.polarity === 'SUPPORT');
    const contradicting = exploitable.filter((r) => r.polarity === 'CONTRADICT');
    const neutral = exploitable.filter((r) => r.polarity === 'NEUTRAL');

    const independentKeys = new Set(exploitable.map((r) => r.independence_key));
    const unknownReliabilityCount = exploitable.filter(
      (r) => r.reliability_grade === 'UNKNOWN',
    ).length;

    const hasOfficialHighGrade = exploitable.some(
      (r) =>
        r.reliability_grade === 'A' ||
        (qcvCfg.officialMinGrade === 'B' && r.reliability_grade === 'B'),
    );

    const isSufficient =
      exploitable.length >= qcvCfg.minExploitable &&
      (independentKeys.size >= qcvCfg.minIndependent ||
        (qcvCfg.allowSingleOfficial && hasOfficialHighGrade && exploitable.length >= 1)) &&
      (supporting.length > 0 || contradicting.length > 0);

    // Verdict déterministe (jamais inventé).
    let deterministicVerdict: string;
    let syntheticAnswer: string;

    if (!isSufficient) {
      deterministicVerdict = 'INSUFFICIENT_EVIDENCE';
      syntheticAnswer = INSUFFICIENT_EVIDENCE_MESSAGE;
    } else if (supporting.length > 0 && contradicting.length > 0) {
      const ratio =
        supporting.reduce((s, r) => s + r.weight, 0) /
        (supporting.reduce((s, r) => s + r.weight, 0) +
          contradicting.reduce((s, r) => s + r.weight, 0));
      if (ratio >= 0.7) {
        deterministicVerdict = 'MOSTLY_SUPPORTED_WITH_CONTRADICTIONS';
        syntheticAnswer = `Tendance majoritairement favorable, mais nuancée : ${supporting.length} preuve(s) vérifiée(s) soutiennent la question contre ${contradicting.length} preuve(s) contradictoire(s), sur ${independentKeys.size} source(s) indépendante(s).`;
      } else if (ratio <= 0.3) {
        deterministicVerdict = 'MOSTLY_CONTRADICTED_WITH_EXCEPTIONS';
        syntheticAnswer = `Tendance majoritairement défavorable, mais nuancée : ${contradicting.length} preuve(s) vérifiée(s) contredisent la question contre ${supporting.length} preuve(s) favorable(s), sur ${independentKeys.size} source(s) indépendante(s).`;
      } else {
        deterministicVerdict = 'MIXED_CONTRADICTORY';
        syntheticAnswer = `Les preuves vérifiées sont partagées et contradictoires (${supporting.length} favorable(s), ${contradicting.length} défavorable(s), ${neutral.length} neutre(s)) sur ${independentKeys.size} source(s) indépendante(s). Une investigation complémentaire est recommandée.`;
      }
    } else if (supporting.length > 0) {
      deterministicVerdict = 'SUPPORTED';
      syntheticAnswer = `Les preuves actuellement disponibles confirment la question : ${supporting.length} preuve(s) favorable(s) exploitable(s) issues de ${independentKeys.size} source(s) indépendante(s).`;
    } else {
      deterministicVerdict = 'CONTRADICTED';
      syntheticAnswer = `Les preuves actuellement disponibles contredisent la question : ${contradicting.length} preuve(s) défavorable(s) exploitable(s) issues de ${independentKeys.size} source(s) indépendante(s).`;
    }

    // Limites et informations manquantes explicites.
    const limitations: string[] = [];
    const missingInformation: string[] = [];

    if (ranked.length === 0) {
      limitations.push(
        'Aucune preuve vérifiée dans le projet ne correspond aux termes de la question.',
      );
      missingInformation.push(
        'Collecter et qualifier des documents couvrant les mots-clés et acteurs de la question.',
      );
    }
    if (lowRelevanceExcluded > 0) {
      limitations.push(
        `${lowRelevanceExcluded} preuve(s) vérifiée(s) ont été exclues du verdict car sous le seuil de pertinence du projet (${Math.round(qcvCfg.minRelevance * 100)}%).`,
      );
    }
    if (independentKeys.size < qcvCfg.minIndependent) {
      limitations.push(
        `Nombre de sources indépendantes insuffisant : ${independentKeys.size}/${qcvCfg.minIndependent} requis.`,
      );
      missingInformation.push(
        `Ajouter au moins ${qcvCfg.minIndependent - independentKeys.size} source(s) indépendante(s) et fiables pour corroborer les constats.`,
      );
    }
    if (unknownReliabilityCount > 0) {
      limitations.push(
        `${unknownReliabilityCount} preuve(s) proviennent de sources dont la fiabilité est UNKNOWN.`,
      );
      missingInformation.push(
        'Renseigner la fiabilité A–E des domaines sources concernés dans le registre de fiabilité.',
      );
    }
    if (supporting.length > 0 && contradicting.length > 0) {
      limitations.push(
        'Des sources vérifiées présentent des faits contradictoires ; aucune n’a été masquée.',
      );
      missingInformation.push(
        'Vérifier la date, la méthodologie et la portée exacte des sources en désaccord.',
      );
    }
    if (evaluations.length === 0) {
      limitations.push('Aucune évaluation QCV consolidée disponible sur le périmètre.');
    }

    const implications: string[] = [];
    const recommendedActions: string[] = [];

    if (!isSufficient) {
      implications.push(
        'Prendre une décision stratégique sur cette base exposerait l’organisation à un biais de confirmation ou à une angle mort.',
      );
      recommendedActions.push(
        'Élargir les sources du plan de collecte (sources institutionnelles, presse spécialisée, rapports sectoriels) puis relancer le pipeline.',
      );
    } else if (contradicting.length > 0 && supporting.length > 0) {
      implications.push(
        'L’évolution observée reste incertaine ou dépend de segments/acteurs distincts.',
      );
      recommendedActions.push(
        'Conduire une revue analyste dédiée sur les preuves divergentes et surveiller le sujet en priorité élevée.',
      );
    } else if (contradicting.length > 0) {
      implications.push(
        'Les faits vérifiés remettent en cause l’hypothèse ou signalent une dynamique contraire.',
      );
      recommendedActions.push(
        'Mettre à jour les hypothèses de veille et créer un risque ou une recommandation associée si l’impact est avéré.',
      );
    } else {
      implications.push(
        'Le constat dispose d’un socle factuel traçable permettant d’alimenter la réflexion stratégique.',
      );
      recommendedActions.push(
        'Valider humainement la conclusion, puis documenter les risques/opportunités et le plan d’action associé.',
      );
    }

    // Interprétation narrative LLM (optionnelle, dégradation gracieuse si indisponible).
    let llmInterpretation: string | null = null;
    let llmModel: string | null = null;
    let llmUsed = false;

    if (input.use_llm !== false && this.llmProvider) {
      try {
        const available = await this.llmProvider.isAvailable();
        if (available) {
          const prompt = [
            'Tu es un analyste senior en veille stratégique.',
            'Règles strictes : ne contredis jamais le verdict déterministe, n’invente aucun fait, aucune source et aucun chiffre.',
            `Projet : ${project.nom}`,
            `Question : ${question}`,
            `Verdict déterministe : ${deterministicVerdict} — ${syntheticAnswer}`,
            `Preuves favorables (${supporting.length}) : ${supporting.slice(0, 5).map((e) => `"${e.quote.slice(0, 180)}" (${e.source_name || e.independence_key})`).join(' | ') || 'Aucune'}`,
            `Preuves contradictoires (${contradicting.length}) : ${contradicting.slice(0, 5).map((e) => `"${e.quote.slice(0, 180)}" (${e.source_name || e.independence_key})`).join(' | ') || 'Aucune'}`,
            'Rédige une brève interprétation nuancée (4-6 phrases max) en français en distinguant clairement faits établis et incertitudes.',
          ].join('\n');
          const raw = await this.llmProvider.generate(prompt);
          if (raw && raw.trim()) {
            llmInterpretation = raw.trim();
            llmModel = this.llmProvider.primaryModel;
            llmUsed = true;
          }
        }
      } catch {
        // Dégradation gracieuse : l'analyse déterministe reste pleinement valide.
        llmInterpretation = null;
        llmUsed = false;
      }
    }

    const saved = await this.prisma.watchQuestionAnswer.create({
      data: {
        project_id: projectId,
        question,
        collection_plan_id: input.collection_plan_id || null,
        hypothesis_id: input.hypothesis_id || null,
        is_sufficient: isSufficient,
        deterministic_verdict: deterministicVerdict,
        synthetic_answer: syntheticAnswer,
        llm_interpretation: llmInterpretation,
        llm_model: llmModel,
        llm_used: llmUsed,
        supporting_evidence: supporting as unknown as Prisma.InputJsonValue,
        contradicting_evidence: contradicting as unknown as Prisma.InputJsonValue,
        neutral_evidence: neutral as unknown as Prisma.InputJsonValue,
        independent_sources: independentKeys.size,
        limitations: limitations as unknown as Prisma.InputJsonValue,
        missing_information: missingInformation as unknown as Prisma.InputJsonValue,
        implications: implications as unknown as Prisma.InputJsonValue,
        recommended_actions: recommendedActions as unknown as Prisma.InputJsonValue,
        prompt_version: WATCH_QUESTION_PROMPT_VERSION,
        analysis_version: 1,
        created_by_user_id: actorUserId,
      },
    });

    return {
      ...saved,
      sufficiency: {
        is_sufficient: isSufficient,
        exploitable_evidence_count: exploitable.length,
        excluded_low_relevance_count: lowRelevanceExcluded,
        independent_sources_count: independentKeys.size,
        min_independent_required: qcvCfg.minIndependent,
        min_exploitable_required: qcvCfg.minExploitable,
        min_relevance_threshold: qcvCfg.minRelevance,
        unknown_reliability_count: unknownReliabilityCount,
      },
      sources: [...independentKeys],
      matched_qcv_evaluations: evaluations.map((e) => ({
        hypothesis_id: e.hypothesis_id,
        status: e.status,
        status_reason: e.status_reason,
        weighted_score: e.weighted_score,
        exploitable_evidence_count: e.exploitable_evidence_count,
        independent_evidence_count: e.independent_evidence_count,
      })),
    };
  }

  async listAnswers(projectId: string, limit = 30) {
    return this.prisma.watchQuestionAnswer.findMany({
      where: { project_id: projectId },
      orderBy: { created_at: 'desc' },
      take: Math.min(Math.max(limit, 1), 100),
    });
  }
}
