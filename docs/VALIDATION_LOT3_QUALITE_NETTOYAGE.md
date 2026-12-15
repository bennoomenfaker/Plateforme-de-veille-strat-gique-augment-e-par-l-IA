# Validation Lot 3 — qualité, nettoyage et traçabilité

> **Date** : 2026-12-15
> **Portée locale uniquement.** Aucune migration, aucune dépendance, aucun
> commit/push, aucun déploiement, aucun accès production.
> Les fichiers préexistants non suivis/modifiés n'ont pas été modifiés.

## 1. Changements validés

- **Dates de publication** : normalisation UTC et `null` si absente/invalide
  dans RSS, WEB, routeur, PDF, API et `RawItem`. Métadonnée
  `published_date = { raw, status, version: 'lot3-v1' }`.
- **Filtre de collecte** : comparaison insensible à la casse et aux accents,
  limites de mots par défaut, alias, mode `CONTAINS`, prise en charge des
  groupes `ProjectKeyword` (`REQUIRED` / `CONTEXT` / `EXCLUDED`).
- **Nettoyage traçable** : `metadata.transformation` avec version et compteurs
  avant/après ; contenu brut conservé dans `RawItem.content_raw` ; frontières de
  paragraphes et offsets préservés.
- **Détection de langue** : `fr` / `en` / `ar` / `und`, avec confiance, scores
  et version dans `metadata.language_detection`.
- **Non-régression** : `content_quality`, `advertisement`, `near_duplicate`,
  index de paragraphes, qualification `KEEP / REVIEW / EXCLUDE` inchangés.

## 2. Preuves exécutées

| Vérification | Commande / périmètre | Résultat |
|---|---|---|
| TypeScript backend | `npx tsc --noEmit -p tsconfig.json` | PASS |
| Build backend | `npm run build` (`nest build`) | PASS |
| TypeScript frontend | `npx tsc -b --noEmit` | PASS |
| Lot 3 + non-régression locale | 10 suites / 77 tests (dates, filtre, manager, langue, nettoyage, processing, qualité, bruit) | **77 PASS** |
| Non-régression traitement/qualification/dédup | 8 suites / 54 tests (publicité, quasi-doublons, paragraphes, PDF, qualification, module Nest, bruit controller, dédoublonnage) | **54 PASS** |
| Intégration PostgreSQL réel + MinIO réel | 3 suites / 16 tests (`processing-cycle`, `processing-qualification`, `noise` intégration) | **16 PASS** |
| Pipeline PDF réel | 2 suites / 8 tests (`pipeline-pdf.integration`, `collection-pdf-extraction`) avec MinIO/DB réels et réseau de collecte simulé | **8 PASS** |

Le test de câblage Nest (`processing-module.spec.ts`) a dépassé 5 s lors d'une
exécution groupée, puis a réussi seul puis dans le groupe avec
`--testTimeout=20000` (3,5 s de compilation). Aucun échec fonctionnel.

## 3. Points non testés

- Aucun test sur les sources réseau réelles (RSS/WEB/API externes) : les
  connecteurs sont couverts par les tests unitaires et les intégrations avec
  réseau simulé.
- Aucun test de production.
- Aucune reprise rétroactive des `ProcessedItem` déjà présents.

## 4. Conclusion

Le Lot 3 est implémenté et validé localement. Les règles métier de qualification
restent identiques. Aucun commit n'a été créé ; le commit reste à faire sur
demande explicite.
