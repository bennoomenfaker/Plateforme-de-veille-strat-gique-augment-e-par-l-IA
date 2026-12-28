import { useId, useMemo } from 'react';
import {
  evaluatePasswordStrength,
  type PasswordStrength,
} from '../../utils/password-strength';

interface PasswordStrengthMeterProps {
  /** Mot de passe à évaluer (jamais envoyé au serveur pour cette évaluation). */
  password: string;
  /** Informations personnelles à prendre en compte (email, nom…). */
  userInputs?: Array<string | number>;
  /** Identifiant du champ associé, pour `aria-describedby`. */
  describedById?: string;
  /** Évaluation pré-calculée (prioritaire sur `password`). */
  strength?: PasswordStrength;
}

const BAR_COLORS = [
  'var(--va-danger)',
  'var(--va-danger)',
  'var(--va-warning)',
  'var(--va-accent)',
  'var(--va-success)',
];

/**
 * Indicateur visuel de robustesse en quatre niveaux (0–4).
 *
 * Le score provient de zxcvbn : longueur et prévisibilité comptent davantage
 * que la simple combinaison de catégories. Les critères affichés sont
 * pédagogiques et ne conditionnent pas l'envoi du formulaire.
 */
export default function PasswordStrengthMeter({
  password,
  userInputs = [],
  describedById,
  strength: providedStrength,
}: PasswordStrengthMeterProps) {
  const reactId = useId().replace(/:/g, '');
  const meterId = describedById ?? `pwd-strength-${reactId}`;
  const helpId = `${meterId}-help`;

  const strength = useMemo(
    () => providedStrength ?? evaluatePasswordStrength(password, userInputs),
    [password, providedStrength, userInputs],
  );

  const filledBars = password ? Math.min(4, strength.score + 1) : 0;
  const barColor = BAR_COLORS[strength.score];

  return (
    <div className="mt-2 space-y-1.5" aria-live="polite">
      <div className="flex items-center gap-2">
        <div
          id={meterId}
          role="progressbar"
          aria-label="Robustesse du mot de passe"
          aria-valuemin={0}
          aria-valuemax={4}
          aria-valuenow={strength.score}
          aria-valuetext={strength.label}
          className="flex flex-1 gap-1"
        >
          {[0, 1, 2, 3].map((index) => (
            <span
              key={index}
              aria-hidden="true"
              className="h-1.5 flex-1 rounded-full transition-colors"
              style={{
                background:
                  index < filledBars ? barColor : 'var(--va-border)',
              }}
            />
          ))}
        </div>
        <span
          className="text-xs font-semibold whitespace-nowrap"
          style={{ color: password ? barColor : 'var(--va-text-muted)' }}
        >
          {strength.label}
        </span>
      </div>

      <p
        id={helpId}
        className="text-[11px] leading-relaxed"
        style={{ color: 'var(--va-text-muted)' }}
      >
        {password
          ? `${strength.criteriaMet}/4 critères · la longueur et l'imprévisibilité comptent davantage que la combinaison de catégories.`
          : '0/4 critères · 12 caractères minimum recommandés.'}
      </p>

      <ul className="grid grid-cols-2 gap-x-3 gap-y-1" aria-label="Critères de composition">
        {strength.criteria.map((criterion) => (
          <li
            key={criterion.id}
            className="flex items-center gap-1.5 text-[11px]"
            style={{
              color: criterion.met
                ? 'var(--va-success)'
                : 'var(--va-text-muted)',
            }}
          >
            <span aria-hidden="true">{criterion.met ? '✓' : '○'}</span>
            <span>{criterion.label}</span>
            <span className="sr-only">{criterion.met ? 'satisfait' : 'non satisfait'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
