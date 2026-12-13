/**
 * T-6.2 — détection de contenus publicitaires ou sponsorisés (logique pure).
 *
 * Le but n'est pas de filtrer (aucune suppression) mais d'alimenter le taux de
 * bruit avec une catégorie explicable. La détection est volontairement
 * conservatrice : un article qui mentionne la publicité n'est pas une publicité.
 */

export const ADVERTISEMENT_VERSION = 't6.2-v1';

export interface AdvertisementAssessment {
  isAdvertisement: boolean;
  matches: string[];
  version: typeof ADVERTISEMENT_VERSION;
}

const STRONG_MARKERS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'contenu_sponsorise', pattern: /\bcontenu (?:sponsorisé|commandité)/iu },
  { label: 'article_sponsorise', pattern: /\barticle (?:sponsorisé|commandité)/iu },
  { label: 'publireportage', pattern: /\bpublireportage\b/iu },
  { label: 'communique_sponsorise', pattern: /\bcommuniqué (?:sponsorisé|de presse)/iu },
  { label: 'advertorial', pattern: /\badvertorial\b/iu },
  { label: 'sponsored', pattern: /\bsponsored (?:content|post|article)\b/iu },
  { label: 'partenariat_commercial', pattern: /\ben partenariat avec\b/iu },
  { label: 'offre_emploi', pattern: /\b(?:offre d'emploi|nous recrutons|rejoignez notre équipe)\b/iu },
];

const WEAK_MARKERS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'publicite', pattern: /\bpublicité/iu },
  { label: 'promotion', pattern: /\b(?:promotion|offre spéciale|bon plan|code promo)\b/iu },
  { label: 'achat', pattern: /\b(?:acheter maintenant|commander maintenant|réservez maintenant)\b/iu },
];

const CALL_TO_ACTION = /\b(?:cliquez ici|découvrir l'offre|profitez de|inscrivez[- ]vous|réservez)\b/iu;

/**
 * Un marqueur fort suffit. Deux marqueurs faibles, ou un marqueur faible associé
 * à un appel à l'action, sont nécessaires pour éviter les faux positifs.
 */
export function detectAdvertisement(
  title: string | null | undefined,
  content: string | null | undefined,
): AdvertisementAssessment {
  const text = `${title || ''}\n${content || ''}`;
  const matches: string[] = [];

  for (const marker of STRONG_MARKERS) {
    if (marker.pattern.test(text)) matches.push(marker.label);
  }
  if (matches.length > 0) {
    return {
      isAdvertisement: true,
      matches: Array.from(new Set(matches)),
      version: ADVERTISEMENT_VERSION,
    };
  }

  for (const marker of WEAK_MARKERS) {
    if (marker.pattern.test(text)) matches.push(marker.label);
  }

  const hasCta = CALL_TO_ACTION.test(text);
  const isAdvertisement = matches.length >= 2 || (matches.length === 1 && hasCta);

  return {
    isAdvertisement,
    matches: isAdvertisement ? Array.from(new Set(matches)) : [],
    version: ADVERTISEMENT_VERSION,
  };
}
