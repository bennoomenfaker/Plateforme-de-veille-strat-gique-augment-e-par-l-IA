# Validation frontend — Lot 4a-1

Date : 2026-12-17  
Périmètre : validation fonctionnelle navigateur du sous-lot 4a-1 (configuration QCV, configuration de qualification, étiquetage manuel, provenance des preuves, distinction confiance LLM / QCV, permissions).  
Mode : environnement local uniquement. Aucun appel LLM n’a été effectué.  
Phase 1 (validation initiale) : aucun code applicatif modifié.  
Phase 2 (re-validation après correction) : seuls deux fichiers frontend ont été modifiés — `frontend/src/pages/projects/ProjectQualificationConfigPage.tsx` et `frontend/src/services/api.ts` (détail dans `docs/CORRECTIONS_UI_LOT_4A_1.md`). Aucun backend, schéma Prisma, migration, `.env`, secret, commit ou push n’a été modifié.

## 1. Environnement de validation

Services locaux démarrés pour la validation :

- Backend NestJS local : `http://127.0.0.1:3000` (healthcheck HTTP 200).
- Frontend Vite local : `http://127.0.0.1:5173`.
- PostgreSQL local du projet (`veille-db-1`, port hôte `127.0.0.1:5434`) : base de développement déjà présente.
- Navigateur : Chromium headless via Playwright, viewport 1400×900.

Données utilisées :

- Comptes de test locaux créés pour la validation :
  - `audit4a1.ui.20261217@example.test` (rôle propriétaire du projet de test, autorisé à écrire) ;
  - `audit4a1.other2.20261217@example.test` / `audit4a1.other3.20261217@example.test` (utilisateurs non membres du projet de test).
- Projets de test locaux créés via l’API autorisée :
  - `Validation 4a-1 UI temp` (`5fce5a22-4b3e-4090-9bc3-f6edcbd2ee9d`) ;
  - `Validation 4a-1 QCV defaults` (`cab849aa-960b-4922-8979-484abdec9f05`).
- Aucune donnée de production n’a été utilisée.

Aucune capture d’écran n’est jointe : les écrans contiennent des libellés applicatifs et des comptes de test, mais les captures générées localement n’apportent pas d’élément de preuve supplémentaire et pourraient exposer des identifiants de comptes. Les résultats ci-dessous sont donc textuels.

## 2. Synthèse

Le tableau ci-dessous est l’**état final** après la re-validation de phase 2 (§7). La colonne « Phase 1 » conserve le résultat initial avant correction.

| Parcours | Phase 1 | Phase 2 (final) |
|---|---|---|
| Config QCV — ouverture | PASS | PASS |
| Config QCV — valeurs par défaut | PASS | PASS |
| Config QCV — modification d’un seuil | PASS (avec contournement `minRelevance=0.51`) | **PASS** sans contournement (D1) |
| Config QCV — sauvegarde | PASS (avec contournement) | **PASS** sans contournement (D1) |
| Config QCV — persistance après actualisation | PASS | PASS (UI + `GET /qcv-config`) |
| Config QCV — gestion des erreurs | PASS (validation HTML native) | **PASS** : message backend lisible, aucune écriture invalide |
| Config qualification — affichage / autoExclude / seuils / sauvegarde / persistance | PASS | PASS (phase 1, fichier inchangé) |
| Config qualification — message « relancer qualification » | PASS | PASS (phase 1, fichier inchangé) |
| Config qualification — verrouillage keepPolicy | PASS | PASS (phase 1, fichier inchangé) |
| Confiance LLM / QCV — libellés et distinction | PASS | PASS |
| Permissions — utilisateur autorisé à écrire | PASS | PASS |
| Permissions — utilisateur non membre (API) | PASS (403) | PASS (403) |
| Permissions — utilisateur non membre (UI) | FAIL (chargement infini) | **PASS** (D2) |
| Permissions — LECTEUR (lecture / écriture refusée) | BLOCKED | **PASS** |
| Étiquetage manuel — définitions (UI) | BLOCKED | **PASS** |
| Étiquetage manuel — association / validation / retrait | BLOCKED | **PASS** |
| Étiquetage manuel — erreurs métier | BLOCKED | **PASS** |
| Provenance des preuves — affichage UI | BLOCKED | **PASS** |

Aucun parcours ne reste en FAIL ou BLOCKED. Deux défauts UI constatés en phase 1 (§4) ont été corrigés puis re-validés en phase 2.

## 3. Détail des parcours

### 3.1 Configuration QCV

Page : `/projects/:id/qualification-config`, section « Configuration QCV ».

#### Ouverture de la configuration — PASS

Étapes :

1. Connexion avec `audit4a1.ui.20261217@example.test`.
2. Ouverture de `/projects/5fce5a22-4b3e-4090-9bc3-f6edcbd2ee9d/qualification-config`.

Résultat observé : titre « Configuration QCV » présent ; formulaire rendu ; état de chargement terminé.

#### Affichage des valeurs par défaut — PASS

Étapes :

1. Création d’un projet de test sans `qcv_config`.
2. Ouverture de la page de configuration.

Valeurs observées :

| Champ | Valeur |
|---|---|
| Sources indépendantes min. | 3 |
| Preuves exploitables min. | 1 |
| Pertinence minimale | 0.5 |
| Seuil supporté | 0.4 |
| Seuil partiellement supporté | 0.1 |
| Seuil contredit | -0.4 |

Ces valeurs correspondent aux défauts historiques documentés.

#### Modification d’un seuil — PASS

Étapes :

1. Passage de `Seuil supporté` de `0.4` à `0.45`.
2. Ajustement de `Pertinence minimale` à `0.51` pour satisfaire la validation HTML native du champ (`min=0.01`, `step=0.05`).
3. Vérification visuelle du champ modifié.

Résultat observé : champ modifié dans le formulaire.

#### Sauvegarde — PASS

Étapes :

1. Clic sur « Enregistrer la configuration QCV ».

Résultat observé : notification de succès « Paramètres QCV enregistrés… » affichée.

#### Actualisation et persistance — PASS

Étapes :

1. Rechargement de la page.
2. Relecture du champ `Seuil supporté`.

Résultat observé : `0.45` conservé après rechargement.

#### Gestion des erreurs de validation — PASS (validation HTML native)

Étapes :

1. Mise de `Sources indépendantes min.` à `0`.
2. Clic sur « Enregistrer la configuration QCV ».

Résultat observé : formulaire marqué invalide ; message natif du navigateur : `Value must be greater than or equal to 1.` ; aucune requête de sauvegarde invalide envoyée.

Limite : le retour est celui du navigateur (`constraint validation`), pas un bandeau applicatif personnalisé. Ce comportement empêche bien la sauvegarde invalide.

### 3.2 Configuration de qualification

Page : `/projects/:id/qualification-config`, section « Paramètres du moteur de qualification ».

#### Affichage des paramètres — PASS

Étapes :

1. Ouverture de la page avec le compte propriétaire du projet de test.

Résultat observé : section visible, avec `autoExclude`, poids, seuils et mention indiquant que `keepPolicy` reste verrouillé sur `REQUIRED_GATE`.

#### Modification de autoExclude — PASS

Étapes :

1. Bascule de la case « Auto-exclusion activée ».

Résultat observé : `true → false` puis état coché/décoché cohérent dans l’UI.

#### Modification d’un seuil ou d’un poids — PASS

Étapes :

1. Passage de `Seuil pertinence diagnostic` de `0.35` à `0.4`.

Résultat observé : champ modifié.

#### Sauvegarde, persistance et message de requalification — PASS

Étapes :

1. Clic sur « Enregistrer les paramètres ».
2. Rechargement de la page.

Résultat observé :

- notification de succès affichée avec version de configuration ;
- mention indiquant qu’il faut relancer la qualification / que la requalification est nécessaire ;
- `Seuil pertinence diagnostic = 0.4` conservé après rechargement.

#### Verrouillage de keepPolicy — PASS

Étapes :

1. Lecture de la section configuration.
2. Recherche de champs éditables liés à `keepPolicy`.

Résultat observé : `keepPolicy` est affiché comme verrouillé sur `REQUIRED_GATE` ; aucun champ éditable `keepPolicy` présent.

### 3.3 Étiquetage manuel

#### Affichage des définitions — BLOCKED

Le panneau UI d’étiquetage n’a pas pu être ouvert, faute de preuve accessible dans un projet contrôlé par un compte connectable.

Contrôle complémentaire hors navigateur : `GET /projects/:id/tag-definitions` avec le compte propriétaire retourne HTTP 200 (liste vide) ; la création d’une définition de test via `POST /projects/:id/tag-definitions` retourne HTTP 201 et la définition apparaît dans un `GET` suivant. Ce contrôle API ne remplace pas la vérification navigateur demandée.

#### Association d’une étiquette à une preuve — BLOCKED

Aucune preuve n’existe dans les projets des comptes de test connectables. Le projet qui contient des preuves (`78232924-3c2b-4a02-9fa6-9c37c4dfa5d1`) appartient à un autre utilisateur local dont le mot de passe n’est pas connu. Aucun contournement d’accès n’a été effectué.

#### Validation de l’étiquette — BLOCKED

Même limite : aucune preuve accessible pour créer puis valider une étiquette via l’UI.

#### Retrait de l’étiquette — BLOCKED

Même limite : aucune preuve accessible pour créer puis retirer une étiquette via l’UI.

#### Affichage des erreurs métier — BLOCKED

Même limite : aucune preuve accessible pour déclencher une erreur métier via l’UI.

### 3.4 Provenance des preuves

Parcours : onglet « Preuves » de `/projects/:id/insights`.

Éléments à vérifier : nom de la source, canal de collecte, URL source, URL article, date de publication, page, paragraphe, offsets.

Résultat : BLOCKED.

Raison : aucun projet accessible avec un compte de test connectable ne contient de preuve. Le projet local contenant quatre preuves appartient à un autre utilisateur, dont le mot de passe n’est pas connu. L’API et les champs de provenance sont couverts par les tests backend/intégration du lot 4a-1, mais l’affichage réel n’a pas pu être vérifié dans le navigateur.

### 3.5 Confiance LLM et QCV

#### Libellés dans `ProjectEnrichedItemsPage` — PASS

Page : `/projects/:id/enriched`.

Résultat observé :

- libellé « Confiance LLM » présent ;
- ancien libellé ambigu « Confiance moy. » absent ;
- aucune présentation de la confiance LLM comme soutien documentaire QCV.

#### Distinction QCV dans le dashboard insights — PASS

Page : `/projects/:id/insights`.

Résultat observé : section « Preuves » / QCV identifiable ; la confiance LLM n’est pas présentée comme une preuve.

### 3.6 Permissions

#### Utilisateur autorisé à écrire — PASS

Le compte propriétaire du projet de test a pu :

- ouvrir la configuration ;
- modifier QCV et qualification ;
- sauvegarder les deux configurations ;
- observer la persistance après rechargement.

#### Utilisateur d’une autre organisation / non membre — PASS côté API, FAIL côté UI

Étapes :

1. Connexion avec `audit4a1.other3.20261217@example.test` (non membre du projet de test).
2. Appel direct `GET /projects/:id/qualification-config`.
3. Ouverture navigateur de la même page.

Résultat observé :

- API : HTTP 403 avec « Accès refusé à ce projet » → contrôle d’accès backend correct ;
- UI : la page reste sur « Chargement de la configuration… » sans message d’erreur ni redirection → défaut d’affichage (§4, défaut D2).

Aucun contournement d’accès n’a été effectué.

#### LECTEUR — BLOCKED

Un compte LECTEUR existe dans la base locale (`audit.lecteur.1797428055634@example.test`), mais son mot de passe n’est pas connu. Il n’existe pas de compte LECTEUR de test connectable. Aucune création de membership ou réinitialisation de mot de passe n’a été faite, afin de ne pas contourner les contrôles d’accès.

## 4. Défauts constatés en phase 1 (corrigés en phase 2)

### D1 — Sauvegarde QCV bloquée par la validation HTML du champ « Pertinence minimale »

- Page : `/projects/:id/qualification-config`, section « Configuration QCV ».
- Gravité fonctionnelle : moyenne.
- Étapes de reproduction :
  1. Ouvrir la configuration QCV d’un projet ;
  2. modifier uniquement un seuil, par exemple `Seuil supporté = 0.45`, sans toucher à `Pertinence minimale` ;
  3. cliquer sur « Enregistrer la configuration QCV ».
- Résultat observé : aucun appel réseau de sauvegarde, aucune notification de succès. Le formulaire est invalide parce que la valeur par défaut `0.5` du champ `Pertinence minimale` n’est pas alignée sur `min=0.01` et `step=0.05` (la validation native attend `0.46`, `0.51`, …). Le message natif n’est pas visible dans le flux tant que l’utilisateur ne cible pas spécifiquement le champ.
- Résultat attendu : la valeur par défaut fournie par le backend doit être valide vis-à-vis des contraintes HTML du champ, ou la validation doit être ajustée pour accepter `0.5`.
- Contournement utilisé en phase 1 : passer `Pertinence minimale` à `0.51` avant la sauvegarde.
- **Corrigé en phase 2** : `step="any"` sur le champ (les bornes et la cohérence restent validées par le backend). Re-validation §7.1.

### D2 — Page de configuration bloquée en chargement pour un utilisateur non membre

- Page : `/projects/:id/qualification-config`.
- Gravité fonctionnelle : moyenne (UI), sans impact sur le contrôle d’accès backend (HTTP 403 confirmé).
- Étapes de reproduction :
  1. Se connecter avec un utilisateur non membre du projet ;
  2. ouvrir directement l’URL de configuration du projet.
- Résultat observé : affichage persistant de « Chargement de la configuration… », sans message d’erreur, sans redirection.
- Résultat attendu : afficher un message d’accès refusé / projet introuvable, ou rediriger l’utilisateur.
- **Corrigé en phase 2** : agrégation des cinq erreurs de lecture, priorité à l’erreur sur le chargement, messages explicites 403/404, bouton « Réessayer », plus de retry sur erreurs 4xx. Re-validation §7.2.

## 5. Avis de clôture du sous-lot 4a-1

### Avis initial (phase 1)

Ne pas clôturer : D1 et D2 non corrigés, provenance, étiquetage et LECTEUR non vérifiés en navigateur.

### Avis final (après phase 2)

Les deux défauts UI sont corrigés et re-validés en navigateur (§7.1, §7.2). Les parcours précédemment BLOCKED ont été exercés sur un jeu de données synthétique local dédié (§7.3 à §7.5) : provenance et localisation de la preuve, définitions d’étiquettes, association/validation/retrait, erreurs métier, lecture/autorisation du propriétaire, lecture/refus d’écriture du membre LECTEUR, distinction confiance LLM / QCV.

Vérifications techniques complémentaires : build Vite réussi, typage backend sans erreur, 9 suites ciblées (85 tests) puis suite backend complète (86 suites, 702 tests) réussies.

Avis : **le sous-lot 4a-1 peut être clôturé**. La clôture porte sur le périmètre initial (pas de nouvelle fonctionnalité, pas de lot 4a-2). Aucun commit ni push n’a été effectué : la clôture est un avis fonctionnel, pas une opération Git.

## 6. État local laissé après validation

Les modifications locales préexistantes (y compris celles du sous-lot 4a-1) ont été conservées telles quelles. Aucun backend, schéma Prisma, migration, `.env`, secret, commit ou push n’a été modifié. Seuls les deux fichiers frontend listés en tête de document ont été corrigés en phase 2.

Données de test créées dans la base locale de développement uniquement :

- phase 1 — utilisateurs : `audit4a1.ui.20261217@example.test`, `audit4a1.other.20261217@example.test`, `audit4a1.other2.20261217@example.test`, `audit4a1.other3.20261217@example.test` ; projets : `Validation 4a-1 UI temp` (`5fce5a22-4b3e-4090-9bc3-f6edcbd2ee9d`) et `Validation 4a-1 QCV defaults` (`cab849aa-960b-4922-8979-484abdec9f05`) ;
- phase 2 — jeu synthétique isolé décrit en §7.0. Aucune donnée existante n’a été réutilisée, modifiée ou supprimée. Aucun compte de test préexistant n’a été réinitialisé.

Les identifiants complets du jeu synthétique sont consignés dans `/tmp/opencode/4a1_dataset_meta.json`. Aucun nettoyage n’a été effectué : la suppression est irréversible et nécessiterait une confirmation explicite. Les enregistrements créés sont tous préfixés `4a1syn-<run>` ou associés au projet `7300096c-fcb5-45cd-83fd-ac127c45bea2`, ce qui permet un nettoyage ciblé ultérieur.

Les serveurs de développement (backend 3000, frontend 5173) ont été arrêtés à la fin de la phase 1, puis relancés pour la phase 2. Ils sont arrêtés à la fin de la phase 2.

## 7. Re-validation navigateur après corrections (phase 2)

### 7.0 Jeu de données synthétique isolé

Créé uniquement via les API locales autorisées, puis par un script Prisma local ciblé pour les objets sans endpoint d’écriture (preuve, document, registre source). Aucun appel LLM, aucun employé ou document réel.

| Élément | Valeur |
|---|---|
| Projet dédié | `7300096c-fcb5-45cd-83fd-ac127c45bea2` |
| Organisation dédiée | `8858dda6-e6b5-4d76-9199-4aec53c8e90f` |
| Propriétaire | `audit4a1.final.owner.1797516739@example.test` |
| Membre LECTEUR | `audit4a1.final.lecteur.1797516739@example.test` |
| Non membre (contrôle) | `audit4a1.final.outsider.1797516739@example.test` |
| Mot de passe (comptes éphémères) | `TestPass!12345` |
| Preuve synthétique | `e7716be0-9e90-4cc0-ac43-f9446092d75c` |
| Document / source | `59a27b27-94d4-4a2d-8eb8-f032e62ced64` / `15ae3f45-e995-40cc-a099-d2f975a70194` |
| Localisation | page 3, paragraphe 2, offsets 31–52 |
| Provenance | source officielle `OFFICIAL`, catégorie A, registre v1, URL `https://synth-1797516739.example.test/article/1` |
| Définitions | 24 définitions de base amorcées + 1 définition `ATTACHMENT` personnalisée (`Axe test 4a1`) |
| Étiquette initiale | `NATURE : SIGNAL`, source `LLM`, non validée |

Tous les libellés et la citation sont explicitemment marqués « synthétique ». Cette preuve n’est **pas** présentée comme collectée réellement.

### 7.1 D1 — QCV : sauvegarde sans contournement — PASS

Sur le projet dédié, sans toucher à `Pertinence minimale` :

1. `step="any"` confirmé sur le champ ; `checkValidity() = true` ; valeur par défaut `0.5`.
2. `Seuil supporté` modifié de `0.4` à `0.45` ; clic sur « Enregistrer la configuration QCV ».
3. Notification « Paramètres QCV enregistrés. Ils s’appliquent aux prochaines évaluations. »
4. Rechargement : UI `supported=0.45`, `minRelevance=0.5` ; `GET /projects/:id/qcv-config` HTTP 200 avec les mêmes valeurs.
5. Erreur métier via UI (`partiallySupported=0.9` > `supported`) : message backend lisible « Les seuils QCV doivent être ordonnés… », configuration inchangée.
6. Erreur de bornes via API (`minRelevance=0`) : HTTP 400, message « minRelevance doit être un nombre strictement supérieur à 0 et inférieur ou égal à 1. », configuration inchangée.

### 7.2 D2 — Non membre : accès refusé lisible — PASS

1. Nouveau compte non membre créé (aucun compte existant modifié).
2. `GET /projects/:id/qcv-config` → HTTP 403.
3. Ouverture navigateur de `/projects/:id/qualification-config`.
4. Message affiché : « Accès refusé : vous n'avez pas accès à ce projet. »
5. Bouton « Réessayer » présent ; plus aucun « Chargement de la configuration… » persistant.

### 7.3 Provenance et localisation — PASS

Onglet « Preuves » de `/projects/:id/insights`. Tous les éléments attendus sont affichés : titre du document synthétique, citation, nom de la source, `Canal : WEB`, date de publication, `page 3`, `paragraphe 2`, `offsets 31–52`, `Fiabilité A`, `OFFICIAL`, `Source officielle`, `Registre v1` et lien « Ouvrir la source ».

### 7.4 Étiquetage manuel — PASS

1. Définitions amorcées et visibles dans le panneau (`Consulter les définitions`).
2. Étiquette `NATURE : SIGNAL` affichée comme proposition LLM, sans mention « analyste ».
3. Clic « Valider » → « Étiquette validée par l’analyste. » ; l’étiquette apparaît ensuite comme validée et portée par l’analyste (décision humaine enregistrée).
4. Association manuelle `THEME : CONCURRENCE` → « Étiquette associée. » et mention « (analyste) ».
5. Retrait de cette étiquette → « Étiquette retirée. » ; vérification API : plus aucune `CONCURRENCE`, seul `SIGNAL` subsiste.
6. Erreur métier `ATTACHMENT : Axe test 4a1` sans cible → « Étiquette refusée par les règles métier : La dimension ATTACHMENT exige un targetType…, La dimension ATTACHMENT exige un targetId non vide. »
7. Confiance LLM / QCV : libellé « Confiance LLM » et mention explicitant qu’il ne s’agit pas d’un score QCV, sur `/projects/:id/enriched`.

### 7.5 Permissions LECTEUR — PASS

1. Connexion avec le membre LECTEUR : lecture de la configuration QCV autorisée (`minRelevance=0.5`), preuve et étiquettes lisibles.
2. Tentative d’association d’une étiquette via l’UI : le bouton est rendu par le frontend, mais le backend refuse avec « Accès en lecture seule — modification non autorisée pour votre rôle », message affiché dans le panneau.
3. Observation : le frontend n’a pas été modifié pour masquer les actions du LECTEUR sur ce panneau ; le contrôle d’accès backend, déjà testé dans le lot 4a-1, empêche effectivement l’écriture. Aucune modification des permissions backend n’a été faite pour contourner le défaut frontend.

### 7.6 Résultats consolidés

18 contrôles navigateur exécutés, 18 PASS, 0 FAIL, 0 BLOCKED. Détail brute : `/tmp/opencode/4a1_final_results.json`.

Contrôles techniques : `npm run build` (frontend) réussi ; `npx tsc --noEmit -p tsconfig.json` (backend) sans erreur ; 9 suites ciblées (85 tests) puis suite Jest complète (86 suites, 702 tests) réussies.
