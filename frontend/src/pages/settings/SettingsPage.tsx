import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import { useAuth } from '../../context/AuthContext';
import { notificationsService, orgService } from '../../services/api';
import { applyTheme, getStoredTheme, type ThemeMode } from '../../utils/theme';

const ROLE_LABELS: Record<string, string> = {
  PROPRIETAIRE: 'Propriétaire',
  MANAGER: 'Manager',
  EQUIPE_VEILLE: 'Équipe de veille',
  LECTEUR: 'Lecteur',
};

const ROLE_DESCRIPTIONS: Record<string, string> = {
  PROPRIETAIRE:
    'Peut modifier les projets et gérer les membres : inviter, changer un rôle ou un statut, révoquer un membre et régénérer les codes.',
  MANAGER:
    'Peut modifier les projets. Il ne peut pas changer les rôles des membres : cette gestion est réservée au Propriétaire.',
  EQUIPE_VEILLE:
    'Peut contribuer aux projets de veille. Il ne peut pas changer les rôles des membres.',
  LECTEUR:
    'Peut consulter les projets en lecture seule. Il ne peut pas modifier les projets ni les permissions.',
};

export default function SettingsPage() {
  const { user, isOrganisation, isIndividuel } = useAuth();
  const queryClient = useQueryClient();
  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme());
  const [prefForm, setPrefForm] = useState<any | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<ThemeMode>).detail;
      if (detail === 'dark' || detail === 'light') setTheme(detail);
    };
    window.addEventListener('veilleai-theme-changed', onChange);
    return () => window.removeEventListener('veilleai-theme-changed', onChange);
  }, []);

  const { data: prefs, isLoading: prefsLoading } = useQuery({
    queryKey: ['my-notification-preferences'],
    queryFn: () => notificationsService.getPreferences().then((r) => r.data),
  });

  const { data: org, isLoading: orgLoading } = useQuery({
    queryKey: ['organisation'],
    queryFn: () => orgService.getMyOrg().then((r) => r.data),
    enabled: isOrganisation,
    retry: false,
  });

  const prefsToShow = prefForm ?? prefs;
  const myRole: string | undefined = org?.my_role;

  const savePrefsMutation = useMutation({
    mutationFn: () => notificationsService.updatePreferences(prefForm),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['my-notification-preferences'] });
      setPrefForm(null);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 3000);
    },
  });

  const chooseTheme = (mode: ThemeMode) => {
    applyTheme(mode);
    setTheme(mode);
  };

  const cardStyle: React.CSSProperties = {
    background: 'var(--va-surface)',
    border: '1px solid var(--va-border)',
    borderRadius: '1rem',
  };

  const muted: React.CSSProperties = { color: 'var(--va-text-muted)' };

  return (
    <Layout>
      <div className="mx-auto w-full max-w-5xl p-4 sm:p-8">
        <div className="mb-6">
          <p className="mb-2 text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--va-accent)' }}>
            Réglages
          </p>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--va-text)' }}>Paramètres</h1>
          <p className="mt-1 text-sm" style={muted}>
            Apparence, compte et préférences de diffusion — sur mobile comme sur ordinateur.
          </p>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <section className="p-5 sm:p-6" style={cardStyle} aria-labelledby="settings-theme-title">
            <h2 id="settings-theme-title" className="text-sm font-bold" style={{ color: 'var(--va-text)' }}>
              Apparence
            </h2>
            <p className="mt-1 text-xs leading-relaxed" style={muted}>
              Thème sombre Cetacean ou thème clair Ghost, avec accents Lavender. Votre choix est conservé sur cet appareil.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3" role="group" aria-label="Choisir le thème">
              <button
                type="button"
                onClick={() => chooseTheme('dark')}
                aria-pressed={theme === 'dark'}
                className="rounded-2xl border p-4 text-left"
                style={{
                  background: '#150A35',
                  borderColor: theme === 'dark' ? 'var(--va-accent)' : 'var(--va-border)',
                  color: '#F8F7FC',
                }}
              >
                <span className="block text-sm font-bold">Sombre</span>
                <span className="mt-1 block text-xs opacity-80">Cetacean Blue #150A35</span>
                <span className="mt-3 block h-2 rounded-full" style={{ background: 'var(--gradient-soft)' }} />
              </button>
              <button
                type="button"
                onClick={() => chooseTheme('light')}
                aria-pressed={theme === 'light'}
                className="rounded-2xl border p-4 text-left"
                style={{
                  background: '#F8F7FC',
                  borderColor: theme === 'light' ? 'var(--va-accent)' : 'var(--va-border)',
                  color: '#150A35',
                }}
              >
                <span className="block text-sm font-bold">Clair</span>
                <span className="mt-1 block text-xs opacity-80">Ghost White #F8F7FC</span>
                <span className="mt-3 block h-2 rounded-full" style={{ background: 'var(--gradient-soft)' }} />
              </button>
            </div>
            <p className="mt-3 text-xs" style={muted} aria-live="polite">
              Thème actuel : {theme === 'dark' ? 'sombre' : 'clair'}
            </p>
          </section>

          <section className="p-5 sm:p-6" style={cardStyle} aria-labelledby="settings-account-title">
            <h2 id="settings-account-title" className="text-sm font-bold" style={{ color: 'var(--va-text)' }}>
              Mon compte et mon rôle
            </h2>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <dt style={muted}>Nom</dt>
                <dd className="font-semibold" style={{ color: 'var(--va-text)' }}>{user?.nom ?? '—'}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <dt style={muted}>E-mail</dt>
                <dd className="max-w-full break-all font-semibold" style={{ color: 'var(--va-text)' }}>{user?.email ?? '—'}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <dt style={muted}>Type de compte</dt>
                <dd className="font-semibold" style={{ color: 'var(--va-text)' }}>
                  {isOrganisation ? 'Organisation' : isIndividuel ? 'Individuel' : user?.type_utilisateur ?? '—'}
                </dd>
              </div>
              {isOrganisation && (
                <div className="flex flex-wrap justify-between gap-2">
                  <dt style={muted}>Rôle dans l’organisation</dt>
                  <dd className="font-semibold" style={{ color: 'var(--va-text)' }}>
                    {orgLoading ? 'Chargement…' : myRole ? (ROLE_LABELS[myRole] ?? myRole) : 'Non renseigné'}
                  </dd>
                </div>
              )}
            </dl>

            {isIndividuel && (
              <p className="mt-4 text-xs leading-relaxed" style={muted}>
                Votre compte individuel donne accès aux mêmes fonctions projet qu’un compte organisation :
                cadrage, collecte, traitement, analyse, alertes et diffusion. Les fonctions de membres,
                d’invitations et de rôles d’équipe appartiennent aux organisations.
              </p>
            )}
            {isOrganisation && myRole && (
              <p className="mt-4 text-xs leading-relaxed" style={muted}>
                {ROLE_DESCRIPTIONS[myRole] ?? ''}
              </p>
            )}
            {isOrganisation && !orgLoading && !myRole && (
              <p className="mt-4 text-xs leading-relaxed" style={muted}>
                Votre rôle d’organisation n’a pas pu être lu ici. Vérifiez-le sur la page Organisation ; le serveur reste l’autorité pour chaque action.
              </p>
            )}

            <div className="mt-5 flex flex-wrap gap-2">
              <Link
                to="/profile"
                className="rounded-xl border px-4 py-2.5 text-xs font-semibold"
                style={{ borderColor: 'var(--va-border-strong)', color: 'var(--va-text)' }}
              >
                Modifier mon profil
              </Link>
              {isOrganisation && (
                <Link
                  to="/organisation"
                  className="rounded-xl border px-4 py-2.5 text-xs font-semibold"
                  style={{ borderColor: 'var(--va-border-strong)', color: 'var(--va-text)' }}
                >
                  Gérer l’organisation et les membres
                </Link>
              )}
            </div>
          </section>

          <section className="p-5 sm:p-6 lg:col-span-2" style={cardStyle} aria-labelledby="settings-diffusion-title">
            <h2 id="settings-diffusion-title" className="text-sm font-bold" style={{ color: 'var(--va-text)' }}>
              Notifications et e-mails
            </h2>
            <p className="mt-1 text-xs leading-relaxed" style={muted}>
              Ces réglages filtrent les notifications internes et les e-mails. Les synthèses ne sont envoyées
              que si « Synthèses » est activé avec la fréquence correspondante. Ils sont aussi disponibles dans le Centre d’alertes.
            </p>

            {prefsLoading || !prefsToShow ? (
              <p className="mt-4 text-sm" style={muted}>Chargement des préférences…</p>
            ) : (
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  ['inAppEnabled', 'Notifications internes'],
                  ['emailEnabled', 'E-mails'],
                  ['digestEnabled', 'Synthèses (digest)'],
                ].map(([key, label]) => (
                  <label
                    key={key}
                    className="flex min-h-11 items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs font-medium"
                    style={{ background: 'var(--va-canvas)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={!!prefsToShow[key]}
                      onChange={(e) => {
                        setPrefForm({ ...prefsToShow, [key]: e.target.checked });
                        setSaved(false);
                      }}
                    />
                  </label>
                ))}
                <label
                  className="rounded-xl border px-3 py-2.5 text-xs font-medium"
                  style={{ background: 'var(--va-canvas)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}
                >
                  Sévérité minimale
                  <select
                    className="mt-1 w-full rounded-lg border px-2 py-2 text-xs"
                    style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}
                    value={prefsToShow.minSeverity ?? 'INFO'}
                    onChange={(e) => setPrefForm({ ...prefsToShow, minSeverity: e.target.value })}
                  >
                    {['INFO', 'LOW', 'WARNING', 'HIGH', 'CRITICAL'].map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label
                  className="rounded-xl border px-3 py-2.5 text-xs font-medium"
                  style={{ background: 'var(--va-canvas)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}
                >
                  Fréquence des synthèses
                  <select
                    className="mt-1 w-full rounded-lg border px-2 py-2 text-xs"
                    style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}
                    value={prefsToShow.frequency ?? 'IMMEDIATE'}
                    onChange={(e) => setPrefForm({ ...prefsToShow, frequency: e.target.value })}
                  >
                    <option value="IMMEDIATE">Immédiat</option>
                    <option value="DAILY">Quotidien</option>
                    <option value="WEEKLY">Hebdomadaire</option>
                  </select>
                </label>
                <div className="flex items-center">
                  <button
                    type="button"
                    disabled={!prefForm || savePrefsMutation.isPending}
                    onClick={() => savePrefsMutation.mutate()}
                    className="w-full rounded-xl px-4 py-3 text-xs font-bold sm:w-auto"
                    style={{ background: 'var(--gradient-soft)', color: '#150A35', opacity: prefForm ? 1 : 0.5 }}
                  >
                    {savePrefsMutation.isPending ? 'Enregistrement…' : 'Enregistrer'}
                  </button>
                </div>
              </div>
            )}
            {saved && (
              <p className="mt-3 text-xs font-semibold" style={{ color: 'var(--va-success)' }} aria-live="polite">
                Préférences enregistrées.
              </p>
            )}
            {savePrefsMutation.isError && (
              <p className="mt-3 text-xs font-semibold" style={{ color: 'var(--va-danger)' }} aria-live="polite">
                L’enregistrement a échoué. Vérifiez votre connexion puis réessayez.
              </p>
            )}
            <p className="mt-4 text-xs" style={muted}>
              Voir aussi le <Link to="/alertes" className="font-semibold underline" style={{ color: 'var(--va-accent)' }}>Centre d’alertes</Link>.
            </p>
          </section>
        </div>
      </div>
    </Layout>
  );
}
