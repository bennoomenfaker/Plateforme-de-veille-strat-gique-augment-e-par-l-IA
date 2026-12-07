# Audit préalable — Déduplication multi-projets et multi-tenant

> **Mission en lecture seule.** Aucun fichier applicatif, schéma Prisma, migration,
> donnée ou pipeline legacy n'a été modifié. Aucun backfill, commit, push ou
> déploiement. Ce document est une analyse et une proposition ; l'implémentation
> attend une autorisation explicite.

Date : 2026-12-06
Périmètre : `RawItem` (pipeline moderne), `RawData` (pipeline legacy), upload PDF,
collecteurs RSS/WEB/PDF, traitement et enrichissement.

---

## 1. Résumé exécutif

La déduplication actuelle est **globale**, pas par projet :

- `RawItem.hash` est `@unique` **sans `project_id`** (`prisma/schema.prisma:490`).
- `RawData.contentHash` est `@unique` **sans `projectId`** (`prisma/schema.prisma:368`).
- Les hash des collecteurs modernes sont calculés **sans identifiant de projet**
  (`rss.service.ts:60`, `web.service.ts:84`, `pdf-scraper.service.ts:44`) et écrits
  tels quels dans `RawItem.hash` (`collection.manager.ts:241`).
- L'upload PDF hache **le contenu binaire** sans projet (`upload.service.ts:51`) et
  cherche un doublon **globalement** (`upload.service.ts:54`).

Conséquences confirmées dans le code :

1. Un même document ne peut **pas** être conservé indépendamment par deux projets.
2. Le second projet perd silencieusement l'item : la création `RawItem` lève une
   violation d'unicité, **avalée par un `catch {}` générique** qui l'incrémente
   comme « doublon » (`collection.manager.ts:260-262`).
3. L'upload d'un PDF déjà présent dans un **autre projet** retourne
   `raw_item_id: existing.id` (`upload.service.ts:55-60`) : **divulgation d'un
   identifiant inter-projets** (pas du contenu, mais l'API prétend que le fichier
   « existe déjà » dans le projet courant).
4. Aucune gestion typée de `P2002` n'existe dans le backend (`grep P2002` → 0
   occurrence) : erreurs d'unicité, de FK ou d'indisponibilité sont confondues.

Le dataset local ne contient **aucun conflit** (1 projet, 0 ligne legacy), mais il
ne prouve rien pour la production : les requêtes de contrôle sont fournies §5.

**Recommandation :** option **A — unicité `(project_id, hash)`**, correction
minimale, sûre et réversible, puis évolution ultérieure vers un stockage
documentaire partagé (option C) si le coût de stockage le justifie.

---

## 2. Fonctionnement actuel

### 2.1 Pipeline moderne (plans de collecte)

```
CollectionPlan → sources → connecteur (RSS/WEB/PDF/API)
  → item.contentHash = sha256(titre + url)            [sans project_id]
  → prisma.rawItem.create({ project_id, hash: item.contentHash })
        succès  → item conservé
        P2002   → catch {} → duplicates++ (item perdu)
```

- `RawItem` : `project_id` **et** `collection_plan_id` sont non nuls.
- `hash` : `@unique` global.
- `ProcessedItem.raw_item_id` : `@unique` (1–1 avec `RawItem`), plus
  `@@unique([project_id, id])` pour les FK composites de qualification.
- `EnrichedItem.processed_item_id` : `@unique` (1–1 avec `ProcessedItem`).

### 2.2 Pipeline legacy (Source / RawData)

Deux chemins coexistent :

| Chemin | Calcul du hash | Portée réelle |
|---|---|---|
| `EtlService.collectByProject` / `collectSource` | `sha256(`${projectId}_${lien}``) (`etl.service.ts:86-87`) | **projet** (le projectId est dans l'entrée) |
| `CollectionManager.startCollection` (legacy plan) | `sha256(titre + lien)` du connecteur (`collection.manager.ts:48-51`) | **globale** → upsert `where: { contentHash }`, `update: {}` → le 2e projet ne reçoit pas sa ligne |

- `EtlService` vérifie puis crée (`findFirst` → `create`) : en cas de course, le
  `P2002` remonte et fait échouer la source (pas de reprise typée).
- `CollectionManager.startCollection` utilise `upsert` global : la ligne reste
  rattachée au **premier** projet, le second est silencieusement ignoré.
- `RawData` n'est plus lu par le pipeline moderne ; seules les routes legacy
  `/etl/raw-data/:projectId` et les stats admin le consultent. **Aucune ligne en
  base locale**, mais le code reste exécutable (`POST /etl/collect`,
  `POST /etl/collect/project/:id`).

### 2.3 Upload PDF

```
POST /uploads/pdf (plan_id)
  → contrôle d'accès au plan (Phase 0)
  → hash = sha256(bytes du fichier)                     [sans project_id]
  → rawItem.findUnique({ where: { hash } })             [GLOBAL]
        trouvé  → réponse "déjà présent" + id du propriétaire (autre projet possible)
        absent  → rawItem.create({ project_id, hash, file_path })
```

- Les fichiers sont stockés sur disque sous `./uploads/pdfs/<timestamp-random>.pdf`
  (Multer `diskStorage`) et servis via `/uploads/`.
- En cas de doublon global, **aucune copie** n'est créée pour le second projet et
  l'identifiant d'un autre projet est renvoyé.
- Course possible entre `findUnique` et `create` : `P2002` non gérée → HTTP 500.

### 2.4 Traitement / enrichissement

`ProcessedItem` et `EnrichedItem` sont dérivés d'un `RawItem` par son `id`, avec
`project_id` recopié. Aucun lookup par hash. **La déduplication ne concerne donc
que `RawItem` (et `RawData` legacy).**

---

## 3. Modèles, fichiers et opérations concernés

### 3.1 Schéma (`backend/prisma/schema.prisma`)

| Élément | Ligne | Détail |
|---|---|---|
| `RawData.contentHash` | 368 | `@unique` global |
| `RawData.projectId` | 363 | FK `Project` |
| `RawItem.project_id` | 479 | non nul |
| `RawItem.collection_plan_id` | 480 | non nul |
| `RawItem.hash` | 490 | **`@unique` global** |
| `RawItem` index | 495-496 | `project_id`, `collection_plan_id` |
| `ProcessedItem.raw_item_id` | 510 | `@unique`, FK `RawItem` |
| `ProcessedItem.project_id` | 511 | non nul, FK `Project` |
| `Project.organisation_id` | 188 | **nullable** (projet personnel sans tenant) |
| `Organisation` | 113-127 | tient lieu de **tenant** ; aucun `tenant_id` explicite |

### 3.2 Opérations de lecture/écriture par hash

| Fichier:ligne | Opération | Portée |
|---|---|---|
| `upload.service.ts:54` | `rawItem.findUnique({ where: { hash } })` | globale ❌ |
| `upload.service.ts:74` | `rawItem.create({ project_id, hash })` | projet (mais unicité globale) |
| `collection.manager.ts:229` | `rawItem.create({ project_id, hash })` | projet (mais unicité globale) |
| `collection.manager.ts:49` | `rawData.upsert({ where: { contentHash } })` | globale ❌ |
| `etl.service.ts:90` | `rawData.findFirst({ where: { contentHash } })` | projet (hash préfixé projet) |
| `etl.service.ts:104` | `rawData.create({ contentHash })` | projet (hash préfixé projet) |
| `rss.service.ts:60` | hash `title+link` | sans projet |
| `web.service.ts:84` | hash `title+url` | sans projet |
| `pdf-scraper.service.ts:44` | hash `title+pdfUrl` | sans projet |
| `collection.manager.ts:470` | hash `title+content+url` (API) | sans projet |

Aucun autre `rawItem.*` / `rawData.*` par hash dans le backend. Le frontend ne
manipule jamais le hash.

### 3.3 Gestion d'erreur

- `collection.manager.ts` : `catch {}` autour de `rawItem.create` →
  tout échec devient « doublon » (perte silencieuse, pas de log).
- `collection.manager.ts` legacy : `upsert` dans `try/catch {}` → idem.
- `etl.service.ts` : `findFirst` puis `create` sans capture de `P2002` (course).
- `upload.service.ts` : pas de capture de `P2002` (course → 500).
- Aucune utilisation de `Prisma.PrismaClientKnownRequestError` / code `P2002`.

---

## 4. Risques identifiés

### 4.1 Fonctionnels
- **Perte de collecte inter-projets** : le 2e projet ne conserve pas le document.
- **Perte de collecte intra-projet** : légitime, mais indistinguable d'une vraie
  erreur DB (FK, timeout) à cause du `catch {}`.
- **Uploads croisés** : un PDF identique dans deux projets n'est enregistré que
  pour le premier ; le second ne peut pas le traiter ni le supprimer.
- **Idempotence réelle mais trompeuse** : les compteurs `duplicates` incluent des
  erreurs non liées aux doublons.

### 4.2 Sécurité / isolation
- **Divulgation d'identifiant** : `raw_item_id` d'un item d'un autre projet
  renvoyé par `/uploads/pdf`.
- **Oracle d'existence** : la réponse « existe déjà » permet de déduire qu'un
  document a été collecté par un autre tenant (si l'attaquant peut deviner le
  contenu exact — faible entropie possible pour certains PDF).
- **Hash non salé** : `sha256(contenu)` identique entre tenants ; exposé dans les
  réponses `RawItem` (`getRawItemsByProject`, `getUploadsByPlan`) au sein de son
  propre projet. Risque limité, mais un HMAC par projet/tenant supprimerait
  l'oracle inter-tenant.

### 4.3 Intégrité / exploitation
- **Mauvais classement des erreurs** : une panne DB pendant la collecte est
  comptée comme doublon, masquant l'incident.
- **Migration future** : toute contrainte composite devra être précédée d'un
  contrôle des doublons existants (aucun conflit possible aujourd'hui sous
  contrainte globale, mais vérification obligatoire en prod).
- **Pas de contrainte d'appartenance** `RawItem.project_id = plan.project` au
  niveau base : la cohérence est garantie par le code, pas par le schéma
  (les contraintes FK ne portent que sur des ids séparés).

---

## 5. Audit des données existantes

### 5.1 Résultat sur la base locale `veille-db-1` (lecture seule)

| Métrique | Valeur |
|---|---|
| Projets | 1 (personnel, `organisation_id = NULL`) |
| Organisations | 1 (sans projet rattaché) |
| `RawItem` | 25 (tous `source_type = RSS`) |
| `RawItem` UPLOAD | 0 |
| `RawData` legacy | 0 |
| `ProcessedItem` / `EnrichedItem` | 25 / 25 |
| Doublons de `RawItem.hash` | 0 |
| Doublons de `RawData.contentHash` | 0 |
| Hash nuls / vides | 0 |
| Hash non-SHA256 (64 hex) | 0 |
| Même `article_url` sur plusieurs projets | 0 |
| Même `title` sur plusieurs projets | 0 |
| Incohérence `RawItem.project_id` ≠ projet du plan | 0 |
| Incohérence `ProcessedItem.project_id` ≠ `RawItem.project_id` | 0 |
| Incohérence `EnrichedItem.project_id` ≠ `ProcessedItem.project_id` | 0 |
| Orphelins projet / plan | 0 |

**Conclusion locale :** aucune donnée incompatible avec une contrainte composite.
Le dataset est toutefois trop petit (1 projet) pour valider le multi-tenant ; les
contrôles doivent être rejoués en production avant migration.

### 5.2 Requêtes de contrôle à exécuter en production (lecture seule)

```sql
-- Doublons de hash (doit être 0 sous contrainte globale actuelle)
SELECT hash, count(*) FROM "RawItem" GROUP BY hash HAVING count(*) > 1;
SELECT "contentHash", count(*) FROM "RawData" GROUP BY "contentHash" HAVING count(*) > 1;

-- Valeurs invalides
SELECT count(*) FROM "RawItem" WHERE hash IS NULL OR hash = '';
SELECT count(*) FROM "RawItem" WHERE hash !~ '^[0-9a-f]{64}$';
SELECT count(*) FROM "RawData" WHERE "contentHash" IS NULL OR "contentHash" = '';

-- Même document dans plusieurs projets (révèle les pertes actuelles)
SELECT article_url, array_agg(DISTINCT project_id) AS projects, count(*)
FROM "RawItem" WHERE article_url IS NOT NULL
GROUP BY article_url HAVING count(DISTINCT project_id) > 1;

SELECT title, array_agg(DISTINCT project_id) AS projects, count(*)
FROM "RawItem" WHERE title IS NOT NULL
GROUP BY title HAVING count(DISTINCT project_id) > 1;

-- Cohérence projet / plan / processed / enriched
SELECT count(*) FROM "RawItem" r
JOIN "CollectionPlan" p ON p.id = r.collection_plan_id
JOIN "ProjectHypothesis" h ON h.id = p.hypothesis_id
JOIN "ProjectAxis" a ON a.id = h.axis_id
JOIN "ProjectObjective" o ON o.id = a.objective_id
WHERE o.project_id <> r.project_id;

SELECT count(*) FROM "ProcessedItem" pi
JOIN "RawItem" r ON r.id = pi.raw_item_id
WHERE pi.project_id <> r.project_id;

SELECT count(*) FROM "EnrichedItem" e
JOIN "ProcessedItem" pi ON pi.id = e.processed_item_id
WHERE e.project_id <> pi.project_id;

-- Orphelins
SELECT count(*) FROM "RawItem" r LEFT JOIN "Project" p ON p.id = r.project_id WHERE p.id IS NULL;
SELECT count(*) FROM "RawItem" r LEFT JOIN "CollectionPlan" c ON c.id = r.collection_plan_id WHERE c.id IS NULL;

-- Volumétrie et poids du stockage (arbitrage A vs C)
SELECT project_id, count(*), pg_size_pretty(sum(octet_length(coalesce(content_raw,'')))) AS texte
FROM "RawItem" GROUP BY project_id ORDER BY 2 DESC;
```

### 5.3 Documentation de la perte déjà subie

Les requêtes « même `article_url` / même `title` sur plusieurs projets » listent
les documents qui **auraient dû** être collectés par plusieurs projets mais ne
figurent que dans un seul. Après migration, ils pourront être récupérés par une
relance de collecte (idempotente), sans script de copie risqué.

---

## 6. Architectures cibles comparées

Hypothèses de lecture :
- **Tenant** = `Organisation`. Un projet personnel (`organisation_id = NULL`) est
  un tenant « utilisateur » implicite (à définir explicitement si l'option B est
  retenue).
- Le contenu est déjà dupliqué en base (`content_raw @db.Text`) et sur disque
  (`file_path`) pour les PDF.

### Option A — Déduplication par projet : `(project_id, hash)`

- Un même document peut exister une fois **par projet**.
- Aucune table supplémentaire ; une seule contrainte à changer.

| Critère | Évaluation |
|---|---|
| Isolation des données | **Forte** : chaque projet possède sa ligne, ses FK, son `file_path`. |
| Réutilisation documentaire | Faible : le texte/PDF est dupliqué entre projets. |
| Sécurité | **Forte** : plus d'identifiant inter-projets renvoyé ; suppression indépendante. |
| Complexité | **Faible** : 1 contrainte, 2 requêtes à adapter, tests ciblés. |
| Coût de stockage | Plus élevé (N copies pour N projets). |
| Compatibilité Prisma/PostgreSQL | **Native** (`@@unique([project_id, hash])`). |
| Évolutivité SaaS | Bonne jusqu'à un volume modéré ; coût linéaire. |
| Risque de régression | **Faible** (changement local et testable). |

### Option B — Déduplication par tenant : `(tenant_id, hash)`

Suppose un document unique par organisation + des rattachements multiples aux
projets (sinon un projet d'un même tenant « verrait » le document d'un autre).

| Critère | Évaluation |
|---|---|
| Isolation | Moyenne : isolation tenant OK, isolation **projet** à reconstruire via table de liens. |
| Réutilisation | Bonne intra-tenant. |
| Sécurité | Correcte si toutes les lectures passent par le lien projet ; sinon fuite intra-tenant. |
| Complexité | **Élevée** : `tenant_id` à dénormaliser (projets personnels ?), table `ProjectDocument`, refonte upload/collecte/traitement/suppression. |
| Coût de stockage | Intermédiaire (1 copie par tenant). |
| Compatibilité Prisma/PostgreSQL | Possible (contrainte composite + table de jointure). |
| Évolutivité SaaS | Bonne, mais dette de conception et migration lourde. |
| Risque | **Élevé** pour un gain immédiat faible. |

### Option C — Stockage centralisé + rattachements indépendants

`Document` (contenu dédupliqué, éventuellement par tenant) + `ProjectDocument`
(projet, plan, source, métadonnées, état de traitement). Le pipeline traite le
document et rattache le résultat au projet.

| Critère | Évaluation |
|---|---|
| Isolation | Forte si `Document` est **scopé tenant** et que toutes les requêtes passent par le lien. |
| Réutilisation | **Maximale** : un seul blob/texte, N rattachements. |
| Sécurité | Bonne, mais surface d'erreur plus large (une requête sans jointure projet fuit). |
| Complexité | **Très élevée** : schéma, pipeline, processing, enrichissement, suppression, backfill. |
| Coût de stockage | **Minimal**. |
| Compatibilité | Oui, mais refonte applicative majeure. |
| Évolutivité SaaS | **Meilleure** à grande échelle. |
| Risque | **Très élevé** à court terme. |

### Synthèse

| Critère | A | B | C |
|---|---|---|---|
| Effort | ★ | ★★★ | ★★★★★ |
| Risque migration | ★ | ★★★ | ★★★★★ |
| Isolation projet | ★★★★★ | ★★★ | ★★★★ (si join obligatoire) |
| Économie stockage | ★ | ★★★ | ★★★★★ |
| Délai avant P3.4 | **court** | long | très long |

---

## 7. Solution recommandée

### 7.1 Cible immédiate : option A

Changer l'unicité en **`@@unique([project_id, hash])`** pour `RawItem`, et adapter
les deux seuls points de lecture/écriture concernés.

Justification :
- corrige exactement le défaut (indépendance par projet) ;
- conserve l'isolation forte déjà construite en Phase 0 ;
- ne touche ni `ProcessedItem`, ni `EnrichedItem`, ni les FK composites ;
- migration courte, testable, réversible ;
- compatible avec une évolution future vers C (la table de liens pourra être
  introduite sans casser l'API).

**Conséquence fonctionnelle assumée :** un document identique est stocké une fois
par projet (texte + éventuel PDF). C'est le prix de l'isolation immédiate. À
surveiller via la requête de volumétrie §5.2.

### 7.2 Traitement du legacy `RawData`

Deux sous-options, **sans supprimer le legacy** :

- **A-legacy (recommandée)** : appliquer la même logique `@@unique([projectId, contentHash])`
  et adapter `collection.manager.startCollection` (`upsert` composite) et
  `etl.service` (`findFirst` + `create` sur le couple projet/hash).
- **A-legacy-min** : ne pas migrer `RawData`, mais préfixer le hash par
  `projectId` dans `startCollection` (comme le fait déjà `EtlService`). Corrige le
  comportement sans migration, au prix d'une sémantique de hash différente entre
  les deux pipelines.

La sous-option **A-legacy** est préférée pour l'homogénéité, mais elle ajoute une
seconde migration. Le legacy étant vide en local et peu utilisé, **A-legacy-min**
peut suffire dans un premier temps ; il faut alors la documenter comme dette.

### 7.3 Ce qui n'est **pas** recommandé

- Passer directement à B ou C : coût et risque disproportionnés avant P3.4.
- Conserver `@unique` global « en attendant » : la perte de collecte continue.
- Corriger uniquement l'upload : le pipeline de collecte resterait bloquant.

---

## 8. Plan de migration (non exécuté)

### 8.1 Changements de schéma

```prisma
model RawItem {
  // ...
  hash String            // ← retirer @unique
  // ...
  @@unique([project_id, hash])
  @@index([project_id])
  @@index([collection_plan_id])
}
```

Option legacy :

```prisma
model RawData {
  // ...
  contentHash String     // ← retirer @unique
  // ...
  @@unique([projectId, contentHash])
}
```

SQL équivalent (généré par Prisma) :

```sql
-- RawItem
DROP INDEX "RawItem_hash_key";
CREATE UNIQUE INDEX "RawItem_project_id_hash_key" ON "RawItem"("project_id", "hash");

-- RawData (si A-legacy)
DROP INDEX "RawData_contentHash_key";
CREATE UNIQUE INDEX "RawData_projectId_contentHash_key" ON "RawData"("projectId", "contentHash");
```

> Les noms exacts des index doivent être confirmés par `\d "RawItem"` en prod ;
> Prisma génère les noms via `prisma migrate`.

### 8.2 Changements de code

1. `upload.service.ts`
   - Remplacer `findUnique({ where: { hash } })` par
     `findUnique({ where: { project_id_hash: { project_id: project.id, hash } } })`.
   - Encadrer `create` : `P2002` → relire le couple projet/hash et répondre
     `duplicate: true` avec **l'id du projet courant uniquement**.
2. `collection.manager.ts`
   - Conserver `rawItem.create`.
   - Remplacer `catch {}` par une capture typée : `P2002` → `duplicates++` +
     log debug ; toute autre erreur → `failed++` + log error (ne plus masquer).
   - Legacy `startCollection` : soit `upsert` composite (A-legacy), soit hash
     préfixé `projectId` (A-legacy-min).
3. `etl.service.ts` (si A-legacy)
   - `findFirst({ where: { projectId, contentHash } })` ;
   - capturer `P2002` en course → `skipped++`.
4. Aucun changement nécessaire dans `processing`, `ai-enrichment`, `qualification`,
   `evidence`, `insight-engine` (tout passe par `raw_item_id`).

### 8.3 Séquence recommandée (fenêtre courte)

1. **Sauvegarde** logique (`pg_dump`) + snapshot des compteurs.
2. Exécuter les requêtes §5.2 en production ; archiver les résultats.
3. Arrêter les writers (API + scheduler) ou passer en maintenance.
4. `prisma migrate dev --name dedup_project_hash` (ou `migrate deploy` avec la
   migration générée et revue).
5. Déployer le code adapté (mêmes versions Prisma client).
6. Redémarrer, vérifier les logs, relancer les tests §9.
7. Relancer les collectes des plans impactés (idempotent) pour récupérer les
   documents précédemment ignorés.
8. Surveiller `duplicates` / `failed` et la volumétrie.

### 8.4 Rollback

- Restaurer la sauvegarde, ou :
  1. supprimer les doublons cross-projets créés depuis la migration
     (`DELETE ... WHERE id IN (… rang > 1 par (project_id, hash))`)—**destructif,
     donc sur autorisation explicite** ;
  2. recréer l'index unique global ;
  3. redéployer l'ancien code.
- Le rollback est simple **avant** toute nouvelle collecte inter-projets ; il le
  devient moins après. D'où la fenêtre de maintenance.

### 8.5 Backfill

- **Aucun backfill de hash** : les valeurs existantes restent valides.
- **Récupération des documents perdus** : relance de collecte (pas de copie
  manuelle inter-projets, qui risquerait d'attribuer un document au mauvais
  projet). Script de contrôle proposé (à exécuter manuellement, hors mission) :

```ts
// Pseudo-script de contrôle (non exécuté)
// 1. lister les plans actifs
// 2. pour chaque plan, relancer collectionManager.runCollectionPlan(planId, ownerId)
// 3. comparer avant/après : RawItem count par (project_id), duplicates, failed
```

---

## 9. Tests à préparer (non exécutés)

| # | Cas | Attendu |
|---|---|---|
| 1 | Même document collecté 2× dans le **même projet** | 1 `RawItem`, compteur `duplicates` = 1, aucun log d'erreur |
| 2 | Même document dans **2 projets du même tenant** | 2 `RawItem` distincts, chacun rattaché à son plan/projet |
| 3 | Même document dans **2 tenants différents** | 2 `RawItem`, aucune lecture croisée possible via l'API (contrôles Phase 0) |
| 4 | Upload PDF identique dans 2 projets | chacun reçoit **son** `raw_item_id`, `duplicate: true` seulement si déjà présent **dans son projet** |
| 5 | Deux contenus différents | aucun faux doublon (hash distincts) |
| 6 | Relance de collecte | idempotente : aucun doublon, compteurs stables |
| 7 | Migration des anciens enregistrements | counts identiques avant/après, aucune perte, FK valides |
| 8 | Course upload (2 requêtes simultanées) | `P2002` gérée → réponse duplicate cohérente, pas de 500 |
| 9 | Panne DB pendant collecte | comptée `failed`, pas `duplicates` |
| 10 | Suppression d'un upload dans un projet | ne supprime que la ligne du projet, pas celle d'un autre |

Tests d'isolation complémentaires (Phase 0) : tentative de lecture d'un
`raw_item_id` d'un autre projet → 403/404 ; `GET /etl/raw-data/:projectId`
d'un autre projet → 403.

---

## 10. Risques résiduels après la solution A

1. **Duplication de stockage** : N copies pour N projets. À mesurer ; envisager C
   si le volume devient critique.
2. **Hash non salé** : le même document garde le même hash entre tenants. Un
   HMAC `sha256(secret_projet || contenu)` supprimerait l'oracle inter-tenant mais
   imposerait une nouvelle convention de hash (migration/backfill).
3. **Hash RSS/WEB basé sur `titre+url`** : une mise à jour de contenu n'est pas
   vue comme un nouveau document. Comportement inchangé par la migration ; à
   traiter séparément si l'on veut versionner les articles.
4. **Legacy non migré (si A-legacy-min)** : dette documentée, hash préfixé projet.
5. **Absence de contrainte `RawItem.project_id = plan.project` en base** : restera
   garanti par le code ; une contrainte composite FK pourrait être étudiée plus
   tard.
6. **Production non auditée** : les requêtes §5.2 doivent être exécutées avant
   toute migration ; les chiffres locaux ne sont pas extrapolables.

---

## 11. Décision attendue

> **Mise à jour 2026-12-06 — décisions validées et implémentées :**
> option **A** pour `RawItem` (`@@unique([project_id, hash])`) et
> **A-legacy-min** pour `RawData` (hash préfixé projet, sans migration).
> Implémentation locale, tests et migration préparée documentés dans
> `docs/IMPLEMENTATION_DEDUPLICATION_MULTI_TENANT.md`. La migration n'est **pas**
> appliquée en production et les collectes de récupération ne sont **pas**
> lancées.

Merci de valider explicitement :

1. **Option A** (unicité `(project_id, hash)`) — recommandée.
2. Le traitement legacy : **A-legacy** (migration `RawData` incluse) ou
   **A-legacy-min** (hash préfixé, sans migration `RawData`).
3. La fenêtre de maintenance et l'autorisation de générer/appliquer la migration.
4. L'autorisation de relancer les collectes après migration pour récupérer les
   documents perdus.

Tant que ces points ne sont pas validés, **aucune modification de schéma, de
code, de donnée ou de migration ne sera effectuée**.

---

## Annexe — Références de code

- `backend/prisma/schema.prisma:368, 490, 510` — contraintes uniques.
- `backend/src/upload/upload.service.ts:51-60, 74` — hash global + divulgation d'id.
- `backend/src/collection-engine/collection.manager.ts:49, 229-262, 470` — collecte et `catch {}`.
- `backend/src/etl/etl.service.ts:86-104` — hash préfixé projet, `findFirst`/`create`.
- `backend/src/collection-engine/connectors/rss.service.ts:60`,
  `web.service.ts:84`, `pdf-scraper.service.ts:44` — calcul des hash.
- `backend/src/scheduler/scheduler.service.ts` — exécution horaire des plans.
- `docs/PHASE0_RAPPORT_SECURISATION.md` §6 — risques déjà signalés.
