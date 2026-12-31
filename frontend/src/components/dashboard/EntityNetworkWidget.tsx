import { useMemo } from 'react';
import ReactFlow, { Background, Controls, MarkerType } from 'reactflow';
import type { Node, Edge } from 'reactflow';
import 'reactflow/dist/style.css';

/* ─── Entity network graph widget ─── */
export function EntityNetworkWidget({ network }: { network: any }) {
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
    <div className="rounded-2xl p-5" style={{ background: 'var(--va-surface)', border: '1px solid #D6CBFA' }}>
      <h2 className="text-xs font-bold uppercase tracking-widest" style={{ color: '#150A35' }}>Réseau de relations entre entités</h2>
      <p className="mt-2 text-sm" style={{ color: '#5F5880' }}>Pas encore assez d’entités extraites sur cette période pour calculer des cooccurrences.</p>
      <p className="mt-1 text-xs" style={{ color: '#6E6794' }}>Le réseau se remplit après l’enrichissement des documents.</p>
    </div>
  );

  return (
    <div className="rounded-2xl p-6" style={{ background: 'var(--va-surface)', border: '1px solid #D6CBFA' }}>
      <p className="text-xs font-bold uppercase tracking-widest mb-4" style={{ color: '#5F5880' }}>
        Réseau de relations entre entités
      </p>
      <p className="-mt-2 mb-3 text-xs leading-relaxed" style={{ color: '#5F5880' }}>
        Deux entités sont reliées si elles apparaissent dans le même document enrichi. Une ligne plus épaisse signifie davantage de documents partagés. Cela aide à repérer des acteurs ou sujets souvent associés; ce n’est pas une preuve de relation directe ou de causalité.
      </p>
      <div className="mb-3 flex flex-wrap gap-2 text-xs" style={{ color: '#4B2E9E' }}>
        <span className="rounded-lg px-2.5 py-1" style={{ background: 'var(--va-surface-sunken)' }}>{network.nodes.length} entités affichées</span>
        <span className="rounded-lg px-2.5 py-1" style={{ background: 'var(--va-surface-sunken)' }}>{network.edges.length} associations documentaires</span>
        <span className="rounded-lg px-2.5 py-1" style={{ background: 'var(--va-surface-sunken)' }}>Taille du nœud = fréquence d’extraction</span>
      </div>
      <div className="h-[500px] rounded-xl overflow-hidden" style={{ background: 'var(--va-border)' }}>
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
              style={{ background: 'var(--va-border)', border: '1px solid #B9AEE3' }}>
              <p className="text-xs leading-tight" style={{ color: '#4B2E9E' }}>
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
      <div className="flex flex-wrap gap-3 mt-3 text-xs" style={{ color: '#5F5880' }}>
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
