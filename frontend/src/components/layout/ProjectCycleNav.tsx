import { Link, useLocation } from 'react-router-dom';

interface ProjectCycleNavProps {
  projectId: string;
}

const STEPS = [
  { key: 'cadrage', label: '1. Cadrage', path: (id: string) => `/projects/${id}` },
  { key: 'raw', label: '2. Collecte', path: (id: string) => `/projects/${id}/raw-items` },
  { key: 'processed', label: '3. Traitement', path: (id: string) => `/projects/${id}/processed` },
  { key: 'qualifications', label: '4. Qualification', path: (id: string) => `/projects/${id}/qualifications` },
  { key: 'craap', label: '5. CRAAP', path: (id: string) => `/projects/${id}/craap` },
  { key: 'enriched', label: '6. Enrichissement', path: (id: string) => `/projects/${id}/enriched` },
  { key: 'synthesis', label: '7. Croisement & Q&A', path: (id: string) => `/projects/${id}/synthesis` },
  { key: 'risks', label: '8. Risques 5×5', path: (id: string) => `/projects/${id}/risks` },
  { key: 'decisions', label: '9. Décisions', path: (id: string) => `/projects/${id}/decisions` },
  { key: 'validation', label: '10. Validation', path: (id: string) => `/projects/${id}/validation` },
  { key: 'insights', label: '11. Dashboard & Rapports', path: (id: string) => `/projects/${id}/insights` },
];

export default function ProjectCycleNav({ projectId }: ProjectCycleNavProps) {
  const location = useLocation();
  const pathname = location.pathname;

  return (
    <div
      className="mb-6 p-1.5 rounded-2xl overflow-x-auto"
      style={{ background: '#161b27', border: '1px solid #1e2535' }}
      role="navigation"
      aria-label="Cycle de veille stratégique"
    >
      <div className="flex items-center gap-1 min-w-max">
        {STEPS.map((step) => {
          const target = step.path(projectId);
          const active =
            step.key === 'cadrage'
              ? pathname === target
              : pathname === target || pathname.startsWith(`${target}/`);
          return (
            <Link
              key={step.key}
              to={target}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all"
              style={
                active
                  ? {
                      background: 'linear-gradient(135deg,#3b82f6,#6366f1)',
                      color: '#ffffff',
                      boxShadow: '0 2px 8px rgba(59,130,246,0.28)',
                    }
                  : {
                      color: '#9ca3af',
                    }
              }
            >
              {step.label}
            </Link>
          );
        })}
        <span className="mx-1 h-5 w-px" style={{ background: '#2a3447' }} aria-hidden="true" />
        <Link
          to={`/projects/${projectId}/workflow`}
          aria-current={pathname === `/projects/${projectId}/workflow` ? 'page' : undefined}
          className="px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all"
          style={pathname === `/projects/${projectId}/workflow`
            ? { background: 'rgba(96,165,250,0.12)', color: '#93c5fd' }
            : { color: '#93c5fd' }}
        >
          Comprendre le cycle
        </Link>
      </div>
    </div>
  );
}
