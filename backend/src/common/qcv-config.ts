/**
 * Configuration QCV partagée (défauts, normalisation, validation, stockage).
 *
 * Les valeurs par défaut reproduisent exactement le comportement historique :
 *  - minIndependent = QCV_MIN_INDEPENDENT || 3 ;
 *  - allowSingleOfficial = true ;
 *  - officialMinGrade = 'A' ;
 *  - minRelevance = QCV_MIN_RELEVANCE || 0.5 ;
 *  - minExploitable = 1 (toute preuve exploitable suffit, comme avant) ;
 *  - seuils supported = 0.4, partiallySupported = 0.1, contradicted = -0.4.
 *
 * Toute écriture passe par `validateQcvConfigPatch`, qui refuse les valeurs
 * invalides avec un message explicite et conserve le format canonique
 * snake_case dans `Project.qcv_config`.
 */

export interface QcvThresholds {
  supported: number;
  partiallySupported: number;
  contradicted: number;
}

export interface QcvConfig {
  minIndependent: number;
  allowSingleOfficial: boolean;
  officialMinGrade: 'A' | 'B';
  minRelevance: number;
  minExploitable: number;
  thresholds: QcvThresholds;
}

export const DEFAULT_QCV_THRESHOLDS: QcvThresholds = {
  supported: 0.4,
  partiallySupported: 0.1,
  contradicted: -0.4,
};

export const DEFAULT_QCV_CONFIG: QcvConfig = {
  minIndependent: 3,
  allowSingleOfficial: true,
  officialMinGrade: 'A',
  minRelevance: 0.5,
  minExploitable: 1,
  thresholds: { ...DEFAULT_QCV_THRESHOLDS },
};

export const QCV_LIMITS = {
  minIndependent: { min: 1, max: 20 },
  minExploitable: { min: 1, max: 100 },
  minRelevance: { minExclusive: 0, max: 1 },
  threshold: { min: -1, max: 1 },
} as const;

export interface QcvValidationResult {
  valid: boolean;
  issues: string[];
  config: QcvConfig;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && !Array.isArray(value)
  );
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function readConfigNumber(
  source: Record<string, unknown>,
  snake: string,
  camel: string,
): number | null {
  return finiteNumber(source[snake] ?? source[camel]);
}

function envPositiveNumber(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function readStoredBoolean(
  source: Record<string, unknown>,
  snake: string,
  camel: string,
  fallback: boolean,
): boolean {
  if (typeof source[snake] === 'boolean') return source[snake] as boolean;
  if (typeof source[camel] === 'boolean') return source[camel] as boolean;
  return fallback;
}

/**
 * Normalise une configuration stockée (ou partielle) vers la forme complète.
 * Les champs absents/invalides retombent sur les défauts sans lever d'erreur :
 * la lecture ne doit jamais échouer sur une donnée historique.
 */
export function normalizeQcvConfig(raw: unknown): QcvConfig {
  const source = isPlainObject(raw) ? raw : {};

  const rawMinIndependent = readConfigNumber(
    source,
    'min_independent',
    'minIndependent',
  );
  const minIndependent =
    rawMinIndependent !== null && rawMinIndependent > 0
      ? rawMinIndependent
      : envPositiveNumber(
          'QCV_MIN_INDEPENDENT',
          DEFAULT_QCV_CONFIG.minIndependent,
        );

  const rawMinRelevance = readConfigNumber(
    source,
    'min_relevance',
    'minRelevance',
  );
  const minRelevance =
    rawMinRelevance !== null && rawMinRelevance > 0 && rawMinRelevance <= 1
      ? rawMinRelevance
      : envPositiveNumber('QCV_MIN_RELEVANCE', DEFAULT_QCV_CONFIG.minRelevance);

  const rawMinExploitable = readConfigNumber(
    source,
    'min_exploitable',
    'minExploitable',
  );
  const minExploitable =
    rawMinExploitable !== null &&
    Number.isInteger(rawMinExploitable) &&
    rawMinExploitable >= QCV_LIMITS.minExploitable.min &&
    rawMinExploitable <= QCV_LIMITS.minExploitable.max
      ? rawMinExploitable
      : DEFAULT_QCV_CONFIG.minExploitable;

  const rawGrade = source.official_min_grade ?? source.officialMinGrade;
  const officialMinGrade =
    rawGrade === 'A' || rawGrade === 'B'
      ? rawGrade
      : DEFAULT_QCV_CONFIG.officialMinGrade;

  const rawThresholds = isPlainObject(source.thresholds) ? source.thresholds : {};
  const supported = finiteNumber(
    rawThresholds.supported ?? DEFAULT_QCV_THRESHOLDS.supported,
  );
  const partiallySupported = finiteNumber(
    rawThresholds.partially_supported ??
      rawThresholds.partiallySupported ??
      DEFAULT_QCV_THRESHOLDS.partiallySupported,
  );
  const contradicted = finiteNumber(
    rawThresholds.contradicted ?? DEFAULT_QCV_THRESHOLDS.contradicted,
  );
  const thresholdsValid =
    supported !== null &&
    partiallySupported !== null &&
    contradicted !== null &&
    contradicted >= -1 &&
    contradicted <= 0 &&
    partiallySupported >= 0 &&
    supported <= 1 &&
    contradicted < partiallySupported &&
    partiallySupported < supported;

  return {
    minIndependent,
    allowSingleOfficial: readStoredBoolean(
      source,
      'allow_single_official',
      'allowSingleOfficial',
      DEFAULT_QCV_CONFIG.allowSingleOfficial,
    ),
    officialMinGrade,
    minRelevance,
    minExploitable,
    thresholds:
      thresholdsValid &&
      supported !== null &&
      partiallySupported !== null &&
      contradicted !== null
        ? { supported, partiallySupported, contradicted }
        : { ...DEFAULT_QCV_THRESHOLDS },
  };
}

/** Forme canonique persistée dans `Project.qcv_config`. */
export function toStoredQcvConfig(config: QcvConfig): Record<string, unknown> {
  return {
    min_independent: config.minIndependent,
    allow_single_official: config.allowSingleOfficial,
    official_min_grade: config.officialMinGrade,
    min_relevance: config.minRelevance,
    min_exploitable: config.minExploitable,
    thresholds: {
      supported: config.thresholds.supported,
      partially_supported: config.thresholds.partiallySupported,
      contradicted: config.thresholds.contradicted,
    },
  };
}

export function cloneQcvConfig(config: QcvConfig): QcvConfig {
  return { ...config, thresholds: { ...config.thresholds } };
}

const PATCH_KEYS = new Set([
  'minIndependent',
  'allowSingleOfficial',
  'officialMinGrade',
  'minRelevance',
  'minExploitable',
  'thresholds',
]);
const THRESHOLD_KEYS = new Set([
  'supported',
  'partiallySupported',
  'contradicted',
]);

/**
 * Valide un patch QCV et le fusionne avec la configuration effective.
 * Refuse les champs inconnus, les mauvais types, les bornes hors limites et
 * les seuils incohérents, avec un message explicite par problème.
 */
export function validateQcvConfigPatch(
  current: QcvConfig,
  patch: unknown,
): QcvValidationResult {
  const base = normalizeQcvConfig(current);
  const issues: string[] = [];

  if (!isPlainObject(patch)) {
    return {
      valid: false,
      issues: ['Le corps de la requête doit être un objet JSON.'],
      config: base,
    };
  }

  const keys = Object.keys(patch);
  if (keys.length === 0) {
    return {
      valid: false,
      issues: ['Aucun champ QCV à mettre à jour.'],
      config: base,
    };
  }
  for (const key of keys) {
    if (!PATCH_KEYS.has(key)) {
      issues.push(`Champ QCV inconnu : « ${key} ».`);
    }
  }

  const next = cloneQcvConfig(base);

  if ('minIndependent' in patch) {
    const value = patch.minIndependent;
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < QCV_LIMITS.minIndependent.min ||
      value > QCV_LIMITS.minIndependent.max
    ) {
      issues.push(
        `minIndependent doit être un entier compris entre ${QCV_LIMITS.minIndependent.min} et ${QCV_LIMITS.minIndependent.max}.`,
      );
    } else {
      next.minIndependent = value;
    }
  }

  if ('minExploitable' in patch) {
    const value = patch.minExploitable;
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < QCV_LIMITS.minExploitable.min ||
      value > QCV_LIMITS.minExploitable.max
    ) {
      issues.push(
        `minExploitable doit être un entier compris entre ${QCV_LIMITS.minExploitable.min} et ${QCV_LIMITS.minExploitable.max}.`,
      );
    } else {
      next.minExploitable = value;
    }
  }

  if ('allowSingleOfficial' in patch) {
    if (typeof patch.allowSingleOfficial !== 'boolean') {
      issues.push('allowSingleOfficial doit être un booléen (true ou false).');
    } else {
      next.allowSingleOfficial = patch.allowSingleOfficial;
    }
  }

  if ('officialMinGrade' in patch) {
    if (patch.officialMinGrade !== 'A' && patch.officialMinGrade !== 'B') {
      issues.push('officialMinGrade doit valoir « A » ou « B ».');
    } else {
      next.officialMinGrade = patch.officialMinGrade;
    }
  }

  if ('minRelevance' in patch) {
    const value = patch.minRelevance;
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value <= QCV_LIMITS.minRelevance.minExclusive ||
      value > QCV_LIMITS.minRelevance.max
    ) {
      issues.push('minRelevance doit être un nombre strictement supérieur à 0 et inférieur ou égal à 1.');
    } else {
      next.minRelevance = value;
    }
  }

  if ('thresholds' in patch) {
    const thresholds = patch.thresholds;
    if (!isPlainObject(thresholds)) {
      issues.push('thresholds doit être un objet JSON.');
    } else {
      const nestedKeys = Object.keys(thresholds);
      if (nestedKeys.length === 0) {
        issues.push('thresholds ne peut pas être vide.');
      }
      for (const key of nestedKeys) {
        if (!THRESHOLD_KEYS.has(key)) {
          issues.push(`Seuil QCV inconnu : « ${key} ».`);
        }
      }

      const merged = { ...next.thresholds };
      let thresholdTypeError = false;

      if ('supported' in thresholds) {
        const value = thresholds.supported;
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          issues.push('thresholds.supported doit être un nombre.');
          thresholdTypeError = true;
        } else if (value < 0 || value > 1) {
          issues.push('thresholds.supported doit être compris entre 0 et 1.');
        } else {
          merged.supported = value;
        }
      }
      if ('partiallySupported' in thresholds) {
        const value = thresholds.partiallySupported;
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          issues.push('thresholds.partiallySupported doit être un nombre.');
          thresholdTypeError = true;
        } else if (value < 0 || value > 1) {
          issues.push('thresholds.partiallySupported doit être compris entre 0 et 1.');
        } else {
          merged.partiallySupported = value;
        }
      }
      if ('contradicted' in thresholds) {
        const value = thresholds.contradicted;
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          issues.push('thresholds.contradicted doit être un nombre.');
          thresholdTypeError = true;
        } else if (value < -1 || value > 0) {
          issues.push('thresholds.contradicted doit être compris entre -1 et 0.');
        } else {
          merged.contradicted = value;
        }
      }

      if (!thresholdTypeError) {
        const orderValid =
          merged.contradicted < merged.partiallySupported &&
          merged.partiallySupported < merged.supported;
        if (!orderValid) {
          issues.push(
            'Les seuils QCV doivent être ordonnés : contradicted < partiallySupported < supported.',
          );
        }
        const boundsValid =
          merged.contradicted >= -1 &&
          merged.contradicted <= 0 &&
          merged.partiallySupported >= 0 &&
          merged.partiallySupported <= 1 &&
          merged.supported >= 0 &&
          merged.supported <= 1;
        if (!boundsValid && !issues.some((issue) => issue.includes('compris entre'))) {
          issues.push(
            'Les seuils QCV doivent respecter -1 ≤ contradicted ≤ 0 et 0 ≤ partiallySupported < supported ≤ 1.',
          );
        }
        if (orderValid && boundsValid) {
          next.thresholds = merged;
        }
      }
    }
  }

  return {
    valid: issues.length === 0,
    issues,
    config: next,
  };
}
