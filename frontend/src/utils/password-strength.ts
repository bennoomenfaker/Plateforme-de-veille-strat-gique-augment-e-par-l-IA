/**
 * Évaluation de robustesse d'un mot de passe via @zxcvbn-ts/core.
 *
 * Le score (0–4) estime la devinabilité du mot de passe en tenant compte de
 * sa longueur, de sa prévisibilité et des motifs courants — pas uniquement
 * du nombre de catégories de caractères. Un dictionnaire français minimal
 * est intégré pour rester léger ; les mots de passe courants déjà refusés
 * côté backend restent la référence d'acceptation.
 */
import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import type { OptionsType } from '@zxcvbn-ts/core';

export type PasswordStrengthScore = 0 | 1 | 2 | 3 | 4;

export interface PasswordStrength {
  /** 0 = très faible … 4 = très fort. */
  score: PasswordStrengthScore;
  /** Libellé lisible associé au score. */
  label: string;
  /** Nombre de critères de composition satisfaits (0–4), à titre pédagogique. */
  criteriaMet: number;
  /** Détail des critères de composition (longueur, lettres, chiffres, spéciaux). */
  criteria: Array<{ id: string; label: string; met: boolean }>;
  /** Règle de longueur de VeilleAI respectée (12 caractères minimum). */
  meetsLength: boolean;
}

/** Mots courants français/anglais fréquents, du plus au moins courant. */
const FRENCH_COMMON: string[] = [
  'motdepasse',
  'bonjour',
  'bonsoir',
  'soleil',
  'lumiere',
  'amour',
  'toujours',
  'bienvenue',
  'veille',
  'falta',
  'technopark',
  'tunis',
  'tunisie',
  'france',
  'paris',
  'azerty',
  'qwerty',
  'admin',
  'login',
  'password',
  '123456',
  '12345678',
  '123456789',
  '111111',
  '000000',
  'iloveyou',
  'princesse',
  'footballeur',
  'chocolat',
  'fromage',
  'bonbon',
  'maman',
  'papa',
  'bebe',
  'soleil123',
];

/** Rangées de clavier AZERTY/QWERTY utilisées pour détecter les motifs spatiaux. */
const keyboardGraphs: OptionsType['graphs'] = {
  azerty: {
    '1234567890-=': ['a', 'é', '"', "'", '(', '-', 'è', '_', 'ç', 'à', ')'],
    'azertyuiop^$': ['q', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm', 'ù'],
    'qsdfghjklmù*': ['w', 'x', 'c', 'v', 'b', 'n'],
    'wxcvbn,;:': [':'],
  },
  qwerty: {
    '1234567890-=': ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    'qwertyuiop[]': ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
    "asdfghjkl;'": ['z', 'x', 'c', 'v', 'b', 'n', 'm'],
    'zxcvbnm,./': [',', '.'],
  },
};

const zxcvbn = new ZxcvbnFactory({
  graphs: keyboardGraphs,
  dictionary: {
    passwords: FRENCH_COMMON,
  },
});

const LABELS: Record<PasswordStrengthScore, string> = {
  0: 'Très faible',
  1: 'Faible',
  2: 'Moyen',
  3: 'Bon',
  4: 'Très fort',
};

export function evaluatePasswordStrength(
  password: string,
  userInputs: Array<string | number> = [],
): PasswordStrength {
  const criteria = [
    { id: 'length', label: '12 caractères minimum', met: password.length >= 12 },
    { id: 'letters', label: 'Lettres', met: /[A-Za-zÀ-ÿ]/.test(password) },
    { id: 'digits', label: 'Chiffres', met: /\d/.test(password) },
    { id: 'special', label: 'Caractères spéciaux', met: /[^A-Za-z0-9\sÀ-ÿ]/.test(password) },
  ];
  const criteriaMet = criteria.filter((c) => c.met).length;

  if (!password) {
    return {
      score: 0,
      label: 'Non évalué',
      criteriaMet: 0,
      criteria,
      meetsLength: false,
    };
  }

  const result = zxcvbn.check(password, userInputs);
  const score = result.score as PasswordStrengthScore;

  return {
    score,
    label: LABELS[score],
    criteriaMet,
    criteria,
    meetsLength: password.length >= 12,
  };
}
