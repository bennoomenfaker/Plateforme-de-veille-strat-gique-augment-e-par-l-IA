# P3.2 — Backfill des mots-clés de projet (rapport d'exécution)

> **Date** : 2026-12-04  
> **Périmètre** : P3.2 uniquement, base **locale** `veille_db` (conteneur `veille-db-1`, port hôte 5434, PostgreSQL 15.18).  
> **Hors périmètre** : P3.3/P3.4, `RawItem.hash`, services de collecte/upload, endpoints, schéma P3.1, production, commit/push.  
> **Statut** : exécuté et vérifié. Aucune donnée métier hors `ProjectKeyword` modifiée.

## 1. Vérifications préalables

| Contrôle | Résultat |
|---|---|
| Base cible | `veille_db` / `eya` / `veille-db-1` / `localhost:5434` / PostgreSQL 15.18 |
| P3.1 appliquée | oui — `20261204170000_p3_qualification_schema` terminée |
| Tables/schéma conformes | oui — `ProjectKeyword` conforme au schéma Prisma |
| Sauvegarde préalable | `/tmp/opencode/veille_db_pre_p3_2_20261204_171723.sql` (382 Ko, non vide) |
| SHA-256 sauvegarde | `2ebdde66dffe28fe527ecd150abd9d86ee68dc10ea2f4fb55718c20399faed1c` |
| `Project.keywords` examinés | 1 projet, 6 mots-clés : `tourisme`, `hôtellerie`, `voyage`, `Tunisie`, `Algérie`, `France` |
| `ProjectKeyword` avant | 0 ligne (0 `MANUAL`, 0 `BACKFILL`) |

## 2. Règle de normalisation (existante, non inventée)

La normalisation reprend **exactement** `normalizeForMatch` de `backend/src/ai-enrichment/ai-enrichment.service.ts` :

1. apostrophes courbes `’ ‘` → `'` ;
2. guillemets courbes `“ ”` → `"` ;
3. espaces multiples compactés en un espace ;
4. `trim` ;
5. minuscules.

Aucun retrait de diacritiques (`hôtellerie` reste `hôtellerie`, `Algérie` reste `algérie`). Aucune nouvelle règle introduite.

## 3. Script

- **Fichier** : `backend/scripts/backfill-project-keywords.js`
- **Lecture** : `Project.keywords` uniquement.
- **Cible** : `ProjectKeyword` avec `group=CONTEXT`, `source=BACKFILL`, `weight=1`, `language=und`, `aliases=[]`, `match_mode=WORD`, `is_active=true`.
- **Idempotence** : vérifie l'existence par clé unique `(project_id, normalized_phrase, group, language)` + déduplication dans le lot.
- **Protections** : ignore les entrées `MANUAL` (jamais écrasées), ignore les doublons, aucune suppression, aucune écriture dans `Project`.
- **Modes** : dry-run par défaut ; `--apply` exécute dans une transaction Prisma.
- **Erreur** : transaction annulée et code de sortie non nul.

## 4. Aperçu (dry-run) avant exécution

```json
{
  "mode": "DRY_RUN",
  "projects_scanned": 1,
  "keywords_source": 6,
  "empty_ignored": 0,
  "duplicate_in_batch": 0,
  "already_present": 0,
  "protected_manual": 0,
  "conflicts_skipped": 0,
  "to_create": 6,
  "created": 0
}
```

## 5. Exécution

```json
{
  "mode": "APPLY",
  "projects_scanned": 1,
  "keywords_source": 6,
  "empty_ignored": 0,
  "duplicate_in_batch": 0,
  "already_present": 0,
  "protected_manual": 0,
  "conflicts_skipped": 0,
  "to_create": 6,
  "created": 6
}
```

## 6. Contrôles après exécution

| Indicateur | Valeur |
|---|---:|
| Projets examinés | 1 |
| Mots-clés sources | 6 |
| Entrées créées | 6 |
| Entrées ignorées (vides) | 0 |
| Entrées ignorées (déjà présentes) | 0 |
| Conflits | 0 |
| `MANUAL` avant / après | 0 / 0 |
| `ProjectKeyword` avant / après | 0 / 6 |
| Doublons `(project_id, normalized_phrase, group, language)` | 0 |
| `Project.keywords` modifié | non |
| `RawItem` / `ProcessedItem` / `Evidence` / `CollectionPlanKeyword` | 25 / 25 / 4 / 6 → inchangés |
| `prisma validate` | valide |

### Idempotence vérifiée

- Second dry-run : `already_present=6`, `to_create=0`, `created=0`.
- Second `--apply` contrôlé : `created=0` (aucune nouvelle insertion, aucune altération).

### Lignes créées

| `phrase` | `normalized_phrase` | `group` | `source` | `weight` | `language` | `match_mode` | `is_active` |
|---|---|---|---|---|---|---|---:|
| tourisme | tourisme | CONTEXT | BACKFILL | 1 | und | WORD | true |
| hôtellerie | hôtellerie | CONTEXT | BACKFILL | 1 | und | WORD | true |
| voyage | voyage | CONTEXT | BACKFILL | 1 | und | WORD | true |
| Tunisie | tunisie | CONTEXT | BACKFILL | 1 | und | WORD | true |
| Algérie | algérie | CONTEXT | BACKFILL | 1 | und | WORD | true |
| France | france | CONTEXT | BACKFILL | 1 | und | WORD | true |

## 7. Limites / points à surveiller

- La normalisation **conserve les accents** (règle existante). Une recherche future insensible aux accents devra être traitée explicitement en P3.3 (décision distincte, non prise ici).
- `Project.keywords` reste la source de vérité actuelle ; aucune double écriture n'est mise en place en P3.2.
- Aucun conflit rencontré (table vide avant backfill, aucun `MANUAL`).
- Le script est conservé dans `backend/scripts/` et pourra être rejoué sans effet.

## 8. Confirmation

- P3.2 exécuté **uniquement** sur la base locale.
- Aucun P3.3/P3.4 lancé.
- Aucun changement de `RawItem.hash`, des services de collecte/upload, des endpoints ou du schéma P3.1.
- Aucune suppression, aucun commit, aucun push, aucune action production.
