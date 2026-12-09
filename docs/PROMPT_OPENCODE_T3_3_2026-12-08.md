# Prompt de reprise — OpenCode · T-3.3 (dette upload)

> **Usage** : copier tout ce qui suit dans OpenCode.
> **Créé le** : 2026-12-08. **Périmètre** : local uniquement, aucune production.

---

Tu interviens sur VeilleAI dans `/home/himawari/workSpace/veille`.

## 0. Ce qui a déjà été fait — ne pas refaire

La sécurité locale est **close** (`DONE_LOCAL`). Ne relance pas les tests de
sauvegarde : ils sont prouvés et documentés.

- `docs/CLOTURE_SECURITE_LOCALE_REPRISE_FONCTIONNELLE_2026-12-08.md` — rapport de
  clôture, état de la roadmap, séquence fonctionnelle proposée.
- `docs/RAPPORT_TEST_T0_6_SAUVEGARDE_RESTAURATION_2026-12-08.md` — preuve locale
  T-0.6 (dump chiffré, restauration jetable validée).
- `docs/ETAT_AVANCEMENT_VEILLEAI.md` — **seule source de vérité des statuts**,
  mis à jour le 2026-12-08 : **84 tâches = 17 `DONE` / 25 `PARTIAL` /
  0 `IN PROGRESS` / 40 `TODO` / 2 `BLOCKED`**.
- `docs/ROADMAP_GLOBALE_VEILLEAI.md` — plan, tâches `CH-x` / `T-x.y`, notes datées.

État du dépôt : `HEAD = 75d13ce` (1 commit local non poussé), `origin/main =
28acd21`. Worktree : **5 docs suivis modifiés + 13 chemins non suivis**
(9 docs + `scripts/backup/`). **Aucune modification de code, aucun commit.**

## 1. Règles absolues

- Travail **local uniquement**. Aucun SSH/VPS, aucune base de production, aucune
  migration, aucun déploiement.
- **Aucun commit, aucun push** sans autorisation explicite.
- Préserver toutes les modifications locales existantes ; ne rien supprimer ni
  écraser.
- Ne pas déclarer `DONE` sans preuve vérifiable ; mettre à jour
  `ETAT_AVANCEMENT_VEILLEAI.md` avant/pendant/après.
- Ne pas toucher `T-5.7`, `T-0.3`, `T-0.9` : hors périmètre de cette tâche.

## 2. Tâche autorisée : `T-3.3` — validation MIME / taille / type réel

### Constat vérifié

| Fait | Fichier / ligne |
|---|---|
| `FileInterceptor('file')` **sans** `limits` ni `fileFilter` | `backend/src/upload/upload.controller.ts:24` |
| Aucun contrôle serveur de taille ou de type | contrôleur + `backend/src/upload/upload.service.ts` |
| `file.path`, `file.size`, `file.mimetype` enregistrés tels quels dans les métadonnées | `upload.service.ts:84-92`, `:101` |
| `/uploads/*` servi en statique **sans authentification** | `backend/src/main.ts:10` (`useStaticAssets`) |
| Statut roadmap | `T-3.3` ⬜ `TODO`, priorité P1, dette `NEW-3` |

`file.mimetype` vient du **client** : il est falsifiable. Un filtre sur le seul
`mimetype` ne constitue pas une validation de type réel.

### Périmètre demandé

1. **Limite de taille** : 10 Mo par fichier, 1 seul fichier. Refus explicite
   (413 ou 400 avec message clair), pas de `500`.
2. **Filtre déclaratif** : `application/pdf` + extension `.pdf` ; rejet des
   autres types avant écriture disque.
3. **Contrôle du type réel** : vérifier la signature `%PDF-` dans les premiers
   octets du fichier reçu. Si ce n'est pas un PDF → supprimer le fichier déjà
   écrit et renvoyer 400. Ne jamais laisser un fichier invalide sur disque ni une
   ligne `RawItem` orpheline.
4. **Cohérence transactionnelle** : si le contrôle échoue après écriture, le
   fichier est supprimé et aucune entrée n'est créée.
5. **Traçabilité** : conserver `size`, `mimetype` déclaré et le type réellement
   détecté dans les métadonnées.
6. **Tests** : upload PDF valide accepté ; fichier > 10 Mo refusé ; `.pdf`
   contenant autre chose refusé (signature absente) ; fichier texte renommé
   `.pdf` refusé ; aucun fichier résiduel dans `uploads/` après un refus ;
   non-régression de l'extraction et de la déduplication projet.

### Hors périmètre — ne pas faire maintenant

- Ne **pas** supprimer le service statique `/uploads` ni implémenter
  l'authentification des fichiers : c'est `T-3.5`, tâche distincte.
- Ne **pas** monter de volume ni toucher au stockage de production : `T-0.9` est
  `BLOCKED`.
- Ne **pas** ajouter de scan antivirus ni d'OCR (`T-3.7`).
- Aucune migration Prisma.

### Critères de sortie

- [ ] Un upload de plus de 10 Mo est refusé proprement, sans fichier résiduel.
- [ ] Un faux PDF (signature absente) est refusé, sans entrée en base.
- [ ] Un PDF valide passe et son extraction fonctionne comme avant.
- [ ] `npx tsc --noEmit` = 0 erreur ; `npx jest --runInBand` reste vert
      (référence : 21 suites / 100 tests).
- [ ] Preuve et fichiers touchés inscrits dans `ETAT_AVANCEMENT_VEILLEAI.md`
      (`T-3.3` → `DONE` ou `PARTIAL` si le contrôle réel n'est que partiel).
- [ ] `T-3.5` reste `TODO` et n'est pas absorbée.

## 3. Livrable attendu

Un compte rendu court : fichiers modifiés, tests ajoutés, commandes exécutées et
résultats réels, points non couverts. Puis arrêt — aucune action de production,
aucun commit, aucun push.
