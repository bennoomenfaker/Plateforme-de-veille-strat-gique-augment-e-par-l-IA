import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import { decisionService, formatApiError } from '../../services/api';

const FRAMEWORKS = {
  pestel: { POLITICAL: 'Politique', ECONOMIC: 'Économique', SOCIAL: 'Social', TECHNOLOGICAL: 'Technologique', ENVIRONMENTAL: 'Environnemental', LEGAL: 'Légal' },
  porter: { RIVALRY: 'Rivalité concurrentielle', ENTRANTS: 'Nouveaux entrants', SUBSTITUTES: 'Produits de substitution', SUPPLIERS: 'Pouvoir fournisseurs', BUYERS: 'Pouvoir clients' },
  swot: { STRENGTH: 'Forces', WEAKNESS: 'Faiblesses', OPPORTUNITY: 'Opportunités', THREAT: 'Menaces' },
};
type Framework = keyof typeof FRAMEWORKS;
const card: React.CSSProperties = { background: 'var(--va-surface)', border: '1px solid var(--va-border)', color: 'var(--va-text)' };

export default function ProjectStrategicMapPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [framework, setFramework] = useState<Framework>('pestel');
  const { data, isLoading, error } = useQuery({ queryKey: ['strategic-map', projectId], queryFn: () => decisionService.getStrategicMap(projectId!).then((response) => response.data), enabled: !!projectId });
  const classify = useMutation({ mutationFn: () => decisionService.classifyStrategicMap(projectId!), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['strategic-map', projectId] }) });
  const categories = FRAMEWORKS[framework];
  const columnCount = framework === 'pestel' ? 'md:grid-cols-3' : framework === 'swot' ? 'md:grid-cols-2' : 'md:grid-cols-3';
  return <Layout><main className="max-w-6xl mx-auto p-4 sm:p-8 space-y-4"><Link to={`/projects/${projectId}`} className="text-xs" style={{ color: 'var(--va-accent-text)' }}>← Projet</Link><header className="flex flex-wrap justify-between gap-3"><div><p className="text-xs uppercase font-bold tracking-widest" style={{ color: 'var(--va-accent-text)' }}>Lecture de l’environnement</p><h1 className="text-2xl font-bold">Cartographie stratégique</h1><p className="text-sm" style={{ color: 'var(--va-text-secondary)' }}>Rattachez signaux, risques et insights aux cadres PESTEL, Porter et SWOT.</p></div><button type="button" disabled={classify.isPending} onClick={() => classify.mutate()} className="px-4 py-2 rounded-lg text-xs font-semibold text-white h-fit" style={{ background: '#6D3FD9' }}>{classify.isPending ? 'Classification IA…' : 'Classer les éléments avec l’IA'}</button></header>
    <div className="flex flex-wrap gap-2">{(['pestel', 'porter', 'swot'] as const).map((key) => <button key={key} type="button" onClick={() => setFramework(key)} className="px-4 py-2 rounded-lg text-xs font-semibold" style={{ background: framework === key ? '#6D3FD9' : 'var(--va-surface-sunken)', color: framework === key ? 'white' : 'var(--va-accent-text)' }}>{key === 'pestel' ? 'PESTEL' : key === 'porter' ? '5 forces de Porter' : 'SWOT'}</button>)}</div>
    {error && <p role="alert" style={{ color: 'var(--va-danger)' }}>{formatApiError(error, 'Cartographie indisponible.')}</p>}{classify.error && <p role="alert" style={{ color: 'var(--va-danger)' }}>{formatApiError(classify.error, 'Classification échouée.')}</p>}
    <div className={`grid grid-cols-1 ${columnCount} gap-3`}>{Object.entries(categories).map(([key, label]) => { const items = data?.[framework]?.[key] ?? []; return <section key={key} className="rounded-2xl p-4 min-h-40" style={card}><div className="flex justify-between gap-2"><h2 className="font-semibold">{label}</h2><span className="text-xs rounded-full px-2 py-0.5 h-fit" style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-accent-text)' }}>{items.length}</span></div>{isLoading ? <p className="text-xs mt-3">Chargement…</p> : items.length === 0 ? <p className="text-xs mt-3" style={{ color: 'var(--va-text-secondary)' }}>Aucun élément classé.</p> : <ul className="mt-3 space-y-2">{items.map((item: any) => <li key={item.id} className="rounded-lg p-2" style={{ background: 'var(--va-bg)' }}><p className="text-xs font-semibold">{item.object?.title ?? `${item.object_type} · ${item.object_id}`}</p><p className="text-[10px] mt-1" style={{ color: 'var(--va-text-secondary)' }}>{item.object_type} · confiance IA {Math.round(item.confidence * 100)} %</p>{item.rationale && <p className="text-[10px] mt-1">{item.rationale}</p>}</li>)}</ul>}</section>; })}</div>
    <p className="text-[11px]" style={{ color: 'var(--va-text-secondary)' }}>Les catégories sont des propositions du LLM et peuvent se chevaucher. La confiance n’est pas une probabilité calibrée; vérifiez le contexte et les sources avant d’en tirer une décision.</p>
  </main></Layout>;
}
