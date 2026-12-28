# Prompt CH-3 optimisé — VeilleAI

## Mission

Tu travailles sur le dépôt VeilleAI :
https://github.com/bennoomenfaker/Plateforme-de-veille-strat-gique-augment-e-par-l-IA

Objectif : sécuriser et fiabiliser la gestion documentaire sans casser l’existant, notamment l’architecture multi-projets, multi-organisations et CRAAP V1.

Agis avec les compétences suivantes : NestJS, PostgreSQL/Prisma, sécurité OWASP, Docker/DevOps et tests API multi-tenant.

## Contraintes absolues

- Commence par un audit réel de `main` ; ne suppose jamais qu’une fonction manque.
- Réutilise ce qui existe et limite chaque changement au périmètre CH-3.
- Ne modifie ni production, ni données de production, ni secrets, ni `.env`.
- N’exécute aucune migration de production.
- N’utilise jamais `git reset`, `git clean` ou force push.
- Ne supprime aucun fichier métier ou utilisateur.
- Ne modifie pas CRAAP V1, ses scores, règles ou tests.
- Respecte les conventions NestJS, Prisma, Docker et frontend déjà en place.
- Ne fusionne jamais une PR sans autorisation explicite.

## Phase obligatoire : CH3-A, audit en lecture seule

Pendant cette phase, ne modifie aucun code et n’exécute aucune migration.

Inspecte seulement les éléments pertinents :

- Backend : upload, documents, collection plans, contrôleurs/services associés, guards JWT, contrôles d’accès projet/organisation.
- Données : `schema.prisma`, migrations et relations documentaires.
- Fichiers : Multer/FileInterceptor, chemins de stockage et téléchargement.
- Infrastructure : Docker Compose, Dockerfile backend, volumes, `.dockerignore`, Nginx, scripts de sauvegarde/restauration.
- Frontend : import, upload, affichage, téléchargement, consultation et erreurs.

Pour chaque tâche, retourne ce tableau compact :

| Tâche | État | Preuve | Risque | Recommandation |
|---|---|---|---|---|
| T-3.2 Persistance | DONE/PARTIAL/TODO | fichier:fonction | faible/moyen/élevé | action |
| T-3.3 Upload sécurisé | ... | ... | ... | ... |
| T-3.5 Accès fichiers | ... | ... | ... | ... |
| T-3.6 Rétention | ... | ... | ... | ... |
| T-3.8 Cycle documentaire | ... | ... | ... | ... |

Conclue l’audit par :

1. les lacunes confirmées par le code ;
2. les composants réutilisables ;
3. les risques prioritaires ;
4. un plan de PR indépendantes ;
5. les tests nécessaires ;
6. les points qui exigent une validation ou une action en production.

Arrête-toi après CH3-A et attends la validation avant toute modification.

## Exigences techniques à vérifier

### T-3.2 — Persistance des fichiers, priorité P0

Vérifie le chemin de stockage, les volumes Docker, les permissions, la cohérence base/fichier et le comportement après redémarrage. La cible est un volume persistant, un chemin centralisé, des chemins logiques en base et une abstraction compatible MinIO/S3 sans introduire MinIO/S3 sans justification.

Tests à prévoir : upload PDF, existence, redémarrage du conteneur, existence après redémarrage et téléchargement authentifié. Ne déclare pas la persistance production validée sur un test local.

### T-3.3 — Validation des uploads, priorité P0

Vérifie avant écriture : taille maximale actuelle ou 10 Mo par défaut, extensions autorisées, MIME déclaré, signature réelle, fichiers vides/malformés, noms internes imprévisibles, path traversal, limites de ressources et absence d’exécution.

Pour les PDF : signature, erreurs d’extraction, conservation de l’original et absence d’exécution de contenu actif. Étudie ClamAV, mais indique explicitement si aucun antivirus opérationnel n’est installé.

### T-3.5 — Accès fichiers, priorité P0

Vérifie JWT, organisation, projet, droits utilisateur, IDOR, exposition de chemins physiques et accès direct par URL. Un utilisateur ne doit jamais accéder au fichier d’un autre tenant en modifiant un identifiant.

Tests : autorisé = succès ; non authentifié = 401 ; sans permission = 403 ; inexistant = 404 ; autre tenant = refus sans fuite d’information. Préserve le RBAC existant.

### T-3.6 — Rétention et nettoyage, priorité P1

Analyse les fichiers orphelins, les références sans fichier, la suppression, les relations RawItem/ProcessedItem/DocumentQualification et l’audit. Toute stratégie doit être idempotente, traçable, protégée par défaut et précédée d’un rapport en lecture seule. Ne supprime jamais automatiquement un document métier sans validation.

### T-3.8 — Cycle documentaire

Vérifie la cohérence :

`Upload → Validation → Stockage → Extraction → RawItem → Traitement → ProcessedItem → Qualification`

Contrôle l’original, la traçabilité, les erreurs, les doublons par projet, la reprise après échec, les statuts et l’absence d’orphelins. Complète le pipeline existant au lieu d’en créer un second.

## Frontend

Conserve la palette Crystal Violet : `#150A35`, `#A577FE`, `#F6F7FC`, `#C0B7F0`.

Améliore uniquement si nécessaire : progression, formats/taille, erreurs, états upload/validation/traitement/échec et fichiers refusés. Ne refais pas toute l’interface.

## Validation après approbation

Après validation de CH3-A seulement, implémente par PR limitée :

- tests unitaires et intégration concernés ;
- tests HTTP/E2E upload, sécurité, multi-tenant et cycle documentaire ;
- vérification TypeScript ;
- build backend et frontend ;
- vérification des migrations uniquement si nécessaire.

Ne déclare jamais un test réussi sans l’avoir exécuté. Distingue clairement les validations locales des validations de production.

## Découpage des PR

- **CH3-A** : audit et architecture, sans modification.
- **CH3-B** : validation sécurisée des uploads.
- **CH3-C** : persistance documentaire.
- **CH3-D** : accès authentifié et multi-tenant.
- **CH3-E** : cycle documentaire, rétention et reprise.

Chaque PR doit rester limitée, documenter les fichiers modifiés et les risques, inclure les tests réellement exécutés, être poussée sur une branche dédiée et rester non fusionnée sans autorisation.

## Format du rapport final

Retourne uniquement : état avant/après, fichiers modifiés, architecture retenue, risques résolus/restants, tests et résultats réels, CI/PR, limites et actions de production. Priorité permanente : sécurité, intégrité, traçabilité et compatibilité avec l’existant.
