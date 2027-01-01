import { useState, useCallback, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api, { formatApiError } from '../../services/api';
import Toast from '../../components/Toast';
import { AuthAside, AuthCard, VeilleAILogo, authInputClass, authPrimaryBtnClass, authPrimaryBtnStyle } from '../../components/auth/AuthShell';

export default function RegisterPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ nom: '', email: '' });
  const [toast, setToast] = useState<{ message: string; type: 'error' | 'success' | 'info' } | null>(null);
  const [loading, setLoading] = useState(false);
  const [created, setCreated] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nom.trim() || !form.email.trim()) {
      setToast({ message: 'Veuillez remplir tous les champs', type: 'error' });
      return;
    }
    setLoading(true);
    try {
      await api.post('/auth/register', { nom: form.nom, email: form.email });
      setCreated(true);
      setToast({ message: 'Compte créé ! Vérifiez votre email pour définir votre mot de passe.', type: 'success' });
      setTimeout(() => navigate('/login'), 4000);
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
        title="Créez votre espace de veille."
        subtitle="Surveillez vos sources, qualifiez l'information et suivez les signaux qui comptent pour vous."
        advantages={[
          'Surveiller les sources stratégiques.',
          'Qualifier les informations et leurs preuves.',
          'Transformer les signaux en décisions.',
        ]}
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
              définir votre mot de passe. Cliquez sur le lien reçu, puis connectez-vous.
            </p>
            <Link
              to="/login"
              className={`${authPrimaryBtnClass} inline-block text-center`}
              style={authPrimaryBtnStyle}
            >
              Aller à la connexion
            </Link>
          </div>
        ) : (
          <>
            <div className="mb-7 lg:hidden">
              <VeilleAILogo />
            </div>
            <h1 className="text-2xl font-bold mb-1.5 text-center" style={{ color: 'var(--va-text)' }}>Créez votre compte</h1>
            <p className="text-sm mb-5 text-center" style={{ color: 'var(--va-text-muted)' }}>Pour votre usage personnel.</p>
            <nav aria-label="Type de compte" className="grid grid-cols-2 gap-1 mb-6 p-1 rounded-[var(--va-radius-control)] text-center text-sm font-semibold" style={{ background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)' }}>
              <Link to="/register" aria-current={true ? 'page' : undefined} className="py-2 rounded-lg" style={true ? authPrimaryBtnStyle : { color: 'var(--va-text-muted)' }}>Individuel</Link>
              <Link to="/register/organisation" aria-current={false ? 'page' : undefined} className="py-2 rounded-lg" style={false ? authPrimaryBtnStyle : { color: 'var(--va-text-muted)' }}>Organisation</Link>
            </nav>


            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="register-name" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--va-text)' }}>Nom complet</label>
                <input
                  id="register-name"
                  ref={nameRef}
                  type="text"
                  autoComplete="name"
                  value={form.nom}
                  onChange={e => setForm({ ...form, nom: e.target.value })}
                  className={authInputClass}
                  placeholder="Votre nom"
                  required
                />
              </div>
              <div>
                <label htmlFor="register-email" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--va-text)' }}>Email</label>
                <input
                  id="register-email"
                  type="email"
                  autoComplete="email"
                  value={form.email}
                  onChange={e => setForm({ ...form, email: e.target.value })}
                  className={authInputClass}
                  placeholder="vous@exemple.com"
                  required
                />
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--va-text-muted)' }}>
                Un email vous sera envoyé pour définir votre mot de passe.
              </p>
              <button type="submit" disabled={loading} className={`${authPrimaryBtnClass} mt-1`} style={authPrimaryBtnStyle}>
                {loading ? 'Création…' : 'Créer mon compte'}
              </button>
            </form>

            <div className="mt-7 space-y-2 text-center text-sm">
              <p style={{ color: 'var(--va-text-muted)' }}>
                Déjà un compte ?{' '}
                <Link to="/login" className="font-medium hover:underline" style={{ color: 'var(--va-text-secondary)' }}>Se connecter</Link>
              </p>
            </div>
          </>
        )}
      </AuthCard>
    </div>
  );
}
