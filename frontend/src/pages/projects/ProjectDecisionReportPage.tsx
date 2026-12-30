/**
 * Page « Rapport décisionnel » (/projects/:id/report)
 *
 * Synthèse complète d'analyse et d'aide à la décision :
 * - Cadrage du projet (problématique, périmètres, parties prenantes, concurrents, objectifs/hypothèses QCV)
 * - Recommandations et plan d'actions déterministes (zéro donnée inventée)
 * - Matrice stratégique 2x2 (Opportunités, Menaces, Risques, Avantages) avec preuves vérifiées
 * - Signaux faibles (décomposition Nouveauté / Croissance / Multi-sources / Fréquence) & tendances
 * - Qualité des données, bruit et crédibilité CRAAP (indicateurs strictement séparés)
 * - Export HTML et impression PDF propre (@media print)
 */
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import Layout from '../../components/layout/Layout';
import { formatApiError, insightService, reportsService } from '../../services/api';

const QCV_STATUS_META: Record<string, { label: string; color: string; bg: string }> = {
  OPEN: { label: 'Ouverte', color: '#4B2E9E', bg: 'rgba(148,163,184,0.12)' },
  PARTIALLY_SUPPORTED: { label: 'Part. supportée', color: '#92400E', bg: 'rgba(245,158,11,0.12)' },
  SUPPORTED: { label: 'Supportée', color: '#047857', bg: 'rgba(16,185,129,0.12)' },
  CONTRADICTED: { label: 'Contredite', color: '#B91C1C', bg: 'rgba(239,68,68,0.12)' },
  NEEDS_MORE_RESEARCH: { label: 'À approfondir', color: '#6D3FD9', bg: 'rgba(165,119,255,0.12)' },
};

const REC_PRIORITY_META: Record<string, { label: string; color: string; border: string; bg: string }> = {
  HIGH: { label: 'Priorité haute', color: '#B91C1C', border: 'rgba(239,68,68,0.35)', bg: 'rgba(239,68,68,0.08)' },
  MEDIUM: { label: 'Priorité moyenne', color: '#92400E', border: 'rgba(245,158,11,0.35)', bg: 'rgba(245,158,11,0.08)' },
  INFO: { label: 'Information', color: '#4B2E9E', border: 'rgba(165,119,255,0.35)', bg: 'rgba(165,119,255,0.08)' },
};

const STATUS_LABEL: Record<string, string> = {
  PROPOSED: 'Proposé',
  VALIDATED: 'Validé',
  REJECTED: 'Rejeté',
};

const CRAAP_DIM_LABELS: Record<string, string> = {
  currency: 'Actualité (Currency)',
  relevance: 'Pertinence (Relevance)',
  authority: 'Autorité (Authority)',
  accuracy: 'Exactitude (Accuracy)',
  purpose: 'Finalité (Purpose)',
};

function recommendationLink(projectId: string, category: string): { to: string; label: string } {
  switch (category) {
    case 'SCOPING':
      return { to: `/projects/${projectId}`, label: 'Ouvrir le cadrage →' };
    case 'REVIEW':
      return { to: `/projects/${projectId}/review`, label: 'Examiner les documents →' };
    case 'THREAT':
    case 'OPPORTUNITY':
      return { to: `/projects/${projectId}/insights`, label: 'Arbitrer dans Synthèse →' };
    case 'SIGNAL':
      return { to: `/projects/${projectId}/insights`, label: 'Voir les signaux →' };
    case 'QUALITY':
      return { to: `/projects/${projectId}/noise`, label: 'Analyser le bruit →' };
    default:
      return { to: `/projects/${projectId}/insights`, label: 'Consulter les hypothèses →' };
  }
}

export default function ProjectDecisionReportPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [exporting, setExporting] = useState<'html' | 'download' | null>(null);
  const [actionNotice, setActionNotice] = useState('');

  const { data: brief, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['decision-brief', projectId],
    queryFn: () => reportsService.getDecisionBrief(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });

  const refreshSignalsMutation = useMutation({
    mutationFn: async () => {
      await Promise.all([
        insightService.detectWeakSignals(projectId!),
        insightService.detectTrends(projectId!),
      ]);
    },
    onSuccess: () => {
      setActionNotice('Signaux faibles et tendances actualisés.');
      queryClient.invalidateQueries({ queryKey: ['decision-brief', projectId] });
      setTimeout(() => setActionNotice(''), 4000);
    },
    onError: (err) => setActionNotice(formatApiError(err, 'Échec de la détection des signaux.')),
  });

  const handleOpenHtml = async () => {
    if (!projectId) return;
    setExporting('html');
    try {
      await reportsService.openReportHtml(projectId);
    } catch (err) {
      setActionNotice(formatApiError(err, "Impossible d'ouvrir le rapport HTML."));
    } finally {
      setExporting(null);
    }
  };

  const handleDownload = async () => {
    if (!projectId) return;
    setExporting('download');
    try {
      await reportsService.downloadReport(projectId);
    } catch (err) {
      setActionNotice(formatApiError(err, 'Impossible de télécharger le rapport HTML.'));
    } finally {
      setExporting(null);
    }
  };

  if (isLoading) {
    return (
      <Layout>
        <div className="p-8 max-w-6xl mx-auto text-sm" style={{ color: '#4B2E9E' }}>
          Chargement du rapport décisionnel…
        </div>
      </Layout>
    );
  }

  if (isError || !brief) {
    return (
      <Layout>
        <div className="p-8 max-w-4xl mx-auto">
          <p className="text-sm mb-3" style={{ color: '#B91C1C' }}>
            {formatApiError(error, 'Impossible de charger le rapport décisionnel.')}
          </p>
          <button
            type="button"
            onClick={() => refetch()}
            className="text-xs px-4 py-2 rounded-lg font-semibold cursor-pointer"
            style={{ background: '#A577FF', color: 'white' }}
          >
            Réessayer
          </button>
        </div>
      </Layout>
    );
  }

  const {
    project,
    scoping,
    pipeline,
    craap,
    strategic,
    weak_signals: weakSignals,
    trends,
    recommendations,
  } = brief;

  const generatedLabel = new Date(brief.generated_at).toLocaleString('fr-FR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const signalChartData = (weakSignals ?? []).slice(0, 8).map((s: any) => ({
    name: s.entity_name.length > 16 ? s.entity_name.slice(0, 15) + '…' : s.entity_name,
    score: Math.round(s.score * 100),
    nouveaute: Math.round(s.novelty_score * 100),
    croissance: Math.round(s.growth_score * 100),
  }));

  const swotBuckets = [
    { key: 'opportunities', title: 'Opportunités', color: '#047857', bg: 'rgba(16,185,129,0.08)', items: strategic.opportunities ?? [] },
    { key: 'threats', title: 'Menaces', color: '#B91C1C', bg: 'rgba(239,68,68,0.08)', items: strategic.threats ?? [] },
    { key: 'risks', title: 'Risques', color: '#92400E', bg: 'rgba(245,158,11,0.08)', items: strategic.risks ?? [] },
    { key: 'advantages', title: 'Avantages', color: '#4B2E9E', bg: 'rgba(165,119,255,0.08)', items: strategic.advantages ?? [] },
  ];

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto space-y-6">
        {/* Fil d'Ariane */}
        <div className="flex flex-wrap items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2 text-xs" style={{ color: '#4B2E9E' }}>
            <Link to="/projects" className="hover:text-white">Projets</Link>
            <span>/</span>
            <Link to={`/projects/${projectId}`} className="hover:text-white">{project.nom}</Link>
            <span>/</span>
            <span className="text-[var(--va-text)]">Rapport décisionnel</span>
          </div>
          <Link
            to={`/projects/${projectId}/insights`}
            className="text-xs font-medium hover:underline"
            style={{ color: '#4B2E9E' }}
          >
            Ouvrir le dashboard insights →
          </Link>
        </div>

        {/* En-tête exécutif */}
        <header
          className="rounded-xl p-6 print-card border"
          style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}
        >
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-widest mb-1.5" style={{ color: '#4B2E9E' }}>
                Rapport d'analyse et d'aide à la décision
              </p>
              <h1 className="text-2xl font-bold text-white print-text-dark">{project.nom}</h1>
              <p className="text-xs mt-1 print-text-muted" style={{ color: '#4B2E9E' }}>
                Type : {project.monitoring_type} · Fréquence : {project.frequency} · Généré le {generatedLabel}
              </p>
              {project.problematique && (
                <p className="text-sm mt-3 max-w-3xl leading-relaxed print-text-dark" style={{ color: '#150A35' }}>
                  <strong className="text-white print-text-dark">Problématique :</strong> {project.problematique}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2 shrink-0 no-print">
              <button
                type="button"
                onClick={() => refreshSignalsMutation.mutate()}
                disabled={refreshSignalsMutation.isPending}
                className="text-xs font-semibold px-3.5 py-2 rounded-lg border cursor-pointer disabled:opacity-50"
                style={{ background: 'var(--va-surface-elevated)', color: '#150A35', borderColor: 'var(--va-border-strong)' }}
              >
                {refreshSignalsMutation.isPending ? 'Analyse…' : 'Actualiser signaux'}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="text-xs font-semibold px-3.5 py-2 rounded-lg border cursor-pointer"
                style={{ background: 'var(--va-surface-elevated)', color: '#150A35', borderColor: 'var(--va-border-strong)' }}
              >
                Imprimer / PDF
              </button>
              <button
                type="button"
                onClick={handleOpenHtml}
                disabled={!!exporting}
                className="text-xs font-semibold px-3.5 py-2 rounded-lg border cursor-pointer disabled:opacity-50"
                style={{ background: 'rgba(165,119,255,0.12)', color: '#4B2E9E', borderColor: 'rgba(165,119,255,0.3)' }}
              >
                {exporting === 'html' ? 'Ouverture…' : 'Aperçu HTML'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={!!exporting}
                className="text-xs font-semibold px-3.5 py-2 rounded-lg cursor-pointer disabled:opacity-50"
                style={{ background: '#A577FF', color: 'white' }}
              >
                {exporting === 'download' ? 'Export…' : 'Télécharger HTML'}
              </button>
            </div>
          </div>

          {/* Entonnoir du pipeline */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mt-6 pt-5 border-t" style={{ borderColor: 'var(--va-border)' }}>
            {[
              { label: 'Collectés', value: pipeline.total_raw, color: '#4B2E9E' },
              { label: 'Traités', value: pipeline.total_processed, color: '#150A35' },
              { label: 'Qualifiés KEEP', value: pipeline.qualification_counts.KEEP, color: '#047857' },
              { label: 'Enrichis IA', value: pipeline.total_enriched, color: '#4B2E9E' },
              { label: 'Insights SWOT', value: strategic.summary.total, color: '#92400E' },
              { label: 'Signaux faibles', value: weakSignals.length, color: '#4B2E9E' },
            ].map((k) => (
              <div key={k.label} className="rounded-lg p-3" style={{ background: 'var(--va-canvas)', border: '1px solid var(--va-border)' }}>
                <p className="text-[10px] font-semibold uppercase tracking-wider print-text-muted" style={{ color: '#5F5880' }}>
                  {k.label}
                </p>
                <p className="text-xl font-bold mt-0.5 print-text-dark" style={{ color: k.color }}>
                  {k.value}
                </p>
              </div>
            ))}
          </div>
        </header>

        {actionNotice && (
          <p className="text-xs px-4 py-2.5 rounded-lg border no-print"
            style={{ background: 'var(--va-surface)', color: '#150A35', borderColor: 'var(--va-border-strong)' }}>
            {actionNotice}
          </p>
        )}

        {/* Section 1 : Recommandations et aide à la décision */}
        <section className="rounded-xl p-6 print-card border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-bold text-white print-text-dark">1. Recommandations et plan d'actions</h2>
              <p className="text-xs mt-0.5 print-text-muted" style={{ color: '#5F5880' }}>
                Actions prioritaires calculées uniquement à partir des faits persistés (aucune hallucination).
              </p>
            </div>
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full" style={{ background: 'var(--va-surface-elevated)', color: '#150A35' }}>
              {recommendations.length} action(s)
            </span>
          </div>

          {recommendations.length === 0 ? (
            <p className="text-xs py-4" style={{ color: '#4B2E9E' }}>
              Aucune alerte prioritaire sur les données actuelles.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {recommendations.map((rec: any, idx: number) => {
                const meta = REC_PRIORITY_META[rec.priority] ?? REC_PRIORITY_META.INFO;
                const link = recommendationLink(projectId!, rec.category);
                return (
                  <div key={idx} className="rounded-lg p-4 border" style={{ background: meta.bg, borderColor: meta.border }}>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: meta.color }}>
                        {meta.label}
                      </span>
                      <span className="text-[10px]" style={{ color: '#4B2E9E' }}>{rec.category}</span>
                    </div>
                    <h3 className="text-sm font-semibold text-white print-text-dark">{rec.title}</h3>
                    <p className="text-xs mt-1 leading-relaxed print-text-muted" style={{ color: '#150A35' }}>{rec.rationale}</p>
                    <p className="text-xs mt-2 print-text-dark" style={{ color: '#150A35' }}>
                      <strong>Action :</strong> {rec.action}
                    </p>
                    <Link to={link.to} className="inline-block text-[11px] font-semibold mt-2 hover:underline no-print" style={{ color: '#4B2E9E' }}>
                      {link.label}
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 2 : Matrice stratégique 2×2 (Opportunités, Menaces, Risques, Avantages) */}
        <section className="rounded-xl p-6 print-card border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
          <div className="mb-4">
            <h2 className="text-base font-bold text-white print-text-dark">2. Matrice stratégique (Opportunités, Menaces, Risques, Avantages)</h2>
            <p className="text-xs mt-0.5 print-text-muted" style={{ color: '#5F5880' }}>
              Chaque item est rattaché à des citations vérifiées. Indicateur qualitatif distinct du QCV et de CRAAP.
            </p>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {swotBuckets.map((bucket) => (
              <div key={bucket.key} className="rounded-lg p-4 border" style={{ background: 'var(--va-canvas)', borderColor: 'var(--va-border)' }}>
                <div className="flex items-center justify-between mb-3 pb-2 border-b" style={{ borderColor: 'var(--va-border)' }}>
                  <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: bucket.color }}>
                    {bucket.title}
                  </h3>
                  <span className="text-xs font-bold px-2 py-0.5 rounded-full" style={{ background: bucket.bg, color: bucket.color }}>
                    {bucket.items.length}
                  </span>
                </div>
                {bucket.items.length === 0 ? (
                  <p className="text-xs italic" style={{ color: '#5F5880' }}>
                    Aucun élément persisté pour cette catégorie.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {bucket.items.slice(0, 6).map((item: any) => (
                      <li key={item.id} className="rounded-lg p-3 border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-semibold text-white print-text-dark">{item.title}</p>
                          <span className="text-[10px] shrink-0" style={{ color: '#4B2E9E' }}>
                            {STATUS_LABEL[item.status] ?? item.status}
                          </span>
                        </div>
                        <p className="text-[11px] mt-1 print-text-muted" style={{ color: '#4B2E9E' }}>{item.description}</p>
                        {item.evidence?.[0]?.quote && (
                          <p className="text-[11px] italic mt-2 pl-2 border-l-2 print-text-muted"
                            style={{ borderColor: bucket.color, color: '#150A35' }}>
                            « {item.evidence[0].quote.slice(0, 160)}{item.evidence[0].quote.length > 160 ? '…' : ''} »
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Section 3 : Signaux faibles & Tendances */}
        <section className="rounded-xl p-6 print-card border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
          <h2 className="text-base font-bold text-white print-text-dark mb-1">3. Signaux faibles et tendances émergentes</h2>
          <p className="text-xs mb-4 print-text-muted" style={{ color: '#5F5880' }}>
            Score composite de signal faible (nouveauté 30%, croissance 30%, multi-sources 25%, fréquence 15%).
          </p>

          {weakSignals.length === 0 ? (
            <p className="text-xs" style={{ color: '#5F5880' }}>
              Aucun signal faible détecté. Cliquez sur « Actualiser signaux » après l’enrichissement des documents.
            </p>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="space-y-2.5">
                {weakSignals.slice(0, 8).map((s: any) => (
                  <div key={s.id} className="rounded-lg p-3 border" style={{ background: 'var(--va-canvas)', borderColor: 'var(--va-border)' }}>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs font-semibold text-white print-text-dark">{s.entity_name}</span>
                      <span className="text-xs font-bold" style={{ color: '#4B2E9E' }}>{s.score.toFixed(2)}</span>
                    </div>
                    <p className="text-[11px] mb-2 print-text-muted" style={{ color: '#4B2E9E' }}>
                      {s.entity_type} · {s.mention_count} mention(s) · {s.source_count} source(s)
                    </p>
                    <div className="grid grid-cols-4 gap-2 text-[10px]" style={{ color: '#5F5880' }}>
                      {[
                        { label: 'Nouv.', val: s.novelty_score, color: '#4B2E9E' },
                        { label: 'Croiss.', val: s.growth_score, color: '#047857' },
                        { label: 'Sources', val: s.cross_source_score, color: '#92400E' },
                        { label: 'Fréq.', val: s.frequency_score, color: '#4B2E9E' },
                      ].map((m) => (
                        <div key={m.label}>
                          <div className="flex justify-between mb-0.5">
                            <span>{m.label}</span>
                            <span>{Math.round(m.val * 100)}%</span>
                          </div>
                          <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--va-border)' }}>
                            <div className="h-full rounded-full" style={{ width: `${Math.round(m.val * 100)}%`, background: m.color }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-4">
                {signalChartData.length > 0 && (
                  <div className="rounded-lg p-4 border" style={{ background: 'var(--va-canvas)', borderColor: 'var(--va-border)' }}>
                    <p className="text-[11px] font-semibold uppercase tracking-wider mb-3" style={{ color: '#4B2E9E' }}>
                      Comparatif des principaux signaux faibles (%)
                    </p>
                    <ResponsiveContainer width="100%" height={220}>
                      <BarChart data={signalChartData} layout="vertical" margin={{ left: 10, right: 16 }}>
                        <XAxis type="number" domain={[0, 100]} tick={{ fill: '#4B2E9E', fontSize: 10 }} axisLine={false} tickLine={false} />
                        <YAxis type="category" dataKey="name" width={110} tick={{ fill: '#150A35', fontSize: 10 }} axisLine={false} tickLine={false} />
                        <Tooltip contentStyle={{ background: '#181f2e', border: '1px solid #B9AEE3', borderRadius: '0.5rem', color: '#150A35', fontSize: '0.75rem' }} />
                        <Bar dataKey="score" name="Score global (%)" fill="#4B2E9E" radius={[0, 4, 4, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}

                {trends.length > 0 && (
                  <div className="rounded-lg p-4 border" style={{ background: 'var(--va-canvas)', borderColor: 'var(--va-border)' }}>
                    <p className="text-[11px] font-semibold uppercase tracking-wider mb-2" style={{ color: '#4B2E9E' }}>
                      Tendances récentes
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {trends.map((t: any) => (
                        <span key={`${t.entity_type}:${t.entity_name}`} className="text-[11px] px-2.5 py-1 rounded-full border"
                          style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)', color: '#150A35' }}>
                          {t.entity_name} <strong style={{ color: '#4B2E9E' }}>{t.frequency}</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Section 4 : Cadrage & Évaluations QCV */}
        <section className="rounded-xl p-6 print-card border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
          <h2 className="text-base font-bold text-white print-text-dark mb-4">4. Cadrage du projet et statut QCV des hypothèses</h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5">
            <div className="rounded-lg p-4 border" style={{ background: 'var(--va-canvas)', borderColor: 'var(--va-border)' }}>
              <p className="text-[10px] font-bold uppercase tracking-wider mb-2" style={{ color: '#5F5880' }}>
                Périmètres ({scoping.perimeters.length})
              </p>
              {scoping.perimeters.length === 0 ? (
                <p className="text-xs" style={{ color: '#5F5880' }}>Aucun périmètre défini.</p>
              ) : (
                <ul className="space-y-1 text-xs" style={{ color: '#150A35' }}>
                  {scoping.perimeters.map((p: any) => (
                    <li key={p.id}>• <strong className="text-white print-text-dark">{p.name}</strong> ({p.type})</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-lg p-4 border" style={{ background: 'var(--va-canvas)', borderColor: 'var(--va-border)' }}>
              <p className="text-[10px] font-bold uppercase tracking-wider mb-2" style={{ color: '#5F5880' }}>
                Parties prenantes ({scoping.stakeholders.length})
              </p>
              {scoping.stakeholders.length === 0 ? (
                <p className="text-xs" style={{ color: '#5F5880' }}>Aucune partie prenante assignée.</p>
              ) : (
                <ul className="space-y-1 text-xs" style={{ color: '#150A35' }}>
                  {scoping.stakeholders.map((s: any) => (
                    <li key={s.id}>• <strong className="text-white print-text-dark">{s.nom}</strong> ({s.role})</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-lg p-4 border" style={{ background: 'var(--va-canvas)', borderColor: 'var(--va-border)' }}>
              <p className="text-[10px] font-bold uppercase tracking-wider mb-2" style={{ color: '#5F5880' }}>
                Concurrents ({scoping.competitors.length}) & Mots-clés
              </p>
              <p className="text-xs mb-2" style={{ color: '#150A35' }}>
                Requis : <strong>{scoping.keyword_counts.required}</strong> · Contexte : <strong>{scoping.keyword_counts.context}</strong> · Exclus : <strong>{scoping.keyword_counts.excluded}</strong>
              </p>
              <p className="text-xs" style={{ color: '#4B2E9E' }}>
                {scoping.competitors.length
                  ? scoping.competitors.map((c: any) => c.name).join(', ')
                  : 'Aucun concurrent actif configuré.'}
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {scoping.objectives.length === 0 ? (
              <p className="text-xs" style={{ color: '#5F5880' }}>Aucun objectif défini.</p>
            ) : (
              scoping.objectives.map((obj: any) => (
                <div key={obj.id} className="rounded-lg p-4 border" style={{ background: 'var(--va-canvas)', borderColor: 'var(--va-border)' }}>
                  <p className="text-xs font-bold text-white print-text-dark mb-2">
                    Objectif {obj.priority} — {obj.content}
                  </p>
                  {obj.axes.map((axe: any) => (
                    <div key={axe.id} className="ml-3 mb-2">
                      <p className="text-xs font-semibold mb-1.5" style={{ color: '#4B2E9E' }}>Axe : {axe.name}</p>
                      <div className="space-y-1.5 ml-3">
                        {axe.hypotheses.map((hyp: any) => {
                          const meta = QCV_STATUS_META[hyp.qcv_status] ?? QCV_STATUS_META.OPEN;
                          return (
                            <div key={hyp.id} className="rounded-lg p-2.5 border flex flex-wrap items-center justify-between gap-2"
                              style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
                              <p className="text-xs text-[var(--va-text)] print-text-dark flex-1 min-w-[220px]">{hyp.content}</p>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ color: meta.color, background: meta.bg }}>
                                  {meta.label}
                                </span>
                                <span className="text-[11px]" style={{ color: '#4B2E9E' }}>
                                  QCV {hyp.qcv_score != null ? hyp.qcv_score.toFixed(2) : '—'} · {hyp.exploitable_evidence_count}/{hyp.verified_evidence_count} preuve(s)
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>
        </section>

        {/* Section 5 : Qualité, bruit & CRAAP (séparés) */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-xl p-5 print-card border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
            <h2 className="text-sm font-bold text-white print-text-dark mb-1">5a. Qualification & Bruit</h2>
            <p className="text-[11px] mb-3 print-text-muted" style={{ color: '#5F5880' }}>Indicateurs de tri documentaire distincts du QCV et de CRAAP.</p>
            <div className="grid grid-cols-3 gap-2 mb-3">
              <div className="rounded-lg p-3 text-center" style={{ background: 'rgba(16,185,129,0.08)' }}>
                <p className="text-lg font-bold" style={{ color: '#047857' }}>{pipeline.qualification_counts.KEEP}</p>
                <p className="text-[10px] font-semibold" style={{ color: '#4B2E9E' }}>KEEP</p>
              </div>
              <div className="rounded-lg p-3 text-center" style={{ background: 'rgba(245,158,11,0.08)' }}>
                <p className="text-lg font-bold" style={{ color: '#92400E' }}>{pipeline.qualification_counts.REVIEW}</p>
                <p className="text-[10px] font-semibold" style={{ color: '#4B2E9E' }}>REVIEW ({pipeline.pending_reviews} en att.)</p>
              </div>
              <div className="rounded-lg p-3 text-center" style={{ background: 'rgba(239,68,68,0.08)' }}>
                <p className="text-lg font-bold" style={{ color: '#B91C1C' }}>{pipeline.qualification_counts.EXCLUDE}</p>
                <p className="text-[10px] font-semibold" style={{ color: '#4B2E9E' }}>EXCLUDE</p>
              </div>
            </div>
            <p className="text-xs print-text-muted" style={{ color: '#4B2E9E' }}>
              Ignorés au prétraitement : <strong className="text-white print-text-dark">{pipeline.total_skipped}</strong> / {pipeline.total_processed} · Pertinence doc. moy. (non QCV) : <strong className="text-white print-text-dark">{Math.round(pipeline.avg_relevance * 100)}%</strong>
            </p>
          </div>

          <div className="rounded-xl p-5 print-card border" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
            <h2 className="text-sm font-bold text-white print-text-dark mb-1">5b. Crédibilité CRAAP ({craap.evaluated_count})</h2>
            <p className="text-[11px] mb-3 print-text-muted" style={{ color: '#5F5880' }}>5 dimensions évaluées séparément, jamais agrégées en score unique.</p>
            <div className="space-y-2">
              {Object.entries(craap.dimensions).map(([key, val]: [string, any]) => (
                <div key={key} className="flex items-center justify-between text-xs">
                  <span className="print-text-muted" style={{ color: '#150A35' }}>{CRAAP_DIM_LABELS[key] ?? key}</span>
                  <span style={{ color: '#4B2E9E' }}>
                    <strong className="text-emerald-400">{val.assessed}</strong> évalué(s) · <strong className="text-[var(--va-text)]">{val.unknown}</strong> inconnu(s)
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </Layout>
  );
}
