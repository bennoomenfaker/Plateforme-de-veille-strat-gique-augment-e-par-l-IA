/**
 * Profils de fraîcheur Currency (P3, déterministe, sans I/O).
 *
 * Convention interne VeilleAI, versionnée. Un profil ne classe que la
 * **fraîcheur** d'un contenu à partir de `ProcessedItem.published_at`.
 * L'ancienneté seule ne produit jamais un score 0 : le score 0 exigerait un
 * indice vérifiable d'obsolescence, absent en V1 déterministe.
 *
 * Seuils issus du cadrage CRAAP V1 (`docs/REVISION_FINALE_CADRAGE_CRAAP_V1.md`
 * §3.3 Currency) et appliqués aux 22 valeurs réelles de l'enum Prisma
 * `MonitoringType` (`backend/prisma/schema.prisma`).
 */
import { MonitoringType } from '../../../generated/prisma';

/** Version des seuils et du mapping. Toute modification doit incrémenter. */
export const CURRENCY_PROFILES_VERSION = 'craap-currency-profiles-v1';

export const CURRENCY_PROFILE_NAMES = [
  'REGULATORY',
  'TECHNOLOGICAL',
  'COMPETITIVE',
  'SCIENTIFIC',
  'DEFAULT',
] as const;

export type CurrencyProfileName = (typeof CURRENCY_PROFILE_NAMES)[number];

export interface CurrencyProfile {
  name: CurrencyProfileName;
  /** Libellé affichable (français). */
  label: string;
  /** Ancienneté maximale (mois) encore considérée comme fraîche => score 2. */
  freshMaxMonths: number;
  /**
   * Ancienneté maximale (mois) de la bande intermédiaire => score 1 sans
   * limitation supplémentaire. `null` = pas de bande haute : au-delà de
   * `freshMaxMonths`, le contenu est ancien et signalé comme tel.
   */
  reviewMaxMonths: number | null;
}

export const CURRENCY_PROFILES: Record<CurrencyProfileName, CurrencyProfile> = {
  REGULATORY: {
    name: 'REGULATORY',
    label: 'réglementaire / normatif',
    freshMaxMonths: 24,
    reviewMaxMonths: null,
  },
  TECHNOLOGICAL: {
    name: 'TECHNOLOGICAL',
    label: 'technologique',
    freshMaxMonths: 12,
    reviewMaxMonths: 36,
  },
  COMPETITIVE: {
    name: 'COMPETITIVE',
    label: 'concurrentiel / marché',
    freshMaxMonths: 3,
    reviewMaxMonths: 12,
  },
  SCIENTIFIC: {
    name: 'SCIENTIFIC',
    label: 'scientifique',
    freshMaxMonths: 24,
    reviewMaxMonths: 60,
  },
  DEFAULT: {
    name: 'DEFAULT',
    label: 'général',
    freshMaxMonths: 12,
    reviewMaxMonths: null,
  },
};

/**
 * Mapping exhaustif des 22 valeurs `MonitoringType` vers un profil.
 * `Record<MonitoringType, ...>` : le compilateur refuse un enum non couvert.
 */
export const MONITORING_TYPE_CURRENCY_PROFILES: Record<
  MonitoringType,
  CurrencyProfileName
> = {
  // Réglementaire : validité longue, ancienneté non disqualifiante.
  REGULATORY_LEGAL: 'REGULATORY',
  STANDARDIZATION: 'REGULATORY',
  // Technologique : obsolescence rapide des versions et protocoles.
  TECHNOLOGICAL: 'TECHNOLOGICAL',
  INNOVATION: 'TECHNOLOGICAL',
  CYBERSECURITY: 'TECHNOLOGICAL',
  // Concurrentiel / marché : fraîcheur courte.
  COMPETITIVE: 'COMPETITIVE',
  COMMERCIAL: 'COMPETITIVE',
  CUSTOMER: 'COMPETITIVE',
  PRODUCT: 'COMPETITIVE',
  REPUTATION: 'COMPETITIVE',
  MEDIA_PRESS: 'COMPETITIVE',
  SOCIAL_MEDIA: 'COMPETITIVE',
  // Scientifique : validité longue mais réévaluation possible.
  SCIENTIFIC: 'SCIENTIFIC',
  // Général : fenêtre par défaut.
  STRATEGIC: 'DEFAULT',
  SECTORAL: 'DEFAULT',
  ENVIRONMENTAL: 'DEFAULT',
  ECONOMIC: 'DEFAULT',
  SOCIETAL: 'DEFAULT',
  POLITICAL: 'DEFAULT',
  GEOPOLITICAL: 'DEFAULT',
  ORGANIZATIONAL: 'DEFAULT',
  SUPPLY_CHAIN: 'DEFAULT',
};

/**
 * Profil d'un type de veille. Type absent, inconnu ou hors enum => `DEFAULT`.
 * Aucune exception : la dimension reste calculable.
 */
export function resolveCurrencyProfile(
  monitoringType: MonitoringType | string | null | undefined,
): CurrencyProfile {
  if (!monitoringType || typeof monitoringType !== 'string') {
    return CURRENCY_PROFILES.DEFAULT;
  }
  const name = (MONITORING_TYPE_CURRENCY_PROFILES as Record<string, CurrencyProfileName>)[
    monitoringType
  ];
  return name ? CURRENCY_PROFILES[name] : CURRENCY_PROFILES.DEFAULT;
}
