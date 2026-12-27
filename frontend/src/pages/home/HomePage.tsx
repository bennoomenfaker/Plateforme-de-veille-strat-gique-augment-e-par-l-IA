import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { getStoredTheme, applyTheme } from '../../utils/theme';

const CONTACT_EMAIL = 'contact@falta.tn';

const pipeline = [
  {
    title: '1. Cadrage',
    text: 'Projet, objectifs, axes et hypothèses de veille.',
  },
  {
    title: '2. Collecte',
    text: 'Sources RSS, API et Web suivies par plans de collecte.',
  },
  {
    title: '3. Traitement',
    text: 'Extraction, nettoyage, déduplication et préparation des documents.',
  },
  {
    title: '4. Qualification',
    text: 'Évaluation CRAAP et règles configurables avant analyse.',
  },
  {
    title: '5. Analyse',
    text: 'Preuves vérifiées, hypothèses, risques, opportunités et synthèse.',
  },
  {
    title: '6. Diffusion',
    text: 'Alertes, notifications, rapports et actions par rôle.',
  },
];

const modes = [
  {
    title: 'Compte individuel',
    text: 'Créez vos projets et suivez votre veille en autonomie, avec les mêmes fonctions projet qu’un compte organisation.',
    href: '/register',
    cta: 'Créer un compte individuel',
  },
  {
    title: 'Organisation',
    text: 'Créez votre organisation, invitez vos membres et attribuez leurs rôles : Propriétaire, Manager, Équipe de veille ou Lecteur.',
    href: '/register/organisation',
    cta: 'Créer une organisation',
  },
];

export default function HomePage() {
  const { isAuthenticated, getRedirectPath } = useAuth();
  const theme = getStoredTheme();

  return (
    <div className="min-h-screen" style={{ background: 'var(--va-canvas)', color: 'var(--va-text)' }}>
      <header
        className="sticky top-0 z-20 border-b"
        style={{ background: 'var(--va-surface)', borderColor: 'var(--va-border)' }}
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5" aria-label="VeilleAI — Falta.tn, accueil">
            <span
              className="flex h-9 w-9 items-center justify-center rounded-xl border text-sm font-bold"
              style={{ background: 'var(--gradient-soft)', borderColor: 'var(--va-border)', color: '#150A35' }}
            >
              V
            </span>
            <span className="leading-tight">
              <span className="block text-sm font-bold">VeilleAI</span>
              <span className="block text-[11px]" style={{ color: 'var(--va-text-muted)' }}>par Falta.tn</span>
            </span>
          </Link>

          <nav className="ml-auto flex flex-wrap items-center gap-2" aria-label="Accès">
            <button
              type="button"
              onClick={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-pressed={theme === 'light'}
              className="rounded-xl border px-3 py-2 text-xs font-semibold"
              style={{ borderColor: 'var(--va-border)', color: 'var(--va-text-secondary)' }}
            >
              {theme === 'dark' ? 'Thème clair' : 'Thème sombre'}
            </button>
            {isAuthenticated ? (
              <Link
                to={getRedirectPath()}
                className="rounded-xl px-4 py-2 text-xs font-bold"
                style={{ background: 'var(--gradient-soft)', color: '#150A35' }}
              >
                Ouvrir mon espace
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="rounded-xl border px-4 py-2 text-xs font-semibold"
                  style={{ borderColor: 'var(--va-border)', color: 'var(--va-text)' }}
                >
                  Se connecter
                </Link>
                <Link
                  to="/register"
                  className="rounded-xl px-4 py-2 text-xs font-bold"
                  style={{ background: 'var(--gradient-soft)', color: '#150A35' }}
                >
                  S’inscrire
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main>
        <section className="mx-auto max-w-6xl px-4 pb-14 pt-12 sm:px-6 sm:pt-16">
          <p className="mb-3 text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--va-accent)' }}>
            Veille stratégique augmentée par l’IA
          </p>
          <h1 className="max-w-3xl text-3xl font-bold leading-tight sm:text-5xl">
            Transformez vos sources en décisions traçables.
          </h1>
          <p className="mt-5 max-w-3xl text-base leading-relaxed sm:text-lg" style={{ color: 'var(--va-text-secondary)' }}>
            VeilleAI aide les individus et les organisations à cadrer leurs questions, collecter des sources,
            traiter et qualifier les documents, analyser les preuves puis diffuser les alertes utiles aux bonnes personnes.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            {isAuthenticated ? (
              <Link
                to={getRedirectPath()}
                className="rounded-xl px-5 py-3 text-sm font-bold"
                style={{ background: 'var(--gradient-soft)', color: '#150A35' }}
              >
                Accéder à mon espace
              </Link>
            ) : (
              <>
                <Link
                  to="/register"
                  className="rounded-xl px-5 py-3 text-sm font-bold"
                  style={{ background: 'var(--gradient-soft)', color: '#150A35' }}
                >
                  Créer un compte
                </Link>
                <Link
                  to="/login"
                  className="rounded-xl border px-5 py-3 text-sm font-semibold"
                  style={{ borderColor: 'var(--va-border)', color: 'var(--va-text)' }}
                >
                  Se connecter
                </Link>
              </>
            )}
          </div>
        </section>

        <section className="border-y" style={{ borderColor: 'var(--va-border)', background: 'var(--va-surface)' }}>
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
            <h2 className="text-xl font-bold sm:text-2xl">Le pipeline VeilleAI</h2>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed" style={{ color: 'var(--va-text-secondary)' }}>
              De la question de veille à la diffusion, chaque étape conserve le lien avec les sources et les preuves.
            </p>
            <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {pipeline.map((step) => (
                <li
                  key={step.title}
                  className="rounded-2xl border p-5"
                  style={{ borderColor: 'var(--va-border)', background: 'var(--va-canvas)' }}
                >
                  <h3 className="text-sm font-bold">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--va-text-secondary)' }}>{step.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <h2 className="text-xl font-bold sm:text-2xl">Choisir son accès</h2>
          <div className="mt-6 grid gap-4 md:grid-cols-2">
            {modes.map((mode) => (
              <article
                key={mode.title}
                className="rounded-2xl border p-6"
                style={{ borderColor: 'var(--va-border)', background: 'var(--va-surface)' }}
              >
                <h3 className="text-base font-bold">{mode.title}</h3>
                <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--va-text-secondary)' }}>{mode.text}</p>
                <Link
                  to={mode.href}
                  className="mt-5 inline-flex rounded-xl border px-4 py-2.5 text-xs font-bold"
                  style={{ borderColor: 'var(--va-border-strong)', color: 'var(--va-text)' }}
                >
                  {mode.cta}
                </Link>
              </article>
            ))}
          </div>

          <div
            className="mt-8 rounded-2xl border p-6 sm:flex sm:items-center sm:justify-between sm:gap-6"
            style={{ borderColor: 'var(--va-border)', background: 'var(--va-surface)' }}
          >
            <div>
              <h3 className="text-base font-bold">Contact us</h3>
              <p className="mt-1 text-sm" style={{ color: 'var(--va-text-secondary)' }}>
                Une question sur VeilleAI ou Falta.tn ? Écrivez-nous à{' '}
                <a className="font-semibold underline" href={`mailto:${CONTACT_EMAIL}`} style={{ color: 'var(--va-accent)' }}>
                  {CONTACT_EMAIL}
                </a>
                .
              </p>
            </div>
            <p className="mt-3 text-sm sm:mt-0" style={{ color: 'var(--va-text-muted)' }}>
              Falta.tn — Technopark Manouba
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t" style={{ borderColor: 'var(--va-border)', background: 'var(--va-surface)' }}>
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-5 text-xs sm:px-6" style={{ color: 'var(--va-text-muted)' }}>
          <p>© 2026 Falta.tn — Tous droits réservés.</p>
          <p>VeilleAI, fondé par Falta.tn · Technopark Manouba</p>
        </div>
      </footer>
    </div>
  );
}
