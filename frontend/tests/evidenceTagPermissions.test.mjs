import test from 'node:test';
import assert from 'node:assert/strict';
import { getEvidenceTagPermissions } from '../src/components/evidenceTagPermissions.ts';

/**
 * R3 — miroir frontend des permissions d'étiquetage.
 *
 * Le frontend n'a pas de framework de test UI installé. Ces tests unitaires
 * utilisent le lanceur de tests natif de Node (`node --test`), sans nouvelle
 * dépendance. Ils vérifient la logique de permission consommée par
 * EvidenceTagPanel ; ils ne rendent pas le composant (limite à déclarer).
 */
test('LECTEUR non propriétaire : aucune modification, aucune validation', () => {
  assert.deepEqual(getEvidenceTagPermissions('LECTEUR', false), {
    canModify: false,
    canValidate: false,
  });
});

test('rôle absent (non chargé) : aucun contrôle de modification', () => {
  assert.deepEqual(getEvidenceTagPermissions(null, false), {
    canModify: false,
    canValidate: false,
  });
  assert.deepEqual(getEvidenceTagPermissions(undefined, false), {
    canModify: false,
    canValidate: false,
  });
});

test('PROPRIETAIRE : modification et validation disponibles', () => {
  assert.deepEqual(getEvidenceTagPermissions('PROPRIETAIRE', false), {
    canModify: true,
    canValidate: true,
  });
});

test('MANAGER : modification et validation disponibles', () => {
  assert.deepEqual(getEvidenceTagPermissions('MANAGER', false), {
    canModify: true,
    canValidate: true,
  });
});

test('EQUIPE_VEILLE : ajout/retrait disponibles, validation et dévalidation absentes', () => {
  assert.deepEqual(getEvidenceTagPermissions('EQUIPE_VEILLE', false), {
    canModify: true,
    canValidate: false,
  });
});

test('propriétaire du projet : écriture et validation comme le backend', () => {
  assert.deepEqual(getEvidenceTagPermissions('LECTEUR', true), {
    canModify: true,
    canValidate: true,
  });
});
