# Audit global VeilleAI — rapport de mission

> **Date** : 2026-12-06
> **Type** : audit documentaire et technique, **lecture seule**. Aucune
> implémentation, aucun commit, aucun déploiement, aucune migration, aucune collecte.
> **Périmètre** : dépôt `~/workSpace/veille` (backend NestJS, frontend React,
> schéma Prisma, migrations, tests, Docker), documents `docs/`, et constats de
> production déjà établis dans `PRECONTROLES_PRODUCTION_DEDUP.md`.
> **But** : photographie fiable + capitalisation + roadmap maître.
> **Livrables associés** : `ROADMAP_GLOBALE_VEILLEAI.md`,
> `ETAT_AVANCEMENT_VEILLEAI.md`, `DECISIONS_ARCHITECTURE_VEILLEAI.md`,
> `ARCHITECTURE_CIBLE_VEILLEAI.md`.

> **Addendum 2026-12-07 — ce rapport est une photographie du 2026-12-06.** Depuis :
> la documentation a été commitée et poussée sur `origin/main` (`4680ca4`, 33 fichiers
> `docs/`, dépôt public) ; les secrets locaux ont été masqués avant publication (mot de
> passe DB local, IP du VPS). `HEAD` local = `4680ca4`, la production reste sur
> `408b6dc`, et **92 fichiers de code** restent non commités. Les constats techniques
> de ce rapport (qualification non branchée, uploads non persistés, Playwright/Redis/CI
> absents) sont inchangés. Les chiffres à jour sont dans `ETAT_AVANCEMENT_VEILLEAI.md`.

---

## 1. Architecture actuelle réellement constatée

| Couche | Réalité | Preuve |
|---|---|---|
| Frontend | React 18 + Vite + TypeScript, axios, reactflow, 21 pages | `frontend/src`, `package.json` |
| Backend | NestJS, Prisma, 28 modules métier | `backend/src` |
| Base | PostgreSQL 15, 1 013 lignes de schéma, 48 modèles/enums | `schema.prisma` |
| LLM | Ollama local prioritaire, puis Mistral, puis Groq | `llm-provider.service.ts` |
| Fichiers | disque `./uploads/pdfs`, servi en statique public | `upload.module.ts`, `main.ts` |
| Planification | `@Cron(EVERY_HOUR)` → collecte uniquement | `scheduler.service.ts` |
| Files | **aucune** (pas de Redis/BullMQ) | `backend/package.json` |
| Déploiement | `docker compose`, 4 services (db, ollama, api, frontend) | `docker-compose.yml` |
| CI/CD | **aucune** constatée | absence de workflow |
| Sauvegardes | **aucune** exploitable en production | `PRECONTROLES…` §7 |

**Topologie** : le frontend nginx proxifie `/api` vers `api:3000` (same-origin), ce
qui évite un CORS ouvert mais concentre les risques sur les jetons et les fichiers.

---

## 2. Fonctionnalités réellement opérationnelles

### A. Gestion des projets

| Fonction | État | Preuve |
|---|---|---|
| Créer un projet personnel | ✅ | `POST /projects` |
| Créer un projet d'organisation | ✅ | `POST /projects/organisation/:orgId` |
| Lister / détailler / modifier | ✅ | `GET /projects`, `GET /projects/:id`, `PUT /projects/:id` |
| Archiver / fermer / rouvrir / supprimer | ✅ | `PATCH` `/archive`, `/close`, `/reopen` ; `DELETE /projects/:id` |
| Dupliquer | ✅ | `POST /projects/:id/duplicate` |
| Exporter CSV | ✅ | `GET /projects/:id/export-csv` |
| Graphe de projets | ✅ | `GET /projects/graph` + `GraphPage.tsx` |
| Objectifs / axes / hypothèses | ✅ | contrôleurs dédiés |
| Questions de veille | ✅ | `CollectionPlan.question` |
| Périmètres projet et hypothèse | ✅ | `ProjectPerimeter`, `HypothesisPerimeter` |
| Collaboration | 🟡 | via organisation uniquement |
| Projet personnel partagé | ❌ | aucune table de membres de projet |

**Nuance** : la collaboration multi-utilisateurs n'existe que dans le cadre d'une
organisation. Un projet personnel appartient à un seul utilisateur.

### B. Collecte

| Fonction | État | Preuve |
|---|---|---|
| RSS | ✅ | `rss.service.ts` |
| Web statique | ✅ | `web.service.ts` + `cheerio` |
| PDF par URL | ✅ | `pdf-scraper.service.ts` |
| API JSON | 🟡 | branche générique `collection.manager.ts` |
| Upload PDF manuel | ✅ | `POST /uploads/pdf` |
| SPA / rendu JavaScript | ❌ | Playwright/Puppeteer absents |
| Planification | ✅ | 68 plans actifs, scheduler horaire |
| Fréquences | ✅ | `ON_DEMAND`, `DAILY`, `WEEKLY`, `MONTHLY` |
| Jobs et statuts | ✅ | `CollectionJob`, `JobStatus` |
| Reprise/backoff | 🟡 | statuts tracés, pas de politique de retry |
| Déduplication par projet | ✅ local / ❌ prod | T-0.1 / T-0.3 |
| Registre de fiabilité des sources | ✅ service | `SourceRegistry` A–E |

### C. Documents

| Fonction | État | Preuve |
|---|---|---|
| Upload PDF | ✅ | `upload.service.ts` |
| Extraction texte | ✅ | `pdf-parse` |
| Métadonnées | ✅ | `metadata` (nom, taille, MIME) |
| Association projet/source | ✅ | `RawItem.project_id`, `collection_plan_id` |
| Déduplication par projet | ✅ local | `project_id_hash` |
| Suppression | ✅ | `DELETE /uploads/raw-item/:id` (404 inter-tenant) |
| Persistance | 🟡 local / ❌ prod | pas de volume en prod |
| Accès authentifié aux fichiers | ❌ | `/uploads` statique public |
| Validation MIME/taille | ❌ | `FileInterceptor` sans limites |
| OCR / bureautique | ❌ | aucune dépendance |
| Prévisualisation | 🟡 | fichier brut via URL statique |

### D. Traitement

| Fonction | État | Preuve |
|---|---|---|
| Nettoyage HTML | ✅ | `cheerio` dans `processing.service.ts` |
| Compteurs (mots, caractères) | ✅ | `ProcessedItem` |
| Détection de langue | 🟡 | heuristique interne |
| Statuts de traitement | ✅ | `PENDING/RUNNING/DONE/FAILED/SKIPPED/CANCELLED` |
| Extraction d'informations | ✅ | enrichissement LLM |
| Enrichissement LLM | ✅ | `ai-enrichment`, sorties validées Zod |
| Preuves et citations | ✅ | `Evidence`, QCV |
| Versionnement | ✅ | `EnrichedItemVersion` |
| Tentatives d'enrichissement | 🟡 | `EnrichmentAttempt`, pas de `max_attempts` |
| Détection de doublons approximatifs | ❌ | aucune similarité |
| Documents vides/incomplets | ❌ | non détecté |

### E. Analyse stratégique

| Fonction | État | Preuve |
|---|---|---|
| QCV pondéré | ✅ | `Evidence`, `hypothesis-insight.service.ts` |
| Fiabilité source A–E | ✅ | `SourceRegistry`, overrides projet |
| Qualification KEEP/REVIEW/EXCLUDE | 🟡 moteur seul | `qualification/`, non branché |
| CRAAP | ❌ | absent |
| Score de bruit | ❌ | absent |
| Tendances | 🟡 heuristique | `trend-detection.service.ts` |
| Signaux faibles | 🟡 heuristique | `weak-signal.service.ts` |
| Anomalies | 🟡 heuristique | `anomaly-detection.service.ts` |
| Risques / criticité P×I | ❌ | absent |
| Recommandations | ❌ | absent |

### F. Diffusion

| Fonction | État | Preuve |
|---|---|---|
| Insights | 🟡 | endpoints + dashboard |
| Alertes | 🟡 | seuils fixes, email critique |
| Rapports | 🟡 | HTML, pas de PDF ni planification |
| Dashboard | 🟡 | widgets, page dédiée |
| Historique | 🟡 | versions d'enrichissement |
| Citations / preuves | ✅ | onglet Preuves |
| Évaluation du dispositif | ❌ | P13 absent |

---

## 3. Fonctionnalités partielles (synthèse)

1. **Qualification** : moteur complet et testé, jamais appelé → décision non persistée.
2. **Collecte API** : branche générique sans contrat par source.
3. **Filtrage mots-clés** : OR pur, `ProjectKeyword` non utilisé en collecte.
4. **Enrichissement** : preuves et QCV solides, mais tentative non bornée.
5. **Alertes** : seuils codés en dur, déduplication textuelle fragile.
6. **Rapports** : HTML uniquement, pas de génération planifiée.
7. **Uploads** : fonctionnels, non persistants, non validés, publiquement accessibles.
8. **Sessions** : JWT durci, mais jetons en `localStorage` et refresh en clair en base.
9. **Langue** : heuristique, pas de modèle fiable.
10. **Tests multi-tenant** : service oui, HTTP non.

---

## 4. Problèmes encore ouverts

| # | Problème | Gravité | Tâche |
|---|---|---|---|
| 1 | Worktree non commité (93 fichiers) + `docs/` non versionné (0/33 suivis) | **P0** | T-0.7 |
| 2 | Aucune sauvegarde production exploitable | **P0** | T-0.6 |
| 3 | Perte silencieuse de documents en production | **P0** | T-0.3 |
| 4 | Uploads non persistés + `/uploads` public | **P0** | T-0.9, T-3.5 |
| 5 | Jetons en `localStorage` | P1 | T-2.2 |
| 6 | Qualification non branchée | P1 | T-5.7, T-5.11 |
| 7 | Pas de tests HTTP adversariaux | P1 | T-0.5 |
| 8 | Upload sans validation MIME/taille | P1 | T-3.3 |
| 9 | 5 migrations en attente non arbitrées | P1 | T-0.10 |
| 10 | Pas de CI/CD | P2 | T-9.2 |
| 11 | Pas de RLS | P3 | T-9.1 |
| 12 | Double pipeline legacy | P3 | T-9.6 |

---

## 5. Confirmation nuancée multi-projets / multi-tenant

| Affirmation | Verdict | Justification |
|---|---|---|
| Un utilisateur gère plusieurs projets | ✅ **Oui** | `owner_user_id`, 87 projets en prod |
| Une organisation gère plusieurs projets | ✅ **Oui** | `organisation_id`, 5 orgs |
| Plusieurs utilisateurs collaborent sur un projet | ✅ **Oui, via organisation** | `MembreOrganisation` + rôles |
| Plusieurs organisations sur la plateforme | ✅ **Oui** | données de production |
| Isolation documentaire entre projets | ✅ **Local / 🟡 prod** | dédup scopée testée ; migration prod absente |
| Isolation complète entre organisations | 🟡 **Service oui, HTTP non prouvé** | `OrgAccessService` + guards, pas d'e2e |
| Projets personnels sans organisation | ✅ **Oui** | `organisation_id = null` |
| Rôles et permissions cohérents | 🟡 **Partiel** | 4 rôles, quelques dettes (P2-1, P2-2) |

**Formulation correcte à utiliser** :

> Le multi-projets est validé localement. Le multi-tenant est validé au niveau
> service. Les tests HTTP complets avec JWT et guards restent à faire, et la
> correction de déduplication n'est pas encore active en production.

**À ne pas dire** : « le multi-tenant est validé » sans qualification.

---

## 6. État de la collecte, du traitement et de l'analyse

- **Collecte** : opérationnelle en production (15 821 `RawItem`, 68 plans), quatre
  types de sources, mais aveugle au JavaScript et sans reprise robuste.
- **Traitement** : opérationnel (590 `ProcessedItem`), nettoyage et métadonnées,
  pas de détection de quasi-doublons ni de contenus incomplets.
- **Analyse** : QCV et preuves solides (469 `EnrichedItem`), fiabilité des sources
  intégrée ; qualification, CRAAP, bruit et criticité manquent.
- **Décision** : insights, alertes et rapports existent mais restent heuristiques et
  partiellement déconnectés des preuves.

---

## 7. Tous les grands chantiers restants

Voir `ROADMAP_GLOBALE_VEILLEAI.md` §3 pour le détail. Synthèse :

1. **CH-0** Stabilisation, isolation, sauvegardes (bloqué en production).
2. **CH-1** Collecte intelligente (Playwright, pagination, reprise).
3. **CH-2** Authentification et sessions (cookies, CSRF, hash des jetons).
4. **CH-3** Stockage documentaire (volume, validation, accès, objet).
5. **CH-4** Qualité des données (vides, quasi-doublons, normalisation).
6. **CH-5** Qualification (API/UI, branchement, CRAAP, prompts, pays).
7. **CH-6** Scoring (bruit, importance, criticité, recommandations).
8. **CH-7** Orchestration (pipeline, journal, RAG, croisement).
9. **CH-8** Diffusion (insights sourcés, alertes, rapports, questions).
10. **CH-9** Industrialisation (RLS, CI/CD, observabilité, sauvegardes, legacy).

---

## 8. Ordre recommandé et dépendances

```
T-0.7  checkpoint git
  └─► T-0.10 arbitrage migrations
        └─► T-0.6 sauvegarde + restauration testée
              └─► T-0.3 fenêtre maintenance (dédup)
                    ├─► T-0.9 persistance uploads
                    └─► T-0.4 recollecte des documents perdus
                          └─► T-0.5 tests HTTP multi-tenant
                                ├─► T-3.5 / T-3.3 / T-2.2 / T-2.3 (sécurité)
                                └─► T-5.7 / T-5.11 / T-5.12 (qualification)
                                      └─► T-6.2 bruit → T-5.8 CRAAP
                                            └─► T-5.9 prompts → T-7.1 orchestration
                                                  └─► T-6.4 criticité → CH-8 → CH-9
```

---

## 9. Technologies recommandées

| Besoin | Choix | Pourquoi |
|---|---|---|
| API / métier | **NestJS** (conservé) | existant, typé, testé |
| Base | **PostgreSQL** (conservé) | existant, transactions, RLS possible |
| Collecte SPA | **Playwright** (additionnel) | rendu JS, pagination |
| Stockage | **volume Docker → abstraction → objet** | corriger la perte avant de migrer |
| Files | **PostgreSQL d'abord**, Redis/BullMQ ensuite | éviter une dépendance prématurée |
| NLP/ML avancé | **Python** si valeur prouvée | écosystème, service isolé |
| LLM | **Ollama → Mistral → Groq** (conservé) | ordre existant |

---

## 10. Documents créés et mis à jour

**Créés** :

| Document | Rôle |
|---|---|
| `docs/ROADMAP_GLOBALE_VEILLEAI.md` | plan maître, 10 chantiers, tâches, jalons |
| `docs/ETAT_AVANCEMENT_VEILLEAI.md` | suivi DONE/IN PROGRESS/TODO/BLOCKED/PARTIAL |
| `docs/DECISIONS_ARCHITECTURE_VEILLEAI.md` | 16 ADR |
| `docs/ARCHITECTURE_CIBLE_VEILLEAI.md` | actuel vs cible, comparatifs techno |
| `docs/AUDIT_GLOBAL_VEILLEAI_2026-12-06.md` | présent rapport |

**Mis à jour (bandeau de renvoi, sans suppression d'historique)** :

- `docs/PLAN_AMELIORATION_VEILLEAI.md`
- `docs/ROADMAP_ANALYSE_SCIENTIFIQUE_VEILLEAI.md`
- `docs/CONTEXTE_EXECUTION_P3_VEILLEAI.md`

**Déjà produits et conservés** : `PRECONTROLES_PRODUCTION_DEDUP.md`,
`IMPLEMENTATION_DEDUPLICATION_MULTI_TENANT.md`,
`AUDIT_DEDUPLICATION_MULTI_TENANT.md`, `PHASE0_RAPPORT_SECURISATION.md`,
`AUDIT_GENERICITE_MULTI_PROJETS_MULTI_TENANT.md`, rapports P3.1/P3.2/P3.3.

---

## 11. Prochaines tâches autorisables

| Rang | Tâche | Nature | Autorisation requise |
|---|---|---|---|
| 1 | T-0.7 checkpoint git | sauvegarde | commit sur branche |
| 2 | T-0.10 arbitrage des 5 migrations | décision | humaine |
| 3 | T-0.6 sauvegarde + restauration testée | exploitation | accès prod en écriture |
| 4 | T-0.3 fenêtre maintenance dédup | production | explicite |
| 5 | T-0.9 volume uploads | production | explicite |
| 6 | T-0.4 recollecte | production | explicite |
| 7 | T-0.5 tests HTTP | code | locale |
| 8 | T-5.7 P3.4 API/UI | code | locale |

---

## 12. Points bloqués par une décision humaine

| # | Décision | Options | ADR |
|---|---|---|---|
| 1 | Périmètre des migrations | 5 ensemble / dédup seule / rien | ADR-011 |
| 2 | Commit du worktree | branche dédiée / archive / ne rien faire | ADR-014 |
| 3 | Recollecte | tout / prioritaire / rien | ADR-015 |
| 4 | Sessions | cookies maintenant / après dédup | ADR-008 |
| 5 | Stockage | disque+volume / MinIO / S3 | ADR-009 |
| 6 | Files | PostgreSQL / Redis | ADR-010 |
| 7 | Playwright | additionnel / remplacement | ADR-007 |

---

## Annexe — preuves d'audit

| Preuve | Commande / fichier | Résultat |
|---|---|---|
| Compilation | `npx tsc --noEmit` | 0 erreur |
| Build | `npm run build` | OK |
| Tests | `npx jest --runInBand` | 21 suites, 100 tests |
| Schéma | `schema.prisma` | 1 013 lignes |
| Migrations | `prisma/migrations` | 16 dossiers |
| Worktree | `git status --porcelain` | 93 fichiers |
| Qualification | `grep QualificationService` | aucun appel hors module |
| Playwright | `package.json` | absent |
| Redis | `package.json` | absent |
| Uploads publics | `main.ts` | `useStaticAssets('/uploads')` |
| Jetons | `api.ts` | `localStorage` |
| Refresh en clair | `auth.service.ts` | `token` stocké brut |
| Prod | `PRECONTROLES_PRODUCTION_DEDUP.md` | 15 821 items, 0 doublon, 5 migrations en attente |

---

## Conclusion

VeilleAI possède un socle fonctionnel réel : authentification, organisations,
projets, collecte multi-sources, traitement, enrichissement sourcé, insights et
diffusion. Les corrections de sécurité de la Phase 0 et le moteur de qualification
sont solides **localement**.

Trois risques dominent : **le travail non commité**, **l'absence de sauvegarde
production**, et **la perte silencieuse de documents encore active**. La déduplication
est corrigée dans le code mais pas en production.

La suite n'est pas « ajouter des fonctionnalités », c'est **sécuriser l'existant,
débloquer la production, puis brancher la qualification**. Playwright, MinIO,
Redis, la criticité et les rapports avancés sont planifiés mais ne doivent pas être
lancés prématurément.
