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

/* Palette Crystal Violet (brief UI/UX) : les nœuds du cadrage suivent un
   dégradé violet maîtrisé (Projet Deep Violet → Objectif Lavender → Axe
   Soft Lavender), les hypothèses gardent une couleur sémantique de statut
   lisible, et les périmètres restent distinguables (géo ambre / sectoriel
   rose). Les fonds de page utilisent les tokens --va-* pour suivre le
   thème clair/sombre sans hex codé en dur. */
const COLORS = {
  projectBg: '#6D3FD9',
  projectBorder: '#A577FF',
  objectiveBg: '#A577FF',
  axeBg: '#B58DFF',
  geographicBg: '#f59e0b',
  sectoralBg: '#ec4899',
  edge: '#A19DAE',
  hypOpen: '#A577FF',
  hypValidated: '#10b981',
  hypInvalidated: '#ef4444',
  hypInProgress: '#f59e0b',
} as const;

const hypStatusColors: Record<string, string> = {
  VALIDATED: COLORS.hypValidated,
  INVALIDATED: COLORS.hypInvalidated,
  IN_PROGRESS: COLORS.hypInProgress,
  OPEN: COLORS.hypOpen,
};

const wrapText: CSSProperties = {
  whiteSpace: 'normal',
  overflowWrap: 'anywhere',
  wordBreak: 'break-word',
};

const nodeBase: CSSProperties = {
  ...wrapText,
  color: 'white',
  borderRadius: '12px',
  boxShadow: '0 6px 18px rgba(214,203,250,0.45)',
  lineHeight: 1.4,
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
            ...nodeBase,
            width: 280,
            background: COLORS.projectBg,
            border: `2px solid ${COLORS.projectBorder}`,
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
              ...nodeBase,
              width: 260,
              background: perim.type === 'GEOGRAPHIC' ? COLORS.geographicBg : COLORS.sectoralBg,
              border: 'none',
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
            markerEnd: { type: MarkerType.ArrowClosed, color: COLORS.edge },
            style: { stroke: COLORS.edge },
          });
        });

        let objY = 0;

        (project.objectives || []).forEach((obj: any) => {
          allNodes.push({
            id: `obj-${obj.id}`,
            position: { x: objX, y: objY },
            data: { label: obj.content || '(objectif sans texte)', projectId: project.id },
            style: {
              ...nodeBase,
              width: 320,
              background: COLORS.objectiveBg,
              border: 'none',
              padding: '10px 14px',
              fontSize: '12px',
            },
            sourcePosition: Position.Right,
            targetPosition: Position.Left,
          });

          allEdges.push({
            id: `e-proj-obj-${obj.id}`,
            source: `project-${project.id}`,
            target: `obj-${obj.id}`,
            markerEnd: { type: MarkerType.ArrowClosed, color: COLORS.edge },
            style: { stroke: COLORS.edge },
          });

          let axeY = objY + 80;

          (obj.axes || []).forEach((axe: any) => {
            allNodes.push({
              id: `axe-${axe.id}`,
              position: { x: axeX, y: axeY },
              data: { label: axe.name || '(axe sans nom)', projectId: project.id },
              style: {
                ...nodeBase,
                width: 260,
                background: COLORS.axeBg,
                border: 'none',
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
              markerEnd: { type: MarkerType.ArrowClosed, color: COLORS.edge },
              style: { stroke: COLORS.edge },
            });

            let hypY = axeY + 60;

            (axe.hypotheses || []).forEach((hyp: any) => {
              const color = hypStatusColors[hyp.statut] || COLORS.edge;
              allNodes.push({
                id: `hyp-${hyp.id}`,
                position: { x: hypX, y: hypY },
                data: { label: hyp.content || '(hypothèse sans texte)', projectId: project.id },
                style: {
                  ...nodeBase,
                  width: 320,
                  background: color,
                  border: 'none',
                  padding: '8px 12px',
                  fontSize: '11px',
                },
                sourcePosition: Position.Right,
                targetPosition: Position.Left,
              });

              allEdges.push({
                id: `e-axe-hyp-${hyp.id}`,
                source: `axe-${axe.id}`,
                target: `hyp-${hyp.id}`,
                markerEnd: { type: MarkerType.ArrowClosed, color: COLORS.edge },
                style: { stroke: COLORS.edge },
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

  const scopeBtnStyle = (active: boolean): CSSProperties =>
    active
      ? { background: 'var(--va-accent-soft)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-accent)' }
      : { background: 'var(--va-surface)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' };

  const canvasStyle: CSSProperties = {
    background: 'var(--va-surface)',
    border: '1px solid var(--va-border)',
    borderRadius: 'var(--va-radius-card)',
    boxShadow: 'var(--va-shadow-card)',
  };

  const legend: { label: string; bg: string; border?: string }[] = [
    { label: 'Projet', bg: COLORS.projectBg, border: `2px solid ${COLORS.projectBorder}` },
    { label: 'Objectif', bg: COLORS.objectiveBg },
    { label: 'Axe', bg: COLORS.axeBg },
    { label: 'Hypothèse ouverte', bg: COLORS.hypOpen },
    { label: 'Hyp. validée', bg: COLORS.hypValidated },
    { label: 'En cours', bg: COLORS.hypInProgress },
    { label: 'Invalidée', bg: COLORS.hypInvalidated },
    { label: 'Périmètre géo.', bg: COLORS.geographicBg },
    { label: 'Périmètre sectoriel', bg: COLORS.sectoralBg },
  ];

  return (
    <Layout>
      <div className="p-4 sm:p-8">
        <div className="mb-6 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest mb-1" style={{ color: 'var(--va-accent)' }}>
              Cadrage — visualisation
            </p>
            <h1 className="text-xl font-bold" style={{ color: 'var(--va-text)' }}>
              {scope === 'project' && activeProjectName
                ? `Arborescence — ${activeProjectName}`
                : 'Arborescence des projets'}
            </h1>
            <p className="text-sm mt-1" style={{ color: 'var(--va-text-muted)' }}>
              Carte du cadrage : Projet → Objectif → Axe → Hypothèse, avec les périmètres. Cliquez sur un élément pour ouvrir son projet.
            </p>
          </div>
          <div className="flex gap-2" role="group" aria-label="Périmètre d'affichage du graphe">
            <button
              onClick={showCurrentProject}
              disabled={!activeProjectId || scope === 'project'}
              aria-pressed={scope === 'project'}
              className="text-xs font-semibold px-3 py-2 rounded-lg transition disabled:opacity-50"
              style={scopeBtnStyle(scope === 'project')}
            >
              Projet consulté
            </button>
            <button
              onClick={showAllProjects}
              aria-pressed={scope === 'all'}
              className="text-xs font-semibold px-3 py-2 rounded-lg transition"
              style={scopeBtnStyle(scope === 'all')}
            >
              Tous les projets
            </button>
          </div>
        </div>

        <div className="mb-4 grid gap-3 sm:grid-cols-3" aria-label="Résumé du graphe">
          {[
            ['Éléments du cadrage', nodes.length, 'Projets, objectifs, axes, hypothèses et périmètres'],
            ['Relations', edges.length, 'Liens enregistrés dans le cadrage'],
            ['Utilité', 'Repérer', 'Objectifs et hypothèses mal reliés'],
          ].map(([label, value, hint]) => (
            <div key={String(label)} className="rounded-xl px-4 py-3" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
              <p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--va-text-muted)' }}>{label}</p>
              <p className="mt-1 text-lg font-bold" style={{ color: 'var(--va-text)' }}>{value}</p>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--va-text-secondary)' }}>{hint}</p>
            </div>
          ))}
        </div>

        {loading ? (
          <div
            className="h-[calc(100vh-250px)] rounded-xl flex items-center justify-center"
            style={canvasStyle}
            role="status"
            aria-label="Chargement du graphe"
          >
            <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-[var(--va-accent)]" />
          </div>
        ) : noProjectFound ? (
          <div
            className="h-[calc(100vh-250px)] rounded-xl flex flex-col items-center justify-center gap-3 px-6 text-center"
            style={canvasStyle}
          >
            <p className="text-sm" style={{ color: 'var(--va-text-secondary)' }}>
              Aucune arborescence disponible pour ce projet.
            </p>
            <button
              onClick={showAllProjects}
              className="text-xs font-semibold px-3 py-2 rounded-lg"
              style={{ background: 'var(--va-accent-soft)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border)' }}
            >
              Voir tous les projets
            </button>
          </div>
        ) : (
          <div
            className="h-[calc(100vh-250px)] rounded-xl overflow-hidden"
            style={canvasStyle}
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
              <Background color="#6E6794" gap={20} />
              <Controls />
            </ReactFlow>
          </div>
        )}

        {/* Legend */}
        <div
          className="flex items-center gap-x-6 gap-y-2 text-sm flex-wrap mt-4 rounded-xl px-4 py-3"
          style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}
          aria-label="Légende du graphe"
        >
          {legend.map(item => (
            <div key={item.label} className="flex items-center gap-2">
              <div className="h-3 w-3 rounded-full shrink-0" style={{ background: item.bg, border: item.border }} />
              <span style={{ color: 'var(--va-text-secondary)' }}>{item.label}</span>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs leading-relaxed" style={{ color: 'var(--va-text-muted)' }}>
          Cette carte représente les liens enregistrés dans le cadrage. Elle ne montre pas les relations entre entités extraites des articles : celles-ci sont dans le tableau de bord et représentent des cooccurrences documentaires.
        </p>
      </div>
    </Layout>
  );
}
