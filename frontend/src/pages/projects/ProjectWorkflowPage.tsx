import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import Layout from '../../components/layout/Layout';
import ProjectCycleNav from '../../components/layout/ProjectCycleNav';
import api from '../../services/api';

const CARD: React.CSSProperties = {
  background: '#161b27',
  border: '1px solid #1e2535',
  borderRadius: '1rem',
};

const phases = [
  {
    number: '01',
    title: 'Cadrage et plans de veille',
    kind: 'Configuration projet',
    color: '#93c5fd',
    text: 'Le projet définit la problématique, les objectifs, les axes, les hypothèses, les sources et les plans de collecte. Les requêtes avancées sont versionnées et peuvent être simulées pour expliquer les documents retenus, rejetés ou à vérifier.',
    action: 'Les plans et règles sont configurables; une simulation n’exécute pas une collecte.',
    to: (id: string) => `/projects/${id}`,
    link: 'Voir le cadrage',
  },
  {
    number: '02',
    title: 'Collecte',
    kind: 'Planifiée ou manuelle',
    color: '#60a5fa',
    text: 'Les connecteurs existants incluent RSS, Web, API REST et fichiers/imports pris en charge. Les éléments bruts et l’historique des jobs sont conservés; les doublons et erreurs sont tracés plutôt que masqués.',
    action: 'Un plan peut être lancé manuellement ou programmé (ON_DEMAND, quotidien, hebdomadaire, mensuel).',
    to: (id: string) => `/projects/${id}/raw-items`,
    link: 'Consulter la collecte',
  },
  {
    number: '03',
    title: 'Traitement puis qualification',
    kind: 'Enchaînement backend',
    color: '#34d399',
    text: 'Le backend nettoie et extrait le contenu, détecte langue, qualité, publicités et doublons/quasi-doublons, puis persiste le document traité. La qualification associée classe le document KEEP, REVIEW ou EXCLUDE selon les règles du projet; les décisions sont expliquées et historisées.',
    action: 'Le traitement appelle la qualification après persistance; traitement et requalification peuvent aussi être relancés séparément.',
    to: (id: string) => `/projects/${id}/processed`,
    link: 'Voir les documents traités',
  },
  {
    number: '04',
    title: 'Revue humaine des cas REVIEW',
    kind: 'Contrôle humain',
    color: '#fbbf24',
    text: 'Une qualification automatique REVIEW reste distincte d’une décision humaine. L’analyste peut approuver ou refuser la qualification courante; la décision est historisée. Seuls KEEP et REVIEW approuvés sont éligibles à l’enrichissement; EXCLUDE, REVIEW refusés ou non examinés sont bloqués.',
    action: 'Une approbation n’enrichit pas automatiquement le document : l’analyste lance ensuite l’enrichissement.',
    to: (id: string) => `/projects/${id}/review`,
    link: 'Ouvrir la revue',
  },
  {
    number: '05',
    title: 'Évaluation CRAAP disponible',
    kind: 'Règles et revue',
    color: '#c4b5fd',
    text: 'Le moteur déterministe CRAAP V1 calcule les dimensions Currency (fraîcheur, à partir de la date de publication et du profil de veille) et Relevance (copie de la qualification courante KEEP/REVIEW/EXCLUDE). Une date manquante ou douteuse donne UNKNOWN, pas un score inventé.',
    action: 'Ne pas assimiler CRAAP V1 à une évaluation automatisée complète des cinq dimensions : Authority, Accuracy et Purpose ne sont pas calculées par ce moteur de règles.',
    to: (id: string) => `/projects/${id}/craap`,
    link: 'Voir CRAAP',
  },
  {
    number: '06',
    title: 'Enrichissement par LLM',
    kind: 'Action distincte',
    color: '#a78bfa',
    text: 'L’analyse documentaire passe par deux étapes : proposition de faits et citations candidates, puis vérification exacte des citations dans le texte côté backend. Une analyse stratégique LLM ne suit que pour les faits vérifiés; sans citation vérifiée, le second appel et la conclusion stratégique sont omis.',
    action: 'L’enrichissement se lance depuis son écran ou un plan; il n’est pas lancé par le scheduler de collecte. Aucune clé LLM n’est exposée dans le navigateur.',
    to: (id: string) => `/projects/${id}/enriched`,
    link: 'Ouvrir l’enrichissement IA',
  },
  {
    number: '07',
    title: 'Preuves, QCV et signaux',
    kind: 'Calculs backend',
    color: '#f472b6',
    text: 'Les citations exactes deviennent des preuves traçables. Le QCV agrège les preuves pour et contre une hypothèse; les signaux faibles et tendances sont des heuristiques distinctes. Les réponses aux questions de veille séparent un verdict déterministe d’une interprétation LLM optionnelle.',
    action: 'Les signaux utilisent entités et sujets issus de l’enrichissement : ce ne sont ni des faits certifiés ni des conclusions de vérité.',
    to: (id: string) => `/projects/${id}/synthesis`,
    link: 'Explorer la synthèse',
  },
  {
    number: '08',
    title: 'Décision et diffusion',
    kind: 'Revue analyste / décideur',
    color: '#fb923c',
    text: 'L’analyste examine les preuves, contradictions, limites et signaux. Les risques structurés sont renseignés avec probabilité et impact; le backend calcule alors P × I. Les dashboards, alertes et rapports rendent les résultats consultables selon les permissions métier.',
    action: 'Une proposition générée par IA n’est pas une validation humaine ni une décision automatiquement approuvée.',
    to: (id: string) => `/projects/${id}/decisions`,
    link: 'Voir les décisions',
  },
];

function SectionTitle({ eyebrow, title, description }: { eyebrow: string; title: string; description?: string }) {
  return (
    <div className="mb-4">
      <p className="text-[10px] font-bold uppercase tracking-[0.18em]" style={{ color: '#60a5fa' }}>{eyebrow}</p>
      <h2 className="text-lg font-bold text-white mt-1">{title}</h2>
      {description && <p className="text-xs mt-1 leading-relaxed" style={{ color: '#9ca3af' }}>{description}</p>}
    </div>
  );
}

export default function ProjectWorkflowPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const { data: project } = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => api.get(`/projects/${projectId}`).then((response) => response.data),
    enabled: !!projectId,
  });

  return (
    <Layout>
      <div className="p-4 sm:p-8 max-w-6xl mx-auto">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
          <div>
            <Link to={`/projects/${projectId}`} className="text-xs hover:underline" style={{ color: '#93c5fd' }}>
              ← Retour au projet
            </Link>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] mt-4" style={{ color: '#60a5fa' }}>
              Guide de lecture · {project?.nom ?? 'VeilleAI'}
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-white mt-1">Comprendre le pipeline de veille</h1>
            <p className="text-sm mt-2 max-w-3xl leading-relaxed" style={{ color: '#9ca3af' }}>
              Qui fait quoi entre règles métier, LLM et analyste ? Quels passages sont automatiques, lesquels sont lancés manuellement, et où peut-on réellement configurer le cycle ?
            </p>
          </div>
        </div>

        {projectId && <ProjectCycleNav projectId={projectId} />}

        <section className="p-5 sm:p-6 mb-6" style={{ ...CARD, borderColor: 'rgba(251,191,36,0.35)', background: 'linear-gradient(135deg,rgba(245,158,11,0.08),#161b27 58%)' }}>
          <div className="flex items-start gap-3">
            <span className="w-7 h-7 rounded-lg flex items-center justify-center text-sm font-black shrink-0" style={{ color: '#fbbf24', background: 'rgba(245,158,11,0.14)' }}>!</span>
            <div>
              <h2 className="text-sm font-bold text-white">Transition des phases : navigation libre, orchestration partielle</h2>
              <p className="text-xs mt-2 leading-relaxed" style={{ color: '#d1d5db' }}>
                Les écrans du cycle sont des liens directs : aucun ordre obligatoire ni statut central « phase terminée » ne bloque l’accès à l’étape suivante. Le backend automatise certains passages — traitement puis qualification après collecte — mais la collecte, la revue humaine et l’enrichissement restent des tâches distinctes. Il n’existe pas encore de workflow global configurable de bout en bout.
              </p>
              <p className="text-[11px] mt-2 leading-relaxed" style={{ color: '#fcd34d' }}>
                L’étiquette « Vérifier pipeline IA » ne lance pas l’enrichissement : pour exécuter les analyses LLM, utilisez l’action dédiée « Lancer l’enrichissement IA ».
              </p>
            </div>
          </div>
        </section>

        <section className="mb-8">
          <SectionTitle eyebrow="De l’information à l’aide à la décision" title="Les étapes réellement branchées" description="Une étape peut être automatique sans que tout le cycle le soit. Les liens ouvrent les écrans existants de ce projet." />
          <div className="space-y-3">
            {phases.map((phase) => (
              <article key={phase.number} className="p-4 sm:p-5" style={CARD}>
                <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                  <span className="text-sm font-black px-2.5 py-1 rounded-lg shrink-0 w-fit" style={{ color: phase.color, background: `${phase.color}18` }}>{phase.number}</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-white">{phase.title}</h3>
                      <span className="text-[9px] uppercase font-bold tracking-wider px-2 py-1 rounded-full" style={{ color: phase.color, background: `${phase.color}12`, border: `1px solid ${phase.color}35` }}>{phase.kind}</span>
                    </div>
                    <p className="text-xs mt-2 leading-relaxed" style={{ color: '#cbd5e1' }}>{phase.text}</p>
                    <p className="text-[11px] mt-2 leading-relaxed" style={{ color: '#94a3b8' }}><strong style={{ color: '#e5e7eb' }}>À retenir : </strong>{phase.action}</p>
                    <Link to={phase.to(projectId ?? '')} className="inline-flex text-[11px] font-semibold mt-3 hover:underline" style={{ color: '#93c5fd' }}>{phase.link} →</Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="grid grid-cols-1 xl:grid-cols-2 gap-4 mb-8">
          <div className="p-5 sm:p-6" style={CARD}>
            <SectionTitle eyebrow="Rôle de l’IA générative" title="Le LLM propose; le backend vérifie ce qu’il peut vérifier" />
            <div className="space-y-3 text-xs leading-relaxed" style={{ color: '#cbd5e1' }}>
              <p><strong className="text-white">Enrichissement documentaire en deux temps.</strong> Le LLM propose des faits, des citations et une analyse. Le serveur valide le format et le contexte, puis recherche chaque citation mot pour mot dans le document. La deuxième analyse n’utilise que les faits dont une citation a été vérifiée.</p>
              <p><strong className="text-white">Ce que le modèle estime :</strong> pertinence, entités et sujets, sentiment, impact sur une hypothèse, polarité et interprétation stratégique. Ces sorties sont des jugements du modèle, pas des mesures de vérité ou une validation humaine.</p>
              <p><strong className="text-white">Q&A de veille :</strong> le verdict et la suffisance sont calculés avant l’appel LLM. L’interprétation narrative est optionnelle, ne peut pas contredire le verdict et disparaît proprement si le service IA est indisponible.</p>
              <p className="p-3 rounded-xl" style={{ background: '#0f1117', border: '1px solid #1e2535', color: '#fcd34d' }}><strong>Limite :</strong> l’existence exacte d’une citation ne prouve pas que le résumé de cette citation est fidèle, ni que la polarité proposée par le modèle est correcte. L’analyste garde le dernier mot.</p>
            </div>
          </div>

          <div className="p-5 sm:p-6" style={CARD}>
            <SectionTitle eyebrow="Règles d’évaluation" title="Ne pas confondre les dimensions" description="Les indicateurs répondent à des questions différentes et ne doivent pas être fusionnés en un score unique." />
            <div className="space-y-2.5 text-xs">
              <div className="p-3 rounded-xl" style={{ background: '#0f1117' }}><strong className="text-white">Fiabilité de source :</strong><span style={{ color: '#cbd5e1' }}> registre A–E (UNKNOWN si non évaluée), distincte de la pertinence du contenu.</span></div>
              <div className="p-3 rounded-xl" style={{ background: '#0f1117' }}><strong className="text-white">Preuve :</strong><span style={{ color: '#cbd5e1' }}> citation candidate vérifiée par correspondance exacte; les citations introuvables sont rejetées.</span></div>
              <div className="p-3 rounded-xl" style={{ background: '#0f1117' }}><strong className="text-white">Corroboration QCV :</strong><span style={{ color: '#cbd5e1' }}> dans l’évaluation QCV d’une hypothèse, les domaines partageant la même citation exacte (même hash) sont regroupés; les reprises identiques ne comptent pas comme voix indépendantes supplémentaires.</span></div>
              <div className="p-3 rounded-xl" style={{ background: '#0f1117' }}><strong className="text-white">CRAAP V1 :</strong><span style={{ color: '#cbd5e1' }}> règles déterministes observées pour Currency et Relevance; les trois autres dimensions du cadre ne sont pas calculées par ce moteur de règles.</span></div>
              <div className="p-3 rounded-xl" style={{ background: '#0f1117' }}><strong className="text-white">Risque :</strong><span style={{ color: '#cbd5e1' }}> la probabilité et l’impact sont renseignés et justifiés séparément; P × I est ensuite calculé par le backend.</span></div>
            </div>
          </div>
        </section>

        <section className="p-5 sm:p-6 mb-8" style={CARD}>
          <SectionTitle eyebrow="Quelques règles concrètes" title="QCV et détection des signaux faibles" description="Calculs backend déterministes à partir de données qui peuvent, en amont, contenir des estimations LLM." />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl" style={{ background: '#0f1117', border: '1px solid #1e2535' }}>
              <h3 className="text-xs font-bold text-white">QCV — soutien d’une hypothèse</h3>
              <p className="text-xs mt-2 leading-relaxed" style={{ color: '#cbd5e1' }}>Score pondéré E = Σ(wᵢ × pᵢ) / Σwᵢ, où w = fiabilité de la source × pertinence et p vaut +1 (soutient), 0 (neutre) ou −1 (contredit). Les preuves sous le seuil de pertinence sont exclues du calcul; leur présence reste traçable. Le statut exige par défaut trois sources indépendantes, avec exception configurable pour une source officielle de grade suffisant.</p>
              <p className="text-[11px] mt-2" style={{ color: '#93c5fd' }}>Défauts QCV : pertinence minimale 0,5; seuils SUPPORT ≥ 0,4, partiel ≥ 0,1, contradiction ≤ −0,4. Ils sont configurables par projet.</p>
              <p className="text-[11px] mt-2" style={{ color: '#fbbf24' }}>Le QCV est un indicateur de cohérence des preuves, pas une probabilité de vérité; il est déterministe sur des entrées dont certaines (notamment la pertinence) viennent du LLM.</p>
            </div>
            <div className="p-4 rounded-xl" style={{ background: '#0f1117', border: '1px solid #1e2535' }}>
              <h3 className="text-xs font-bold text-white">Signal faible — score heuristique</h3>
              <p className="text-xs mt-2 leading-relaxed" style={{ color: '#cbd5e1' }}>Le service compare 14 jours récents à la fenêtre précédente (J−60 à J−14), sur un historique de 90 jours. Il combine nouveauté (30 %), croissance (30 %), présence multisource (25 %) et fréquence (15 %); les candidats sont gardés à partir de 0,30.</p>
              <p className="text-[11px] mt-2" style={{ color: '#93c5fd' }}>Tendance : comparaison de 30 jours à 30 jours précédents; hausse au-delà de +20 %, baisse au-dessous de −20 %, émergence si la période précédente est à zéro.</p>
              <p className="text-[11px] mt-2" style={{ color: '#fbbf24' }}>Ces paramètres sont codés dans le service, et non ajustables dans les paramètres du projet. Les petits volumes, les mentions extraites par LLM et l’absence de test de significativité imposent une interprétation prudente.</p>
              <p className="text-[11px] mt-2" style={{ color: '#fca5a5' }}>La précision, le rappel et le F1 de la qualification/pertinence ne sont pas mesurés sur un corpus de référence annoté. Les tests du code vérifient les règles, pas la qualité statistique des résultats sur le terrain.</p>
            </div>
          </div>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
          <div className="p-5" style={CARD}>
            <SectionTitle eyebrow="Flexibilité réelle" title="Ce qui peut être ajusté" />
            <ul className="space-y-2 text-xs leading-relaxed list-disc pl-4" style={{ color: '#cbd5e1' }}>
              <li>Sources, requêtes, filtres et calendrier de collecte; règles de collecte versionnées et simulables.</li>
              <li>Paramètres QCV par projet et registre de fiabilité des sources.</li>
              <li>Qualification configurable; les nouvelles règles peuvent rendre des décisions obsolètes et nécessiter une relance explicite.</li>
              <li>Revue humaine append-only des documents REVIEW et contrôle d’éligibilité avant enrichissement.</li>
              <li>Accès métier vérifiés côté API; l’interface de cette page est en lecture seule.</li>
            </ul>
          </div>
          <div className="p-5" style={CARD}>
            <SectionTitle eyebrow="Limites de gouvernance" title="Ce qui n’est pas flexible aujourd’hui" />
            <ul className="space-y-2 text-xs leading-relaxed list-disc pl-4" style={{ color: '#cbd5e1' }}>
              <li>Pas de moteur central pour réordonner, activer ou bloquer toutes les phases selon un statut de projet.</li>
              <li>Le scheduler orchestre la collecte et le rattrapage du traitement/qualification, pas l’enrichissement LLM jusqu’aux insights.</li>
              <li>Les fenêtres, poids et seuils des tendances/signaux faibles sont fixes dans le code.</li>
              <li>Le réglage nommé <code className="text-blue-200">gateCollection</code> n’est pas un verrou de progression effectivement appliqué par le runtime.</li>
              <li>Une page peut proposer des actions à un lecteur, mais l’API reste l’autorité et peut les refuser en 403; les droits doivent être appliqués côté backend.</li>
            </ul>
          </div>
        </section>

        <section className="p-5 sm:p-6 mb-6" style={{ ...CARD, borderColor: 'rgba(96,165,250,0.25)' }}>
          <SectionTitle eyebrow="Diffusion — texte utilisateur fourni" title="Faire parvenir la bonne analyse au bon rôle" description="La recommandation du document est de consolider d’abord la diffusion dans VeilleAI : vues adaptées aux analystes, décideurs, responsables d’organisation et administrateurs, alertes et rapports/plans d’action. Les rôles proposés dans ce texte sont des profils d’usage, pas une redéfinition des permissions." />
          <p className="text-xs leading-relaxed" style={{ color: '#cbd5e1' }}>
            Un éventuel POC Hexabot viendrait ensuite comme interface conversationnelle en lecture via les API sécurisées de VeilleAI. Il ne devrait ni recalculer les métriques, ni valider les signaux, ni gérer seul les droits métier, ni accéder directement à PostgreSQL.
          </p>
        </section>

        <div className="flex flex-wrap gap-2 pb-4">
          <Link to={`/projects/${projectId}/enriched`} className="px-4 py-2.5 rounded-xl text-xs font-bold text-white" style={{ background: 'linear-gradient(135deg,#3b82f6,#6366f1)' }}>Aller à l’enrichissement IA →</Link>
          <Link to={`/projects/${projectId}/synthesis`} className="px-4 py-2.5 rounded-xl text-xs font-semibold" style={{ color: '#cbd5e1', background: '#161b27', border: '1px solid #1e2535' }}>Voir les preuves et le QCV →</Link>
        </div>
      </div>
    </Layout>
  );
}
