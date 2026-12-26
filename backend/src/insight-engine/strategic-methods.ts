/**
 * Lot 6 (phase analyse, brief §6) : référentiel déterministe des méthodes
 * d'analyse stratégique configurables.
 *
 * Principes :
 * - Les méthodes ne sont jamais appliquées systématiquement : chaque cadre
 *   déclare ses critères d'applicabilité (type de veille / données requises).
 * - Aucun classement automatique d'un article dans une case PESTEL/Porter/
 *   SWOT : seuls les insights stratégiques déjà validés par preuves
 *   persistées (`Insight` STRATEGIC) peuvent porter un tag méthode explicite
 *   fourni par l'étage stratégique puis vérifié ici côté backend.
 * - Un facteur sans insight tagué reste explicitement vide : l'absence de
 *   classification n'est jamais comblée par une invention.
 */

export type StrategicMethodId =
  | 'PESTEL'
  | 'PORTER'
  | 'SWOT'
  | 'BENCHMARKING'
  | 'REGULATORY'
  | 'TECHNOLOGY'
  | 'PROSPECTIVE';

export interface StrategicMethodFactor {
  /** Tag stable attendu dans `metadata.method_tags` des insights. */
  tag: string;
  label: string;
  guidance: string;
}

export interface StrategicMethodFramework {
  id: StrategicMethodId;
  label: string;
  applicability: string;
  factors: StrategicMethodFactor[];
}

export const STRATEGIC_METHOD_FRAMEWORKS: readonly StrategicMethodFramework[] = [
  {
    id: 'PESTEL',
    label: 'PESTEL (macro-environnement)',
    applicability:
      'Analyses macro-environnementales : rattacher chaque facteur à des faits vérifiés et à ses conséquences possibles pour l’organisation.',
    factors: [
      { tag: 'PESTEL_POLITIQUE', label: 'Politique', guidance: 'Décisions publiques, stabilité, politique industrielle.' },
      { tag: 'PESTEL_ECONOMIQUE', label: 'Économique', guidance: 'Croissance, inflation, taux, pouvoir d’achat.' },
      { tag: 'PESTEL_SOCIOCULTUREL', label: 'Socioculturel', guidance: 'Usages, démographie, comportements.' },
      { tag: 'PESTEL_TECHNOLOGIQUE', label: 'Technologique', guidance: 'Innovations et diffusion technologique.' },
      { tag: 'PESTEL_ENVIRONNEMENTAL', label: 'Environnemental', guidance: 'Climat, ressources, contraintes écologiques.' },
      { tag: 'PESTEL_LEGAL', label: 'Légal', guidance: 'Lois, règlements, obligations.' },
    ],
  },
  {
    id: 'PORTER',
    label: 'Cinq forces de Porter (concurrence)',
    applicability:
      'Analyses concurrentielles : chaque force doit être argumentée par les informations disponibles, jamais supposée.',
    factors: [
      { tag: 'PORTER_RIVALITE', label: 'Rivalité entre concurrents', guidance: 'Intensité concurrentielle observée.' },
      { tag: 'PORTER_NOUVEAUX_ENTRANTS', label: 'Menace des nouveaux entrants', guidance: 'Barrières à l’entrée et entrées effectives.' },
      { tag: 'PORTER_FOURNISSEURS', label: 'Pouvoir des fournisseurs', guidance: 'Dépendance et concentration fournisseurs.' },
      { tag: 'PORTER_CLIENTS', label: 'Pouvoir des clients', guidance: 'Concentration et alternatives des clients.' },
      { tag: 'PORTER_SUBSTITUTION', label: 'Menace de substitution', guidance: 'Produits ou services alternatifs.' },
    ],
  },
  {
    id: 'SWOT',
    label: 'SWOT (synthèse stratégique)',
    applicability:
      'Synthèse : distinguer facteurs internes (forces/faiblesses, propres à l’organisation) et externes (opportunités/menaces). Ne pas classer un article sans analyser son effet sur l’organisation étudiée.',
    factors: [
      { tag: 'SWOT_FORCE', label: 'Forces (interne)', guidance: 'Atouts internes établis par des faits.' },
      { tag: 'SWOT_FAIBLESSE', label: 'Faiblesses (interne)', guidance: 'Limites internes établies par des faits.' },
      { tag: 'SWOT_OPPORTUNITE', label: 'Opportunités (externe)', guidance: 'Évolutions externes favorables analysées.' },
      { tag: 'SWOT_MENACE', label: 'Menaces (externe)', guidance: 'Évolutions externes défavorables analysées.' },
    ],
  },
  {
    id: 'BENCHMARKING',
    label: 'Benchmarking concurrentiel',
    applicability:
      'Comparer uniquement lorsque les données existent ; signaler les données absentes, ne jamais inventer parts de marché ou performances.',
    factors: [
      { tag: 'BENCH_ACTEURS', label: 'Acteurs', guidance: 'Acteurs comparés explicitement nommés.' },
      { tag: 'BENCH_PRODUITS', label: 'Produits et services', guidance: 'Offres comparées à partir de faits.' },
      { tag: 'BENCH_PRIX', label: 'Prix', guidance: 'Prix publiés ou vérifiés uniquement.' },
      { tag: 'BENCH_POSITIONNEMENT', label: 'Positionnement', guidance: 'Positionnement documenté.' },
      { tag: 'BENCH_PARTENARIATS', label: 'Partenariats', guidance: 'Alliances et accords établis.' },
      { tag: 'BENCH_INNOVATION', label: 'Innovation', guidance: 'Capacités d’innovation documentées.' },
    ],
  },
  {
    id: 'REGULATORY',
    label: 'Analyse réglementaire',
    applicability:
      'Veilles réglementaires : texte, référence officielle, obligations, dates et sanctions uniquement si explicitement présents. La plateforme ne déclare jamais une conformité.',
    factors: [
      { tag: 'REG_TEXTE', label: 'Texte et référence officielle', guidance: 'Identification formelle du texte.' },
      { tag: 'REG_OBLIGATIONS', label: 'Obligations', guidance: 'Obligations extraites du texte.' },
      { tag: 'REG_ACTEURS', label: 'Acteurs concernés', guidance: 'Destinataires désignés par le texte.' },
      { tag: 'REG_DATES', label: 'Dates d’entrée en vigueur', guidance: 'Dates explicitement présentes.' },
      { tag: 'REG_SANCTIONS', label: 'Sanctions (si explicites)', guidance: 'Sanctions uniquement si le texte les énonce.' },
      { tag: 'REG_APPLICABILITE', label: 'Applicabilité au périmètre', guidance: 'Rattachement au périmètre de l’organisation, à valider par une personne compétente.' },
    ],
  },
  {
    id: 'TECHNOLOGY',
    label: 'Analyse technologique et scientifique',
    applicability:
      'Veilles technologiques/scientifiques : ne pas confondre popularité médiatique et maturité technologique.',
    factors: [
      { tag: 'TECH_EMERGENTES', label: 'Technologies émergentes', guidance: 'Signaux technologiques documentés.' },
      { tag: 'TECH_ACTEURS', label: 'Acteurs et laboratoires', guidance: 'Acteurs explicitement identifiés.' },
      { tag: 'TECH_PUBLICATIONS', label: 'Publications et brevets', guidance: 'Références présentes dans les preuves.' },
      { tag: 'TECH_MATURITE', label: 'Maturité technologique', guidance: 'Niveau établi par des faits, pas par le buzz.' },
      { tag: 'TECH_LIMITES', label: 'Limites et dépendances', guidance: 'Limites techniques documentées.' },
      { tag: 'TECH_ADOPTION', label: 'Opportunités d’adoption', guidance: 'Effet analysé pour l’organisation.' },
    ],
  },
  {
    id: 'PROSPECTIVE',
    label: 'Prospective et scénarios',
    applicability:
      'Lorsque les preuves le permettent : un scénario est une possibilité construite, pas une prédiction. Toujours distinguer faits observés et hypothèses prospectives.',
    factors: [
      { tag: 'PROSP_MOTEURS', label: 'Facteurs moteurs', guidance: 'Forces d’évolution étayées.' },
      { tag: 'PROSP_INCERTITUDES', label: 'Incertitudes critiques', guidance: 'Variables déterminantes non résolues.' },
      { tag: 'PROSP_SCENARIOS', label: 'Scénarios construits', guidance: 'Plusieurs scénarios cohérents et explicitement hypothétiques.' },
      { tag: 'PROSP_INDICATEURS', label: 'Indicateurs de surveillance', guidance: 'Signaux à suivre pour discriminer les scénarios.' },
    ],
  },
] as const;

const KNOWN_TAGS = new Set(
  STRATEGIC_METHOD_FRAMEWORKS.flatMap((f) => f.factors.map((x) => x.tag)),
);

export function isKnownMethodTag(tag: unknown): tag is string {
  return typeof tag === 'string' && KNOWN_TAGS.has(tag);
}

/** Normalise des tags bruts LLM : seuls les tags du référentiel subsistent. */
export function sanitizeMethodTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const t of raw) {
    if (isKnownMethodTag(t) && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 10);
}

export interface MethodTaggableInsight {
  id: string;
  title: string;
  description: string;
  category: string | null;
  status: string | null;
  evidence_count: number;
  metadata?: unknown;
}

export function extractMethodTags(metadata: unknown): string[] {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) {
    return [];
  }
  return sanitizeMethodTags((metadata as Record<string, unknown>).method_tags);
}

/**
 * Agrège les insights déjà persistés par cadre/facteur.
 * Aucun insight n'est créé ni reclassé ici : lecture seule.
 */
export function buildMethodFrameworks(insights: MethodTaggableInsight[]) {
  const byTag = new Map<string, MethodTaggableInsight[]>();
  for (const ins of insights) {
    for (const tag of extractMethodTags(ins.metadata)) {
      const arr = byTag.get(tag) ?? [];
      arr.push(ins);
      byTag.set(tag, arr);
    }
  }
  return STRATEGIC_METHOD_FRAMEWORKS.map((fw) => ({
    id: fw.id,
    label: fw.label,
    applicability: fw.applicability,
    factors: fw.factors.map((f) => {
      const items = (byTag.get(f.tag) ?? []).map((i) => ({
        id: i.id,
        title: i.title,
        description: i.description,
        category: i.category,
        status: i.status,
        evidence_count: i.evidence_count,
      }));
      return {
        tag: f.tag,
        label: f.label,
        guidance: f.guidance,
        empty: items.length === 0,
        empty_reason:
          items.length === 0
            ? 'Aucune classification méthode persistée pour ce facteur : ne pas classer automatiquement sans analyse de l’effet sur l’organisation.'
            : null,
        insights: items,
      };
    }),
  }));
}
