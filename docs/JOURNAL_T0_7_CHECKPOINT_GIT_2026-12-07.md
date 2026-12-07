# Journal T-0.7 — Checkpoint Git du code (2026-12-07)

> **Statut de la tâche** : ✅ `DONE` — les 124 fichiers applicatifs sont publiés en
> 8 commits C1–C8 (`6f23315`, CI `47828869447`) et la documentation de suivi en
> `28acd21` (CI `47831012449`) ; `HEAD = origin/main`, worktree propre.
> **Portée** : audit, sauvegarde, staging, commits et push du code ; aucune action
> production. Ce document enregistre **ce qui a été fait, vérifié et décidé** le
> 2026-12-07 pour la tâche `T-0.7` du chantier `CH-0`.
> Références : `ROADMAP_GLOBALE_VEILLEAI.md`, `ETAT_AVANCEMENT_VEILLEAI.md`,
> `AUDIT_GLOBAL_VEILLEAI_2026-12-06.md`, `PRECONTROLES_PRODUCTION_DEDUP.md`.

---

## 1. Contexte et périmètre

- Le **code** de la Phase 0, de P3.3 et de la déduplication multi-tenant n'était
  pas sauvegardé dans Git ; seule la documentation avait été poussée.
- Mission : auditer l'état réel du worktree, puis préparer un checkpoint Git
  **sans modifier l'état Git** avant accord explicite.
- Interdits respectés : aucun `git add`, `git commit`, `git push`, `git reset`,
  `git clean`, `git checkout`, `git stash`, aucune écriture en base de
  production, aucune migration, aucune collecte, aucun déploiement.

---

## 2. État Git constaté

| Élément | Valeur |
|---|---|
| Dépôt | `~/workSpace/veille` |
| Branche | `main` |
| `HEAD` local | `f15b48d` — *docs: actualiser l'etat apres le push de la documentation* |
| `origin/main` | `f15b48d` (identique, ni ahead ni behind) |
| Autres branches locales | aucune |
| Stashes | aucun |
| Documentation | **33/33 fichiers `docs/` suivis**, 0 modifié, 0 non suivi |
| Production | `/srv/veille` = `408b6dc` — **inchangée** |

### État final après publication documentaire (14:30)

| Élément | Valeur |
|---|---|
| `HEAD` | `28acd21ed3a4ad70ce5b1fe19abdb5658615b4e8` |
| `origin/main` | identique — **0 ahead / 0 behind** |
| Commits de code | **8** : `5fa8644`, `fbda680`, `1589846`, `a803d9c`, `50bd007`, `8d36a6d`, `f19bf3c`, `6f23315` |
| Commit documentaire | `28acd21` — 4 `.md` (+478 / −32), 0 code |
| Fichiers de code publiés | **124** (54 `A` + 70 `M`), 0 doublon |
| Documentation | **35 fichiers suivis**, 0 non suivi ; worktree propre |
| CI GitHub (code) | run `47828869447` ✅ — Backend 1 m 38 s, Frontend 1 m 14 s |
| CI GitHub (docs) | run `47831012449` ✅ — Backend 35 s, Frontend 23 s |
| Production | `/srv/veille` = `408b6dc` — **inchangée** |

### Le chiffre « 92 fichiers » était faux : il y en a **124**

| Mesure | Valeur |
|---|---|
| Fichiers modifiés (`M`) | **70** |
| Entrées `??` dans `git status` | 22 (répertoires repliés) |
| Fichiers non suivis réels | **54** |
| **Total réel** | **124** |

Git replie un répertoire non suivi en une seule ligne (`?? backend/src/qualification/`) :
« 22 » comptait des **dossiers**, pas des fichiers. Le chiffre 92 est corrigé dans
`ETAT_AVANCEMENT_VEILLEAI.md`.

---

## 3. État technique vérifié (2026-12-07)

| Vérification | Commande | Résultat |
|---|---|---|
| TypeScript backend | `npx tsc --noEmit` | ✅ 0 erreur |
| TypeScript frontend | `npx tsc --noEmit -p tsconfig.json` | ✅ 0 erreur |
| Build backend | `npm run build` (nest build) | ✅ OK |
| Tests backend | `npx jest --runInBand` | ✅ **21 suites / 100 tests** |
| Schéma Prisma | `npx prisma validate` | ✅ valide |
| Migrations locales | `_prisma_migrations` via `psql` (conteneur `veille-db-1`) | ✅ **16/16 appliquées** |
| Index dédup | `pg_indexes` | ✅ `RawItem_project_id_hash_key` présent |
| Données locales | `veille_db` | 25 `RawItem`, 0 `DocumentQualification`, 0 fixture résiduelle |
| Scan secrets | diff + fichiers non suivis | aucun secret **ajouté** ; 8 `SECRET_KEY_SUPER_FORTE` **supprimés** |

Notes :

- `prisma migrate status` échoue depuis l'hôte car `.env` cible `db:5432`
  (réseau Docker) ; l'état a été lu **en lecture seule** dans le conteneur
  `veille-db-1` (`127.0.0.1:5434`).
- Le test d'intégration dédup ne s'exécute que si `backend/.env.dev` existe
  (cas local) ; il écrit et supprime ses fixtures dans la base **locale**,
  nettoyage vérifié (0 reste).
- Aucun test frontend n'existe ; la CI ne teste que le backend.

### Contenu des 5 migrations non versionnées

| Migration | Lignes | Objet |
|---|---|---|
| `20261202192919_add_evidence_qcv_versioning` | 68 | preuves + versionnement |
| `20261203120000_source_registry_attempts_status_reason` | 112 | registre de sources |
| `20261203140000_qcv_evidence_visibility` | 9 | visibilité des preuves |
| `20261204170000_p3_qualification_schema` | 138 | schéma de qualification |
| `20261206150000_dedup_rawitem_project_hash` | 18 | `@@unique([project_id, hash])` (seul `DROP INDEX "RawItem_hash_key"`) |

Schéma : 11 enums et 9 modèles ajoutés ; **une seule ligne supprimée** :
`-  hash String @unique` (`RawItem`).

---

## 4. Inventaire fonctionnel (124 fichiers)

| Thème | Fichiers | Nature |
|---|---|---|
| Socle auth | 2 | `getJwtSecret()` obligatoire, ≥ 32 caractères, aucun repli |
| Schéma & migrations | 6 | 11 enums, 9 modèles, 5 migrations |
| Dédup multi-projets | 7 | `@@unique([project_id, hash])`, `P2002` typé, `failed` ≠ `duplicates` |
| Source Registry | 6 | CRUD, historique, catégories, seed |
| Evidence / QCV | 28 | preuves, schéma LLM validé, statut QCV, backfills, UI |
| Qualification P3.3 | 24 | moteur pur + service append-only, 9 suites de tests, **aucun controller** |
| Sécurité / isolation | 32 | `getJwtSecret()`, `OrgAccessService`, `SuperAdminGuard` |
| Frontend | 14 | Layout responsive, pages, preuves QCV, routes API |
| Infra / CI / doc | 5 | `ci.yml`, `docker-compose.yml`, `README.md`, journal, spec scheduler |

### Réconciliation de l'inventaire (2026-12-07 14:00)

| Catégorie | Nombre |
|---|---|
| Fichiers applicatifs du checkpoint **C1–C8** | **124** |
| Documents ajoutés/modifiés après l'audit | **3** (`ETAT_AVANCEMENT`, `ROADMAP_GLOBALE`, `JOURNAL_T0_7_…`) |
| **Total des chemins du worktree** | **127** |

Contrôles : 72 `M` + 55 `??` = 127 lignes avec `git status -uall` ; les 3 docs sont
exclus du périmètre C1–C8 ; `MODIFICATIONS_VEILLEAI.md` (déjà compté dans les 124,
lot C8) n'est **pas** recompté. Répartition vérifiée par script : C1 2 · C2 13 ·
C3 6 · C4 28 · C5 24 · C6 32 · C7 14 · C8 5 = **124**, 0 non classé, 0 doublon.
Les 3 documents suivront un **commit documentaire séparé**, jamais mêlés aux lots
de code.

---

## 5. Checkpoint exécuté — 8 commits

Chaque commit est **compilable** (vérifié par analyse des imports et des
appelants) et la somme couvre **exactement 124 fichiers** (8 + 13 + 6 + 28 + 24 +
32 + 14 + 5).

| # | Message | Fichiers | Dépend de |
|---|---|---|---|
| C1 | `feat(auth): centraliser le secret JWT et interdire tout repli` | 2 | — |
| C2 | `feat(db,dedup): schéma étendu, migrations et déduplication scopée projet` | 13 | C1 |
| C3 | `feat(source-registry): registre de sources, catégories et historique` | 6 | C1, C2 |
| C4 | `feat(evidence,qcv): preuves traçables et statut de qualité de veille` | 28 | C1–C3 |
| C5 | `feat(qualification): moteur P3.3 de qualification documentaire` | 24 | C1, C2 |
| C6 | `refactor(security): isolation multi-tenant des API et JWT obligatoire` | 32 | C1–C5 |
| C7 | `feat(ui): navigation mobile, responsive et cohérence des pages` | 14 | C4, C6 |
| C8 | `chore(ci,infra,doc): pipeline CI, port DB local et journal` | 5 | tout |

**Exécution (14:11)** : `C1 5fa8644` · `C2 fbda680` · `C3 1589846` · `C4 a803d9c`
· `C5 50bd007` · `C6 8d36a6d` · `C7 f19bf3c` · `C8 6f23315`. Chaque commit a été
contrôlé par `git show --pretty=format: --name-only` : contenu **exactement** égal
au lot, ni manquant ni inattendu ; aucun `docs/`, aucun `.env`, aucune IP prod.

### Règles de découpage

- **C2 est atomique** : retirer `@unique` sur `hash` sans le code qui remplace
  `findUnique({ where: { hash } })` casserait le build.
- **Pas de staging partiel** : `git add` explicite fichier par fichier,
  `git add -A` proscrit.
- **C4/C6 poussés ensemble** : `frontend/src/services/api.ts` (C4) appelle des
  routes backend exposées seulement en C6 → incohérence **runtime** entre C4
  et C6, sans impact build/CI. Ne jamais déployer un état intermédiaire C4
  sans C6.
- Vérification après chaque commit : `npx tsc --noEmit`, `npx jest --runInBand`
  et `git show --stat --oneline HEAD`.

### Revalidation des dépendances (2026-12-07)

| Commit | Vérification | Verdict |
|---|---|---|
| C1 | Aucun import applicatif ; fichier autonome | ✅ |
| C2 | Seul `upload.service.ts` utilisait `hash` en unique et il est dans C2 ; `runCollectionPlan` inchangé ; `deleteUpload` compatible | ✅ |
| C3 | N'importe que `prisma`, guards suivis, `OrgAccessService`, `getJwtSecret` (C1) | ✅ |
| C4 | Aucun import de service modifié en C5/C6 | ✅ |
| C5 | `text-normalize` importé uniquement par `qualification/` ; `app.module` enregistre C3 + C4 + C5 | ✅ |
| C6 | État backend final complet (tsc 0, build OK) | ✅ |
| C7 | `api.ts`/`qcv.ts` déjà en C4 ; pages finales | ✅ |
| C8 | Spec scheduler + CI autonomes | ✅ |

---

## 6. Sauvegarde chiffrée — deux archives

### 6.1 Archive v1 (13:53) — historique, antérieure aux corrections documentaires

| Élément | Valeur |
|---|---|
| Archive | `~/backups/veille/worktree-2026-12-07.tar.gz.gpg` |
| Taille | 3,3 Mo (`node_modules`, `generated/`, `dist/` exclus) |
| Chiffrement | GPG symétrique **AES-256**, S2K SHA-512 itéré (65 011 712) |
| Permissions | `600` sur l'archive, l'empreinte et la passphrase |
| SHA-256 | `c34fcce9961befa35dd968e4295f4340e6fd6d20ef1f703793c2dc27a1a1e371` |
| Passphrase | `~/.config/veille-backup/passphrase-2026-12-07.txt` — `600` |

Conservée comme **point de restauration historique** : elle précède le masquage
de l'IP et la création du présent journal. Elle n'est plus l'état courant.

### 6.2 Archive v2 (14:03) — état après corrections documentaires

| Élément | Valeur |
|---|---|
| Archive | `~/backups/veille/worktree-2026-12-07-v2.tar.gz.gpg` |
| Taille | 3,3 Mo |
| Chiffrement | GPG symétrique **AES-256**, S2K SHA-512 itéré |
| SHA-256 | `34d270936d879ab12cb486382947e569088e3bfb523dd4d5df91e3679c268234` |
| Passphrase | `~/.config/veille-backup/passphrase-2026-12-07-v2.txt` — `600` |

Contenu : 1 443 fichiers, 11 Mo extraits ; **127/127** fichiers du worktree
présents (124 code + 3 docs) ; `rsync -rcn` sans écart sur les sources et les
docs ; `.env` / `.env.dev` identiques ; aucune IP de production dans `docs/`.

### 6.3 Archive v3 (finale) — empreinte hors archive

Le journal étant lui-même modifié après la v2, une archive **v3** est créée en
dernier. Son empreinte SHA-256 ne peut pas figurer dans son propre contenu :
elle est consignée dans le fichier adjacent
`~/backups/veille/worktree-2026-12-07-v3.tar.gz.gpg.sha256`, et sa passphrase
dans `~/.config/veille-backup/passphrase-2026-12-07-v3.txt` (`600`).
SHA-256 constaté : `c22ae442b7032f88dc80902d3f12487f8cf099b229ced513c128ca05d8d0bb77`.

**Règle adoptée** : après toute modification documentaire, recréer une archive
et vérifier `sha256sum -c` + déchiffrement + `rsync -rcn` avant d'annoncer que
la sauvegarde correspond à l'état courant.

### Vérifications communes (toutes OK)

- `sha256sum -c` → `OK` ; `gpg --list-packets` → `cipher 9` (AES-256), `hash 10` (SHA-512).
- Déchiffrement + extraction réels → **1 443 fichiers, 11 Mo**.
- `rsync -rcn --delete` (sources + docs) entre l'extraction et l'arbre vivant → **aucune différence**.
- **127/127** fichiers du worktree présents dans l'archive.
- `.git/HEAD`, `schema.prisma`, `.env`, `.env.dev`, les 34 docs, le moteur
  `qualification/` et le test d'intégration dédup : présents.
- `.env` / `.env.dev` inclus, empreintes identiques (ils restent **hors Git**).
- Dossier temporaire de vérification (contenait du clair) supprimé.

⚠️ **Réserve** : archives et passphrases sont sur le **même disque**. Une copie sur
support distinct (HDD / clé USB / gestionnaire de mots de passe) reste à faire
par l'utilisateur.

Restauration (non exécutée) :

```bash
gpg --batch --passphrase-file ~/.config/veille-backup/passphrase-2026-12-07.txt \
    --decrypt ~/backups/veille/worktree-2026-12-07.tar.gz.gpg | tar -xzf - -C /tmp/opencode/restore
```

---

## 7. Assainissement avant publication (dépôt **public**)

| Contrôle | Résultat |
|---|---|
| IP de production du VPS dans `MODIFICATIONS_VEILLEAI.md:113` | ✅ **masquée** en `<IP_VPS_PROD>` (correction isolée, diff vérifié) |
| IP publique dans les 124 fichiers | ✅ aucune autre (seuls `127.0.0.1`, réseau Docker et chemins SVG) |
| Clés privées / préfixes `sk-`, `AIza`, `ghp_`, `AKIA`, `xox*`, `Bearer` | ✅ aucun |
| `password`/`secret`/`token`/`api_key` avec valeur littérale | ✅ aucun |
| `ssh user@`, `root@<ip>`, `scp` | ✅ aucun |
| `SECRET_KEY_SUPER_FORTE` dans les fichiers du checkpoint | ✅ présent uniquement dans `jwt-secret.ts` et son spec, comme **placeholder interdit** (liste de rejet) |
| `backend/README.md` (suivi, **non modifié**) | ⚠️ affiche encore `SECRET_KEY_SUPER_FORTE` comme exemple de `JWT_SECRET` — à corriger dans une mission documentaire séparée |

Aucun `.gitignore` modifié ; `.env`, `.env.dev`, `.env.dev.local` restent ignorés ;
`frontend/.env.development` est suivi mais ne contient aucun secret.

---

## 8. Ce qui n'a **pas** été fait

- Aucun `git add`, commit, push, reset, clean, checkout, stash ou rebase.
- Aucune modification des 124 fichiers de code (seule l'IP de
  `MODIFICATIONS_VEILLEAI.md` a été masquée, sur autorisation).
- Aucune migration, aucun backfill, aucune collecte, aucun appel LLM.
- Aucune action sur la production (`/srv/veille` reste `408b6dc`).

---

## 9. Prochaines étapes et autorisations requises

| Ordre | Opération | État |
|---|---|---|
| 1 | Copie des archives + passphrases sur un support distinct | ⏸ utilisateur |
| 2 | Sauvegarde chiffrée v1 (historique) | ✅ fait |
| 3 | Masquage de l'IP + audit secrets | ✅ fait |
| 4 | Revalidation C1–C8 | ✅ fait |
| 5 | Réconciliation 124 code + 3 docs = 127 | ✅ fait |
| 6 | Archive chiffrée v2 puis **v3 finale** | ✅ fait |
| 7 | Staging explicite des 8 lots | ⏸ autorisation requise |
| 8 | Création des 8 commits | ⏸ autorisation requise |
| 9 | Vérification `tsc` / `jest` / `build` sur le tip | ⏸ |
| 10 | `git push origin main` (C4 + C6 ensemble) | ⏸ autorisation requise |
| 11 | Commit documentaire séparé (3 docs) puis push | ⏸ autorisation requise |

`T-0.7` ne passera à `DONE` qu'après **commits + push vérifiés**.

---

## 10. Décisions prises le 2026-12-07

1. Sauvegarde **chiffrée** (GPG AES-256) plutôt qu'un `tar` en clair avec
   `chmod 600` : `chmod` ne chiffre pas.
2. Découpage **C1–C8** conservé, y compris la cohérence C4/C6, à condition de
   ne jamais déployer un état intermédiaire C4 sans C6.
3. Correction de l'IP **séparée** du staging C8 pour vérifier précisément le diff.
4. Aucun push de code sans autorisation explicite ; la production reste hors
   périmètre.
