# Rapport de validation du pipeline et finalisation P7 — VeilleAI

> **Date d'exécution** : 2026-12-12 (local uniquement)
> **Périmètre** : `T-4.4` (vides/incomplets), `T-4.5` (quasi-doublons),
> `T-6.2` (taux de bruit), et par transit `T-5.11` (branchement qualification
> `COLLECTION`) et `T-5.7` (décisions persistées).
> **Nature** : exécution réelle de bout en bout sur un **lot contrôlé local**,
> sans source externe, sans donnée de production.
> **Interdits respectés** : aucun commit, aucun push, aucune migration, aucun
> changement de schéma, aucune dépendance ajoutée, aucun accès production.
> **Rapport lié** : `docs/AUDIT_PROCHAINES_ETAPES_VEILLEAI.md` §12–§14.

---

## 1. Résumé exécutif

La Phase 4 laissée bloquée par la passation Freebuff (« valider P7 sur un lot
neuf ») a été **exécutée** et **passe 18 contrôles sur 18**.

| Ce qui était affirmé avant | Ce qui est prouvé maintenant |
|---|---|
| P7 écrit et testé unitairement, jamais exercé sur un lot | Pipeline complet exercé : collecte RSS locale → processing → qualification `COLLECTION` → mesure de bruit |
| 0 `DocumentQualification` issue du pipeline | 6 décisions `COLLECTION` persistées (`KEEP=2`, `REVIEW=3`, `EXCLUDE=1`) sur 6 documents `DONE` |
| 0 `SKIPPED`, 0 métadonnée `content_quality` | 2 `SKIPPED` motivés (`TITLE_ONLY`, `EXTRACTION_FAILED`), métadonnées présentes |
| 0 métadonnée `duplicate` | 1 quasi-doublon `SUSPECTED` (`score=0.844`, `CONTENT_SHINGLE`), aucune suppression |
| Aucune mesure de bruit réelle | `noise.total=7` sur 9 documents vus, `rate=0.7778`, `technical=0`, formule `t6.2-v1` |

**Verdict** : P7 est **validé sur lot contrôlé local**. Il reste **non validé en
conditions réelles** (sources web hétérogènes, PDF, volumes) et la
**configuration de qualification n'est pas éditable via l'API** : ces deux
points sont détaillés en §7 et §8.

Le lot a été entièrement supprimé après exécution : la base locale contient
toujours **1 seul projet** (le projet réel) et **0 fixture `p7e2e-`**.

---

## 2. Méthode

### 2.1 Dispositif

- **Aucune source externe** : un serveur HTTP local (`127.0.0.1`, port
  éphémère) sert un flux RSS 2.0 et des pages article HTML.
- **Projet isolé** `P7-E2E-<runId>` : utilisateur, projet, objectif, axe,
  hypothèse, plan et source tous préfixés par le `runId` du script.
- **Collecte réelle** via `CollectionManager.runCollectionPlan` (connecteur RSS,
  déduplication par hash, persistance `RawItem`, `CollectionJob.logs`).
- **Traitement réel** via `ProcessingService.processProject` (T-4.4, T-4.5,
  T-5.10 paragraphes, T-6.2 publicité, puis qualification `COLLECTION`).
- **Mesure réelle** via `NoiseService.getStats` (même chemin que
  `GET /projects/:projectId/noise-stats`).
- **Nettoyage** en `finally` : qualifications, processed items, raw items,
  projet, utilisateur. Un échec de nettoyage est consigné dans le rapport.
- **Script** : `backend/scripts/p7-e2e-controlled-batch.ts` (nouveau, exécuté
  avec `npx ts-node -T`, `exit=0`).

### 2.2 Ordre volontaire : collecter **avant** de configurer

La collecte filtre les documents sur les mots-clés du plan, `Project.keywords`,
les périmètres et l'objectif (`buildContextKeywords`). Pour que les cas
« bruit » atteignent la qualification, le projet a été créé **sans mot-clé ni
périmètre**, avec un objectif volontairement court (`P7`, < 5 caractères, donc
ignoré comme terme de contexte). La configuration de qualification
(REQUIRED/CONTEXT/EXCLUDED, périmètre Tunisie, concurrent) a été écrite **après**
la collecte, avant le traitement. C'est le comportement attendu du produit :
configurer avant collecte aurait filtré les contre-exemples du test.

### 2.3 Jeu de données (9 entrées, 8 documents uniques)

| # | Document | Attendu | Rôle |
|---|---|---|---|
| 1 | Le tourisme tunisien accélère sa transformation | `KEEP` | REQUIRED + géo DIRECT + concurrent |
| 2 | Tourisme en Tunisie : une mutation accélérée | `KEEP` + quasi-doublon | similarité forte avec #1 |
| 3 | L'hôtellerie tunisienne mise sur la formation | `REVIEW` | CONTEXT seul, jamais `KEEP` |
| 4 | La météo des prochains jours en France | `REVIEW` + hors périmètre | REQUIRED absent, géo `OUT_OF_SCOPE` |
| 5 | Le pétrole en Arabie saoudite dope les exportations | `EXCLUDE` + hors périmètre | mot-clé EXCLUDED + `auto_exclude` |
| 6 | Contenu sponsorisé : découvrez nos offres | `REVIEW` + publicité | `advertisement=true` sans suppression |
| 7 | Brève sans contenu sur le tourisme | `SKIPPED` `TITLE_ONLY` | T-4.4 titre seul |
| 8 | Ancienne page d'erreur (HTTP 404) | `SKIPPED` `EXTRACTION_FAILED` | T-4.4 extraction échouée |
| 9 | Copie exacte de #1 (même titre + lien) | doublon exact compté | déduplication de collecte |

---

## 3. Résultats — tableau tâche / avant / après / preuve

| Tâche | État avant | État après | Preuve d'exécution |
|---|---|---|---|
| **T-4.4** vides/incomplets | `🟡 LOCAL`, 0 `SKIPPED`, 0 métadonnée | **Validé lot contrôlé** | Brève sans corps : `SKIPPED`, `error_message=content_quality:TITLE_ONLY`, `metadata.content_quality.status=TITLE_ONLY`, motif `body_empty`. Page 404 : `SKIPPED`, `content_quality:EXTRACTION_FAILED`, motif `extraction_failure_marker` |
| **T-4.5** quasi-doublons | `🟡 LOCAL`, 0 métadonnée | **Validé lot contrôlé** | Quasi-doublon : `metadata.duplicate={status:SUSPECTED, score:0.844, method:CONTENT_SHINGLE, version:t4.5-v1, of_processed_item_id:<#1>}` ; document conservé, statut `DONE`, décision `KEEP` (le doublon est signalé, pas supprimé) |
| **T-6.2** taux de bruit | `🟡 LOCAL`, 0 mesure | **Validé lot contrôlé** | `documents_seen=9`, `raw_items=8`, `exact_duplicates=1`, `noise.total=7`, `rate=0.7778`, `technical.processing_failures=0`, `technical.qualification_failures=0`, `by_plan` = 1 lot |
| **T-5.11** branchement pipeline | `🟡` déclencheur `COLLECTION` jamais observé | **Validé lot contrôlé** | 6/6 `DONE` qualifiés, `metadata.qualification={status:DONE, created:true, trigger:COLLECTION, version:t5.11-v1}` ; couverture 6/8 = 0,75 (les 2 `SKIPPED` ne sont pas qualifiés, comportement attendu) |
| **T-5.7** décisions persistées | 1 seule ligne `MANUAL` en base | **Validé lot contrôlé** | `KEEP=2` (`REQUIRED_SATISFIED` + `GEO_DIRECT`), `REVIEW=3` (CONTEXT seul ; géo hors périmètre sans REQUIRED ; publicité sans REQUIRED), `EXCLUDE=1` (`EXCLUDED_PRESENT` + `auto_exclude`) |

### 3.1 Détail des décisions

| Document | Statut | Qualité | Doublon | `advertisement` | Décision | Motifs décisionnels |
|---|---|---|---|---|---|---|
| Tourisme tunisien (original) | `DONE` | `OK` | `NONE` | faux | **KEEP** | `REQUIRED_SATISFIED`, `GEO_DIRECT` |
| Tourisme tunisien (mutation) | `DONE` | `OK` | `SUSPECTED` 0.844 | faux | **KEEP** | `REQUIRED_SATISFIED`, `GEO_DIRECT` |
| Hôtellerie / formation | `DONE` | `OK` | `NONE` | faux | **REVIEW** | `REQUIRED_MISSING`, `CONTEXT_ONLY`, `GEO_DIRECT` |
| Météo France | `DONE` | `OK` | `NONE` | faux | **REVIEW** | `REQUIRED_MISSING`, `GEO_OUT_OF_SCOPE`, `NO_SIGNAL` |
| Pétrole Arabie saoudite | `DONE` | `OK` | `NONE` | faux | **EXCLUDE** | `REQUIRED_MISSING`, `EXCLUDED_PRESENT`, `GEO_OUT_OF_SCOPE` |
| Contenu sponsorisé | `DONE` | `OK` | `NONE` | **vrai** | **REVIEW** | `REQUIRED_MISSING`, `GEO_UNKNOWN`, `NO_SIGNAL` |
| Brève sans corps | `SKIPPED` | `TITLE_ONLY` | — | — | non qualifié | — |
| Page 404 | `SKIPPED` | `EXTRACTION_FAILED` | — | — | non qualifié | — |

### 3.2 Contrôles exécutés (18/18)

```
OK  collecte : 8 documents uniques persistés  (collected=8)
OK  collecte : 1 doublon exact compté (non persisté)  (duplicates=1)
OK  collecte : aucune erreur de source  (failed=0)
OK  traitement : 6 documents DONE et 2 SKIPPED  ({"processed":6,"skipped":2,"failed":0,"total":8})
OK  qualification : 6 documents qualifiés (1 par DONE)  (qualified=6)
OK  qualification : KEEP=2, REVIEW=3, EXCLUDE=1
OK  T-4.4 : la brève sans corps est SKIPPED/TITLE_ONLY
OK  T-4.4 : la page 404 est SKIPPED et marquée extraction échouée
OK  T-4.5 : le quasi-doublon est SUSPECTED
OK  T-6.2 : la publicité est détectée sans suppression
OK  bruit : documents vus = 8 persistés + 1 doublon exact
OK  bruit : total = 7 (aucun document compté deux fois)
OK  bruit : 1 doublon exact, 1 quasi-doublon, 2 incomplets, 1 pub, 2 hors périmètre
OK  bruit : aucune erreur technique comptée comme bruit
OK  bruit : filtre par lot = même périmètre
OK  bruit : période inversée refusée par la validation HTTP
OK  bruit : date non ISO refusée par la validation HTTP
OK  bruit : lot étranger au projet refusé
18/18 contrôles réussis.
```

### 3.3 Vérification de non-régression de la mesure

Le total `7` s'obtient sans double comptage : `1` doublon exact + `1`
quasi-doublon + `2` incomplets + `1` publicité + `2` hors périmètre `= 7`
documents bruités distincts. Le quasi-doublon #2 est aussi `KEEP` : il est compté
**une seule fois** dans `noise.total`, et reste traité comme document normal
dans les décisions. C'est la règle implémentée : `total` compte des **documents
uniques** (ensemble d'identifiants), tandis que `by_category` compte des
**motifs** et peut donc sommer davantage qu'un document cumulant plusieurs
défauts.

---

## 4. Fichiers créés et modifiés

### 4.1 Créés par cette phase

| Fichier | Rôle |
|---|---|
| `backend/scripts/p7-e2e-controlled-batch.ts` | Lot contrôlé E2E : serveur RSS local, fixtures isolées, collecte/traitement/bruit réels, 18 contrôles, nettoyage garanti |
| `backend/src/noise/__tests__/noise.controller.spec.ts` | 4 tests du contrat `GET /projects/:projectId/noise-stats` : scoping d'abord, validation période/date, propagation du refus, délégation |
| `docs/RAPPORT_VALIDATION_PIPELINE_ET_FINALISATION_P7.md` | Le présent rapport |

### 4.2 Modifiés par cette phase

Aucun fichier de production. Seuls les documents de suivi ont été mis à jour :
`docs/AUDIT_PROCHAINES_ETAPES_VEILLEAI.md`,
`docs/ETAT_AVANCEMENT_VEILLEAI.md`,
`docs/ROADMAP_GLOBALE_VEILLEAI.md`.

### 4.3 Travail Freebuff préservé

Les changements Freebuff ont été lus avant toute écriture et **n'ont pas été
modifiés** : pages `ProjectNoisePage`, `ProjectSourceReliabilityPage`,
`ProjectTagDefinitionsPage`, `ProjectQualificationsPage`, routes `App.tsx`,
`frontend/src/services/api.ts`, et la correction
`backend/src/collection-engine/connectors/web.service.ts` (délégation à
`RssService` au lieu du stub `fetchAsRss`). Le `NoiseResult` consommé par
`ProjectNoisePage.tsx` correspond exactement au contrat de `NoiseService`, à
`methodology.version='t6.2-v1'` près, déjà présent dans la page.

---

## 5. Migrations et schéma

- **Aucune migration** créée ou appliquée.
- **Aucun changement de `prisma/schema.prisma`**.
- 17 migrations déjà appliquées en local (inchangées).
- Les nouvelles informations sont portées par des champs existants :
  `ProcessedItem.metadata`, `ProcessedItem.processing_status`,
  `ProcessedItem.error_message`, `DocumentQualification.*`,
  `CollectionJob.logs`.

---

## 6. Tests et vérifications

| Vérification | Résultat |
|---|---|
| Lot E2E contrôlé (`ts-node -T scripts/p7-e2e-controlled-batch.ts`) | **18/18**, `exit=0` |
| Suites `src/noise` (calculateur + intégration DB + contrôleur) | **3 suites / 22 tests PASS** |
| Suite backend complète (`jest --runInBand`) | **43 suites / 326 tests PASS** |
| `tsc --noEmit` backend | **0 erreur** |
| `npm run build` frontend (`tsc -b` + `vite build`) | **OK** (838 modules, avertissement de taille de chunk préexistant) |
| Base locale après exécution | `Project=1` (le projet réel), `p7e2e-* = 0`, `User` de test `= 0` |

Les suites d'intégration ont tourné contre la base locale
(`127.0.0.1:5434/veille_db`), pas contre une base de production.

---

## 7. Anomalies et points non résolus

1. **Hors périmètre géographique seul ⇒ `REVIEW`, pas `EXCLUDE`.** Le document
   « météo France » est `GEO_OUT_OF_SCOPE` mais reste `REVIEW`, car le moteur
   n'exclut automatiquement que sur mot-clé `EXCLUDED` (`wouldExclude` exige
   `excludedPresent`). C'est **conforme au code actuel** et volontairement
   conservateur, mais ce n'est pas ce que l'intitulé « hors périmètre » suggère.
   Le bruit le compte bien en `out_of_scope`. **Décision produit à prendre** :
   ajouter ou non un `auto_exclude_out_of_scope` (aujourd'hui absent du schéma
   de `qualification_config`).
2. **Configuration de qualification non éditable.** REQUIRED/CONTEXT/EXCLUDED
   et `Competitor` n'ont **aucun endpoint d'écriture** ; le lot a dû écrire
   directement en base. Sans CRUD, un utilisateur ne peut pas configurer le
   moteur, et P7 mesurerait un système mal configuré. C'est le blocage produit
   restant (phase F conditionnelle, non exécutée ici).
3. **Quasi-doublon signalé mais conservé.** Le document reste `DONE` et peut
   être `KEEP`. La mesure le compte en `near_duplicates`, mais l'analyse
   aval peut traiter deux fois la même information. Une règle de décision
   (ex. quasi-doublon ⇒ `REVIEW`) reste à arbitrer ; rien n'a été changé pour
   ne pas modifier le comportement métier sans validation.
4. **Recherche de doublons bornée.** `detectNearDuplicate` ne compare qu'aux
   **500 derniers `DONE`** du projet, en best-effort. Sur un gros historique, un
   doublon plus ancien ne sera pas détecté. Aucun coût mesuré à ce jour.
5. **PDF non couvert.** Le chemin PDF par plan ne convertit toujours pas le
   fichier en texte (anomalie déjà consignée dans l'audit) : le lot E2E n'a
   exercé que RSS + HTML, pas PDF.
6. **Connecteur `WEB` non exercé.** La correction Freebuff (délégation à
   `RssService`, erreurs remontées) n'a pas été testée de bout en bout ici ;
   seul le type `RSS` a servi. Elle compile et la suite backend passe.
7. **UI non exercée dans un navigateur.** Pas d'API lancée pendant la phase ;
   la page bruit est validée par le build et par la concordance de types, pas
   par une session réelle.
8. **Couverture de qualification 0,75.** 2 documents sur 8 ne sont pas
   qualifiés parce que `SKIPPED` (qualité insuffisante). C'est attendu, mais
   toute lecture du taux de couverture doit exclure les `SKIPPED` pour ne pas
   le sous-estimer artificiellement.

---

## 8. Ce qui reste pour dire P7 « validé en conditions réelles »

| Élément | État |
|---|---|
| Lot contrôlé local (RSS + HTML) | ✅ 18/18 |
| Sources web hétérogènes réelles | ❌ non exercé |
| PDF par plan | ❌ extraction texte manquante |
| Volume / performance (> 500 `DONE`) | ❌ non mesuré |
| CRUD de configuration (mots-clés, concurrents) | ❌ absent |
| UI bruit exercée en navigateur | ❌ non exercée |
| Comparaison avant/après filtrage (baseline) | ❌ absent |
| Validation navigateur des 3 pages Freebuff | ❌ non exercée |

---

## 9. Opérations non exécutées

- Aucun commit, push, tag, PR.
- Aucune migration, aucun `prisma migrate`, aucun changement de schéma.
- Aucune installation de dépendance ; aucun n8n, Hexabot ou Playwright.
- Aucun accès production/VPS, aucun conteneur arrêté ou recréé.
- Aucune donnée réelle lue, modifiée ou supprimée ; les fixtures de test ont
  été supprimées en fin d'exécution.
- Aucune modification des fichiers Freebuff.

---

## 10. Risques côté production

1. **Reprocessing non rétroactif** : `processProject` ne traite que les
   `RawItem` sans `ProcessedItem`. Rejouer le pipeline en production **ne
   modifiera pas** les 25 documents existants ; il n'y aura pas de rétro-remplissage
   des métadonnées P7 sans script dédié. Risque faible, mais à décider
   explicitement si l'on veut mesurer le bruit sur l'historique.
2. **`auto_exclude` armé** : si des mots-clés `EXCLUDED` sont ajoutés en
   production, les documents correspondants passeront `EXCLUDE` de façon
   automatique. C'est le comportement voulu, mais il doit être annoncé aux
   utilisateurs (aucune suppression de données, décision réversible).
3. **Append-only** : chaque exécution crée de nouvelles `DocumentQualification`
   (les anciennes sont `superseded_by`). Un rejeu massif gonflerait la table ;
   prévoir une purge/archivage si nécessaire.
4. **Coût du quasi-doublon** : comparaison des 500 derniers `DONE` à chaque
   document traité. Sur de gros volumes, le coût est linéaire par document ;
   à surveiller avant montée en charge.
5. **API bruit en lecture seule** : aucun risque d'écriture, mais elle expose
   des volumes de documents par projet ; le scoping `assertProjectRead` a été
   testé au niveau contrôleur.

---

## 11. Conclusion et suite recommandée

P7 n'est plus « écrit mais non prouvé » : la chaîne complète a produit, sur un
lot contrôlé, les décisions, les métadonnées et la mesure attendues, sans
suppression ni double comptage. Les statuts `T-4.4`, `T-4.5` et `T-6.2` peuvent
passer de `🟡 local (non validé sur lot)` à **`✅ validé sur lot contrôlé
local`**, sans jamais écrire `DONE` production.

**Suite recommandée, dans cet ordre :**

1. **CRUD de configuration** (`ProjectKeyword` REQUIRED/CONTEXT/EXCLUDED,
   `Competitor`) — aujourd'hui seul blocage produit réel de P7.
2. **Arbitrage** « hors périmètre ⇒ EXCLUDE automatique ? » et « quasi-doublon
   ⇒ REVIEW ? » (règles métier, pas du code technique).
3. **Validation navigateur** des pages bruit/sources/tags de Freebuff, avec
   l'API lancée.
4. **Lot réel** (sources web hétérogènes + PDF) une fois l'extraction PDF
   corrigée — c'est ce lot-là qui autorisera à dire P7 « validé en conditions
   réelles ».
5. Ensuite seulement `T-5.8` (CRAAP).
