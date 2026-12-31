import { useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import Layout from '../../components/layout/Layout';
import { authService } from '../../services/api';
import { passwordError, PASSWORD_HELP } from '../../utils/password';

export default function ProfilePage() {
  const { user, updateUser } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [nom, setNom] = useState(user?.nom ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [msg, setMsg]     = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);

  const inputStyle: React.CSSProperties = {
    background: 'var(--va-surface-sunken)', border: '1px solid var(--va-border)',
    borderRadius: '0.75rem', color: '#1F1A3D', width: '100%',
    padding: '0.625rem 1rem', fontSize: '0.875rem', outline: 'none',
  };

  const passwordStyle: React.CSSProperties = {
    ...inputStyle, paddingRight: '2.75rem',
  };

  const eyeButtonStyle: React.CSSProperties = {
    position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)',
    background: 'transparent', border: 'none', cursor: 'pointer',
    color: 'var(--va-text-muted)', display: 'flex', alignItems: 'center', padding: 0,
  };

  const cardStyle: React.CSSProperties = {
    background: 'var(--va-surface)', border: '1px solid var(--va-border)',
    borderRadius: '1rem', padding: '1.5rem',
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true); setMsg(''); setError('');
    try {
      const res = await authService.updateProfile({ nom });
      const updatedUser = { ...user, ...res.data } as typeof user;
      if (updatedUser) updateUser(updatedUser);
      setMsg('Profil mis à jour avec succès');
    } catch (err: any) {
      setError(err?.response?.data?.message ?? 'Erreur lors de la mise à jour');
    } finally {
      setLoading(false);
    }
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true); setMsg(''); setError('');
    try {
      const res = await authService.uploadAvatar(file);
      const updatedUser = { ...user, ...res.data } as typeof user;
      if (updatedUser) updateUser(updatedUser);
      setMsg('Photo de profil mise à jour');
    } catch (err: any) {
      setError(err?.response?.data?.message ?? 'Erreur upload photo');
    } finally {
      setLoading(false);
    }
  };

  const avatarSrc = user?.photo_url
    ? (user.photo_url.startsWith('http') ? user.photo_url : `/api${user.photo_url}`)
    : null;

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true); setMsg(''); setError('');
    const pwdError = passwordError(newPassword);
    if (pwdError) {
      setError(pwdError);
      setLoading(false);
      return;
    }
    try {
      await authService.changePassword({ currentPassword, newPassword });
      setMsg('Mot de passe modifié avec succès');
      setCurrentPassword(''); setNewPassword('');
    } catch (err: any) {
      setError(err?.response?.data?.message ?? 'Erreur lors du changement');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-2xl mx-auto">

        {/* Header */}
        <div className="mb-8">
          <p className="text-xs font-semibold uppercase tracking-widest mb-2"
            style={{ color: 'var(--va-accent-text)' }}>Mon compte</p>
          <h1 className="text-2xl font-bold" style={{ color: '#1F1A3D' }}>Profil</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--va-text-muted)' }}>
            Gérez vos informations personnelles
          </p>
        </div>

        {/* Messages */}
        {msg && (
          <div className="mb-4 px-4 py-3 rounded-xl text-sm font-medium"
            style={{ background: 'rgba(16,185,129,0.1)', color: 'var(--va-success)',
                     border: '1px solid rgba(16,185,129,0.2)' }}>
            ✅ {msg}
          </div>
        )}
        {error && (
          <div className="mb-4 px-4 py-3 rounded-xl text-sm font-medium"
            style={{ background: 'rgba(239,68,68,0.1)', color: 'var(--va-danger)',
                     border: '1px solid rgba(239,68,68,0.2)' }}>
            ❌ {error}
          </div>
        )}

        {/* Avatar + info */}
        <div style={{ ...cardStyle, marginBottom: '1.5rem' }}>
          <div className="flex items-center gap-4 mb-6">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="w-14 h-14 rounded-2xl flex items-center justify-center text-xl font-bold text-white shrink-0 overflow-hidden relative group"
              style={{ background: 'var(--gradient-soft)' }}
            >
              {avatarSrc ? (
                <img src={avatarSrc} alt="" className="w-full h-full object-cover" />
              ) : (
                user?.nom?.charAt(0).toUpperCase()
              )}
              <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 text-[10px] flex items-center justify-center">Modifier</span>
            </button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} />
            <div>
              <p className="font-bold text-lg" style={{ color: '#1F1A3D' }}>{user?.nom}</p>
              <p className="text-sm" style={{ color: 'var(--va-text-muted)' }}>{user?.email}</p>
              <span className="inline-block text-xs px-2.5 py-0.5 rounded-full mt-1"
                style={{ background: 'rgba(165,119,255,0.1)', color: 'var(--va-text-secondary)',
                         border: '1px solid rgba(165,119,255,0.2)' }}>
                {user?.type_utilisateur}
              </span>
            </div>
          </div>

          <form onSubmit={handleUpdateProfile} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider mb-1.5"
                style={{ color: 'var(--va-text-secondary)' }}>Nom complet</label>
              <input
                style={inputStyle}
                value={nom}
                onChange={e => setNom(e.target.value)}
                placeholder="Votre nom"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider mb-1.5"
                style={{ color: 'var(--va-text-secondary)' }}>Email</label>
              <input
                style={{ ...inputStyle, opacity: 0.5, cursor: 'not-allowed' }}
                value={user?.email ?? ''}
                disabled
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2 rounded-xl text-sm font-bold text-white transition"
              style={{
                background: 'var(--gradient-soft)',
                opacity: loading ? 0.6 : 1,
              }}>
              {loading ? 'Sauvegarde...' : 'Sauvegarder'}
            </button>
          </form>
        </div>

        {/* Changer mot de passe */}
        <div style={cardStyle}>
          <div className="flex items-center gap-2 mb-4">
            <svg className="w-4 h-4" style={{ color: 'var(--va-text-muted)' }} fill="none"
              stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
            <h2 className="text-sm font-bold" style={{ color: '#1F1A3D' }}>Changer le mot de passe</h2>
          </div>

          <form onSubmit={handleChangePassword} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider mb-1.5"
                style={{ color: 'var(--va-text-secondary)' }}>Mot de passe actuel</label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showCurrentPassword ? 'text' : 'password'}
                  style={passwordStyle}
                  value={currentPassword}
                  onChange={e => setCurrentPassword(e.target.value)}
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPassword(v => !v)}
                  style={eyeButtonStyle}
                  aria-label={showCurrentPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                  title={showCurrentPassword ? 'Masquer' : 'Afficher'}
                >
                  {showCurrentPassword ? (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                    </svg>
                  ) : (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                    </svg>
                  )}
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider mb-1.5"
                style={{ color: 'var(--va-text-secondary)' }}>Nouveau mot de passe</label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  style={passwordStyle}
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword(v => !v)}
                  style={eyeButtonStyle}
                  aria-label={showNewPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                  title={showNewPassword ? 'Masquer' : 'Afficher'}
                >
                  {showNewPassword ? (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                    </svg>
                  ) : (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                    </svg>
                  )}
                </button>
              </div>
              <p className="text-xs mt-1.5" style={{ color: 'var(--va-text-muted)' }}>{PASSWORD_HELP}</p>
            </div>
            <button
              type="submit"
              disabled={loading || !currentPassword || !newPassword}
              className="px-5 py-2 rounded-xl text-sm font-bold text-white transition"
              style={{
                background: 'var(--gradient-soft)',
                opacity: (loading || !currentPassword || !newPassword) ? 0.5 : 1,
              }}>
              {loading ? 'Modification...' : 'Modifier le mot de passe'}
            </button>
          </form>
        </div>

      </div>
    </Layout>
  );
}
