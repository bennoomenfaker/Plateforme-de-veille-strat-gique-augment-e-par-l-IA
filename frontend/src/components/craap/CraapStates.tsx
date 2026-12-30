/**
 * États d'interface CRAAP : chargement, vide, erreur, accès refusé.
 * Composants présentationnels uniquement.
 */
export function CraapLoadingState({ label = 'Chargement des données CRAAP…' }: { label?: string }) {
  return (
    <div
      className="rounded-2xl p-10 text-center"
      style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}
      data-testid="craap-loading"
    >
      <div className="animate-pulse space-y-3 max-w-md mx-auto">
        <div className="h-3 rounded" style={{ background: '#D6CBFA', width: '60%', margin: '0 auto' }} />
        <div className="h-3 rounded" style={{ background: '#D6CBFA', width: '80%', margin: '0 auto' }} />
        <div className="h-3 rounded" style={{ background: '#D6CBFA', width: '45%', margin: '0 auto' }} />
      </div>
      <p className="text-xs mt-5" style={{ color: '#5F5880' }}>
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
      style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}
      data-testid="craap-empty"
    >
      <p className="text-3xl mb-3">📋</p>
      <p className="text-sm font-medium" style={{ color: '#4B2E9E' }}>
        {title}
      </p>
      <p className="text-xs mt-1" style={{ color: '#6E6794' }}>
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
      style={{ background: '#FFFFFF', border: '1px solid #D6CBFA' }}
      data-testid="craap-error"
    >
      <p className="text-sm font-medium mb-2" style={{ color: '#B91C1C' }}>
        {message}
      </p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="text-xs px-3 py-1.5 rounded-lg"
          style={{
            background: '#F1ECFF',
            color: '#4B2E9E',
            border: '1px solid #D6CBFA',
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
        color: '#B91C1C',
      }}
      data-testid="craap-permission-denied"
    >
      Permission refusée : seuls le propriétaire du projet, un PROPRIETAIRE
      d’organisation ou un MANAGER peuvent {action}. Votre rôle actuel :{' '}
      {roleLabel}.
    </div>
  );
}
