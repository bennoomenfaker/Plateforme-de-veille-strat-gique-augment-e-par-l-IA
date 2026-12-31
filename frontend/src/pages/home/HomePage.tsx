import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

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

const analysisMethods = [
  { name: 'Nettoyage et déduplication', detail: 'Normalisation et rapprochement des documents pour réduire les répétitions avant analyse.' },
  { name: 'CRAAP et qualification', detail: 'Fraîcheur, pertinence, autorité, exactitude et intention; les règles conservent les cas à revoir au lieu de les masquer.' },
  { name: 'Preuves et triangulation', detail: 'Les citations restent rattachées à leurs documents. Les sources indépendantes et contradictions aident à qualifier le niveau de preuve.' },
  { name: 'Tendances et signaux faibles', detail: 'Les volumes et évolutions temporelles servent à repérer des changements possibles. Un signal est une piste à vérifier, pas une prédiction certaine.' },
  { name: 'Criticité et décision', detail: 'La matrice Probabilité × Impact (P×I) hiérarchise les risques; les dimensions détaillées et hypothèses restent visibles pour l’analyste.' },
  { name: 'Nuage et réseau d’entités', detail: 'Le nuage compte les documents associés à un thème ou une entité. Le réseau compte les documents où deux entités coapparaissent.' },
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
              style={{ background: 'var(--gradient-soft)', borderColor: 'var(--va-border)', color: 'var(--va-text)' }}
            >
              V
            </span>
            <span className="leading-tight">
              <span className="block text-sm font-bold">VeilleAI</span>
              <span className="block text-[11px]" style={{ color: 'var(--va-text-muted)' }}>par Falta.tn</span>
            </span>
          </Link>

          <nav className="ml-auto flex flex-wrap items-center gap-2" aria-label="Accès">
            {isAuthenticated ? (
              <Link
                to={getRedirectPath()}
                className="rounded-xl px-4 py-2 text-xs font-bold"
                style={{ background: 'var(--gradient-soft)', color: 'var(--va-text)' }}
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
                  style={{ background: 'var(--gradient-soft)', color: 'var(--va-text)' }}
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
                style={{ background: 'var(--gradient-soft)', color: 'var(--va-text)' }}
              >
                Accéder à mon espace
              </Link>
            ) : (
              <>
                <Link
                  to="/register"
                  className="rounded-xl px-5 py-3 text-sm font-bold"
                  style={{ background: 'var(--gradient-soft)', color: 'var(--va-text)' }}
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

        <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6" aria-labelledby="methods-title">
          <p className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--va-accent)' }}>Méthodes d’analyse</p>
          <h2 id="methods-title" className="mt-2 text-xl font-bold sm:text-2xl">Comment VeilleAI transforme l’information</h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed" style={{ color: 'var(--va-text-secondary)' }}>
            Les calculs organisent et priorisent les éléments disponibles. Ils ne remplacent pas la vérification des sources ni la validation humaine; chaque résultat doit être lu avec ses preuves, sa période et ses limites.
          </p>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {analysisMethods.map((method) => (
              <article key={method.name} className="rounded-2xl border p-5" style={{ borderColor: 'var(--va-border)', background: 'var(--va-surface)' }}>
                <h3 className="text-sm font-bold">{method.name}</h3>
                <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--va-text-secondary)' }}>{method.detail}</p>
              </article>
            ))}
          </div>
          <div className="mt-5 rounded-2xl border p-5" style={{ borderColor: 'var(--va-border)', background: 'var(--va-surface)' }}>
            <h3 className="text-sm font-bold">Ce que signifient les scores</h3>
            <ul className="mt-2 grid gap-2 text-sm leading-relaxed sm:grid-cols-2" style={{ color: 'var(--va-text-secondary)' }}>
              <li><strong>P×I</strong> est un classement ordinal de criticité, pas une probabilité de perte.</li>
              <li><strong>Une cooccurrence</strong> signifie « présent dans les mêmes documents », pas « cause » ou « partenariat ».</li>
              <li><strong>Une tendance</strong> ou un signal faible est un indice calculé à partir de la collecte observée, sensible au volume et aux sources.</li>
              <li><strong>Une recommandation IA</strong> reste à examiner et valider par une personne habilitée.</li>
            </ul>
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
              <h3 className="text-base font-bold">Contact us — Falta.tn</h3>
              <p className="mt-1 text-sm" style={{ color: 'var(--va-text-secondary)' }}>
                Une question sur VeilleAI ou Falta.tn ? Retrouvez-nous sur{' '}
                <a className="font-semibold underline" href="https://falta.tn" target="_blank" rel="noreferrer" style={{ color: 'var(--va-accent)' }}>
                  falta.tn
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
