import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  LineChart, Line, PieChart, Pie, Cell, Legend,
} from 'recharts';
import Layout from '../../components/layout/Layout';
import AnalysisMethodsCard from '../../components/AnalysisMethodsCard';
import EvidenceTagPanel from '../../components/EvidenceTagPanel';
import StrategicInsightsPanel from '../../components/StrategicInsightsPanel';
import api, {
  aiEnrichmentService,
  analyseService,
  processingService,
  reportsService,
  evidenceService,
  notificationsService,
} from '../../services/api';
import PipelineStatusPanel from '../../components/PipelineStatusPanel';
import WeakSignalsPanel from '../../components/WeakSignalsPanel';
import type { HypothesisImpact, AiEnrichmentStats } from '../../types';
import { formatQcv, qcvLabel } from '../../utils/qcv';

const IMPACT_CFG: Record<HypothesisImpact, { label: string; color: string }> = {
  OPEN:                { label: 'Ouverte',        color: '#4B2E9E' },
  PARTIALLY_SUPPORTED: { label: 'Part. supportée', color: '#92400E' },
  SUPPORTED:           { label: 'Supportée',       color: '#047857' },
  CONTRADICTED:        { label: 'Contredite',      color: '#B91C1C' },
  NEEDS_MORE_RESEARCH: { label: 'À approfondir',   color: '#6D3FD9' },
};

const CHART_COLORS = ['#A577FF','#34d399','#f87171','#fbbf24','#B58DFF','#C8AAFF','#fb923c'];
const TOOLTIP_STYLE = {
  background: 'var(--va-border)', border: '1px solid #B9AEE3',
  borderRadius: '0.5rem', color: '#150A35', fontSize: '0.75rem',
};

export default function ProjectInsightDashboardPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const [activeTab, setActiveTab] = useState<'overview' | 'hypotheses' | 'feed' | 'evidence' | 'strategic' | 'signals' | 'synthese'>('overview');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [minScore, setMinScore] = useState(0);
  const [exporting, setExporting] = useState<'view' | 'download' | 'pdf' | 'snapshot' | null>(null);
  const [exportError, setExportError] = useState('');
  const [snapshotNotice, setSnapshotNotice] = useState('');

  // ── Queries ────────────────────────────────────────────────────────────────

  const { data: project } = useQuery({
    queryKey: ['project', projectId],
    queryFn:  () => api.get(`/projects/${projectId}`).then(r => r.data),
    enabled:  !!projectId,
  });

  const { data: strategicDash } = useQuery({
    queryKey: ['analyse-dashboard', projectId],
    queryFn:  () => analyseService.getDashboard(projectId!).then(r => r.data),
    enabled:  !!projectId,
  });

  const { data: disseminationDash } = useQuery({
    queryKey: ['dissemination-dashboard', projectId],
    queryFn: () => notificationsService.getProjectDashboard(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: snapshots = [], refetch: refetchSnapshots } = useQuery({
    queryKey: ['report-snapshots', projectId],
    queryFn:  () => reportsService.listSnapshots(projectId!).then(r => r.data),
    enabled:  !!projectId,
  });

  const { data: procStats } = useQuery({
    queryKey: ['processing-stats', projectId],
    queryFn:  () => processingService.getStats(projectId!).then(r => r.data),
    enabled:  !!projectId,
  });

  const { data: aiStats } = useQuery<AiEnrichmentStats>({
    queryKey: ['ai-stats', projectId],
    queryFn:  () => aiEnrichmentService.getStats(projectId!).then(r => r.data),
    enabled:  !!projectId,
  });

  const { data: feedData } = useQuery({
    queryKey: ['enriched-feed', projectId],
    queryFn:  () => aiEnrichmentService.getByProject(projectId!, 1, 50).then(r => r.data),
    enabled:  !!projectId,
  });

  const { data: hypothesisEvals } = useQuery({
    queryKey: ['hypothesis-evals', projectId],
    queryFn:  () => aiEnrichmentService.getHypothesisEvaluations(projectId!).then(r => r.data),
    enabled:  !!projectId,
  });

  const { data: evidenceSummary } = useQuery({
    queryKey: ['evidence-summary', projectId],
    queryFn:  () => evidenceService.summary(projectId!).then(r => r.data),
    enabled:  !!projectId,
  });

  const { data: evidenceList } = useQuery({
    queryKey: ['evidence-list', projectId],
    queryFn:  () => evidenceService.list(projectId!, { page: 1, limit: 100 }).then(r => r.data),
    enabled:  !!projectId,
  });

  const { data: enrichmentJobs } = useQuery({
    queryKey: ['enrichment-jobs', projectId],
    queryFn:  () => aiEnrichmentService.getJobs(projectId!, 8).then(r => r.data),
    enabled:  !!projectId,
  });

  const handleExportView = async () => {
    if (!projectId) return;
    setExportError('');
    setExporting('view');
    try {
      await reportsService.openReportHtml(projectId);
    } catch {
      setExportError('Impossible d\'ouvrir le rapport. Vérifiez votre connexion et réessayez.');
    } finally {
      setExporting(null);
    }
  };

  const handleExportDownload = async () => {
    if (!projectId) return;
    setExportError('');
    setExporting('download');
    try {
      await reportsService.downloadReport(projectId);
    } catch {
      setExportError('Impossible de télécharger le rapport.');
    } finally {
      setExporting(null);
    }
  };

  const handleExportPdf = async () => {
    if (!projectId) return;
    setExportError('');
    setExporting('pdf');
    try {
      await reportsService.downloadPdf(projectId);
    } catch {
      setExportError('Impossible de générer le PDF.');
    } finally {
      setExporting(null);
    }
  };

  const handleCreateSnapshot = async () => {
    if (!projectId) return;
    setExportError('');
    setSnapshotNotice('');
    setExporting('snapshot');
    try {
      const res = await reportsService.createSnapshot(projectId);
      setSnapshotNotice(`Snapshot v${res.data?.version} enregistré dans l’historique.`);
      await refetchSnapshots();
    } catch {
      setExportError('Impossible d’archiver le snapshot de rapport.');
    } finally {
      setExporting(null);
    }
  };

  // ── Calculs ────────────────────────────────────────────────────────────────

  const objectives = project?.objectives ?? [];
  const feedItems  = feedData?.data ?? [];
  const evals      = Array.isArray(hypothesisEvals) ? hypothesisEvals : [];

  const sourceOptions = [
    ...new Set(feedItems.map((item: any) => item.source_type ?? item.source_name ?? 'Inconnu')),
  ].filter(Boolean);
  const filteredFeedItems = feedItems.filter((item: any) => {
    const itemSource = item.source_type ?? item.source_name ?? 'Inconnu';
    const score = Math.round((item.relevance_score ?? 0) * 100);
    const matchSource = sourceFilter === 'ALL' || itemSource === sourceFilter;
    const matchScore = score >= minScore;
    return matchSource && matchScore;
  });

  const impactPie = (Object.entries(IMPACT_CFG) as [HypothesisImpact, { label: string; color: string }][])
    .map(([key, cfg]) => ({
      name:  cfg.label,
      value: feedItems.filter((i: any) => i.hypothesis_impact === key).length,
      color: cfg.color,
    }))
    .filter(d => d.value > 0);

  const itemsByDay = (() => {
    const counts: Record<string, number> = {};
    feedItems.forEach((item: any) => {
      const d = item.enriched_at?.slice(0, 10);
      if (d) counts[d] = (counts[d] ?? 0) + 1;
    });
    return Object.entries(counts)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14)
      .map(([date, count]) => ({
        date: new Date(date).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }),
        count,
      }));
  })();

  const topSources = (() => {
    const counts: Record<string, number> = {};
    feedItems.forEach((item: any) => {
      const s = item.source_name ?? item.source_type ?? 'Inconnu';
      counts[s] = (counts[s] ?? 0) + 1;
    });
    return Object.entries(counts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 8)
      .map(([name, count]) => ({ name: name.slice(0, 22), count }));
  })();

  const topItems = [...feedItems]
    .sort((a: any, b: any) => (b.relevance_score ?? 0) - (a.relevance_score ?? 0))
    .slice(0, 5);

  const supportedCount = evals.filter((e: any) => e.status === 'SUPPORTED').length;
  const contradictedCount = evals.filter((e: any) => e.status === 'CONTRADICTED').length;
  const completionPct = procStats?.total_raw
    ? Math.round(((procStats?.total_processed ?? 0) / procStats.total_raw) * 100)
    : 0;
  const enrichmentPct = procStats?.total_processed
    ? Math.round(((aiStats?.total_enriched ?? 0) / procStats.total_processed) * 100)
    : 0;

  const syntheseLines: string[] = [];
  if ((aiStats?.total_enriched ?? 0) === 0) {
    syntheseLines.push('Aucun insight IA généré — lancez l\'enrichissement depuis la page dédiée.');
  } else {
    syntheseLines.push(
      `${aiStats?.total_enriched ?? 0} insight(s) produits pour ${Math.round((aiStats?.avg_relevance ?? 0) * 100)}% de pertinence moyenne.`,
    );
    if (supportedCount > 0) {
      syntheseLines.push(`${supportedCount} hypothèse(s) sont actuellement supportées par les preuves collectées.`);
    }
    if (contradictedCount > 0) {
      syntheseLines.push(`${contradictedCount} hypothèse(s) sont contredites — une révision stratégique est recommandée.`);
    }
    if ((procStats?.pending ?? 0) > 0) {
      syntheseLines.push(`${procStats.pending} item(s) restent en attente de traitement (collecte → nettoyage).`);
    }
  }

  const cardStyle: React.CSSProperties = {
    background: 'var(--va-surface)', border: '1px solid #D6CBFA', borderRadius: '1rem',
  };

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">

        {/* Breadcrumb */}
        <div className="mb-1">
          <Link to={`/projects/${projectId}`} className="text-xs font-medium"
            style={{ color: '#5F5880' }}>
            ← Retour au projet
          </Link>
        </div>

        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
          <div>
            <div className="flex items-center gap-3 mb-1">
              <h1 className="text-2xl font-bold text-white">Dashboard Stratégique</h1>
              <span className="text-xs px-2.5 py-1 rounded-full font-semibold"
                style={{ background: 'rgba(165,119,255,0.1)', color: '#4B2E9E',
                         border: '1px solid rgba(165,119,255,0.2)' }}>
                Cycle complet
              </span>
            </div>
            <p className="text-sm" style={{ color: '#5F5880' }}>
              {project?.nom} · Vue décisionnelle consolidée (données réelles)
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to={`/projects/${projectId}/enriched`}
              className="text-sm font-semibold px-4 py-2 rounded-xl transition"
              style={{ background: 'rgba(165,119,255,0.15)', color: '#6D3FD9',
                       border: '1px solid rgba(165,119,255,0.3)' }}>
              Enrichissement IA
            </Link>
            <Link to={`/projects/${projectId}/processed`}
              className="text-sm font-semibold px-4 py-2 rounded-xl transition"
              style={{ background: 'rgba(16,185,129,0.15)', color: '#047857',
                       border: '1px solid rgba(16,185,129,0.3)' }}>
              Données nettoyées
            </Link>
            <Link to={`/projects/${projectId}/report`}
              className="text-sm font-semibold px-4 py-2 rounded-xl transition"
              style={{ background: '#A577FF', color: 'white' }}>
              Rapport décisionnel
            </Link>
            <button
              type="button"
              onClick={handleExportView}
              disabled={!!exporting}
              className="text-xs font-semibold px-3.5 py-2 rounded-xl transition"
              style={{
                background: 'rgba(251,191,36,0.15)', color: '#92400E',
                border: '1px solid rgba(251,191,36,0.3)',
                opacity: exporting ? 0.6 : 1,
                cursor: exporting ? 'not-allowed' : 'pointer',
              }}>
              {exporting === 'view' ? 'Ouverture...' : 'Voir HTML'}
            </button>
            <button
              type="button"
              onClick={handleExportDownload}
              disabled={!!exporting}
              className="text-xs font-semibold px-3.5 py-2 rounded-xl transition"
              style={{
                background: 'rgba(234,88,12,0.15)', color: '#9A3412',
                border: '1px solid rgba(234,88,12,0.3)',
                opacity: exporting ? 0.6 : 1,
                cursor: exporting ? 'not-allowed' : 'pointer',
              }}>
              {exporting === 'download' ? 'Téléchargement...' : 'Export HTML'}
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={!!exporting}
              className="text-xs font-semibold px-3.5 py-2 rounded-xl transition"
              style={{
                background: 'rgba(239,68,68,0.15)', color: '#B91C1C',
                border: '1px solid rgba(239,68,68,0.3)',
                opacity: exporting ? 0.6 : 1,
                cursor: exporting ? 'not-allowed' : 'pointer',
              }}>
              {exporting === 'pdf' ? 'Génération PDF...' : 'Export PDF'}
            </button>
            <button
              type="button"
              onClick={handleCreateSnapshot}
              disabled={!!exporting}
              className="text-xs font-semibold px-3.5 py-2 rounded-xl transition"
              style={{
                background: 'rgba(165,119,255,0.15)', color: '#4B2E9E',
                border: '1px solid rgba(165,119,255,0.3)',
                opacity: exporting ? 0.6 : 1,
                cursor: exporting ? 'not-allowed' : 'pointer',
              }}>
              {exporting === 'snapshot' ? 'Archivage...' : 'Archiver v' + ((snapshots[0]?.version ?? 0) + 1)}
            </button>
          </div>
        </div>


        {snapshotNotice && (
          <div className="mb-4 px-4 py-2.5 rounded-xl text-xs font-medium flex items-center justify-between gap-3"
            style={{ background: 'rgba(16,185,129,0.1)', color: '#047857', border: '1px solid rgba(16,185,129,0.25)' }}>
            <span>{snapshotNotice}</span>
            {snapshots.length > 0 && (
              <button
                type="button"
                onClick={() => reportsService.openSnapshotHtml(projectId!, snapshots[0].id)}
                className="underline font-bold"
              >
                Ouvrir le snapshot
              </button>
            )}
          </div>
        )}

        {exportError && (
          <div className="mb-4 px-4 py-3 rounded-xl text-sm"
            style={{ background: 'rgba(239,68,68,0.1)', color: '#B91C1C', border: '1px solid rgba(239,68,68,0.2)' }}>
            {exportError}
          </div>
        )}

        {/* KPIs principaux + Indicateurs décisionnels réels */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
          {[
            { label: 'Items collectés', count: procStats?.total_raw ?? strategicDash?.overview?.raw_items ?? 0,
              color: '#4B2E9E', bg: 'rgba(165,119,255,0.1)' },
            { label: 'Taux de bruit',
              count: strategicDash?.overview?.noise_rate !== null && strategicDash?.overview?.noise_rate !== undefined
                ? `${strategicDash.overview.noise_rate}%`
                : '—',
              color: '#92400E', bg: 'rgba(251,191,36,0.1)' },
            { label: 'Preuves vérifiées', count: evidenceSummary?.verified ?? strategicDash?.overview?.verified_evidence ?? 0,
              color: '#047857', bg: 'rgba(16,185,129,0.1)' },
            { label: 'Sources indép.', count: strategicDash?.overview?.independent_sources ?? evidenceSummary?.independent_sources ?? 0,
              color: '#6D3FD9', bg: 'rgba(165,119,255,0.1)' },
          ].map((stat, i) => (
            <div key={i} className="p-4 rounded-2xl"
              style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-xl flex items-center justify-center text-xl font-bold"
                  style={{ background: stat.bg, color: stat.color }}>
                  {stat.count}
                </div>
                <p className="text-[10px] font-bold uppercase tracking-widest"
                  style={{ color: '#4B2E9E' }}>{stat.label}</p>
              </div>
            </div>
          ))}
        </div>
        <p className="-mt-2 mb-5 text-[10px] leading-relaxed" style={{ color: '#5F5880' }}>
          Le taux de bruit reprend le même calcul que la page Mesure du bruit : documents bruités uniques ÷ documents vus (doublons exacts inclus). Les erreurs techniques sont affichées séparément.
          {' '}<Link to={`/projects/${projectId}/noise`} className="font-semibold underline" style={{ color: '#6D3FD9' }}>Voir les catégories et le détail du calcul →</Link>
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5 mb-8">
          {[
            { label: 'Signaux faibles', val: strategicDash?.overview?.weak_signals ?? 0, color: '#92400E', to: `/projects/${projectId}/synthesis` },
            { label: 'Contradictions', val: strategicDash?.overview?.contradictions ?? 0, color: '#B91C1C', to: `/projects/${projectId}/synthesis` },
            { label: 'Opportunités', val: strategicDash?.overview?.opportunities ?? 0, color: '#047857', to: `/projects/${projectId}/risks` },
            { label: 'Menaces', val: strategicDash?.overview?.threats ?? 0, color: '#9A3412', to: `/projects/${projectId}/insights` },
            { label: 'Risques (crit.)', val: `${strategicDash?.overview?.risks_total ?? 0} (${strategicDash?.overview?.risks_by_level?.CRITICAL ?? 0})`, color: '#B91C1C', to: `/projects/${projectId}/risks` },
            { label: 'Reco. / Actions', val: `${strategicDash?.overview?.recommendations_pending ?? 0} / ${strategicDash?.overview?.actions_in_progress ?? 0}`, color: '#4B2E9E', to: `/projects/${projectId}/decisions` },
          ].map((k) => (
            <Link key={k.label} to={k.to} className="p-3 rounded-xl transition hover:border-[var(--va-accent)]/40"
              style={{ background: 'var(--va-surface)', border: '1px solid #D6CBFA' }}>
              <p className="text-[10px] font-semibold" style={{ color: '#5F5880' }}>{k.label}</p>
              <p className="text-lg font-extrabold mt-0.5" style={{ color: k.color }}>{k.val}</p>
            </Link>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-8">
          {[
            { label: 'Signaux à examiner', value: disseminationDash?.analytical?.weakSignalsByReview?.PROPOSED ?? 0, note: 'revue humaine', color: '#92400E' },
            { label: 'Tendances historisées', value: disseminationDash?.analytical?.activeTrendPoints ?? 0, note: 'points observés', color: '#4B2E9E' },
            { label: 'Décisions documentaires', value: disseminationDash?.analytical?.documentReviewDecisions ?? 0, note: 'historique humain', color: '#047857' },
          ].map((item) => (
            <div key={item.label} className="p-4 rounded-2xl" style={{ background: 'var(--va-surface)', border: '1px solid #D6CBFA' }}>
              <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: '#5F5880' }}>{item.label}</p>
              <p className="text-2xl font-extrabold mt-1" style={{ color: item.color }}>{item.value}</p>
              <p className="text-[10px] mt-1" style={{ color: '#5F5880' }}>{item.note}</p>
            </div>
          ))}
        </div>

        {/* Historique rapide des rapports archivés */}
        {snapshots.length > 0 && (
          <div className="mb-6 p-4 rounded-2xl" style={{ background: 'var(--va-surface)', border: '1px solid #D6CBFA' }}>
            <p className="text-[11px] font-bold uppercase tracking-wider mb-2" style={{ color: '#5F5880' }}>
              Historique des rapports versionnés ({snapshots.length})
            </p>
            <div className="flex flex-wrap gap-2">
              {snapshots.slice(0, 6).map((snap: any) => (
                <button
                  key={snap.id}
                  type="button"
                  onClick={() => reportsService.openSnapshotHtml(projectId!, snap.id)}
                  className="text-xs px-3 py-1.5 rounded-lg flex items-center gap-2 transition hover:bg-violet-500/15"
                  style={{ background: 'var(--va-surface-sunken)', border: '1px solid #D6CBFA', color: '#150A35' }}
                >
                  <strong className="text-white">v{snap.version}</strong>
                  <span>{snap.status}</span>
                  <span style={{ color: '#5F5880' }}>
                    {new Date(snap.created_at).toLocaleDateString('fr-FR')}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {projectId && <AnalysisMethodsCard projectId={projectId} />}

        {/* Onglets */}
        <div className="flex flex-wrap gap-2 mb-6">
          {[
            { key: 'overview',   label: 'Vue générale'    },
            { key: 'hypotheses', label: 'Hypothèses'       },
            { key: 'feed',       label: "Flux d'insights"  },
            { key: 'evidence',   label: 'Preuves'          },
            { key: 'strategic',  label: 'Synthèse stratégique' },
            { key: 'signals',    label: 'Signaux faibles'  },
            { key: 'synthese',   label: 'Synthèse & jobs'  },
          ].map(tab => (
            <button key={tab.key}
              onClick={() => setActiveTab(tab.key as any)}
              className="px-4 py-2 rounded-xl text-sm font-semibold transition cursor-pointer"
              style={activeTab === tab.key
                ? { background: '#A577FF', color: 'white' }
                : { background: 'var(--va-surface)', color: '#4B2E9E', border: '1px solid var(--va-border)' }}>
              {tab.label}
            </button>
          ))}
        </div>

        {/* ════ TAB: SYNTHÈSE STRATÉGIQUE ════ */}
        {activeTab === 'strategic' && projectId && (
          <StrategicInsightsPanel key={projectId} projectId={projectId} />
        )}

        {/* ════ TAB: SIGNAUX FAIBLES & TENDANCES ════ */}
        {activeTab === 'signals' && projectId && (
          <WeakSignalsPanel key={projectId} projectId={projectId} />
        )}

        {/* ════ TAB: VUE GÉNÉRALE ════ */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            {projectId && <PipelineStatusPanel key={projectId} projectId={projectId} />}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

              {/* Évolution temporelle */}
              <div style={{ ...cardStyle, padding: '1.5rem' }}>
                <p className="text-xs font-bold uppercase tracking-widest mb-4"
                  style={{ color: '#6E6794' }}>Insights par jour — 14 derniers jours</p>
                {itemsByDay.length === 0 ? (
                  <div className="h-44 flex items-center justify-center text-sm"
                    style={{ color: '#6E6794' }}>Aucune donnée</div>
                ) : (
                  <ResponsiveContainer width="100%" height={176}>
                    <LineChart data={itemsByDay}>
                      <XAxis dataKey="date" tick={{ fill: '#5F5880', fontSize: 10 }}
                        axisLine={false} tickLine={false} />
                      <YAxis tick={{ fill: '#5F5880', fontSize: 10 }}
                        axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                      <Line type="monotone" dataKey="count" stroke="#A577FF"
                        strokeWidth={2} dot={{ fill: '#6D3FD9', r: 3 }} name="Insights" />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>

              {/* Distribution impact */}
              <div style={{ ...cardStyle, padding: '1.5rem' }}>
                <p className="text-xs font-bold uppercase tracking-widest mb-4"
                  style={{ color: '#6E6794' }}>Distribution de l'impact IA</p>
                {impactPie.length === 0 ? (
                  <div className="h-44 flex items-center justify-center text-sm"
                    style={{ color: '#6E6794' }}>Lancez l'enrichissement IA</div>
                ) : (
                  <ResponsiveContainer width="100%" height={176}>
                    <PieChart>
                      <Pie data={impactPie} cx="50%" cy="50%"
                        innerRadius={44} outerRadius={72} paddingAngle={3} dataKey="value">
                        {impactPie.map((entry, i) => (
                          <Cell key={i} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                      <Legend wrapperStyle={{ fontSize: '10px', color: '#4B2E9E' }}
                        iconType="circle" iconSize={8} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

              {/* Top sources */}
              <div style={{ ...cardStyle, padding: '1.5rem' }}>
                <p className="text-xs font-bold uppercase tracking-widest mb-4"
                  style={{ color: '#6E6794' }}>Top sources</p>
                {topSources.length === 0 ? (
                  <div className="h-44 flex items-center justify-center text-sm"
                    style={{ color: '#6E6794' }}>Aucune source</div>
                ) : (
                  <ResponsiveContainer width="100%" height={176}>
                    <BarChart data={topSources} layout="vertical">
                      <XAxis type="number" tick={{ fill: '#5F5880', fontSize: 10 }}
                        axisLine={false} tickLine={false} />
                      <YAxis dataKey="name" type="category" width={90}
                        tick={{ fill: '#4B2E9E', fontSize: 10 }}
                        axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                      <Bar dataKey="count" radius={[0, 4, 4, 0]} name="Articles">
                        {topSources.map((_, i) => (
                          <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>

              {/* Pipeline */}
              <div style={{ ...cardStyle, padding: '1.5rem' }}>
                <p className="text-xs font-bold uppercase tracking-widest mb-4"
                  style={{ color: '#6E6794' }}>État du pipeline</p>
                <div className="space-y-4">
                  {[
                    { icon: '📦', label: 'Collecte',          value: procStats?.total_raw ?? 0,       color: '#4B2E9E' },
                    { icon: '🧹', label: 'Processing',        value: procStats?.total_processed ?? 0, color: '#047857' },
                    { icon: '🧠', label: 'Enrichissement IA', value: aiStats?.total_enriched ?? 0,    color: '#6D3FD9' },
                  ].map((bar, i) => {
                    const max = procStats?.total_raw ?? 1;
                    const pct = max > 0 ? Math.min(100, Math.round((bar.value / max) * 100)) : 0;
                    return (
                      <div key={i}>
                        <div className="flex justify-between items-center mb-1 text-xs">
                          <span style={{ color: '#4B2E9E' }}>{bar.icon} {bar.label}</span>
                          <span style={{ color: bar.color }}>{bar.value.toLocaleString()} ({pct}%)</span>
                        </div>
                        <div className="h-2 rounded-full" style={{ background: 'var(--va-border)' }}>
                          <div className="h-2 rounded-full transition-all duration-700"
                            style={{ width: `${pct}%`, background: bar.color }} />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-5 pt-4 grid grid-cols-3 gap-3 text-center"
                  style={{ borderTop: '1px solid #D6CBFA' }}>
                  {[
                    { label: 'En attente',  value: procStats?.pending ?? 0,
                      color: '#92400E' },
                    { label: 'Supportées',
                      value: (aiStats?.by_impact as any)?.SUPPORTED ?? 0, color: '#047857' },
                    { label: 'Contredites',
                      value: (aiStats?.by_impact as any)?.CONTRADICTED ?? 0, color: '#B91C1C' },
                  ].map((s, i) => (
                    <div key={i}>
                      <p className="text-xl font-bold" style={{ color: s.color }}>{s.value}</p>
                      <p className="text-[10px]" style={{ color: '#5F5880' }}>{s.label}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Top insights */}
            {topItems.length > 0 && (
              <div style={{ ...cardStyle, overflow: 'hidden' }}>
                <div className="px-5 py-4" style={{ borderBottom: '1px solid #D6CBFA' }}>
                  <h2 className="text-sm font-bold text-white">Insights haute pertinence</h2>
                </div>
                {topItems.map((item: any, i: number) => {
                  const cfg = IMPACT_CFG[item.hypothesis_impact as HypothesisImpact] ?? IMPACT_CFG.OPEN;
                  const pct = Math.round((item.relevance_score ?? 0) * 100);
                  return (
                    <div key={item.id}
                      className="px-5 py-4 flex items-center gap-4"
                      style={{ borderBottom: i < topItems.length - 1 ? '1px solid #D6CBFA' : 'none' }}>
                      <span className="text-lg font-bold w-5 shrink-0"
                        style={{ color: '#6E6794' }}>{i + 1}</span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-white line-clamp-1">
                          {item.title ?? item.processed_item?.title ?? 'Sans titre'}
                        </p>
                        <p className="text-xs line-clamp-1 mt-0.5" style={{ color: '#5F5880' }}>
                          {item.summary ?? 'Aucun résumé'}
                        </p>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0"
                        style={{ background: `${cfg.color}20`, color: cfg.color,
                                 border: `1px solid ${cfg.color}40` }}>
                        {cfg.label}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <div className="w-14 h-1.5 rounded-full" style={{ background: 'var(--va-border)' }}>
                          <div className="h-1.5 rounded-full"
                            style={{ width: `${pct}%`, background: '#34d399' }} />
                        </div>
                        <span className="text-xs font-bold" style={{ color: '#047857' }}>{pct}%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ════ TAB: HYPOTHÈSES ════ */}
        {activeTab === 'hypotheses' && (
          <div className="space-y-4">

            {/* Compteurs */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
              {(Object.entries(IMPACT_CFG) as [HypothesisImpact, { label: string; color: string }][])
                .map(([key, cfg]) => {
                  const count = (aiStats?.by_impact as any)?.[key] ?? 0;
                  return (
                    <div key={key} className="p-4 rounded-2xl text-center"
                      style={{ background: `${cfg.color}10`, border: `1px solid ${cfg.color}30` }}>
                      <p className="text-2xl font-bold" style={{ color: cfg.color }}>{count}</p>
                      <p className="text-[10px] font-bold uppercase tracking-wider mt-1"
                        style={{ color: '#5F5880' }}>{cfg.label}</p>
                    </div>
                  );
                })}
            </div>

            {/* Arborescence objectifs > axes > hypothèses */}
            {objectives.length === 0 ? (
              <div className="rounded-2xl py-12 text-center" style={cardStyle}>
                <p className="text-sm" style={{ color: '#5F5880' }}>Aucun objectif défini</p>
              </div>
            ) : (
              objectives.map((obj: any) => (
                <div key={obj.id} style={cardStyle} className="overflow-hidden">
                  <div className="px-5 py-4 flex items-center gap-3"
                    style={{ borderBottom: '1px solid #D6CBFA' }}>
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full shrink-0"
                      style={{ background: 'rgba(165,119,255,0.15)', color: '#4B2E9E',
                               border: '1px solid rgba(165,119,255,0.2)' }}>
                      Objectif {obj.priority}
                    </span>
                    <p className="text-sm font-semibold text-white">{obj.content}</p>
                  </div>

                  {(obj.axes ?? []).map((axe: any) => (
                    <div key={axe.id}>
                      <div className="px-8 py-3 flex items-center gap-3"
                        style={{ borderBottom: '1px solid #D6CBFA',
                                 background: 'rgba(165,119,255,0.03)' }}>
                        <span className="text-xs font-bold px-2 py-0.5 rounded-full"
                          style={{ background: 'rgba(165,119,255,0.15)', color: '#4B2E9E' }}>Axe</span>
                        <p className="text-sm font-medium text-white">{axe.name}</p>
                      </div>

                      {(axe.hypotheses ?? []).map((hyp: any) => {
                        const eva = evals.find((e: any) => e.hypothesis_id === hyp.id);
                        const impact: HypothesisImpact = (eva?.status as HypothesisImpact) ?? 'OPEN';
                        const cfg  = IMPACT_CFG[impact];
                        const exploitable = eva?.exploitable_evidence_count ?? 0;
                        const verified = eva?.verified_evidence_count ?? eva?.evidence_count ?? 0;
                        const excluded = eva?.excluded_low_relevance_count ?? 0;
                        const independent = eva?.independent_evidence_count ?? 0;
                        return (
                          <div key={hyp.id}
                            className="flex items-center gap-4 px-12 py-4 hover:bg-violet-500/10 transition"
                            style={{ borderBottom: '1px solid #D6CBFA',
                                     background: 'rgba(16,185,129,0.02)' }}>
                            <div className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ background: cfg.color, boxShadow: `0 0 6px ${cfg.color}` }} />
                            <div className="flex-1 min-w-0">
                              <p className="text-sm text-white line-clamp-2">{hyp.content}</p>
                              <p className="text-xs mt-0.5" style={{ color: '#5F5880' }}>
                                {exploitable} preuve{exploitable > 1 ? 's' : ''} exploitable{exploitable > 1 ? 's' : ''} sur {verified} vérifiée{verified > 1 ? 's' : ''}
                                {excluded > 0 ? ` · ${excluded} exclue${excluded > 1 ? 's' : ''} pour pertinence` : ''}
                                {' · '}{independent} source{independent > 1 ? 's' : ''} indép. ·{' '}
                                {hyp.collection_plans?.length ?? 0} plan{(hyp.collection_plans?.length ?? 0) > 1 ? 's' : ''}
                              </p>
                              {qcvLabel(eva?.status_reason) && (
                                <p className="text-xs mt-0.5 font-medium" style={{ color: cfg.color }}>
                                  {qcvLabel(eva?.status_reason)}
                                </p>
                              )}
                            </div>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0"
                              style={{ background: `${cfg.color}20`, color: cfg.color,
                                       border: `1px solid ${cfg.color}40` }}>
                              {cfg.label}
                            </span>
                            <span className="text-xs font-bold shrink-0 tabular-nums"
                              style={{ color: cfg.color }}>
                              QCV {formatQcv(eva?.weighted_score)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>
        )}

        {/* ════ TAB: SYNTHÈSE ════ */}
        {activeTab === 'synthese' && (
          <div className="space-y-6">
            <div style={{ ...cardStyle, padding: '1.5rem' }}>
              <p className="text-xs font-bold uppercase tracking-widest mb-4"
                style={{ color: '#6E6794' }}>Synthèse décisionnelle</p>
              <ul className="space-y-3">
                {syntheseLines.map((line, i) => (
                  <li key={i} className="flex gap-3 text-sm" style={{ color: '#150A35' }}>
                    <span style={{ color: '#4B2E9E' }}>•</span>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-6 grid grid-cols-2 gap-4">
                <div className="p-4 rounded-xl" style={{ background: 'var(--va-surface-sunken)' }}>
                  <p className="text-[10px] uppercase tracking-widest mb-1" style={{ color: '#5F5880' }}>Taux de traitement</p>
                  <p className="text-2xl font-bold" style={{ color: '#047857' }}>{completionPct}%</p>
                </div>
                <div className="p-4 rounded-xl" style={{ background: 'var(--va-surface-sunken)' }}>
                  <p className="text-[10px] uppercase tracking-widest mb-1" style={{ color: '#5F5880' }}>Taux d'enrichissement IA</p>
                  <p className="text-2xl font-bold" style={{ color: '#6D3FD9' }}>{enrichmentPct}%</p>
                </div>
              </div>
              <div className="mt-5 flex flex-wrap gap-3">
                <Link to={`/analyse/${projectId}`}
                  className="text-sm font-semibold px-4 py-2 rounded-xl"
                  style={{ background: 'rgba(165,119,255,0.15)', color: '#4B2E9E', border: '1px solid rgba(165,119,255,0.3)' }}>
                  Analyse approfondie (Sprint 7) →
                </Link>
              </div>
            </div>

            <div style={{ ...cardStyle, overflow: 'hidden' }}>
              <div className="px-5 py-4" style={{ borderBottom: '1px solid #D6CBFA' }}>
                <h2 className="text-sm font-bold text-white">Derniers jobs d'enrichissement IA</h2>
              </div>
              {!enrichmentJobs?.length ? (
                <div className="py-10 text-center text-sm" style={{ color: '#5F5880' }}>
                  Aucun job d'enrichissement enregistré
                </div>
              ) : (
                enrichmentJobs.map((job: any, i: number) => (
                  <div key={job.id} className="px-5 py-4 flex items-center justify-between gap-4"
                    style={{ borderBottom: i < enrichmentJobs.length - 1 ? '1px solid #D6CBFA' : 'none' }}>
                    <div>
                      <p className="text-sm font-medium text-white">
                        {job.status} · {job.processed ?? 0} traités · {job.failed ?? 0} erreurs
                      </p>
                      <p className="text-xs mt-0.5" style={{ color: '#5F5880' }}>
                        {job.created_at
                          ? new Date(job.created_at).toLocaleString('fr-FR')
                          : '—'}
                      </p>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                      style={{
                        background: job.status === 'DONE' ? 'rgba(16,185,129,0.1)' : 'rgba(251,191,36,0.1)',
                        color: job.status === 'DONE' ? '#047857' : '#92400E',
                      }}>
                      {job.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ════ TAB: FEED ════ */}
        {activeTab === 'feed' && (
          <div>
            {feedItems.length === 0 ? (
              <div className="rounded-2xl py-16 text-center" style={cardStyle}>
                <p className="text-4xl mb-3">📰</p>
                <p className="text-sm font-medium text-white mb-1">Aucun insight disponible</p>
                <p className="text-xs mb-5" style={{ color: '#5F5880' }}>
                  Lancez l'enrichissement IA pour générer des insights
                </p>
                <Link to={`/projects/${projectId}/enriched`}
                  className="inline-block text-sm font-semibold px-5 py-2 rounded-xl text-white"
                  style={{ background: 'var(--gradient-soft)' }}>
                  Enrichissement IA →
                </Link>
              </div>
            ) : (
              <div style={{ ...cardStyle, overflow: 'hidden' }}>
                <div className="px-5 py-4 flex items-start justify-between gap-4"
                  style={{ borderBottom: '1px solid #D6CBFA' }}>
                  <div>
                    <h2 className="text-sm font-bold text-white">Flux d'insights</h2>
                    <p className="text-xs mt-0.5" style={{ color: '#5F5880' }}>
                      {filteredFeedItems.length} résultat(s) affiché(s) sur {feedItems.length}
                    </p>
                  </div>
                  <Link to={`/projects/${projectId}/enriched`}
                    className="text-xs font-semibold px-2.5 py-1 rounded-lg shrink-0"
                    style={{ background: 'rgba(165,119,255,0.1)', color: '#6D3FD9',
                             border: '1px solid rgba(165,119,255,0.2)' }}>
                    Voir tout →
                  </Link>
                </div>

                <div className="px-5 py-4 grid grid-cols-1 md:grid-cols-3 gap-3"
                  style={{ borderBottom: '1px solid #D6CBFA', background: 'var(--va-surface-sunken)' }}>
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-widest mb-1" style={{ color: '#6E6794' }}>
                      Source
                    </label>
                    <select
                      value={sourceFilter}
                      onChange={(e) => setSourceFilter(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg text-xs outline-none"
                      style={{ background: 'var(--va-surface)', border: '1px solid #D6CBFA', color: 'white' }}
                    >
                      <option value="ALL">Toutes les sources</option>
                      {sourceOptions.map((source) => (
                        <option key={String(source)} value={String(source)}>{String(source)}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-widest mb-1" style={{ color: '#6E6794' }}>
                      Score minimum
                    </label>
                    <select
                      value={minScore}
                      onChange={(e) => setMinScore(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-lg text-xs outline-none"
                      style={{ background: 'var(--va-surface)', border: '1px solid #D6CBFA', color: 'white' }}
                    >
                      <option value={0}>0%</option>
                      <option value={20}>20%</option>
                      <option value={40}>40%</option>
                      <option value={60}>60%</option>
                      <option value={80}>80%</option>
                    </select>
                  </div>

                  <div className="flex items-end gap-2">
                    <button
                      onClick={() => { setSourceFilter('ALL'); setMinScore(0); }}
                      className="w-full text-xs font-semibold px-3 py-2 rounded-lg transition"
                      style={{ background: 'var(--va-border)', color: '#4B2E9E', border: '1px solid #B9AEE3' }}
                    >
                      Réinitialiser
                    </button>
                  </div>
                </div>

                {filteredFeedItems.length === 0 ? (
                  <div className="py-16 text-center">
                    <p className="text-sm font-medium text-white mb-1">Aucun résultat pour ces filtres</p>
                    <p className="text-xs" style={{ color: '#5F5880' }}>
                      Ajustez la source ou le score minimum
                    </p>
                  </div>
                ) : (
                  filteredFeedItems.map((item: any, i: number) => {
                    const cfg = IMPACT_CFG[item.hypothesis_impact as HypothesisImpact] ?? IMPACT_CFG.OPEN;
                    const pct = Math.round((item.relevance_score ?? 0) * 100);
                    return (
                      <div key={item.id}
                        className="px-5 py-4 flex items-start gap-3 hover:bg-violet-500/10 transition"
                        style={{ borderBottom: i < filteredFeedItems.length - 1 ? '1px solid #D6CBFA' : 'none' }}>
                        <div className="w-2 h-2 rounded-full mt-2 shrink-0"
                          style={{ background: cfg.color, boxShadow: `0 0 4px ${cfg.color}` }} />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-white line-clamp-1 mb-1">
                            {item.title ?? item.processed_item?.title ?? 'Sans titre'}
                          </p>
                          <p className="text-xs line-clamp-2" style={{ color: '#5F5880' }}>
                            {item.summary ?? item.answer ?? 'Aucun résumé'}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            <span className="text-[10px] px-2 py-0.5 rounded-full"
                              style={{ background: 'rgba(165,119,255,0.1)', color: '#4B2E9E', border: '1px solid rgba(165,119,255,0.2)' }}>
                              {item.source_type ?? item.source_name ?? 'Inconnu'}
                            </span>
                            <span className="text-[10px] px-2 py-0.5 rounded-full"
                              style={{ background: 'rgba(16,185,129,0.1)', color: '#047857', border: '1px solid rgba(16,185,129,0.2)' }}>
                              {pct}% pertinence
                            </span>
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-sm font-bold mb-1" style={{ color: '#047857' }}>{pct}%</p>
                          <p className="text-[10px] mb-1" style={{ color: '#6E6794' }}>
                            {item.enriched_at
                              ? new Date(item.enriched_at).toLocaleDateString('fr-FR',
                                  { day: '2-digit', month: '2-digit', year: 'numeric' })
                              : '—'}
                          </p>
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full"
                            style={{ background: `${cfg.color}20`, color: cfg.color,
                                     border: `1px solid ${cfg.color}30` }}>
                            {cfg.label}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        )}

        {/* ════ TAB: PREUVES (E2 / E6) ════ */}
        {activeTab === 'evidence' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                { label: 'Preuves vérifiées', value: evidenceSummary?.verified ?? 0, color: '#4B2E9E' },
                { label: 'Exploitables (QCV)', value: evidenceSummary?.exploitable ?? 0, color: '#047857' },
                { label: 'Exclues pour pertinence', value: evidenceSummary?.excluded_low_relevance ?? 0, color: '#92400E' },
                { label: 'Sources indépendantes (exploitables)', value: evidenceSummary?.independent_sources ?? 0, color: '#6D3FD9' },
              ].map((stat) => (
                <div key={stat.label} className="rounded-2xl px-5 py-4" style={cardStyle}>
                  <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: '#5F5880' }}>
                    {stat.label}
                  </p>
                  <p className="text-2xl font-bold mt-1 tabular-nums" style={{ color: stat.color }}>
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>

            <div className="rounded-2xl px-5 py-4 flex flex-wrap items-center gap-x-6 gap-y-2"
              style={cardStyle}>
              <span className="text-xs" style={{ color: '#4B2E9E' }}>
                Total : <strong className="text-white">{evidenceSummary?.total ?? 0}</strong>
              </span>
              <span className="text-xs" style={{ color: '#4B2E9E' }}>
                Fiabilité non évaluée (UNKNOWN) :{' '}
                <strong style={{ color: (evidenceSummary?.unknown_reliability ?? 0) > 0 ? '#92400E' : '#047857' }}>
                  {evidenceSummary?.unknown_reliability ?? 0}
                </strong>
              </span>
              <span className="text-xs" style={{ color: '#4B2E9E' }}>
                Seuil de pertinence : <strong className="text-white">{evidenceSummary?.min_relevance ?? '—'}</strong>
              </span>
              <span className="text-xs" style={{ color: '#4B2E9E' }}>
                Officielles : <strong className="text-white">{evidenceSummary?.official ?? 0}</strong>
              </span>
            </div>

            <div style={{ ...cardStyle, overflow: 'hidden' }}>
              <div className="px-5 py-4" style={{ borderBottom: '1px solid #D6CBFA' }}>
                <h2 className="text-sm font-bold text-white">Preuves et fiabilité de la source</h2>
                <p className="text-xs mt-0.5" style={{ color: '#5F5880' }}>
                  La note affichée est celle utilisée lors de l'analyse. « UNKNOWN » signifie
                  « non évaluée », pas « note C ».
                </p>
              </div>

              {(evidenceList?.data ?? []).length === 0 ? (
                <div className="py-16 text-center">
                  <p className="text-sm font-medium text-white mb-1">Aucune preuve extraite</p>
                  <p className="text-xs" style={{ color: '#5F5880' }}>
                    Lancez l'enrichissement pour produire des preuves vérifiables.
                  </p>
                </div>
              ) : (
                (evidenceList?.data ?? []).map((ev: any, i: number) => {
                  const sourceUrl = ev.document?.article_url || ev.document?.source_url || ev.source_url || null;
                  const grade = ev.reliability_grade ?? 'UNKNOWN';
                  const gradeColor =
                    grade === 'UNKNOWN' ? '#C8AAFF'
                    : grade === 'A' || grade === 'B' ? '#34d399'
                    : grade === 'C' ? '#fbbf24'
                    : '#f87171';
                  const gradeLabel =
                    grade === 'UNKNOWN' ? 'Fiabilité non évaluée' : `Fiabilité ${grade}`;
                  return (
                    <div key={ev.id} className="px-5 py-4"
                      style={{ borderBottom: i < (evidenceList?.data ?? []).length - 1 ? '1px solid #D6CBFA' : 'none' }}>
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-semibold text-white line-clamp-2">
                            {ev.document?.title ?? ev.claim ?? 'Preuve sans document'}
                          </p>
                          <p className="text-xs mt-1 italic line-clamp-2" style={{ color: '#4B2E9E' }}>
                            « {ev.quote} »
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]"
                            style={{ color: '#5F5880' }}>
                            <span>{ev.document?.source_name ?? 'Source inconnue'}</span>
                            <span>Canal : {ev.document?.source_type ?? '—'}</span>
                            <span>
                              Publication :{' '}
                              {ev.document?.published_at
                                ? new Date(ev.document.published_at).toLocaleDateString('fr-FR')
                                : '—'}
                            </span>
                            <span>
                              Localisation :{' '}
                              {ev.page_number != null ? `page ${ev.page_number}` : 'page —'}
                              {ev.paragraph_index != null ? ` · paragraphe ${ev.paragraph_index}` : ' · paragraphe —'}
                              {ev.char_start != null && ev.char_end != null
                                ? ` · offsets ${ev.char_start}–${ev.char_end}`
                                : ' · offsets —'}
                            </span>
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]"
                            style={{ color: '#5F5880' }}>
                            <span className="font-bold px-2 py-0.5 rounded-full"
                              style={{ background: `${gradeColor}20`, color: gradeColor,
                                       border: `1px solid ${gradeColor}40` }}>
                              {gradeLabel}
                            </span>
                            <span>{ev.source_category ?? 'Catégorie inconnue'}</span>
                            <span>{ev.is_official ? 'Source officielle' : 'Source non officielle'}</span>
                            <span>Pertinence {Math.round((ev.relevance ?? 0) * 100)}%</span>
                            <span>{ev.polarity ?? 'NEUTRAL'}</span>
                            <span>{ev.verified ? 'Vérifiée' : 'Non vérifiée'}</span>
                            <span>{ev.exploitable ? 'Exploitable' : 'Non exploitable'}</span>
                            {ev.registry_version != null && <span>Registre v{ev.registry_version}</span>}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          {sourceUrl && (
                            <a href={sourceUrl} target="_blank" rel="noreferrer"
                              className="text-[10px] font-semibold"
                              style={{ color: '#4B2E9E' }}>
                              Ouvrir la source →
                            </a>
                          )}
                          <p className="text-[10px] mt-1 break-all max-w-[220px]" style={{ color: '#6E6794' }}>
                            {sourceUrl ?? ev.document?.source_name ?? '—'}
                          </p>
                        </div>
                      </div>
                      {projectId && (
                        <EvidenceTagPanel projectId={projectId} evidenceId={ev.id} />
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {Object.keys(evidenceSummary?.by_grade ?? {}).length > 0 && (
              <div className="rounded-2xl px-5 py-4" style={cardStyle}>
                <p className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: '#5F5880' }}>
                  Répartition par note de fiabilité
                </p>
                <div className="flex flex-wrap gap-3">
                  {Object.entries(evidenceSummary?.by_grade ?? {}).map(([grade, count]) => (
                    <span key={grade} className="text-xs px-3 py-1 rounded-full"
                      style={{ background: 'var(--va-border)', color: grade === 'UNKNOWN' ? '#92400E' : '#150A35',
                               border: '1px solid #B9AEE3' }}>
                      {grade === 'UNKNOWN' ? 'UNKNOWN (non évaluée)' : grade} : {String(count)}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

      </div>
    </Layout>
  );
}
