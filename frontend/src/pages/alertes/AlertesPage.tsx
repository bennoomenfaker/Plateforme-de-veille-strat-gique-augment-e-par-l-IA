import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import Layout from '../../components/layout/Layout';
import { alertsService, notificationsService, formatApiError } from '../../services/api';

const SEVERITY_COLORS: Record<string, string> = {
  CRITICAL: '#f87171',
  HIGH: '#fb923c',
  WARNING: '#fbbf24',
  MEDIUM: '#fbbf24',
  LOW: '#C8AAFF',
  INFO: '#C8AAFF',
};

const cardStyle: React.CSSProperties = {
  background: 'var(--va-surface)',
  border: '1px solid var(--va-border)',
  borderRadius: '1rem',
};

export default function AlertesPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'alerts' | 'notifications' | 'preferences'>('alerts');
  const [selected, setSelected] = useState<any | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [dismissReason, setDismissReason] = useState('');
  const [prefForm, setPrefForm] = useState<any | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['my-alerts'],
    queryFn: () => alertsService.getMyAlerts().then((r) => r.data),
  });

  const { data: notifData } = useQuery({
    queryKey: ['my-notifications'],
    queryFn: () => notificationsService.list({ limit: 50 }).then((r) => r.data),
    enabled: tab === 'notifications',
  });

  const { data: prefs } = useQuery({
    queryKey: ['my-notification-preferences'],
    queryFn: () => notificationsService.getPreferences().then((r) => r.data),
    enabled: tab === 'preferences',
  });

  const detailQuery = useQuery({
    queryKey: ['alert-detail', selected?.projectId, selected?.id],
    queryFn: () => alertsService.getDetail(selected.projectId, selected.id).then((r) => r.data),
    enabled: !!selected?.projectId && !!selected?.id,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['my-alerts'] });
    queryClient.invalidateQueries({ queryKey: ['alerts-unread'] });
    queryClient.invalidateQueries({ queryKey: ['my-notifications'] });
    queryClient.invalidateQueries({ queryKey: ['notifications-unread'] });
    queryClient.invalidateQueries({ queryKey: ['alert-detail'] });
  };

  const markReadMutation = useMutation({
    mutationFn: (id: string) => alertsService.markAsRead(id),
    onSuccess: invalidate,
    onError: (e) => setErrorMsg(formatApiError(e, 'Erreur lors du marquage comme lu.')),
  });

  const markAllMutation = useMutation({
    mutationFn: () => alertsService.markAllAsRead(),
    onSuccess: invalidate,
    onError: (e) => setErrorMsg(formatApiError(e, 'Erreur.')),
  });

  const notifReadMutation = useMutation({
    mutationFn: (id: string) => notificationsService.markRead(id),
    onSuccess: invalidate,
    onError: (e) => setErrorMsg(formatApiError(e, 'Erreur lors du marquage comme lu.')),
  });

  const transitionMutation = useMutation({
    mutationFn: (vars: { action: string; reason?: string }) =>
      alertsService.transition(selected.projectId, selected.id, vars),
    onSuccess: () => {
      setErrorMsg('');
      setDismissReason('');
      invalidate();
    },
    onError: (e) => setErrorMsg(formatApiError(e, 'Transition refusée par le backend.')),
  });

  const savePrefsMutation = useMutation({
    mutationFn: () => notificationsService.updatePreferences(prefForm),
    onSuccess: () => {
      setErrorMsg('');
      queryClient.invalidateQueries({ queryKey: ['my-notification-preferences'] });
    },
    onError: (e) => setErrorMsg(formatApiError(e, 'Préférences invalides.')),
  });

  const alerts = data?.data ?? [];
  const unread = alerts.filter((a: any) => !a.isRead).length;
  const notifications = notifData?.data ?? [];

  const cleanMsg = (msg: string) => (msg ?? '').replace(/\s*\[.*?\]/g, '').trim();

  const badge = (text: string, color: string) => (
    <span
      className="text-[10px] font-bold px-2 py-0.5 rounded-full"
      style={{ background: 'rgba(91,50,180,0.04)', color, border: `1px solid ${color}55` }}
    >
      {text}
    </span>
  );

  const prefsToShow = prefForm ?? prefs;

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-5xl mx-auto">
        <div className="flex items-end justify-between mb-6 flex-wrap gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest mb-2" style={{ color: 'var(--va-accent-text)' }}>
              Diffusion stratégique
            </p>
            <h1 className="text-2xl font-bold text-white">Centre d’alertes</h1>
            <p className="text-sm mt-1" style={{ color: 'var(--va-text-muted)' }}>
              {unread > 0 ? `${unread} alerte(s) non lue(s)` : 'Toutes les alertes sont lues'}
            </p>
          </div>
          {unread > 0 && (
            <button
              onClick={() => markAllMutation.mutate()}
              disabled={markAllMutation.isPending}
              className="text-sm font-semibold px-4 py-2 rounded-xl transition"
              style={{ background: 'rgba(165,119,255,0.12)', color: 'var(--va-text-secondary)', border: '1px solid rgba(165,119,255,0.35)' }}
            >
              Tout marquer comme lu
            </button>
          )}
        </div>

        <aside className="mb-5 rounded-2xl border p-4" style={{ background: 'var(--va-surface-sunken)', borderColor: 'var(--va-border)' }} aria-label="Fonctionnement des alertes et e-mails">
          <h2 className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--va-text-secondary)' }}>Quand une alerte est-elle envoyée ?</h2>
          <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--va-text)' }}>
            Les alertes stratégiques sont évaluées pendant l’orchestration du pipeline ou à la demande : risque critique (P×I ≥ 15), hypothèse QCV contredite, opportunité/menace validée, ou signal faible non rejeté (score ≥ 0,50 et au moins 2 sources). Les tendances seules et chaque action créée ne déclenchent pas automatiquement un e-mail.
          </p>
          <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--va-text)' }}>
            Le contrôle horaire historique ajoute aussi des alertes simples de pertinence documentaire, mais n’envoie directement un e-mail que pour son seuil élevé (≥ 0,80). Pour les alertes stratégiques, l’e-mail dépend des préférences, de l’adresse et de la configuration SMTP. Ouvrez une alerte pour consulter l’historique de diffusion et son statut; « envoyé au fournisseur » ne garantit pas la réception dans la boîte.
          </p>
          <button type="button" onClick={() => setTab('preferences')} className="mt-2 inline-flex text-xs font-semibold underline" style={{ color: 'var(--va-text-secondary)' }}>
            Vérifier mes préférences de notification
          </button>
        </aside>

        {errorMsg && (
          <p className="text-xs p-3 rounded-xl mb-4" style={{ background: 'rgba(248,113,113,0.1)', color: 'var(--va-danger)', border: '1px solid rgba(248,113,113,0.3)' }}>
            {errorMsg}
          </p>
        )}

        <div className="flex flex-wrap gap-1 p-1 rounded-xl mb-6 w-fit" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)' }}>
          {([
            ['alerts', `Alertes (${alerts.length})`],
            ['notifications', `Notifications (${notifications.length})`],
            ['preferences', 'Préférences'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold transition"
              style={tab === key ? { background: 'linear-gradient(135deg,#A577FF,#6D3FD9)', color: '#fff' } : { color: 'var(--va-text-secondary)' }}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'alerts' && (
          <div className="rounded-2xl overflow-hidden" style={cardStyle}>
            {isLoading ? (
              <div className="py-16 text-center text-sm" style={{ color: 'var(--va-text-muted)' }}>Chargement…</div>
            ) : alerts.length === 0 ? (
              <div className="py-20 text-center">
                <p className="font-semibold text-white mb-1">Aucune alerte</p>
                <p className="text-sm" style={{ color: 'var(--va-text-muted)' }}>
                  Les alertes apparaissent après collecte et analyse (signaux faibles, risques, hypothèses).
                </p>
              </div>
            ) : (
              alerts.map((alert: any, i: number) => (
                <div
                  key={alert.id}
                  className="flex items-start gap-4 px-6 py-4 transition cursor-pointer"
                  style={{
                    borderBottom: i < alerts.length - 1 ? '1px solid var(--va-border)' : 'none',
                    background: alert.isRead ? 'transparent' : 'rgba(165,119,255,0.04)',
                  }}
                  onClick={() => setSelected(alert)}
                >
                  <div className="w-2 h-2 rounded-full mt-2 shrink-0" style={{ background: alert.isRead ? '#B9AEE3' : SEVERITY_COLORS[alert.severity ?? 'INFO'] ?? '#C8AAFF' }} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      {alert.severity && badge(alert.severity, SEVERITY_COLORS[alert.severity] ?? '#C8AAFF')}
                      {alert.alert_type && badge(alert.alert_type, '#C8AAFF')}
                      {alert.status && badge(alert.status, '#DAC6FF')}
                      {alert.project?.nom && (
                        <Link to={`/projects/${alert.projectId}`} className="text-[10px] font-medium hover:underline" style={{ color: 'var(--va-text-muted)' }} onClick={(e) => e.stopPropagation()}>
                          {alert.project.nom}
                        </Link>
                      )}
                    </div>
                    <p className="text-sm text-white">{alert.title ?? cleanMsg(alert.message)}</p>
                    <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
                      {new Date(alert.createdAt).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      {' '}· cliquez pour le détail et les actions
                    </p>
                  </div>
                  {!alert.isRead && (
                    <button
                      onClick={(e) => { e.stopPropagation(); markReadMutation.mutate(alert.id); }}
                      className="text-xs px-3 py-1.5 rounded-lg shrink-0 transition"
                      style={{ background: 'var(--va-border)', color: 'var(--va-text-muted)', border: '1px solid var(--va-border-strong)' }}
                    >
                      Lu
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'notifications' && (
          <div className="rounded-2xl overflow-hidden" style={cardStyle}>
            {!notifData ? (
              <div className="py-16 text-center text-sm" style={{ color: 'var(--va-text-muted)' }}>Chargement…</div>
            ) : notifications.length === 0 ? (
              <div className="py-20 text-center">
                <p className="font-semibold text-white mb-1">Aucune notification</p>
                <p className="text-sm" style={{ color: 'var(--va-text-muted)' }}>Les notifications suivent vos préférences de diffusion.</p>
              </div>
            ) : (
              notifications.map((n: any, i: number) => (
                <div key={n.id} className="flex items-start gap-4 px-6 py-4" style={{ borderBottom: i < notifications.length - 1 ? '1px solid var(--va-border)' : 'none', background: n.isRead ? 'transparent' : 'rgba(165,119,255,0.04)' }}>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      {n.severity && badge(n.severity, SEVERITY_COLORS[n.severity] ?? '#C8AAFF')}
                      {badge(n.type, '#C8AAFF')}
                    </div>
                    <p className="text-sm text-white">{n.title}</p>
                    {n.body && <p className="text-xs mt-1" style={{ color: 'var(--va-text-secondary)' }}>{n.body}</p>}
                    <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>{new Date(n.createdAt).toLocaleDateString('fr-FR')}</p>
                  </div>
                  {!n.isRead && (
                    <button onClick={() => notifReadMutation.mutate(n.id)} className="text-xs px-3 py-1.5 rounded-lg shrink-0" style={{ background: 'var(--va-border)', color: 'var(--va-text-muted)', border: '1px solid var(--va-border-strong)' }}>
                      Lu
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'preferences' && (
          <div className="p-5 space-y-4" style={cardStyle}>
            <div>
              <h2 className="text-sm font-bold text-white">Mes préférences de diffusion</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
                Les notifications internes s’affichent dans l’onglet Notifications. Les e-mails demandent un serveur
                SMTP configuré. Avec une synthèse quotidienne ou hebdomadaire activée, seul le critique part immédiatement.
              </p>
            </div>
            {!prefsToShow ? (
              <p className="text-xs" style={{ color: 'var(--va-text-muted)' }}>Chargement…</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  ['inAppEnabled', 'Notifications internes'],
                  ['emailEnabled', 'E-mails'],
                  ['digestEnabled', 'Synthèses (digest)'],
                ].map(([key, label]) => (
                  <label key={key} className="flex items-center justify-between p-3 rounded-xl text-xs text-white" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
                    {label}
                    <input
                      type="checkbox"
                      checked={!!prefsToShow[key]}
                      onChange={(e) => setPrefForm({ ...prefsToShow, [key]: e.target.checked })}
                    />
                  </label>
                ))}
                <label className="p-3 rounded-xl text-xs text-white space-y-1" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
                  Sévérité minimale
                  <select
                    className="w-full mt-1 p-2 rounded-lg text-xs"
                    style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)', color: 'var(--va-text)' }}
                    value={prefsToShow.minSeverity ?? 'INFO'}
                    onChange={(e) => setPrefForm({ ...prefsToShow, minSeverity: e.target.value })}
                  >
                    {['INFO', 'LOW', 'WARNING', 'HIGH', 'CRITICAL'].map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
                <label className="p-3 rounded-xl text-xs text-white space-y-1" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
                  Fréquence des synthèses
                  <select
                    className="w-full mt-1 p-2 rounded-lg text-xs"
                    style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)', color: 'var(--va-text)' }}
                    value={prefsToShow.frequency ?? 'IMMEDIATE'}
                    onChange={(e) => setPrefForm({ ...prefsToShow, frequency: e.target.value })}
                  >
                    <option value="IMMEDIATE">Immédiat</option>
                    <option value="DAILY">Quotidien</option>
                    <option value="WEEKLY">Hebdomadaire</option>
                  </select>
                </label>
                {prefsToShow.digestEnabled && (prefsToShow.frequency ?? 'IMMEDIATE') === 'IMMEDIATE' && (
                  <p role="alert" className="sm:col-span-2 text-xs" style={{ color: 'var(--va-warning)' }}>
                    Aucune synthèse ne partira : choisissez la fréquence Quotidien ou Hebdomadaire.
                  </p>
                )}
                <button
                  type="button"
                  disabled={!prefForm || savePrefsMutation.isPending}
                  onClick={() => savePrefsMutation.mutate()}
                  className="sm:col-span-2 text-sm font-semibold px-4 py-2.5 rounded-xl"
                  style={{ background: 'linear-gradient(135deg,#A577FF,#6D3FD9)', color: '#fff', opacity: prefForm ? 1 : 0.5 }}
                >
                  {savePrefsMutation.isPending ? 'Enregistrement…' : 'Enregistrer mes préférences'}
                </button>
              </div>
            )}
          </div>
        )}

        {selected && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6" style={{ background: 'rgba(214,203,250,0.45)' }} onClick={() => setSelected(null)}>
            <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6" style={{ background: 'var(--va-surface)', border: '1px solid var(--va-border)', borderRadius: '1rem' }} onClick={(e) => e.stopPropagation()}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-white">{selected.title ?? cleanMsg(selected.message)}</h2>
                  <p className="text-xs mt-1" style={{ color: 'var(--va-text-muted)' }}>
                    {selected.alert_type ?? 'Alerte'} · {selected.severity ?? 'INFO'} · statut {selected.status ?? 'DETECTED'}
                  </p>
                </div>
                <button type="button" onClick={() => setSelected(null)} className="text-xs px-3 py-1.5 rounded-lg" style={{ background: 'var(--va-border)', color: 'var(--va-text-secondary)', border: '1px solid var(--va-border-strong)' }}>
                  Fermer
                </button>
              </div>

              {detailQuery.isLoading ? (
                <p className="text-xs mt-4" style={{ color: 'var(--va-text-muted)' }}>Chargement du détail…</p>
              ) : detailQuery.data ? (
                <div className="space-y-4 mt-4">
                  <div className="space-y-2 rounded-xl p-3" style={{ background: 'rgba(165,119,255,0.08)', border: '1px solid rgba(165,119,255,0.25)' }}>
                    <p className="text-xs" style={{ color: 'var(--va-text)' }}>
                      <span className="font-bold text-white">Projet : </span>
                      {detailQuery.data.explanation?.project_name ?? detailQuery.data.project?.nom ?? 'Projet non renseigné'}
                    </p>
                    {!!detailQuery.data.explanation?.hypotheses?.length && (
                      <div className="text-xs" style={{ color: 'var(--va-text)' }}>
                        <p className="font-bold text-white mb-1">Hypothèse(s) concernée(s)</p>
                        <ul className="list-disc pl-4 space-y-1">
                          {detailQuery.data.explanation.hypotheses.map((h: any, idx: number) => (
                            <li key={idx}>
                              {h.content}
                              {h.axis_name ? <span style={{ color: 'var(--va-text-secondary)' }}> — axe : {h.axis_name}</span> : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {detailQuery.data.explanation?.severity_rationale && (
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--va-text)' }}>
                        <span className="font-bold text-white">Pourquoi cette sévérité : </span>
                        {detailQuery.data.explanation.severity_rationale}
                      </p>
                    )}
                    {detailQuery.data.explanation?.why_weak_signal && (
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--va-text)' }}>
                        <span className="font-bold text-white">Pourquoi un signal faible : </span>
                        {detailQuery.data.explanation.why_weak_signal}
                      </p>
                    )}
                    {(detailQuery.data.explanation?.evidence_count != null || detailQuery.data.explanation?.source_count != null) && (
                      <p className="text-xs" style={{ color: 'var(--va-text-secondary)' }}>
                        {detailQuery.data.explanation?.evidence_count != null ? `${detailQuery.data.explanation.evidence_count} preuve(s)/mention(s)` : ''}
                        {detailQuery.data.explanation?.evidence_count != null && detailQuery.data.explanation?.source_count != null ? ' · ' : ''}
                        {detailQuery.data.explanation?.source_count != null ? `${detailQuery.data.explanation.source_count} source(s)` : ''}
                      </p>
                    )}
                  </div>
                  {detailQuery.data.explanation?.why && (
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--va-text)' }}>{detailQuery.data.explanation.why}</p>
                  )}
                  {detailQuery.data.explanation?.evolution && (
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--va-text-secondary)' }}>{detailQuery.data.explanation.evolution}</p>
                  )}
                  {detailQuery.data.explanation?.suggested_action && (
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--va-text)' }}>
                      <span className="font-bold text-white">Action recommandée : </span>
                      {detailQuery.data.explanation.suggested_action}
                    </p>
                  )}
                  {detailQuery.data.assigned_to && (
                    <p className="text-xs" style={{ color: 'var(--va-text-secondary)' }}>Responsable : {detailQuery.data.assigned_to.nom} ({detailQuery.data.assigned_to.email})</p>
                  )}
                  <div>
                    <p className="text-[11px] font-bold text-white mb-2">Actions de cycle de vie</p>
                    <div className="flex flex-wrap gap-2">
                      {[
                        ['submit', 'Soumettre'], ['validate', 'Valider'], ['notify', 'Notifier'],
                        ['acknowledge', 'Accuser réception'], ['start', 'Démarrer'], ['resolve', 'Résoudre'], ['archive', 'Archiver'],
                      ].map(([action, label]) => (
                        <button
                          key={action}
                          type="button"
                          disabled={transitionMutation.isPending}
                          onClick={() => transitionMutation.mutate({ action })}
                          className="text-xs px-3 py-1.5 rounded-lg font-semibold"
                          style={{ background: 'rgba(165,119,255,0.12)', color: 'var(--va-text-secondary)', border: '1px solid rgba(165,119,255,0.35)' }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2 mt-3">
                      <input
                        value={dismissReason}
                        onChange={(e) => setDismissReason(e.target.value)}
                        placeholder="Motif de rejet (obligatoire pour écarter)"
                        className="flex-1 p-2 rounded-lg text-xs"
                        style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)', color: '#fff' }}
                      />
                      <button
                        type="button"
                        disabled={transitionMutation.isPending || !dismissReason.trim()}
                        onClick={() => transitionMutation.mutate({ action: 'dismiss', reason: dismissReason })}
                        className="text-xs px-3 py-1.5 rounded-lg font-semibold"
                        style={{ background: 'rgba(248,113,113,0.12)', color: 'var(--va-danger)', border: '1px solid rgba(248,113,113,0.35)', opacity: dismissReason.trim() ? 1 : 0.5 }}
                      >
                        Écarter
                      </button>
                    </div>
                  </div>
                  {!!detailQuery.data.deliveries?.length && (
                    <div>
                      <p className="text-[11px] font-bold text-white mb-1">Historique de diffusion</p>
                      {detailQuery.data.deliveries.map((d: any) => (
                        <p key={d.id} className="text-[11px]" style={{ color: 'var(--va-text-secondary)' }}>
                          {new Date(d.createdAt).toLocaleDateString('fr-FR')} · {d.channel} · {d.status}{d.error_message ? ` · ${d.error_message}` : ''}
                        </p>
                      ))}
                      <p className="text-[10px] italic mt-1" style={{ color: 'var(--va-text-muted)' }}>« Envoyé au fournisseur » ne signifie pas « lu ».</p>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs mt-4" style={{ color: 'var(--va-danger)' }}>Détail indisponible (accès refusé ou alerte introuvable).</p>
              )}
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
