import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import { decisionService, formatApiError } from '../../services/api';

type ValidationDomain = 'QUALIFICATION' | 'CRAAP' | 'RISK';

interface ValidationEvent {
  id: string;
  domain: ValidationDomain;
  item_id: string;
  action: string;
  note: string | null;
  created_at: string;
}

interface ValidationHistory {
  limit: number;
  events: ValidationEvent[];
  sources: Record<ValidationDomain, number>;
  not_covered: string[];
}

const domainLabels: Record<ValidationDomain, string> = {
  QUALIFICATION: 'Qualification humaine',
  CRAAP: 'Évaluation CRAAP',
  RISK: 'Risque stratégique',
};

const actionLabels: Record<string, string> = {
  APPROVED: 'Approuvé',
  REJECTED: 'Rejeté',
  VALIDATED: 'Validé',
  CORRECTED: 'Corrigé',
  PROPOSED: 'Proposé',
  OPEN: 'Ouvert',
  IN_PROGRESS: 'En cours',
  COMPLETED: 'Terminé',
};

const panelStyle: React.CSSProperties = {
  background: 'var(--va-surface)',
  border: '1px solid var(--va-border)',
  borderRadius: '1rem',
};

function displayDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function ProjectValidationPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const history = useQuery({
    queryKey: ['validation-history', projectId],
    queryFn: () =>
      decisionService
        .getValidationHistory(projectId!)
        .then((response) => response.data as ValidationHistory),
    enabled: !!projectId,
  });

  const modules = [
    {
      title: 'Qualifications REVIEW',
      description: 'Décisions humaines append-only, distinctes du verdict automatique.',
      href: `/projects/${projectId}/review`,
      count: history.data?.sources.QUALIFICATION,
    },
    {
      title: 'Évaluations CRAAP',
      description: 'Validation, rejet, correction et historique des évaluations de contenu.',
      href: `/projects/${projectId}/craap`,
      count: history.data?.sources.CRAAP,
    },
    {
      title: 'Risques P × I',
      description: 'Historique des changements de probabilité, impact et statut.',
      href: `/projects/${projectId}/risks`,
      count: history.data?.sources.RISK,
    },
    {
      title: 'Recommandations',
      description: 'Statut courant et décision du valideur; aucun journal de transitions dédié.',
      href: `/projects/${projectId}/decisions`,
      count: undefined,
    },
  ];

  return (
    <Layout>
      <main className="p-4 sm:p-8 max-w-6xl mx-auto">
        <header className="mb-5">
          <p className="text-xs font-semibold uppercase tracking-widest mb-1" style={{ color: 'var(--va-text-secondary)' }}>
            Gouvernance des décisions
          </p>
          <h1 className="text-2xl font-bold text-white">Validation transversale</h1>
          <p className="text-sm mt-2" style={{ color: 'var(--va-text-secondary)' }}>
            Journaux humains disponibles pour ce projet. Les décisions automatiques et les validations humaines restent séparées.
          </p>
        </header>


        <section className="grid gap-3 sm:grid-cols-2 mb-6" aria-label="Modules de validation">
          {modules.map((module) => (
            <Link key={module.title} to={module.href} className="p-4 block" style={panelStyle}>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-sm font-bold text-white">{module.title}</h2>
                  <p className="text-xs mt-2" style={{ color: 'var(--va-text-secondary)' }}>{module.description}</p>
                </div>
                {module.count !== undefined && (
                  <span className="text-xs px-2 py-1 rounded-lg" style={{ background: 'var(--va-surface-sunken)', color: 'var(--va-accent-text)' }}>
                    {module.count} événement(s)
                  </span>
                )}
              </div>
              <span className="block text-xs mt-3 font-semibold" style={{ color: 'var(--va-text-secondary)' }}>Ouvrir le module →</span>
            </Link>
          ))}
        </section>

        {history.isLoading && <p className="text-sm" style={{ color: 'var(--va-text-secondary)' }}>Chargement de l’historique…</p>}
        {history.isError && (
          <div className="p-4 mb-4 text-sm" role="alert" style={{ ...panelStyle, color: 'var(--va-danger)' }}>
            {formatApiError(history.error, 'Impossible de charger l’historique de validation.')}
          </div>
        )}

        {history.data && (
          <>
            {history.data.not_covered.length > 0 && (
              <aside className="p-4 mb-5 text-xs" style={{ ...panelStyle, color: 'var(--va-warning)' }}>
                <strong className="block mb-1">Limites de l’historique transversal</strong>
                <p>{history.data.not_covered.join(' ')}</p>
              </aside>
            )}
            <section className="p-5" style={panelStyle} aria-labelledby="validation-history-title">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h2 id="validation-history-title" className="text-base font-bold text-white">Événements récents</h2>
                <span className="text-[11px]" style={{ color: 'var(--va-text-muted)' }}>Maximum {history.data.limit} par domaine</span>
              </div>
              {history.data.events.length === 0 ? (
                <p className="text-sm" style={{ color: 'var(--va-text-secondary)' }}>Aucun événement historisé dans ces modules pour ce projet.</p>
              ) : (
                <ol className="divide-y" style={{ borderColor: '#252d3d' }}>
                  {history.data.events.map((event) => (
                    <li key={`${event.domain}:${event.id}`} className="py-3 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-white">
                          {domainLabels[event.domain]} · {actionLabels[event.action] ?? event.action}
                        </p>
                        <p className="text-[11px] mt-1" style={{ color: 'var(--va-text-muted)' }}>
                          Référence : <code>{event.item_id}</code>
                        </p>
                        {event.note && <p className="text-xs mt-1" style={{ color: 'var(--va-text-secondary)' }}>{event.note}</p>}
                      </div>
                      <time className="text-[11px] whitespace-nowrap" dateTime={event.created_at} style={{ color: 'var(--va-text-muted)' }}>
                        {displayDate(event.created_at)}
                      </time>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </>
        )}
      </main>
    </Layout>
  );
}
