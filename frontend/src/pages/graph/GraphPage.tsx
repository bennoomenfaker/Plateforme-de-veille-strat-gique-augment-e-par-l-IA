import { useState, useEffect } from 'react';
import type { CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import ReactFlow, {
  Background,
  Controls,
  MarkerType,
  Position,
} from 'reactflow';
import type { Node, Edge } from 'reactflow';
import 'reactflow/dist/style.css';
import Layout from '../../components/layout/Layout';
import api from '../../services/api';

const hypStatusColors: Record<string, string> = {
  VALIDATED: '#10b981',
  INVALIDATED: '#ef4444',
  IN_PROGRESS: '#f59e0b',
  OPEN: '#3b82f6',
};

const wrapText: CSSProperties = {
  whiteSpace: 'normal',
  overflowWrap: 'anywhere',
  wordBreak: 'break-word',
};

export default function GraphPage() {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeProjectName, setActiveProjectName] = useState<string | null>(null);
  const [noProjectFound, setNoProjectFound] = useState(false);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const projectParam = searchParams.get('projectId');
  const lastProjectId = localStorage.getItem('veilleai:lastProjectId');
  const activeProjectId = projectParam || lastProjectId;
  const scope = searchParams.get('scope') === 'all' ? 'all' : (activeProjectId ? 'project' : 'all');

  useEffect(() => {
    fetchGraphData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, scope]);

  const fetchGraphData = async () => {
    setLoading(true);
    setNoProjectFound(false);
    try {
      const { data: allProjects } = await api.get('/projects/graph');
      const projects: any[] = scope === 'project' && activeProjectId
        ? (allProjects || []).filter((p: any) => p.id === activeProjectId)
        : (allProjects || []);

      setActiveProjectName(
        scope === 'project' && projects.length > 0 ? projects[0].nom : null
      );
      setNoProjectFound(scope === 'project' && projects.length === 0);

      const allNodes: Node[] = [];
      const allEdges: Edge[] = [];

      projects.forEach((project: any, projectIndex: number) => {
        const baseX = projectIndex * 1500;
        const projectX = baseX;
        const objX = baseX + 340;
        const axeX = baseX + 720;
        const hypX = baseX + 1100;

        allNodes.push({
          id: `project-${project.id}`,
          type: 'input',
          position: { x: projectX, y: 0 },
          data: { label: project.nom, projectId: project.id },
          style: {
            ...wrapText,
            width: 280,
            background: '#1e293b',
            color: 'var(--color-text)',
            border: '2px solid #3b82f6',
            borderRadius: '8px',
            padding: '12px 16px',
            fontWeight: 600,
            fontSize: '14px',
          },
          sourcePosition: Position.Right,
        });

        // Périmètres sous le projet, pour ne pas chevaucher la colonne des axes.
        (project.perimeters || []).forEach((perim: any, idx: number) => {
          allNodes.push({
            id: `perim-${perim.id}`,
            position: { x: projectX, y: 260 + idx * 110 },
            data: {
              label: `${perim.name || perim.value} (${perim.type === 'GEOGRAPHIC' ? 'Géo' : 'Sectoriel'})`,
              projectId: project.id,
            },
            style: {
              ...wrapText,
              width: 260,
              background: perim.type === 'GEOGRAPHIC' ? '#f59e0b' : '#ec4899',
              color: 'var(--color-text)',
              border: 'none',
              borderRadius: '8px',
              padding: '10px 14px',
              fontSize: '12px',
            },
            sourcePosition: Position.Right,
            targetPosition: Position.Left,
          });
          allEdges.push({
            id: `e-proj-perim-${perim.id}`,
            source: `project-${project.id}`,
            target: `perim-${perim.id}`,
            markerEnd: { type: MarkerType.ArrowClosed, color: '#64748b' },
          });
        });

        let objY = 0;

        (project.objectives || []).forEach((obj: any) => {
          allNodes.push({
            id: `obj-${obj.id}`,
            position: { x: objX, y: objY },
            data: { label: obj.content || '(objectif sans texte)', projectId: project.id },
            style: {
              ...wrapText,
              width: 320,
              background: '#3b82f6',
              color: 'var(--color-text)',
              border: 'none',
              borderRadius: '8px',
              padding: '10px 14px',
              fontSize: '12px',
              lineHeight: 1.4,
            },
            sourcePosition: Position.Right,
            targetPosition: Position.Left,
          });

          allEdges.push({
            id: `e-proj-obj-${obj.id}`,
            source: `project-${project.id}`,
            target: `obj-${obj.id}`,
            markerEnd: { type: MarkerType.ArrowClosed, color: '#64748b' },
          });

          let axeY = objY + 80;

          (obj.axes || []).forEach((axe: any) => {
            allNodes.push({
              id: `axe-${axe.id}`,
              position: { x: axeX, y: axeY },
              data: { label: axe.name || '(axe sans nom)', projectId: project.id },
              style: {
                ...wrapText,
                width: 260,
                background: '#8b5cf6',
                color: 'var(--color-text)',
                border: 'none',
                borderRadius: '8px',
                padding: '10px 14px',
                fontSize: '12px',
              },
              sourcePosition: Position.Right,
              targetPosition: Position.Left,
            });

            allEdges.push({
              id: `e-obj-axe-${axe.id}`,
              source: `obj-${obj.id}`,
              target: `axe-${axe.id}`,
              markerEnd: { type: MarkerType.ArrowClosed, color: '#64748b' },
            });

            let hypY = axeY + 60;

            (axe.hypotheses || []).forEach((hyp: any) => {
              const color = hypStatusColors[hyp.statut] || 'var(--color-muted)';
              allNodes.push({
                id: `hyp-${hyp.id}`,
                position: { x: hypX, y: hypY },
                data: { label: hyp.content || '(hypothèse sans texte)', projectId: project.id },
                style: {
                  ...wrapText,
                  width: 320,
                  background: color,
                  color: 'var(--color-text)',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '8px 12px',
                  fontSize: '11px',
                  lineHeight: 1.4,
                },
                sourcePosition: Position.Right,
                targetPosition: Position.Left,
              });

              allEdges.push({
                id: `e-axe-hyp-${hyp.id}`,
                source: `axe-${axe.id}`,
                target: `hyp-${hyp.id}`,
                markerEnd: { type: MarkerType.ArrowClosed, color: '#64748b' },
              });

              hypY += 160;
            });

            axeY = hypY + 40;
          });

          objY = axeY + 40;
        });
      });

      setNodes(allNodes);
      setEdges(allEdges);
    } catch (err) {
      console.error('Failed to fetch graph data:', err);
      setNoProjectFound(true);
    } finally {
      setLoading(false);
    }
  };

  const showCurrentProject = () => {
    if (activeProjectId) setSearchParams({ projectId: activeProjectId });
  };

  const showAllProjects = () => setSearchParams({ scope: 'all' });

  return (
    <Layout>
      <div className="p-8">
        <div className="mb-6 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-xl font-bold text-[var(--color-text)]">
              {scope === 'project' && activeProjectName
                ? `Arborescence — ${activeProjectName}`
                : 'Arborescence des projets'}
            </h1>
            <p className="text-sm mt-1" style={{ color: 'var(--color-muted)' }}>
              Visualisation : Projet → Objectif → Axe → Hypothèse
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={showCurrentProject}
              disabled={!activeProjectId || scope === 'project'}
              className="text-xs font-semibold px-3 py-2 rounded-lg transition"
              style={scope === 'project'
                ? { background: 'rgba(59,130,246,0.18)', color: '#93c5fd', border: '1px solid rgba(59,130,246,0.3)' }
                : { background: 'var(--color-surface)', color: 'var(--color-muted)', border: '1px solid var(--color-border)' }}
            >
              Projet consulté
            </button>
            <button
              onClick={showAllProjects}
              className="text-xs font-semibold px-3 py-2 rounded-lg transition"
              style={scope === 'all'
                ? { background: 'rgba(59,130,246,0.18)', color: '#93c5fd', border: '1px solid rgba(59,130,246,0.3)' }
                : { background: 'var(--color-surface)', color: 'var(--color-muted)', border: '1px solid var(--color-border)' }}
            >
              Tous les projets
            </button>
          </div>
        </div>

        {loading ? (
          <div
            className="h-[calc(100vh-250px)] rounded-xl flex items-center justify-center"
            style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-500" />
          </div>
        ) : noProjectFound ? (
          <div
            className="h-[calc(100vh-250px)] rounded-xl flex flex-col items-center justify-center gap-3"
            style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <p className="text-sm" style={{ color: 'var(--color-muted)' }}>
              Aucune arborescence disponible pour ce projet.
            </p>
            <button
              onClick={showAllProjects}
              className="text-xs font-semibold px-3 py-2 rounded-lg"
              style={{ background: 'rgba(59,130,246,0.15)', color: '#60a5fa' }}
            >
              Voir tous les projets
            </button>
          </div>
        ) : (
          <div
            className="h-[calc(100vh-250px)] rounded-xl"
            style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <ReactFlow
              nodes={nodes}
              edges={edges}
              fitView
              attributionPosition="bottom-right"
              onNodeClick={(_, node) => {
                const [type, id] = node.id.split('-');
                if (type === 'project') navigate(`/projects/${id}`);
                else if (type === 'obj' || type === 'axe' || type === 'hyp' || type === 'perim')
                  navigate(`/projects/${node.data.projectId}`);
              }}
            >
              <Background color="#334155" gap={20} />
              <Controls />
            </ReactFlow>
          </div>
        )}

        {/* Legend */}
        <div className="flex items-center gap-6 text-sm flex-wrap mt-4">
          <div className="flex items-center gap-2">
            <div className="h-3 w-3 rounded-full" style={{ background: '#1e293b', border: '2px solid #3b82f6' }} />
            <span style={{ color: 'var(--color-muted)' }}>Projet</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-3 w-3 rounded-full bg-blue-500" />
            <span style={{ color: 'var(--color-muted)' }}>Objectif</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-3 w-3 rounded-full bg-purple-500" />
            <span style={{ color: 'var(--color-muted)' }}>Axe</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-3 w-3 rounded-full bg-emerald-500" />
            <span style={{ color: 'var(--color-muted)' }}>Hyp. validée</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-3 w-3 rounded-full bg-amber-500" />
            <span style={{ color: 'var(--color-muted)' }}>En cours</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-3 w-3 rounded-full bg-red-500" />
            <span style={{ color: 'var(--color-muted)' }}>Invalidée</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-3 w-3 rounded-full bg-amber-500" />
            <span style={{ color: 'var(--color-muted)' }}>Périmètre géo.</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-3 w-3 rounded-full bg-pink-500" />
            <span style={{ color: 'var(--color-muted)' }}>Périmètre sectoriel</span>
          </div>
        </div>
      </div>
    </Layout>
  );
}
