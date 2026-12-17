# Corrections UI — Lot 4a-1

Date : 2026-12-17  
Périmètre : correction des deux défauts UI documentés dans `docs/VALIDATION_FRONTEND_LOT_4A_1.md` (D1, D2) et re-validation navigateur. Aucune nouvelle fonctionnalité, aucun lot 4a-2.

## 1. Contraintes respectées

- environnement local uniquement : aucun SSH, production ou déploiement ;
- `git status` et `git diff` lus avant modification, état sauvegardé dans `/tmp/opencode/git_status_before.txt` et `/tmp/opencode/git_diffstat_before.txt` ;
- modifications locales préexistantes préservées intégralement (36 fichiers déjà modifiés ou non suivis, dont backend, schéma Prisma et migration) ;
- aucun commit, push, `.env`, secret, migration Prisma, appel LLM ou modification backend ;
- aucune modification des permissions backend pour masquer un problème frontend ;
- aucune donnée existante supprimée.

Deux fichiers seulement ont été modifiés par cette phase :

| Fichier | Lignes ajoutées (diff vs HEAD) | Nature |
|---|---|---|
| `frontend/src/pages/projects/ProjectQualificationConfigPage.tsx` | +69 | D1 + D2 |
| `frontend/src/services/api.ts` | +11 | D2 (lecture du statut HTTP, messages 403/404) |

Le reste du diff de ces deux fichiers appartient aux modifications locales préexistantes du lot 4a-1 et n’a pas été touché.

## 2. D1 — Sauvegarde QCV bloquée par la validation HTML

### Cause racine

Le champ « Pertinence minimale (0–1] » utilisait `step={0.05}` avec `min={0.01}`. La valeur métier par défaut fournie par le backend est `0.5`, qui n’appartient pas à la progression `0.01 + n × 0.05` (`0.46`, `0.51`, …). Le formulaire HTML était donc invalide dès l’ouverture, et le clic sur « Enregistrer la configuration QCV » ne déclenchait aucune requête.

### Correction

`frontend/src/pages/projects/ProjectQualificationConfigPage.tsx` : `step={0.05}` remplacé par `step="any"` sur ce champ uniquement ; `min={0.01}` et `max={1}` conservés ; valeur par défaut `0.5` inchangée.

Le backend (`backend/src/common/qcv-config.ts`, `validateQcvConfigPatch`) valide déjà les bornes et la cohérence des seuils. La contrainte HTML n’avait pas à dupliquer cette règle métier : elle créait un faux refus côté client. Aucune validation backend n’a été assouplie.

### Résultat navigateur

Sans modifier `Pertinence minimale` (`0.5`), passage de `Seuil supporté` de `0.4` à `0.45`, sauvegarde, notification « Paramètres QCV enregistrés. Ils s’appliquent aux prochaines évaluations. », rechargement, persistance confirmée dans l’UI et par `GET /projects/:id/qcv-config` (HTTP 200, `supported=0.45`, `minRelevance=0.5`). Voir §5.

## 3. D2 — Page bloquée en chargement pour un utilisateur non membre

### Cause racine

Trois causes cumulées :

1. l’erreur n’était agrégée que sur trois des cinq requêtes de lecture ; une 403 sur les deux autres laissait la page dans son état de chargement ;
2. l’erreur était rendue après l’état « Chargement de la configuration… », donc masquée par ce dernier ;
3. React Query relançait automatiquement les requêtes en erreur, y compris sur des 4xx déterministes (403/404), ce qui allongeait encore l’affichage du chargement.

Le contrôle d’accès backend était correct (HTTP 403) : le défaut était purement d’affichage.

### Correction

`frontend/src/pages/projects/ProjectQualificationConfigPage.tsx` :

- import de `getApiErrorStatus` ;
- helper `shouldRetryLoad(failureCount, error)` : aucun retry pour les statuts 4xx, sinon au maximum 3 essais ;
- `retry: shouldRetryLoad` appliqué aux **cinq** requêtes (`summary`, `keywords`, `competitors`, `qualSettings`, `qcvSettings`) ;
- agrégation de l’erreur sur les cinq requêtes (`loadError`) avec priorité au rendu de l’erreur avant le chargement ;
- message explicite « Accès refusé : vous n'avez pas accès à ce projet. » pour 403 et « Projet introuvable ou supprimé. » pour 404 ;
- bouton « Réessayer » appuyant sur `refetchAll()` des cinq requêtes.

`frontend/src/services/api.ts` :

- `getApiErrorStatus(err)` exposé pour lire le statut d’une erreur axios ;
- `formatApiError` complété par des replis explicites 403/404 lorsque le backend ne fournit pas de message lisible.

### Résultat navigateur

Avec un compte non membre : API 403, message d’accès refusé affiché, bouton « Réessayer » présent, aucun « Chargement de la configuration… » persistant. Voir §5.

## 4. Tests de non-régression techniques

| Contrôle | Commande | Résultat |
|---|---|---|
| Build frontend | `cd frontend && npm run build` | Succès (`tsc -b && vite build`) |
| Typage backend | `cd backend && npx tsc --noEmit -p tsconfig.json` | Succès, 0 erreur |
| Tests backend ciblés | `npx jest src/common/qcv-config.spec.ts src/ai-enrichment/qcv-status.spec.ts src/source-registry/source-registry.service.spec.ts src/evidence/evidence.service.spec.ts src/qualification/configuration/__tests__/qualification-settings.service.spec.ts src/ai-enrichment/ai-enrichment.reassignment.spec.ts src/ai-enrichment/ai-enrichment.two-stage.spec.ts src/qualification/configuration/__tests__/project-configuration.http.spec.ts src/qualification/tagging/__tests__/tagging.integration.spec.ts --runInBand` | 9 suites, 85 tests, tous réussis |
| Suite backend complète | `cd backend && npx jest --runInBand` | 86 suites, 702 tests, tous réussis |

Un build Vite réussi n’a pas été considéré comme suffisant : la validation navigateur réelle a été rejouée intégralement.

## 5. Validation navigateur post-correction

Services locaux : backend `http://127.0.0.1:3000`, frontend `http://127.0.0.1:5173` (proxy Vite), Chromium headless Playwright. Résultats bruts : `/tmp/opencode/4a1_final_results.json`.

| Contrôle | Résultat | Observation |
|---|---|---|
| `D1_step_any` | PASS | `step=any`, `checkValidity()=true` |
| `D1_default_0_5` | PASS | `minRelevance=0.5` |
| `D1_save_notification` | PASS | Notification de succès QCV |
| `D1_persistence_reload_api` | PASS | UI et API : `supported=0.45`, `minRelevance=0.5` |
| `D1_business_error_readable_no_write` | PASS | Message backend « Les seuils QCV doivent être ordonnés… », config inchangée |
| `D1_bound_error_backend` | PASS | `minRelevance=0` → HTTP 400, message lisible, config inchangée |
| `D2_outsider_created` | PASS | Nouveau compte non membre, aucun compte existant modifié |
| `D2_access_denied_message` | PASS | API 403 + message « Accès refusé : vous n'avez pas accès à ce projet. » |
| `D2_no_infinite_loading` | PASS | Bouton « Réessayer » présent, chargement persistant absent |
| `PROVENANCE_locale_source_offsets` | PASS | Source, canal, date, page 3, paragraphe 2, offsets 31–52, fiabilité A, registre v1, URL |
| `TAG_llm_proposal_distinct` | PASS | Étiquette LLM non validée distincte des étiquettes analyste |
| `TAG_validate_analyst` | PASS | « Étiquette validée par l’analyste. » |
| `TAG_add_manual_analyst` | PASS | « Étiquette associée. », mention « (analyste) » |
| `TAG_remove` | PASS | « Étiquette retirée. », retrait confirmé par API |
| `TAG_business_error_readable` | PASS | Rejet ATTACHMENT avec messages `targetType` / `targetId` |
| `ENRICHED_confiance_llm_vs_qcv` | PASS | « Confiance LLM » et mention « ≠ QCV » |
| `LECTEUR_read_config` | PASS | Lecture QCV autorisée (`minRelevance=0.5`) |
| `LECTEUR_write_blocked_backend` | PASS | « Accès en lecture seule — modification non autorisée pour votre rôle » |

**18 contrôles, 18 PASS, 0 FAIL, 0 BLOCKED.** Les parcours de configuration de qualification, déjà PASS en phase 1 et dont le code n’a pas été modifié, restent valides.

### Jeu de données synthétique utilisé

Projet dédié `7300096c-fcb5-45cd-83fd-ac127c45bea2`, organisation dédiée `8858dda6-e6b5-4d76-9199-4aec53c8e90f`, propriétaire `audit4a1.final.owner.1797516739@example.test`, membre LECTEUR `audit4a1.final.lecteur.1797516739@example.test`, non membre `audit4a1.final.outsider.1797516739@example.test`. Mot de passe des comptes éphémères : `TestPass!12345`.

Preuve synthétique `e7716be0-9e90-4cc0-ac43-f9446092d75c`, document `59a27b27-94d4-4a2d-8eb8-f032e62ced64`, source `15ae3f45-e995-40cc-a099-d2f975a70194`, localisation page 3 / paragraphe 2 / offsets 31–52, 24 définitions de base plus une définition `ATTACHMENT` personnalisée. Tous les identifiants sont consignés dans `/tmp/opencode/4a1_dataset_meta.json`.

La preuve est explicitement marquée synthétique dans son libellé, sa citation et la justification de la source. Elle n’est pas présentée comme collectée réellement. Aucun compte de test préexistant n’a été réinitialisé, aucun projet d’un autre utilisateur n’a été réutilisé.

Aucun nettoyage n’a été effectué : la suppression est irréversible et demanderait une confirmation explicite. Les enregistrements créés sont tous identifiables par le projet dédié ou le préfixe `4a1syn-1797516739`, ce qui permet un nettoyage ciblé.

## 6. Conclusion

D1 et D2 sont corrigés et re-validés en navigateur. Les parcours précédemment BLOCKED (provenance, étiquetage manuel, permissions LECTEUR) sont désormais couverts par des tests navigateur réels. Aucun commit ni push n’a été effectué. Le sous-lot 4a-1 peut être clôturé ; le lot 4a-2 n’est pas démarré.
