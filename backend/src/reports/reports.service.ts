import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StrategicReportStatus } from '../../generated/prisma';
import * as PDFDocument from 'pdfkit';
import { PrismaService } from '../prisma/prisma.service';
import { CrossDocumentService } from '../insight-engine/cross-document.service';
import {
  DEFAULT_RISK_THRESHOLDS,
  normalizeRiskThresholds,
} from '../decision/risk-math';

/**
 * Échappement HTML systématique (protection XSS stocké).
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

const LEVEL_COLORS: Record<string, string> = {
  LOW: '#16a34a',
  MODERATE: '#d97706',
  HIGH: '#ea580c',
  CRITICAL: '#dc2626',
};

const LEVEL_LABELS: Record<string, string> = {
  LOW: 'Faible',
  MODERATE: 'Modéré',
  HIGH: 'Élevé',
  CRITICAL: 'Critique',
};

const VALIDATION_BADGE: Record<string, { label: string; bg: string; color: string }> = {
  VALIDATED: { label: 'VALIDÉ', bg: '#dcfce7', color: '#166534' },
  PROPOSED: { label: 'EN ATTENTE DE VALIDATION', bg: '#fef3c7', color: '#92400e' },
  REJECTED: { label: 'REJETÉ', bg: '#fee2e2', color: '#991b1b' },
  IN_PROGRESS: { label: 'EN COURS', bg: '#dbeafe', color: '#1e40af' },
  COMPLETED: { label: 'TERMINÉ', bg: '#dcfce7', color: '#166534' },
};

function badgeHtml(status?: string | null): string {
  const s = status || 'PROPOSED';
  const cfg = VALIDATION_BADGE[s] ?? {
    label: esc(s),
    bg: '#f1f5f9',
    color: '#475569',
  };
  return `<span style="display:inline-block;font-size:10px;font-weight:700;padding:2px 8px;border-radius:999px;background:${cfg.bg};color:${cfg.color};letter-spacing:0.3px;">${cfg.label}</span>`;
}

function fmtDate(d?: Date | string | null): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crossDocument: CrossDocumentService,
  ) {}

  async getProjectName(projectId: string) {
    return this.prisma.project.findUnique({
      where: { id: projectId },
      select: { nom: true },
    });
  }

  /** Collecte unifiée des données réelles du projet pour les 19 sections du rapport. */
  async buildReportData(projectId: string, options: { axisId?: string } = {}) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        organisation: { select: { nom: true } },
        objectives: {
          include: {
            axes: {
              include: {
                hypotheses: {
                  include: {
                    collection_plans: { include: { sources: true, keywords: true } },
                  },
                },
              },
            },
          },
          orderBy: { priority: 'asc' },
        },
        perimeters: true,
        qualification_competitors: true,
      },
    });

    if (!project) throw new NotFoundException('Projet introuvable');

    const [
      rawCount,
      processedCount,
      skippedCount,
      enrichedCount,
      latestQuals,
      evidences,
      hypothesisEvals,
      strategicInsights,
      risks,
      recommendations,
      actionPlans,
      questionAnswers,
      crossDoc,
      sourcesRegistry,
    ] = await Promise.all([
      this.prisma.rawItem.count({ where: { project_id: projectId } }),
      this.prisma.processedItem.count({ where: { project_id: projectId } }),
      this.prisma.processedItem.count({
        where: { project_id: projectId, processing_status: 'SKIPPED' },
      }),
      this.prisma.enrichedItem.count({ where: { project_id: projectId } }),
      this.prisma.documentQualification.findMany({
        where: { project_id: projectId },
        orderBy: { evaluated_at: 'desc' },
        distinct: ['processed_item_id'],
        select: { decision: true },
      }),
      this.prisma.evidence.findMany({
        where: { project_id: projectId, verified: true },
        orderBy: [{ relevance: 'desc' }, { created_at: 'desc' }],
        take: 60,
      }),
      this.prisma.hypothesisEvaluation.findMany({
        where: { project_id: projectId },
      }),
      this.prisma.insight.findMany({
        where: { project_id: projectId, type: 'STRATEGIC' },
        orderBy: { created_at: 'desc' },
      }),
      this.prisma.risk.findMany({
        where: { project_id: projectId },
        orderBy: [{ criticality: 'desc' }, { created_at: 'desc' }],
      }),
      this.prisma.recommendation.findMany({
        where: { project_id: projectId },
        orderBy: { created_at: 'desc' },
      }),
      this.prisma.actionPlan.findMany({
        where: { project_id: projectId },
        include: {
          items: {
            include: { recommendation: { select: { id: true, title: true } } },
            orderBy: { due_date: 'asc' },
          },
        },
        orderBy: { created_at: 'desc' },
      }),
      this.prisma.watchQuestionAnswer.findMany({
        where: { project_id: projectId },
        orderBy: { created_at: 'desc' },
        take: 15,
      }),
      this.crossDocument.analyzeProject(projectId),
      this.prisma.sourceRegistry.findMany({
        select: { domain: true, name: true, reliability_grade: true, category: true },
        take: 50,
      }),
    ]);

    const keepCount = latestQuals.filter((q) => q.decision === 'KEEP').length;
    const reviewCount = latestQuals.filter((q) => q.decision === 'REVIEW').length;
    const excludeCount = latestQuals.filter((q) => q.decision === 'EXCLUDE').length;
    const noiseRate =
      rawCount > 0
        ? Math.round(((skippedCount + excludeCount) / rawCount) * 1000) / 10
        : null;

    const objectives = options.axisId
      ? project.objectives
          .map((o) => ({
            ...o,
            axes: o.axes.filter((a) => a.id === options.axisId),
          }))
          .filter((o) => o.axes.length > 0)
      : project.objectives;

    const monitoredSources = objectives.flatMap((o) =>
      o.axes.flatMap((a) =>
        a.hypotheses.flatMap((h) =>
          h.collection_plans.flatMap((p) =>
            p.sources.map((s) => ({
              label: s.source_label,
              type: s.source_type,
              url: s.source_url,
              frequency: s.frequency,
            })),
          ),
        ),
      ),
    );

    const thresholds = normalizeRiskThresholds(
      project.risk_thresholds ?? DEFAULT_RISK_THRESHOLDS,
    );

    return {
      generatedAt: new Date(),
      project: {
        id: project.id,
        nom: project.nom,
        description: project.description,
        problematique: project.problematique,
        monitoring_type: project.monitoring_type,
        organisation: project.organisation?.nom ?? null,
        frequency: project.frequency,
        keywords: project.keywords ?? [],
        perimeters: project.perimeters ?? [],
        competitors: project.qualification_competitors ?? [],
        start_date: project.start_date,
        end_date: project.end_date,
      },
      stats: {
        total_raw: rawCount,
        total_processed: processedCount,
        total_skipped: skippedCount,
        total_enriched: enrichedCount,
        keep_count: keepCount,
        review_count: reviewCount,
        exclude_count: excludeCount,
        noise_rate: noiseRate,
        verified_evidence: evidences.length,
        independent_sources: crossDoc.summary.independent_sources_total,
        convergences: crossDoc.summary.convergences_count,
        contradictions: crossDoc.summary.contradictions_count,
        weak_signals: crossDoc.summary.weak_signals_count,
        risks_total: risks.length,
        risks_critical: risks.filter((r) => r.level === 'CRITICAL').length,
        opportunities_count: strategicInsights.filter((i) => i.category === 'OPPORTUNITY').length,
        threats_count: strategicInsights.filter((i) => i.category === 'THREAT').length,
        recommendations_count: recommendations.length,
        recommendations_validated: recommendations.filter((r) => r.status === 'VALIDATED').length,
        action_plans_count: actionPlans.length,
      },
      objectives,
      monitoredSources,
      sourcesRegistry,
      evidences,
      hypothesisEvals,
      strategicInsights,
      risks,
      thresholds,
      recommendations,
      actionPlans,
      questionAnswers,
      crossDoc,
    };
  }

  private renderMatrixSvg(
    risks: Array<{ probability: number; impact: number; level: string }>,
    thresholds: { lowMax: number; moderateMax: number; highMax: number },
  ): string {
    const cellSize = 58;
    const padLeft = 42;
    const padTop = 18;
    const width = padLeft + 5 * cellSize + 20;
    const height = padTop + 5 * cellSize + 36;

    const rects: string[] = [];
    for (let p = 5; p >= 1; p--) {
      const row = 5 - p;
      const y = padTop + row * cellSize;
      rects.push(
        `<text x="${padLeft - 10}" y="${y + cellSize / 2 + 4}" text-anchor="end" font-size="11" fill="#475569" font-weight="600">P${p}</text>`,
      );
      for (let i = 1; i <= 5; i++) {
        const col = i - 1;
        const x = padLeft + col * cellSize;
        const score = p * i;
        let bg = '#dcfce7';
        let fg = '#166534';
        if (score > thresholds.highMax) {
          bg = '#fecaca';
          fg = '#991b1b';
        } else if (score > thresholds.moderateMax) {
          bg = '#fed7aa';
          fg = '#9a3412';
        } else if (score > thresholds.lowMax) {
          bg = '#fef08a';
          fg = '#854d0e';
        }
        const count = risks.filter((r) => r.probability === p && r.impact === i).length;
        rects.push(
          `<rect x="${x}" y="${y}" width="${cellSize - 2}" height="${cellSize - 2}" rx="6" fill="${bg}" stroke="#ffffff" stroke-width="2" />`,
          `<text x="${x + 7}" y="${y + 15}" font-size="9" fill="${fg}" opacity="0.75">${score}</text>`,
          count > 0
            ? `<circle cx="${x + cellSize / 2}" cy="${y + cellSize / 2 + 3}" r="14" fill="${fg}" /><text x="${x + cellSize / 2}" y="${y + cellSize / 2 + 7}" text-anchor="middle" font-size="12" fill="#ffffff" font-weight="700">${count}</text>`
            : '',
        );
      }
    }
    for (let i = 1; i <= 5; i++) {
      const x = padLeft + (i - 1) * cellSize + cellSize / 2;
      rects.push(
        `<text x="${x}" y="${padTop + 5 * cellSize + 18}" text-anchor="middle" font-size="11" fill="#475569" font-weight="600">I${i}</text>`,
      );
    }
    return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">${rects.join('')}</svg>`;
  }

  async generateProjectReport(
    projectId: string,
    options: { axisId?: string } = {},
  ): Promise<string> {
    const data = await this.buildReportData(projectId, options);
    const {
      project,
      stats,
      objectives,
      monitoredSources,
      evidences,
      hypothesisEvals,
      strategicInsights,
      risks,
      thresholds,
      recommendations,
      actionPlans,
      questionAnswers,
      crossDoc,
    } = data;

    const opportunities = strategicInsights.filter((i) => i.category === 'OPPORTUNITY');
    const threats = strategicInsights.filter((i) => i.category === 'THREAT');
    const advantages = strategicInsights.filter((i) => i.category === 'ADVANTAGE');

    const nowStr = fmtDate(data.generatedAt);

    const validatedSummaryCount =
      strategicInsights.filter((i) => i.status === 'VALIDATED').length +
      risks.filter((r) => r.validation_status === 'VALIDATED').length +
      recommendations.filter((r) => r.status === 'VALIDATED').length;
    const pendingSummaryCount =
      strategicInsights.filter((i) => i.status !== 'VALIDATED' && i.status !== 'REJECTED').length +
      risks.filter((r) => r.validation_status === 'PROPOSED').length +
      recommendations.filter((r) => r.status === 'PROPOSED').length;

    const objectivesHtml = objectives
      .map((obj) => {
        const axesHtml = obj.axes
          .map((axe) => {
            const hypsHtml = axe.hypotheses
              .map((hyp) => {
                const ev = hypothesisEvals.find((e) => e.hypothesis_id === hyp.id);
                const status = ev?.status ?? 'OPEN';
                const color = IMPACT_COLORS[status] ?? '#64748b';
                const label = IMPACT_LABELS[status] ?? status;
                const qcv =
                  ev?.weighted_score != null ? Number(ev.weighted_score).toFixed(2) : '—';
                return `
                  <div style="margin:10px 0 10px 18px;padding:12px;background:#f8fafc;border-left:4px solid ${color};border-radius:4px;">
                    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:4px;">
                      <span style="font-size:10px;font-weight:700;padding:2px 8px;border-radius:999px;background:${color}1f;color:${color};">${esc(label)}</span>
                      <span style="font-size:11px;color:#475569;">QCV : <strong>${qcv}</strong> · ${ev?.exploitable_evidence_count ?? 0} exploitable(s) / ${ev?.verified_evidence_count ?? 0} vérifiée(s) · ${ev?.independent_evidence_count ?? 0} source(s) indép.</span>
                    </div>
                    <p style="margin:0;color:#0f172a;font-size:13px;">${esc(hyp.content)}</p>
                    ${ev?.status_reason ? `<p style="margin:4px 0 0 0;font-size:11px;color:#64748b;">Motif déterministe : ${esc(ev.status_reason)}</p>` : ''}
                  </div>`;
              })
              .join('');
            return `
              <div style="margin-top:10px;">
                <p style="font-size:13px;font-weight:700;color:#334155;">Axe : ${esc(axe.name)}</p>
                ${hypsHtml || '<p style="font-size:12px;color:#94a3b8;margin-left:18px;">Aucune hypothèse définie.</p>'}
              </div>`;
          })
          .join('');
        return `
          <div style="border:1px solid #e2e8f0;border-radius:8px;padding:14px;margin-bottom:14px;">
            <p style="font-size:11px;font-weight:700;color:#1d4ed8;text-transform:uppercase;">Objectif ${obj.priority}</p>
            <p style="font-size:14px;font-weight:700;color:#0f172a;margin:2px 0 8px 0;">${esc(obj.content)}</p>
            ${axesHtml}
          </div>`;
      })
      .join('');

    const matrixSvg = this.renderMatrixSvg(risks, thresholds);

    const section = (num: number, title: string, body: string) => `
      <section style="margin-top:28px;page-break-inside:avoid;">
        <h2 style="font-size:16px;font-weight:800;color:#0f172a;border-bottom:2px solid #e2e8f0;padding-bottom:6px;margin-bottom:12px;">
          <span style="color:#2563eb;margin-right:6px;">${num}.</span>${esc(title)}
        </h2>
        ${body}
      </section>`;

    return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <title>Rapport de veille stratégique — ${esc(project.nom)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #1e293b; background: #fff; font-size: 13px; line-height: 1.55; max-width: 960px; margin: 0 auto; padding: 36px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #e2e8f0; padding: 7px 9px; text-align: left; font-size: 12px; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 700; color: #334155; }
    @media print { body { padding: 18px; } .page-break { page-break-before: always; } }
  </style>
</head>
<body>

  <!-- 1. Page de garde -->
  <div style="background:linear-gradient(135deg,#0f172a,#1d4ed8,#4f46e5);color:white;padding:42px 36px;border-radius:14px;margin-bottom:24px;">
    <p style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:2px;opacity:0.75;margin:0 0 10px 0;">Rapport de veille stratégique · VeilleAI</p>
    <h1 style="font-size:30px;font-weight:800;margin:0 0 10px 0;">${esc(project.nom)}</h1>
    ${project.organisation ? `<p style="font-size:14px;opacity:0.9;margin:0 0 6px 0;">Organisation : <strong>${esc(project.organisation)}</strong></p>` : ''}
    <p style="font-size:12px;opacity:0.8;margin:0;">Domaine : ${esc(project.monitoring_type)} · Généré le ${esc(nowStr)}</p>
    <div style="display:flex;gap:18px;flex-wrap:wrap;margin-top:22px;padding-top:18px;border-top:1px solid rgba(255,255,255,0.2);">
      <div><div style="font-size:10px;opacity:0.7;">COLLECTÉS</div><div style="font-size:22px;font-weight:800;">${stats.total_raw}</div></div>
      <div><div style="font-size:10px;opacity:0.7;">PREUVES VÉRIFIÉES</div><div style="font-size:22px;font-weight:800;">${stats.verified_evidence}</div></div>
      <div><div style="font-size:10px;opacity:0.7;">SOURCES INDÉP.</div><div style="font-size:22px;font-weight:800;">${stats.independent_sources}</div></div>
      <div><div style="font-size:10px;opacity:0.7;">TAUX DE BRUIT</div><div style="font-size:22px;font-weight:800;">${stats.noise_rate !== null ? `${stats.noise_rate}%` : '—'}</div></div>
      <div><div style="font-size:10px;opacity:0.7;">RISQUES CRITIQUES</div><div style="font-size:22px;font-weight:800;">${stats.risks_critical}</div></div>
      <div><div style="font-size:10px;opacity:0.7;">VALIDÉS / EN ATTENTE</div><div style="font-size:22px;font-weight:800;">${validatedSummaryCount} / ${pendingSummaryCount}</div></div>
    </div>
  </div>

  ${section(2, 'Résumé exécutif', `
    <p>Ce rapport consolide les données collectées, vérifiées et analysées pour le projet <strong>${esc(project.nom)}</strong>.
    Il distingue systématiquement les <strong>conclusions validées humainement (${validatedSummaryCount})</strong> des <strong>propositions encore en attente (${pendingSummaryCount})</strong>.</p>
    <ul>
      <li><strong>Volume & qualité :</strong> ${stats.total_raw} document(s) collecté(s), ${stats.total_processed} traité(s), ${stats.keep_count} KEEP / ${stats.review_count} REVIEW / ${stats.exclude_count} EXCLUDE.</li>
      <li><strong>Analyse factuelle :</strong> ${stats.verified_evidence} preuve(s) vérifiée(s) issues de ${stats.independent_sources} source(s) indépendante(s).</li>
      <li><strong>Croisement multidocumentaire :</strong> ${stats.convergences} convergence(s), ${stats.contradictions} contradiction(s) conservée(s), ${stats.weak_signals} signal(aux) faible(s).</li>
      <li><strong>Position stratégique :</strong> ${stats.opportunities_count} opportunité(s), ${stats.threats_count} menace(s), ${stats.risks_total} risque(s) évalué(s) P×I (dont ${stats.risks_critical} critique(s)).</li>
      <li><strong>Décision :</strong> ${stats.recommendations_count} recommandation(s) (${stats.recommendations_validated} validée(s)) et ${stats.action_plans_count} plan(s) d’action.</li>
    </ul>
  `)}

  ${section(3, 'Contexte et objectifs de veille', `
    <p><strong>Problématique :</strong> ${esc(project.problematique || 'Non renseignée')}</p>
    <p><strong>Description :</strong> ${esc(project.description || 'Non renseignée')}</p>
    ${objectivesHtml || '<p style="color:#64748b;">Aucun objectif défini.</p>'}
  `)}

  ${section(4, 'Périmètre et méthodologie', `
    <p><strong>Périmètres :</strong> ${project.perimeters.length > 0 ? project.perimeters.map((p) => `${esc(p.type)} : ${esc(p.name || p.value)}`).join(' · ') : 'Non spécifié'}</p>
    <p><strong>Concurrents / organisations suivis :</strong> ${project.competitors.length > 0 ? project.competitors.map((c) => esc(c.name)).join(', ') : 'Aucun renseigné'}</p>
    <p><strong>Principe méthodologique :</strong> <em>Le LLM propose, le backend vérifie et calcule (citations mot pour mot, QCV pondéré, criticité P×I), l’analyste valide, la plateforme diffuse.</em> Aucune dimension (fiabilité A–E, CRAAP, pertinence, QCV, criticité) n’est fusionnée en un score global artificiel.</p>
  `)}

  ${section(5, 'Sources surveillées', monitoredSources.length > 0
    ? `<table><thead><tr><th>Libellé</th><th>Type</th><th>Fréquence</th><th>URL</th></tr></thead><tbody>
        ${monitoredSources.slice(0, 40).map((s) => `<tr><td>${esc(s.label)}</td><td>${esc(s.type)}</td><td>${esc(s.frequency)}</td><td>${esc(s.url || '—')}</td></tr>`).join('')}
      </tbody></table>`
    : '<p style="color:#64748b;">Aucune source configurée sur les plans de collecte.</p>')}

  ${section(6, 'Synthèse des informations collectées', `
    <table>
      <thead><tr><th>Documents bruts</th><th>Traités</th><th>Ignorés / incomplets</th><th>KEEP</th><th>REVIEW</th><th>EXCLUDE</th><th>Enrichis IA</th><th>Taux de bruit</th></tr></thead>
      <tbody><tr><td>${stats.total_raw}</td><td>${stats.total_processed}</td><td>${stats.total_skipped}</td><td>${stats.keep_count}</td><td>${stats.review_count}</td><td>${stats.exclude_count}</td><td>${stats.total_enriched}</td><td>${stats.noise_rate !== null ? `${stats.noise_rate}%` : '—'}</td></tr></tbody>
    </table>
  `)}

  ${section(7, 'Faits et preuves importantes', evidences.length > 0
    ? `<table><thead><tr><th>Affirmation</th><th>Citation exacte vérifiée</th><th>Polarité</th><th>Fiabilité</th><th>Pertinence</th></tr></thead><tbody>
        ${evidences.slice(0, 25).map((e) => `<tr><td>${esc(e.claim)}</td><td><em>« ${esc(e.quote.slice(0, 220))}${e.quote.length > 220 ? '…' : ''} »</em></td><td>${esc(e.polarity)}</td><td>${esc(e.reliability_grade)}</td><td>${Math.round(e.relevance * 100)}%</td></tr>`).join('')}
      </tbody></table>`
    : '<p style="color:#64748b;">Aucune preuve vérifiée disponible.</p>')}

  ${section(8, 'Tendances', `
    <p><strong>En hausse (${crossDoc.evolutions.trending_up.length}) :</strong> ${crossDoc.evolutions.trending_up.map((t) => `${esc(t.name)} (+${t.variation_percent}%)`).join(', ') || 'Aucune'}</p>
    <p><strong>En baisse (${crossDoc.evolutions.trending_down.length}) :</strong> ${crossDoc.evolutions.trending_down.map((t) => `${esc(t.name)} (${t.variation_percent}%)`).join(', ') || 'Aucune'}</p>
    <p><strong>Émergentes (${crossDoc.evolutions.emerging.length}) :</strong> ${crossDoc.evolutions.emerging.map((t) => `${esc(t.name)} (${t.current_freq} occ.)`).join(', ') || 'Aucune'}</p>
  `)}

  ${section(9, 'Signaux faibles et évolutions', crossDoc.weak_signals.length > 0
    ? `<table><thead><tr><th>Entité / Sujet</th><th>Type</th><th>Score</th><th>Sources</th><th>Mentions</th><th>Explication</th></tr></thead><tbody>
        ${crossDoc.weak_signals.slice(0, 15).map((w) => `<tr><td><strong>${esc(w.entity_name)}</strong></td><td>${esc(w.entity_type)}</td><td>${w.score}</td><td>${w.source_count}</td><td>${w.mention_count}</td><td>${esc(w.explanation || '—')}</td></tr>`).join('')}
      </tbody></table>`
    : '<p style="color:#64748b;">Aucun signal faible détecté à ce stade.</p>')}

  ${section(10, 'Convergences et contradictions', `
    <h3 style="font-size:13px;color:#059669;margin:6px 0;">Convergences multi-sources (${crossDoc.convergences.length})</h3>
    ${crossDoc.convergences.length > 0
      ? crossDoc.convergences.map((c) => `<div style="padding:10px;border-left:3px solid #059669;background:#f0fdf4;margin-bottom:8px;"><strong>${esc(c.hypothesis_content)}</strong> — ${esc(c.interpretation)}</div>`).join('')
      : '<p style="color:#64748b;">Aucune convergence multi-sources confirmée.</p>'}
    <h3 style="font-size:13px;color:#dc2626;margin:12px 0 6px 0;">Contradictions conservées (${crossDoc.contradictions.length})</h3>
    ${crossDoc.contradictions.length > 0
      ? crossDoc.contradictions.map((c) => `<div style="padding:10px;border-left:3px solid #dc2626;background:#fef2f2;margin-bottom:8px;"><strong>${esc(c.hypothesis_content)}</strong> — ${esc(c.interpretation)}</div>`).join('')
      : '<p style="color:#64748b;">Aucune contradiction détectée entre preuves vérifiées.</p>'}
  `)}

  ${section(11, 'Évaluation des hypothèses (QCV)', objectivesHtml || '<p style="color:#64748b;">Aucune hypothèse évaluée.</p>')}

  ${section(12, 'Réponses aux questions de veille', questionAnswers.length > 0
    ? questionAnswers.map((q) => `
        <div style="border:1px solid #e2e8f0;border-radius:8px;padding:12px;margin-bottom:10px;">
          <p style="margin:0 0 4px 0;font-weight:700;color:#0f172a;">${esc(q.question)}</p>
          <p style="margin:0 0 4px 0;"><strong>Verdict déterministe (${esc(q.deterministic_verdict)}) :</strong> ${esc(q.synthetic_answer)}</p>
          <p style="margin:0;font-size:11px;color:#64748b;">Preuves suffisantes : ${q.is_sufficient ? 'Oui' : 'Non'} · Sources indépendantes : ${q.independent_sources}${q.llm_used ? ` · Interprétation LLM (${esc(q.llm_model)}) fournie` : ' · Mode déterministe sans LLM'}</p>
          ${q.llm_interpretation ? `<p style="margin:6px 0 0 0;font-size:12px;color:#334155;font-style:italic;">Interprétation IA : ${esc(q.llm_interpretation)}</p>` : ''}
        </div>`).join('')
    : '<p style="color:#64748b;">Aucune question de veille interrogée pour ce projet.</p>')}

  ${section(13, 'Opportunités et menaces (séparées des risques P×I)', `
    <h3 style="font-size:13px;color:#059669;">Opportunités (${opportunities.length})</h3>
    ${opportunities.length > 0 ? opportunities.map((o) => `<p style="margin:4px 0;">${badgeHtml(o.status)} <strong>${esc(o.title)}</strong> — ${esc(o.description)} (${o.evidence_count} preuve(s))</p>`).join('') : '<p style="color:#64748b;">Aucune opportunité identifiée.</p>'}
    <h3 style="font-size:13px;color:#dc2626;margin-top:10px;">Menaces (${threats.length})</h3>
    ${threats.length > 0 ? threats.map((t) => `<p style="margin:4px 0;">${badgeHtml(t.status)} <strong>${esc(t.title)}</strong> — ${esc(t.description)} (${t.evidence_count} preuve(s))</p>`).join('') : '<p style="color:#64748b;">Aucune menace identifiée.</p>'}
    ${advantages.length > 0 ? `<h3 style="font-size:13px;color:#2563eb;margin-top:10px;">Avantages (${advantages.length})</h3>${advantages.map((a) => `<p style="margin:4px 0;">${badgeHtml(a.status)} <strong>${esc(a.title)}</strong> — ${esc(a.description)}</p>`).join('')}` : ''}
  `)}

  ${section(14, 'Analyse des risques', risks.length > 0
    ? `<table><thead><tr><th>Risque</th><th>P</th><th>I</th><th>Criticité</th><th>Niveau</th><th>Statut</th><th>Mesures préventives / correctives</th></tr></thead><tbody>
        ${risks.map((r) => `<tr>
          <td><strong>${esc(r.title)}</strong><br><span style="color:#64748b;font-size:11px;">${esc(r.description)}</span></td>
          <td>${r.probability}<br><span style="color:#64748b;font-size:10px;">${esc(r.probability_justification)}</span></td>
          <td>${r.impact}<br><span style="color:#64748b;font-size:10px;">${esc(r.impact_justification)}</span></td>
          <td><strong>${r.criticality}/25</strong></td>
          <td style="color:${LEVEL_COLORS[r.level]};font-weight:700;">${LEVEL_LABELS[r.level]}</td>
          <td>${badgeHtml(r.validation_status)}</td>
          <td>${esc(r.preventive_measures || '—')}${r.corrective_measures ? `<br><em>Correctif :</em> ${esc(r.corrective_measures)}` : ''}</td>
        </tr>`).join('')}
      </tbody></table>`
    : '<p style="color:#64748b;">Aucun risque identifié.</p>')}

  ${section(15, 'Matrice de criticité 5 × 5', `
    <p style="font-size:12px;color:#475569;">Seuils appliqués : 1–${thresholds.lowMax} faible · ${thresholds.lowMax + 1}–${thresholds.moderateMax} modéré · ${thresholds.moderateMax + 1}–${thresholds.highMax} élevé · ${thresholds.highMax + 1}–25 critique. Calcul effectué exclusivement côté backend.</p>
    <div style="margin-top:8px;">${matrixSvg}</div>
  `)}

  ${section(16, 'Recommandations stratégiques', recommendations.length > 0
    ? `<table><thead><tr><th>Recommandation</th><th>Constat & action proposée</th><th>Priorité</th><th>Responsable / KPI</th><th>Statut</th></tr></thead><tbody>
        ${recommendations.map((rec) => `<tr>
          <td><strong>${esc(rec.title)}</strong></td>
          <td><em>Constat :</em> ${esc(rec.strategic_finding)}<br><em>Action :</em> ${esc(rec.proposed_action)}</td>
          <td>${esc(rec.priority)}</td>
          <td>${esc(rec.proposed_owner || '—')}<br><span style="color:#64748b;font-size:11px;">KPI : ${esc(rec.kpi || '—')}</span></td>
          <td>${badgeHtml(rec.status)}</td>
        </tr>`).join('')}
      </tbody></table>`
    : '<p style="color:#64748b;">Aucune recommandation enregistrée.</p>')}

  ${section(17, 'Plan d’action', actionPlans.length > 0
    ? actionPlans.map((plan) => `
        <div style="margin-bottom:14px;">
          <h3 style="font-size:13px;margin:0 0 6px 0;">${esc(plan.title)}</h3>
          ${plan.items.length > 0
            ? `<table><thead><tr><th>Action</th><th>Responsable</th><th>Échéance</th><th>Priorité</th><th>KPI</th><th>Statut</th></tr></thead><tbody>
                ${plan.items.map((it) => `<tr><td>${esc(it.title)}</td><td>${esc(it.owner_name || '—')}</td><td>${fmtDate(it.due_date)}</td><td>${esc(it.priority)}</td><td>${esc(it.kpi || '—')}</td><td>${badgeHtml(it.status)}</td></tr>`).join('')}
              </tbody></table>`
            : '<p style="color:#64748b;">Aucune action dans ce plan.</p>'}
        </div>`).join('')
    : '<p style="color:#64748b;">Aucun plan d’action créé.</p>')}

  ${section(18, 'Limites et incertitudes', `
    <ul>
      <li>${esc(crossDoc.methodological_note)}</li>
      ${crossDoc.uncertainties.map((u) => `<li><strong>${esc(u.hypothesis_content)} :</strong> ${esc(u.missing_description)}</li>`).join('')}
      <li>Les éléments marqués <em>EN ATTENTE DE VALIDATION</em> ne doivent pas être diffusés comme conclusions définitives.</li>
    </ul>
  `)}

  ${section(19, 'Sources et références', data.sourcesRegistry.length > 0
    ? `<table><thead><tr><th>Nom</th><th>Domaine</th><th>Catégorie</th><th>Fiabilité</th></tr></thead><tbody>
        ${data.sourcesRegistry.slice(0, 30).map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(s.domain)}</td><td>${esc(s.category)}</td><td><strong>${esc(s.reliability_grade)}</strong></td></tr>`).join('')}
      </tbody></table>`
    : monitoredSources.length > 0
      ? `<ul>${monitoredSources.map((s) => `<li>${esc(s.label)} — ${esc(s.url || 'Source documentaire')}</li>`).join('')}</ul>`
      : '<p style="color:#64748b;">Aucune référence de fiabilité enregistrée.</p>')}

  <footer style="margin-top:40px;padding-top:12px;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8;text-align:center;">
    VeilleAI — Rapport généré le ${esc(nowStr)} · Traçabilité complète : preuves vérifiées, QCV, CRAAP et criticité P×I séparés.
  </footer>
</body>
</html>`;
  }

  /** Export PDF professionnel généré avec pdfkit (sans dépendance navigateur). */
  async generateProjectReportPdf(
    projectId: string,
    options: { axisId?: string } = {},
  ): Promise<Buffer> {
    const data = await this.buildReportData(projectId, options);
    const {
      project,
      stats,
      evidences,
      risks,
      recommendations,
      actionPlans,
      crossDoc,
      questionAnswers,
    } = data;

    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 48, size: 'A4' });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      // Cover
      doc.rect(0, 0, doc.page.width, 160).fill('#1e3a8a');
      doc
        .fillColor('#93c5fd')
        .fontSize(10)
        .text('RAPPORT DE VEILLE STRATÉGIQUE · VEILLEAI', 48, 42);
      doc.fillColor('#ffffff').fontSize(22).text(project.nom, 48, 62, { width: 500 });
      doc
        .fillColor('#dbeafe')
        .fontSize(11)
        .text(
          `Domaine : ${project.monitoring_type} | Généré le ${fmtDate(data.generatedAt)}`,
          48,
          122,
        );

      doc.moveDown(5);
      doc.fillColor('#0f172a');

      const heading = (num: string, title: string) => {
        doc.moveDown(0.8);
        doc.fillColor('#1d4ed8').fontSize(13).text(`${num}. ${title}`);
        doc
          .moveTo(48, doc.y + 2)
          .lineTo(547, doc.y + 2)
          .strokeColor('#cbd5e1')
          .stroke();
        doc.moveDown(0.4);
        doc.fillColor('#1e293b').fontSize(10);
      };

      heading('1', 'Résumé exécutif');
      doc.text(
        `Collectés : ${stats.total_raw} | Traités : ${stats.total_processed} | Enrichis IA : ${stats.total_enriched} | Preuves vérifiées : ${stats.verified_evidence} | Sources indép. : ${stats.independent_sources} | Taux de bruit : ${stats.noise_rate !== null ? `${stats.noise_rate}%` : '—'}`,
      );
      doc.text(
        `Convergences : ${stats.convergences} | Contradictions : ${stats.contradictions} | Signaux faibles : ${stats.weak_signals} | Opportunités : ${stats.opportunities_count} | Menaces : ${stats.threats_count} | Risques : ${stats.risks_total} (${stats.risks_critical} critique(s))`,
      );

      heading('2', 'Contexte et problématique');
      doc.text(project.problematique || project.description || 'Non renseignée.');

      heading('3', 'Faits et preuves vérifiées (extrait)');
      if (evidences.length === 0) {
        doc.text('Aucune preuve vérifiée disponible.');
      } else {
        for (const ev of evidences.slice(0, 10)) {
          doc.text(
            `• [${ev.polarity} | ${ev.reliability_grade}] ${ev.claim} — « ${ev.quote.slice(0, 160)} »`,
          );
        }
      }

      heading('4', 'Convergences, contradictions et signaux faibles');
      doc.text(
        `Convergences confirmées : ${crossDoc.convergences.length} | Contradictions conservées : ${crossDoc.contradictions.length} | Signaux faibles : ${crossDoc.weak_signals.length}`,
      );
      for (const c of crossDoc.contradictions.slice(0, 5)) {
        doc.text(`• Contradiction : ${c.hypothesis_content} — ${c.interpretation}`);
      }
      for (const w of crossDoc.weak_signals.slice(0, 5)) {
        doc.text(
          `• Signal faible : ${w.entity_name} (score ${w.score}, ${w.source_count} sources)`,
        );
      }

      heading('5', 'Réponses aux questions de veille');
      if (questionAnswers.length === 0) {
        doc.text('Aucune question enregistrée.');
      } else {
        for (const q of questionAnswers.slice(0, 5)) {
          doc.text(`Q : ${q.question}`);
          doc.text(`R [${q.deterministic_verdict}] : ${q.synthetic_answer}`);
          doc.moveDown(0.3);
        }
      }

      heading('6', 'Risques identifiés (matrice P × I)');
      if (risks.length === 0) {
        doc.text('Aucun risque identifié.');
      } else {
        for (const r of risks) {
          doc.text(
            `• [${LEVEL_LABELS[r.level]} ${r.criticality}/25 = P${r.probability}×I${r.impact}] ${r.title} (${r.validation_status})`,
          );
        }
      }

      heading('7', 'Recommandations stratégiques');
      if (recommendations.length === 0) {
        doc.text('Aucune recommandation enregistrée.');
      } else {
        for (const rec of recommendations) {
          doc.text(
            `• [${rec.priority} | ${rec.status}] ${rec.title} — Action : ${rec.proposed_action}`,
          );
        }
      }

      heading('8', 'Plans d’action');
      if (actionPlans.length === 0) {
        doc.text('Aucun plan d’action créé.');
      } else {
        for (const plan of actionPlans) {
          doc.text(`${plan.title} (${plan.items.length} action(s))`);
          for (const it of plan.items) {
            doc.text(
              `  - [${it.status}] ${it.title} (${it.owner_name || 'Responsable non assigné'})`,
            );
          }
        }
      }

      heading('9', 'Limites et avertissement méthodologique');
      doc.text(crossDoc.methodological_note);

      doc.end();
    });
  }

  // ── Historique des versions de rapports (Snapshots) ───────────────────────

  async createSnapshot(
    projectId: string,
    actorUserId: string,
    input: { title?: string; report_type?: string; axis_id?: string } = {},
  ) {
    const data = await this.buildReportData(projectId, { axisId: input.axis_id });
    const html = await this.generateProjectReport(projectId, {
      axisId: input.axis_id,
    });

    const last = await this.prisma.strategicReport.findFirst({
      where: { project_id: projectId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const nextVersion = (last?.version ?? 0) + 1;

    return this.prisma.strategicReport.create({
      data: {
        project_id: projectId,
        version: nextVersion,
        title:
          input.title?.trim() ||
          `Rapport v${nextVersion} — ${data.project.nom}`,
        report_type: input.report_type || 'FULL',
        axis_id: input.axis_id || null,
        status: 'DRAFT',
        author_user_id: actorUserId,
        summary_stats: data.stats as unknown as Prisma.InputJsonValue,
        snapshot_json: {
          generated_at: data.generatedAt.toISOString(),
          stats: data.stats,
          convergences_count: data.crossDoc.convergences.length,
          contradictions_count: data.crossDoc.contradictions.length,
          risks_count: data.risks.length,
          recommendations_count: data.recommendations.length,
        } as Prisma.InputJsonValue,
        html_content: html,
      },
      select: {
        id: true,
        project_id: true,
        version: true,
        title: true,
        report_type: true,
        status: true,
        summary_stats: true,
        created_at: true,
      },
    });
  }

  async listSnapshots(projectId: string) {
    return this.prisma.strategicReport.findMany({
      where: { project_id: projectId },
      orderBy: { version: 'desc' },
      select: {
        id: true,
        project_id: true,
        version: true,
        title: true,
        report_type: true,
        status: true,
        author_user_id: true,
        validator_user_id: true,
        validated_at: true,
        summary_stats: true,
        created_at: true,
      },
    });
  }

  async getSnapshotHtml(projectId: string, reportId: string) {
    const snap = await this.prisma.strategicReport.findFirst({
      where: { id: reportId, project_id: projectId },
      select: { id: true, title: true, version: true, html_content: true },
    });
    if (!snap) throw new NotFoundException('Snapshot de rapport introuvable.');
    return snap;
  }

  async validateSnapshot(
    projectId: string,
    reportId: string,
    actorUserId: string,
    status: StrategicReportStatus,
  ) {
    const snap = await this.prisma.strategicReport.findFirst({
      where: { id: reportId, project_id: projectId },
      select: { id: true },
    });
    if (!snap) throw new NotFoundException('Snapshot de rapport introuvable.');

    return this.prisma.strategicReport.update({
      where: { id: snap.id },
      data: {
        status,
        validator_user_id: actorUserId,
        validated_at: new Date(),
      },
      select: {
        id: true,
        version: true,
        title: true,
        status: true,
        validated_at: true,
      },
    });
  }
}
