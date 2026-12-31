import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import WeakSignalDetail from '../../components/WeakSignalDetail';
import Layout from '../../components/layout/Layout';
import api, { insightService, formatApiError } from '../../services/api';

const VERDICT_CFG: Record<string, { label: string; color: string; bg: string; border: string }> = {
  SUPPORTED: {
    label: 'Confirmée par les preuves',
    color: 'var(--va-success)',
    bg: 'rgba(16,185,129,0.12)',
    border: 'rgba(16,185,129,0.3)',
  },
  MOSTLY_SUPPORTED_WITH_CONTRADICTIONS: {
    label: 'Majoritairement confirmée (avec nuances)',
    color: 'var(--va-success)',
    bg: 'rgba(16,185,129,0.1)',
    border: 'rgba(16,185,129,0.25)',
  },
  CONTRADICTED: {
    label: 'Contredite par les preuves',
    color: 'var(--va-danger)',
    bg: 'rgba(239,68,68,0.12)',
    border: 'rgba(239,68,68,0.3)',
  },
  MOSTLY_CONTRADICTED_WITH_EXCEPTIONS: {
    label: 'Majoritairement contredite (avec nuances)',
    color: 'var(--va-danger)',
    bg: 'rgba(239,68,68,0.1)',
    border: 'rgba(239,68,68,0.25)',
  },
  MIXED_CONTRADICTORY: {
    label: 'Preuves partagées et contradictoires',
    color: 'var(--va-warning)',
    bg: 'rgba(251,191,36,0.12)',
    border: 'rgba(251,191,36,0.3)',
  },
  INSUFFICIENT_EVIDENCE: {
    label: 'Preuves insuffisantes',
    color: 'var(--va-accent-text)',
    bg: 'rgba(165,119,255,0.12)',
    border: 'rgba(165,119,255,0.3)',
  },
};

export default function ProjectSynthesisPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<
    'questions' | 'hypotheses' | 'graph' | 'methods' | 'convergences' | 'contradictions' | 'signals' | 'uncertainties'
  >('questions');
  const [openSignal, setOpenSignal] = useState<string | null>(null);
  const [questionText, setQuestionText] = useState('');
  const [selectedHypothesisId, setSelectedHypothesisId] = useState('');
  const [useLlm, setUseLlm] = useState(true);
  const [latestAnswer, setLatestAnswer] = useState<any | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  // Lot 4 : détail d'une hypothèse sélectionnée (QCV + preuves + historique).
  const [selectedHypForDetail, setSelectedHypForDetail] = useState('');

  const { data: project } = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => api.get(`/projects/${projectId}`).then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: crossDoc, isLoading: crossLoading, refetch: refetchCross } = useQuery({
    queryKey: ['cross-document', projectId],
    queryFn: () => insightService.getCrossDocumentAnalysis(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: hypEvals = [] } = useQuery({
    queryKey: ['hypothesis-evaluations', projectId],
    queryFn: () => api.get(`/projects/${projectId}/hypothesis-evaluations`).then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: hypDetail, isLoading: hypDetailLoading } = useQuery({
    queryKey: ['hypothesis-detail', projectId, selectedHypForDetail],
    queryFn: () =>
      api
        .get(`/projects/${projectId}/hypothesis-evaluations/${selectedHypForDetail}/detail`)
        .then((r) => r.data),
    enabled: !!projectId && !!selectedHypForDetail,
  });

  const { data: methodFrameworks, isLoading: methodsLoading } = useQuery({
    queryKey: ['method-frameworks', projectId],
    queryFn: () => insightService.getMethodFrameworks(projectId!).then((r) => r.data),
    enabled: !!projectId && tab === 'methods',
  });

  // Lot 7 : graphe de preuves déterministe (lecture seule, preuves vérifiées).
  const { data: evidenceGraph, isLoading: graphLoading } = useQuery({
    queryKey: ['evidence-graph', projectId],
    queryFn: () => insightService.getEvidenceGraph(projectId!).then((r) => r.data),
    enabled: !!projectId && tab === 'graph',
  });

  const { data: history = [] } = useQuery({
    queryKey: ['watch-questions', projectId],
    queryFn: () => insightService.listWatchQuestions(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });

  const answerMutation = useMutation({
    mutationFn: () =>
      insightService
        .answerWatchQuestion(projectId!, {
          question: questionText.trim(),
          ...(selectedHypothesisId ? { hypothesis_id: selectedHypothesisId } : {}),
          use_llm: useLlm,
        })
        .then((r) => r.data),
    onSuccess: (data) => {
      setErrorMsg('');
      setLatestAnswer(data);
      queryClient.invalidateQueries({ queryKey: ['watch-questions', projectId] });
    },
    onError: (err) => setErrorMsg(formatApiError(err, 'Erreur lors de l’analyse de la question.')),
  });

  const detectSignalsMutation = useMutation({
    mutationFn: () => insightService.detectWeakSignals(projectId!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cross-document', projectId] });
    },
  });

  const hypotheses = (project?.objectives ?? []).flatMap((o: any) =>
    (o.axes ?? []).flatMap((a: any) =>
      (a.hypotheses ?? []).map((h: any) => ({ ...h, axisName: a.name })),
    ),
  );

  const planQuestions = hypotheses.flatMap((h: any) =>
    (h.collection_plans ?? []).map((p: any) => ({
      id: p.id,
      question: p.question,
      hypothesisId: h.id,
    })),
  );

  const cardStyle: React.CSSProperties = {
    background: 'var(--va-surface)',
    border: '1px solid var(--va-border)',
    borderRadius: '1rem',
  };

  const renderEvidenceList = (items: any[], accent: string, emptyLabel: string) => {
    if (!Array.isArray(items) || items.length === 0) {
      return <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>{emptyLabel}</p>;
    }
    return (
      <div className="space-y-2.5">
        {items.map((ev: any, idx: number) => (
          <div
            key={ev.id ?? idx}
            className="p-3 rounded-xl"
            style={{ background: 'var(--va-surface-sunken)', borderLeft: `3px solid ${accent}` }}
          >
            <p className="text-xs font-semibold text-white">{ev.claim}</p>
            <p className="text-xs italic mt-1" style={{ color: 'var(--va-text)' }}>
              « {ev.quote} »
            </p>
            <div className="flex flex-wrap gap-3 mt-1.5 text-[10px]" style={{ color: 'var(--va-text-muted)' }}>
              <span>Source : {ev.source_name || ev.independence_key || 'Inconnue'}</span>
              <span>Fiabilité : {ev.reliability_grade ?? 'UNKNOWN'}</span>
              {typeof ev.relevance === 'number' && (
                <span>Pertinence : {Math.round(ev.relevance * 100)}%</span>
              )}
              {ev.source_url && (
                <a
                  href={ev.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:underline"
                  style={{ color: 'var(--va-text-secondary)' }}
                >
                  Ouvrir la source
                </a>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const displayedAnswer = latestAnswer ?? (history.length > 0 ? history[0] : null);
  const verdictCfg = displayedAnswer
    ? VERDICT_CFG[displayedAnswer.deterministic_verdict] ?? VERDICT_CFG.INSUFFICIENT_EVIDENCE
    : null;

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest mb-1" style={{ color: 'var(--va-text-secondary)' }}>
              Intelligence multidocumentaire
            </p>
            <h1 className="text-2xl font-bold text-white">Croisement & Questions de veille</h1>
            <p className="text-sm mt-1" style={{ color: 'var(--va-text-muted)' }}>
              {project?.nom} · Réponses sourcées, convergences, contradictions et signaux faibles
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => refetchCross()}
              className="text-xs font-semibold px-3 py-2 rounded-xl"
              style={{ background: 'var(--va-surface)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' }}
            >
              Actualiser
            </button>
            <Link
              to={`/projects/${projectId}/risks`}
              className="text-xs font-semibold px-3 py-2 rounded-xl"
              style={{
                background: 'rgba(239,68,68,0.12)',
                color: 'var(--va-danger)',
                border: '1px solid rgba(239,68,68,0.3)',
              }}
            >
              Matrice des risques 5×5 →
            </Link>
            <Link
              to={`/projects/${projectId}/workflow`}
              className="text-xs font-semibold px-3 py-2 rounded-xl"
              style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-accent-text)', border: '1px solid rgba(165,119,255,0.25)' }}
            >
              Comment fonctionne l’IA ?
            </Link>
          </div>
        </div>


        {/* KPI summary */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-6">
          {[
            { label: 'Preuves vérifiées', value: crossDoc?.summary?.verified_evidence_total ?? 0, color: 'var(--va-text-secondary)' },
            { label: 'Sources indép.', value: crossDoc?.summary?.independent_sources_total ?? 0, color: 'var(--va-success)' },
            { label: 'Convergences', value: crossDoc?.summary?.convergences_count ?? 0, color: '#10b981' },
            { label: 'Contradictions', value: crossDoc?.summary?.contradictions_count ?? 0, color: 'var(--va-danger)' },
            { label: 'Signaux faibles', value: crossDoc?.summary?.weak_signals_count ?? 0, color: 'var(--va-warning)' },
          ].map((k) => (
            <div key={k.label} className="p-4" style={cardStyle}>
              <p className="text-[11px]" style={{ color: 'var(--va-text-muted)' }}>{k.label}</p>
              <p className="text-2xl font-bold mt-1" style={{ color: k.color }}>
                {crossLoading ? '…' : k.value}
              </p>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-1 p-1 rounded-xl mb-6 w-fit" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
          {[
            ['questions', 'Questions de veille'],
            ['hypotheses', `Hypothèses (${hypotheses.length})`],
            ['graph', 'Graphe de preuves'],
            ['methods', 'Méthodes'],
            ['convergences', `Convergences (${crossDoc?.summary?.convergences_count ?? 0})`],
            ['contradictions', `Contradictions (${crossDoc?.summary?.contradictions_count ?? 0})`],
            ['signals', `Signaux faibles (${crossDoc?.summary?.weak_signals_count ?? 0})`],
            ['uncertainties', `Incertitudes (${crossDoc?.summary?.uncertainties_count ?? 0})`],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key as any)}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold transition"
              style={
                tab === key
                  ? { background: 'var(--gradient-soft)', color: '#fff' }
                  : { color: 'var(--va-text-secondary)' }
              }
            >
              {label}
            </button>
          ))}
        </div>

        {/* Tab Lot 6: Méthodes stratégiques (PESTEL/Porter/SWOT/…) */}
        {tab === 'methods' && (
          <div className="space-y-4">
            <div className="p-5" style={cardStyle}>
              <h2 className="text-sm font-bold text-white">Méthodes d’analyse stratégique</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
                Cadres configurables appliqués uniquement aux insights déjà validés par preuves et
                explicitement tagués. Un facteur vide signifie « aucune classification persistée »,
                jamais une conclusion. Aucun classement automatique d’article.
              </p>
              {methodFrameworks?.methodological_note && (
                <p className="text-[11px] mt-2" style={{ color: 'var(--va-accent-text)' }}>{methodFrameworks.methodological_note}</p>
              )}
            </div>
            {methodsLoading ? (
              <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Chargement des cadres méthodologiques…</p>
            ) : (
              (methodFrameworks?.frameworks ?? []).map((fw: any) => (
                <div key={fw.id} className="p-5 space-y-3" style={cardStyle}>
                  <div>
                    <h3 className="text-sm font-bold text-white">{fw.label}</h3>
                    <p className="text-[11px] mt-0.5" style={{ color: 'var(--va-text-secondary)' }}>{fw.applicability}</p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {(fw.factors ?? []).map((f: any) => (
                      <div key={f.tag} className="p-3 rounded-xl" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
                        <p className="text-[11px] font-bold text-white">{f.label}</p>
                        <p className="text-[10px] mt-0.5" style={{ color: 'var(--va-text-muted)' }}>{f.guidance}</p>
                        {f.empty ? (
                          <p className="text-[10px] mt-1.5 italic" style={{ color: 'var(--va-text-muted)' }}>{f.empty_reason}</p>
                        ) : (
                          <div className="space-y-1.5 mt-1.5">
                            {(f.insights ?? []).map((ins: any) => (
                              <p key={ins.id} className="text-[11px]" style={{ color: 'var(--va-text)' }}>
                                <strong className="text-white">{ins.title}</strong> · {ins.category ?? ''} · {ins.status ?? ''} · {ins.evidence_count} preuve(s)
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab Lot 4: Hypothèses + QCV (étape E) */}
        {/* Tab Lot 7: Graphe de preuves déterministe (lecture seule) */}
        {tab === 'graph' && (
          <div className="space-y-4">
            <div className="p-5" style={cardStyle}>
              <h2 className="text-sm font-bold text-white">Graphe de preuves</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
                Construit uniquement à partir des preuves vérifiées persistées : documents, sources,
                preuves et hypothèses, avec corroborations, contradictions et origines communes.
                Aucun lien n’est inventé.
              </p>
              {evidenceGraph?.methodological_note && (
                <p className="text-[11px] mt-2" style={{ color: 'var(--va-accent-text)' }}>{evidenceGraph.methodological_note}</p>
              )}
              {evidenceGraph?.summary && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
                  {[
                    [`Preuves dans le graphe`, `${evidenceGraph.summary.evidence_in_graph} / ${evidenceGraph.summary.verified_evidence_total}`],
                    ['Documents', evidenceGraph.summary.documents_count],
                    ['Sources indépendantes', evidenceGraph.summary.sources_count],
                    ['Hypothèses concernées', evidenceGraph.summary.hypotheses_count],
                    ['Corroborations', evidenceGraph.summary.corroborations_count],
                    ['Contradictions', evidenceGraph.summary.contradictions_count],
                    ['Origines communes', evidenceGraph.summary.common_origins_count],
                    ['Limite / hypothèse', evidenceGraph.summary.per_hypothesis_limit],
                  ].map(([label, value]: any) => (
                    <div key={label} className="p-3 rounded-xl" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
                      <p className="text-[10px]" style={{ color: 'var(--va-text-muted)' }}>{label}</p>
                      <p className="text-sm font-bold mt-0.5" style={{ color: 'var(--va-text)' }}>{value}</p>
                    </div>
                  ))}
                </div>
              )}
              {evidenceGraph?.summary?.truncated && (
                <p className="text-[11px] mt-2 italic" style={{ color: 'var(--va-warning)' }}>
                  Affichage tronqué : seules les preuves récentes par hypothèse sont incluses dans le graphe.
                </p>
              )}
            </div>
            {graphLoading ? (
              <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Chargement du graphe de preuves…</p>
            ) : !(evidenceGraph?.nodes?.length) ? (
              <div className="p-5" style={cardStyle}>
                <p className="text-xs italic" style={{ color: 'var(--va-text-muted)' }}>
                  Aucune preuve vérifiée pour ce projet : le graphe est vide.
                </p>
              </div>
            ) : (
              <>
                <div className="p-5 space-y-4" style={cardStyle}>
                  <h3 className="text-sm font-bold text-white">Preuves par hypothèse</h3>
                  {(evidenceGraph.nodes ?? []).filter((n: any) => n.type === 'hypothesis').map((hyp: any) => (
                    <div key={hyp.id} className="p-3 rounded-xl space-y-2" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="text-[11px] font-bold text-white">{hyp.label}{hyp.axis_name ? ` · ${hyp.axis_name}` : ''}</p>
                        <button
                          type="button"
                          className="text-[10px] font-semibold"
                          style={{ color: 'var(--va-accent-text)' }}
                          onClick={() => { setSelectedHypForDetail(hyp.hypothesis_id ?? ''); setTab('hypotheses'); }}
                        >
                          Voir le détail QCV →
                        </button>
                      </div>
                      {(evidenceGraph.nodes ?? []).filter((n: any) => n.type === 'evidence' && n.hypothesis_id === hyp.hypothesis_id).map((ev: any) => (
                        <p key={ev.id} className="text-[11px]" style={{ color: 'var(--va-text)' }}>
                          <strong style={{ color: ev.polarity === 'CONTRADICT' ? 'var(--va-danger)' : 'var(--va-success)' }}>{ev.polarity ?? ''}</strong>{' '}
                          {ev.label} · fiabilité {ev.reliability_grade ?? 'UNKNOWN'}
                          {ev.published_at ? ` · ${new Date(ev.published_at).toLocaleDateString('fr-FR')}` : ' · date inconnue'}
                          {ev.independence_key ? ` · source : ${ev.independence_key}` : ''}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
                <div className="p-5 space-y-2" style={cardStyle}>
                  <h3 className="text-sm font-bold text-white">Relations entre preuves</h3>
                  {(() => {
                    const byId = new Map<string, any>((evidenceGraph.nodes ?? []).map((n: any) => [n.id, n]));
                    const rels = (evidenceGraph.edges ?? []).filter((e: any) => ['corroborates', 'contradicts', 'common_origin'].includes(e.type));
                    if (!rels.length) return <p className="text-[11px] italic" style={{ color: 'var(--va-text-muted)' }}>Aucune corroboration, contradiction ou origine commune détectée.</p>;
                    return rels.map((e: any) => (
                      <p key={e.id} className="text-[11px]" style={{ color: 'var(--va-text)' }}>
                        <strong style={{ color: e.type === 'contradicts' ? 'var(--va-danger)' : e.type === 'common_origin' ? 'var(--va-warning)' : 'var(--va-success)' }}>{e.label}</strong> :{' '}
                        {(byId.get(e.source)?.label ?? e.source)} ↔ {(byId.get(e.target)?.label ?? e.target)}
                      </p>
                    ));
                  })()}
                </div>
                <div className="p-5 space-y-1.5" style={cardStyle}>
                  <h3 className="text-sm font-bold text-white">Chronologie des documents</h3>
                  {(evidenceGraph.nodes ?? [])
                    .filter((n: any) => n.type === 'document')
                    .sort((a: any, b: any) => String(a.published_at ?? '').localeCompare(String(b.published_at ?? '')))
                    .map((d: any) => (
                      <p key={d.id} className="text-[11px]" style={{ color: 'var(--va-text)' }}>
                        {d.published_at ? new Date(d.published_at).toLocaleDateString('fr-FR') : 'Date inconnue'} · {d.label}
                      </p>
                    ))}
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'hypotheses' && (
          <div className="space-y-4">
            <div className="p-5" style={cardStyle}>
              <h2 className="text-sm font-bold text-white">Analyse des hypothèses — QCV</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
                Statut calculé par le moteur QCV (indépendant du LLM), preuves vérifiées exploitables
                pour / contre / neutres, lacunes et historique reconstruit par version d’analyse.
                Sélectionnez une hypothèse pour le détail.
              </p>
              <div className="space-y-2 mt-4">
                {hypotheses.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucune hypothèse dans le cadrage du projet.</p>
                ) : (
                  hypotheses.map((h: any) => {
                    const eva = (hypEvals as any[]).find((e: any) => e.hypothesis_id === h.id);
                    const active = selectedHypForDetail === h.id;
                    return (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => setSelectedHypForDetail(active ? '' : h.id)}
                        className="w-full text-left p-3 rounded-xl transition hover:bg-violet-500/10"
                        style={{ background: active ? 'rgba(165,119,255,0.10)' : '#F1ECFF', border: `1px solid ${active ? 'rgba(165,119,255,0.4)' : '#D6CBFA'}` }}
                      >
                        <p className="text-xs font-semibold text-white">{h.content}</p>
                        <p className="text-[11px] mt-1" style={{ color: 'var(--va-text-secondary)' }}>
                          Axe : {h.axisName} · Statut QCV : <strong className="text-white">{eva?.status ?? 'OPEN'}</strong>
                          {eva?.status_reason ? ` (${eva.status_reason})` : ''}
                          {' · '}Score pondéré : <strong className="text-white">{eva?.weighted_score != null ? Number(eva.weighted_score).toFixed(2) : '—'}</strong>
                          {' · '}Pour {eva?.support_count ?? 0} · Contre {eva?.against_count ?? 0} · Neutre {eva?.neutral_count ?? 0}
                          {' · '}Sources indép. {eva?.independent_evidence_count ?? 0}
                        </p>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {selectedHypForDetail && (
              <div className="p-5 space-y-4" style={cardStyle}>
                {hypDetailLoading ? (
                  <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Chargement du détail QCV…</p>
                ) : !hypDetail ? (
                  <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucune évaluation QCV pour cette hypothèse.</p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2 text-[11px]" style={{ color: 'var(--va-text-secondary)' }}>
                      <span>Preuves vérifiées : <strong className="text-white">{hypDetail.verified_evidence_count}</strong></span>
                      <span>Exploitables : <strong className="text-white">{hypDetail.exploitable_evidence_count}</strong></span>
                      <span>Exclues (pertinence) : <strong className="text-white">{hypDetail.excluded_low_relevance_count}</strong></span>
                      <span>Statut stocké : <strong className="text-white">{hypDetail.evaluation?.status}</strong></span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <p className="text-[11px] font-bold mb-2" style={{ color: 'var(--va-success)' }}>Favorables ({hypDetail.evidence_by_polarity?.SUPPORT?.length ?? 0})</p>
                        {renderEvidenceList(hypDetail.evidence_by_polarity?.SUPPORT ?? [], '#10b981', 'Aucune preuve favorable exploitable.')}
                      </div>
                      <div>
                        <p className="text-[11px] font-bold mb-2" style={{ color: 'var(--va-danger)' }}>Défavorables ({hypDetail.evidence_by_polarity?.CONTRADICT?.length ?? 0})</p>
                        {renderEvidenceList(hypDetail.evidence_by_polarity?.CONTRADICT ?? [], '#ef4444', 'Aucune preuve défavorable exploitable.')}
                      </div>
                      <div>
                        <p className="text-[11px] font-bold mb-2" style={{ color: 'var(--va-text-secondary)' }}>Neutres ({hypDetail.evidence_by_polarity?.NEUTRAL?.length ?? 0})</p>
                        {renderEvidenceList(hypDetail.evidence_by_polarity?.NEUTRAL ?? [], '#A19DAE', 'Aucune preuve neutre exploitable.')}
                      </div>
                    </div>
                    {(hypDetail.gaps ?? []).length > 0 && (
                      <div>
                        <p className="text-[11px] font-bold mb-1" style={{ color: 'var(--va-warning)' }}>Lacunes identifiées</p>
                        <ul className="text-xs list-disc pl-4 space-y-1" style={{ color: 'var(--va-text)' }}>
                          {(hypDetail.gaps as string[]).map((g: string, i: number) => <li key={i}>{g}</li>)}
                        </ul>
                      </div>
                    )}
                    {(hypDetail.history ?? []).length > 0 && (
                      <div>
                        <p className="text-[11px] font-bold mb-1" style={{ color: 'var(--va-accent-text)' }}>Évolution par version d’analyse</p>
                        <div className="flex flex-wrap gap-2">
                          {(hypDetail.history as any[]).map((hh: any) => (
                            <span key={hh.analysis_version} className="text-[10px] px-2 py-1 rounded-lg" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)', color: 'var(--va-text)' }}>
                              v{hh.analysis_version} · {hh.status} · QCV {hh.weighted_score != null ? Number(hh.weighted_score).toFixed(2) : '—'} · {hh.support_count}P/{hh.against_count}C/{hh.neutral_count}N
                            </span>
                          ))}
                        </div>
                        {hypDetail.history_note && <p className="text-[10px] mt-2" style={{ color: 'var(--va-text-muted)' }}>{hypDetail.history_note}</p>}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Tab 1: Watch Questions */}
        {tab === 'questions' && (
          <div className="space-y-6">
            <div className="p-6" style={cardStyle}>
              <h2 className="text-base font-bold text-white mb-1">Poser une question de veille</h2>
              <p className="text-xs mb-4" style={{ color: 'var(--va-text-muted)' }}>
                Le backend recherche les preuves vérifiées et calcule seul le verdict et sa suffisance. L’option LLM ajoute une interprétation narrative à partir des preuves; elle ne modifie pas le verdict et peut être omise si le service IA est indisponible.
              </p>

              {planQuestions.length > 0 && (
                <div className="mb-4">
                  <p className="text-[11px] font-semibold uppercase mb-2" style={{ color: 'var(--va-text-muted)' }}>
                    Questions issues du cadrage
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {planQuestions.slice(0, 6).map((pq: any) => (
                      <button
                        key={pq.id}
                        type="button"
                        onClick={() => {
                          setQuestionText(pq.question);
                          setSelectedHypothesisId(pq.hypothesisId);
                        }}
                        className="text-xs px-3 py-1.5 rounded-lg text-left transition hover:bg-violet-500/15"
                        style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-accent-text)', border: '1px solid var(--va-border)' }}
                      >
                        {pq.question}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <textarea
                rows={3}
                value={questionText}
                onChange={(e) => setQuestionText(e.target.value)}
                placeholder="Ex. Le marché connaît-il une évolution concurrentielle susceptible de menacer notre position ?"
                className="w-full p-3 rounded-xl text-sm text-white outline-none mb-3"
                style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}
              />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={selectedHypothesisId}
                    onChange={(e) => setSelectedHypothesisId(e.target.value)}
                    className="text-xs px-3 py-2 rounded-lg text-white outline-none"
                    style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}
                  >
                    <option value="">Toutes les hypothèses du projet</option>
                    {hypotheses.map((h: any) => (
                      <option key={h.id} value={h.id}>
                        {h.axisName} — {h.content.slice(0, 60)}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--va-text-secondary)' }}>
                    <input
                      type="checkbox"
                      checked={useLlm}
                      onChange={(e) => setUseLlm(e.target.checked)}
                    />
                    Ajouter une interprétation LLM (facultative)
                  </label>
                </div>

                <button
                  type="button"
                  disabled={answerMutation.isPending || questionText.trim().length < 5}
                  onClick={() => answerMutation.mutate()}
                  className="px-5 py-2.5 rounded-xl text-xs font-bold text-white transition"
                  style={{
                    background: 'var(--gradient-soft)',
                    opacity: answerMutation.isPending || questionText.trim().length < 5 ? 0.5 : 1,
                  }}
                >
                  {answerMutation.isPending ? 'Analyse en cours…' : 'Analyser avec preuves'}
                </button>
              </div>
              {errorMsg && <p className="text-xs mt-3" style={{ color: 'var(--va-danger)' }}>{errorMsg}</p>}
            </div>

            {displayedAnswer && verdictCfg && (
              <div className="p-6 space-y-5" style={cardStyle}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span
                      className="text-[11px] font-bold px-2.5 py-1 rounded-full"
                      style={{ color: verdictCfg.color, background: verdictCfg.bg, border: `1px solid ${verdictCfg.border}` }}
                    >
                      {verdictCfg.label}
                    </span>
                    <h3 className="text-base font-bold text-white mt-2">
                      {displayedAnswer.question}
                    </h3>
                  </div>
                  <div className="text-right text-[11px]" style={{ color: 'var(--va-text-muted)' }}>
                    <div>Sources indépendantes : <strong className="text-white">{displayedAnswer.independent_sources}</strong></div>
                    <div>Suffisance : <strong className="text-white">{displayedAnswer.is_sufficient ? 'Oui' : 'Non'}</strong></div>
                  </div>
                </div>

                {/* 1. Réponse synthétique déterministe */}
                <div className="p-4 rounded-xl" style={{ background: 'var(--va-surface-sunken)', border: `1px solid ${verdictCfg.border}` }}>
                  <p className="text-[10px] font-bold uppercase tracking-wider mb-1" style={{ color: verdictCfg.color }}>
                    1. Réponse synthétique (calcul déterministe)
                  </p>
                  <p className="text-sm text-white font-medium">{displayedAnswer.synthetic_answer}</p>
                </div>

                {/* Interprétation IA optionnelle, distincte du verdict déterministe */}
                {displayedAnswer.llm_interpretation && (
                  <div className="p-4 rounded-xl" style={{ background: 'rgba(165,119,255,0.08)', border: '1px solid rgba(165,119,255,0.25)' }}>
                    <p className="text-[10px] font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--va-accent-text)' }}>
                      Interprétation proposée par l’IA ({displayedAnswer.llm_model}) — à valider par l’analyste
                    </p>
                    <p className="text-sm" style={{ color: 'var(--va-text)' }}>{displayedAnswer.llm_interpretation}</p>
                  </div>
                )}
                {!displayedAnswer.llm_interpretation && (
                  <p className="text-[11px] px-3 py-2 rounded-lg" style={{ color: 'var(--va-text-secondary)', background: 'var(--va-surface-sunken)' }}>
                    Aucune interprétation LLM n’est disponible pour cette réponse (option désactivée ou service indisponible). Le verdict déterministe et les preuves restent la référence.
                  </p>
                )}

                {/* 2-4. Preuves */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs font-bold uppercase mb-2" style={{ color: 'var(--va-success)' }}>
                      2. Éléments qui confirment ({displayedAnswer.supporting_evidence?.length ?? 0})
                    </p>
                    {renderEvidenceList(displayedAnswer.supporting_evidence, '#10b981', 'Aucune preuve favorable vérifiée.')}
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase mb-2" style={{ color: 'var(--va-danger)' }}>
                      3. Éléments qui contredisent ({displayedAnswer.contradicting_evidence?.length ?? 0})
                    </p>
                    {renderEvidenceList(displayedAnswer.contradicting_evidence, '#ef4444', 'Aucune preuve contradictoire vérifiée.')}
                  </div>
                </div>

                <div>
                  <p className="text-xs font-bold uppercase mb-2" style={{ color: 'var(--va-text-secondary)' }}>
                    4. Éléments qui nuancent / neutres ({displayedAnswer.neutral_evidence?.length ?? 0})
                  </p>
                  {renderEvidenceList(displayedAnswer.neutral_evidence, '#A19DAE', 'Aucune preuve neutre.')}
                </div>

                {/* 7-10. Limites, lacunes, implications, actions */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t" style={{ borderColor: 'var(--va-border)' }}>
                  <div>
                    <p className="text-xs font-bold uppercase mb-2" style={{ color: 'var(--va-warning)' }}>Limites de l’analyse</p>
                    <ul className="space-y-1 text-xs list-disc pl-4" style={{ color: 'var(--va-text)' }}>
                      {(displayedAnswer.limitations ?? []).map((l: string, i: number) => <li key={i}>{l}</li>)}
                    </ul>
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase mb-2" style={{ color: 'var(--va-accent-text)' }}>Informations à rechercher</p>
                    <ul className="space-y-1 text-xs list-disc pl-4" style={{ color: 'var(--va-text)' }}>
                      {(displayedAnswer.missing_information ?? []).map((m: string, i: number) => <li key={i}>{m}</li>)}
                    </ul>
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase mb-2" style={{ color: 'var(--va-text-secondary)' }}>Implications stratégiques</p>
                    <ul className="space-y-1 text-xs list-disc pl-4" style={{ color: 'var(--va-text)' }}>
                      {(displayedAnswer.implications ?? []).map((im: string, i: number) => <li key={i}>{im}</li>)}
                    </ul>
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase mb-2" style={{ color: 'var(--va-success)' }}>Recommandations suggérées</p>
                    <ul className="space-y-1 text-xs list-disc pl-4" style={{ color: 'var(--va-text)' }}>
                      {(displayedAnswer.recommended_actions ?? []).map((ac: string, i: number) => <li key={i}>{ac}</li>)}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {history.length > 1 && (
              <div className="p-5" style={cardStyle}>
                <p className="text-xs font-bold uppercase mb-3" style={{ color: 'var(--va-text-muted)' }}>
                  Historique des questions analysées ({history.length})
                </p>
                <div className="space-y-2">
                  {history.map((item: any) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setLatestAnswer(item)}
                      className="w-full text-left p-3 rounded-xl transition hover:bg-violet-500/10 flex items-center justify-between gap-3"
                      style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}
                    >
                      <span className="text-xs text-white font-medium truncate">{item.question}</span>
                      <span className="text-[10px] shrink-0" style={{ color: 'var(--va-text-secondary)' }}>
                        {item.deterministic_verdict} · {item.independent_sources} src.
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Convergences */}
        {tab === 'convergences' && (
          <div className="space-y-4">
            {(crossDoc?.convergences ?? []).length === 0 ? (
              <div className="p-10 text-center text-sm" style={{ ...cardStyle, color: 'var(--va-text-muted)' }}>
                Aucune convergence multi-sources confirmée pour le moment (minimum 2 sources indépendantes requises).
              </div>
            ) : (
              crossDoc.convergences.map((c: any) => (
                <div key={c.id} className="p-5 space-y-3" style={cardStyle}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(16,185,129,0.12)', color: 'var(--va-success)' }}>
                      {c.independent_sources_count} sources indépendantes
                    </span>
                    <span className="text-[10px]" style={{ color: 'var(--va-text-muted)' }}>Axe : {c.axis_name}</span>
                  </div>
                  <h3 className="text-sm font-bold text-white">{c.hypothesis_content}</h3>
                  <p className="text-xs" style={{ color: 'var(--va-text)' }}>{c.interpretation}</p>
                  <p className="text-xs" style={{ color: 'var(--va-accent-text)' }}>Importance : {c.strategic_importance}</p>
                  {renderEvidenceList(c.supporting_evidence, '#10b981', 'Aucune preuve.')}
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 3: Contradictions */}
        {tab === 'contradictions' && (
          <div className="space-y-4">
            {(crossDoc?.contradictions ?? []).length === 0 ? (
              <div className="p-10 text-center text-sm" style={{ ...cardStyle, color: 'var(--va-text-muted)' }}>
                Aucune contradiction détectée entre les preuves vérifiées.
              </div>
            ) : (
              crossDoc.contradictions.map((c: any) => (
                <div key={c.id} className="p-5 space-y-4" style={cardStyle}>
                  <div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(239,68,68,0.12)', color: 'var(--va-danger)' }}>
                      Contradiction préservée · QCV {c.weighted_score !== null ? Number(c.weighted_score).toFixed(2) : '—'}
                    </span>
                    <h3 className="text-sm font-bold text-white mt-2">{c.hypothesis_content}</h3>
                    <p className="text-xs mt-1" style={{ color: 'var(--va-text)' }}>{c.interpretation}</p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <p className="text-[11px] font-bold mb-2" style={{ color: 'var(--va-success)' }}>
                        Favorables ({c.supporting_evidence.length} · {c.independent_support_sources} src.)
                      </p>
                      {renderEvidenceList(c.supporting_evidence, '#10b981', 'Aucune')}
                    </div>
                    <div>
                      <p className="text-[11px] font-bold mb-2" style={{ color: 'var(--va-danger)' }}>
                        Contradictoires ({c.contradicting_evidence.length} · {c.independent_contradict_sources} src.)
                      </p>
                      {renderEvidenceList(c.contradicting_evidence, '#ef4444', 'Aucune')}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 4: Weak signals & Trends */}
        {tab === 'signals' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => detectSignalsMutation.mutate()}
                disabled={detectSignalsMutation.isPending}
                className="text-xs font-semibold px-4 py-2 rounded-xl text-white"
                style={{ background: 'linear-gradient(135deg,#f59e0b,#B58DFF)' }}
              >
                {detectSignalsMutation.isPending ? 'Détection…' : 'Relancer la détection des signaux faibles'}
              </button>
            </div>
            {(crossDoc?.weak_signals ?? []).length === 0 ? (
              <div className="p-10 text-center text-sm" style={{ ...cardStyle, color: 'var(--va-text-muted)' }}>
                Aucun signal faible détecté. Enrichissez des documents puis relancez la détection.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {crossDoc.weak_signals.map((w: any) => (
                  <div key={w.id} className="p-4 space-y-2" style={cardStyle}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-white">{w.entity_name}</span>
                      <span className="text-xs font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(251,191,36,0.12)', color: 'var(--va-warning)' }}>
                        Score {w.score}
                      </span>
                    </div>
                    <p className={`text-xs ${openSignal === w.id ? '' : 'line-clamp-3'}`} style={{ color: 'var(--va-text)' }}>{w.explanation}</p>
                    <div className="grid grid-cols-4 gap-2 text-[10px] pt-2" style={{ color: 'var(--va-text-secondary)' }}>
                      <div>Nouveauté : <strong className="text-white">{w.novelty_score}</strong></div>
                      <div>Croissance : <strong className="text-white">{w.growth_score}</strong></div>
                      <div>Multi-src : <strong className="text-white">{w.source_count}</strong></div>
                      <div>Mentions : <strong className="text-white">{w.mention_count}</strong></div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOpenSignal(openSignal === w.id ? null : w.id)}
                      aria-expanded={openSignal === w.id}
                      className="text-xs font-semibold px-4 py-2 rounded-xl"
                      style={{ background: '#6D3FD9', color: '#FFFFFF' }}
                    >
                      {openSignal === w.id ? 'Masquer le détail' : 'Voir les sources et les raisons'}
                    </button>
                    {openSignal === w.id && <WeakSignalDetail projectId={projectId!} signal={w} />}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 5: Uncertainties */}
        {tab === 'uncertainties' && (
          <div className="space-y-3">
            {(crossDoc?.uncertainties ?? []).length === 0 ? (
              <div className="p-10 text-center text-sm" style={{ ...cardStyle, color: 'var(--va-text-muted)' }}>
                Aucune lacune documentaire majeure détectée sur les hypothèses actuelles.
              </div>
            ) : (
              crossDoc.uncertainties.map((u: any) => (
                <div key={u.hypothesis_id} className="p-4 flex flex-wrap items-start justify-between gap-3" style={cardStyle}>
                  <div className="max-w-2xl">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: 'rgba(165,119,255,0.12)', color: 'var(--va-accent-text)' }}>
                      {u.status} · {u.axis_name}
                    </span>
                    <h3 className="text-sm font-bold text-white mt-1.5">{u.hypothesis_content}</h3>
                    <p className="text-xs mt-1" style={{ color: 'var(--va-text)' }}>{u.missing_description}</p>
                  </div>
                  <div className="text-right text-[11px]" style={{ color: 'var(--va-text-muted)' }}>
                    <div>Preuves vérifiées : <strong className="text-white">{u.verified_evidence_count}</strong></div>
                    <div>Sources indép. : <strong className="text-white">{u.independent_sources_count}</strong></div>
                    <div>Fiabilité UNKNOWN : <strong className="text-white">{u.unknown_reliability_count}</strong></div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </Layout>
  );
}
