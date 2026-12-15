# Audit Lot 3 — qualité, nettoyage et traçabilité

> **Date** : 2026-12-15
> **Périmètre** : collecte, dates de publication, mots-clés, nettoyage, langue et
> métadonnées de `ProcessedItem`.
> **Contraintes** : aucune migration, aucune nouvelle dépendance, aucun changement
> des règles `KEEP / REVIEW / EXCLUDE`, aucun accès production.

## 1. Constat avant Lot 3

| Sujet | Constat dans le code existant | Risque |
|---|---|---|
| Date RSS | `rss.service.ts` : `new Date()` si `pubDate` absent | date de collecte présentée comme date de publication |
| Date WEB / routeur | `web.service.ts`, `source-router.service.ts` : `extractPublishedAt(html) ?? new Date()` | même risque ; date invalide possible |
| Date PDF | `pdf-scraper.service.ts` : `publishedAt: new Date()` | tous les PDF datés au jour de collecte |
| Source API | `collection.manager.ts` : `new Date(item.publishedAt)` ou date courante | date inventée ou invalide |
| Stockage `RawItem` | `collection.manager.ts` : `item.publishedAt || new Date()` | même risque au dernier moment |
| Filtre de collecte | `keyword.filter.ts` : `.toLowerCase().includes()` | faux positifs de sous-chaîne, accents non gérés, pas de groupes projet |
| Groupes projet | `ProjectKeyword` non chargé dans `runCollectionPlan` | `REQUIRED/CONTEXT/EXCLUDED` non alignés avec la collecte |
| Nettoyage | logique privée dans `ProcessingService` | pas de version ni de compteurs avant/après |
| Langue | heuristique privée sans score ni version | résultat non traçable, seuils implicites |
| Legacy `RawData` | `RawData.publishedAt` est non nul dans le schéma | un fallback reste nécessaire sans migration |

## 2. Décisions retenues

1. **Dates** : une date réelle est normalisée en UTC. Une date absente ou invalide
   devient `null` dans `RawItem.published_at`. La valeur brute, le statut
   (`ok` / `missing` / `invalid`) et la version sont stockés dans
   `RawItem.metadata.published_date`.
2. **Exception legacy documentée** : `CollectionManager.startCollection` écrit
   encore dans `RawData` dont `publishedAt` est obligatoire dans le schéma. Ce
   fallback historique est limité à cette table et tracé dans
   `metadata.published_date`. Le pipeline `RawItem` n'invente aucune date.
3. **Langue** : module pur et déterministe `backend/src/processing/language.ts`
   (`lot3-v1`), sans dépendance. Il détecte `fr`, `en`, `ar` et retourne `und`
   pour les textes vides, trop courts, ambigus ou mélangés. Le résultat complet
   (`language`, `confidence`, `scores`, `version`) est stocké dans
   `ProcessedItem.metadata.language_detection`.
4. **Nettoyage** : module `backend/src/processing/cleaning.ts` (`lot3-v1`). Le
   comportement T-5.10 est conservé ; les compteurs `input_chars`,
   `cleaned_chars`, `removed_chars`, `blocks`, `input_kind`, `effective_chars`,
   `stored_chars` et `truncated` sont stockés dans
   `ProcessedItem.metadata.transformation`. `RawItem.content_raw` reste intact.
5. **Mots-clés de collecte** : `KeywordFilter` utilise la normalisation partagée
   (`normalizeForComparison` avec suppression des accents), des limites de mots
   par défaut, et accepte `phrase`, `alias`, `matchMode`. `runCollectionPlan`
   charge les `ProjectKeyword` actifs du projet : `REQUIRED` et `CONTEXT`
   rejoignent les termes inclus, `EXCLUDED` rejoint les termes exclus. Les
   mots-clés de plan et le contexte historique restent pris en compte.
6. **Non-régression** : `content_quality`, `advertisement`, `near_duplicate`,
   l'index de paragraphes, la qualification et la décision
   `KEEP / REVIEW / EXCLUDE` ne changent pas. Le chemin `EMPTY` conserve
   `metadata = null`.
7. **Architecture future** : les modules de date, langue et nettoyage sont purs
   (entrée texte/date, sortie structurée et versionnée), sans accès base ni
   réseau. Ils peuvent être appelés par un futur moteur d'analyse sans coupler
   celui-ci à NestJS.

## 3. Fichiers touchés

- Nouveaux : `backend/src/collection-engine/published-date.ts`,
  `backend/src/processing/language.ts`, `backend/src/processing/cleaning.ts`.
- Modifiés : `collection.manager.ts`, `connectors/html-extract.ts`,
  `connectors/rss.service.ts`, `connectors/web.service.ts`,
  `connectors/source-router.service.ts`, `connectors/pdf-scraper.service.ts`,
  `filters/keyword.filter.ts`, `processing.service.ts`.
- Tests ajoutés : `published-date.spec.ts`, `keyword.filter.spec.ts`,
  `collection-quality-lot3.spec.ts`, `language-lot3.spec.ts`,
  `cleaning-lot3.spec.ts`, `processing-quality-lot3.spec.ts`.
- Aucun changement de schéma Prisma, aucune migration, aucune dépendance.

## 4. Limites connues

- La détection de langue est heuristique : elle privilégie la prudence (`und`)
  plutôt qu'une fausse certitude.
- Le filtrage de collecte reste un filtrage par présence de mots-clés ; il ne
  remplace pas la qualification sémantique.
- Les documents déjà traités avant le Lot 3 ne possèdent pas encore
  `metadata.transformation` ni `metadata.language_detection` ; aucune reprise
  rétroactive n'a été effectuée.
- La production n'a pas été testée.
