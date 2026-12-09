# Passation agent IA — VeilleAI

> **Date** : 2026-12-08
> **Destinataire** : agent IA repreneur (Kilo Code, Freebuff, ou tout autre agent),
> et son opérateur humain.
> **Objet** : permettre de reprendre le projet **sans ré-auditer** et sans commettre
> d'action interdite. Ce document est un **dossier de passation**, pas une roadmap :
> la roadmap est `ROADMAP_GLOBALE_VEILLEAI.md`, les statuts sont
> `ETAT_AVANCEMENT_VEILLEAI.md`.
> **Règle d'or** : un code qui existe n'est pas une fonctionnalité opérationnelle.
> Rien n'est `DONE` sans preuve (test, requête, capture). Ce document distingue
> systématiquement « écrit », « exposé », « branché », « vérifié ».

---

## A. Contexte, objectif et périmètre

### A.1 Ce qu'est VeilleAI

Plateforme de **veille stratégique** multi-tenant : collecter des documents
(RSS, web, PDF, API, upload), les nettoyer, les enrichir par LLM, en extraire des
**preuves** traçables, les rattacher à des **hypothèses de veille**, puis produire
des analyses, alertes, rapports et tableaux de bord.

Hiérarchie métier : `Organisation` → `Project` → `ProjectObjective` →
`ProjectAxis` → `ProjectHypothesis` → `CollectionPlan` → collecte → documents →
preuves → évaluations → insights.

### A.2 Stack technique réelle

| Couche | Technologie | Emplacement |
|---|---|---|
| Backend | NestJS 11 + Prisma 6.19 + TypeScript | `backend/src` |
| Base | PostgreSQL 15 | local `veille-db-1`, prod `408b6dc` |
| Frontend | React + Vite + TS + TanStack Query + Tailwind | `frontend/src` |
| Auth | JWT `Bearer`, refresh tokens | `backend/src/auth` |
| LLM | Ollama → Mistral → Groq (repli en cascade) | `backend/src/ai-enrichment/llm-provider.service.ts` |
| Orchestration | Docker Compose, scheduler cron horaire (collecte seule) | `docker-compose*.yml`, `scheduler/` |
| CI | GitHub Actions (build + tests + typecheck) | `.github/workflows/ci.yml` |

### A.3 Deux environnements à ne jamais confondre

| | Local (poste de dev) | Production (VPS) |
|---|---|---|
| Code | `HEAD = 75d13ce` (local, **non poussé**) | `/srv/veille`, image `408b6dc` |
| Base | `veille_db` — PG 15.18, `127.0.0.1:5434`, 44 tables, 459 lignes, **16 migrations** | PG 15.17, ~99 Mo, **11 migrations** appliquées, 5 en attente |
| Données | jeu de test | 15 821 `RawItem`, 590 `ProcessedItem`, 469 `EnrichedItem`, 87 projets, 5 orgs, 35 users |
| `DocumentQualification` | **existe** (0 ligne) | **table absente** |
| Base de test | `veille_db` ou base jetable via `TEST_DATABASE_URL` | **interdite** |

> Conséquence : une fonctionnalité qui dépend des migrations P3 ne peut **pas** être
> déployée aujourd'hui. Toute tâche qui la touche doit rester **locale**.

### A.4 Documents de référence (ordre de lecture conseillé)

1. `docs/ETAT_AVANCEMENT_VEILLEAI.md` — **seule source de vérité des statuts**.
2. `docs/ROADMAP_GLOBALE_VEILLEAI.md` — plan, chantiers CH-0…CH-9, ordre.
3. `docs/DECISIONS_ARCHITECTURE_VEILLEAI.md` — ADR-001…016.
4. `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md` — cible métier.
5. `docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md` — déployé réel + dettes.
6. `docs/AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md` — matrice fonctionnalité × état × priorité.
7. `docs/ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md` — migrations, NO-GO.
8. `docs/PLAN_SAUVEGARDE_RESTAURATION_T0_6.md` + `RAPPORT_TEST_T0_6_…` — sauvegardes.
9. `docs/FICHE_DEMARRAGE_T5_7_QUALIFICATION_API_UI.md` — prochain chantier détaillé.
10. `/home/himawari/SYSTEM.md` — machine, incidents, paquets, §11 journal.

---

## B. État réel — ce qui fonctionne, ce qui n'est pas opérationnel

### B.1 Opérationnel et prouvé (production)

Authentification (login, refresh, reset, invitation) · organisations/rôles ·
projets et leur hiérarchie · collecte RSS/WEB/PDF/API avec scheduler horaire ·
traitement (`ProcessedItem`) · enrichissement LLM (`EnrichedItem`) · preuves +
QCV · insights/tendances/signaux faibles · alertes email · rapports HTML ·
dashboard + graphe.

### B.2 Écrit mais **partiel** ou **non branché**

| Élément | Réalité vérifiée | Ce qui manque |
|---|---|---|
| `QualificationService` (T-5.6) | moteur pur + service append-only, 9 suites / 28 tests | **aucun controller, aucun appel hors module**, `DocumentQualification` jamais alimenté |
| `ProjectKeyword` / `Competitor` | lus par le moteur | **aucun CRUD API** (seulement backfill/scripts) |
| `ProjectPerimeter` étendu (`normalized_value`, `aliases`, `level`, `iso_code`, `is_active`) | lus par la config qualification | API create/list ne gère **que** `name/type/value/…` — pas d'update |
| `geo-matcher.ts` | fonctionne | **24 pays codés en dur** (T-5.12) |
| Pipeline collecte → traitement → enrichissement | chaque étape existe | **aucun orchestrateur** : chaque étape est déclenchée manuellement par endpoint |
| `SourceRegistry` | exposé, overrides projet | partiellement utilisé en analyse (`contains`), pas dans la collecte |
| Filtrage par mots-clés | `keyword.filter.ts` en OR simple | groupes `REQUIRED/CONTEXT/EXCLUDED` non utilisés en collecte |
| Analyses/insights | générés | pas de source traçable complète, pas de criticité `P×I` |
| `/uploads` | fichiers servis | **statique public** (NEW-1), upload sans limite taille/MIME (NEW-3) |
| Refresh tokens | rotation OK | stockés **en clair** (NEW-2) |

### B.3 Absent (non développé)

CRAAP · taux de bruit · importance/nouveauté/urgence · criticité `P×I` (5×5) ·
`Risk` / `Recommendation` / `StrategicSignal` · questions de veille sourcées ·
évaluation méthodologique · Playwright/SPA · quasi-doublons · OCR · RAG ·
files asynchrones · RLS PostgreSQL · `Scope`, `WatchResult`, `Report` = **modèles
Prisma orphelins** (jamais appelés).

### B.4 Modèles Prisma présents mais jamais utilisés par le code

`Scope`, `WatchResult`, `Report`. Ne pas les supprimer sans décision : ils peuvent
être des cibles de conception (ADR/roadmap) plutôt que du code mort.

---

## C. Règles, garde-fous et autorisations

### C.1 Interdits absolus sans autorisation humaine explicite

- SSH/VPS, toute connexion à la **base de production**, toute commande `docker` sur prod.
- `prisma migrate deploy`, création de migration touchant la prod, `prisma db push`.
- Déploiement, redémarrage/arrêt de conteneur, collecte/pipeline sur prod.
- Toute écriture destructive en base (DROP, TRUNCATE, DELETE large).
- Suppression/écrasement de fichiers existants, `rm -rf`, `docker prune`, `apt autoremove`.
- Git destructif : `reset --hard`, `clean`, `checkout`, `restore`, `rebase`, `merge`,
  `cherry-pick`, `--amend`, `--force`.
- Commit et push ( **le dépôt distant est public** ).
- Affichage de secret/mot de passe/token/passphrase ; modification des fichiers de
  config contenant des secrets (`.env`).
- Migration, déploiement ou branchement pipeline **fusionnés** dans une tâche qui ne
  les prévoit pas.

### C.2 Ce qui est autorisé en local

Lecture du code et de la base locale `veille_db` · tests `tsc`/`build`/`jest` ·
ajout de code local · conteneur `veille-db-1` · bases jetables pour tests
(`TEST_DATABASE_URL`). **Toujours** vérifier qu'une commande ne cible pas la prod.

### C.3 Règles de preuve

1. Un statut `DONE` exige une preuve reproductible (commande + sortie).
2. « Service existe » ≠ « fonctionnalité opérationnelle » : vérifier l'appel réel,
   l'écriture en base, l'exposition API, l'écran UI, les tests.
3. Un test d'intégration **ignoré** (sans `TEST_DATABASE_URL`) ne vaut pas preuve.
4. Ne jamais supprimer un constat d'audit antérieur : le corriger en le datant.
5. Mettre à jour `ETAT_AVANCEMENT` (statuts), `ROADMAP` (plan) et `SYSTEM.md` §11/§12
   après toute intervention système ; ne pas réécrire l'historique.

### C.4 Migration : périmètre tranché, exécution bloquée

- **ADR-011 = `ACCEPTÉE`** : scénario **A** (les 5 migrations ensemble, fenêtre de
  maintenance contrôlée).
- **Exécution = `NO-GO`** tant que P1, P4, P5, P6, P8 ne sont pas satisfaits
  (`ANALYSE_T0_10_ARBITRAGE_MIGRATIONS_2026-12-08.md` §7).
- Scénario A validé ≠ autorisation d'exécuter. Ne pas confondre.
- Sauvegarde exploitable absente (seule archive 2026-03-06, 17 Ko, **sans**
  `RawItem`) → P1 bloquant.

---

## D. Backlog priorisé

Cinq catégories, du plus solide au plus bloqué. Chaque ligne renvoie à la tâche
canonique ; le détail vit dans `ETAT_AVANCEMENT`.

### D.1 Implémenté et vérifié (ne pas refaire)

`T-0.1` dédup `RawItem` projet (local) · `T-0.2` précontrôles prod · `T-0.7`/`T-0.7d`
checkpoint git + CI · `T-0.10` arbitrage migrations · `T-1.1`–`T-1.3` collecte RSS/WEB/PDF ·
`T-2.1` secret JWT · `T-3.1` upload PDF · `T-4.1` nettoyage HTML ·
`T-5.1` Evidence/QCV · `T-5.2` SourceRegistry · `T-5.3` cohérence QCV ·
`T-5.4`–`T-5.6` schéma/backfill/moteur qualification (local) · `T-8.6` preuves UI.

### D.2 Partiel — à consolider (valeur immédiate, faible risque)

| Tâche | Manque | Risque |
|---|---|---|
| `T-0.6` | dump **prod** + restauration de ce dump + copie offsite | autorisation + accès prod |
| `T-2.4` | hasher les refresh tokens en base | P1 sécurité |
| `T-2.7` | UI de révocation multi-appareils | faible |
| `T-3.2` | volume uploads en prod (lié T-0.9) | prod |
| `T-3.6` | purge/rétention uploads | faible |
| `T-4.2` | détection de langue fiable (`franc`/`cld`) | faible |
| `T-6.1`/`T-6.7` | formaliser seuils et formules | doc + code |
| `T-7.6` | qualité tendances/anomalies à tester | moyen |
| `T-7.7` | compteurs de coût LLM par projet | moyen |
| `T-8.1`/`T-8.3`/`T-8.4` | insights sourcés, seuils par projet, PDF | moyen |
| `T-9.2`/`T-9.3` | lint CI, logs structurés | faible |

### D.3 Code écrit mais **non exposé** API/UI — le vrai gisement de valeur

| Tâche | Ce qui existe | Ce qui manque |
|---|---|---|
| **`T-5.7`** | moteur + service + table locale | **controller + routes + client API + écran** |
| `T-5.11` | `QualificationService` prêt | **injection dans le pipeline** (après `ProcessedItem`) |
| `T-5.12` | `ProjectPerimeter` étendu lu par la config | **API d'écriture** des champs + suppression des 24 pays codés en dur |
| `ProjectKeyword`/`Competitor` | lus par le moteur | **CRUD API** |
| `SourceRegistry` | exposé | branchement dans la collecte |

### D.4 Non développé — chantiers de fond

`T-5.8` CRAAP · `T-5.9` deux prompts + `ProjectContext` · `T-5.10` extraction par
paragraphe · `T-6.2` bruit · `T-6.3` importance/urgence · `T-6.4` `P×I` ·
`T-6.6` risques/recommandations · `T-7.1`–`T-7.5` orchestrateur/files/RAG/signaux ·
`T-8.2`/`T-8.5`/`T-8.7` insights sourcés, questions, méthodologie ·
`T-9.1` RLS · `T-9.4` sauvegarde/DR · `T-9.5` perf · `T-9.6` suppression legacy.

### D.5 Bloqué — autorisation humaine ou ressource

| Tâche | Blocage |
|---|---|
| `T-0.3` fenêtre maintenance prod | autorisation + P1/P4/P5/P6/P8 |
| `T-0.4` recollecte ≈ 6 463 docs | après T-0.3 + décision métier (ADR-015) |
| `T-0.5` tests HTTP adversariaux | peut démarrer en local (non bloqué techniquement) |
| `T-0.6` complétion | accès prod + copie offsite |
| `T-0.9` volume uploads prod | autorisation prod |
| push de `75d13ce` et des docs | autorisation (dépôt public) |

### D.6 Incohérences et pièges constatés par inventaire (2026-12-08)

Ces points sont **vérifiés dans le code**, pas des suppositions. Les corriger peut
changer le périmètre d'une tâche : à traiter explicitement, jamais « au passage ».

| # | Constat | Preuve | Impact |
|---|---|---|---|
| 1 | **Sémantique des mots-clés incohérente entre plan et qualification** : l'UI gère `INCLUDE`/`PRINCIPAL`/`EXCLUDE` (`CollectionPlanKeyword`), le moteur de qualification attend `REQUIRED`/`CONTEXT`/`EXCLUDED` (`ProjectKeyword`) | `CreateProjectWizard.tsx`, `CollectionPlanDetailPage.tsx` vs `qualification/keyword-matcher.ts`, `qualification.types.ts` | **Aucun écran ne permet d'éditer `ProjectKeyword`** ; T-5.7 doit prévoir la config ou documenter l'absence. Ne pas confondre les deux tables. |
| 2 | Deux méthodes du client API pointent vers des **routes backend inexistantes** | `GET /collection-plans?projectId=` et `POST /collection-plans/:id/collect` (`services/api.ts`) ; backend expose `/hypotheses/:id/collection-plans` et `/collection-plans/:planId/run` | Code mort côté frontend ; ne pas « réparer » en ajoutant une route sans décision. |
| 3 | Endpoints backend **jamais appelés par l'UI** | `/sources/*`, `/folders/*`, `/source-registry/*`, `/etl/*`, `/stakeholders/*` | Fonctionnalités présentes mais non exposées ; à trancher (UI ou suppression) plus tard. |
| 4 | Services frontend inutilisés | `sourcesService`, `foldersService`, `collectionService`, plusieurs méthodes `orgService`/`processingService`/`insightService` | Dette mineure, pas un bug. |
| 5 | **Aucun test frontend** | `frontend/package.json` : pas de `test`, pas de vitest/jest/playwright | « UI OK » ne peut être prouvé que par vérification manuelle + build/tsc. |
| 6 | Upload protégé par un contrôle d'accès **local** (`hasProjectAccess`) au lieu d'`OrgAccessService` | `upload/upload.service.ts` | Incohérence de pattern d'autorisation ; risque de divergence. |
| 7 | `AiCopilotController` sans guard de classe (guards par méthode) | `ai-copilot/ai-copilot.controller.ts` | Toute nouvelle route oubliée serait publique. |
| 8 | `POST /analyse/project/:id` ne lance **aucune** analyse (renvoie un état « en attente ») | `analyse.service.ts` | Contrat d'API trompeur. |
| 9 | `ProjectPerimeter` étendu mais API d'écriture incomplète | `perimeters.service.ts` + DTO vs `schema.prisma` | Bloque T-5.12 (pas de saisie des champs normalisés). |
| 10 | Orphelins frontend mineurs | `App.css`, `assets/react.svg`, `assets/vite.svg` non référencés | Aucun impact fonctionnel. |

---

## E. Prochain chantier recommandé et mode d'emploi

### E.1 Pourquoi T-5.7

Ordre retenu : **T-0.10 → T-0.6 → T-0.3 → T-5.7 → T-5.11 → T-5.12**.

- T-0.10 `DONE` ; T-0.6 `PARTIAL` et T-0.3/T-0.9 exigent **prod + autorisation**.
- **T-5.7 est la première tâche réalisable intégralement en local, sans migration** :
  la table `DocumentQualification` existe déjà en local ; la prod n'est pas touchée.
- C'est aussi le plus fort levier produit : le moteur calcule `KEEP/REVIEW/EXCLUDE`
  mais **rien ne le restitue**. Sans T-5.7, T-5.11 (branchement) n'a pas de point
  de contrôle, et T-5.12 (pays) pas d'écran.

Fiche complète, rubriques 0–12 (objectif, état du code, routes proposées, règles
métier, cas limites, tests, critères d'acceptation, risques, interdits) :
`docs/FICHE_DEMARRAGE_T5_7_QUALIFICATION_API_UI.md`.

### E.2 Séquence T-5.7 → T-5.11 → T-5.12

1. **T-5.7** — `qualification.controller.ts`, lectures de service, DTO, client API,
   `ProjectQualificationPage.tsx`, route protégée, onglet. Tests unitaires +
   intégration (`TEST_DATABASE_URL`). **Aucune migration.**
2. **T-5.11** — injecter `QualificationService` après le `ProcessedItem` (job de
   processing ou orchestrateur), trigger `COLLECTION`, vérifier l'écriture réelle.
3. **T-5.12** — externaliser les 24 pays : lire `ProjectPerimeter` (déjà fait côté
   moteur), compléter l'API d'écriture des champs étendus, supprimer le codage en dur.

### E.3 Commandes de reprise (local uniquement)

```bash
cd /home/himawari/workSpace/veille
git status --porcelain -uall        # constater l'état, ne rien écraser
git log --oneline -3                # HEAD attendu 75d13ce (local)
docker ps --filter name=veille      # veille-db-1 attendu, 127.0.0.1:5434
cd backend && npx tsc --noEmit && npx jest --runInBand
cd ../frontend && npx tsc --noEmit && npm run build
```

Ne jamais lancer `prisma migrate`, `docker compose up` sur un fichier prod, ni un
script de collecte massif sur la base locale sans nécessité de test.

### E.4 Signaux d'alarme (à vérifier avant d'agir)

- Une commande contient `prod`, `vps`, `/srv/veille`, `ssh`, `migrate deploy` → **stop**.
- Un test passe alors qu'il devrait être ignoré (intégration sans `TEST_DATABASE_URL`).
- Le statut affiché ne correspond pas à `ETAT_AVANCEMENT` → le signaler, ne pas trancher seul.
- `DocumentQualification` se remplit « tout seul » → vérifier que T-5.11 n'a pas été
  déclenché par erreur, et que la prod n'est pas visée.

---

## F. Points non vérifiés à ce jour (à ne pas présenter comme acquis)

1. Qualité réelle des enrichissements LLM sur les 469 `EnrichedItem` de prod.
2. Comportement de l'image `408b6dc` en production (aucun test CI sur cette image).
3. Restauration d'un **dump de production** (seul le dump local a été testé).
4. Charge et durée d'une re-qualification en lot sur un gros volume (459 lignes
   locales seulement).
5. Efficacité du filtrage de collecte par rapport aux mots-clés `ProjectKeyword`
   (non branché).
6. Légalité des collectes avec sessions/cookies (T-1.11, non étudié).
7. Couverture de tests frontend (aucun test configuré).

---

*Fin du dossier de passation. Le prompt de reprise autonome prêt à coller dans un
autre agent est dans `docs/PROMPT_REPRISE_KILO_CODE_FREEBUFF.md`.*
