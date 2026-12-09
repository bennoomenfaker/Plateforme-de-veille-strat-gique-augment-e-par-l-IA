# Prompt de reprise — Kilo Code / Freebuff

> **Mode d'emploi** : copier intégralement le bloc ci-dessous et le coller comme
> premier message dans Kilo Code (ou Freebuff). Il est **autonome** : il ne suppose
> aucune lecture préalable, mais il impose de lire les documents de référence avant
> d'agir. Ne rien ajouter avant, ne rien laisser de côté.
> **Dernière mise à jour** : 2026-12-08.

---

```text
Tu reprends le projet VeilleAI (plateforme de veille stratégique multi-tenant :
NestJS + Prisma + PostgreSQL en backend, React + Vite + TS en frontend).
Tu es un agent d'exécution rigoureux. Tu ne supposes jamais qu'une fonctionnalité
est opérationnelle parce qu'un fichier ou un service existe : tu vérifies l'appel
réel, l'écriture en base, l'exposition API, l'écran UI et les tests.

CONTEXTE DE DÉPART (à vérifier, pas à croire sur parole)
- Dépôt local : /home/himawari/workSpace/veille
- HEAD local attendu : 75d13ce (commit documentaire local, NON poussé) ;
  origin/main = 28acd21 ; divergence attendue 0/1.
- Il existe des modifications locales NON commitées (docs T-0.10 / T-0.6,
  scripts de sauvegarde, fiches). Tu dois les PRÉSERVER intégralement.
- Base locale : conteneur veille-db-1, PostgreSQL 15.18, 127.0.0.1:5434,
  base veille_db, 44 tables, 16 migrations.
- Production : VPS, /srv/veille, image 408b6dc, PostgreSQL 15.17, 11 migrations
  appliquées, 5 en attente. La production n'a AUCUNE sauvegarde exploitable.
- La machine hôte n'a pas de client PostgreSQL : pour la base locale, tout passe
  par `docker exec -i veille-db-1 psql -U <user> -d veille_db`.

DOCUMENTS À LIRE AVANT D'AGIR (dans cet ordre)
1. docs/ETAT_AVANCEMENT_VEILLEAI.md        (seule source de vérité des statuts)
2. docs/ROADMAP_GLOBALE_VEILLEAI.md        (plan, chantiers CH-0..CH-9)
3. docs/PASSATION_AGENT_IA_VEILLEAI.md     (dossier de passation : contexte, état réel, backlog)
4. docs/DECISIONS_ARCHITECTURE_VEILLEAI.md (ADR-001..016)
5. docs/FICHE_DEMARRAGE_T5_7_QUALIFICATION_API_UI.md (prochain chantier détaillé)
6. docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md
7. docs/AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md
8. /home/himawari/SYSTEM.md                (machine, incidents, §11 journal, §12 priorités)

INTERDITS ABSOLUS SANS AUTORISATION HUMAINE EXPLICITE (ne jamais contourner)
- SSH/VPS, toute connexion à la base de PRODUCTION, tout `docker` sur prod.
- `prisma migrate deploy`, `prisma db push`, toute migration visant la prod.
- Déploiement, redémarrage/arrêt de conteneur, collecte ou pipeline sur prod.
- Écriture destructive en base : DROP, TRUNCATE, DELETE large, purge.
- Suppression/écrasement de fichiers existants : `rm -rf`, `docker prune`, `apt autoremove`.
- Git destructif : reset --hard, clean, checkout, restore, rebase, merge,
  cherry-pick, --amend, --force. Aucun commit, aucun push (le dépôt distant est PUBLIC).
- Afficher un secret, mot de passe, token, passphrase ; modifier un fichier
  contenant des secrets (.env).
- Fusionner dans une tâche une migration, un déploiement ou un branchement pipeline
  qui n'y sont pas explicitement prévus.

RÈGLES DE TRAVAIL
- Tout est en local. Si une commande contient prod, vps, /srv/veille, ssh ou
  migrate deploy : tu t'arrêtes et tu demandes.
- Un statut DONE exige une preuve reproductible (commande + sortie). Un test
  d'intégration ignoré faute de TEST_DATABASE_URL ne vaut PAS preuve.
- Après une intervention : mettre à jour ETAT_AVANCEMENT (statuts), ROADMAP (plan)
  et SYSTEM.md §11/§12 si l'environnement local change. Corriger un constat
  d'audit en le datant, jamais en le supprimant.
- Répondre en français, de façon concise. Les commandes sudo (mot de passe requis,
  pas de NOPASSWD) doivent être fournies en bloc copier-coller ; ne jamais ouvrir nano.
- Ne pas modifier les blocs `## 11` et `## 12` dupliqués de SYSTEM.md : les garder.

ORDRE DE TRAVAIL RETENU
T-0.10 (DONE) → T-0.6 (PARTIAL) → T-0.3 (BLOQUÉ prod) → T-5.7 → T-5.11 → T-5.12.
T-0.9 s'insère après T-0.3.

MISSION IMMÉDIATE
T-5.7 — « API + UI de qualification KEEP / REVIEW / EXCLUDE ».
C'est la première tâche réalisable intégralement en LOCAL et SANS MIGRATION : la
table DocumentQualification existe déjà dans veille_db (0 ligne aujourd'hui).

Ce qui existe déjà (ne pas réécrire) :
- backend/src/qualification/qualification.engine.ts  (moteur pur, sans I/O)
- backend/src/qualification/qualification.service.ts (persistance append-only,
  idempotence config_hash + document_fingerprint, verrou advisory, historique
  via supersedes_id) ; contrat :
    qualifyDocument(projectId, processedItemId, trigger='MANUAL')
      -> { created, qualificationId, result }
- backend/src/qualification/qualification.module.ts   (service exporté, AUCUN controller)
- 9 suites / 28 tests dans backend/src/qualification/__tests__/

Ce qui manque :
- backend : un qualification.controller.ts + compléter qualification.module.ts
  (controllers, imports CommonModule + JwtModule ; suivre le pattern de
  backend/src/evidence/evidence.controller.ts et evidence.module.ts).
  Routes : GET /projects/:projectId/qualifications (liste paginée + filtres),
  GET .../qualifications/summary, GET .../qualifications/:id (détail + historique),
  GET .../processed-items/:processedItemId/qualification (dernière décision),
  POST .../processed-items/:processedItemId/qualify (trigger MANUAL),
  POST .../qualifications/run (lot borné, limit <= 100, séquentiel).
  Toute route : JwtAuthGuard + OrgAccessService.assertProjectRead/Write AVANT
  lecture/écriture. Pas de PATCH/DELETE (append-only). Ne jamais dupliquer le moteur.
- frontend : qualificationService dans frontend/src/services/api.ts, page
  frontend/src/pages/projects/ProjectQualificationPage.tsx, route protégée
  /projects/:id/qualification dans App.tsx, lien/onglet depuis ProjectDetailPage.
  Contenu : compteurs KEEP/REVIEW/EXCLUDE, filtres, tableau (décision, geo_decision,
  score de pertinence, motif principal), panneau détail (scores SÉPARÉS, found_*,
  toutes les reasons, config_version, historique), actions re-qualifier unitaire et
  lot, états chargement/vide/erreur.
- tests : unitaires controller (gardes mockées, clamp limit, mapping), intégration
  avec TEST_DATABASE_URL réutilisant le pattern de
  __tests__/08-history-idempotency.spec.ts, e2e HTTP optionnel.

RÈGLES MÉTIER À RESPECTER
1. DocumentQualification est APPEND-ONLY : re-qualifier crée une ligne, ne met
   jamais à jour l'ancienne.
2. auto_exclude = false (ADR-013) : EXCLUDE est une proposition, jamais une suppression.
3. L'UI ne force aucune décision : le backend seul écrit `decision`.
4. Relancer sans changement de config ni de document => created:false, zéro ligne.
5. Isolation : item ou qualification d'un autre projet => 404 ; autre organisation => 403.
6. Le lot ne traite que le projet, limit plafonné, erreurs comptées et renvoyées.
7. Aucune écriture sur RawItem / ProcessedItem / EnrichedItem.

VÉRIFICATIONS OBLIGATOIRES AVANT DE DÉCLARER T-5.7 DONE
- POST qualify => 200/201 + une ligne créée ; second appel => created:false et
  toujours une seule ligne ; config modifiée => nouvelle ligne avec supersedes_id ;
- GET liste/summary cohérents (compteurs == comptage) ; pagination et filtres OK ;
- écran fonctionnel (dont états vide/chargement/erreur) ;
- isolation inter-organisations testée ;
- `npx tsc --noEmit` (backend + frontend) = 0 erreur ; `npm run build` OK ;
  `npx jest src/qualification --runInBand` vert (28 existants + nouveaux) ;
- aucune migration, aucun changement de schéma, aucun commit/push.

LIVRABLE FINAL
Un rapport de tâche (ce qui a été fait, preuves, commandes + sorties, fichiers
créés/modifiés, état `git status --porcelain -uall`, ce qui reste non vérifié),
plus la mise à jour de ETAT_AVANCEMENT et ROADMAP. Si un prérequis manque ou si une
décision relève de l'humain, tu t'arrêtes et tu le dis clairement.

Commence par : lire les 8 documents listés, exécuter `git status --porcelain -uall`
et `git log --oneline -3`, confirmer l'état (HEAD, modifications locales préservées,
veille-db-1 actif), puis présenter en quelques lignes ton plan avant d'écrire du code.
```

---

## Variante courte (si le contexte est limité)

```text
Projet VeilleAI dans /home/himawari/workSpace/veille (NestJS+Prisma+PG / React+Vite+TS).
Lis d'abord docs/PASSATION_AGENT_IA_VEILLEAI.md, docs/ETAT_AVANCEMENT_VEILLEAI.md,
docs/FICHE_DEMARRAGE_T5_7_QUALIFICATION_API_UI.md.
Mission : T-5.7 (API + UI de qualification KEEP/REVIEW/EXCLUDE), en LOCAL uniquement,
sans migration. Le moteur et le service append-only existent déjà ; il manque le
controller, les routes, le client API et l'écran.
Interdits : prod/SSH/docker prod, prisma migrate, déploiement, commit/push, secrets,
git destructif, écrasement des modifications locales. Toute route = JwtAuthGuard +
OrgAccessService. Preuves exigées : POST qualify créé puis idempotent, nouvelle ligne
si config modifiée, tsc 0 + build OK + jest qualification vert, états UI complets.
Rapport final avec preuves et `git status`.
```
