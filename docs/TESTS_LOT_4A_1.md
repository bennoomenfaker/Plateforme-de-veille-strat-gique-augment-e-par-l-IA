# Tests — Sous-lot 4a-1

Date : 2026-12-17

Ce rapport distingue ce qui a été exécuté et observé de ce qui reste non testé. Tous les tests ont été lancés localement.

---

## 1. Résumé des exécutions

| Vérification | Commande | Résultat observé |
|---|---|---|
| Typage backend | `cd backend && npx tsc --noEmit -p tsconfig.json` | Succès, aucune erreur |
| Build frontend | `cd frontend && npm run build` | Succès (`tsc -b && vite build`) |
| Tests backend ciblés 4a-1 | `cd backend && npx jest src/common/qcv-config.spec.ts src/ai-enrichment/qcv-status.spec.ts src/source-registry/source-registry.service.spec.ts src/evidence/evidence.service.spec.ts src/qualification/configuration/__tests__/qualification-settings.service.spec.ts src/ai-enrichment/ai-enrichment.reassignment.spec.ts src/ai-enrichment/ai-enrichment.two-stage.spec.ts --runInBand` | Premier passage : 6 suites passées, 1 échec de test (mock du test de validation). Après correction, le spec concerné passe (10 tests). La suite complète repasse ensuite intégralement. |
| Tests HTTP + intégration étiquetage | `cd backend && npx jest src/qualification/configuration/__tests__/project-configuration.http.spec.ts src/qualification/tagging/__tests__/tagging.integration.spec.ts --runInBand` | 2 suites passées, 30 tests passés |
| Suite backend complète | `cd backend && npx jest --runInBand` | 86 suites passées, 4 ignorées ; 702 tests passés, 24 ignorés |

Les 4 suites ignorées et 24 tests ignorés sont ceux déjà ignorés par la configuration existante (tests conditionnés par la disponibilité de services ou d'environnement). Aucun échec observé sur les suites exécutées.

---

## 2. Couverture des nouveaux tests

### 2.1 Configuration QCV

Fichiers :

- `backend/src/common/qcv-config.spec.ts`
- `backend/src/ai-enrichment/qcv-status.spec.ts`
- `backend/src/source-registry/source-registry.service.spec.ts`
- `backend/src/qualification/configuration/__tests__/qualification-settings.service.spec.ts`
- `backend/src/qualification/configuration/__tests__/project-configuration.http.spec.ts`

Cas couverts :

- défauts historiques exacts (`minIndependent=3`, `allowSingleOfficial=true`, `officialMinGrade=A`, `minRelevance=0.5`, `minExploitable=1`, seuils `0.4 / 0.1 / -0.4`) ;
- lecture snake_case et camelCase, normalisation canonique snake_case ;
- rejet des champs inconnus, corps vide, types invalides, bornes hors limites, seuils hors bornes et seuils non ordonnés avec messages explicites ;
- lecture des seuils QCV configurés par `SourceRegistryService.getQcvConfig()` ;
- comportement par défaut du moteur QCV inchangé ;
- prise en compte des seuils `supported`, `partiallySupported`, `contradicted` configurables ;
- prise en compte de `minExploitable` avec le motif `INSUFFICIENT_EXPLOITABLE_EVIDENCE` ;
- HTTP réel : `GET/PATCH /projects/:id/qcv-config`, défauts, refus 400, mise à jour persistée, lecture `LECTEUR` autorisée, écriture `LECTEUR` refusée 403, utilisateur étranger refusé 403.

### 2.2 Paramètres de qualification

Fichiers :

- `backend/src/qualification/configuration/__tests__/qualification-settings.service.spec.ts`
- `backend/src/qualification/configuration/__tests__/project-configuration.http.spec.ts`

Cas couverts :

- `GET /projects/:id/qualification-config` inchangé (pas de fuite des champs de réglages dans le résumé) ;
- `GET/PATCH /projects/:id/qualification-config/settings` ;
- exposition de tous les paramètres validés et `keepPolicy` verrouillé ;
- mise à jour partielle, conservation des clés inconnues du JSON, incrément de version et changement de hash ;
- refus de `keepPolicy` différent de `REQUIRED_GATE`, des poids invalides, d'une somme de poids nulle, du seuil diagnostic hors bornes, des termes géographiques vides, des clés inconnues ;
- refus d'écriture pour `LECTEUR` (403) et lecture refusée pour utilisateur étranger (403).

### 2.3 Étiquetage manuel

Fichiers :

- `backend/src/qualification/tagging/__tests__/tagging.integration.spec.ts`
- tests frontend : aucun runner disponible.

Cas backend couverts :

- retrait d'une étiquette par `deleteTag` ;
- isolation par projet : suppression refusée depuis un autre projet ;
- étiquette supprimée absente de la liste ; second retrait refusé (absent).

Non testé :

- parcours navigateur du panneau `EvidenceTagPanel` (ajout, validation, retrait, affichage des définitions et des erreurs) ;
- validation visuelle de l'interface.

### 2.4 Provenance et localisation des preuves

Fichier :

- `backend/src/evidence/evidence.service.spec.ts`

Cas couverts :

- sérialisation de `paragraph_index`, `char_start`, `char_end`, `page_number` et de l'objet `location` ;
- présence de la provenance via `document` : titre, source, canal, URL source, URL article, date de publication.

Non testé :

- affichage navigateur de ces champs dans l'onglet Preuves.

### 2.5 E7 — réaffectation et recalcul

Fichier :

- `backend/src/ai-enrichment/ai-enrichment.reassignment.spec.ts`

Cas couverts :

- un élément enrichi passe de `h-old` (version 1) à `h-new` (version 2) lors d'une ré-enrichissement ;
- l'ancienne analyse est archivée dans `EnrichedItemVersion` avec `h-old` ;
- les nouvelles preuves sont créées avec `h-new` et la version 2 ;
- aucune preuve existante n'est modifiée, déplacée ou supprimée (`update`, `updateMany`, `delete`, `deleteMany` non appelés) ;
- l'ancienne évaluation est recalculée et ne compte pas l'ancienne preuve de l'élément réaffecté (`OPEN / NO_EVIDENCE`, compteur 0 dans le cas sans autre élément) ;
- la nouvelle évaluation est recalculée et compte une seule fois la nouvelle preuve (statut `SUPPORTED`, compteurs à 1) ;
- les tests de régression de la chaîne à deux étages (`ai-enrichment.two-stage.spec.ts`) passent toujours.

Limite non couverte :

- aucune route HTTP de réaffectation n'existe dans l'API actuelle ; le test simule une réaffectation réelle au niveau du service lors d'une ré-enrichissement avec changement d'hypothèse. Un parcours HTTP de réaffectation devra être ajouté si une route dédiée est créée dans un lot ultérieur.

### 2.6 Migration d'audit des configurations

- **Non testée et non appliquée** : aucune migration n'a été générée. La proposition du §7 de `docs/IMPLEMENTATION_LOT_4A_1.md` n'a aucun effet sur la base.

---

## 3. Ce qui n'a pas été vérifié

- Aucun test navigateur, aucune capture d'écran, aucun test E2E frontend.
- Le frontend n'a pas de runner de tests automatisés ; seule la compilation TypeScript + build Vite a été vérifiée.
- Aucun appel LLM réel n'a été effectué.
- Aucune vérification manuelle des formulaires de configuration de qualification / QCV dans le navigateur.
- Aucun test de charge ni de concurrence sur les PATCH de configuration.
- Aucune migration ni table d'audit en base.
