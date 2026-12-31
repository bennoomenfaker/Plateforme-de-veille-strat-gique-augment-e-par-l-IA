import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import ReactFlow, { Background, Controls, MarkerType } from 'reactflow';
import type { Node, Edge } from 'reactflow';
import 'reactflow/dist/style.css';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  BarChart, Bar,
} from 'recharts';
import { useAuth } from '../../context/AuthContext';
import Layout from '../../components/layout/Layout';
import api, { analyseService, insightService, alertsService, aiCopilotService, notificationsService } from '../../services/api';
import { formatQcv } from '../../utils/qcv';

type Period = '7d' | '30d' | '90d' | 'custom';

interface Widget { id: string; label: string; visible: boolean; }

const DEFAULT_WIDGETS: Widget[] = [
  { id: 'stats', label: 'Statistiques', visible: true },
  { id: 'timeseries', label: 'Évolution temporelle', visible: true },
  { id: 'wordcloud', label: 'Nuage de mots', visible: true },
  { id: 'network', label: 'Réseau d\'entités', visible: true },
  { id: 'weak-signals', label: 'Signaux faibles', visible: true },
  { id: 'insights-feed', label: 'Flux d\'insights', visible: true },
];

function loadWidgets(): Widget[] {
  try {
    const saved = localStorage.getItem('dashboard-widgets');
    if (saved) {
      const parsed: Widget[] = JSON.parse(saved);
      const defaultIds = new Set(DEFAULT_WIDGETS.map(w => w.id));
      const savedIds = new Set(parsed.map(w => w.id));
      const missing = DEFAULT_WIDGETS.filter(w => !savedIds.has(w.id));
      if (missing.length) {
        const merged = [...parsed, ...missing];
        localStorage.setItem('dashboard-widgets', JSON.stringify(merged));
        return merged;
      }
      return parsed;
    }
  } catch {}
  return DEFAULT_WIDGETS;
}

export default function DashboardPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<Period>('30d');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [compareMode, setCompareMode] = useState(false);
  const [compareStart, setCompareStart] = useState('');
  const [compareEnd, setCompareEnd] = useState('');
  const [widgets, setWidgets] = useState<Widget[]>(loadWidgets);
  const [showSettings, setShowSettings] = useState(false);
  const [insightProjectId, setInsightProjectId] = useState('');
  const [generatingInsights, setGeneratingInsights] = useState(false);
  const [insightGenResult, setInsightGenResult] = useState<string | null>(null);
  const [selectedSignal, setSelectedSignal] = useState<any | null>(null);
  const [signalExplanation, setSignalExplanation] = useState('');
  const [explainingSignal, setExplainingSignal] = useState(false);

  useEffect(() => {
    localStorage.setItem('dashboard-widgets', JSON.stringify(widgets));
  }, [widgets]);

  const queryParams = useMemo(() => {
    const p: any = { period };
    if (period === 'custom' && startDate) p.startDate = startDate;
    if (endDate) p.endDate = endDate;
    if (compareMode && compareStart) p.compareStart = compareStart;
    if (compareMode && compareEnd) p.compareEnd = compareEnd;
    return p;
  }, [period, startDate, endDate, compareMode, compareStart, compareEnd]);

  const { data: dashData, isLoading } = useQuery({
    queryKey: ['user-dashboard', queryParams],
    queryFn: () => analyseService.getUserDashboard(queryParams).then(r => r.data),
  });

  const { data: projectsData } = useQuery({
    queryKey: ['projects'],
    queryFn: () => api.get('/projects').then(r => r.data),
  });

  const { data: alertsData } = useQuery({
    queryKey: ['alerts-unread'],
    queryFn: () => alertsService.getUnreadCount().then(r => r.data),
  });

  const allProjects = [
    ...(projectsData?.individual || []),
    ...(projectsData?.organisation || []),
  ];

  const current = dashData?.current;
  const previous = dashData?.previous;

  const delta = (field: string) => {
    if (!previous) return null;
    const cur = current?.overview?.[field] ?? 0;
    const prev = previous?.overview?.[field] ?? 0;
    if (prev === 0) return null;
    const pct = Math.round(((cur - prev) / prev) * 100);
    return { pct: Math.abs(pct), positive: pct >= 0 };
  };

  const toggleWidget = (id: string) => {
    setWidgets(prev => prev.map(w => w.id === id ? { ...w, visible: !w.visible } : w));
  };

  const moveWidget = (id: string, dir: 'up' | 'down') => {
    setWidgets(prev => {
      const idx = prev.findIndex(w => w.id === id);
      if (idx < 0) return prev;
      const next = [...prev];
      const swap = dir === 'up' ? idx - 1 : idx + 1;
      if (swap < 0 || swap >= next.length) return prev;
      [next[idx], next[swap]] = [next[swap], next[idx]];
      return next;
    });
  };

  const periodLabel = (p: Period) =>
    p === '7d' ? '7 jours' : p === '30d' ? '30 jours' : p === '90d' ? '90 jours' : 'Personnalisé';

  const effectiveProjectId = insightProjectId || allProjects[0]?.id || '';

  const generateInsights = async () => {
    if (!effectiveProjectId) return;
    setGeneratingInsights(true);
    setInsightGenResult(null);
    try {
      const res = await insightService.generate(effectiveProjectId);
      setInsightGenResult(res.data?.message || `${res.data?.generated ?? 0} insight(s) généré(s)`);
      queryClient.invalidateQueries({ queryKey: ['weak-signals', effectiveProjectId] });
      queryClient.invalidateQueries({ queryKey: ['insights', effectiveProjectId] });
      queryClient.invalidateQueries({ queryKey: ['trends', effectiveProjectId] });
      queryClient.invalidateQueries({ queryKey: ['anomalies', effectiveProjectId] });
    } catch (e: any) {
      setInsightGenResult(e?.response?.data?.message || 'Erreur lors de la génération des insights.');
    } finally {
      setGeneratingInsights(false);
    }
  };

  const explainSignal = async (signal: any) => {
    setExplainingSignal(true);
    setSignalExplanation('');
    try {
      const prompt = `Tu es un expert en veille stratégique. Explique clairement ce signal faible à un décideur non technique.

Signal (données calculées par l'algorithme, pas à inventer) :
${JSON.stringify({
  nom: signal.entity_name,
  type: signal.entity_type,
  score_global_0_100: Math.round((signal.score || 0) * 100),
  nouveaute_N_0_10: Math.round((signal.novelty_score || 0) * 10),
  croissance_C_0_10: Math.round((signal.growth_score || 0) * 10),
  cross_source_S_0_10: Math.round((signal.cross_source_score || 0) * 10),
  frequence_F_0_10: Math.round((signal.frequency_score || 0) * 10),
  nb_sources: signal.source_count,
  nb_mentions: signal.mention_count,
  explication_heuristique: signal.explanation,
  premier_vue: signal.first_seen_at,
  derniere_vue: signal.last_seen_at,
}, null, 2)}

Réponds en français, format concis, avec ces sections :
1. **Ce que cela signifie** (2-3 phrases)
2. **Pourquoi le score est élevé/faible** (interpréter N,C,S,F)
3. **Limites** (rappeler que c'est un indicateur heuristique basé sur les données enrichies, pas une vérité métier)
4. **Action recommandée** (1-2 actions concrètes de veille)`;
      const res = await aiCopilotService.suggest(prompt, effectiveProjectId);
      const sugg = res.data?.suggestions;
      const text = typeof sugg === 'string' ? sugg : sugg?.options?.[0] || sugg?.text || JSON.stringify(sugg, null, 2);
      setSignalExplanation(text);
    } catch (e: any) {
      setSignalExplanation(e?.response?.data?.message || "Impossible d'obtenir l'explication IA pour le moment.");
    } finally {
      setExplainingSignal(false);
    }
  };

  const { data: weakSignalsData } = useQuery({
    queryKey: ['weak-signals', effectiveProjectId],
    queryFn: () => insightService.getWeakSignals(effectiveProjectId).then(r => r.data),
    enabled: !!effectiveProjectId,
    staleTime: 60_000,
  });

  const { data: insightsData } = useQuery({
    queryKey: ['insights', effectiveProjectId],
    queryFn: () => insightService.getInsights(effectiveProjectId).then(r => r.data),
    enabled: !!effectiveProjectId,
    staleTime: 60_000,
  });

  const { data: trendsData } = useQuery({
    queryKey: ['trends', effectiveProjectId],
    queryFn: () => insightService.detectTrends(effectiveProjectId).then(r => r.data),
    enabled: !!effectiveProjectId,
    staleTime: 120_000,
  });

  const { data: anomaliesData } = useQuery({
    queryKey: ['anomalies', effectiveProjectId],
    queryFn: () => insightService.detectAnomalies(effectiveProjectId).then(r => r.data),
    enabled: !!effectiveProjectId,
    staleTime: 120_000,
  });

  // Phase 4 Lot 8 : vue par rôle (agrégations backend réelles, projet effectif).
  const { data: roleDashboard, isLoading: roleDashLoading } = useQuery({
    queryKey: ['role-dashboard', effectiveProjectId],
    queryFn: () => notificationsService.getProjectDashboard(effectiveProjectId).then((r) => r.data),
    enabled: !!effectiveProjectId,
  });

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-7xl mx-auto">
        {/* Header */}
        <div className="flex items-start justify-between mb-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest mb-2" style={{ color: '#6D3FD9' }}>
              Tableau de bord
            </p>
            <h1 className="text-2xl font-bold text-white">Bonjour, {user?.nom}</h1>
            <p className="text-sm mt-1" style={{ color: '#5F5880' }}>
              Vue consolidée de votre activité de veille
            </p>
            <p className="mt-2 max-w-2xl text-xs leading-relaxed" style={{ color: '#5F5880' }}>
              Le nuage résume les thèmes et acteurs les plus présents. Le réseau relie les entités citées dans les mêmes documents. Ces vues orientent l’exploration; elles ne prouvent ni causalité ni importance stratégique à elles seules.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
          <Link to="/graph" className="rounded-xl px-3 py-2 text-xs font-semibold" style={{ background: '#FFFFFF', color: '#4B2E9E', border: '1px solid #B9AEE3' }}>
            Comprendre le cadrage →
          </Link>
          <Link to="/alertes" className="rounded-xl px-3 py-2 text-xs font-semibold" style={{ background: '#FFFFFF', color: '#4B2E9E', border: '1px solid #B9AEE3' }}>
            Alertes et e-mails →
          </Link>
          <button
            onClick={() => setShowSettings(!showSettings)}
            className="p-2 rounded-xl transition"
            style={{ background: '#D6CBFA', border: '1px solid #B9AEE3' }}
            title="Personnaliser le dashboard"
          >
            <svg className="w-5 h-5" style={{ color: '#4B2E9E' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </button>
          </div>
        </div>

        {/* Widget settings panel */}
        {/* Phase 4 Lot 8 : vue par rôle (données réelles agrégées backend) */}
        {effectiveProjectId && (
          <div className="mb-6 rounded-2xl p-5" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
            <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
              <p className="text-xs font-bold uppercase tracking-widest" style={{ color: '#4B2E9E' }}>
                Vue par rôle{roleDashboard?.role ? ` — ${roleDashboard.role.replace(/_/g, ' ')}` : ''}
              </p>
              <Link to="/alertes" className="text-[11px] font-semibold hover:underline" style={{ color: '#6D3FD9' }}>
                Ouvrir le centre d’alertes →
              </Link>
            </div>
            {roleDashLoading ? (
              <p className="text-xs" style={{ color: '#5F5880' }}>Chargement des indicateurs…</p>
            ) : !roleDashboard ? (
              <p className="text-xs italic" style={{ color: '#5F5880' }}>Indicateurs indisponibles pour ce projet.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  ['Alertes non lues', roleDashboard.alerts?.unread ?? 0],
                  ['En attente de validation', roleDashboard.alerts?.pendingValidation ?? 0],
                  ['Risques critiques', roleDashboard.risks?.critical ?? 0],
                  ['Échecs de diffusion', roleDashboard.deliveries?.failed ?? 0],
                  ...(roleDashboard.priority
                    ? [
                        ['Alertes HIGH', roleDashboard.priority.highAlerts ?? 0],
                        ['Notifications (projet)', roleDashboard.notifications?.total ?? 0],
                      ]
                    : []),
                  ...(roleDashboard.workload
                    ? [
                        ['Détectées', roleDashboard.workload.detected ?? 0],
                        ['En cours', roleDashboard.workload.inProgress ?? 0],
                      ]
                    : []),
                ].map(([label, value]: any) => (
                  <div key={label} className="p-3 rounded-xl" style={{ background: '#F1ECFF', border: '1px solid #D6CBFA' }}>
                    <p className="text-[10px]" style={{ color: '#5F5880' }}>{label}</p>
                    <p className="text-lg font-bold mt-0.5" style={{ color: '#150A35' }}>{value}</p>
                  </div>
                ))}
                <p className="col-span-2 sm:col-span-4 text-[10px] italic" style={{ color: '#5F5880' }}>
                  Compteurs calculés côté backend sur les données réelles du projet sélectionné. Zéro = aucune donnée, jamais une valeur inventée.
                </p>
              </div>
            )}
          </div>
        )}

        {showSettings && (
          <div className="mb-6 rounded-2xl p-4" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
            <p className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: '#5F5880' }}>
              Personnaliser les widgets
            </p>
            <div className="space-y-2">
              {widgets.map((w, i) => (
                <div key={w.id} className="flex items-center justify-between px-3 py-2 rounded-xl" style={{ background: '#D6CBFA' }}>
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={w.visible}
                      onChange={() => toggleWidget(w.id)}
                      className="w-4 h-4 rounded"
                      style={{ accentColor: '#A577FF' }}
                    />
                    <span className="text-sm text-white">{w.label}</span>
                  </label>
                  <div className="flex gap-1">
                    <button onClick={() => moveWidget(w.id, 'up')} disabled={i === 0}
                      className="p-1 rounded-lg disabled:opacity-30" style={{ background: '#FFFFFF' }}>
                      <svg className="w-3.5 h-3.5" style={{ color: '#4B2E9E' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                      </svg>
                    </button>
                    <button onClick={() => moveWidget(w.id, 'down')} disabled={i === widgets.length - 1}
                      className="p-1 rounded-lg disabled:opacity-30" style={{ background: '#FFFFFF' }}>
                      <svg className="w-3.5 h-3.5" style={{ color: '#4B2E9E' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Filtres temporels */}
        <div className="flex flex-wrap items-center gap-3 mb-6">
          {(['7d', '30d', '90d', 'custom'] as Period[]).map(p => (
            <button key={p} onClick={() => setPeriod(p)}
              className="px-4 py-2 rounded-xl text-sm font-semibold transition"
              style={period === p
                ? { background: 'var(--gradient-soft)', color: 'white' }
                : { background: '#FFFFFF', color: '#5F5880', border: '1px solid #D6CBFA' }}>
              {periodLabel(p)}
            </button>
          ))}

          {period === 'custom' && (
            <div className="flex items-center gap-2">
              <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)}
                className="px-3 py-1.5 rounded-xl text-sm"
                style={{ background: '#D6CBFA', color: '#150A35', border: '1px solid #B9AEE3' }} />
              <span style={{ color: '#5F5880' }}>→</span>
              <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)}
                className="px-3 py-1.5 rounded-xl text-sm"
                style={{ background: '#D6CBFA', color: '#150A35', border: '1px solid #B9AEE3' }} />
            </div>
          )}

          <label className="flex items-center gap-2 ml-4 cursor-pointer">
            <input type="checkbox" checked={compareMode} onChange={e => setCompareMode(e.target.checked)}
              className="w-4 h-4 rounded" style={{ accentColor: '#A577FF' }} />
            <span className="text-xs font-semibold" style={{ color: '#4B2E9E' }}>Comparer</span>
          </label>

          {compareMode && (
            <div className="flex items-center gap-2">
              <input type="date" value={compareStart} onChange={e => setCompareStart(e.target.value)}
                className="px-3 py-1.5 rounded-xl text-sm"
                style={{ background: '#D6CBFA', color: '#150A35', border: '1px solid #B9AEE3' }} />
              <span style={{ color: '#5F5880' }}>→</span>
              <input type="date" value={compareEnd} onChange={e => setCompareEnd(e.target.value)}
                className="px-3 py-1.5 rounded-xl text-sm"
                style={{ background: '#D6CBFA', color: '#150A35', border: '1px solid #B9AEE3' }} />
            </div>
          )}
        </div>

        {/* Quick stats cards */}
        <div className="grid grid-cols-3 gap-4 mb-6">
          <div className="rounded-2xl p-5 relative overflow-hidden" style={{ background: 'var(--gradient-soft)' }}>
            <p className="text-xs font-medium uppercase tracking-wider mb-1" style={{ color: 'rgba(255,255,255,0.7)' }}>
              Projets actifs
            </p>
            <p className="text-3xl font-bold text-white">{allProjects.filter(p => p.isActive).length}</p>
          </div>
          <div className="rounded-2xl p-5 relative overflow-hidden" style={{ background: 'linear-gradient(135deg,#065f46,#047857)' }}>
            <p className="text-xs font-medium uppercase tracking-wider mb-1" style={{ color: 'rgba(255,255,255,0.7)' }}>
              Alertes non lues
            </p>
            <p className="text-3xl font-bold text-white">{alertsData?.unread || 0}</p>
          </div>
          <div className="rounded-2xl p-5 relative overflow-hidden" style={{ background: 'linear-gradient(135deg,#be123c,#e11d48)' }}>
            <p className="text-xs font-medium uppercase tracking-wider mb-1" style={{ color: 'rgba(255,255,255,0.7)' }}>
              Compte
            </p>
            <p className="text-3xl font-bold text-white">{user?.type_utilisateur === 'INDIVIDUEL' ? 'Individuel' : 'Organisation'}</p>
          </div>
        </div>

        {/* Dashboard widgets */}
        {isLoading ? (
          <div className="h-64 flex items-center justify-center">
            <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-[var(--va-accent)]" />
          </div>
        ) : (
          <div className="space-y-6">
            {widgets.filter(w => w.visible).map(widget => {
              if (widget.id === 'stats') return (
                <StatsWidget key="stats" current={current} previous={previous} delta={delta} />
              );
              if (widget.id === 'timeseries') return (
                <TimeseriesWidget key="timeseries" current={current} />
              );
              if (widget.id === 'wordcloud') return (
                <WordCloudWidget key="wordcloud" words={current?.wordCloud ?? []} />
              );
              if (widget.id === 'network') return (
                <EntityNetworkWidget key="network" network={current?.entityNetwork} />
              );
              if (widget.id === 'weak-signals') return (
                <WeakSignalsWidget
                  key="weak-signals"
                  signals={weakSignalsData ?? []}
                  onSelect={(s: any) => { setSelectedSignal(s); setSignalExplanation(''); }}
                  onGenerate={generateInsights}
                  generating={generatingInsights}
                  generateResult={insightGenResult}
                />
              );
              if (widget.id === 'insights-feed') return (
                <InsightsFeedWidget key="insights-feed" insights={insightsData ?? []} anomalies={anomaliesData ?? []} />
              );
              return null;
            })}
          </div>
        )}

        {/* Insight Engine */}
        <div className="rounded-2xl p-6 mt-6" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest" style={{ color: '#5F5880' }}>
                Insight Engine
              </p>
              <p className="text-[10px] mt-0.5" style={{ color: '#6E6794' }}>
                Détection de tendances, signaux faibles, anomalies — calcul heuristique à partir des données enrichies.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={generateInsights}
                disabled={!effectiveProjectId || generatingInsights}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold transition disabled:opacity-40"
                style={{ background: 'var(--gradient-soft)', color: 'white' }}>
                {generatingInsights ? 'Génération...' : 'Générer les insights'}
              </button>
              <select
                value={insightProjectId}
                onChange={e => setInsightProjectId(e.target.value)}
                className="text-xs px-3 py-1.5 rounded-lg"
                style={{ background: '#D6CBFA', color: '#150A35', border: '1px solid #B9AEE3' }}>
                <option value="">Sélectionner un projet</option>
                {allProjects.map((p: any) => (
                  <option key={p.id} value={p.id}>{p.nom}</option>
                ))}
              </select>
              <button
                onClick={async () => {
                  if (!insightProjectId) return;
                  await insightService.generate(insightProjectId);
                }}
                disabled={!insightProjectId}
                className="text-xs font-bold px-4 py-1.5 rounded-lg transition disabled:opacity-40"
                style={{ background: 'var(--gradient-soft)', color: 'white' }}>
                Générer les insights
              </button>
            </div>
          </div>

          {effectiveProjectId && trendsData && (
            <TrendsWidget trends={trendsData} />
          )}
        </div>

        {/* Projets récents */}
        <div className="rounded-2xl overflow-hidden mt-6" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
          <div className="px-6 py-4 flex items-center justify-between" style={{ borderBottom: '1px solid #D6CBFA' }}>
            <div>
              <h2 className="font-semibold text-white text-sm">Projets récents</h2>
              <p className="text-xs mt-0.5" style={{ color: '#5F5880' }}>{allProjects.length} projet(s) au total</p>
            </div>
            <Link to="/projects" className="text-xs font-semibold px-3 py-1.5 rounded-lg transition"
              style={{ background: 'rgba(165,119,255,0.1)', color: '#4B2E9E', border: '1px solid rgba(165,119,255,0.2)' }}>
              Voir tout →
            </Link>
          </div>

          {allProjects.length === 0 ? (
            <div className="py-16 text-center">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-4" style={{ background: '#D6CBFA' }}>
                <svg className="w-6 h-6" style={{ color: '#6E6794' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                </svg>
              </div>
              <p className="text-sm font-medium mb-1" style={{ color: '#4B2E9E' }}>Aucun projet pour l'instant</p>
              <p className="text-xs mb-5" style={{ color: '#6E6794' }}>Créez votre premier projet de veille</p>
              <Link to="/projects" className="inline-flex items-center gap-2 text-sm font-semibold px-5 py-2.5 rounded-xl transition"
                style={{ background: 'var(--gradient-soft)', color: 'white' }}>
                Créer un projet
              </Link>
            </div>
          ) : (
            <div>
              {allProjects.slice(0, 5).map((project: any, i: number) => (
                <Link key={project.id} to={`/projects/${project.id}`}
                  className="flex items-center justify-between px-6 py-4 transition group"
                  style={{ borderBottom: i < Math.min(allProjects.length, 5) - 1 ? '1px solid #D6CBFA' : 'none' }}>
                  <div className="flex items-center gap-4">
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                      style={{ background: 'linear-gradient(135deg,rgba(165,119,255,0.2),rgba(165,119,255,0.2))' }}>
                      <svg className="w-4 h-4" style={{ color: '#4B2E9E' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                      </svg>
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-white group-hover:text-[var(--va-text-secondary)] transition">{project.nom}</p>
                      <p className="text-xs mt-0.5" style={{ color: '#5F5880' }}>
                        {project._totalSources ?? project.sources?.length ?? 0} source(s)
                      </p>
                    </div>
                  </div>
                  <span className="text-xs px-2.5 py-1 rounded-full font-semibold"
                    style={project.isActive
                      ? { background: 'rgba(16,185,129,0.1)', color: '#047857', border: '1px solid rgba(16,185,129,0.2)' }
                      : { background: 'rgba(107,114,128,0.1)', color: '#4B2E9E', border: '1px solid rgba(107,114,128,0.2)' }
                    }>
                    {project.isActive ? 'Actif' : 'Archivé'}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>
        {selectedSignal && (
          <SignalDetailModal
            signal={selectedSignal}
            explanation={signalExplanation}
            explaining={explainingSignal}
            onClose={() => { setSelectedSignal(null); setSignalExplanation(''); }}
            onExplain={() => explainSignal(selectedSignal)}
          />
        )}
      </div>
    </Layout>
  );
}

/* ─── Stats widget ─── */
function StatsWidget({ current, previous, delta }: any) {
  if (!current) return (
    <div className="rounded-2xl p-6" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
      <p className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: '#5F5880' }}>Statistiques</p>
      <p className="text-xs" style={{ color: '#5F5880' }}>Aucune donnée enrichie sur la période sélectionnée.</p>
    </div>
  );
  const items = [
    { label: 'Enrichis IA', value: current.overview?.total_enriched ?? 0, key: 'total_enriched', color: '#6D3FD9' },
    { label: 'Score moyen', value: `${Math.round((current.overview?.avg_relevance ?? 0) * 100)}%`, key: 'avg_relevance', color: '#92400E' },
    { label: 'Entités uniques', value: current.overview?.unique_entities ?? 0, key: 'unique_entities', color: '#047857' },
    { label: 'Analysés', value: current.overview?.sentiments_total ?? 0, key: 'sentiments_total', color: '#4B2E9E' },
  ];
  const sentiments = current.sentiments ?? { POSITIF: 0, NEGATIF: 0, NEUTRE: 0 };
  const total = sentiments.POSITIF + sentiments.NEGATIF + sentiments.NEUTRE;
  const periodStart = current.overview?.period_start ? new Date(current.overview.period_start).toLocaleDateString('fr-FR') : null;
  const periodEnd = current.overview?.period_end ? new Date(current.overview.period_end).toLocaleDateString('fr-FR') : null;

  return (
    <div className="rounded-2xl p-6" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
      <div className="flex items-center justify-between mb-4 gap-4">
        <p className="text-xs font-bold uppercase tracking-widest" style={{ color: '#5F5880' }}>
          Statistiques {previous ? '(comparaison active)' : ''}
        </p>
        {periodStart && <p className="text-[10px] text-right" style={{ color: '#6E6794' }}>Calculé depuis {current.overview?.total_enriched ?? 0} items enrichis · {periodStart} → {periodEnd}</p>}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
        {items.map(s => {
          const d = delta?.(s.key);
          return (
            <div key={s.key} className="rounded-xl p-4" style={{ background: '#D6CBFA' }}>
              <p className="text-2xl font-bold" style={{ color: s.color }}>{s.value}</p>
              <p className="text-[10px] font-bold uppercase tracking-widest mt-1" style={{ color: '#5F5880' }}>{s.label}</p>
              {d && (
                <span className={`text-[10px] font-bold ${d.positive ? 'text-green-400' : 'text-red-400'}`}>
                  {d.positive ? '▲' : '▼'} {d.pct}%
                </span>
              )}
            </div>
          );
        })}
      </div>
      {total > 0 ? (
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest mb-2" style={{ color: '#5F5880' }}>Sentiments</p>
          <div className="flex h-4 rounded-full overflow-hidden">
            {sentiments.POSITIF > 0 && <div style={{ width: `${(sentiments.POSITIF / total) * 100}%`, background: '#34d399', minWidth: 4 }} title={`Positif: ${sentiments.POSITIF}`} />}
            {sentiments.NEUTRE > 0 && <div style={{ width: `${(sentiments.NEUTRE / total) * 100}%`, background: '#A19DAE', minWidth: 4 }} title={`Neutre: ${sentiments.NEUTRE}`} />}
            {sentiments.NEGATIF > 0 && <div style={{ width: `${(sentiments.NEGATIF / total) * 100}%`, background: '#ef4444', minWidth: 4 }} title={`Négatif: ${sentiments.NEGATIF}`} />}
          </div>
          <div className="flex gap-4 mt-1 text-[10px]" style={{ color: '#5F5880' }}>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" /> Positif {sentiments.POSITIF}</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[var(--va-text-muted)] inline-block" /> Neutre {sentiments.NEUTRE}</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-400 inline-block" /> Négatif {sentiments.NEGATIF}</span>
          </div>
        </div>
      ) : <p className="text-xs" style={{ color: '#5F5880' }}>Pas encore de sentiments sur la période.</p>}
    </div>
  );
}


/* ─── Timeseries widget ─── */
function TimeseriesWidget({ current }: { current: any }) {
  const ts = current?.timeseries || [];
  const topSources = current?.topSources || [];
  if (!ts.length && !topSources.length) return (
    <div className="rounded-2xl p-6" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
      <p className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: '#5F5880' }}>Évolution temporelle</p>
      <p className="text-xs" style={{ color: '#5F5880' }}>Pas assez de données enrichies pour afficher des séries temporelles.</p>
    </div>
  );
  return (
    <div className="rounded-2xl p-6" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
      <div className="flex items-center justify-between mb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest" style={{ color: '#5F5880' }}>Évolution temporelle</p>
          <p className="text-[10px] mt-0.5" style={{ color: '#6E6794' }}>Volume enrichi et sentiment par jour — basé sur données DB réelles.</p>
        </div>
      </div>
      {ts.length > 0 && (
        <div className="h-64 mb-6">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={ts} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="gPos" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#34d399" stopOpacity={0.35}/><stop offset="95%" stopColor="#34d399" stopOpacity={0}/></linearGradient>
                <linearGradient id="gNeg" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#f87171" stopOpacity={0.25}/><stop offset="95%" stopColor="#f87171" stopOpacity={0}/></linearGradient>
                <linearGradient id="gNeu" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#C8AAFF" stopOpacity={0.2}/><stop offset="95%" stopColor="#C8AAFF" stopOpacity={0}/></linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#D6CBFA" />
              <XAxis dataKey="date" tick={{ fill: '#5F5880', fontSize: 10 }} tickFormatter={d => d.slice(5)} />
              <YAxis tick={{ fill: '#5F5880', fontSize: 10 }} allowDecimals={false} />
              <Tooltip contentStyle={{ background: '#111827', border: '1px solid #B9AEE3', borderRadius: 8, fontSize: 12 }} labelStyle={{ color: '#150A35' }} />
              <Legend wrapperStyle={{ fontSize: 11, color: '#4B2E9E' }} />
              <Area type="monotone" dataKey="POSITIF" name="Positif" stroke="#34d399" fill="url(#gPos)" strokeWidth={2} />
              <Area type="monotone" dataKey="NEUTRE" name="Neutre" stroke="#C8AAFF" fill="url(#gNeu)" strokeWidth={2} />
              <Area type="monotone" dataKey="NEGATIF" name="Négatif" stroke="#f87171" fill="url(#gNeg)" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
      {topSources.length > 0 && (
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest mb-2" style={{ color: '#5F5880' }}>Top sources (items enrichis)</p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topSources} layout="vertical" margin={{ top: 0, right: 10, left: 10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#D6CBFA" />
                <XAxis type="number" tick={{ fill: '#5F5880', fontSize: 10 }} allowDecimals={false} />
                <YAxis type="category" dataKey="name" tick={{ fill: '#4B2E9E', fontSize: 10 }} width={120} />
                <Tooltip contentStyle={{ background: '#111827', border: '1px solid #B9AEE3', borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="count" name="Items" fill="#4B2E9E" radius={[0,4,4,0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}
/* ─── Thèmes et entités extraits par l'IA ─── */
function WordCloudWidget({ words }: { words: { text: string; value: number; type?: 'TOPIC' | 'ENTITY' }[] }) {
  const [kind, setKind] = useState<'ALL' | 'TOPIC' | 'ENTITY'>('ALL');
  const filtered = (words ?? []).filter((word) => kind === 'ALL' || word.type === kind);
  const maxVal = Math.max(...filtered.map((word) => word.value), 1);
  const colors = ['#C8AAFF', '#34d399', '#fbbf24', '#B58DFF', '#f87171', '#22d3ee', '#f472b6', '#fb923c'];
  const filters: { value: typeof kind; label: string }[] = [
    { value: 'ALL', label: 'Tout' }, { value: 'TOPIC', label: 'Thèmes' }, { value: 'ENTITY', label: 'Entités' },
  ];

  return (
    <section className="rounded-2xl p-4 sm:p-6" aria-labelledby="concept-cloud-title" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-4">
        <div>
          <h2 id="concept-cloud-title" className="text-xs font-bold uppercase tracking-widest" style={{ color: '#150A35' }}>Thèmes & entités détectés</h2>
          <p className="text-xs mt-1" style={{ color: '#5F5880' }}>Concepts extraits par l’analyse IA dans les documents enrichis de la période.</p>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrer les concepts">
          {filters.map((filter) => (
            <button key={filter.value} type="button" aria-pressed={kind === filter.value} onClick={() => setKind(filter.value)}
              className="text-xs px-3 py-1.5 rounded-lg border"
              style={kind === filter.value ? { background: 'rgba(165,119,255,0.2)', borderColor: '#A577FF', color: '#150A35' } : { background: '#F1ECFF', borderColor: '#D6CBFA', color: '#4B2E9E' }}>
              {filter.label}
            </button>
          ))}
        </div>
      </div>
      {filtered.length === 0 ? (
        <div className="rounded-xl px-4 py-10 text-center" style={{ background: '#F1ECFF', border: '1px dashed #D6CBFA' }}>
          <p className="text-sm font-semibold" style={{ color: '#150A35' }}>{words?.length ? 'Aucun résultat pour ce filtre' : 'Aucun concept à afficher'}</p>
          <p className="text-xs mt-1 max-w-lg mx-auto" style={{ color: '#5F5880' }}>
            {words?.length ? 'Essayez un autre type de concept.' : 'Les thèmes et entités apparaîtront après l’enrichissement IA des documents de la période.'}
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-[11px]" style={{ color: '#5F5880' }}>
            <span>{filtered.length} concept(s) · {Math.min(filtered.length, 40)} dans le nuage</span>
            <span>Taille = nombre de documents</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 p-4 sm:p-6 min-h-[180px] sm:min-h-[220px] rounded-xl" style={{ background: '#F1ECFF', border: '1px solid #D6CBFA' }}>
            {filtered.slice(0, 40).map((word, index) => {
              const ratio = word.value / maxVal;
              return <span key={`${word.type ?? 'UNKNOWN'}:${word.text}`} className="inline-block rounded-md px-1 py-0.5 transition hover:opacity-80"
                style={{ fontSize: `${0.72 + ratio * 1.3}rem`, color: colors[index % colors.length], fontWeight: ratio > 0.5 ? 700 : 500, opacity: 0.72 + ratio * 0.28, lineHeight: 1.35 }}
                title={`${word.type === 'TOPIC' ? 'Thème' : word.type === 'ENTITY' ? 'Entité' : 'Concept'} · ${word.value} document(s)`}>{word.text}</span>;
            })}
          </div>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2">
            {filtered.slice(0, 6).map((word) => (
              <div key={`${word.type ?? 'UNKNOWN'}:${word.text}`} className="flex items-center gap-3 min-w-0">
                <span className="text-xs font-medium flex-1 truncate" style={{ color: '#150A35' }} title={word.text}>{word.text}</span>
                <span className="text-[10px] shrink-0 px-2 py-1 rounded-md" style={{ background: '#F1ECFF', color: '#4B2E9E' }}>{word.type === 'TOPIC' ? 'Thème' : word.type === 'ENTITY' ? 'Entité' : 'Concept'}</span>
                <span className="text-xs font-bold w-12 text-right" style={{ color: '#150A35' }}>{word.value} doc.</span>
              </div>
            ))}
          </div>
          <p className="mt-4 pt-3 text-[11px] leading-relaxed" style={{ color: '#5F5880', borderTop: '1px solid #D6CBFA' }}>
            Mesure : nombre de documents enrichis distincts où le concept a été extrait. Thèmes et entités restent séparés, même avec le même libellé; ce n’est pas un nombre d’occurrences lexicales.
          </p>
        </>
      )}
    </section>
  );
}

/* ─── Entity network graph widget ─── */
function EntityNetworkWidget({ network }: { network: any }) {
  const colors = ['#A577FF', '#34d399', '#fbbf24', '#B58DFF', '#f87171', '#22d3ee', '#f472b6'];

  const nodeDegrees = useMemo(() => {
    const deg: Record<string, number> = {};
    network?.edges?.forEach((e: any) => {
      deg[e.source] = (deg[e.source] || 0) + e.weight;
      deg[e.target] = (deg[e.target] || 0) + e.weight;
    });
    return deg;
  }, [network]);

  const nodes: Node[] = useMemo(() => {
    if (!network?.nodes?.length) return [];
    const maxCount = Math.max(...network.nodes.map((n: any) => n.count), 1);
    const sorted = [...network.nodes].sort(
      (a: any, b: any) => (nodeDegrees[b.id] || 0) - (nodeDegrees[a.id] || 0),
    );
    const centerX = 300, centerY = 250, radius = 160;
    return sorted.map((n: any, i: number) => {
      const angle = (i / sorted.length) * 2 * Math.PI - Math.PI / 2;
      const tier = Math.floor((n.count / maxCount) * colors.length);
      return {
        id: n.id,
        position: {
          x: centerX + radius * Math.cos(angle),
          y: centerY + radius * Math.sin(angle),
        },
        data: {
          label: `${n.name} (${n.count})`,
        },
        style: {
          background: colors[Math.min(tier, colors.length - 1)],
          color: 'white',
          border: 'none',
          borderRadius: '999px',
          padding: `${6 + (n.count / maxCount) * 8}px ${10 + (n.count / maxCount) * 10}px`,
          fontSize: `${10 + (n.count / maxCount) * 3}px`,
          fontWeight: 600,
        },
      };
    });
  }, [network, nodeDegrees]);

  const edges: Edge[] = useMemo(() => {
    if (!network?.edges?.length) return [];
    const maxWeight = Math.max(...network.edges.map((e: any) => e.weight), 1);
    return network.edges.map((e: any) => ({
      id: `${e.source}-${e.target}`,
      source: e.source,
      target: e.target,
      label: `${e.weight}`,
      style: {
        stroke: '#A19DAE',
        strokeWidth: 1 + (e.weight / maxWeight) * 4,
      },
      labelStyle: { fill: '#4B2E9E', fontSize: 9 },
      labelBgStyle: { fill: '#D6CBFA', fillOpacity: 0.8 },
      labelBgPadding: [4, 2] as [number, number],
      labelBgBorderRadius: 4,
      type: 'smoothstep',
      animated: false,
    }));
  }, [network]);

  const topConnections = useMemo(() => {
    if (!network?.edges?.length) return [];
    const nodeMap = new Map(network.nodes.map((n: any) => [n.id, n.name]));
    return [...network.edges]
      .sort((a: any, b: any) => b.weight - a.weight)
      .slice(0, 5)
      .map((e: any) => ({
        source: nodeMap.get(e.source) || e.source,
        target: nodeMap.get(e.target) || e.target,
        weight: e.weight,
      }));
  }, [network]);

  if (!network?.nodes?.length) return (
    <div className="rounded-2xl p-5" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
      <h2 className="text-xs font-bold uppercase tracking-widest" style={{ color: '#150A35' }}>Réseau de relations entre entités</h2>
      <p className="mt-2 text-sm" style={{ color: '#5F5880' }}>Pas encore assez d’entités extraites sur cette période pour calculer des cooccurrences.</p>
      <p className="mt-1 text-xs" style={{ color: '#6E6794' }}>Le réseau se remplit après l’enrichissement des documents.</p>
    </div>
  );

  return (
    <div className="rounded-2xl p-6" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
      <p className="text-xs font-bold uppercase tracking-widest mb-4" style={{ color: '#5F5880' }}>
        Réseau de relations entre entités
      </p>
      <p className="-mt-2 mb-3 text-xs leading-relaxed" style={{ color: '#5F5880' }}>
        Deux entités sont reliées si elles apparaissent dans le même document enrichi. Une ligne plus épaisse signifie davantage de documents partagés. Cela aide à repérer des acteurs ou sujets souvent associés; ce n’est pas une preuve de relation directe ou de causalité.
      </p>
      <div className="mb-3 flex flex-wrap gap-2 text-[11px]" style={{ color: '#4B2E9E' }}>
        <span className="rounded-lg px-2.5 py-1" style={{ background: '#F1ECFF' }}>{network.nodes.length} entités affichées</span>
        <span className="rounded-lg px-2.5 py-1" style={{ background: '#F1ECFF' }}>{network.edges.length} associations documentaires</span>
        <span className="rounded-lg px-2.5 py-1" style={{ background: '#F1ECFF' }}>Taille du nœud = fréquence d’extraction</span>
      </div>
      <div className="h-[500px] rounded-xl overflow-hidden" style={{ background: '#D6CBFA' }}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          fitView
          attributionPosition="bottom-right"
        >
          <Background color="#6E6794" gap={20} />
          <Controls />
        </ReactFlow>
      </div>

      {/* Key connections summary */}
      {topConnections.length > 0 && (
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
          {topConnections.map((c, i) => (
            <div key={i} className="rounded-xl p-2.5 text-center"
              style={{ background: '#D6CBFA', border: '1px solid #B9AEE3' }}>
              <p className="text-[10px] leading-tight" style={{ color: '#4B2E9E' }}>
                {c.source} ↔ {c.target}
              </p>
              <p className="text-xs font-bold mt-1" style={{ color: '#92400E' }}>
                {c.weight} co-occurrence{c.weight > 1 ? 's' : ''}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Legend */}
      <div className="flex flex-wrap gap-3 mt-3 text-[10px]" style={{ color: '#5F5880' }}>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: '#A577FF' }} /> Faible
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: '#B58DFF' }} /> Moyen
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: '#f87171' }} /> Élevé
        </span>
        <span>•</span>
        <span>Les entités sont reliées quand elles apparaissent dans un même article. Taille = fréquence.</span>
      </div>
    </div>
  );
}

/* ─── Weak Signals widget ─── */
function WeakSignalsWidget({ signals, onSelect, onGenerate, generating, generateResult }: {
  signals: any[]; onSelect: (s: any) => void; onGenerate: () => void; generating: boolean; generateResult: string | null;
}) {
  const severityColor = (score: number) => {
    if (score >= 0.7) return '#ef4444';
    if (score >= 0.5) return '#f59e0b';
    return '#A577FF';
  };

  return (
    <div className="rounded-2xl p-6" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
      <div className="flex items-center justify-between mb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest" style={{ color: '#5F5880' }}>
            Signaux faibles ({signals.filter((s: any) => s.score >= 0.3).length})
          </p>
          <p className="text-[10px] mt-0.5" style={{ color: '#6E6794' }}>
            Indicateurs heuristiques calculés à partir des items enrichis — cliquer pour détail + explication IA.
          </p>
        </div>
        <button onClick={onGenerate} disabled={generating}
          className="px-3 py-1.5 rounded-lg text-[10px] font-semibold disabled:opacity-40"
          style={{ background: 'rgba(165,119,255,0.15)', color: '#4B2E9E', border: '1px solid rgba(165,119,255,0.25)' }}>
          {generating ? 'Génération...' : 'Générer'}
        </button>
      </div>
      {generateResult && <p className="text-[10px] mb-3" style={{ color: '#4B2E9E' }}>{generateResult}</p>}

      {(!signals || signals.length === 0) ? (
        <div className="py-8 text-center rounded-xl" style={{ background: '#D6CBFA' }}>
          <p className="text-xs font-medium mb-1" style={{ color: '#4B2E9E' }}>Aucun signal faible détecté</p>
          <p className="text-[10px]" style={{ color: '#5F5880' }}>Lancez une génération d'insights après avoir enrichi des données.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {signals.slice(0, 10).map((s: any) => (
            <button key={s.id} onClick={() => onSelect(s)}
              className="w-full text-left rounded-xl p-3 flex items-center gap-3 transition hover:opacity-90"
              style={{ background: '#D6CBFA', border: '1px solid #B9AEE3' }}>
              <div className="w-9 h-9 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                style={{ background: severityColor(s.score), color: 'white' }} title="Score global /100">
                {Math.round(s.score * 100)}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-white truncate">{s.entity_name}</p>
                <p className="text-[10px] mt-0.5" style={{ color: '#4B2E9E' }}>
                  {s.entity_type === 'ENTITY' ? 'Entité' : 'Sujet'} · {s.source_count} source(s) · {s.mention_count} mention(s)
                </p>
                {s.explanation && (
                  <p className="text-[10px] mt-1 italic truncate" style={{ color: '#5F5880' }}>{s.explanation}</p>
                )}
              </div>
              <div className="flex gap-1 text-[9px] font-medium shrink-0">
                {[
                  { label: 'N', name: 'Nouveauté', value: s.novelty_score, color: '#6D3FD9' },
                  { label: 'C', name: 'Croissance', value: s.growth_score, color: '#047857' },
                  { label: 'S', name: 'Sources', value: s.cross_source_score, color: '#92400E' },
                  { label: 'F', name: 'Fréquence', value: s.frequency_score, color: '#4B2E9E' },
                ].map(m => (
                  <span key={m.label} title={`${m.name}: ${Math.round(m.value * 10)}/10`}
                    className="px-1.5 h-5 rounded flex items-center justify-center"
                    style={{ background: `${m.color}20`, color: m.color }}>
                    {m.label}{Math.round(m.value * 10)}
                  </span>
                ))}
              </div>
            </button>
          ))}
          <p className="text-[10px] pt-1" style={{ color: '#5F5880' }}>
            Légende : N=Nouveauté, C=Croissance, S=Sources croisées, F=Fréquence (0-10). Score global = N×30% + C×30% + S×25% + F×15%.
          </p>
        </div>
      )}
    </div>
  );
}


/* ─── Signal detail modal ─── */
function SignalDetailModal({ signal, explanation, explaining, onClose, onExplain }: {
  signal: any; explanation: string; explaining: boolean; onClose: () => void; onExplain: () => void;
}) {
  const score = Math.round((signal.score || 0) * 100);
  const metrics = [
    { key: 'N', label: 'Nouveauté', desc: 'Apparition récente du sujet/entité', value: signal.novelty_score, color: '#6D3FD9', weight: '30%' },
    { key: 'C', label: 'Croissance', desc: 'Hausse des mentions vs période précédente', value: signal.growth_score, color: '#047857', weight: '30%' },
    { key: 'S', label: 'Sources croisées', desc: 'Présence sur plusieurs sources distinctes', value: signal.cross_source_score, color: '#92400E', weight: '25%' },
    { key: 'F', label: 'Fréquence', desc: 'Volume de mentions dans la période courante', value: signal.frequency_score, color: '#4B2E9E', weight: '15%' },
  ];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }} onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[90vh] overflow-auto rounded-2xl p-6" style={{ background: '#FFFFFF', border: '1px solid #B9AEE3' }} onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: '#5F5880' }}>Détail signal faible</p>
            <h3 className="text-xl font-bold text-white mt-1">{signal.entity_name}</h3>
            <p className="text-xs mt-1" style={{ color: '#4B2E9E' }}>
              {signal.entity_type === 'ENTITY' ? 'Entité' : 'Sujet'} · {signal.source_count} source(s) · {signal.mention_count} mention(s)
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="w-14 h-14 rounded-xl flex items-center justify-center text-lg font-bold text-white"
              style={{ background: score >= 70 ? '#ef4444' : score >= 50 ? '#f59e0b' : '#A577FF' }}>
              {score}
            </div>
            <button onClick={onClose} className="text-sm px-2 py-1 rounded-lg" style={{ color: '#4B2E9E', background: '#D6CBFA' }}>✕</button>
          </div>
        </div>

        <div className="rounded-xl p-4 mb-4" style={{ background: '#D6CBFA' }}>
          <p className="text-xs font-semibold mb-2" style={{ color: '#4B2E9E' }}>Calcul heuristique (non LLM)</p>
          <p className="text-xs mb-3" style={{ color: '#5F5880' }}>
            Score global = N×30% + C×30% + S×25% + F×15%. Fenêtres : 14j courant, 14–60j précédent, lookback 90j. Ce n’est pas une vérité métier.
          </p>
          <div className="space-y-2">
            {metrics.map(m => {
              const v10 = Math.round((m.value || 0) * 10);
              return (
                <div key={m.key}>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span style={{ color: m.color }}><b>{m.key}</b> — {m.label} <span style={{ color: '#5F5880' }}>({m.weight})</span></span>
                    <span style={{ color: '#150A35' }}>{v10}/10</span>
                  </div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ background: '#0f1722' }}>
                    <div className="h-full rounded-full" style={{ width: `${v10 * 10}%`, background: m.color }} />
                  </div>
                  <p className="text-[10px] mt-0.5" style={{ color: '#5F5880' }}>{m.desc}</p>
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 mb-4 text-xs">
          <div className="rounded-xl p-3" style={{ background: '#D6CBFA' }}>
            <p style={{ color: '#5F5880' }}>Explication heuristique</p>
            <p className="text-white mt-1">{signal.explanation || '—'}</p>
          </div>
          <div className="rounded-xl p-3" style={{ background: '#D6CBFA' }}>
            <p style={{ color: '#5F5880' }}>Période / détection</p>
            <p className="text-white mt-1">Premier vu: {signal.first_seen_at ? new Date(signal.first_seen_at).toLocaleDateString('fr-FR') : '—'}</p>
            <p className="text-white">Dernier vu: {signal.last_seen_at ? new Date(signal.last_seen_at).toLocaleDateString('fr-FR') : '—'}</p>
          </div>
        </div>

        <div className="rounded-xl p-4" style={{ background: '#D6CBFA', border: '1px solid rgba(167,139,250,0.25)' }}>
          <div className="flex items-center justify-between mb-3">
            <div>
              <p className="text-xs font-semibold text-white">Explication IA (Mistral/Groq/Ollama via Copilot)</p>
              <p className="text-[10px]" style={{ color: '#5F5880' }}>L'IA interprète les métriques calculées ; elle ne remplace pas la validation métier.</p>
            </div>
            <button onClick={onExplain} disabled={explaining}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-40"
              style={{ background: 'var(--gradient-soft)', color: 'white' }}>
              {explaining ? 'Analyse...' : 'Expliquer avec l’IA'}
            </button>
          </div>
          {explanation ? (
            <pre className="text-xs whitespace-pre-wrap leading-relaxed" style={{ color: '#150A35', fontFamily: 'inherit' }}>{explanation}</pre>
          ) : (
            <p className="text-xs" style={{ color: '#5F5880' }}>Cliquez sur “Expliquer avec l’IA” pour obtenir une interprétation contextualisée.</p>
          )}
        </div>
      </div>
    </div>
  );
}
/* ─── Trends widget ─── */
function TrendsWidget({ trends }: { trends: any }) {
  const hasData = trends?.trendingUp?.length || trends?.emerging?.length;

  const renderList = (items: any[], label: string, colorUp: boolean) => {
    if (!items?.length) return null;
    return (
      <div>
        <p className="text-[10px] font-bold uppercase tracking-widest mb-2" style={{ color: '#5F5880' }}>{label}</p>
        <div className="space-y-1.5">
          {items.slice(0, 5).map((t: any, i: number) => (
            <div key={i} className="flex items-center justify-between px-3 py-2 rounded-lg"
              style={{ background: '#D6CBFA' }}>
              <span className="text-xs font-medium text-white truncate">{t.name}</span>
              <div className="flex items-center gap-2 shrink-0">
                <span className={`text-[10px] font-bold ${colorUp ? 'text-emerald-400' : 'text-red-400'}`}>
                  {t.variationPercent == null
                    ? '✦ nouveau'
                    : `${colorUp ? '▲' : '▼'} ${Math.abs(t.variationPercent)}%`}
                </span>
                <span className="text-[9px]" style={{ color: '#5F5880' }}>{t.currentFreq}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  if (!hasData) return (
    <div>
      <p className="text-xs" style={{ color: '#5F5880' }}>Aucune tendance détectée sur la période récente.</p>
    </div>
  );

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
      {renderList(trends.trendingUp, 'Tendances à la hausse', true)}
      {renderList(trends.emerging, 'Sujets émergents', true)}
      {renderList(trends.trendingDown, 'Tendances à la baisse', false)}
    </div>
  );
}

/* ─── Insights Feed widget ─── */
function InsightsFeedWidget({ insights, anomalies }: { insights: any[]; anomalies: any[] }) {
  const TYPE_CFG: Record<string, { label: string; color: string }> = {
    TREND: { label: 'Tendance', color: '#6D3FD9' },
    ANOMALY: { label: 'Anomalie', color: '#ef4444' },
    COMPETITOR: { label: 'Concurrentiel', color: '#f59e0b' },
    HYPOTHESIS: { label: 'Hypothèse', color: '#6D3FD9' },
    WEAK_SIGNAL: { label: 'Signal faible', color: '#0E7490' },
    STRATEGIC: { label: 'Stratégique', color: '#f59e0b' },
  };

  const allItems = [
    ...anomalies.map((a: any, i: number) => ({
      id: `anomaly-${i}`,
      type: 'ANOMALY',
      title: a.title,
      description: a.description,
      confidence: a.severity === 'HIGH' ? 0.9 : 0.6,
      severity: a.severity,
      created_at: a.date,
      is_read: false,
    })),
    ...insights,
  ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  if (allItems.length === 0) return (
    <div className="rounded-2xl p-6" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
      <p className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: '#5F5880' }}>Flux d'insights</p>
      <p className="text-xs" style={{ color: '#5F5880' }}>Aucun insight pour le moment.</p>
    </div>
  );

  return (
    <div className="rounded-2xl p-6" style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}>
      <p className="text-xs font-bold uppercase tracking-widest mb-4" style={{ color: '#5F5880' }}>
        Flux d'insights ({allItems.length})
      </p>
      <div className="space-y-2 max-h-[400px] overflow-y-auto pr-1">
        {allItems.slice(0, 20).map((item: any) => {
          const cfg = TYPE_CFG[item.type] || { label: item.type, color: '#5F5880' };
          return (
            <div key={item.id} className="rounded-xl p-3 transition hover:opacity-90"
              style={{ background: '#D6CBFA', border: '1px solid #B9AEE3' }}>
              <div className="flex items-start gap-3">
                <span className="text-[9px] font-bold px-2 py-0.5 rounded shrink-0 mt-0.5"
                  style={{ background: `${cfg.color}20`, color: cfg.color }}>
                  {cfg.label}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-white">{item.title}</p>
                  <p className="text-[10px] mt-1 leading-relaxed" style={{ color: '#4B2E9E' }}>
                    {item.description}
                  </p>
                  <div className="flex items-center gap-3 mt-1.5">
                    {item.type === 'HYPOTHESIS' ? (
                      <span className="text-[9px] font-medium" style={{ color: '#5F5880' }}>
                        QCV {formatQcv(item.metadata?.weightedScore)} ·{' '}
                        {item.metadata?.exploitableEvidenceCount ?? 0} preuve(s) exploitable(s)
                      </span>
                    ) : (
                      <span className="text-[9px] font-medium" style={{ color: '#5F5880' }}>
                        Confiance : {item.metadata?.confidence_assessment?.level?.toLowerCase() ?? (item.confidence ? `${Math.round(item.confidence * 100)} %` : 'non calculée')}
                      </span>
                    )}
                    <span className="text-[9px]" style={{ color: '#6E6794' }}>
                      {new Date(item.created_at).toLocaleDateString('fr-FR')}
                    </span>
                    {item.severity && (
                      <span className={`text-[9px] font-bold ${
                        item.severity === 'HIGH' ? 'text-red-400' : item.severity === 'MEDIUM' ? 'text-yellow-400' : 'text-[var(--va-text-secondary)]'
                      }`}>
                        {item.severity}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
