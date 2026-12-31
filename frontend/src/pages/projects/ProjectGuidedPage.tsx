import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import Layout from '../../components/layout/Layout';
import { insightService, formatApiError } from '../../services/api';

const VERDICT: Record<string, string> = {
  PREUVES_INSUFFISANTES: 'Preuves insuffisantes', SOUTENUE: 'Soutenue', CONTREDITE: 'Contredite', INCERTAINE: 'Incertaine',
};
const CATEGORY: Record<string, string> = {
  OPPORTUNITY: 'Opportunité', THREAT: 'Menace', RISK: 'Risque', ADVANTAGE: 'Avantage',
};
const card = { background: 'var(--va-surface)', border: '1px solid var(--va-border)', color: 'var(--va-text)' };
const primary = { background: '#6D3FD9', color: '#FFFFFF' };
const pct = (v: number) => `${Math.round(v * 100)} %`;

function Hypothesis({ projectId, h }: { projectId: string; h: any }) {
  const client = useQueryClient();
  const refresh = () => {
    client.invalidateQueries({ queryKey: ['guided', projectId] });
    client.invalidateQueries({ queryKey: ['pipeline-status', projectId] });
  };
  const analyze = useMutation({ mutationFn: () => insightService.analyzeHypothesis(projectId, h.id), onSuccess: refresh });
  const { data: bayesianHistory = [] } = useQuery({
    queryKey: ['bayesian-history', projectId, h.id],
    queryFn: () => insightService.getBayesianHistory(projectId, h.id).then((response) => response.data),
  });
  const updateBayesian = useMutation({
    mutationFn: () => insightService.updateBayesian(projectId, h.id),
    onSuccess: () => client.invalidateQueries({ queryKey: ['bayesian-history', projectId, h.id] }),
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; accept: boolean }) => insightService.decideProposal(projectId, v.id, v.accept),
    onSuccess: refresh,
  });
  const m = h.metrics;
  const error = analyze.error || decide.error;

  return (
    <article className="rounded-2xl p-5 space-y-3 text-sm" style={card}>
      <header>
        <p className="text-xs font-bold" style={{ color: '#6D3FD9' }}>{h.code}</p>
        <h2 className="text-base font-bold">{h.content}</h2>
        {h.questions.map((q: any) => <p key={q.code} className="text-xs">{q.code} : {q.question}</p>)}
      </header>

      <p>
        <strong>{VERDICT[m.verdict]}</strong> : {m.sources} source(s) indépendante(s), {m.support} pour, {m.contradict} contre
        {m.mixed ? `, ${m.mixed} partagée(s)` : ''}.
        {m.interval && ` Part des sources favorables, à 95 % : entre ${pct(m.interval.low)} et ${pct(m.interval.high)}.`}
        {m.hhi !== null && m.hhi > 0.5 && ' Attention : les preuves viennent surtout d’une même source.'}
      </p>

      <ol className="flex flex-wrap gap-2 text-xs">
        {h.chain.map((step: any) => (
          <li key={step.key} className="px-3 py-1 rounded-lg" style={{ background: step.count ? 'var(--va-accent-soft)' : 'transparent', border: '1px solid var(--va-border)' }}>
            {step.key} : {step.count}
          </li>
        ))}
      </ol>
      <section className="rounded-xl p-3 space-y-2" style={{ border: '1px solid var(--va-border)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2"><strong>Évolution bayésienne</strong><button type="button" disabled={updateBayesian.isPending || !m.evidence} onClick={() => updateBayesian.mutate()} className="px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50" style={primary}>{updateBayesian.isPending ? 'Calcul…' : 'Intégrer les nouvelles preuves'}</button></div>
        <p className="text-[11px]" style={{ color: 'var(--va-text-secondary)' }}>Probabilité indicative, initialisée à 50 %. Les vraisemblances sont des paramètres heuristiques non calibrés; ce résultat ne constitue pas une probabilité validée de vérité.</p>
        {bayesianHistory.length > 0 && <div className="h-32 w-full"><ResponsiveContainer width="100%" height="100%"><LineChart data={bayesianHistory.map((row: any, index: number) => ({ index: index + 1, probability: row.posterior }))}><XAxis dataKey="index" tick={{ fontSize: 10 }} /><YAxis domain={[0, 1]} tick={{ fontSize: 10 }} /><Tooltip formatter={(value) => `${Math.round(Number(value) * 100)} %`} /><Line type="monotone" dataKey="probability" name="P(H|preuves)" stroke="#6D3FD9" strokeWidth={2} dot /></LineChart></ResponsiveContainer></div>}
        {updateBayesian.data && <p className="text-[11px]">Dernier recalcul : {Math.round(updateBayesian.data.data.probability * 100)} % · {updateBayesian.data.data.newEvidenceCount} nouvelle(s) preuve(s).</p>}
        {updateBayesian.error && <p role="alert" className="text-xs" style={{ color: 'var(--va-danger)' }}>{formatApiError(updateBayesian.error, 'Calcul bayésien impossible.')}</p>}
      </section>
      {h.next && <p className="text-xs" style={{ color: 'var(--va-warning)' }}>Maillon manquant : {h.next}.</p>}

      {h.proposals.map((p: any) => (
        <div key={p.id} className="rounded-xl p-3 space-y-1" style={{ border: '1px solid var(--va-border)' }}>
          <p className="font-bold">{CATEGORY[p.category]} · {p.title}</p>
          <p><strong>Pourquoi :</strong> {p.why}</p>
          {p.quotes.map((q: string) => <p key={q} className="text-xs pl-2">« {q} »</p>)}
          {p.recommendation && <p><strong>Recommandation :</strong> {p.recommendation}</p>}
          {p.status === 'PROPOSED' ? (
            <div className="flex gap-2 pt-1">
              <button type="button" disabled={decide.isPending} onClick={() => decide.mutate({ id: p.id, accept: true })} className="px-4 py-2 rounded-lg font-semibold disabled:opacity-60" style={primary}>Accepter</button>
              <button type="button" disabled={decide.isPending} onClick={() => decide.mutate({ id: p.id, accept: false })} className="px-4 py-2 rounded-lg font-semibold disabled:opacity-60" style={{ border: '1px solid var(--va-border)' }}>Rejeter</button>
            </div>
          ) : (
            <p className="text-xs">{p.status === 'VALIDATED' ? 'Acceptée' : 'Rejetée'}</p>
          )}
        </div>
      ))}

      {analyze.data && (
        <p className="text-xs">{analyze.data.data.created} proposition(s) créée(s), {analyze.data.data.rejected} écartée(s) faute de preuve ou d’explication.</p>
      )}
      {error && <p role="alert" style={{ color: 'var(--va-danger)' }}>{formatApiError(error, 'Action impossible.')}</p>}
      <button type="button" disabled={analyze.isPending || !m.evidence} onClick={() => analyze.mutate()} className="px-4 py-2 rounded-lg font-semibold disabled:opacity-60" style={primary}>
        {analyze.isPending ? 'Analyse en cours…' : m.evidence ? 'Analyser avec l’IA' : 'Aucune preuve à analyser'}
      </button>
    </article>
  );
}

export default function ProjectGuidedPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const { data = [], isLoading, error } = useQuery({
    queryKey: ['guided', projectId],
    queryFn: () => insightService.getGuidedAnalysis(projectId!).then((r) => r.data),
    enabled: !!projectId,
  });
  return (
    <Layout>
      <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-4">
        <h1 className="text-2xl font-bold text-white">Analyse guidée</h1>
        {isLoading && <p>Chargement…</p>}
        {error && <p role="alert">{formatApiError(error, 'Analyse indisponible.')}</p>}
        {!isLoading && !data.length && <p>Ajoutez d’abord un objectif, un axe et une hypothèse dans le Cadrage.</p>}
        {data.map((h: any) => <Hypothesis key={h.id} projectId={projectId!} h={h} />)}
      </div>
    </Layout>
  );
}
