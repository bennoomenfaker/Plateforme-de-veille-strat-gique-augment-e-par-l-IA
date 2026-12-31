import { useCriticality, ZONES } from '../../components/criticality/criticality.data';
import { ZonePill } from '../../components/criticality/criticality';
import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import api, { decisionService, formatApiError, insightService } from '../../services/api';

const LEVEL_CFG: Record<string, { label: string; bg: string; color: string; cellBg: string }> = {
  LOW: { label: 'Faible', bg: 'rgba(16,185,129,0.15)', color: 'var(--va-success)', cellBg: 'rgba(16,185,129,0.18)' },
  MODERATE: { label: 'Modéré', bg: 'rgba(251,191,36,0.15)', color: 'var(--va-warning)', cellBg: 'rgba(251,191,36,0.22)' },
  HIGH: { label: 'Élevé', bg: 'rgba(249,115,22,0.18)', color: '#9A3412', cellBg: 'rgba(249,115,22,0.26)' },
  CRITICAL: { label: 'Critique', bg: 'rgba(239,68,68,0.2)', color: 'var(--va-danger)', cellBg: 'rgba(239,68,68,0.34)' },
};

const VALIDATION_LABEL: Record<string, string> = {
  PROPOSED: 'Proposé',
  VALIDATED: 'Validé',
  REJECTED: 'Rejeté',
};

const CONFIDENCE_LABEL: Record<string, string> = {
  NON_DETERMINABLE: 'Non déterminable',
  FAIBLE: 'Faible',
  MOYENNE: 'Moyenne',
  ELEVEE: 'Élevée',
};
const AHP_LABELS: Record<string, string> = { financial: 'Financier', legal: 'Juridique', reputational: 'Réputationnel', operational: 'Opérationnel', strategic: 'Stratégique' };
const DEFAULT_WEIGHTS = { financial: 0.25, legal: 0.15, reputational: 0.2, operational: 0.2, strategic: 0.2 };

export default function ProjectRisksPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const { data: criticality } = useCriticality(projectId);
  const rankOf = (riskId: string) => {
    const z = criticality?.risks[riskId]?.zone;
    return z ? ZONES[z].rank : 0;
  };
  const queryClient = useQueryClient();

  const [selectedCell, setSelectedCell] = useState<{ p: number; i: number } | null>(null);
  const [selectedRiskId, setSelectedRiskId] = useState<string | null>(null);
  const [riskDetailTab, setRiskDetailTab] = useState<'overview' | 'amdec'>('overview');
  const [amdecDraft, setAmdecDraft] = useState({ severity: 5, occurrence: 5, detection: 5 });
  const [showForm, setShowForm] = useState(false);
  const [formError, setFormError] = useState('');
  const [weightsDraft, setWeightsDraft] = useState(DEFAULT_WEIGHTS);
  const [form, setForm] = useState({
    title: '',
    description: '',
    probability: 3,
    probability_justification: '',
    impact: 4,
    impact_dimensions: { financial: 3, legal: 3, reputational: 3, operational: 3, strategic: 3 },
    impact_justification: '',
    time_horizon: 'MEDIUM_TERM',
    consequences: '',
    preventive_measures: '',
    corrective_measures: '',
    proposed_owner: '',
    source_weak_signal_id: '',
  });

  const { data: project } = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => api.get(`/projects/${projectId}`).then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: matrix, isLoading } = useQuery({
    queryKey: ['risk-matrix', projectId],
    queryFn: () => decisionService.getRiskMatrix(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });
  const { data: ahpData } = useQuery({ queryKey: ['ahp', projectId], queryFn: () => decisionService.getAHP(projectId!).then((r) => r.data), enabled: !!projectId });
  const ahpWeights = ahpData?.weights ?? DEFAULT_WEIGHTS;
  useEffect(() => { setWeightsDraft(ahpWeights); }, [ahpData]);
  const saveWeights = useMutation({
    mutationFn: (weights: Record<string, number>) => decisionService.saveAHP(projectId!, weights),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['ahp', projectId] }),
  });

  const { data: allRisks = [] } = useQuery({
    queryKey: ['risks-list', projectId],
    queryFn: () => decisionService.listRisks(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });

  const { data: riskDetail } = useQuery({
    queryKey: ['risk-detail', projectId, selectedRiskId],
    queryFn: () => decisionService.getRiskDetail(projectId!, selectedRiskId!).then((r) => r.data),
    enabled: !!projectId && !!selectedRiskId,
  });
  useEffect(() => {
    if (riskDetail) setAmdecDraft({ severity: riskDetail.amdec_severity ?? 5, occurrence: riskDetail.amdec_occurrence ?? 5, detection: riskDetail.amdec_detection ?? 5 });
  }, [riskDetail?.id]);

  const { data: weakSignals = [] } = useQuery({
    queryKey: ['weak-signals', projectId],
    queryFn: () => insightService.getWeakSignals(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });
  const linkableWeakSignals = (weakSignals as any[]).filter(
    (s) => s.review_status !== 'REJECTED',
  );

  const createMutation = useMutation({
    mutationFn: () => decisionService.createRisk(projectId!, form),
    onSuccess: (res) => {
      setFormError('');
      setShowForm(false);
      setForm({
        title: '',
        description: '',
        probability: 3,
        probability_justification: '',
        impact: 4,
        impact_dimensions: { financial: 3, legal: 3, reputational: 3, operational: 3, strategic: 3 },
        impact_justification: '',
        time_horizon: 'MEDIUM_TERM',
        consequences: '',
        preventive_measures: '',
        corrective_measures: '',
        proposed_owner: '',
        source_weak_signal_id: '',
      });
      setSelectedRiskId(res.data?.id ?? null);
      queryClient.invalidateQueries({ queryKey: ['risk-matrix', projectId] });
      queryClient.invalidateQueries({ queryKey: ['risks-list', projectId] });
    },
    onError: (err) => setFormError(formatApiError(err, 'Erreur lors de la création du risque.')),
  });

  const validateMutation = useMutation({
    mutationFn: ({ riskId, status }: { riskId: string; status: string }) =>
      decisionService.validateRisk(projectId!, riskId, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['risk-matrix', projectId] });
      queryClient.invalidateQueries({ queryKey: ['risks-list', projectId] });
      queryClient.invalidateQueries({ queryKey: ['risk-detail', projectId, selectedRiskId] });
    },
  });
  const saveAMDEC = useMutation({
    mutationFn: ({ riskId, severity, occurrence, detection }: { riskId: string; severity: number; occurrence: number; detection: number }) => decisionService.saveAMDEC(projectId!, riskId, { severity, occurrence, detection }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['risk-detail', projectId, selectedRiskId] }); queryClient.invalidateQueries({ queryKey: ['risks-list', projectId] }); },
  });

  const cellRisks = selectedCell
    ? allRisks.filter(
        (r: any) => r.probability === selectedCell.p && r.impact === selectedCell.i,
      )
    : allRisks;

  const cardStyle: React.CSSProperties = {
    background: 'var(--va-surface)',
    border: '1px solid var(--va-border)',
    borderRadius: '1rem',
  };

  const inputStyle: React.CSSProperties = {
    background: 'var(--va-surface-sunken)',
    border: '1px solid var(--va-border)',
    color: '#fff',
    borderRadius: '0.625rem',
    padding: '0.5rem 0.75rem',
    fontSize: '0.8125rem',
    width: '100%',
    outline: 'none',
  };

  const thresholds = matrix?.thresholds ?? { lowMax: 4, moderateMax: 9, highMax: 14, criticalMax: 25 };

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest mb-1" style={{ color: 'var(--va-danger)' }}>
              Analyse des risques
            </p>
            <h1 className="text-2xl font-bold text-white">Matrice de criticité 5 × 5</h1>
            <p className="text-sm mt-1" style={{ color: 'var(--va-text-muted)' }}>
              {project?.nom} · Criticité = Probabilité × Impact (calculée exclusivement par le backend). Les opportunités restent séparées.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="text-xs font-bold px-4 py-2.5 rounded-xl text-white"
              style={{ background: 'linear-gradient(135deg,#ef4444,#dc2626)' }}
            >
              {showForm ? 'Fermer le formulaire' : '+ Ajouter un risque'}
            </button>
            <Link
              to={`/projects/${projectId}/decisions`}
              className="text-xs font-semibold px-4 py-2.5 rounded-xl"
              style={{ background: 'rgba(165,119,255,0.12)', color: 'var(--va-text-secondary)', border: '1px solid rgba(165,119,255,0.3)' }}
            >
              Recommandations & Plans →
            </Link>
          </div>
        </div>


        {/* KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-6">
          {[
            { label: 'Total risques', value: matrix?.summary?.total_risks ?? 0, color: 'var(--va-text)' },
            { label: `Critiques (${thresholds.highMax + 1}–25)`, value: matrix?.summary?.by_level?.CRITICAL ?? 0, color: 'var(--va-danger)' },
            { label: `Élevés (${thresholds.moderateMax + 1}–${thresholds.highMax})`, value: matrix?.summary?.by_level?.HIGH ?? 0, color: '#9A3412' },
            { label: `Modérés (${thresholds.lowMax + 1}–${thresholds.moderateMax})`, value: matrix?.summary?.by_level?.MODERATE ?? 0, color: 'var(--va-warning)' },
            { label: 'Opportunités (séparées)', value: matrix?.summary?.opportunities_count ?? 0, color: 'var(--va-success)' },
          ].map((k) => (
            <div key={k.label} className="p-4" style={cardStyle}>
              <p className="text-[11px]" style={{ color: 'var(--va-text-muted)' }}>{k.label}</p>
              <p className="text-2xl font-bold mt-1" style={{ color: k.color }}>{k.value}</p>
            </div>
          ))}
        </div>

        <section className="p-4 mb-6 rounded-2xl" style={cardStyle}>
          <div className="flex flex-wrap justify-between gap-2"><div><h2 className="text-sm font-bold" style={{ color: 'var(--va-text)' }}>Poids d’impact MCDA (AHP)</h2><p className="text-[11px] mt-1" style={{ color: 'var(--va-text-muted)' }}>Ajustez les priorités du projet. Les cinq poids sont normalisés à 100 %.</p></div><button type="button" disabled={saveWeights.isPending} onClick={() => { const total = Object.values(weightsDraft).reduce((sum, value) => sum + value, 0) || 1; saveWeights.mutate(Object.fromEntries(Object.entries(weightsDraft).map(([key, value]) => [key, value / total]))); }} className="px-3 py-2 rounded-lg text-xs font-semibold text-white" style={{ background: '#6D3FD9' }}>{saveWeights.isPending ? 'Enregistrement…' : 'Enregistrer les poids'}</button></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mt-3">{Object.entries(weightsDraft).map(([key, value]) => <label key={key} className="text-[11px]" style={{ color: '#3D3558' }}>{AHP_LABELS[key]} · {Math.round(value * 100)}%<input aria-label={`Poids ${AHP_LABELS[key]}`} className="block w-full" type="range" min="0" max="100" value={Math.round(value * 100)} onChange={(event) => setWeightsDraft({ ...weightsDraft, [key]: Number(event.target.value) / 100 })} /></label>)}</div>
          <p className="text-[10px] mt-2" style={{ color: 'var(--va-text-muted)' }}>CR = {Number(ahpData?.consistencyRatio ?? 0).toFixed(2)} : la matrice de comparaisons est dérivée des poids saisis et cohérente par construction. Ce CR ne mesure pas l’accord d’un comité.</p>
        </section>

        {/* Formulaire création */}
        {showForm && (
          <div className="p-6 mb-6 space-y-4" style={cardStyle}>
            <h2 className="text-base font-bold text-white">Nouveau risque stratégique</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--va-text-secondary)' }}>Intitulé *</label>
                <input style={inputStyle} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Ex. Pression tarifaire d’un nouvel entrant" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--va-text-secondary)' }}>Horizon temporel</label>
                <select style={inputStyle} value={form.time_horizon} onChange={(e) => setForm({ ...form, time_horizon: e.target.value })}>
                  <option value="SHORT_TERM">Court terme (&lt; 6 mois)</option>
                  <option value="MEDIUM_TERM">Moyen terme (6–18 mois)</option>
                  <option value="LONG_TERM">Long terme (&gt; 18 mois)</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--va-text-secondary)' }}>Description *</label>
                <textarea rows={2} style={inputStyle} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--va-text-secondary)' }}>Probabilité (1–5) *</label>
                <select style={inputStyle} value={form.probability} onChange={(e) => setForm({ ...form, probability: Number(e.target.value) })}>
                  {(matrix?.scales?.probability ?? []).map((s: any) => (
                    <option key={s.value} value={s.value}>{s.value} — {s.label} ({s.definition})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--va-text-secondary)' }}>Impact (1–5) *</label>
                <select style={inputStyle} value={form.impact} onChange={(e) => setForm({ ...form, impact: Number(e.target.value) })}>
                  {(matrix?.scales?.impact ?? []).map((s: any) => (
                    <option key={s.value} value={s.value}>{s.value} — {s.label} ({s.definition})</option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2 rounded-xl p-3" style={{ background: 'var(--va-surface-sunken)' }}>
                <p className="text-[11px] font-bold mb-2" style={{ color: 'var(--va-text)' }}>Décomposition multicritère (1–5)</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{Object.entries(form.impact_dimensions).map(([key, value]) => <label key={key} className="text-[10px]" style={{ color: 'var(--va-text-secondary)' }}>{AHP_LABELS[key]} · {value}<input className="block w-full" type="range" min="1" max="5" value={value} onChange={(event) => setForm({ ...form, impact_dimensions: { ...form.impact_dimensions, [key]: Number(event.target.value) } })} /></label>)}</div>
                <p className="text-[10px] mt-1" style={{ color: 'var(--va-text-muted)' }}>L’impact pondéré arrondi alimente P×I; le score décimal est conservé pour expliquer le calcul.</p>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--va-text-secondary)' }}>Justification de la probabilité *</label>
                <input style={inputStyle} value={form.probability_justification} onChange={(e) => setForm({ ...form, probability_justification: e.target.value })} placeholder="Faits et signaux appuyant la probabilité" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--va-text-secondary)' }}>Justification de l’impact *</label>
                <input style={inputStyle} value={form.impact_justification} onChange={(e) => setForm({ ...form, impact_justification: e.target.value })} placeholder="Conséquences stratégiques et financières attendues" />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--va-text-secondary)' }}>Mesures préventives</label>
                <input style={inputStyle} value={form.preventive_measures} onChange={(e) => setForm({ ...form, preventive_measures: e.target.value })} />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--va-text-secondary)' }}>Responsable proposé</label>
                <input style={inputStyle} value={form.proposed_owner} onChange={(e) => setForm({ ...form, proposed_owner: e.target.value })} placeholder="Rôle ou équipe (non assigné automatiquement)" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--va-text-secondary)' }}>Signal faible à l’origine (optionnel)</label>
                <select style={inputStyle} value={form.source_weak_signal_id} onChange={(e) => setForm({ ...form, source_weak_signal_id: e.target.value })}>
                  <option value="">Aucun signal lié — risque créé directement par l’analyste</option>
                  {linkableWeakSignals.map((s: any) => (
                    <option key={s.id} value={s.id}>
                      {s.entity_name} · score {Number(s.score ?? 0).toFixed(2)} · {s.review_status ?? 'PROPOSED'}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] mt-1" style={{ color: 'var(--va-text-muted)' }}>
                  Liaison explicite pour la traçabilité. Le signal ne crée jamais un risque automatiquement : P, I et leurs justifications restent requis ci-dessus.
                </p>
              </div>
            </div>
            {formError && <p className="text-xs" style={{ color: 'var(--va-danger)' }}>{formError}</p>}
            <div className="flex items-center justify-between pt-2">
              <span className="text-xs" style={{ color: 'var(--va-text-secondary)' }}>
                Criticité estimée : <strong className="text-white">{form.probability * form.impact}/25</strong> (recalculée côté serveur)
              </span>
              <button
                type="button"
                disabled={createMutation.isPending}
                onClick={() => createMutation.mutate()}
                className="px-5 py-2 rounded-xl text-xs font-bold text-white"
                style={{ background: 'var(--gradient-soft)' }}
              >
                {createMutation.isPending ? 'Enregistrement…' : 'Enregistrer le risque'}
              </button>
            </div>
          </div>
        )}

        {/* Matrice interactive 5×5 + Panneau détail */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 mb-8">
          <div className="lg:col-span-7 p-6" style={cardStyle}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-bold text-white">Grille interactive (Probabilité × Impact)</h2>
              {selectedCell && (
                <button
                  type="button"
                  onClick={() => setSelectedCell(null)}
                  className="text-[11px] px-2.5 py-1 rounded-lg"
                  style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' }}
                >
                  Filtre P{selectedCell.p}×I{selectedCell.i} ✕
                </button>
              )}
            </div>

            {isLoading ? (
              <p className="text-sm py-12 text-center" style={{ color: 'var(--va-text-muted)' }}>Chargement de la matrice…</p>
            ) : (
              <div>
                <div className="grid grid-cols-6 gap-1.5 items-stretch">
                  {[5, 4, 3, 2, 1].map((p) => (
                    <div key={`row-${p}`} className="contents">
                      <div className="flex items-center justify-center text-xs font-bold" style={{ color: 'var(--va-text-secondary)' }}>
                        P{p}
                      </div>
                      {[1, 2, 3, 4, 5].map((i) => {
                        const cell = (matrix?.cells ?? []).find(
                          (c: any) => c.probability === p && c.impact === i,
                        );
                        const level = cell?.level ?? 'LOW';
                        const cfg = LEVEL_CFG[level] ?? LEVEL_CFG.LOW;
                        const isSelected = selectedCell?.p === p && selectedCell?.i === i;
                        return (
                          <button
                            key={`${p}-${i}`}
                            type="button"
                            onClick={() => {
                              setSelectedCell(isSelected ? null : { p, i });
                              if (cell?.risks?.length > 0) setSelectedRiskId(cell.risks[0].id);
                            }}
                            className="h-16 rounded-xl flex flex-col items-center justify-center transition hover:scale-[1.03]"
                            style={{
                              background: cfg.cellBg,
                              border: isSelected ? `2px solid #ffffff` : `1px solid ${cfg.color}44`,
                            }}
                          >
                            <span className="text-[10px] font-semibold opacity-75" style={{ color: cfg.color }}>
                              {p * i}
                            </span>
                            <span className="text-lg font-extrabold text-white leading-none">
                              {cell?.count ?? 0}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                  <div />
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={`col-${i}`} className="text-center text-xs font-bold pt-1" style={{ color: 'var(--va-text-secondary)' }}>
                      I{i}
                    </div>
                  ))}
                </div>
                <p className="text-[10px] mt-4 text-center" style={{ color: 'var(--va-text-muted)' }}>
                  Cliquez sur une cellule pour filtrer les risques correspondants. Axe vertical = Probabilité (P1–P5) · Axe horizontal = Impact (I1–I5).
                </p>
              </div>
            )}
          </div>

          <div className="lg:col-span-5 p-6 space-y-4" style={cardStyle}>
            <h2 className="text-sm font-bold text-white">
              Risques {selectedCell ? `(P${selectedCell.p} × I${selectedCell.i})` : `(${cellRisks.length})`}
            </h2>
            {cellRisks.length === 0 ? (
              <p className="text-xs py-6 text-center" style={{ color: 'var(--va-text-muted)' }}>
                Aucun risque dans cette sélection.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-auto pr-1">
                {[...cellRisks]
                  .sort((a, b) => rankOf(b.id) - rankOf(a.id))
                  .map((r: any) => {
                  const cfg = LEVEL_CFG[r.level] ?? LEVEL_CFG.LOW;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setSelectedRiskId(r.id)}
                      className="w-full text-left p-3 rounded-xl transition"
                      style={{
                        background: selectedRiskId === r.id ? 'rgba(165,119,255,0.12)' : '#F1ECFF',
                        border: selectedRiskId === r.id ? '1px solid #A577FF' : '1px solid var(--va-border)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white truncate">{r.title}</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0" style={{ background: cfg.bg, color: cfg.color }}>
                          {r.criticality}/25
                        </span>
                      </div>
                      <p className="text-[10px] mt-1" style={{ color: 'var(--va-text-muted)' }}>
                        P{r.probability} × I{r.impact} · {VALIDATION_LABEL[r.validation_status] ?? r.validation_status}
                        {' · '}Confiance : {CONFIDENCE_LABEL[r.information_confidence_level] ?? 'Non déterminée'}
                      </p>
                      {criticality?.risks[r.id]?.zone && (
                        <p className="text-[10px] mt-1">
                          <ZonePill zone={criticality.risks[r.id].zone!} text={`Criticité source : ${ZONES[criticality.risks[r.id].zone!].label}`} />
                          {' '}{criticality.risks[r.id].documents.length} document(s) :{' '}
                          {criticality.risks[r.id].documents.map((d) => d.title ?? 'Sans titre').join(' ; ')}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {riskDetail && (
              <div className="pt-4 border-t space-y-2.5" style={{ borderColor: 'var(--va-border)' }}>
                <div className="flex gap-1 rounded-lg p-1 w-fit" style={{ background: 'var(--va-surface-sunken)' }}>
                  <button type="button" onClick={() => setRiskDetailTab('overview')} className="text-[10px] px-3 py-1.5 rounded-md font-semibold" style={{ background: riskDetailTab === 'overview' ? 'var(--va-surface)' : 'transparent', color: 'var(--va-text-secondary)' }}>Détail P×I</button>
                  <button type="button" onClick={() => setRiskDetailTab('amdec')} className="text-[10px] px-3 py-1.5 rounded-md font-semibold" style={{ background: riskDetailTab === 'amdec' ? 'var(--va-surface)' : 'transparent', color: 'var(--va-text-secondary)' }}>AMDEC · RPN</button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white">{riskDetail.title}</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: LEVEL_CFG[riskDetail.level]?.bg, color: LEVEL_CFG[riskDetail.level]?.color }}>
                    {LEVEL_CFG[riskDetail.level]?.label} ({riskDetail.criticality}/25)
                  </span>
                </div>
                <p className="text-[11px]" style={{ color: 'var(--va-warning)' }}>
                  <strong>Confiance informationnelle :</strong>{' '}
                  {CONFIDENCE_LABEL[riskDetail.information_confidence?.level ?? riskDetail.information_confidence_level] ?? 'Non déterminable'}
                  {riskDetail.information_confidence?.independent_source_count != null &&
                    ` · ${riskDetail.information_confidence.independent_source_count} source(s) indépendante(s)`}
                </p>
                {(riskDetail.information_confidence?.rationale || riskDetail.information_confidence_rationale) && (
                  <p className="text-[10px]" style={{ color: 'var(--va-text-muted)' }}>
                    {riskDetail.information_confidence?.rationale ?? riskDetail.information_confidence_rationale}
                  </p>
                )}
                <p className="text-xs" style={{ color: 'var(--va-text)' }}>{riskDetail.description}</p>
                <p className="text-[11px]" style={{ color: 'var(--va-text-secondary)' }}>
                  <strong>P{riskDetail.probability} :</strong> {riskDetail.probability_justification}
                </p>
                <p className="text-[11px]" style={{ color: 'var(--va-text-secondary)' }}>
                  <strong>I{riskDetail.impact} :</strong> {riskDetail.impact_justification}
                </p>
                {riskDetailTab === 'amdec' && <section className="rounded-xl p-3 space-y-2" style={{ background: 'var(--va-surface-sunken)' }}>
                  <p className="text-xs font-bold" style={{ color: 'var(--va-text)' }}>Analyse AMDEC · RPN = Gravité × Occurrence × Difficulté de détection</p>
                  <p className="text-[10px]" style={{ color: 'var(--va-text-muted)' }}>Échelles de 1 à 10; une détection difficile reçoit une note élevée. RPN complète la matrice P×I sans la remplacer.</p>
                  {Object.entries({ severity: 'Gravité', occurrence: 'Occurrence', detection: 'Difficulté de détection' }).map(([key, label]) => <label key={key} className="block text-[10px]" style={{ color: 'var(--va-text-secondary)' }}>{label} · {amdecDraft[key as keyof typeof amdecDraft]}<input className="block w-full" type="range" min="1" max="10" value={amdecDraft[key as keyof typeof amdecDraft]} onChange={(event) => setAmdecDraft({ ...amdecDraft, [key]: Number(event.target.value) })} /></label>)}
                  <p className="text-sm font-bold" style={{ color: 'var(--va-text)' }}>RPN calculé : {amdecDraft.severity * amdecDraft.occurrence * amdecDraft.detection} / 1000 {riskDetail.amdec_rpn != null && `(enregistré ${riskDetail.amdec_rpn})`}</p>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]" style={{ color: 'var(--va-text-muted)' }}>{(['severity', 'occurrence', 'detection'] as const).flatMap((key) => [-1, 1].map((delta) => { const next = { ...amdecDraft, [key]: Math.max(1, Math.min(10, amdecDraft[key] + delta)) }; const nextRpn = next.severity * next.occurrence * next.detection; const base = amdecDraft.severity * amdecDraft.occurrence * amdecDraft.detection; return <p key={`${key}-${delta}`}>{AHP_LABELS[key] ?? ({ severity: 'Gravité', occurrence: 'Occurrence', detection: 'Détection' } as any)[key]} {delta > 0 ? '+1' : '−1'} → {nextRpn} ({base ? Math.round((nextRpn - base) / base * 100) : 0} %)</p>; }))}</div>
                  <button type="button" disabled={saveAMDEC.isPending} onClick={() => saveAMDEC.mutate({ riskId: riskDetail.id, ...amdecDraft })} className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-50" style={{ background: '#6D3FD9' }}>{saveAMDEC.isPending ? 'Enregistrement…' : 'Enregistrer le RPN'}</button>
                  {saveAMDEC.error && <p role="alert" className="text-[10px]" style={{ color: 'var(--va-danger)' }}>{formatApiError(saveAMDEC.error, 'Enregistrement AMDEC impossible.')}</p>}
                </section>}
                {riskDetail.sourceWeakSignal && (
                  <div className="p-3 rounded-lg" style={{ background: 'rgba(165,119,255,0.08)', border: '1px solid rgba(165,119,255,0.25)' }}>
                    <p className="text-[11px] font-bold" style={{ color: 'var(--va-text-secondary)' }}>
                      Signal faible à l’origine : {riskDetail.sourceWeakSignal.entity_name}
                      <span style={{ color: 'var(--va-text-muted)' }}> · score {Number(riskDetail.sourceWeakSignal.score ?? 0).toFixed(2)} · {riskDetail.sourceWeakSignal.review_status ?? 'PROPOSED'}</span>
                    </p>
                    {riskDetail.sourceWeakSignal.explanation && (
                      <p className="text-[11px] mt-1" style={{ color: 'var(--va-text)' }}>{riskDetail.sourceWeakSignal.explanation}</p>
                    )}
                    <p className="text-[10px] mt-1" style={{ color: 'var(--va-text-muted)' }}>
                      {riskDetail.sourceWeakSignal.documents?.length ?? 0} document(s) source(s) lié(s) au signal
                    </p>
                  </div>
                )}
                {riskDetail.preventive_measures && (
                  <p className="text-[11px]" style={{ color: 'var(--va-accent-text)' }}>
                    <strong>Préventif :</strong> {riskDetail.preventive_measures}
                  </p>
                )}
                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => validateMutation.mutate({ riskId: riskDetail.id, status: 'VALIDATED' })}
                    className="flex-1 text-[11px] font-bold py-1.5 rounded-lg"
                    style={{ background: 'rgba(16,185,129,0.15)', color: 'var(--va-success)', border: '1px solid rgba(16,185,129,0.3)' }}
                  >
                    Valider
                  </button>
                  <button
                    type="button"
                    onClick={() => validateMutation.mutate({ riskId: riskDetail.id, status: 'REJECTED' })}
                    className="flex-1 text-[11px] font-bold py-1.5 rounded-lg"
                    style={{ background: 'rgba(239,68,68,0.12)', color: 'var(--va-danger)', border: '1px solid rgba(239,68,68,0.3)' }}
                  >
                    Rejeter
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Opportunités (séparées des risques) */}
        <div className="p-6" style={cardStyle}>
          <h2 className="text-sm font-bold text-white mb-1">
            Opportunités identifiées (traitées séparément des risques)
          </h2>
          <p className="text-xs mb-4" style={{ color: 'var(--va-text-muted)' }}>
            Conformément à la méthodologie VeilleAI, une opportunité n’est jamais convertie automatiquement en risque.
          </p>
          {(matrix?.opportunities_separate ?? []).length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucune opportunité stratégique persistée pour ce projet.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {matrix.opportunities_separate.map((o: any) => (
                <div key={o.id} className="p-3 rounded-xl" style={{ background: 'var(--va-surface-sunken)', border: '1px solid rgba(16,185,129,0.25)' }}>
                  <p className="text-xs font-bold" style={{ color: 'var(--va-success)' }}>{o.title}</p>
                  <p className="text-xs mt-1" style={{ color: 'var(--va-text)' }}>{o.description}</p>
                  <p className="text-[10px] mt-1.5" style={{ color: 'var(--va-text-muted)' }}>
                    {o.evidence_count} preuve(s) · Statut : {o.status ?? 'PROPOSED'} ·{' '}
                    {o.status === 'VALIDATED' ? 'Opportunité identifiée' : o.status === 'REJECTED' ? 'Écartée' : 'Hypothèse d’opportunité'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Lot 5 (étape G) : Menaces (séparées des risques P×I) */}
        <div className="p-6" style={cardStyle}>
          <h2 className="text-sm font-bold text-white mb-1">
            Menaces identifiées (traitées séparément des risques)
          </h2>
          <p className="text-xs mb-4" style={{ color: 'var(--va-text-muted)' }}>
            Une même évolution peut présenter une opportunité et une menace simultanément selon les hypothèses
            concernées. Les menaces ne reçoivent pas de criticité P×I : seuls les risques identifiés et
            justifiés entrent dans la matrice ci-dessus.
          </p>
          {(matrix?.threats_separate ?? []).length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Aucune menace stratégique persistée pour ce projet.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {matrix.threats_separate.map((t: any) => (
                <div key={t.id} className="p-3 rounded-xl" style={{ background: 'var(--va-surface-sunken)', border: '1px solid rgba(248,113,113,0.25)' }}>
                  <p className="text-xs font-bold" style={{ color: 'var(--va-danger)' }}>{t.title}</p>
                  <p className="text-xs mt-1" style={{ color: 'var(--va-text)' }}>{t.description}</p>
                  <p className="text-[10px] mt-1.5" style={{ color: 'var(--va-text-muted)' }}>
                    {t.evidence_count} preuve(s) · Statut : {t.status ?? 'PROPOSED'} ·{' '}
                    {t.status === 'VALIDATED' ? 'Menace identifiée' : t.status === 'REJECTED' ? 'Écartée' : 'Hypothèse de menace'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
