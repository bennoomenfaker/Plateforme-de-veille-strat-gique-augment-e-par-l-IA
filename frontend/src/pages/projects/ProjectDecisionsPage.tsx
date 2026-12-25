import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import ProjectCycleNav from '../../components/layout/ProjectCycleNav';
import api, { decisionService, formatApiError } from '../../services/api';

const REC_STATUS_CFG: Record<string, { label: string; color: string; bg: string }> = {
  PROPOSED: { label: 'Proposée', color: '#fbbf24', bg: 'rgba(251,191,36,0.12)' },
  VALIDATED: { label: 'Validée', color: '#34d399', bg: 'rgba(16,185,129,0.12)' },
  REJECTED: { label: 'Rejetée', color: '#f87171', bg: 'rgba(239,68,68,0.12)' },
  IN_PROGRESS: { label: 'En cours', color: '#60a5fa', bg: 'rgba(59,130,246,0.12)' },
  COMPLETED: { label: 'Terminée', color: '#10b981', bg: 'rgba(16,185,129,0.18)' },
};

const ACTION_STATUS_LABEL: Record<string, string> = {
  TODO: 'À faire',
  IN_PROGRESS: 'En cours',
  COMPLETED: 'Terminée',
  BLOCKED: 'Bloquée',
  CANCELLED: 'Annulée',
};

export default function ProjectDecisionsPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'recommendations' | 'plans'>('recommendations');
  const [errorMsg, setErrorMsg] = useState('');
  const [recForm, setRecForm] = useState({
    title: '',
    strategic_finding: '',
    proposed_action: '',
    priority: 'HIGH',
    time_horizon: 'Court terme',
    proposed_owner: '',
    kpi: '',
    expected_outcome: '',
    inaction_risk: '',
    source_risk_id: '',
  });
  const [planTitle, setPlanTitle] = useState('');
  const [planDesc, setPlanDesc] = useState('');
  const [itemForms, setItemForms] = useState<Record<string, { title: string; owner_name: string; due_date: string; kpi: string; recommendation_id: string }>>({});

  const { data: project } = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => api.get(`/projects/${projectId}`).then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: recommendations = [] } = useQuery({
    queryKey: ['recommendations', projectId],
    queryFn: () => decisionService.listRecommendations(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: risks = [] } = useQuery({
    queryKey: ['risks-list', projectId],
    queryFn: () => decisionService.listRisks(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: plans = [] } = useQuery({
    queryKey: ['action-plans', projectId],
    queryFn: () => decisionService.listActionPlans(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });

  const createRecMutation = useMutation({
    mutationFn: () =>
      decisionService.createRecommendation(projectId!, {
        ...recForm,
        source_risk_id: recForm.source_risk_id || undefined,
      }),
    onSuccess: () => {
      setErrorMsg('');
      setRecForm({
        title: '',
        strategic_finding: '',
        proposed_action: '',
        priority: 'HIGH',
        time_horizon: 'Court terme',
        proposed_owner: '',
        kpi: '',
        expected_outcome: '',
        inaction_risk: '',
        source_risk_id: '',
      });
      queryClient.invalidateQueries({ queryKey: ['recommendations', projectId] });
    },
    onError: (err) => setErrorMsg(formatApiError(err, 'Erreur création recommandation.')),
  });

  const recStatusMutation = useMutation({
    mutationFn: ({ recId, status }: { recId: string; status: string }) =>
      decisionService.updateRecommendationStatus(projectId!, recId, status),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['recommendations', projectId] }),
  });

  const createPlanMutation = useMutation({
    mutationFn: () =>
      decisionService.createActionPlan(projectId!, { title: planTitle, description: planDesc }),
    onSuccess: () => {
      setPlanTitle('');
      setPlanDesc('');
      queryClient.invalidateQueries({ queryKey: ['action-plans', projectId] });
    },
  });

  const addItemMutation = useMutation({
    mutationFn: ({ planId, payload }: { planId: string; payload: any }) =>
      decisionService.addActionItem(projectId!, planId, payload),
    onSuccess: (_, vars) => {
      setItemForms((prev) => ({
        ...prev,
        [vars.planId]: { title: '', owner_name: '', due_date: '', kpi: '', recommendation_id: '' },
      }));
      queryClient.invalidateQueries({ queryKey: ['action-plans', projectId] });
    },
  });

  const updateItemStatusMutation = useMutation({
    mutationFn: ({ itemId, status }: { itemId: string; status: string }) =>
      decisionService.updateActionItem(projectId!, itemId, { status }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['action-plans', projectId] }),
  });

  const cardStyle: React.CSSProperties = {
    background: '#161b27',
    border: '1px solid #1e2535',
    borderRadius: '1rem',
  };

  const inputStyle: React.CSSProperties = {
    background: '#0f1117',
    border: '1px solid #1e2535',
    color: '#fff',
    borderRadius: '0.625rem',
    padding: '0.5rem 0.75rem',
    fontSize: '0.8125rem',
    width: '100%',
    outline: 'none',
  };

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">
        <div className="mb-4">
          <p className="text-xs font-semibold uppercase tracking-widest mb-1" style={{ color: '#34d399' }}>
            Aide à la décision
          </p>
          <h1 className="text-2xl font-bold text-white">Recommandations & Plans d’action</h1>
          <p className="text-sm mt-1" style={{ color: '#6b7280' }}>
            {project?.nom} · Transformer les constats validés en décisions suivables avec KPI et responsables
          </p>
        </div>

        {projectId && <ProjectCycleNav projectId={projectId} />}

        <div className="flex gap-1 p-1 rounded-xl mb-6 w-fit" style={{ background: '#161b27', border: '1px solid #1e2535' }}>
          <button
            type="button"
            onClick={() => setTab('recommendations')}
            className="px-4 py-2 rounded-lg text-xs font-semibold"
            style={tab === 'recommendations' ? { background: 'linear-gradient(135deg,#3b82f6,#6366f1)', color: '#fff' } : { color: '#9ca3af' }}
          >
            Recommandations ({recommendations.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('plans')}
            className="px-4 py-2 rounded-lg text-xs font-semibold"
            style={tab === 'plans' ? { background: 'linear-gradient(135deg,#3b82f6,#6366f1)', color: '#fff' } : { color: '#9ca3af' }}
          >
            Plans d’action ({plans.length})
          </button>
        </div>

        {tab === 'recommendations' && (
          <div className="space-y-6">
            <div className="p-6 space-y-4" style={cardStyle}>
              <h2 className="text-sm font-bold text-white">Proposer une recommandation stratégique</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input style={inputStyle} placeholder="Intitulé de la recommandation *" value={recForm.title} onChange={(e) => setRecForm({ ...recForm, title: e.target.value })} />
                <select style={inputStyle} value={recForm.priority} onChange={(e) => setRecForm({ ...recForm, priority: e.target.value })}>
                  <option value="CRITICAL">Priorité : Critique</option>
                  <option value="HIGH">Priorité : Haute</option>
                  <option value="MEDIUM">Priorité : Moyenne</option>
                  <option value="LOW">Priorité : Faible</option>
                </select>
                <input style={inputStyle} placeholder="Constat stratégique (appuyé par preuves) *" value={recForm.strategic_finding} onChange={(e) => setRecForm({ ...recForm, strategic_finding: e.target.value })} />
                <input style={inputStyle} placeholder="Action proposée *" value={recForm.proposed_action} onChange={(e) => setRecForm({ ...recForm, proposed_action: e.target.value })} />
                <input style={inputStyle} placeholder="Indicateur KPI de suivi" value={recForm.kpi} onChange={(e) => setRecForm({ ...recForm, kpi: e.target.value })} />
                <input style={inputStyle} placeholder="Responsable proposé" value={recForm.proposed_owner} onChange={(e) => setRecForm({ ...recForm, proposed_owner: e.target.value })} />
                <select style={inputStyle} value={recForm.source_risk_id} onChange={(e) => setRecForm({ ...recForm, source_risk_id: e.target.value })}>
                  <option value="">Lier à un risque (optionnel)</option>
                  {risks.map((r: any) => (
                    <option key={r.id} value={r.id}>{r.title} ({r.criticality}/25)</option>
                  ))}
                </select>
                <input style={inputStyle} placeholder="Risque de non-action" value={recForm.inaction_risk} onChange={(e) => setRecForm({ ...recForm, inaction_risk: e.target.value })} />
              </div>
              {errorMsg && <p className="text-xs" style={{ color: '#f87171' }}>{errorMsg}</p>}
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={createRecMutation.isPending}
                  onClick={() => createRecMutation.mutate()}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white"
                  style={{ background: 'linear-gradient(135deg,#3b82f6,#6366f1)' }}
                >
                  {createRecMutation.isPending ? 'Création…' : 'Ajouter la recommandation'}
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {recommendations.length === 0 ? (
                <div className="p-10 text-center text-sm" style={{ ...cardStyle, color: '#6b7280' }}>
                  Aucune recommandation enregistrée pour ce projet.
                </div>
              ) : (
                recommendations.map((rec: any) => {
                  const cfg = REC_STATUS_CFG[rec.status] ?? REC_STATUS_CFG.PROPOSED;
                  return (
                    <div key={rec.id} className="p-5 space-y-2.5" style={cardStyle}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full" style={{ color: cfg.color, background: cfg.bg }}>
                            {cfg.label}
                          </span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ background: '#0f1117', color: '#9ca3af' }}>
                            {rec.priority}
                          </span>
                          {rec.source_risk && (
                            <span className="text-[10px]" style={{ color: '#f87171' }}>
                              Risque lié : {rec.source_risk.title} ({rec.source_risk.criticality}/25)
                            </span>
                          )}
                        </div>
                        <div className="flex gap-1.5">
                          {['VALIDATED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'].map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => recStatusMutation.mutate({ recId: rec.id, status: st })}
                              className="text-[10px] font-semibold px-2.5 py-1 rounded-lg transition hover:bg-white/10"
                              style={{ background: '#0f1117', color: '#d1d5db', border: '1px solid #1e2535' }}
                            >
                              {REC_STATUS_CFG[st]?.label ?? st}
                            </button>
                          ))}
                        </div>
                      </div>
                      <h3 className="text-sm font-bold text-white">{rec.title}</h3>
                      <p className="text-xs" style={{ color: '#d1d5db' }}><strong>Constat :</strong> {rec.strategic_finding}</p>
                      <p className="text-xs" style={{ color: '#93c5fd' }}><strong>Action :</strong> {rec.proposed_action}</p>
                      <div className="flex flex-wrap gap-4 text-[11px]" style={{ color: '#6b7280' }}>
                        {rec.proposed_owner && <span>Responsable : {rec.proposed_owner}</span>}
                        {rec.kpi && <span>KPI : {rec.kpi}</span>}
                        {rec.inaction_risk && <span>Non-action : {rec.inaction_risk}</span>}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {tab === 'plans' && (
          <div className="space-y-6">
            <div className="p-6 flex flex-wrap gap-3 items-end" style={cardStyle}>
              <div className="flex-1 min-w-48">
                <label className="block text-[11px] font-semibold mb-1" style={{ color: '#9ca3af' }}>Nouveau plan d’action</label>
                <input style={inputStyle} placeholder="Ex. Plan de réponse concurrentielle Q1" value={planTitle} onChange={(e) => setPlanTitle(e.target.value)} />
              </div>
              <div className="flex-1 min-w-48">
                <label className="block text-[11px] font-semibold mb-1" style={{ color: '#9ca3af' }}>Description</label>
                <input style={inputStyle} placeholder="Objectif opérationnel" value={planDesc} onChange={(e) => setPlanDesc(e.target.value)} />
              </div>
              <button
                type="button"
                disabled={!planTitle.trim() || createPlanMutation.isPending}
                onClick={() => createPlanMutation.mutate()}
                className="px-5 py-2 rounded-xl text-xs font-bold text-white"
                style={{ background: 'linear-gradient(135deg,#10b981,#059669)' }}
              >
                Créer le plan
              </button>
            </div>

            {plans.length === 0 ? (
              <div className="p-10 text-center text-sm" style={{ ...cardStyle, color: '#6b7280' }}>
                Aucun plan d’action créé. Créez-en un pour suivre vos actions opérationnelles.
              </div>
            ) : (
              plans.map((plan: any) => {
                const f = itemForms[plan.id] ?? { title: '', owner_name: '', due_date: '', kpi: '', recommendation_id: '' };
                const pct = plan.progress?.completion_percent ?? 0;
                return (
                  <div key={plan.id} className="p-6 space-y-4" style={cardStyle}>
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h3 className="text-base font-bold text-white">{plan.title}</h3>
                        {plan.description && <p className="text-xs mt-0.5" style={{ color: '#6b7280' }}>{plan.description}</p>}
                      </div>
                      <div className="text-right min-w-32">
                        <span className="text-xs font-bold text-white">{pct}%</span>
                        <div className="h-2 rounded-full mt-1" style={{ background: '#0f1117' }}>
                          <div className="h-2 rounded-full transition-all" style={{ width: `${pct}%`, background: '#10b981' }} />
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {(plan.items ?? []).map((it: any) => (
                        <div key={it.id} className="p-3 rounded-xl flex flex-wrap items-center justify-between gap-3" style={{ background: '#0f1117', border: '1px solid #1e2535' }}>
                          <div>
                            <p className="text-xs font-bold text-white">{it.title}</p>
                            <p className="text-[10px] mt-0.5" style={{ color: '#6b7280' }}>
                              {it.owner_name || 'Responsable non défini'}
                              {it.due_date ? ` · Échéance : ${new Date(it.due_date).toLocaleDateString('fr-FR')}` : ''}
                              {it.kpi ? ` · KPI : ${it.kpi}` : ''}
                              {it.recommendation ? ` · Reco : ${it.recommendation.title}` : ''}
                            </p>
                          </div>
                          <select
                            value={it.status}
                            onChange={(e) => updateItemStatusMutation.mutate({ itemId: it.id, status: e.target.value })}
                            className="text-[11px] px-2.5 py-1 rounded-lg text-white outline-none"
                            style={{ background: '#161b27', border: '1px solid #1e2535' }}
                          >
                            {Object.entries(ACTION_STATUS_LABEL).map(([k, lbl]) => (
                              <option key={k} value={k}>{lbl}</option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-5 gap-2 pt-3 border-t" style={{ borderColor: '#1e2535' }}>
                      <input style={inputStyle} placeholder="Nouvelle action *" value={f.title} onChange={(e) => setItemForms({ ...itemForms, [plan.id]: { ...f, title: e.target.value } })} />
                      <input style={inputStyle} placeholder="Responsable" value={f.owner_name} onChange={(e) => setItemForms({ ...itemForms, [plan.id]: { ...f, owner_name: e.target.value } })} />
                      <input style={inputStyle} type="date" value={f.due_date} onChange={(e) => setItemForms({ ...itemForms, [plan.id]: { ...f, due_date: e.target.value } })} />
                      <input style={inputStyle} placeholder="KPI" value={f.kpi} onChange={(e) => setItemForms({ ...itemForms, [plan.id]: { ...f, kpi: e.target.value } })} />
                      <button
                        type="button"
                        disabled={!f.title.trim()}
                        onClick={() => addItemMutation.mutate({ planId: plan.id, payload: f })}
                        className="rounded-lg text-xs font-bold text-white py-2"
                        style={{ background: 'linear-gradient(135deg,#3b82f6,#6366f1)' }}
                      >
                        + Ajouter action
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </Layout>
  );
}
