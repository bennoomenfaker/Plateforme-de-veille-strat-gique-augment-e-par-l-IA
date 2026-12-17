# Mission OpenCode — Audit E2E du workflow documentaire VeilleAI

Date : 2026-12-16
Objet : audit end-to-end réel du parcours `Upload → Extraction → Qualification → REVIEW → Approbation → Enrichissement → Preuves`.
Type : audit et démonstration uniquement. **Aucune modification d'architecture, aucun Lot 4a.**

## 1. Règles absolues

- Travail local uniquement.
- Aucun déploiement, aucune connexion SSH, aucune modification de production.
- Ne jamais modifier `backend/.env`, `.env.dev`, `.env` ou `JWT_SECRET`.
- Ne jamais afficher ni journaliser de secret.
- Aucun commit, aucun push, aucune réinitialisation Git.
- Préserver tous les changements locaux existants, même non commités.
- Aucun `DROP`, `TRUNCATE`, suppression massive ou backfill.
- Ne pas supprimer les données historiques.
- Ne pas modifier le schéma Prisma ni créer de migration.
- Ne pas commencer le Lot 4a.
- Réutiliser l'existant (services, routes, composants, tests). Toute correction doit être minimale et justifiée par un échec réel du parcours E2E.
- Si un blocage empêche le parcours (règle métier, donnée, configuration), le documenter précisément sans inventer de contournement.

## 2. Contexte technique

- Backend : NestJS + TypeScript + Prisma + PostgreSQL (`veille-db-1`).
- Frontend : React + Vite + TypeScript.
- Auth : JWT en cookies `HttpOnly` + CSRF `va_csrf`.
- PDF : upload puis extraction, traitement (`ProcessedItem`), qualification automatique (`DocumentQualification`), validation humaine (`DocumentQualificationReview`).
- Enrichissement : Mistral → Groq → Ollama ; preuves vérifiées et QCV.
- Playwright est déjà présent côté backend (`backend/node_modules/playwright`). Ne pas installer de nouvelle infrastructure lourde sans justification.
- La validation humaine REVIEW vient d'être livrée :
  - `GET /projects/:projectId/qualifications/review`
  - `GET /projects/:projectId/qualifications/review/:qualificationId`
  - `POST /projects/:projectId/qualifications/:qualificationId/approve`
  - `POST /projects/:projectId/qualifications/:qualificationId/reject`

## 3. Documents de référence à lire avant de commencer

- `docs/VALIDATION_HUMAINE_REVIEW.md`
- `docs/AUDIT_FRONTEND_FONCTIONNEL_VEILLEAI.md`
- `docs/FRONTEND_IMPLEMENTATION_REPORT.md`
- `docs/ROADMAP_FRONTEND_VEILLEAI.md`
- `docs/P0_IMPLEMENTATION_REPORT.md`
- `docs/P0_AUDIT_CODE_REEL.md`
- `docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md`

## 4. Objectif unique

Démontrer le parcours utilisateur réel avec un **PDF de test** :

1. Créer ou réutiliser un projet de test local avec une configuration de qualification qui produit un `REVIEW` (par exemple mot-clé `CONTEXT` sans `REQUIRED`, ou configuration adaptée dans un projet dédié).
2. Se connecter avec un utilisateur autorisé dans le navigateur.
3. Importer le PDF via l'interface (page du plan de collecte, onglet Upload).
4. Vérifier le statut d'extraction (texte extrait ou motif lisible si échec).
5. Lancer le traitement puis vérifier la qualification automatique.
6. Vérifier que le document `REVIEW` apparaît dans `/projects/:id/review`.
7. Ouvrir le détail : PDF consultable, motifs, texte, mots-clés, périmètre, historique.
8. Approuver avec un motif, vérifier que l'état passe à « Approuvé » uniquement après réponse backend.
9. Lancer l'enrichissement IA explicitement.
10. Vérifier que le document approuvé est traité par l'enrichissement (ou documenter un échec LLM externe comme tel).
11. Vérifier l'apparition des preuves et du statut QCV associés si le LLM produit des citations valides.
12. Créer ou utiliser un second document `REVIEW`, le refuser avec un motif, lancer l'enrichissement et vérifier qu'il reste ignoré/bloqué.
13. Vérifier qu'un document `EXCLUDE` reste bloqué.
14. Vérifier un rôle `LECTEUR` (boutons masqués + refus backend) et l'isolation avec un utilisateur d'un autre projet (403).
15. Créer ou utiliser un `KEEP` et vérifier qu'il s'enrichit sans décision humaine.

## 5. Exigences de preuve

Pour chaque étape, consigner des preuves vérifiables :

- capture d'écran ou sortie de requête HTTP réelle (statut, corps pertinent sans secret) ;
- identifiants réels des lignes créées (projet, raw item, processed item, qualification, review, job, enriched item, preuves) ;
- état avant/après pour approbation et refus ;
- vérification que la décision automatique `DocumentQualification.decision` reste `REVIEW` après approbation ;
- vérification que `DocumentQualificationReview` contient l'historique humain ;
- preuve qu'un `REVIEW` refusé ou un `EXCLUDE` n'a pas produit d'`EnrichedItem`.

Distinguer clairement :
- ce qui a réellement été observé dans le navigateur ;
- ce qui a été vérifié par API/base ;
- ce qui n'a pas pu être vérifié (ex. LLM externe indisponible).

## 6. Vérifications techniques complémentaires

- Vérifier que le frontend et le backend démarrent correctement (logs).
- Vérifier les routes `/api/...` et le proxy Vite.
- Vérifier qu'aucune erreur console navigateur bloquante n'apparaît sur le parcours.
- Vérifier que les états loading/error/empty s'affichent correctement.
- Ne pas utiliser de données simulées pour prétendre qu'un parcours fonctionne.

## 7. Livrable attendu

Créer `docs/AUDIT_E2E_WORKFLOW_DOCUMENTAIRE_2026-12-16.md` contenant :

1. Environnement et prérequis (projet de test, utilisateur, PDF de test, configuration).
2. Scénario exact exécuté étape par étape.
3. Résultat réel de chaque étape : `PASS`, `FAIL`, `BLOQUÉ`, `NON VÉRIFIABLE`.
4. Preuves (identifiants, captures, extraits de réponses, requêtes).
5. Anomalies détectées, avec gravité et fichier/route concernés.
6. Éventuelles corrections minimales appliquées (uniquement si nécessaires au parcours), avec tests rejoués.
7. Limites de l'audit.
8. Confirmation finale : aucun commit/push/déploiement, aucun changement de `.env`, aucune migration, Lot 4a non commencé.

## 8. Rapport final dans le chat

Fournir :

- Résultat global du parcours (`PASS` / `FAIL` / `BLOQUÉ`).
- Tableau des étapes avec statut et preuve clé.
- Liste des anomalies.
- Ce qui n'a pas pu être testé et pourquoi.
- État Git final et confirmation qu'aucun commit/push n'a été effectué.
