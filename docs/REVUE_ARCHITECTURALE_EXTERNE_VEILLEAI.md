# Revue architecturale externe — VeilleAI

> **Date** : 2026-12-08
> **Destinataire** : relecteur externe (Claude Opus / Fable sur Infinall).
> **Nature** : dossier **autonome**. Il ne suppose aucune connaissance préalable du
> dépôt et ne remplace aucun document de référence : il les résume et les met en
> perspective.
> **Statut de ce document** : document de **description et de questionnement**.
> Il n'engage aucune décision, ne décrit aucune fonctionnalité prévue comme
> développée, et ne contient **aucun secret** (pas de `.env`, pas de jeton, pas
> d'adresse d'exploitation, pas de mot de passe, pas de script de sauvegarde).
> **Règle de lecture imposée au relecteur** : chaque constat est classé
> explicitement en **« constaté »** (vérifié dans le code, le schéma, les tests ou
> la base) ou **« prévu / cible »** (décrit dans la roadmap, non implémenté). Le
> relecteur doit distinguer trois niveaux dans ses réponses :
> **(1) problème réel** (défaut ou risque vérifiable), **(2) amélioration
> recommandée** (utile, non bloquante), **(3) idée facultative** (confort ou
> ambition).

---

## 0. Mode d'emploi pour l'examinateur

Ce dossier répond à une commande précise : faire auditer l'architecture d'une
plateforme de veille stratégique par IA, **sans casser** les décisions déjà
prises ni les dépendances entre tâches. Trois consignes cadrent la lecture :

1. **Ne pas confondre le plan et l'état.** La roadmap décrit une cible ; l'état
   d'avancement décrit ce qui existe. Les deux sont fournis ici, séparément.
2. **Ne pas proposer une réécriture de la roadmap.** 84 tâches sont déjà
   numérotées, ordonnées et liées par des dépendances. La revue doit dire où
   l'architecture pèche, pas renuméroter le plan.
3. **Répondre aux 11 questions de la section 12**, en classant chaque réponse
   dans l'un des trois niveaux (problème réel / amélioration recommandée / idée
   facultative) et en indiquant l'effort approximatif et le risque.

---

## 1. Le métier : ce que fait VeilleAI

### 1.1 Problème

Une organisation doit **surveiller un sujet** (marché, concurrent, technologie,
réglementation, risque) et **décider**. Le travail de veille est aujourd'hui
manuel : lire des dizaines de sources, trier le bruit, vérifier la fiabilité,
recouper, produire une synthèse, alerter. VeilleAI industrialise ce cycle sans
inventer de données : le LLM **propose**, le backend **vérifie**, l'analyste
**valide**.

### 1.2 Utilisateurs et valeur

| Profil | Besoin | Ce que la plateforme doit rendre |
|---|---|---|
| Analyste de veille | Ne pas rater l'essentiel, ne pas noyer l'équipe | Un flux qualifié, des preuves citables, un écran de revue |
| Décideur | Comprendre vite, agir | Tableaux de bord, criticité, alertes expliquées |
| Responsable d'organisation | Isoler les équipes et les projets | Multi-tenant, rôles, invitations |
| Administrateur | Exploiter sans risque | Sauvegardes, migrations maîtrisées, observabilité |

### 1.3 Ce que la plateforme n'est pas

- Ce n'est pas un moteur de recherche généraliste : chaque collecte appartient à
  un **projet**, lui-même rattaché à un **utilisateur** ou une **organisation**.
- Ce n'est pas un « LLM qui lit tout » : chaque affirmation doit être **sourcée**
  et vérifiable (preuve textuelle exacte), et le silence (« données
  insuffisantes ») est une réponse autorisée.
- Ce n'est pas un produit fini : une partie du socle est solide, une autre est
  encore une cible.

### 1.4 Principes non négociables (extraits de la roadmap)

1. Aucun secteur, pays, concurrent ou mot-clé **codé en dur** dans le code métier.
2. Le LLM propose, le backend vérifie, l'analyste valide. Aucune donnée inventée.
3. **Mesurer avant de scorer** : pas d'indicateur sans dénominateur ni protocole.
4. Ne pas fusionner les indicateurs : pertinence ≠ fiabilité ≠ crédibilité ≠
   criticité ≠ bruit.
5. Toute correction passe par un test ; toute suppression exige une autorisation.
6. Reproductibilité : version de prompt, de modèle, de configuration, de corpus.
7. **Local d'abord** ; production, migration, collecte et déploiement uniquement
   sur autorisation explicite.

---

## 2. Architecture technique actuelle

### 2.1 Pile

| Couche | Technologie | Version |
|---|---|---|
| Backend | NestJS (TypeScript) | 10 |
| ORM | Prisma | 6.19.2 |
| Base | PostgreSQL | 15 (prod et local) |
| Frontend | React + Vite + TypeScript | React 19.2 / Vite 8 |
| Routage front | React Router | 7 |
| État serveur front | TanStack Query | 5 |
| Graphiques | Recharts | 3 |
| Graphe de relations | ReactFlow | 11 |
| Styles | Tailwind CSS | 4 |
| CI | GitHub Actions | build + tests + `prisma validate` |
| Déploiement | serveur unique + Docker Compose | pas de CD automatisé |

### 2.2 Découpage backend

Le backend expose **25 contrôleurs HTTP** répartis en modules NestJS. Les modules
montés dans `app.module.ts` couvrent : authentification, organisations, projets,
sources, ETL (legacy), analyse, alertes, administration, dossiers, objectifs,
axes, hypothèses, périmètres, plans de collecte, parties prenantes, planificateur,
moteur de collecte, enrichissement IA, copilote IA, upload, traitement, rapports,
moteur d'insights, registre de sources, preuves, qualification.

Le flux est **synchrone, déclenché par étapes** : il n'existe pas d'orchestrateur
unique. Chaque étage possède son endpoint ou son cron.

### 2.3 Découpage frontend

**22 pages** couvrent : connexion/inscription/invitation/mot de passe, tableau de
bord, profil, projets (liste, création par assistant, détail), éléments bruts /
traités / enrichis par projet, plans de collecte, analyse, graphe de relations,
insights, alertes, organisation, administration.

Le client API est centralisé (`frontend/src/services/api.ts`). Il lit et écrit
aujourd'hui les jetons d'accès et de rafraîchissement dans `localStorage` — point
de sécurité identifié (voir §6 et ADR-008).

### 2.4 Ce que l'architecture fait bien

- Séparation nette des domaines métier en modules NestJS.
- Modèle de données **multi-projets** et **multi-tenant** dès le schéma.
- Chaîne LLM à **repli séquentiel** (plusieurs fournisseurs) au lieu d'un seul.
- Moteur de qualification écrit en **fonctions pures**, testables sans base.
- Déduplication par contenu (`hash`) scopée par projet.
- Preuves (`Evidence`) avec vérification exacte des citations.
- CI qui valide le schéma Prisma et exécute la suite de tests.

---

## 3. Modèle de données (Prisma)

**43 modèles, 25 énumérations.** Le schéma est le point le plus mature du projet.
Il est regroupé ici par domaine.

### 3.1 Identité et tenant

`User` (type `INDIVIDUEL` / `ORGANISATION`, statut), `Organisation` (propriétaire,
codes de jointure équipe/lecteur), `MembreOrganisation` (rôle `PROPRIETAIRE` /
`MANAGER` / `EQUIPE_VEILLE` / `LECTEUR`, statut), `InvitationOrganisation`,
`RefreshToken`, `PasswordResetToken`, `UserActivityLog`.

### 3.2 Cadre du projet

`Project` (nom, problématique, type de veille parmi **22 valeurs** `MonitoringType`,
fréquence, `qcv_config`, `qualification_config` + version), `Folder`,
`ProjectObjective`, `ProjectAxis`, `ProjectHypothesis`, `ProjectPerimeter` et
`HypothesisPerimeter` (niveau `COUNTRY` / `REGION` / `CITY` / `MARKET` / `CUSTOM`),
`ProjectStakeholder`, `ProjectKeyword`, `Competitor`.

### 3.3 Collecte

`Source`, `CollectionPlan`, `CollectionJob`, `RawItem`. `RawItem` porte le
`hash` de contenu et une contrainte d'unicité **par projet**
(`@@unique([project_id, hash])`), ce qui autorise le même document dans plusieurs
projets sans perte.

### 3.4 Traitement et enrichissement

`ProcessedItem` (texte nettoyé, langue, compteurs, statut de traitement),
`EnrichedItem` (sortie LLM structurée, hypothèse rattachée), `EnrichedItemVersion`,
`EnrichmentAttempt`, `Evidence` (citation exacte + polarité), `SourceRegistry`
(fiabilité A–E, overrides, historique).

### 3.5 Qualification

`DocumentQualification` : décision `KEEP` / `REVIEW` / `EXCLUDE`, décision
géographique `DIRECT` / `INDIRECT` / `OUT_OF_SCOPE` / `UNKNOWN`, scores séparés
(mots-clés, géo, concurrents, pertinence), listes de correspondances, **snapshot et
hash de configuration**, version de configuration, déclencheur `MANUAL` /
`COLLECTION` / `RECONFIGURATION`, et **chaîne d'historique** (`supersedes_id`).
La clé étrangère est **composite** vers `ProcessedItem(project_id, id)` : la base
garantit elle-même qu'un document qualifié appartient bien au projet.

### 3.6 Analyse et diffusion

`Insight`, `WeakSignal`, `TrendPoint`, `HypothesisEvaluation`, `Alert`, `Report`.
Le « signal stratégique » et les modèles de croisement / recommandation sont une
**cible** : aucun modèle dédié n'existe à ce jour.

### 3.7 Legacy à résorber

`RawData`, `WatchResult` et le service ETL parallèle coexistent avec le pipeline
`RawItem → ProcessedItem → EnrichedItem`. Le cron legacy est commenté. C'est une
dette de lisibilité, pas un risque immédiat.

### 3.8 Points faibles du modèle

- `DocumentQualification` **n'a aucun contrôleur** et n'est écrit par aucun étage
  du pipeline : le modèle existe, le branchement non.
- `ProjectKeyword` et `Competitor` **n'ont pas de CRUD** : on peut les lire, pas
  les administrer depuis l'API.
- `RefreshToken.token` est stocké **en clair**.
- Pas de **RLS PostgreSQL** : l'isolation repose uniquement sur le code applicatif.
- `ProjectPerimeter` mélange plusieurs notions (territoire surveillé, localisation de
  l'acteur, marché de l'acteur) ; une proposition de clarification existe, non
  implémentée.

---

## 4. Pipeline de traitement

### 4.1 Les étages réels

```
Sources / Plans
   │  (cron horaire ou déclenchement manuel)
   ▼
Collecte  ──► RawItem (hash, dédup par projet)
   │  (endpoint dédié)
   ▼
Traitement ──► ProcessedItem (nettoyage HTML, langue, compteurs)
   │  (endpoint dédié)
   ▼
[Qualification] ──► DocumentQualification   ← moteur prêt, NON branché
   │  (endpoint dédié)
   ▼
Enrichissement LLM ──► EnrichedItem (+ Evidence)
   │  (endpoint dédié)
   ▼
Insights / Tendances / Anomalies / Signaux faibles
   │
   ▼
Alertes / Rapports / Tableaux de bord
```

### 4.2 Connecteurs de collecte

- **RSS** : flux structurés.
- **Web** : requête HTTP + extraction `cheerio` des liens et titres.
- **PDF** : extraction `pdf-parse`, y compris fichiers uploadés.
- **Upload** : dépôt manuel d'un PDF rattaché à un plan de collecte.

**Playwright n'est pas implémenté** : c'est une cible (ADR-007) pour les sites
rendus côté client. Les connecteurs actuels sont purement HTTP.

### 4.3 Chaîne LLM

Fournisseurs en **repli séquentiel**. La sortie est du JSON, mais la **validation
de schéma** de cette sortie n'est pas encore systématique (point de dette
identifié). Les prompts sont versionnés dans le dépôt.

### 4.4 Ce que le pipeline ne fait pas encore

- **Aucun orchestrateur** : chaque étage se déclenche à la main (ou par cron pour
  la seule collecte).
- **Aucun journal d'exécution** (`PipelineRun`) : pas de reprise par étape, pas
  d'idempotence prouvée sur un run complet.
- **Aucune file asynchrone** : Redis/BullMQ est une décision ouverte (ADR-010),
  volontairement repoussée.
- **La qualification n'est pas dans le flux** : elle peut être appelée, elle n'est
  pas appelée.
- **Aucune mesure du bruit** (doublons, pub, hors périmètre) ni matrice de
  criticité `P × I`.

---

## 5. État réel vérifié

Synthèse de l'état d'avancement : **84 tâches**, réparties en **17 `DONE`**,
**25 `PARTIAL`**, **40 `TODO`**, **2 `BLOCKED`** (chiffres de la source de vérité
interne).

### 5.1 Solide et prouvé

| Domaine | Preuve |
|---|---|
| Déduplication multi-projets | contrainte `@@unique([project_id, hash])` + code scopé + tests |
| Authentification de base | JWT, refresh rotatif, guards, throttling sur l'auth |
| Collecte RSS / WEB / PDF | services réels, données réelles en base |
| Traitement du texte | `ProcessedItem` peuplé de bout en bout |
| Enrichissement LLM | 3 fournisseurs en cascade, sortie structurée, versions |
| Preuves et QCV | vérification exacte des citations, QCV pondéré, indépendance |
| Registre de fiabilité des sources | grades A–E, overrides, historique |
| Moteur de qualification | fonctions pures, config par projet, tests dédiés |
| Sauvegarde/restauration **locale** | dump chiffré, restauration en base jetable validée, test négatif |
| CI | verte sur `push` et `pull_request` |

### 5.2 Partiel (existe, incomplet)

- Traitement : langue heuristique, pas de détection de quasi-doublons.
- Upload : fonctionne, mais sans validation MIME/taille et sans accès authentifié
  aux fichiers.
- Insights : heuristiques présentes, **non sourcées**.
- Alertes : seuils fixes, déduplication par sous-chaîne.
- Rapports : HTML seulement, ni PDF ni planification.
- Sessions : refresh rotatif mais stocké en clair, jetons en `localStorage`.
- Stockage documentaire : pas de volume persistant en production.

### 5.3 Absent (cible non commencée)

- Orchestrateur de pipeline et journal d'exécution.
- API + UI de qualification (écran de revue, re-qualification).
- CRAAP (source et contenu).
- Extraction au niveau du paragraphe avec offsets.
- Criticité `P × I` et taux de bruit.
- Questions de veille sourcées.
- RAG sur le corpus projet.
- RLS PostgreSQL.
- Cookies `HttpOnly` / CSRF.
- Playwright.
- CD automatisé.

### 5.4 Écart local / production (factuel)

| Élément | Local | Production |
|---|---|---|
| Migrations appliquées | 16 | 11 |
| Fonctionnalités récentes | présentes | absentes |
| Volume d'uploads | monté | **non monté** |
| Documents | jeu réduit | volume réel |

La production est donc **en retard** sur le dépôt. C'est un risque d'exploitation,
pas un défaut d'architecture, mais il conditionne toute mise en service.

---

## 6. Manques et risques structurels

Classés par gravité **architecturale** (indépendamment de la priorité produit).

1. **Isolation mono-couche.** Toute la multi-tenance repose sur le code. Une seule
   requête Prisma oubliant le filtre `project_id`/`organisation_id` fuit des
   données. Aucune RLS, aucun test adversarial HTTP complet (T-0.5 absent).
2. **Qualification non branchée.** Le cœur métier le plus distinctive (décider
   `KEEP`/`REVIEW`/`EXCLUDE` avec raisons traçables) est un moteur isolé, sans
   API, sans UI, sans appel dans le pipeline. La valeur est **latente**.
3. **Pas d'orchestrateur.** Le pipeline dépend d'un opérateur. Impossible de
   garantir l'idempotence, la reprise, le coût, ni le « run complet ».
4. **Géographie codée en dur.** Une liste de 24 pays influence le calcul sans
   piloter la décision ; les périmètres réels (alias, ISO, niveau) ne sont pas
   écrits par l'API. Faux négatifs possibles.
5. **Sortie LLM non validée par schéma.** Un JSON malformé peut se propager.
6. **Fichiers non protégés.** `/uploads/*` est servi en statique sans
   authentification ; l'upload n'impose ni type ni taille.
7. **Jetons exposés au XSS.** `localStorage` + refresh en clair en base.
8. **Indicateurs non mesurés.** Pas de taux de bruit, pas de précision/rappel, pas
   de matrice de criticité : on ne peut pas prouver que le tri est bon.
9. **Double pipeline legacy.** Deux modèles de données pour la même idée.
10. **Dérive production.** Cinq migrations en attente, uploads non persistés,
    documentation et code plus avancés que le serveur.

---

## 7. Roadmap : 84 tâches en 10 chantiers

Vue compacte. Les statuts détaillés vivent dans la source de vérité interne ; ici
seul le **rôle architectural** de chaque chantier est résumé.

| Chantier | Objet | Priorité | Dépend de |
|---|---|---|---|
| **CH-0** | Stabilisation, isolation multi-tenant, sauvegardes | P0 | — |
| **CH-1** | Collecte intelligente et Playwright | P1 | CH-0 |
| **CH-2** | Authentification et sécurité des sessions | P1 | CH-0 |
| **CH-3** | Gestion documentaire et stockage | P1 | CH-0 |
| **CH-4** | Prétraitement et qualité des données | P1 | CH-1 |
| **CH-5** | Qualification et analyse de l'information | P1 | CH-4 |
| **CH-6** | Scoring, bruit et criticité | P2 | CH-5 |
| **CH-7** | Orchestration et intelligence augmentée | P1/P2 | CH-5, CH-6 |
| **CH-8** | Diffusion et aide à la décision | P2/P3 | CH-6 |
| **CH-9** | Architecture et industrialisation | P1/P3 | transverse |

### 7.1 Les tâches qui comptent pour l'architecture

| ID | Tâche | Pourquoi elle est structurante |
|---|---|---|
| T-0.5 | Tests HTTP adversariaux multi-tenant | prouve (ou casse) l'isolation |
| T-5.7 | API + UI de qualification | rend la valeur visible |
| T-5.11 | Branchement du moteur dans le pipeline | rend la valeur automatique |
| T-5.8 | CRAAP source + contenu | sépare fiabilité et crédibilité |
| T-5.9 | Deux prompts + contexte projet | contextualise le LLM |
| T-6.2 | Taux de bruit | mesure la qualité du tri |
| T-6.4 | Criticité `P × I` | relie analyse et décision |
| T-7.1 | Orchestrateur | supprime le pilotage manuel |
| T-7.2 | Journal d'exécution | reprise et idempotence |
| T-9.1 | RLS PostgreSQL | défense en profondeur |
| T-3.5 | Accès fichiers authentifié | ferme une fuite |
| T-2.3 | Cookies `HttpOnly` | ferme le XSS sur les jetons |

### 7.2 Jalons de sortie

| Jalon | Contenu | Condition |
|---|---|---|
| J1 | Sécuriser le travail local | ✅ code et docs publiés, CI verte |
| J2 | Débloquer la production | sauvegarde restaurée, migrations appliquées, uploads persistés |
| J3 | Récupérer la valeur perdue | documents perdus recollectés ou abandon assumé |
| J4 | Prouver l'isolation | tests JWT/guards/IDOR verts partout |
| J5 | Rendre la qualification utilisable | persistée, branchée, configurable, revue |
| J6 | Mesurer et décider | bruit, CRAAP, prompts contextualisés, criticité |
| J7 | Industrialiser | sessions sûres, stockage fiable, CI/CD, RLS |

---

## 8. Dépendances réelles

### 8.1 Chaînes techniques

- **Qualification** : schéma (fait) → backfill mots-clés (fait) → moteur (fait) →
  **API/UI** → **branchement pipeline** → **CRAAP** → **mesure du bruit**.
  On ne peut pas mesurer le bruit avant que la qualification soit branchée.
- **Isolation** : déduplication (fait) → tests adversariaux → RLS. La RLS sans
  tests est une fausse sécurité.
- **Stockage** : volume persistant → validation MIME/taille → accès authentifié →
  rétention. L'ordre inverse laisse des fichiers publics.
- **Sessions** : cookies `HttpOnly` → CSRF → tests. Les cookies sans CSRF
  déplacent le risque, ils ne le suppriment pas.
- **Orchestration** : journal d'exécution avant files asynchrones. Redis/BullMQ
  n'a de sens qu'une fois le pipeline idempotent et observable.

### 8.2 Dépendances de décision (ADR)

| ADR | Sujet | Statut |
|---|---|---|
| ADR-001 | Déduplication par projet | acceptée |
| ADR-002 | Legacy sans migration | acceptée |
| ADR-005 | Migration prod interdite sans sauvegarde restaurable | acceptée |
| ADR-007 | Playwright en connecteur additionnel | proposée |
| ADR-008 | Jetons en cookies `HttpOnly` | proposée |
| ADR-009 | Disque + volume d'abord, objet ensuite | proposée |
| ADR-010 | Redis/BullMQ seulement après l'orchestrateur | proposée |
| ADR-011 | Périmètre des migrations production | acceptée, exécution gelée |
| ADR-013 | `auto_exclude` et `gate_collection` désactivés par défaut | acceptée |
| ADR-014 | Checkpoint git avant mission | proposée |

### 8.3 Dépendances externes (autorisations humaines)

Certaines étapes sont **bloquées volontairement** et ne relèvent pas de
l'architecture :

- fenêtre de maintenance en production ;
- application des migrations en production ;
- persistance des uploads en production ;
- recollecte des documents perdus ;
- publication de code ou de documentation.

Un relecteur externe ne doit pas les traiter comme des défauts de conception :
elles attendent un feu vert d'exploitation.

---

## 9. Limites de ce dossier

1. **La revue est documentaire.** Le relecteur n'a pas le dépôt complet ; il juge
   sur pièces résumées. Toute recommandation doit être formulée de façon
   vérifiable (« ici, ce test manque »), pas prescriptive à l'aveugle.
2. **Les statuts sont datés.** Le document fige l'état au 2026-12-08.
3. **La production n'est pas auditable depuis ce dossier.** Les chiffres
   d'exploitation sont volontairement agrégés.
4. **Le périmètre « sécurité locale » est clos** et ne doit pas être rouvert :
   la chaîne de sauvegarde/restauration locale est prouvée. Seules les opérations
   de production restent ouvertes.
5. **Aucune donnée sensible n'est incluse** : ni `.env`, ni jeton, ni adresse
   d'exploitation, ni mot de passe, ni script de sauvegarde, ni rapport contenant
   des données réelles.

---

## 10. Choix déjà validés (à ne pas remettre en cause sans argument fort)

| Choix | Raison | Conséquence pour la revue |
|---|---|---|
| Rester sur NestJS/Node pour le cœur | un seul langage, écosystème mature | ne pas proposer une réécriture Python du cœur |
| PostgreSQL + Prisma | schéma explicite, migrations versionnées | les propositions doivent rester compatibles Prisma |
| Un document peut appartenir à N projets, une fois par projet | usage réel multi-projets | ne pas proposer une unicité globale |
| Le LLM propose, le backend vérifie | anti-hallucination | ne pas proposer « faire confiance au LLM » |
| Indicateurs séparés, jamais fusionnés | lisibilité de la décision | ne pas proposer un « score unique » |
| Local d'abord, production sur autorisation | risque d'exploitation | ne pas proposer d'action prod directe |
| Pas de Redis avant l'orchestrateur | complexité prématurée | ne pas proposer une file « parce que scalable » |
| Pas de RLS avant les tests d'isolation | la RLS masque les bugs de code | ordonner tests puis RLS |

---

## 11. Séquencement recommandé (dépendances, pas numérotation)

1. **Prouver l'isolation** (tests adversariaux) — sans cela, tout le reste est bâti
   sur du sable.
2. **Rendre la qualification utilisable** (API/UI, puis branchement pipeline).
3. **Mesurer** (bruit, CRAAP, prompts contextualisés).
4. **Décider** (criticité `P × I`, alertes expliquées, rapports).
5. **Orchestrer** (journal d'exécution, puis éventuellement file).
6. **Durcir** (cookies `HttpOnly`, accès fichiers, RLS, CI/CD).
7. **Produire** (migrations, uploads persistants, recollecte) — sous autorisation.

L'ordre 1→2→3 est une **chaîne** : sauter une étape rend la suivante non prouvable.

---

## 12. Les 11 questions à l'examinateur

Pour chaque question, répondre en trois colonnes : **problème réel** (avec
gravité : bloquant / majeur / mineur), **amélioration recommandée** (effort
S/M/L), **idée facultative**. Justifier par un constat du dossier, pas par une
préférence.

1. **Isolation multi-tenant.** Le modèle actuel (filtrage applicatif seul, sans
   RLS, sans tests adversariaux complets) est-il acceptable pour un déploiement
   multi-organisations ? Quelles preuves minimales exiger avant d'ouvrir à un
   deuxième client ?
2. **Qualification.** Le moteur est pur, testé, mais non branché et sans API. La
   bonne séquence est-elle « API/UI d'abord » ou « branchement pipeline d'abord » ?
   Quel risque y a-t-il à exposer une décision `KEEP`/`REVIEW`/`EXCLUDE` avant que
   les périmètres et mots-clés soient administrables ?
3. **Modèle de données.** `DocumentQualification` avec FK composite et historique
   `supersedes_id` est-il un bon design pour une décision auditable ? Manque-t-il
   une notion (validité temporelle, auteur, justification libre) ?
4. **Pipeline.** Sans orchestrateur ni journal d'exécution, peut-on qualifier le
   système d'« idempotent » ? Quelle est la plus petite brique d'orchestration qui
   apporte 80 % de la valeur ?
5. **LLM.** Le repli multi-fournisseurs et les citations exactes suffisent-ils à
   garantir la non-hallucination ? Où placer la validation de schéma : à l'entrée
   du backend, à la sortie du fournisseur, ou les deux ?
6. **Science des indicateurs.** La séparation pertinence / fiabilité / crédibilité
   / criticité / bruit est-elle correctement modélisée ? La criticité `P × I` en
   matrice 5×5 est-elle le bon outil, ou faut-il autre chose pour un usage veille ?
7. **Géographie et périmètres.** Une liste de pays codée en dur qui n'influence pas
   la décision est-elle un simple défaut de configuration ou un risque produit
   (faux négatifs) ? Comment modéliser proprement territoire surveillé,
   localisation de l'acteur et marché de l'acteur ?
8. **Sécurité des sessions.** Migrer vers des cookies `HttpOnly` + CSRF est-il
   prioritaire avant la mise en service, ou peut-on vivre avec `localStorage` si
   le périmètre est interne ? Quel est le coût réel d'un XSS ici ?
9. **Stockage documentaire.** Disque + volume, MinIO ou S3 pour des PDF de veille ?
   Quels critères rendent la réponse évidente (volume, rétention, multi-instance,
   coût) ?
10. **Dette legacy.** Le double pipeline (`RawData`/`WatchResult` vs
    `RawItem`/`ProcessedItem`/`EnrichedItem`) doit-il être supprimé tôt ou
    toléré ? Quel est le risque de le laisser coexister encore un an ?
11. **Priorisation.** Si l'on ne peut financer que trois chantiers sur douze mois,
    lesquels maximisent la valeur **prouvable** (décision traçable) plutôt que la
    démonstration ? La séquence proposée en §11 est-elle la bonne, et où
    placerait-on la coupe ?

---

## 13. Documents partageables (non sensibles)

Liste des pièces qui peuvent accompagner ce dossier pour une revue externe. Toutes
sont **descriptives**, sans secret ni donnée d'exploitation.

| Document | Intérêt pour le relecteur |
|---|---|
| `REVUE_ARCHITECTURALE_EXTERNE_VEILLEAI.md` (ce document) | synthèse autonome |
| `ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` | domaines métier, scores, CRAAP cible |
| `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` | modules, flux, dette technique |
| `ARCHITECTURE_CIBLE_VEILLEAI.md` | cible long terme |
| `DECISIONS_ARCHITECTURE_VEILLEAI.md` | ADR et arbitrages |
| `ROADMAP_GLOBALE_VEILLEAI.md` | 84 tâches et dépendances |
| `ETAT_AVANCEMENT_VEILLEAI.md` | statuts réels (source de vérité) |
| `AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md` | matrice fonctionnelle sourcée |
| `AUDIT_GENERICITE_MULTI_PROJETS_MULTI_TENANT.md` | risques de généricité |
| `AUDIT_DEDUPLICATION_MULTI_TENANT.md` | conception de la déduplication |
| `AUDIT_PERIMETRES_DYNAMIQUES_ET_ACCES_GITHUB.md` | périmètres et constats |
| `FORMULAIRES_SCIENTIFIQUES_ET_INDICATEURS.md` | formules et seuils |
| `METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md` | protocole de mesure |
| `CONVENTION_ETIQUETAGE_ET_EVALUATION_VEILLEAI.md` | conventions d'évaluation |
| `COMPRENDRE_LES_INDICATEURS_IA.md` | vulgarisation des indicateurs |
| `FONCTIONNEL_VEILLEAI.md` | description fonctionnelle |
| `PASSATION_AGENT_IA_VEILLEAI.md` | passation et incohérences connues |
| `PROPOSITION_PERIMETRES_ACTEUR_MARCHE_2026-12-08.md` | clarification des périmètres |

**À exclure de tout partage** : fichiers `.env` et exemples contenant des valeurs
réelles, jetons et clés, scripts de sauvegarde, rapports d'exploitation avec
données de production, identifiants de serveur, journaux d'accès.

**Annexe — chiffres clés à date**

- 43 modèles Prisma, 25 énumérations.
- 25 contrôleurs HTTP backend, 22 pages frontend.
- 21 suites de tests backend, 100 tests.
- 84 tâches : 17 `DONE`, 25 `PARTIAL`, 40 `TODO`, 2 `BLOCKED`.
- CI verte ; pas de CD.
- Production : 11 migrations sur 16, uploads non persistés.
