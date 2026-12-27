export type OrgRoleValue =
  | 'PROPRIETAIRE'
  | 'MANAGER'
  | 'EQUIPE_VEILLE'
  | 'LECTEUR'
  | null
  | undefined;

export interface EvidenceTagPermissions {
  /** Ajouter, retirer une étiquette ou créer des définitions. */
  canModify: boolean;
  /** Valider / dévalider une étiquette (règle backend Option A). */
  canValidate: boolean;
}

/**
 * Miroir des gardes backend (lecture seule du composant d'étiquetage).
 *
 * - Écriture (`assertProjectWrite`) : propriétaire du projet ou rôle
 *   PROPRIETAIRE / MANAGER / EQUIPE_VEILLE (LECTEUR exclu).
 * - Validation (`assertTagValidationPermission`) : propriétaire du projet ou
 *   rôle PROPRIETAIRE / MANAGER (EQUIPE_VEILLE et LECTEUR exclus).
 *
 * UX uniquement : le backend reste l'autorité (403).
 */
export function getEvidenceTagPermissions(
  role: OrgRoleValue,
  isProjectOwner: boolean,
): EvidenceTagPermissions {
  const canModify =
    isProjectOwner ||
    role === 'PROPRIETAIRE' ||
    role === 'MANAGER' ||
    role === 'EQUIPE_VEILLE';
  const canValidate =
    isProjectOwner || role === 'PROPRIETAIRE' || role === 'MANAGER';
  return { canModify, canValidate };
}
