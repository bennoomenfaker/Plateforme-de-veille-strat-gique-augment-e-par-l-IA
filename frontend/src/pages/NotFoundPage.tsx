import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { VeilleAILogo, authPrimaryBtnClass, authPrimaryBtnStyle } from '../components/auth/AuthShell';

/**
 * CH-2A PR3 — Page 404 professionnelle.
 * Comportement (brief §9) :
 *  - isLoading : aucun verdict, état de chargement discret (pas de redirection hâtive) ;
 *  - connecté : bouton principal « Retour à mon espace » → getRedirectPath()
 *    (/dashboard individuel, /organisation organisation) ;
 *  - non connecté : bouton principal « Retour à l'accueil » → "/" (page publique,
 *    jamais /login systématique) ;
 *  - aucune boucle : la 404 ne redirige pas, elle propose un lien explicite.
 */
export default function NotFoundPage() {
  const { isAuthenticated, isLoading, getRedirectPath } = useAuth();

  return (
    <main
      className="min-h-screen flex flex-col items-center justify-center px-5 py-12 text-center"
      style={{ background: 'var(--va-canvas)' }}
    >
      <div className="mb-10 self-start sm:self-center">
        <VeilleAILogo />
      </div>

      {/* Illustration : signal perdu / réseau interrompu */}
      <svg viewBox="0 0 320 140" className="w-full max-w-sm mb-2" role="img" aria-label="Signal perdu">
        <defs>
          <linearGradient id="va-404-line" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#C0B7F0" />
            <stop offset="55%" stopColor="#A577FE" stopOpacity="0.7" />
            <stop offset="100%" stopColor="#C0B7F0" stopOpacity="0.25" />
          </linearGradient>
        </defs>
        <path d="M10 70 H110" stroke="url(#va-404-line)" strokeWidth="2" strokeDasharray="6 7" fill="none" />
        <path d="M210 70 H310" stroke="url(#va-404-line)" strokeWidth="2" strokeDasharray="6 7" fill="none" opacity="0.55" />
        <g stroke="#A577FE" strokeWidth="2.2" strokeLinecap="round">
          <path d="M150 52 L170 88" />
          <path d="M170 52 L150 88" />
        </g>
        <circle cx="160" cy="70" r="34" fill="none" stroke="#C0B7F0" strokeOpacity="0.4" strokeWidth="1.2" strokeDasharray="4 5" />
        <circle cx="10" cy="70" r="4" fill="#F6F7FC" />
        <circle cx="310" cy="70" r="4" fill="#F6F7FC" opacity="0.7" />
      </svg>

      <p
        className="text-7xl sm:text-8xl font-extrabold tracking-tight leading-none bg-clip-text text-transparent"
        style={{ backgroundImage: 'var(--gradient-soft)' }}
        aria-hidden="true"
      >
        404
      </p>

      <h1 className="text-2xl font-bold mt-4 mb-2" style={{ color: 'var(--va-text)' }}>
        Cette page est introuvable
      </h1>
      <p className="text-sm leading-relaxed max-w-sm mb-8" style={{ color: 'var(--va-text-muted)' }}>
        La page recherchée n’existe pas ou n’est plus disponible.
      </p>

      {isLoading ? (
        <p className="text-sm flex items-center gap-2" style={{ color: 'var(--va-text-muted)' }} role="status">
          <span
            className="inline-block w-4 h-4 rounded-full border-2 animate-spin"
            style={{ borderColor: 'var(--va-border)', borderTopColor: 'var(--va-accent)' }}
            aria-hidden="true"
          />
          Vérification de votre session…
        </p>
      ) : isAuthenticated ? (
        <Link to={getRedirectPath()} className={`${authPrimaryBtnClass} inline-block w-auto px-8`} style={authPrimaryBtnStyle}>
          Retour à mon espace
        </Link>
      ) : (
        <Link to="/" className={`${authPrimaryBtnClass} inline-block w-auto px-8`} style={authPrimaryBtnStyle}>
          Retour à l’accueil
        </Link>
      )}

      {!isLoading && isAuthenticated && (
        <p className="mt-4">
          <Link to="/" className="text-sm hover:underline" style={{ color: 'var(--va-text-muted)' }}>
            Voir la page d’accueil publique
          </Link>
        </p>
      )}
    </main>
  );
}
