/**
 * États d'interface CRAAP : chargement, vide, erreur, accès refusé.
 * Composants présentationnels uniquement.
 */
export function CraapLoadingState({ label = 'Chargement des données CRAAP…' }: { label?: string }) {
  return (
    <div
      className="rounded-2xl p-10 text-center"
      style={{ background: '#161b27', border: '1px solid #1e2535' }}
      data-testid="craap-loading"
    >
      <div className="animate-pulse space-y-3 max-w-md mx-auto">
        <div className="h-3 rounded" style={{ background: '#1e2535', width: '60%', margin: '0 auto' }} />
        <div className="h-3 rounded" style={{ background: '#1e2535', width: '80%', margin: '0 auto' }} />
        <div className="h-3 rounded" style={{ background: '#1e2535', width: '45%', margin: '0 auto' }} />
      </div>
      <p className="text-xs mt-5" style={{ color: '#6b7280' }}>
        {label}
      </p>
    </div>
  );
}

export function CraapEmptyState({
  title = 'Aucune évaluation CRAAP',
  description = 'Aucun document ne correspond aux filtres sélectionnés.',
}: {
  title?: string;
  description?: string;
}) {
  return (
    <div
      className="rounded-2xl p-10 text-center"
      style={{ background: '#161b27', border: '1px solid #1e2535' }}
      data-testid="craap-empty"
    >
      <p className="text-3xl mb-3">📋</p>
      <p className="text-sm font-medium" style={{ color: '#9ca3af' }}>
        {title}
      </p>
      <p className="text-xs mt-1" style={{ color: '#4b5568' }}>
        {description}
      </p>
    </div>
  );
}

export function CraapErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      className="rounded-2xl p-10 text-center"
      style={{ background: '#161b27', border: '1px solid #1e2535' }}
      data-testid="craap-error"
    >
      <p className="text-sm font-medium mb-2" style={{ color: '#f87171' }}>
        {message}
      </p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="text-xs px-3 py-1.5 rounded-lg"
          style={{
            background: '#0f1117',
            color: '#60a5fa',
            border: '1px solid #1e2535',
          }}
        >
          Réessayer
        </button>
      )}
    </div>
  );
}

export function CraapPermissionDenied({
  role,
  action = 'valider, rejeter ou corriger une évaluation CRAAP',
}: {
  role: string | null | undefined;
  action?: string;
}) {
  const roleLabel = role ?? 'aucun rôle d’organisation / inconnu';
  return (
    <div
      className="rounded-xl px-4 py-3 text-xs"
      style={{
        background: 'rgba(239,68,68,0.08)',
        border: '1px solid rgba(239,68,68,0.25)',
        color: '#fca5a5',
      }}
      data-testid="craap-permission-denied"
    >
      Permission refusée : seuls le propriétaire du projet, un PROPRIETAIRE
      d’organisation ou un MANAGER peuvent {action}. Votre rôle actuel :{' '}
      {roleLabel}.
    </div>
  );
}
