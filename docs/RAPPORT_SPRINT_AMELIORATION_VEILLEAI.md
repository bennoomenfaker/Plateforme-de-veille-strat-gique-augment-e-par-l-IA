# Sprint d'amélioration fonctionnelle — audit et périmètre proposé

**Date :** 2026-12-13
**État :** audit terminé, **aucune fonctionnalité métier implémentée dans cette étape**. Le périmètre proposé attend une décision (une migration est nécessaire).

---

## 1. État initial vérifié

Vérification faite dans le code, pas dans la documentation. Légende : **Impl.** = implémenté · **Pipeline** = appelé par le pipeline · **API** = route HTTP · **UI** = écran · **Testé** = test automatisé.

### A. Qualification documentaire (P3.4)

| Élément | État | Preuve |
|---|---|---|
| Moteur de qualification | Impl. | `backend/src/qualification/qualification.engine.ts` |
| Modèle append-only | Impl. | `DocumentQualification` + `supersedes_id` (`schema.prisma:1093-1123`) |
| Motifs structurés | Impl. | `reasons` (Json) : `REQUIRED_SATISFIED`, `REQUIRED_MISSING`, `CONTEXT_ONLY`, `EXCLUDED_PRESENT`, `GEO_DIRECT`, `GEO_UNKNOWN`, `COMPETITOR_MATCH`… |
| Correspondances détaillées | Impl. | `matches` (Json), `found_required/context/excluded/perimeters/competitors` |
| API de consultation | API | `GET qualifications`, `GET qualifications/summary`, `GET qualifications/:id`, `GET processed-items/:id/qualification` |
| API de calcul | API | `POST qualifications/run`, `POST processed-items/:id/qualify` |
| Intégration pipeline | Pipeline | `processing.service.ts` appelle la qualification après traitement |
| Interface | UI | `ProjectQualificationsPage.tsx` : liste, filtres, panneau de détail, motifs affichés (l. 933-990) |
| Tests | Testé | `src/qualification/__tests__` (12 suites) |
| **Décision humaine + justification + auteur/date** | **Absent** | Aucune route, aucun champ. Le moteur seul décide. |
| **Revue d'une qualification déjà rendue** | **Absent** | Un analyste ne peut pas contredire le moteur en conservant la trace. |

### B. Filtrage intelligent et explicable

| Élément | État | Preuve |
|---|---|---|
| REQUIRED / CONTEXT / EXCLUDED | Impl. | `qualification-config.ts`, `ProjectKeyword.group` |
| Alias, modes `CONTAINS / WORD / EXACT` | Impl. | `keyword.aliases`, `match_mode` |
| Concurrents et alias | Impl. | `Competitor` + `aliases` |
| Périmètre géographique par projet | Impl. | `geo-reference.ts`, `perimeters` (T-5.12) |
| Explication du résultat | Impl. et affichée | `reasons` + `found_*` visibles dans le détail |
| Mots-clés sectoriels codés en dur | **Aucun** | Recherche : aucun terme métier dans les services |

**Conclusion :** l'axe B est déjà couvert. Il n'y a pas de « simple OR de mots-clés » : le moteur combine groupes, alias, géographie, concurrents et produite des motifs ordonnés.

### C. Gestion des mots-clés et concurrents

| Élément | État | Preuve |
|---|---|---|
| CRUD mots-clés | API + UI | `project-configuration.controller.ts:59-96`, `ProjectQualificationConfigPage.tsx` |
| CRUD concurrents | API + UI | `:104-140`, même page |
| Export du résumé de configuration | API | `GET qualification-config` |
| Isolation projet | Oui | `assertProjectRead/Write` sur chaque route (9 occurrences) |

**Conclusion :** l'axe C est opérationnel. Il ne justifie pas un sprint.

### D. Extraction

Constats déjà documentés et **inchangés** : PDF sans extraction de texte (`pdf-parse` absent), dates RSS/WEB partiellement normalisées, quasi-doublons détectés mais signalés seulement. Aucun de ces points n'est un bon candidat « une fonctionnalité, testable, sans dépendance ».

### E. Analyse stratégique

Enrichissement deux étages, insights, alertes, rapports : présents. Les améliorations pertinentes (pondération, calibration) exigent des données réelles et ne se testent pas hors ligne proprement.

---

## 2. Diagnostic et périmètre retenu

**Le trou fonctionnel réel de P3.4 est la revue humaine.** Aujourd'hui, un analyste de veille ne peut pas :

1. Valider ou contredire une décision du moteur ;
2. Écrire pourquoi il l'a fait ;
3. Voir qui a décidé et quand ;
4. Revenir sur une décision précédente sans perdre l'historique.

C'est exactement ce qui distingue une plateforme de veille professionnelle d'un simple filtre automatique. C'est aussi le seul point de la liste P3.4 encore absent.

### Fonctionnalité proposée : « Revue humaine d'une qualification »

| Aspect | Choix |
|---|---|
| Backend | `POST /projects/:projectId/qualifications` avec `{ processed_item_id, decision, justification }` |
| Règle | Crée une **nouvelle** ligne append-only qui `supersede` la dernière ; l'ancienne reste intacte |
| Droits | `assertProjectWrite` ; un `LECTEUR` reçoit 403 |
| Validation | DTO : décision dans `KEEP|REVIEW|EXCLUDE`, justification 10–2000 caractères |
| Interface | Bouton « Revoir » dans le panneau de détail, formulaire décision + justification, historique affiché |
| Tests | Unitaire (service), HTTP (403 lecteur, 400 justification courte), régression qualification |

### Blocage : une migration est nécessaire

La traçabilité demandée (« utilisateur et date de décision ») ne peut pas être correcte avec les champs actuels. `reasons` est un JSON produit par le moteur ; y glisser un identifiant utilisateur mélangerait provenance machine et humaine.

**Proposition de migration (non exécutée) :**

```prisma
enum QualificationActor { ENGINE, HUMAN }

model DocumentQualification {
  // … champs existants inchangés …
  actor_type        QualificationActor @default(ENGINE)
  actor_user_id     String?            // NULL pour ENGINE
  human_justification String?          @db.Text
}
```

- Trois colonnes **nullable/à défaut**, aucune reprise de données nécessaire.
- Aucune table supprimée, aucun champ existant modifié.
- Réversible (drop des trois colonnes).

**Procédure prévue :** sauvegarde vérifiée (chaîne T-0.6) → `prisma migrate dev --create-only` → relecture du SQL → application locale → code → tests.

---

## 3. Ce qui n'a pas été fait

- Aucune migration, aucun changement de schéma.
- Aucune ligne de la fonctionnalité de revue n'est écrite tant que le schéma n'est pas autorisé.
- Aucun fichier métier existant n'a été modifié dans cette étape.

## 4. Décision attendue

1. **Autoriser la migration** ci-dessus (3 colonnes) → j'implémente la revue humaine complète (backend, DTO, tests HTTP, UI, rapport final).
2. **Ou** choisir une alternative sans migration : décision humaine stockée dans `reasons` avec provenance JSON. Fonctionne, mais la traçabilité repose sur du JSON non contraint et aucune clé étrangère vers `User`.

Recommandation : option 1. C'est le seul moyen d'avoir une traçabilité défendable devant un audit.

---

# Chantier 1 — Collecte WEB et sécurité (A, F3, F8)

**Date :** 2026-12-13 · **État :** implémenté et testé en local. Aucune migration, aucune dépendance, aucun accès réseau de production.

## 1. Fichiers modifiés

| Fichier | Nature |
|---|---|
| `backend/src/common/http-politeness.ts` | **Créé** — robots.txt, limite par hôte, concurrence, backoff 429, `safeLookup`, agents HTTP |
| `backend/src/common/url-safety.ts` | `assertSafeRedirectTarget` (contrôle DNS asynchrone des redirections) |
| `backend/src/collection-engine/connectors/pdf-scraper.service.ts` | Réécrit : SSRF, robots, taille, type, signature, nom, écriture atomique |
| `backend/src/collection-engine/connectors/web.service.ts` | Collecte via `PoliteHttp`, agents sûrs, redirections contrôlées |
| `backend/src/collection-engine/connectors/rss.service.ts` | Idem pour le flux et le scraping d'article |
| `backend/src/collection-engine/collection-engine.module.ts` | Fournit `RobotsCache`, `HostLimiter`, `PoliteHttp` |
| `backend/scripts/p7-e2e-controlled-batch.ts` | Adapté aux nouvelles signatures |
| `backend/src/common/__tests__/http-politeness.spec.ts` | **Créé** — 25 tests |

`backend/src/common/security.middleware.ts` n'a **pas** été touché (modification locale antérieure préservée).

## 2. Corrections

**A — Politesse de collecte**
- `robots.txt` lu une fois par origine (cache 1 h), groupes `User-agent` spécifiques prioritaires, `Allow` gagne à longueur égale, `*` et `$` gérés, `Crawl-delay` respecté.
- Décisions HTTP : 404/410 → autorisé ; 401/403/5xx/illisible → refusé (RFC 9309).
- Limite par hôte : délai minimal 1 s (`COLLECT_MIN_HOST_DELAY_MS`), concurrence 2 (`COLLECT_MAX_CONCURRENCY`).
- HTTP 429 : jusqu'à 3 essais, backoff exponentiel, `Retry-After` prioritaire.
- Une URL refusée par robots.txt ne déclenche **aucune** requête.

**F3 — SSRF / DNS rebinding**
- La redirection n'est plus validée sur le seul hostname : `assertSafeRedirectTarget` résout le DNS et refuse toute adresse privée, loopback, link-local ou métadonnée.
- `safeLookup` revalide l'adresse **au moment de la connexion** (agent HTTP dédié, keep-alive désactivé) : un nom qui change de résolution entre le contrôle et la socket est bloqué.
- Protocoles non HTTP(S) refusés ; taille et durée bornées.

**F8 — PDF**
- `fetchPdfLinks` : URL de page et chaque lien validés avant requête.
- `downloadPdf` : robots + limite par hôte, `Content-Type` compatible PDF, taille annoncée et réelle bornées (30 Mo), signature `%PDF-` exigée, nom nettoyé (`sanitizeFilename`), chemin confiné à `uploads/pdfs`, écriture `.part` puis `rename`, suppression du fichier partiel en cas d'échec.
- Une erreur remonte à l'appelant au lieu de renvoyer `[]` silencieusement.

## 3. Tests

```bash
cd backend && npx nest build && npx jest --runInBand
```

`54 suites / 433 tests` — **433 réussis, 0 échec**. Avant : 53 suites / 408 tests.

Les 25 nouveaux tests couvrent précisément : robots autorisé/interdit, `Allow` plus long, jokers et `$`, cache robots, 403/404/500, espacement par hôte, 429 avec rejeu et abandon, refus robots sans appel réseau, URL privée refusée, DNS → loopback, DNS → IP privée, DNS → IP publique, redirection vers IP privée, redirection vers hôte résolvant en localhost, blocage au moment de la connexion, corps trop volumineux, lecture bornée, nom de fichier (`../`, accents, `..`), PDF sans signature, PDF trop volumineux, PDF valide écrit sans `.part` résiduel.

## 4. Non-régression

- Connecteurs RSS et WEB : mêmes signatures publiques, mêmes clés de sortie (`title, url, content, publishedAt, contentHash`).
- La suite complète passe (qualification, déduplication, enrichissement, auth, sécurité).
- Les scripts locaux de collecte contrôlée compilent avec la nouvelle couche.

## 5. Limites et risques résiduels

1. `rss-parser` fait ses propres requêtes : le contrôle DNS s'applique avant l'appel et l'agent est fourni au scraping, mais `parseURL` n'accepte pas d'agent personnalisé. Une redirection interne pendant la lecture du flux reste théoriquement possible ; elle est documentée, pas corrigée.
2. Un `Crawl-delay` supérieur à 5 s ralentit fortement la collecte (comportement voulu).
3. Un site qui répond 5xx à `robots.txt` est exclu 5 minutes (choix RFC 9309).
4. Aucune collecte réelle n'a été lancée : le comportement sur Internet n'est pas observé (Chantier 2).
5. Le connecteur PDF ne convertit toujours pas le texte (`pdf-parse` absent) : hors périmètre, décision C non prise.

## 6. Données et configurations

Aucune base lue ou écrite, aucune migration, aucun schéma modifié. `backend/.env` et `JWT_SECRET` non lus, non modifiés. Aucun commit, aucun push.

## 7. Prochaine étape proposée

`C` — arbitrage sur l'extraction PDF (dépendance), avant `B` (lot réel). Le Chantier 2 ne doit être lancé qu'avec votre accord et un lot de sources explicitement autorisées.
