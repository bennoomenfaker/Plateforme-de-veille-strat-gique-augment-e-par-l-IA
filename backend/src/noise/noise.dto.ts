import { BadRequestException } from '@nestjs/common';
import { NoiseQuery } from './noise.calculator';

/**
 * T-6.2 — validation des paramètres de la mesure de bruit.
 * Aucune valeur par défaut implicite : une période absente signifie « tout
 * l'historique du projet ».
 */
export function parseNoiseQuery(
  query: Record<string, unknown>,
): NoiseQuery {
  const planId = readString(query.plan_id ?? query.planId);
  const from = readDate(query.from, 'from');
  const to = readDate(query.to, 'to');

  if (from && to && new Date(from) > new Date(to)) {
    throw new BadRequestException(
      'La date de début doit précéder la date de fin.',
    );
  }

  return {
    plan_id: planId ?? null,
    from: from ?? null,
    to: to ?? null,
  };
}

function readString(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new BadRequestException('Paramètre texte invalide.');
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function readDate(value: unknown, label: string): string | null {
  const raw = readString(value);
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(
      `Paramètre « ${label} » invalide : date ISO 8601 attendue.`,
    );
  }
  return date.toISOString();
}
