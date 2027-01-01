import { useState, useCallback, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api, { formatApiError } from '../../services/api';
import Toast from '../../components/Toast';
import { AuthAside, AuthCard, VeilleAILogo, authInputClass, authPrimaryBtnClass, authPrimaryBtnStyle } from '../../components/auth/AuthShell';

type Mode = 'CREATE' | 'JOIN';

export default function RegisterOrgPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>('CREATE');
  const [form, setForm] = useState({
    nom: '',
    email: '',
    nom_organisation: '',
    role: 'EQUIPE_VEILLE' as 'EQUIPE_VEILLE' | 'LECTEUR',
    join_code: '',
  });
  const [toast, setToast] = useState<{ message: string; type: 'error' | 'success' | 'info' } | null>(null);
  const [loading, setLoading] = useState(false);
  const [created, setCreated] = useState(false);
  const orgRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    orgRef.current?.focus();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nom.trim() || !form.email.trim() || !form.nom_organisation.trim()) {
      setToast({ message: 'Veuillez remplir tous les champs', type: 'error' });
      return;
    }
    if (mode === 'JOIN' && !form.join_code.trim()) {
      setToast({ message: 'Code confidentiel requis', type: 'error' });
      return;
    }
    setLoading(true);
    try {
      const payload: Record<string, string> = {
        mode,
        nom: form.nom,
        email: form.email,
        nom_organisation: form.nom_organisation.trim(),
      };
      if (mode === 'JOIN') {
        payload.role = form.role;
        payload.join_code = form.join_code.trim().toUpperCase();
      }
      const res = await api.post('/auth/register/organisation', payload);
      setCreated(true);
      if (mode === 'CREATE' && res.data?.join_codes) {
        setToast({
          message: `Organisation créée ! Vérifiez votre email. Codes — Équipe: ${res.data.join_codes.equipe_veille} | Lecteur: ${res.data.join_codes.lecteur}`,
          type: 'success',
        });
        setTimeout(() => navigate('/login'), 5000);
      } else {
        setToast({ message: 'Compte créé ! Vérifiez votre email pour définir votre mot de passe.', type: 'success' });
        setTimeout(() => navigate('/login'), 4000);
      }
    } catch (err: unknown) {
      setToast({ message: formatApiError(err, "Erreur lors de l'inscription"), type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  const closeToast = useCallback(() => setToast(null), []);

  return (
    <div className="min-h-screen flex" style={{ background: 'var(--va-canvas)' }}>
      {toast && <Toast message={toast.message} type={toast.type} onClose={closeToast} />}
      <AuthAside
        title={mode === 'CREATE' ? 'Créez votre organisation.' : 'Rejoignez votre équipe.'}
        subtitle={
          mode === 'CREATE'
            ? 'Vous serez le seul propriétaire. Partagez les codes confidentiels pour inviter votre équipe.'
            : 'Utilisez le nom exact de l’organisation et le code fourni par le propriétaire.'
        }
        advantages={['Un seul propriétaire', 'Codes par rôle', 'Projets partagés']}
      />

      <AuthCard>
        {created ? (
          <div className="text-center py-4" role="status">
            <div
              className="w-14 h-14 mx-auto mb-4 rounded-full flex items-center justify-center"
              style={{ background: 'var(--va-accent-soft)', border: '1px solid var(--va-border)' }}
            >
              <svg className="w-7 h-7" fill="none" stroke="var(--va-accent)" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h1 className="text-xl font-bold mb-2" style={{ color: 'var(--va-text)' }}>Compte créé !</h1>
            <p className="text-sm leading-relaxed mb-6" style={{ color: 'var(--va-text-muted)' }}>
              Un email vient d’être envoyé à <span style={{ color: 'var(--va-text-secondary)' }}>{form.email}</span> pour
              définir votre mot de passe{mode === 'CREATE' ? ', avec vos codes confidentiels à conserver précieusement' : ''}.
            </p>
            <Link to="/login" className={`${authPrimaryBtnClass} inline-block text-center`} style={authPrimaryBtnStyle}>
              Aller à la connexion
            </Link>
          </div>
        ) : (
          <>
            <div className="mb-7 lg:hidden">
              <VeilleAILogo />
            </div>
            <h1 className="text-2xl font-bold mb-1.5 text-center" style={{ color: 'var(--va-text)' }}>Créez votre compte</h1>
            <p className="text-sm mb-5 text-center" style={{ color: 'var(--va-text-muted)' }}>Pour votre équipe : créez ou rejoignez.</p>
            <nav aria-label="Type de compte" className="grid grid-cols-2 gap-1 mb-6 p-1 rounded-[var(--va-radius-control)] text-center text-sm font-semibold" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
              <Link to="/register" aria-current={false ? 'page' : undefined} className="py-2 rounded-lg" style={false ? authPrimaryBtnStyle : { color: 'var(--va-text-muted)' }}>Individuel</Link>
              <Link to="/register/organisation" aria-current={true ? 'page' : undefined} className="py-2 rounded-lg" style={true ? authPrimaryBtnStyle : { color: 'var(--va-text-muted)' }}>Organisation</Link>
            </nav>


            <div className="flex gap-1 mb-6 p-1 rounded-[var(--va-radius-control)]" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }} role="tablist" aria-label="Mode d'inscription organisation">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'CREATE'}
                onClick={() => setMode('CREATE')}
                className="flex-1 py-2 rounded-lg text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-[var(--va-accent)]"
                style={mode === 'CREATE' ? authPrimaryBtnStyle : { color: 'var(--va-text-muted)' }}
              >
                Créer
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'JOIN'}
                onClick={() => setMode('JOIN')}
                className="flex-1 py-2 rounded-lg text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-[var(--va-accent)]"
                style={mode === 'JOIN' ? authPrimaryBtnStyle : { color: 'var(--va-text-muted)' }}
              >
                Rejoindre
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="org-name" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--va-text)' }}>Nom de l’organisation</label>
                <input id="org-name" ref={orgRef} type="text" autoComplete="organization" value={form.nom_organisation} onChange={e => setForm({ ...form, nom_organisation: e.target.value })} className={authInputClass} placeholder="Ma société" required />
              </div>
              {mode === 'JOIN' && (
                <>
                  <div>
                    <label htmlFor="org-role" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--va-text)' }}>Votre rôle</label>
                    <select id="org-role" value={form.role} onChange={e => setForm({ ...form, role: e.target.value as 'EQUIPE_VEILLE' | 'LECTEUR' })} className={authInputClass}>
                      <option value="EQUIPE_VEILLE">Équipe de veille</option>
                      <option value="LECTEUR">Lecteur (consultation seule)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="org-code" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--va-text)' }}>Code confidentiel</label>
                    <input id="org-code" type="text" autoComplete="off" value={form.join_code} onChange={e => setForm({ ...form, join_code: e.target.value.toUpperCase() })} className={authInputClass} placeholder="Code fourni par le propriétaire" required />
                  </div>
                </>
              )}
              <div>
                <label htmlFor="org-user-name" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--va-text)' }}>Votre nom</label>
                <input id="org-user-name" type="text" autoComplete="name" value={form.nom} onChange={e => setForm({ ...form, nom: e.target.value })} className={authInputClass} required />
              </div>
              <div>
                <label htmlFor="org-email" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--va-text)' }}>Email</label>
                <input id="org-email" type="email" autoComplete="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className={authInputClass} required />
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--va-text-muted)' }}>
                Un email vous sera envoyé pour définir votre mot de passe.
              </p>
              <button type="submit" disabled={loading} className={`${authPrimaryBtnClass} mt-1`} style={authPrimaryBtnStyle}>
                {loading ? 'En cours…' : mode === 'CREATE' ? "Créer l'organisation" : "Rejoindre l'organisation"}
              </button>
            </form>

            <p className="mt-7 text-center text-sm" style={{ color: 'var(--va-text-muted)' }}>
              Déjà un compte ?{' '}
              <Link to="/login" className="font-medium hover:underline" style={{ color: 'var(--va-text-secondary)' }}>Se connecter</Link>
            </p>
          </>
        )}
      </AuthCard>
    </div>
  );
}
