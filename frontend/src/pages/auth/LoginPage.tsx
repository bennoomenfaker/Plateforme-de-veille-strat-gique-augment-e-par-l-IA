import { useState, useCallback, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import api, { formatApiError } from '../../services/api';
import Toast from '../../components/Toast';
import { AuthAside, AuthCard, VeilleAILogo, authInputClass, authPrimaryBtnClass, authPrimaryBtnStyle } from '../../components/auth/AuthShell';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ email: '', mot_de_passe: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'error' | 'success' | 'info' } | null>(null);
  const [loading, setLoading] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    emailRef.current?.focus();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.email.trim() || !form.mot_de_passe.trim()) {
      setToast({ message: 'Veuillez remplir tous les champs', type: 'error' });
      return;
    }
    setLoading(true);
    try {
      const res = await api.post('/auth/login', form);
      // Les jetons sont dans des cookies HttpOnly : seul l'utilisateur est reçu.
      login(res.data.user);
      navigate('/home');
    } catch (err: unknown) {
      const msg =
        err && typeof err === 'object' && 'response' in err
          ? (err as { response?: { data?: { message?: string } } }).response?.data?.message
          : undefined;
      if (msg === 'Compte suspendu') setToast({ message: 'Votre compte a été suspendu', type: 'error' });
      else if (msg === 'Compte inactif') setToast({ message: 'Votre compte est inactif', type: 'error' });
      else setToast({ message: formatApiError(err, 'Email ou mot de passe incorrect'), type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  const closeToast = useCallback(() => setToast(null), []);

  return (
    <div className="min-h-screen flex" style={{ background: 'var(--va-canvas)' }}>
      {toast && <Toast message={toast.message} type={toast.type} onClose={closeToast} />}
      <AuthAside
        title="Anticipez les évolutions de votre environnement."
        subtitle="VeilleAI transforme vos sources en signaux qualifiés, prêts à éclairer vos décisions stratégiques."
        advantages={[
          'Surveiller les sources stratégiques.',
          'Qualifier les informations et leurs preuves.',
          'Transformer les signaux en décisions.',
        ]}
      />

      <AuthCard>
        <div className="mb-7 lg:hidden">
          <VeilleAILogo />
        </div>
        <h1 className="text-2xl font-bold mb-1.5" style={{ color: 'var(--va-text)' }}>Bienvenue sur VeilleAI</h1>
        <p className="text-sm mb-6" style={{ color: 'var(--va-text-muted)' }}>Accédez à votre espace de veille.</p>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate={false}>
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--va-text)' }}>Email</label>
            <input
              id="login-email"
              ref={emailRef}
              type="email"
              autoComplete="email"
              value={form.email}
              onChange={e => { setForm({ ...form, email: e.target.value }); setToast(null); }}
              className={authInputClass}
              placeholder="vous@exemple.com"
              required
            />
          </div>
          <div>
            <label htmlFor="login-password" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--va-text)' }}>Mot de passe</label>
            <div className="relative">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={form.mot_de_passe}
                onChange={e => { setForm({ ...form, mot_de_passe: e.target.value }); setToast(null); }}
                className={`${authInputClass} pr-11`}
                placeholder="••••••••"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(v => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-md focus:outline-none focus:ring-2 focus:ring-[var(--va-accent)]"
                style={{ color: 'var(--va-text-muted)' }}
                aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                aria-pressed={showPassword}
              >
                {showPassword ? (
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 019.543-7c2.268 0 4.312.845 5.858 2.242M6.888 6.888A10.05 10.05 0 003 12a9.953 9.953 0 006 8.268M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                ) : (
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0zM2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                )}
              </button>
            </div>
          </div>
          <div className="text-right">
            <Link to="/forgot-password" className="text-sm transition hover:underline" style={{ color: 'var(--va-text-secondary)' }}>
              Mot de passe oublié ?
            </Link>
          </div>
          <button type="submit" disabled={loading} className={`${authPrimaryBtnClass} mt-1`} style={authPrimaryBtnStyle}>
            {loading ? 'Connexion…' : 'Se connecter'}
          </button>
        </form>

        <div className="mt-7 space-y-2 text-center text-sm">
          <p style={{ color: 'var(--va-text-muted)' }}>
            Pas encore de compte ?{' '}
            <Link to="/register" className="font-medium hover:underline" style={{ color: 'var(--va-text-secondary)' }}>
              Créer un compte individuel
            </Link>
          </p>
          <p>
            <Link to="/register/organisation" className="hover:underline" style={{ color: 'var(--va-text-muted)' }}>
              Créer un compte organisation
            </Link>
          </p>
        </div>
      </AuthCard>
    </div>
  );
}
