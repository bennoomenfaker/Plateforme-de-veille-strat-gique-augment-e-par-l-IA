import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api, { connectedAccountsService, formatApiError } from '../../services/api';

type PlanSource = { id: string; source_label?: string; source_type?: string };
type ConnectedAccount = {
  id: string;
  provider: string;
  label: string;
  is_active: boolean;
  last_ingestion_at: string | null;
  ingestion_count: number;
};

const CARD: React.CSSProperties = {
  background: 'var(--va-surface)',
  border: '1px solid var(--va-border)',
  borderRadius: '1rem',
};

export default function N8nIntegrationPanel({
  planId,
  sources,
}: {
  planId: string;
  sources: PlanSource[];
}) {
  const client = useQueryClient();
  const [label, setLabel] = useState('n8n — collecte');
  const [sourceId, setSourceId] = useState(sources[0]?.id ?? '');
  const [oneTimeToken, setOneTimeToken] = useState('');
  const [message, setMessage] = useState('');
  const accountsQuery = useQuery({
    queryKey: ['connected-accounts'],
    queryFn: () => connectedAccountsService.list().then((response) => response.data as ConnectedAccount[]),
  });
  const n8nAccounts = useMemo(
    () => (accountsQuery.data ?? []).filter((account) => account.provider === 'N8N'),
    [accountsQuery.data],
  );
  const endpoint = `${window.location.origin}${api.defaults.baseURL}/collection-engine/ingest`;
  const configuredEditorUrl = import.meta.env.VITE_N8N_EDITOR_URL as string | undefined;
  const editorUrl = useMemo(() => {
    if (!configuredEditorUrl) return null;
    try {
      const parsed = new URL(configuredEditorUrl);
      return ['http:', 'https:'].includes(parsed.protocol) ? parsed.toString() : null;
    } catch {
      return null;
    }
  }, [configuredEditorUrl]);

  const refresh = () => client.invalidateQueries({ queryKey: ['connected-accounts'] });
  const createMutation = useMutation({
    mutationFn: () => connectedAccountsService.create({ provider: 'N8N', label: label.trim() }),
    onSuccess: (response) => {
      setOneTimeToken(response.data.webhook_token);
      setMessage('Compte n8n créé. Copiez le jeton maintenant; il ne sera plus consultable.');
      refresh();
    },
    onError: (error) => setMessage(formatApiError(error, 'Création du compte n8n impossible.')),
  });
  const rotateMutation = useMutation({
    mutationFn: (id: string) => connectedAccountsService.rotateToken(id),
    onSuccess: (response) => {
      setOneTimeToken(response.data.webhook_token);
      setMessage('Jeton renouvelé; l’ancien jeton est immédiatement révoqué.');
      refresh();
    },
    onError: (error) => setMessage(formatApiError(error, 'Rotation du jeton impossible.')),
  });
  const activeMutation = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: boolean }) =>
      connectedAccountsService.setActive(id, is_active),
    onSuccess: () => refresh(),
    onError: (error) => setMessage(formatApiError(error, 'Modification du compte impossible.')),
  });
  const removeMutation = useMutation({
    mutationFn: (id: string) => connectedAccountsService.remove(id),
    onSuccess: () => refresh(),
    onError: (error) => setMessage(formatApiError(error, 'Suppression du compte impossible.')),
  });

  const payload = JSON.stringify({
    source_id: sourceId || '<ID_SOURCE_DU_PLAN>',
    correlation_id: `n8n-${planId}-{{$execution.id}}`,
    items: [{
      external_id: '{{$json.id}}',
      url: '{{$json.url}}',
      title: '{{$json.title}}',
      content: '{{$json.content}}',
      summary: '{{$json.summary}}',
      published_at: '{{$json.published_at}}',
      author: '{{$json.author}}',
      publisher: '{{$json.publisher}}',
      language: '{{$json.language}}',
    }],
  }, null, 2);

  return (
    <section className="p-5 sm:p-6" style={CARD} aria-labelledby="n8n-panel-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em]" style={{ color: 'var(--va-text-secondary)' }}>Automatisation externe</p>
          <h2 id="n8n-panel-title" className="text-base font-bold mt-1" style={{ color: 'var(--va-text)' }}>n8n · ingestion dans ce plan</h2>
          <p className="text-xs mt-1 max-w-3xl" style={{ color: 'var(--va-text-muted)' }}>
            n8n collecte et transforme les éléments, puis les pousse à VeilleAI. VeilleAI reste responsable de la normalisation, du traitement, de la qualification, des preuves et des décisions.
          </p>
        </div>
        {editorUrl ? (
          <a href={editorUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg px-3 py-2 text-xs font-bold text-white" style={{ background: '#EA4B71' }}>
            Ouvrir l’éditeur n8n ↗
          </a>
        ) : (
          <span className="rounded-full px-3 py-1 text-[10px] font-semibold" style={{ color: 'var(--va-warning)', background: 'rgba(245,158,11,0.14)', border: '1px solid #F2D6A2' }}>
            URL éditeur n8n non configurée
          </span>
        )}
      </div>

      <div className="grid lg:grid-cols-2 gap-4 mt-5">
        <div className="rounded-xl p-4" style={{ background: 'var(--va-surface-sunken)', border: '1px solid #E7DFFF' }}>
          <h3 className="text-xs font-bold" style={{ color: 'var(--va-text)' }}>1 · Connecter un workflow</h3>
          <label className="block text-[11px] mt-3 mb-1" htmlFor="n8n-account-label">Nom du compte</label>
          <div className="flex gap-2">
            <input id="n8n-account-label" value={label} onChange={(event) => setLabel(event.target.value)} className="min-w-0 flex-1 rounded-lg px-3 py-2 text-xs" style={{ border: '1px solid var(--va-border)', background: 'white' }} />
            <button disabled={!label.trim() || createMutation.isPending} onClick={() => createMutation.mutate()} className="rounded-lg px-3 py-2 text-xs font-bold text-white disabled:opacity-50" style={{ background: '#5B32B4' }}>
              {createMutation.isPending ? 'Création…' : 'Créer le jeton'}
            </button>
          </div>

          {accountsQuery.isLoading && <p className="text-xs mt-3">Chargement des comptes…</p>}
          {accountsQuery.isError && <p role="alert" className="text-xs mt-3 text-red-700">{formatApiError(accountsQuery.error, 'Comptes n8n indisponibles.')}</p>}
          <div className="space-y-2 mt-3">
            {n8nAccounts.map((account) => (
              <div key={account.id} className="rounded-lg p-3 bg-white" style={{ border: '1px solid #E7DFFF' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold" style={{ color: 'var(--va-text)' }}>{account.label}</p>
                    <p className="text-[10px] mt-1" style={{ color: 'var(--va-text-muted)' }}>
                      {account.is_active ? 'Actif' : 'Révoqué'} · {account.ingestion_count} ingestion(s)
                      {account.last_ingestion_at ? ` · dernière ${new Date(account.last_ingestion_at).toLocaleString('fr-FR')}` : ' · aucune ingestion reçue'}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <button onClick={() => { if (window.confirm('Renouveler ce jeton ? L’ancien cessera immédiatement de fonctionner.')) rotateMutation.mutate(account.id); }} className="rounded px-2 py-1 text-[10px] font-semibold" style={{ color: 'var(--va-text-secondary)', background: 'var(--va-surface-sunken)' }}>Renouveler</button>
                    <button onClick={() => activeMutation.mutate({ id: account.id, is_active: !account.is_active })} className="rounded px-2 py-1 text-[10px] font-semibold" style={{ color: 'var(--va-text-secondary)', background: 'var(--va-surface-sunken)' }}>{account.is_active ? 'Révoquer' : 'Activer'}</button>
                    <button onClick={() => { if (window.confirm('Supprimer définitivement ce compte n8n ? Son jeton cessera de fonctionner.')) removeMutation.mutate(account.id); }} className="rounded px-2 py-1 text-[10px] font-semibold" style={{ color: '#9B2335', background: 'rgba(239,68,68,0.14)' }}>Supprimer</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
          {oneTimeToken && (
            <div className="mt-3 rounded-lg p-3" style={{ background: 'rgba(245,158,11,0.14)', border: '1px solid #F2D6A2' }}>
              <p className="text-[11px] font-bold" style={{ color: 'var(--va-warning)' }}>Jeton visible une seule fois</p>
              <code className="block mt-2 break-all text-[10px]">{oneTimeToken}</code>
              <button className="mt-2 rounded px-2 py-1 text-[10px] font-bold" style={{ background: 'white', color: 'var(--va-text-secondary)' }} onClick={() => navigator.clipboard.writeText(oneTimeToken).then(() => setMessage('Jeton copié. Stockez-le dans les identifiants n8n.')).catch(() => setMessage('Copie impossible. Sélectionnez le jeton et copiez-le manuellement.'))}>Copier le jeton</button>
            </div>
          )}
          {message && <p role="status" className="text-[11px] mt-3" style={{ color: 'var(--va-text-secondary)' }}>{message}</p>}
        </div>

        <div className="rounded-xl p-4" style={{ background: '#17151C', color: '#F8F6FF' }}>
          <h3 className="text-xs font-bold">2 · Configurer le nœud HTTP Request</h3>
          <ol className="list-decimal pl-4 text-[11px] mt-3 space-y-1.5 text-white">
            <li>Méthode <strong>POST</strong>, URL ci-dessous.</li>
            <li>En-tête d’authentification : <code>X-VeilleAI-Token</code> avec le jeton stocké dans les credentials n8n.</li>
            <li>Corps JSON : sélectionnez une source de ce plan et mappez vos champs.</li>
            <li>L’ingestion ajoute des éléments bruts au plan; le scheduler VeilleAI traite et qualifie ensuite selon le projet. L’enrichissement IA reste une étape distincte.</li>
          </ol>
          <label className="block text-[10px] mt-4 mb-1" htmlFor="n8n-source">Source destinataire</label>
          <select id="n8n-source" value={sourceId} onChange={(event) => setSourceId(event.target.value)} className="w-full rounded px-2 py-2 text-xs text-slate-900" disabled={!sources.length}>
            {sources.length ? sources.map((source) => <option key={source.id} value={source.id}>{source.source_label || source.id} · {source.source_type || 'source'}</option>) : <option value="">Ajoutez d’abord une source au plan</option>}
          </select>
          <p className="font-mono text-[10px] mt-3 break-all text-emerald-200">{endpoint}</p>
          <pre className="mt-2 max-h-52 overflow-auto rounded-lg p-3 text-[10px] leading-relaxed" style={{ background: '#0D0C10', color: '#E2E8F0' }}>{payload}</pre>
          <p className="text-[10px] mt-2 text-amber-200">Le jeton ne doit pas être placé dans l’URL ni dans le corps JSON. Une source doit appartenir au projet autorisé par l’utilisateur du compte n8n.</p>
        </div>
      </div>
    </section>
  );
}
