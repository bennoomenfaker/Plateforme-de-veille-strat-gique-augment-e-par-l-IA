import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { authService } from '../../services/api';
import { AuthAside, AuthCard, VeilleAILogo, authInputClass, authPrimaryBtnClass, authPrimaryBtnStyle } from '../../components/auth/AuthShell';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    emailRef.current?.focus();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await authService.forgotPassword(email);
      setSent(true);
    } catch (err: unknown) {
      const msg =
        err && typeof err === 'object' && 'response' in err
          ? (err as { response?: { data?: { message?: string } } }).response?.data?.message
          : undefined;
      setError(msg || 'Une erreur est survenue. Réessayez plus tard.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex" style={{ background: 'var(--va-canvas)' }}>
      <AuthAside
        title="Retrouvez l'accès à votre espace de veille."
        subtitle="Un lien sécurisé vous permettra de définir un nouveau mot de passe et de reprendre vos signaux là où vous les aviez laissés."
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

        {sent ? (
          <div className="text-center py-2" role="status">
            <div
              className="w-14 h-14 mx-auto mb-4 rounded-full flex items-center justify-center"
              style={{ background: 'var(--va-accent-soft)', border: '1px solid var(--va-border)' }}
            >
              <svg className="w-7 h-7" fill="none" stroke="var(--va-accent)" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.9 5.3a2 2 0 002.2 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              </svg>
            </div>
            <h1 className="text-xl font-bold mb-2" style={{ color: 'var(--va-text)' }}>Email envoyé !</h1>
            <p className="text-sm leading-relaxed mb-6" style={{ color: 'var(--va-text-muted)' }}>
              Si un compte existe avec cette adresse, vous recevrez un email de réinitialisation.
            </p>
            <Link to="/login" className={`${authPrimaryBtnClass} inline-block text-center`} style={authPrimaryBtnStyle}>
              Retour à la connexion
            </Link>
          </div>
        ) : (
          <>
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center mb-5"
              style={{ background: 'var(--gradient-soft)', boxShadow: 'var(--va-shadow-accent)' }}
              aria-hidden="true"
            >
              <svg className="w-6 h-6" fill="none" stroke="#150A35" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 00-2 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
            </div>
            <h1 className="text-2xl font-bold mb-1.5" style={{ color: 'var(--va-text)' }}>Réinitialiser votre accès</h1>
            <p className="text-sm mb-6" style={{ color: 'var(--va-text-muted)' }}>
              Entrez votre email : nous vous enverrons un lien pour définir un nouveau mot de passe.
            </p>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="forgot-email" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--va-text)' }}>Adresse email</label>
                <input
                  id="forgot-email"
                  ref={emailRef}
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={e => { setEmail(e.target.value); setError(''); }}
                  placeholder="votre@email.com"
                  className={authInputClass}
                />
              </div>

              {error && (
                <p className="text-sm text-center" style={{ color: 'var(--va-danger)' }} role="alert">{error}</p>
              )}

              <button type="submit" disabled={loading} className={`${authPrimaryBtnClass} mt-1`} style={authPrimaryBtnStyle}>
                {loading ? 'Envoi…' : 'Envoyer le lien'}
              </button>
              <div className="text-center pt-1">
                <Link to="/login" className="text-sm hover:underline" style={{ color: 'var(--va-text-secondary)' }}>
                  ← Retour à la connexion
                </Link>
              </div>
            </form>
          </>
        )}
      </AuthCard>
    </div>
  );
}
