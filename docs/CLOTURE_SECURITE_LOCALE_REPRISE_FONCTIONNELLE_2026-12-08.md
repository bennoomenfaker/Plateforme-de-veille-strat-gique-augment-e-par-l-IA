# Clôture sécurité locale et reprise fonctionnelle — rapport de passation

> **Date** : 2026-12-08
> **Portée** : lecture des documents et du dépôt **locaux**, vérification des
> preuves existantes. **Aucune** connexion SSH/VPS, **aucune** opération sur la
> base de production, **aucune** migration, **aucun** déploiement, **aucun**
> commit, **aucun** push, **aucune** modification de code applicatif.
> **But** : clore formellement la partie locale de la sécurité, puis fixer la
> prochaine étape fonctionnelle sans réécrire la roadmap.
> **Documents de référence** : `ROADMAP_GLOBALE_VEILLEAI.md` (le plan),
> `ETAT_AVANCEMENT_VEILLEAI.md` (les statuts), ADR-011, rapports T-0.6.

---

## 1. Clôture de la sécurité locale

### 1.1 Verdict

| Question | Réponse |
|---|---|
| La chaîne de sauvegarde/restauration **locale** est-elle prouvée ? | **OUI** |
| La partie locale de `T-0.6` est-elle close ? | **OUI — `DONE_LOCAL`** |
| `T-0.6` (tâche complète) est-elle `DONE` ? | **NON — reste `PARTIAL`** : dump de production, restauration de ce dump, copie hors site |
| Le chantier « sécurité locale » peut-il passer au second plan ? | **OUI**, sous réserve que les opérations de production restent suivies séparément |
| Des tests locaux doivent-ils être rejoués ? | **NON** — preuves disponibles, aucune raison de relancer |

La formulation retenue sépare deux états qui ne doivent plus être confondus :

- **`DONE_LOCAL`** : prouvé sur le poste, avec artefacts et rapport.
- **`OPERATIONNEL_PRODUCTION`** : prouvé sur la production. **Rien de tel
  aujourd'hui pour la sauvegarde.**

### 1.2 Preuves vérifiées

| Preuve | Fichier | Constat |
|---|---|---|
| Rapport de test local | `RAPPORT_TEST_T0_6_SAUVEGARDE_RESTAURATION_2026-12-08.md` | verdict « GO local », `T-0.6` `PARTIAL`, 2 défauts corrigés et prouvés |
| Plan et critères GO/NO-GO | `PLAN_SAUVEGARDE_RESTAURATION_T0_6.md` | §8 : critères 1–4 et 9–10 satisfaits, 5 et 8 manquants, 6–7 prouvés **localement** |
| Scripts | `scripts/backup/pg_backup.sh`, `pg_verify_dump.sh`, `pg_restore_test.sh`, `integrity_report.sql` | présents, non suivis par git, garde-fous documentés |
| Statut officiel | `ETAT_AVANCEMENT_VEILLEAI.md` CH-0 | `T-0.6` `PARTIAL` — chaîne prouvée en local le 2026-12-08 |
| Décision migrations | ADR-011 / `ANALYSE_T0_10…` | scénario A accepté, **exécution `NO-GO`** |

### 1.3 Ce qui est réellement clôturé

| Capacité | État | Preuve |
|---|---|---|
| Dump logique cohérent (`pg_dump -Fc -Z 9`) | ✅ `DONE_LOCAL` | 192 148 octets, 44 `TABLE DATA` |
| Empreinte SHA-256 et manifeste d'intégrité | ✅ `DONE_LOCAL` | manifeste 61 lignes, `sha256sum -c` OK |
| Chiffrement symétrique GPG AES-256 | ✅ `DONE_LOCAL` | archive 104 891 octets, déchiffrée identique octet à octet |
| Rejet d'une passphrase erronée | ✅ `DONE_LOCAL` | échec propre, code 1, aucun faux positif |
| Vérification d'archive sans restauration | ✅ `DONE_LOCAL` | sommaire lisible, tailles conformes |
| Restauration en base jetable + comparaison | ✅ `DONE_LOCAL` | base `veille_restore_test_*`, 459 lignes, 61 lignes de rapport identiques |
| Nettoyage : aucune base de test résiduelle | ✅ `DONE_LOCAL` | suppression après validation uniquement |
| Comportement en cas d'échec (base conservée) | ✅ `DONE_LOCAL` | test négatif sur archive tronquée |
| Source inchangée par le test | ✅ `DONE_LOCAL` | `veille_db` : 61 lignes identiques avant/après |
| Procédure de rollback écrite | ✅ `DONE_LOCAL` | plan §7, matrice M1→M5 |
| Dump de production | ❌ **non fait** | autorisation requise |
| Restauration du dump de production | ❌ **non fait** | dépend du dump |
| Égalité des comptes production | ❌ **non fait** | dépend de la restauration |
| Copie hors machine | ❌ **non fait** | action utilisateur |
| Séparation de la passphrase | ⚠️ **à faire** | la passphrase ne doit pas aller sur le même support que l'archive |
| Sauvegarde récurrente (cron) | ❌ **non fait** | non autorisée |
| Chiffrement au repos du volume PostgreSQL | ❓ **non vérifié** | aucun document ne le prouve |
| TLS en transit (API, DB, interservices) | ❓ **non vérifié** | aucun document ne le prouve |

### 1.4 Ce qui reste exclusivement en production

Ces points ne relèvent plus du chantier local et ne doivent pas bloquer la
reprise fonctionnelle :

1. Dump de production, rapatriement, vérification SHA-256.
2. Restauration de **ce** dump en base jetable locale + égalité des comptes
   (≈ 15 821 `RawItem`).
3. Copie hors site de l'archive, du checksum et du manifeste.
4. Conservation de la passphrase sur un support distinct.
5. Sauvegarde récurrente et test de restauration périodique.
6. `T-0.3` : fenêtre de maintenance et application des 5 migrations (toujours
   `NO-GO`).

Chacun exige une autorisation distincte. **Aucun n'est déclaré fait.**

### 1.5 Les trois couches de sécurité restent distinctes

| Couche | Protège | État |
|---|---|---|
| Chiffrement des archives | les exports et copies hors machine | ✅ prouvé en local |
| Chiffrement au repos | le volume PostgreSQL | ❓ non vérifié |
| TLS en transit | API, base, interservices | ❓ non vérifié |

Une archive chiffrée ne prouve ni le chiffrement du volume, ni TLS, ni qu'elle est
restaurable — seule une restauration de contrôle le prouve.

---

## 2. État de la roadmap

Chiffres recomptés dans `ETAT_AVANCEMENT_VEILLEAI.md` §2, sans modification de
statut.

| Statut | Nombre |
|---|---|
| ✅ `DONE` | **17** |
| 🟡 `PARTIAL` | **25** |
| 🔵 `IN PROGRESS` | **0** |
| ⬜ `TODO` | **40** |
| ⛔ `BLOCKED` | **2** |
| **Total** | **84** |

Répartition par chantier :

| Chantier | Tâches | DONE | PARTIAL | TODO | BLOCKED |
|---|---|---|---|---|---|
| CH-0 Stabilisation / isolation / sauvegardes | 10 | 4 | 1 | 3 | 2 |
| CH-1 Collecte intelligente | 11 | 3 | 4 | 4 | 0 |
| CH-2 Authentification et sessions | 7 | 1 | 2 | 4 | 0 |
| CH-3 Gestion documentaire et stockage | 8 | 1 | 3 | 4 | 0 |
| CH-4 Prétraitement et qualité | 7 | 1 | 4 | 2 | 0 |
| CH-5 Qualification et analyse | 12 | 6 | 0 | 6 | 0 |
| CH-6 Scoring, bruit, criticité | 7 | 0 | 3 | 4 | 0 |
| CH-7 Orchestration et IA augmentée | 7 | 0 | 2 | 5 | 0 |
| CH-8 Diffusion et décision | 8 | 1 | 4 | 3 | 0 |
| CH-9 Architecture et industrialisation | 7 | 0 | 2 | 5 | 0 |

Jalons : **J1 clos** (checkpoint git T-0.7, CI verte), **J2 partiel** (T-0.6
local prouvé, T-0.3 `NO-GO`), J3–J7 ouverts.

### 2.1 Distinction à conserver : local vs production

`T-0.1`, `T-5.4`, `T-5.5`, `T-5.6` sont `DONE` **localement** mais **pas
déployés**. La production tourne sur `408b6dc`, avec 11 migrations sur 16. Le
statut `DONE` de ces tâches doit toujours être lu comme `DONE_LOCAL` tant que
`T-0.3` n'est pas exécutée.

---

## 3. Chantiers fonctionnels suivants

Pour chacun : état constaté, travail restant, dépendances, tests nécessaires.
Aucun n'est commencé par ce document.

### 3.1 Collecte dynamique — Playwright (`T-1.5`, `T-1.6`, `T-1.7`, `T-1.11`)

| Aspect | Constat |
|---|---|
| État | ⬜ `TODO`. `playwright` **absent** des dépendances de `backend/package.json` (présent uniquement dans `node_modules` de tiers) |
| Existant | `connectors/rss.service.ts`, `web.service.ts` (cheerio), `pdf-scraper.service.ts`, branche `API` |
| Travail restant | connecteur navigateur ; attente explicite du DOM ; scroll/lazy load ; pagination ; timeouts et erreurs ; extraction titre/date/liens/métadonnées ; traçabilité de la source ; dédup via `RawItem @@unique([project_id, hash])` |
| Dépendances | `T-1.1`–`T-1.4` (satisfaites), décision ADR-007 (nouveau connecteur **ou** remplacement — recommandation : nouveau connecteur, les flux RSS/HTTP restent) |
| Tests | unitaires sur un DOM statique sauvegardé ; intégration sur 2–3 sources SPA réelles ; non-régression des 4 connecteurs |
| Risque | ressource navigateur (mémoire, temps), blocages anti-bot, dépendance légale |
| Ordre | après `T-5.11` (le pipeline doit d'abord consommer la qualification) |

### 3.2 JWT en cookies `HttpOnly` (`T-2.2`, `T-2.3`, `T-2.5`, `T-2.6`)

| Aspect | Constat |
|---|---|
| État | ⬜ `TODO`. `frontend/src/services/api.ts:29,43-51` lit/écrit `access_token` et `refresh_token` dans `localStorage` ; `AdminPage.tsx:13` idem pour `admin_token` ; `ProfilePage.tsx:35,55` utilise encore le refresh token |
| Travail restant | cookies `HttpOnly` + `Secure` + `SameSite` ; rotation et révocation ; protection CSRF double-submit ou token lié ; endpoints `login`/`refresh`/`logout` ; guards et interceptors ; suppression des jetons du stockage navigateur ; compatibilité des 4 rôles (`PROPRIETAIRE`, `MANAGER`, `EQUIPE_VEILLE`, `LECTEUR`) |
| Dépendances | `T-2.4` (rotation partielle : jetons stockés **en clair** en base → à hasher) ; ADR-008 |
| Tests | e2e login/refresh/logout ; cookie non lisible en JS ; CSRF refusé sans token ; isolation inter-organisations ; non-régression des guards |
| Risque | régression d'authentification sur 35 utilisateurs réels si déployé sans tests ; à faire **localement d'abord** |

### 3.3 Upload et stockage documentaire (`T-3.2`–`T-3.5`)

| Aspect | Constat |
|---|---|
| État | 🟡 `PARTIAL`. Upload PDF + extraction + dédup : `DONE`. `upload.controller.ts:26` utilise `FileInterceptor('file')` **sans** `limits` ni `fileFilter` |
| Travail restant | limite de taille (~10 Mo) ; filtre MIME réel (pas seulement l'extension) ; vérification d'intégrité du fichier ; stockage persistant (volume, puis MinIO/S3) ; accès authentifié aux fichiers ; suppression du service statique public `/uploads` ; politique de rétention |
| Dépendances | `T-0.9` (**`BLOCKED`**, production) pour la persistance ; `T-3.3`/`T-3.5` sont réalisables en local sans migration |
| Tests | rejet d'un fichier trop gros ; rejet d'un faux PDF ; accès anonyme refusé ; fichier retrouvé après redémarrage (une fois le volume en place) |
| Risque | ne jamais considérer un upload réussi comme un stockage réussi — 2 fichiers déjà perdus en production |

### 3.4 Qualification de l'information (`T-5.7`, `T-5.11`, `T-5.12`)

| Aspect | Constat |
|---|---|
| État | moteur `DONE` local (9 suites / 28 tests) ; **aucun controller** dans `backend/src/qualification/` ; `QualificationService` jamais injecté hors module ; `DocumentQualification` non alimenté |
| Travail restant | API de lecture/lancement + garde `JwtAuthGuard` + isolation `OrgAccessService` ; écran de revue ; branchement après `ProcessedItem` ; gestion d'erreurs et idempotence ; périmètres configurables |
| Dépendances | `T-5.6` (fait) ; aucune migration pour `T-5.7` |
| Tests | 409 `CONFIG_INCOMPLETE` sur projet incomplet ; `limit ≤ 100` ; 403 hors organisation ; décision persistée une seule fois ; non-régression des 28 tests du moteur |
| Règles à respecter | `KEEP = sectorSignal AND (marketMatch OR actorMatchWithKnownMarket)` ; la localisation de l'acteur **n'exclut jamais** ; marchés inconnus → `REVIEW + ACTOR_MARKET_UNKNOWN` |
| Détail | `FICHE_DEMARRAGE_T5_7_QUALIFICATION_API_UI.md`, `PROPOSITION_PERIMETRES_ACTEUR_MARCHE_2026-12-08.md` (niveau 2) |

### 3.5 Taux de bruit et taux de pertinence (`T-6.2`)

| Aspect | Constat |
|---|---|
| État | ⬜ `TODO`. Aucun modèle ni indicateur ; `alertes.service.ts` utilise des seuils fixes |
| Définition à figer | bruit = non pertinents / collectés × 100 ; pertinence = pertinents / **évalués** × 100 |
| Exigences | afficher le dénominateur et la période ; ne jamais calculer sur des statuts non évalués ; distinguer `EXCLUDE`, `REVIEW`, `KEEP` ; décliner par projet, axe, hypothèse, source |
| Dépendances | `T-5.7` puis `T-5.11` (sans décisions persistées, il n'existe pas de dénominateur fiable) |
| Tests | jeu de données à statuts connus ; vérification des taux attendus ; refus de division par zéro |

### 3.6 Évaluation CRAAP (`T-5.8`)

| Aspect | Constat |
|---|---|
| État | ⬜ `TODO`. Aucun modèle `CraapEvaluation` |
| Travail restant | grille Currency / Relevance / Authority / Accuracy / Purpose ; séparation explicite entre **qualité de la source** (`SourceRegistry` A–E, `DONE`) et **pertinence pour une hypothèse** |
| Dépendances | `T-5.2` (fait), `T-6.2` (pour rattacher les scores à un dénominateur) |
| Tests | barème reproductible ; absence de score inventé quand une dimension est inconnue ; traçabilité de la justification |

### 3.7 Scoring stratégique et criticité (`T-6.3`, `T-6.4`, `T-6.7`)

| Aspect | Constat |
|---|---|
| État | 🟡 `PARTIAL`. `enrichment-schema.ts` expose relevance/confidence/sentiment ; `weak-signal.service.ts` et `trend-detection.service.ts` existent ; pas de criticité |
| Travail restant | dimensions pertinence, fiabilité, importance, nouveauté, urgence, probabilité, impact ; `Criticité = Probabilité × Impact` ; matrice 5×5 ; distinction opportunité / menace / risque / avantage stratégique ; chaque score traçable |
| Dépendances | `T-6.2`, `T-6.3`, `T-5.8` |
| Tests | cas limites 1×1 et 5×5 ; explicabilité conservée ; pas de confiance affichée sans score calculé |
| Interdit | afficher une précision ou une confiance artificielle |

---

## 4. Prochaine tâche proposée

**Proposition : `T-5.7` — API et UI de qualification, en local uniquement.**

Pourquoi celle-ci :

1. Ses prérequis code sont satisfaits (`T-5.6` `DONE`, 28 tests verts).
2. Elle ne demande **aucune migration** ni aucun accès production.
3. C'est la porte d'entrée de toute la chaîne de valeur suivante : sans décision
   persistée, ni `T-5.11`, ni `T-6.2` (bruit), ni `T-5.8` (CRAAP), ni `T-6.4`
   (criticité) ne peuvent être mesurés.
4. Les tâches classées avant elle dans la séquence de reprise sont bloquées sur
   une autorisation de production (`T-0.3`, `T-0.9`) ou sur `T-0.6` prod.

Périmètre exact proposé (à valider avant écriture) :

- `backend/src/qualification/qualification.controller.ts` avec
  `JwtAuthGuard` et `OrgAccessService.assertProjectRead/Write` ;
- `GET /projects/:projectId/qualification-readiness` → 200 avec état de
  configuration, ou **409 `CONFIG_INCOMPLETE`** ;
- `GET /projects/:projectId/qualifications?limit=…` (`limit ≤ 100`) ;
- lancement de qualification sur les `ProcessedItem` non qualifiés, décision
  persistée une seule fois (idempotence) ;
- tests unitaires du controller + isolation inter-organisations ;
- **aucune** modification de schéma, **aucun** écran avant validation de l'API.

Alternative de repli si `T-5.7` n'est pas autorisée : **`T-3.3`** (limite de
taille + filtre MIME sur l'upload), petite, locale, sans migration, qui ferme une
dette P1 déjà constatée.

---

## 5. Mise à jour documentaire effectuée

| Document | Modification | Ancienne information conservée |
|---|---|---|
| `ETAT_AVANCEMENT_VEILLEAI.md` §1 | comptage réel du worktree (5 docs suivis modifiés + 13 chemins non suivis : 9 docs et 4 scripts) ; ligne « clôture sécurité locale » | oui — les preuves et le journal §7 restent intacts |
| `ETAT_AVANCEMENT_VEILLEAI.md` §7 | ligne de journal datée du 2026-12-08 (clôture locale, aucune action production) | oui — historique complet |
| `ROADMAP_GLOBALE_VEILLEAI.md` | note datée : `T-0.6` `DONE_LOCAL`, reste production ; séquence de reprise fonctionnelle | oui — aucune tâche renommée, supprimée ni renumérotée |
| `docs/PROPOSITION_PERIMETRES_ACTEUR_MARCHE_2026-12-08.md` | inchangé | statut niveau 2 non prioritaire conservé |
| Code applicatif | **aucune modification** | — |

---

## 6. Garde-fous maintenus

- Travail local uniquement ; aucun accès SSH/VPS ni base de production.
- Aucune migration, même locale, sans autorisation distincte.
- Aucun commit ni push.
- Aucun fichier existant supprimé ou écrasé.
- Aucune tâche déclarée `DONE` sans preuve vérifiable.
- Aucun pays, secteur, concurrent ou mot-clé codé en dur ajouté.
- La spécification des périmètres reste un document de **niveau 2**, non
  prioritaire, et ne remplace pas `T-0.6`, `T-0.3` ou `T-0.9`.

## 7. Points ouverts à trancher par un humain

| # | Point | Impact |
|---|---|---|
| 1 | Autoriser (ou non) les opérations de production de `T-0.6` | bloque la clôture réelle de `T-0.6` et P1 de `T-0.10` |
| 2 | Autoriser `T-5.7` en local | débloque toute la mesure aval |
| 3 | Playwright : nouveau connecteur ou remplacement (ADR-007) | dette et périmètre de `T-1.5` |
| 4 | Séquence cookies `HttpOnly` avant ou après la qualification (ADR-008) | risque sécurité P0 vs valeur fonctionnelle |
| 5 | Axe « concurrentiel » : modèle `Competitor` ou `kind = COMPETITIVE` | périmètre de `T-5.12b` |
| 6 | Chiffrement au repos et TLS : à auditer, non prouvés à ce jour | sécurité d'infrastructure |
