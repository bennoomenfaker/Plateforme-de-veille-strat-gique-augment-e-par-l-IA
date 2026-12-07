# Revue — Déduplication multi-projets / multi-tenant

Ce dossier contient le diff **limité à la mission de déduplication**. Le
worktree `main` contient d'autres chantiers non commités (qualification P3,
source-registry, evidence, etc.) : ils ne sont pas inclus ici.

| Fichier | Portée |
|---|---|
| `dedup-schema.patch` | Uniquement le modèle `RawItem` (le reste de `schema.prisma` est modifié par d'autres chantiers) |
| `dedup-services.patch` | `upload.service.ts`, `collection-engine/collection.manager.ts`, `etl/etl.service.ts` |
| `dedup-new-files.patch` | Migration SQL + 2 fichiers de tests (non suivis par git) |

## Lire le diff

```bash
cd /home/himawari/workSpace/veille
less docs/review/dedup-schema.patch
less docs/review/dedup-services.patch
less docs/review/dedup-new-files.patch
```

## Appliquer le diff sur une copie propre (si besoin)

Les fichiers *suivis* s'appliquent avec :

```bash
git apply --check docs/review/dedup-schema.patch   # contexte partiel : vérifier
git apply --check docs/review/dedup-services.patch
```

`dedup-schema.patch` porte des en-têtes `(RawItem)` : c'est un extrait de
modèle, pas un patch applicable tel quel. `dedup-new-files.patch` est fourni
pour lecture (fichiers entiers), pas pour `git apply`.

## Rappel de statut

- Migration **préparée**, appliquée uniquement à la base locale (`veille-db-1`).
- **Aucune** migration en production, **aucune** collecte relancée,
  **aucun** commit / push / déploiement.
- Rapport complet : `docs/IMPLEMENTATION_DEDUPLICATION_MULTI_TENANT.md`.
