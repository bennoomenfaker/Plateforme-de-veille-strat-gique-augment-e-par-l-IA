# Validation humaine des documents REVIEW

Date : 2026-12-16
Périmètre : Chantier A — validation humaine des documents qualifiés `REVIEW` par le moteur automatique.
Aucun déploiement, aucune modification de `.env`/`JWT_SECRET`, aucun commit.

## 1. Principe métier

La qualification automatique et la décision humaine restent deux objets distincts :

| Notion | Où elle est stockée | Modifiable par |
|---|---|---|
| Qualification automatique (`KEEP` / `REVIEW` / `EXCLUDE`) | `DocumentQualification` (append-only, moteur) | Moteur de qualification uniquement (nouvelle ligne + `supersedes_id`) |
| Décision humaine (`APPROVED` / `REJECTED`) | `DocumentQualificationReview` (append-only) | Analyste autorisé (écriture projet) |

Une approbation humaine :
- ne modifie jamais la ligne `DocumentQualification` ;
- porte sur une qualification automatique précise (`qualification_id`) ;
- est historisée (qui, quand, décision, motif) ;
- est idempotente si la même décision est déjà la dernière ;
- peut être suivie d'un refus (nouvelle ligne) ou d'une nouvelle approbation : l'historique complet est conservé.

## 2. Modèle de données (migration additive)

Migration : `backend/prisma/migrations/20261216120000_human_review_qualification/migration.sql`.
Statut local : **appliquée sur la base locale de test/développement uniquement** ; `prisma generate` régénéré. Aucune base de production touchée.

Nouvel enum :
```prisma
enum HumanReviewDecision {
  APPROVED
  REJECTED
}
```

Nouvelle table `DocumentQualificationReview` :
- `id` (uuid)
- `project_id`
- `processed_item_id`
- `qualification_id` (référence la qualification automatique concernée)
- `decision` (`APPROVED` | `REJECTED`)
- `reviewer_user_id`
- `comment` (texte optionnel pour APPROVED, obligatoire pour REJECTED)
- `created_at`

Contraintes et index :
- FK composite `(project_id, processed_item_id)` → `ProcessedItem(project_id, id)` `onDelete: Restrict` ;
- FK `qualification_id` → `DocumentQualification(id)` `onDelete: Restrict` ;
- FK `reviewer_user_id` → `User(id)` `onDelete: Restrict` ;
- index `(project_id, processed_item_id, created_at)`, `(project_id, qualification_id, created_at)`, `(qualification_id)`.

Aucune colonne ajoutée à `DocumentQualification`, aucune donnée existante modifiée. Le `onDelete: Restrict` protège l'historique humain comme il protège déjà l'historique de qualification.

## 3. Règle centrale d'autorisation d'enrichissement

Fonction pure : `backend/src/qualification/qualification-review.policy.ts` → `isEnrichmentEligible`.

| Situation | Enrichissement |
|---|---|
| Dernière qualification automatique `KEEP` | Autorisé |
| `REVIEW` sans décision humaine | Bloqué |
| `REVIEW` approuvé par un utilisateur autorisé sur la qualification courante | Autorisé |
| `REVIEW` refusé (dernière décision humaine `REJECTED`) | Bloqué |
| `EXCLUDE` | Bloqué |
| Qualification absente | Bloqué |

Règles complémentaires :
- l'approbation doit porter sur la **qualification courante** (`qualification_id` = ligne non superseded). Si une re-qualification crée une nouvelle ligne courante, l'ancienne approbation n'autorise plus l'enrichissement ;
- un refus n'est jamais interprété comme une approbation ;
- `EXCLUDE` ne peut pas être approuvé directement : l'API renvoie `409` et demande une re-qualification explicite (`POST /projects/:projectId/processed-items/:processedItemId/qualify`) ;
- la règle est appliquée par la méthode unique `getLatestQualificationDecisions` de `AiEnrichmentService`, utilisée par :
  - `enrichProject`,
  - `enrichPlan`,
  - `retryFailed` (qui passe par `enrichProject`).

Protection contre les lancements simultanés :
- `enrichProject` et `enrichPlan` vérifient qu'aucun job `AiEnrichmentJob` `RUNNING` n'existe pour le projet (ou le plan) avant de créer un job ; sinon `409 Conflict` ;
- l'approbation elle-même ne déclenche pas d'enrichissement automatique : l'analyste lance l'analyse explicitement depuis l'écran de revue ou l'écran d'enrichissement ;
- une double approbation ne crée aucune nouvelle ligne et ne déclenche aucun enrichissement supplémentaire.

## 4. Routes backend

Toutes les routes sont sous `JwtAuthGuard` et vérifient l'accès projet via `OrgAccessService`.

| Méthode | Route | Accès | Rôle |
|---|---|---|---|
| `GET` | `/projects/:projectId/qualifications/review` | lecture projet | File des qualifications automatiques `REVIEW` courantes + état humain (`PENDING`/`APPROVED`/`REJECTED`) + `enrichment_eligible` + infos PDF (nom, pages, extraction) |
| `GET` | `/projects/:projectId/qualifications/review/:qualificationId` | lecture projet | Détail : document, texte extrait, motifs, mots-clés détectés, périmètre projet, hypothèse/question de veille, historique humain complet, état d'éligibilité |
| `POST` | `/projects/:projectId/qualifications/:qualificationId/approve` | écriture projet | Enregistre `APPROVED` (commentaire optionnel) |
| `POST` | `/projects/:projectId/qualifications/:qualificationId/reject` | écriture projet | Enregistre `REJECTED` (motif obligatoire, `400` sinon) |

Décisions d'erreur :
- `400` : décision invalide, commentaire non textuel ou > 2000 caractères, motif manquant pour un refus ;
- `401` : jeton absent/invalide ;
- `403` : projet d'une autre organisation ou rôle en lecture seule ;
- `404` : qualification introuvable ou appartenant à un autre projet ;
- `409` : qualification non courante, décision sur `KEEP`/`EXCLUDE`, ou enrichissement déjà en cours.

Concurrence : la décision est prise dans une transaction avec verrou consultatif PostgreSQL (`pg_advisory_xact_lock`) par `(projectId, processedItemId)` pour éviter deux décisions simultanées sur le même document.

Fichiers :
- `backend/src/qualification/qualification-review.service.ts`
- `backend/src/qualification/qualification-review.dto.ts`
- `backend/src/qualification/qualification-review.policy.ts`
- `backend/src/qualification/qualification.controller.ts` (routes ajoutées)
- `backend/src/qualification/qualification.module.ts` (provider/export)
- `backend/src/ai-enrichment/ai-enrichment.service.ts` (règle centrale + garde job en cours)

## 5. Workflow utilisateur (frontend)

Page : `/projects/:id/review` — `frontend/src/pages/projects/ProjectReviewPage.tsx`.
Liens ajoutés depuis la page Projet et la page Qualification (« Examiner les REVIEW »).

1. La page charge la file `REVIEW` courante (recherche, pagination, compteurs de la page).
2. L'analyste ouvre un document : il voit clairement séparés :
   - **Qualification automatique** : `REVIEW`, score de qualification descriptif, motifs ;
   - **Décision de l'analyste** : statut, auteur, date, motif.
3. Le détail affiche le lien sécurisé du PDF (`/api/uploads/raw-item/:rawItemId/file`), l'extrait, le texte extrait repliable, les mots-clés détectés, le périmètre du projet, l'hypothèse et la question de veille, le résumé éventuel, et l'historique humain.
4. L'analyste saisit un motif puis confirme :
   - « Approuver pour analyse » → `POST .../approve` ; l'état « Approuvé » n'apparaît qu'après la réponse du backend ;
   - « Refuser » → motif obligatoire, confirmation, `POST .../reject`.
5. Après succès, la file, le détail et les compteurs sont rechargés immédiatement.
6. Les boutons de décision sont masqués pour un rôle en lecture seule (et refusés côté backend de toute façon).
7. La section « Enrichissement IA » permet de lancer explicitement `POST /projects/:id/enrich` et affiche l'état du job en cours.

États couverts : chargement, file vide, recherche sans résultat, erreur API avec réessai, accès refusé (message 403), décision en cours, décision confirmée, erreur serveur, enrichissement en cours/terminé/échoué.

Limites :
- l'écran ne modifie jamais la qualification automatique ;
- `EXCLUDE` n'est pas validable sur cet écran ; un message renvoie vers la re-qualification explicite ;
- les alertes et le rapport ne sont pas concernés par cette décision.

## 6. Tests backend

- `backend/src/qualification/__tests__/16-human-review.spec.ts` :
  - règle unitaire : `KEEP`, `REVIEW` sans décision, `REVIEW` approuvé/refusé, ancienne qualification, `EXCLUDE`, absence ;
  - file `REVIEW` + état `PENDING` + champs PDF ;
  - détail (motifs, texte, périmètre, historique) ;
  - refus sans motif → `400` ;
  - approbation → ligne humaine créée, qualification automatique inchangée, éligibilité `true` ;
  - double approbation → idempotente, une seule ligne ;
  - refus après approbation → éligibilité `false`, historique de 2 lignes ;
  - `EXCLUDE` → `409` ;
  - qualification non courante → `409` ;
  - isolation multi-projets → file/détail/décision refusés hors projet ;
  - permissions : lecteur `403`, étranger `403`, propriétaire autorisé.
- `backend/src/ai-enrichment/ai-enrichment.p0.spec.ts` :
  - `REVIEW` non validé bloqué, `REVIEW` approuvé autorisé, `REVIEW` refusé bloqué, approbation d'une ancienne qualification bloquée ;
  - `enrichPlan` : approuvé autorisé, refusé bloqué ;
  - `retryFailed` : respecte la décision humaine ;
  - job `RUNNING` existant → `409`, pas de second job.
- `backend/src/qualification/__tests__/10-api.spec.ts` et `12-http.spec.ts` adaptés au nouveau constructeur/controller.

## 7. Ce qui reste hors périmètre

- Pas de notification e-mail ni de tâche planifiée de relance des documents en attente.
- Pas de délégation ni de quotas de validation par rôle.
- Pas de validation en masse (décision document par document uniquement).
- La réexamen d'un `EXCLUDE` reste la re-qualification explicite existante ; aucune règle automatique nouvelle n'a été inventée.
