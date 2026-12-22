# API CRAAP V1

Contrôleur : `backend/src/qualification/craap/craap.controller.ts`
Préfixe : `projects/:projectId/craap`. Authentification : `JwtAuthGuard`.
L'acteur est `req.user.userId`. Le `projectId` de la route prime : un
`projectId` / `processedItemId` / `craapEvaluationId` de payload incohérent
donne `400`.

## Lecture

| Méthode | Route | Rôle |
|---|---|---|
| GET | `evaluations?page&limit&state&monitoring_type` | liste paginée agrégée des documents évalués (P0.2) |
| GET | `documents/:processedItemId/evaluations` | liste des évaluations |
| GET | `documents/:processedItemId/evaluations/latest` | dernière évaluation |
| GET | `documents/:processedItemId/effective` | état effectif A9 |
| GET | `documents/:processedItemId/signals` | signaux Currency/Relevance |
| GET | `evaluations/:evaluationId` | détail |
| GET | `evaluations/:evaluationId/reviews` | historique des reviews |

Toutes délèguent le RBAC lecture à `CraapService`.

### Liste paginée agrégée (P0.2)

`GET /projects/:projectId/craap/evaluations` renvoie une page de documents
ayant au moins une évaluation CRAAP. Paramètres :

- `page` (défaut 1, min 1) ;
- `limit` (défaut 20, max 100) ;
- `state` : `NO_REVIEWS | VALIDATED | REJECTED | CORRECTED` (sinon `400`) ;
- `monitoring_type` : valeur de l'enum `MonitoringType` (sinon `400`).

Un document du projet a un seul type de veille : un `monitoring_type`
différent de celui du projet renvoie une liste vide (compteurs à 0).

Réponse :

```json
{
  "data": [
    {
      "id": "uuid-document",
      "title": "…|null",
      "source_name": "…|null",
      "published_at": "ISO|null",
      "monitoring_type": "TECHNOLOGICAL",
      "evaluation_id": "uuid-derniere-evaluation",
      "evaluated_at": "ISO",
      "effective_state": "NO_REVIEWS|VALIDATED|REJECTED|CORRECTED"
    }
  ],
  "total": 12,
  "page": 1,
  "limit": 20,
  "totalPages": 1,
  "counts": { "NO_REVIEWS": 8, "VALIDATED": 3, "REJECTED": 1, "CORRECTED": 0 },
  "project_name": "…",
  "monitoring_type": "TECHNOLOGICAL"
}
```

- Tri : dernière évaluation la plus récente (`evaluated_at DESC`), puis
  `evaluation_id DESC`.
- `effective_state` : action de la dernière review du document, sinon
  `NO_REVIEWS` (champ `state` de A9/C2). La résolution complète de la chaîne
  reste dans `GET .../effective`.
- `counts` : nombre de documents évalués par état, sur tout le projet, avant
  le filtre `state`. `total` : nombre de documents correspondant au filtre
  `state`.
- `totalPages = ceil(total / limit)` (0 si `total = 0`).
- Pagination et tri sont exécutés par PostgreSQL (`LIMIT`/`OFFSET`, `DISTINCT ON`).
- Aucun changement des routes existantes : `documents/:processedItemId/...`,
  `evaluations/:evaluationId`, les reviews et l'écriture sont inchangés.

## Écriture

| Méthode | Route | Permission |
|---|---|---|
| POST | `documents/:processedItemId/evaluations` | écriture projet (EQUIPE_VEILLE incluse) |
| POST | `evaluations/:evaluationId/reviews` | PROPRIETAIRE ou MANAGER |

Aucune route PATCH/DELETE : historique append-only.

## Contrat d'entrée — évaluation

```json
{
  "qualificationId": "uuid|null",
  "rulesetVersion": "craap-deterministic-v1",
  "currency":   { "status": "...", "score": 0, "rationale": "...", "origin": "RULE", "anchors": [] },
  "relevance":  { "...": "..." },
  "authority":  { "...": "..." },
  "accuracy":   { "...": "..." },
  "purpose":    { "...": "..." },
  "unknowns": [],
  "limitations": []
}
```

Refusés en entrée (`400`) : `origin`, `inputFingerprint`, `configSnapshot`,
`createdByUserId`, `reviewerUserId`, tout autre champ inconnu.
`relevance.status = KNOWN` exige `qualificationId` (C4).

## Contrat d'entrée — review

```json
{
  "action": "VALIDATED | REJECTED | CORRECTED",
  "comment": "texte (obligatoire si REJECTED)",
  "idempotencyKey": "8 à 200 caractères [A-Za-z0-9._:-]",
  "correctedEvaluation": { "...": "uniquement pour CORRECTED" }
}
```

`correctedEvaluation` est normalisé en `HUMAN_CORRECTION` par le serveur.

## Réponses et erreurs

- `200` / `201` : lecture et écriture (retour `{ created, evaluation|review }`).
- `400` : payload invalide, champ serveur fourni, C4 violée, identifiant non UUID.
- `401` : acteur non authentifié.
- `403` : RBAC insuffisant.
- `404` : document, évaluation ou qualification hors périmètre.
- `409` : qualification remplacée (C1), évaluation déjà remplacée (A9),
  conflit d'idempotence (même empreinte ou même clé, payload différent).

## Consommation côté frontend

`frontend/src/services/craapService.ts` appelle ces routes via le client
`api.ts` (cookies `HttpOnly` + en-tête CSRF pour les écritures). Aucune route
n'est inventée et l'acteur vient du JWT.

Correspondance utilisée :

| Écran | Routes |
|---|---|
| Liste CRAAP d'un projet | `evaluations?page&limit&state&monitoring_type` (1 requête par page, P0.2) |
| Détail d'une évaluation | `evaluations/:evaluationId` puis `documents/:processedItemId/evaluations` + `effective` |
| Formulaire humain | `POST evaluations/:evaluationId/reviews` |
| D18 (qualification actuelle) | route existante `processed-items/:id/qualification` |

Le mapper `frontend/src/services/craapMapper.ts` convertit les propriétés
snake_case (Prisma) en camelCase. Un champ obligatoire absent lève une erreur
explicite ; `null`, `UNKNOWN` et `NOT_APPLICABLE` sont conservés.

## Lecture d'état effectif

`GET .../effective` retourne `state`, `reviews`, `latestReview`,
`effectiveEvaluationId`, `effectiveEvaluation`, `originEvaluationId`,
`correctedEvaluationId`, plus `resolutionIssue` (`CYCLE |
INVALID_REFERENCE | null`), `resolutionDetail` (`MISSING | OUT_OF_SCOPE |
BAD_ORIGIN | null`) et `supersededEdges` si des arêtes ont été écartées.

Aucune réponse ne contient de score CRAAP global.
