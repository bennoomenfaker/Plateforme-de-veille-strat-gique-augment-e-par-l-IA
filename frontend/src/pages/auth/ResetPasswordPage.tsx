import { useState, useEffect, useRef } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { authService, formatApiError } from '../../services/api';
import { passwordError, PASSWORD_HELP } from '../../utils/password';
import { AuthAside, AuthCard, VeilleAILogo, authInputClass, authPrimaryBtnClass, authPrimaryBtnStyle } from '../../components/auth/AuthShell';
import PasswordStrengthMeter from '../../components/auth/PasswordStrengthMeter';

function EyeIcon({ visible }: { visible: boolean }) {
  return visible ? (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 019.543-7c2.268 0 4.312.845 5.858 2.242M6.888 6.888A10.05 10.05 0 003 12a9.953 9.953 0 006 8.268M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  ) : (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0zM2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
    </svg>
  );
}

export default function ResetPasswordPage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [form, setForm] = useState({ new_password: '', confirm: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);
  const pwdRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    pwdRef.current?.focus();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const pwdError = passwordError(form.new_password);
    if (pwdError) {
      setError(pwdError);
      return;
    }
    if (form.new_password !== form.confirm) {
      setError('Les mots de passe ne correspondent pas');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await authService.resetPassword(token!, form.new_password);
      setSuccess(true);
      setTimeout(() => navigate('/login'), 3000);
    } catch (err: unknown) {
      setError(formatApiError(err, 'Token invalide ou expiré'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex" style={{ background: 'var(--va-canvas)' }}>
      <AuthAside
        title="Choisissez un nouveau mot de passe, en toute confiance."
        subtitle="Une phrase de passe longue et imprévisible protège mieux votre espace de veille qu'une combinaison de catégories."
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

        {success ? (
          <div className="text-center py-2" role="status">
            <div
              className="w-14 h-14 mx-auto mb-4 rounded-full flex items-center justify-center"
              style={{ background: 'var(--va-accent-soft)', border: '1px solid var(--va-border)' }}
            >
              <svg className="w-7 h-7" fill="none" stroke="var(--va-accent)" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h1 className="text-xl font-bold mb-2" style={{ color: 'var(--va-text)' }}>Mot de passe réinitialisé !</h1>
            <p className="text-sm leading-relaxed mb-6" style={{ color: 'var(--va-text-muted)' }}>
              Vous allez être redirigé vers la page de connexion.
            </p>
            <Link to="/login" className={`${authPrimaryBtnClass} inline-block text-center`} style={authPrimaryBtnStyle}>
              Aller à la connexion
            </Link>
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-bold mb-1.5" style={{ color: 'var(--va-text)' }}>Nouveau mot de passe</h1>
            <p className="text-sm mb-6" style={{ color: 'var(--va-text-muted)' }}>Choisissez un nouveau mot de passe sécurisé.</p>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="reset-password" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--va-text)' }}>Nouveau mot de passe</label>
                <div className="relative">
                  <input
                    id="reset-password"
                    ref={pwdRef}
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={form.new_password}
                    onChange={e => { setForm({ ...form, new_password: e.target.value }); setError(''); }}
                    placeholder="Minimum 12 caractères"
                    className={`${authInputClass} pr-11`}
                    aria-describedby="reset-password-help"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(v => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-md focus:outline-none focus:ring-2 focus:ring-[var(--va-accent)]"
                    style={{ color: 'var(--va-text-muted)' }}
                    aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                    aria-pressed={showPassword}
                  >
                    <EyeIcon visible={showPassword} />
                  </button>
                </div>
                <p id="reset-password-help" className="text-xs mt-1.5 leading-relaxed" style={{ color: 'var(--va-text-muted)' }}>{PASSWORD_HELP}</p>
                <PasswordStrengthMeter password={form.new_password} describedById="reset-password-strength" />
              </div>

              <div>
                <label htmlFor="reset-confirm" className="block text-sm font-medium mb-1.5" style={{ color: 'var(--va-text)' }}>Confirmer le mot de passe</label>
                <div className="relative">
                  <input
                    id="reset-confirm"
                    type={showConfirm ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={form.confirm}
                    onChange={e => { setForm({ ...form, confirm: e.target.value }); setError(''); }}
                    placeholder="Confirmez le mot de passe"
                    className={`${authInputClass} pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm(v => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-md focus:outline-none focus:ring-2 focus:ring-[var(--va-accent)]"
                    style={{ color: 'var(--va-text-muted)' }}
                    aria-label={showConfirm ? 'Masquer la confirmation' : 'Afficher la confirmation'}
                    aria-pressed={showConfirm}
                  >
                    <EyeIcon visible={showConfirm} />
                  </button>
                </div>
              </div>

              {error && (
                <p className="text-sm text-center" style={{ color: 'var(--va-danger)' }} role="alert">{error}</p>
              )}

              <button type="submit" disabled={loading} className={`${authPrimaryBtnClass} mt-1`} style={authPrimaryBtnStyle}>
                {loading ? 'Réinitialisation…' : 'Réinitialiser le mot de passe'}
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
