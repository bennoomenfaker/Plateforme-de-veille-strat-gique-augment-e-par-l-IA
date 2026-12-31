import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import { decisionService, formatApiError } from '../../services/api';

const card: React.CSSProperties = { background: 'var(--va-surface)', border: '1px solid var(--va-border)', color: 'var(--va-text)' };
const POSTURE: Record<string, string> = { SUPPORT: 'Soutient', OPPOSITION: 'S’oppose', NEUTRAL: 'Neutre' };

export default function ProjectTriangulationPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { data = [], isLoading, error } = useQuery({
    queryKey: ['triangulation', projectId],
    queryFn: () => decisionService.getTriangulation(projectId!).then((response) => response.data),
    enabled: !!projectId,
  });
  const detect = useMutation({
    mutationFn: () => decisionService.detectTriangulation(projectId!),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['triangulation', projectId] }),
  });
  const review = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'CONFIRMED' | 'DISMISSED' }) => decisionService.reviewContradiction(projectId!, id, status),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['triangulation', projectId] }),
  });

  return <Layout><main className="max-w-5xl mx-auto p-4 sm:p-8 space-y-4">
    <header><p className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--va-accent-text)' }}>Analyse des preuves</p><h1 className="text-2xl font-bold">Triangulation et contradictions</h1><p className="text-sm mt-1" style={{ color: 'var(--va-text-secondary)' }}>Compare des preuves d’une même hypothèse venant de domaines différents. L’IA suggère des contradictions; un analyste décide si elles sont réelles.</p></header>
    <section className="rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3" style={card}><div><strong>Détection assistée</strong><p className="text-xs mt-1" style={{ color: 'var(--va-text-secondary)' }}>Jusqu’à 50 paires par exécution. Les paires déjà examinées peuvent revenir en « à vérifier » si une nouvelle analyse les retrouve.</p></div><button type="button" disabled={detect.isPending} onClick={() => detect.mutate()} className="px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50" style={{ background: '#6D3FD9' }}>{detect.isPending ? 'Comparaison en cours…' : 'Comparer les preuves'}</button></section>
    {detect.error && <p role="alert" className="text-sm" style={{ color: 'var(--va-danger)' }}>{formatApiError(detect.error, 'La comparaison a échoué.')}</p>}
    {error && <p role="alert" className="text-sm" style={{ color: 'var(--va-danger)' }}>{formatApiError(error, 'Impossible de charger les revues.')}</p>}
    {isLoading ? <p>Chargement…</p> : data.length === 0 ? <section className="rounded-2xl p-8 text-center" style={card}><p className="font-semibold">Aucune contradiction signalée</p><p className="text-xs mt-1" style={{ color: 'var(--va-text-secondary)' }}>Lancez une comparaison après l’enrichissement de preuves issues de plusieurs domaines.</p></section> : <div className="space-y-3">{data.map((row: any) => <article key={row.id} className="rounded-2xl p-4 space-y-3" style={card}><div className="flex justify-between gap-3"><div><h2 className="font-semibold">{row.topic}</h2><p className="text-xs mt-1">Similarité sémantique estimée : {Math.round(row.similarity * 100)} % · Statut : {row.status === 'TO_REVIEW' ? 'À vérifier' : row.status === 'CONFIRMED' ? 'Confirmée par l’analyste' : 'Écartée par l’analyste'}</p></div><span className="text-xs px-2 py-1 rounded-lg h-fit" style={{ background: 'var(--va-surface-sunken)' }}>{POSTURE[row.posture_a]} / {POSTURE[row.posture_b]}</span></div><p className="text-sm">{row.explanation}</p><div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs"><blockquote className="p-3 rounded-lg" style={{ background: 'var(--va-surface-sunken)' }}><strong>Preuve A · {row.evidence_a?.independence_key ?? 'source inconnue'}</strong><p className="mt-1">{row.evidence_a?.claim}</p><p className="mt-1 italic">« {row.evidence_a?.quote} »</p></blockquote><blockquote className="p-3 rounded-lg" style={{ background: 'var(--va-surface-sunken)' }}><strong>Preuve B · {row.evidence_b?.independence_key ?? 'source inconnue'}</strong><p className="mt-1">{row.evidence_b?.claim}</p><p className="mt-1 italic">« {row.evidence_b?.quote} »</p></blockquote></div>{row.status === 'TO_REVIEW' && <div className="flex gap-2"><button type="button" disabled={review.isPending} onClick={() => review.mutate({ id: row.id, status: 'CONFIRMED' })} className="px-3 py-1.5 rounded-lg text-xs font-semibold" style={{ background: 'rgba(16,185,129,.12)', color: 'var(--va-success)' }}>Confirmer</button><button type="button" disabled={review.isPending} onClick={() => review.mutate({ id: row.id, status: 'DISMISSED' })} className="px-3 py-1.5 rounded-lg text-xs font-semibold" style={{ background: 'rgba(239,68,68,.1)', color: 'var(--va-danger)' }}>Écarter</button></div>}</article>)}</div>}
    <p className="text-xs" style={{ color: 'var(--va-text-secondary)' }}>La similarité et la posture sont produites par le modèle de langage. Une posture opposée n’établit pas à elle seule une contradiction factuelle; vérifiez les extraits et leur contexte.</p>
  </main></Layout>;
}
