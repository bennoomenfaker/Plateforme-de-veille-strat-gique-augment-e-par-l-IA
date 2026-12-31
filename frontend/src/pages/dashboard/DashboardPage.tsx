import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../context/AuthContext';
import Layout from '../../components/layout/Layout';
import api, { analyseService, insightService, aiCopilotService, notificationsService } from '../../services/api';
import { RoleDashboard } from '../../components/dashboard/RoleDashboard';
import { StatsWidget } from '../../components/dashboard/StatsWidget';
import { TimeseriesWidget } from '../../components/dashboard/TimeseriesWidget';
import { WordCloudWidget } from '../../components/dashboard/WordCloudWidget';
import { EntityNetworkWidget } from '../../components/dashboard/EntityNetworkWidget';
import { WeakSignalsWidget } from '../../components/dashboard/WeakSignalsWidget';
import { SignalDetailModal } from '../../components/dashboard/SignalDetailModal';
import { TrendsWidget } from '../../components/dashboard/TrendsWidget';
import { InsightsFeedWidget } from '../../components/dashboard/InsightsFeedWidget';

type Period = '7d' | '30d' | '90d' | 'custom';
type DashboardTab = 'pilotage' | 'exploration';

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

function ProjectSelectionNotice() {
  return <div className="rounded-xl border p-5 text-sm" style={{ borderColor: 'var(--va-border)', background: 'var(--va-surface)', color: 'var(--va-text-muted)' }}>Sélectionne un projet pour afficher ces données.</div>;
}

export default function DashboardPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<Period>('30d');
  const [activeTab, setActiveTab] = useState<DashboardTab>('pilotage');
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
    const p: any = { period, ...(insightProjectId ? { projectId: insightProjectId } : {}) };
    if (period === 'custom' && startDate) p.startDate = startDate;
    if (endDate) p.endDate = endDate;
    if (compareMode && compareStart) p.compareStart = compareStart;
    if (compareMode && compareEnd) p.compareEnd = compareEnd;
    return p;
  }, [period, startDate, endDate, compareMode, compareStart, compareEnd, insightProjectId]);
  const validCustomPeriod = period !== 'custom' || (!!startDate && !!endDate && endDate >= startDate);

  const { data: dashData, isLoading, isError, refetch, dataUpdatedAt, isFetching } = useQuery({
    queryKey: ['user-dashboard', queryParams],
    queryFn: () => analyseService.getUserDashboard(queryParams).then(r => r.data),
    enabled: validCustomPeriod,
  });

  const { data: projectsData } = useQuery({
    queryKey: ['projects'],
    queryFn: () => api.get('/projects').then(r => r.data),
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

  // No project is implicitly selected: aggregate view is explicit and project
  // specific panels wait until the user makes a choice.
  const effectiveProjectId = insightProjectId;
  const selectedProjectName = allProjects.find((project: any) => project.id === effectiveProjectId)?.nom;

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
        <header className="mb-5 rounded-2xl border p-5 sm:p-6" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
          <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--va-accent-text)' }}>VeilleAI · Tableau de bord</p>
              <h1 className="mt-1 text-2xl font-bold" style={{ color: 'var(--va-text)' }}>Bonjour, {user?.nom}</h1>
              <p className="mt-1 text-sm" style={{ color: 'var(--va-text-muted)' }}>
                {effectiveProjectId ? `Projet : ${selectedProjectName ?? 'sélectionné'}` : 'Tous les projets accessibles'} · {periodLabel(period)}
                {current?.overview?.period_start && ` · ${new Date(current.overview.period_start).toLocaleDateString('fr-FR')} — ${new Date(current.overview.period_end).toLocaleDateString('fr-FR')}`}
              </p>
              <p className="mt-1 text-xs" style={{ color: 'var(--va-text-muted)' }}>
                Mis à jour {dataUpdatedAt ? new Date(dataUpdatedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '—'}
                {isFetching ? ' · Actualisation…' : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex flex-col gap-1 text-xs font-semibold" style={{ color: 'var(--va-text-secondary)' }}>
                Projet
                <select aria-label="Filtrer le tableau de bord par projet" value={insightProjectId} onChange={e => setInsightProjectId(e.target.value)} className="min-w-48 rounded-lg px-3 py-2 text-sm" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border-strong)', color: 'var(--va-text)' }}>
                  <option value="">Tous les projets</option>
                  {allProjects.map((p: any) => <option key={p.id} value={p.id}>{p.nom}</option>)}
                </select>
              </label>
              <button type="button" onClick={() => { void refetch(); queryClient.invalidateQueries({ queryKey: ['role-dashboard'] }); }} className="mt-5 rounded-lg border px-3 py-2 text-sm font-semibold" style={{ color: 'var(--va-text-secondary)', borderColor: 'var(--va-border-strong)', background: 'var(--va-surface)' }}>Actualiser</button>
              <Link to="/projects/new" className="mt-5 rounded-lg px-3 py-2 text-sm font-semibold" style={{ background: 'var(--gradient-soft)', color: '#FFFFFF' }}>Créer un projet</Link>
              <Link to="/alertes" className="mt-5 rounded-lg border px-3 py-2 text-sm font-semibold" style={{ color: 'var(--va-text-secondary)', borderColor: 'var(--va-border-strong)', background: 'var(--va-surface)' }}>Alertes</Link>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t pt-4" style={{ borderColor: '#EEE9FB' }}>
            {(['7d', '30d', '90d', 'custom'] as Period[]).map(p => <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)} className="rounded-lg px-3 py-2 text-sm font-semibold" style={period === p ? { background: 'var(--gradient-soft)', color: '#FFFFFF' } : { background: 'var(--va-surface-sunken)', color: 'var(--va-text-secondary)' }}>{periodLabel(p)}</button>)}
            {period === 'custom' && <><label className="sr-only" htmlFor="dashboard-start">Date de début</label><input id="dashboard-start" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="rounded-lg border px-2 py-2 text-sm" style={{ borderColor: 'var(--va-border)', color: 'var(--va-text)' }} /><span aria-hidden="true">→</span><label className="sr-only" htmlFor="dashboard-end">Date de fin</label><input id="dashboard-end" type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="rounded-lg border px-2 py-2 text-sm" style={{ borderColor: 'var(--va-border)', color: 'var(--va-text)' }} /></>}
            <label className="ml-auto flex items-center gap-2 text-sm" style={{ color: 'var(--va-text-secondary)' }}><input type="checkbox" checked={compareMode} onChange={e => setCompareMode(e.target.checked)} />Comparer</label>
            {compareMode && <><input aria-label="Début de la période comparée" type="date" value={compareStart} onChange={e => setCompareStart(e.target.value)} className="rounded-lg border px-2 py-2 text-sm" style={{ borderColor: 'var(--va-border)', color: 'var(--va-text)' }} /><span aria-hidden="true">→</span><input aria-label="Fin de la période comparée" type="date" value={compareEnd} onChange={e => setCompareEnd(e.target.value)} className="rounded-lg border px-2 py-2 text-sm" style={{ borderColor: 'var(--va-border)', color: 'var(--va-text)' }} /></>}
          </div>
        </header>

        <nav aria-label="Sections du tableau de bord" className="mb-5 flex gap-2 border-b" style={{ borderColor: 'var(--va-border)' }}>
          {([{ id: 'pilotage', label: 'Pilotage' }, { id: 'exploration', label: 'Exploration' }] as const).map(tab => <button key={tab.id} type="button" aria-pressed={activeTab === tab.id} onClick={() => setActiveTab(tab.id)} className="border-b-2 px-4 py-3 text-sm font-semibold" style={{ borderColor: activeTab === tab.id ? '#6D3FD9' : 'transparent', color: activeTab === tab.id ? 'var(--va-text-secondary)' : 'var(--va-text-muted)' }}>{tab.label}</button>)}
        </nav>

        {activeTab === 'exploration' && showSettings && (
          <div className="mb-6 rounded-2xl p-4" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
            <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-base font-bold" style={{ color: 'var(--va-text)' }}>Personnaliser l’exploration</h2><button type="button" onClick={() => setWidgets(DEFAULT_WIDGETS)} className="rounded-lg border px-3 py-2 text-sm font-semibold" style={{ borderColor: 'var(--va-border-strong)', color: 'var(--va-text-secondary)' }}>Réinitialiser la disposition</button></div>
            <div className="space-y-2">
              {widgets.map((w, i) => (
                <div key={w.id} className="flex items-center justify-between px-3 py-2 rounded-xl" style={{ background: 'var(--va-border)' }}>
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
                    <button aria-label={`Monter ${w.label}`} onClick={() => moveWidget(w.id, 'up')} disabled={i === 0}
                      className="p-1 rounded-lg disabled:opacity-30" style={{ background: 'var(--va-surface)' }}>
                      <svg className="w-3.5 h-3.5" style={{ color: 'var(--va-text-secondary)' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                      </svg>
                    </button>
                    <button aria-label={`Descendre ${w.label}`} onClick={() => moveWidget(w.id, 'down')} disabled={i === widgets.length - 1}
                      className="p-1 rounded-lg disabled:opacity-30" style={{ background: 'var(--va-surface)' }}>
                      <svg className="w-3.5 h-3.5" style={{ color: 'var(--va-text-secondary)' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {!validCustomPeriod && <div role="status" className="mb-5 rounded-xl border p-4 text-sm" style={{ borderColor: '#E7C88D', background: 'rgba(245,158,11,0.12)', color: '#73510B' }}>Choisis une date de début et de fin valides pour afficher cette période.</div>}
        {isError && <div role="alert" className="mb-5 rounded-xl border p-4" style={{ borderColor: '#E8A3B1', background: 'rgba(239,68,68,0.10)', color: '#7F1D31' }}><p className="font-semibold">Impossible de charger les statistiques.</p><button type="button" onClick={() => void refetch()} className="mt-2 rounded-lg border px-3 py-1.5 text-sm font-semibold">Réessayer</button></div>}
        {activeTab === 'pilotage' && !effectiveProjectId && <div className="mb-5 rounded-xl border p-4 text-sm" style={{ borderColor: 'var(--va-border)', background: 'var(--va-surface)', color: 'var(--va-text-secondary)' }}>Sélectionne un projet pour afficher les indicateurs à traiter. La vue statistique ci-dessous couvre tous tes projets.</div>}

        {isLoading ? <div className="h-48 flex items-center justify-center" aria-label="Chargement des données"><div className="animate-spin rounded-full h-10 w-10 border-b-2 border-[var(--va-accent)]" /></div> : (
          <>
          {activeTab === 'pilotage' && <section aria-label="Pilotage" className="space-y-5">
            {effectiveProjectId && roleDashboard && (() => {
              const cards = [
                { label: 'Alertes à valider', value: roleDashboard.alerts?.pendingValidation ?? 0, href: '/alertes', hint: 'Demandent une revue' },
                { label: 'Actions en retard', value: roleDashboard.decisions?.overdueActions ?? 0, href: `/projects/${effectiveProjectId}/decisions`, hint: 'Échéance dépassée' },
                { label: 'Risques critiques', value: roleDashboard.risks?.critical ?? 0, href: `/projects/${effectiveProjectId}/risks`, hint: 'Criticité ≥ 15/25' },
                { label: 'Documents à examiner', value: roleDashboard.analytical?.pendingQualifications ?? 0, href: `/projects/${effectiveProjectId}/qualifications`, hint: 'Sans décision de qualification' },
              ];
              const pending = cards.filter(card => Number(card.value) > 0);
              return <>
                <div>
                  <h2 className="mb-3 text-lg font-bold" style={{ color: 'var(--va-text)' }}>À traiter maintenant</h2>
                  {pending.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{pending.map(card => <Link key={card.label} to={card.href} className="rounded-xl border p-4 transition hover:-translate-y-0.5 focus-visible:outline-2" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}><p className="text-sm font-semibold" style={{ color: 'var(--va-text-secondary)' }}>{card.label}</p><p className="mt-2 text-2xl font-bold" style={{ color: 'var(--va-text)' }}>{card.value}</p><p className="mt-1 text-xs" style={{ color: 'var(--va-text-muted)' }}>{card.hint}</p><span className="mt-3 inline-block text-sm font-semibold" style={{ color: 'var(--va-accent-text)' }}>Ouvrir →</span></Link>)}</div> : <div className="rounded-xl border p-4 text-sm" style={{ background: 'rgba(16,185,129,0.12)', borderColor: '#B6DEC5', color: '#245B3D' }}>Rien d’urgent dans ce projet. Les nouveaux éléments à traiter apparaîtront ici.</div>}
                </div>
              </>;
            })()}
            <section className="rounded-xl border p-4" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold" style={{ color: 'var(--va-text)' }}>Projets récents</h2><Link to="/projects/new" className="text-sm font-semibold" style={{ color: 'var(--va-accent-text)' }}>Créer un projet →</Link></div><div className="mt-3 flex flex-wrap gap-2">{allProjects.slice(0, 5).map((project: any) => <button key={project.id} type="button" aria-pressed={effectiveProjectId === project.id} onClick={() => setInsightProjectId(project.id)} className="rounded-lg border px-3 py-2 text-sm" style={{ color: 'var(--va-text-secondary)', borderColor: effectiveProjectId === project.id ? '#6D3FD9' : 'var(--va-border)', background: effectiveProjectId === project.id ? 'var(--va-surface-sunken)' : 'var(--va-surface)' }}>{project.nom}</button>)}{!allProjects.length && <Link to="/projects/new" className="text-sm font-semibold" style={{ color: 'var(--va-accent-text)' }}>Créer le premier projet →</Link>}</div></section>
            <StatsWidget current={current} previous={previous} delta={delta} />
          </section>}
          {activeTab === 'pilotage' && effectiveProjectId && <div className="mt-5 rounded-2xl border p-5" style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-bold" style={{ color: 'var(--va-text-secondary)' }}>Indicateurs par rôle{roleDashboard?.role ? ` · ${roleDashboard.role.replace(/_/g, ' ')}` : ''}</h2><span className="text-xs" style={{ color: 'var(--va-text-muted)' }}>État courant du projet</span></div>
            {roleDashLoading ? <p className="text-sm" style={{ color: 'var(--va-text-muted)' }}>Chargement des indicateurs…</p> : roleDashboard ? <RoleDashboard role={roleDashboard.role} data={roleDashboard} projectId={effectiveProjectId} projectName={selectedProjectName ?? 'Projet sélectionné'} /> : <p className="text-sm" style={{ color: 'var(--va-text-muted)' }}>Indicateurs indisponibles pour ce projet.</p>}
          </div>}
          {activeTab === 'exploration' && <div className="space-y-6">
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
              if (widget.id === 'weak-signals') return effectiveProjectId ? (
                <WeakSignalsWidget
                  key="weak-signals"
                  signals={weakSignalsData ?? []}
                  onSelect={(s: any) => { setSelectedSignal(s); setSignalExplanation(''); }}
                  projectSelected={!!effectiveProjectId}
                />
              ) : <ProjectSelectionNotice key="weak-signals-notice" />;
              if (widget.id === 'insights-feed') return effectiveProjectId ? (
                <InsightsFeedWidget key="insights-feed" insights={insightsData ?? []} anomalies={anomaliesData ?? []} />
              ) : <ProjectSelectionNotice key="insights-notice" />;
              return null;
            })}
          </div>}

        {/* Insight Engine */}
        {activeTab === 'exploration' && <div className="rounded-2xl p-6 mt-6" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-lg font-bold" style={{ color: 'var(--va-text)' }}>Tendances détectées</h2>
              <p className="text-sm mt-0.5" style={{ color: 'var(--va-text-muted)' }}>Instantané du projet; la période sélectionnée ne filtre pas encore cette détection.</p>
            </div>
            <div className="flex items-center gap-2">
              {effectiveProjectId && roleDashboard?.role !== 'LECTEUR' && <button type="button" onClick={generateInsights} disabled={generatingInsights} className="rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50" style={{ background: 'var(--gradient-soft)', color: '#FFFFFF' }}>{generatingInsights ? 'Génération…' : 'Générer les insights'}</button>}
              {!effectiveProjectId && <span className="text-sm" style={{ color: 'var(--va-text-muted)' }}>Choisis un projet en haut de page.</span>}
            </div>
          </div>

          {effectiveProjectId && trendsData && (
            <TrendsWidget trends={trendsData} />
          )}
          {insightGenResult && <p role="status" className="mt-3 text-sm" style={{ color: 'var(--va-text-secondary)' }}>{insightGenResult}</p>}
        </div>}

        {/* Projets récents */}
        {activeTab === 'exploration' && <div className="rounded-2xl overflow-hidden mt-6" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
          <div className="px-6 py-4 flex items-center justify-between" style={{ borderBottom: '1px solid var(--va-border)' }}>
            <div>
              <h2 className="font-semibold text-white text-sm">Projets récents</h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--va-text-muted)' }}>{allProjects.length} projet(s) au total</p>
            </div>
            <Link to="/projects" className="text-xs font-semibold px-3 py-1.5 rounded-lg transition"
              style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-text-secondary)', border: '1px solid rgba(165,119,255,0.2)' }}>
              Voir tout →
            </Link>
          </div>

          {allProjects.length === 0 ? (
            <div className="py-16 text-center">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-4" style={{ background: 'var(--va-border)' }}>
                <svg className="w-6 h-6" style={{ color: 'var(--va-text-muted)' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                </svg>
              </div>
              <p className="text-sm font-medium mb-1" style={{ color: 'var(--va-text-secondary)' }}>Aucun projet pour l'instant</p>
              <p className="text-xs mb-5" style={{ color: 'var(--va-text-muted)' }}>Créez votre premier projet de veille</p>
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
                      <svg className="w-4 h-4" style={{ color: 'var(--va-text-secondary)' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                      </svg>
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-white group-hover:text-[var(--va-text-secondary)] transition">{project.nom}</p>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--va-text-muted)' }}>
                        {project._totalSources ?? project.sources?.length ?? 0} source(s)
                      </p>
                    </div>
                  </div>
                  <span className="text-xs px-2.5 py-1 rounded-full font-semibold"
                    style={project.isActive
                      ? { background: 'rgba(16,185,129,0.1)', color: 'var(--va-success)', border: '1px solid rgba(16,185,129,0.2)' }
                      : { background: 'rgba(107,114,128,0.1)', color: 'var(--va-text-secondary)', border: '1px solid rgba(107,114,128,0.2)' }
                    }>
                    {project.isActive ? 'Actif' : 'Archivé'}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>}
        {selectedSignal && (
          <SignalDetailModal
            signal={selectedSignal}
            explanation={signalExplanation}
            explaining={explainingSignal}
            onClose={() => { setSelectedSignal(null); setSignalExplanation(''); }}
            onExplain={() => explainSignal(selectedSignal)}
          />
        )}
          </>
        )}
      </div>
    </Layout>
  );
}
