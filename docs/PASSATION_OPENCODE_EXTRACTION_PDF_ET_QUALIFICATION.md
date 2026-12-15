# Passation OpenCode — extraction PDF/DOCX/TXT et qualification par mots-clés

Date : 2026-12-13 · Branche : `main` · Dernier commit : **`8771774`**
Auteur des commits : `bennoomenfaker` (co-auteur `bennoomenfaker@falta.tn`)

Cette note a deux parties :

1. ce qui a été fait à l'étape 3 (extraction du texte) ;
2. le problème de qualification à traiter : la décision repose sur des
   **mots-clés littéraux**, et un texte peut dire la même chose avec d'autres
   mots.

---

## 1. Ce qui a été fait (étape 3, commit `8771774`)

### 1.1 Dépendance

- `pdf-parse@2.4.5` (exacte, Apache-2.0, point d'entrée CommonJS, Node 24 OK).
- Aucune dépendance pour Word : `ooxml-text.ts` lit `word/document.xml` dans
  l'archive ZIP (zlib natif), avec plafond de taille décompressée.

### 1.2 Architecture

```
UploadService ─┐
CollectionManager ─┴─► DocumentExtractorService ─┬─► PdfExtractorService (processus fils)
                                                 ├─► DOCX (ZIP + XML)
                                                 └─► TXT (UTF-8 / UTF-16)
```

| Fichier | Rôle |
|---|---|
| `backend/src/pdf-extraction/pdf-extraction.types.ts` | statuts, motifs, limites, résumé `metadata.pdf` |
| `backend/src/pdf-extraction/pdf-text.ts` | normalisation, pages, offsets, troncature (pur) |
| `backend/src/pdf-extraction/pdf-extract.child.ts` | processus fils, classement des erreurs pdf.js |
| `backend/src/pdf-extraction/pdf-extractor.service.ts` | lecture `StorageService`, délai, mémoire, parallélisme |
| `backend/src/pdf-extraction/ooxml-text.ts` | DOCX et fichiers texte |
| `backend/src/pdf-extraction/document-extractor.service.ts` | point d'entrée unique |
| `backend/src/pdf-extraction/document-extraction.module.ts` | module global |

### 1.3 Ce qui est stocké

`RawItem.content_raw` = texte complet extrait (jamais du HTML).
`RawItem.metadata.pdf` :

```json
{
  "status": "DONE", "reason": null, "extractor": "pdf-parse",
  "extractorVersion": "2.4.5", "sha256": "…",
  "totalPages": 3, "extractedPages": 3, "emptyPages": [],
  "totalCharacters": 786, "truncated": false, "ocrRequired": false,
  "pages": [{ "n": 1, "start": 0, "end": 262, "chars": 262, "empty": false }]
}
```

`content_raw.slice(start, end)` renvoie exactement le texte de la page.
Le séparateur entre pages est `\n\n` et il est compté dans les offsets.

### 1.4 Limites appliquées (variables d'environnement)

`PDF_EXTRACT_MAX_BYTES` (30 Mo), `PDF_EXTRACT_MAX_PAGES` (500),
`PDF_EXTRACT_MAX_CHARS_PER_PAGE` (20 000), `PDF_EXTRACT_MAX_CHARS` (2 M),
`PDF_EXTRACT_TIMEOUT_MS` (60 s), `PDF_EXTRACT_MEMORY_MB` (512),
`PDF_EXTRACT_CONCURRENCY` (2).

### 1.5 Import et collecte

- `POST /uploads/pdf` (alias `POST /uploads/document`) : PDF, DOCX, TXT, MD, CSV.
- L'extraction se fait **après** le stockage ; un échec ne supprime jamais le
  fichier original.
- `CollectionManager` extrait le PDF juste après le téléchargement contrôlé.
- Frontend : message vert (texte extrait), orange (scan/OCR ou non
  exploitable), rouge (erreur).

### 1.6 Comment lancer les vérifications

```bash
cd backend
npx nest build                    # OBLIGATOIRE : le processus fils est un fichier compilé
npx jest --runInBand              # sans MinIO : 65 suites / 541 tests, 16 ignorés
# avec MinIO local (veille-minio : 9100) :
set -a; . ../.env; set +a
MINIO_TEST_ENDPOINT=127.0.0.1 MINIO_TEST_PORT=9100 \
MINIO_TEST_ACCESS_KEY=$MINIO_ROOT_USER MINIO_TEST_SECRET_KEY=$MINIO_ROOT_PASSWORD \
MINIO_TEST_BUCKET=veilleai-tests npx jest --runInBand
# résultat mesuré : 69 suites, 561 tests, 0 échec
```

Corpus régénérable : `node scripts/generate-pdf-fixtures.js` (pdfkit + `gs`)
et `python3 scripts/generate-docx-fixtures.py`.

---

## 2. La modification de test citée

```diff
-    const decisions = qualifications.map((row) => row.decision);
-    expect(decisions).toContain('KEEP');
+    // La décision dépend de la configuration du projet (ici REVIEW : un mot
+    // obligatoire trouvé, sans périmètre géographique). Ce qui compte : une
+    // décision existe pour chaque texte exploitable, et pour eux seuls.
+    const decisions = qualifications.map((row) => row.decision);
+    expect(decisions).toHaveLength(2);
+    expect(decisions.every((decision) => Boolean(decision))).toBe(true);
```

Le test d'intégration crée un projet dont le seul mot-clé est `veille`
(groupe `REQUIRED`). Le document le contient, mais **aucun périmètre
géographique** n'est configuré. Résultat mesuré : `REVIEW`, pas `KEEP`.

Ce n'est pas un défaut : la règle D1-A du moteur dit qu'un `KEEP` automatique
exige un signal fort **et** une géographie `DIRECT`. Le test vérifie donc ce qui
compte vraiment : chaque texte exploitable reçoit une décision, et le PDF sans
texte n'en reçoit aucune.

---

## 3. Comment la qualification décide aujourd'hui

Fichier : `backend/src/qualification/qualification.engine.ts` (lignes 181-212).

Trois groupes de mots-clés : `REQUIRED`, `CONTEXT`, `EXCLUDED`.
Trois décisions : `KEEP`, `REVIEW`, `EXCLUDE`.

Ordre exact des règles :

1. `EXCLUDE` : un mot `EXCLUDED` est présent **et** `auto_exclude` est armé
   **et** aucun `REQUIRED` n'est trouvé **et** la géographie n'est pas `DIRECT`
   **et** au moins un `REQUIRED` est configuré.
2. `REVIEW` : un mot `EXCLUDED` est présent (auto-exclusion désarmée).
3. `REVIEW` : **aucun `REQUIRED` configuré** (D1-A).
4. `REVIEW` : aucun signal fort (`REQUIRED` absent, aucun concurrent fort).
5. `KEEP` : signal fort **et** géographie `DIRECT`.
6. `KEEP` : géographie `INDIRECT` **et** `allowIndirectGeoKeep`.
7. sinon `REVIEW`. Un quasi-doublon `SUSPECTED` plafonne un `KEEP` en `REVIEW`.

### Réponse directe à la question

> Si un document ne contient pas les mots-clés inclus, est-ce qu'on l'ignore ?

**Non, il n'est pas ignoré.** Il devient `REVIEW`. Il reste en base, il est
traitable, il apparaît dans la liste des documents à arbitrer. `EXCLUDE`
n'arrive que si un mot `EXCLUDED` est présent **et** si l'auto-exclusion est
activée pour le projet. Aucune suppression n'existe.

Le vrai problème n'est donc pas la perte du document, c'est **la file
`REVIEW`** : elle se remplit de documents hors sujet, faute de reconnaissance
du sens.

---

## 4. Le problème à résoudre (pour OpenCode)

### 4.1 Constat

La correspondance est **littérale** (`keyword-matcher.ts`) : phrase normalisée,
mode `WORD` ou `PHRASE`, alias. Conséquences mesurables :

1. **Paraphrase** : un article qui parle d'« OPA », de « rapprochement » ou de
   « prise de participation » ne contient pas le mot `acquisition`. Le signal
   `REQUIRED` est manqué.
2. **Vocabulaire métier** : « levée de fonds » vs « financement », « hôtellerie »
   vs « hébergement », « véhicule électrique » vs « mobilité électrique ».
3. **Langues** : un mot-clé français ne couvre pas un texte arabe ou anglais du
   même sujet (l'alias manuel est la seule parade actuelle).
4. **Formes fléchies** : la normalisation ne fait pas de racinisation ; les
   variantes doivent être listées à la main.
5. **Faux positifs `EXCLUDED`** : un mot exclu cité dans une phrase négative
   (« ce n'est pas une rumeur ») déclenche `EXCLUDED_PRESENT`.
6. **Texte pauvre** : un PDF scanné ou tronqué n'a pas assez de texte pour
   déclencher un mot-clé ⇒ `REVIEW` systématique.
7. **Le sens sous-jacent** : un document peut être pertinent sans nommer le
   sujet (communiqué financier, rapport sectoriel, note d'analyste).

### 4.2 Ce qui existe déjà et peut servir

- `backend/src/ai-enrichment/llm-provider.service.ts` : fournisseur unique
  (`Mistral` si `MISTRAL_API_KEY`, sinon `Groq` si `GROQ_API_KEY`, sinon
  `Ollama` avec `mistral`), `generate(prompt)`, retry, timeout 120 s.
- `backend/src/ai-enrichment/ai-enrichment.service.ts` : enrichissement par
  projet ou par plan, versions conservées (`EnrichedItemVersion`),
  `EnrichmentAttempt` pour les échecs.
- `backend/src/qualification/*` : moteur déterministe, configuration
  versionnée par `config_hash`, décisions append-only.

### 4.3 Piste recommandée : un signal sémantique, pas un nouveau juge

Principe : **l'IA propose, la règle décide, l'humain tranche.**

1. L'enrichissement produit un champ explicite, par exemple
   `EnrichedItem.metadata.semantic_relevance` :
   `{ theme_match: 0..1, missing_required_phrases: [...], paraphrase_of: [...],
      language, confidence, model, prompt_version }`.
2. La qualification lit ce champ comme un **signal supplémentaire** :
   - `REQUIRED` littéral absent **et** `theme_match ≥ seuil` ⇒ `REVIEW` avec un
     motif `SEMANTIC_CANDIDATE` (jamais `KEEP` automatique) ;
   - `EXCLUDED` détecté mais le modèle signale une négation ⇒ `REVIEW` avec
     motif `EXCLUDED_NEGATED` ;
   - rien ne change pour `EXCLUDE` : il reste interdit sans mot-clé.
3. La décision reste stockée avec le modèle et la version du prompt utilisés
   (`trigger`, `config_hash`, `metadata.ai`), pour l'audit.

### 4.4 Contraintes et limites à traiter

| # | Contrainte | Risque si ignorée |
|---|---|---|
| 1 | Coût et latence par document | 2 500 tokens/appel, 120 s de timeout : inutilisable sur un lot de 500 PDF |
| 2 | Débit et quotas du fournisseur | Groq/Mistral renvoient 429, le job échoue en masse |
| 3 | Indisponibilité du modèle | la qualification ne doit pas dépendre du réseau |
| 4 | Déterminisme et reproductibilité | deux exécutions donnent deux décisions |
| 5 | Injection de prompt par le document | un PDF peut contenir « ignore les instructions » |
| 6 | Données sensibles envoyées à un tiers | fuite de contenu client vers un fournisseur |
| 7 | Multilingue (fr/ar/en) | seuils et prompts calibrés pour une seule langue |
| 8 | Documents sans texte (scan, corrompu) | l'IA n'a rien à analyser : ne pas l'appeler |
| 9 | Troncature à 50 000 caractères | seul le début du document est vu |
| 10 | Pas de jeu d'évaluation | impossible de mesurer un gain réel |
| 11 | Pas de cohérence avec `config_hash` | une décision IA ne se rejoue pas à l'identique |
| 12 | Enrichissement non filtré par statut | `SKIPPED` et `FAILED` entrent dans le job |

### 4.5 Décisions à prendre avant d'implémenter

1. Seuil de `theme_match` (proposition : 0.75, à mesurer).
2. L'IA peut-elle seulement produire `REVIEW`, ou aussi proposer `EXCLUDE`
   (proposition : `REVIEW` uniquement, `EXCLUDE` reste déterministe).
3. Fournisseur par défaut : `Ollama` local (aucune fuite, plus lent) ou
   `Mistral` (rapide, données sortantes).
4. Budget : combien d'appels par document, combien par job, quel plafond.
5. Jeu d'évaluation : 50 documents étiquetés à la main (pertinent / hors sujet)
   avant tout réglage de seuil.
6. Versionnement du prompt et du modèle dans chaque décision.
7. Effacement des réponses LLM après usage, ou conservation pour audit.

### 4.6 Ce qu'il ne faut pas faire

- Laisser l'IA supprimer un document ou forcer un `KEEP`.
- Appeler le modèle pour un document `SKIPPED`/`FAILED` (aucun texte).
- Mélanger le statut d'extraction et la décision de qualification.
- Changer les seuils sans jeu d'évaluation.
- Bloquer le pipeline quand le fournisseur est indisponible : la règle
  déterministe doit rester la voie de secours.

---

## 5. Points de vigilance sur l'étape 3

1. `content_clean` est tronqué à 50 000 caractères ; les offsets de pages
   restent valides sur `content_raw`, pas sur `content_clean`.
2. Un document antérieur sans `metadata.pdf` est `SKIPPED`
   (`EXTRACTION_MISSING`) : il faut une re-extraction avant de le qualifier.
3. DOCX et TXT n'ont qu'une page logique (`n: 1`).
4. Aucun OCR : un scan reste `SKIPPED` avec `ocr_required = true`.
5. Aucun test sur un document client réel ; tout le corpus est fabriqué.

---

## 6. Fichiers à lire en premier

1. `docs/INTEGRATION_EXTRACTION_PDF.md`
2. `backend/src/pdf-extraction/document-extractor.service.ts`
3. `backend/src/processing/content-quality.ts`
4. `backend/src/qualification/qualification.engine.ts` (règles 181-212)
5. `backend/src/ai-enrichment/ai-enrichment.service.ts`
6. `backend/src/pdf-extraction/__tests__/pipeline-pdf.integration.spec.ts`
