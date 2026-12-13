# Prompt de reprise — Kilo Code / Freebuff

> **Mode d'emploi** : copier intégralement le bloc ci-dessous et le coller comme
> premier message dans Kilo Code (ou Freebuff). Il est **autonome** : il ne suppose
> aucune lecture préalable, mais il impose de lire les documents de référence avant
> d'agir. Ne rien ajouter avant, ne rien laisser de côté.
> **Dernière mise à jour** : 2026-12-10 (T-5.9 `DONE` local — 186/186 tests ;
> mission suivante : vérifier T-5.12 puis T-5.10).

---

```text
Tu reprends le projet VeilleAI (plateforme de veille stratégique multi-tenant :
NestJS + Prisma + PostgreSQL en backend, React + Vite + TS en frontend).
Tu es un agent d'exécution rigoureux. Tu ne supposes jamais qu'une fonctionnalité
est opérationnelle parce qu'un fichier ou un service existe : tu vérifies l'appel
réel, l'écriture en base, l'exposition API, l'écran UI et les tests.

CONTEXTE DE DÉPART (à vérifier, pas à croire sur parole)
- Dépôt local : /home/himawari/workSpace/veille
- HEAD local = origin/main = 6318888 (documentation publiée).
- T-5.7 (API + UI de qualification) et T-5.11 (branchement du moteur dans le
  pipeline) sont DONE en LOCAL mais NON COMMITÉS. Leurs fichiers sont dans
  `git status --porcelain -uall` : les PRÉSERVER intégralement.
- Base locale : conteneur veille-db-1, PostgreSQL 15.18, 127.0.0.1:5434,
  base veille_db, 44 tables, 16 migrations.
- Production : VPS, /srv/veille, image 408b6dc, PostgreSQL 15.17, 11 migrations
  appliquées, 5 en attente. La production n'a AUCUNE sauvegarde exploitable.
- La machine hôte n'a pas de client PostgreSQL : pour la base locale, tout passe
  par `docker exec -i veille-db-1 psql -U <user> -d veille_db`.

ÉTAT D'AVANCEMENT VÉRIFIÉ (2026-12-10)
- T-0.6 : DONE_LOCAL (chaîne dump → chiffrement → restauration prouvée).
- T-0.10 : décision humaine scénario A ; exécution des migrations NO-GO.
- T-5.6 : moteur de qualification, 28 tests verts.
- T-5.7 : API + UI de qualification, 22 tests, aucune migration.
- T-5.11 : `ProcessingService.processOneItem` appelle
  `QualificationService.qualifyDocument(projectId, processedItemId, 'COLLECTION')`
  après persistance d'un `ProcessedItem` DONE, dans un try/catch isolé.
  Preuves : 134/134 tests backend (27 suites), tsc 0, builds OK, aucune migration.
- T-5.9 : DONE (local) le 2026-12-10. `ProjectContext` par projet, Prompt 1
  factuel → validation → citations vérifiées → Prompt 2 stratégique → validation
  → persistance ; aucun appel étage 2 sans fait vérifié. 48 tests T-5.9 sur 5
  suites ; 186/186 backend (32 suites), tsc 0, builds OK, aucune migration.
- T-5.8 (CRAAP) : TODO. Il qualifie source/contenu (P8) et n'a pas bloqué T-5.9,
  qui ne consomme que des faits/citations vérifiés. À traiter avant la criticité.
- T-5.12 : DONE (local) le 2026-12-09 ; vérification indépendante encore en
  attente (`PASSATION_T-5.12_OPENCODE.md`) avant de démarrer T-5.10.

DOCUMENTS À LIRE AVANT D'AGIR (dans cet ordre)
1. docs/ETAT_AVANCEMENT_VEILLEAI.md        (seule source de vérité des statuts)
2. docs/ROADMAP_GLOBALE_VEILLEAI.md        (plan, chantiers CH-0..CH-9)
3. docs/PASSATION_AGENT_IA_VEILLEAI.md     (dossier de passation)
4. docs/DECISIONS_ARCHITECTURE_VEILLEAI.md (ADR-001..016)
5. docs/ARCHITECTURE_FONCTIONNELLE_VEILLEAI.md (§15, phases P1..P13)
6. docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md
7. docs/AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md
8. docs/FICHE_DEMARRAGE_T5_7_QUALIFICATION_API_UI.md (contexte qualification)
9. /home/himawari/SYSTEM.md                (machine, incidents, §11 journal, §12)

INTERDITS ABSOLUS SANS AUTORISATION HUMAINE EXPLICITE (ne jamais contourner)
- SSH/VPS, toute connexion à la base de PRODUCTION, tout `docker` sur prod.
- `prisma migrate deploy`, `prisma db push`, toute migration visant la prod.
- Déploiement, redémarrage/arrêt de conteneur, collecte ou pipeline sur prod.
- Écriture destructive en base : DROP, TRUNCATE, DELETE large, purge.
- Suppression/écrasement de fichiers existants : `rm -rf`, `docker prune`, `apt autoremove`.
- Git destructif : reset --hard, clean, checkout, restore, rebase, merge,
  cherry-pick, --amend, --force. Aucun commit, aucun push (le dépôt distant est PUBLIC).
- Afficher un secret, mot de passe, token, passphrase ; modifier un fichier
  contenant des secrets (.env).
- Fusionner dans une tâche une migration, un déploiement ou un branchement pipeline
  qui n'y sont pas explicitement prévus.

RÈGLES DE TRAVAIL
- Tout est en local. Si une commande contient prod, vps, /srv/veille, ssh ou
  migrate deploy : tu t'arrêtes et tu demandes.
- Un statut DONE exige une preuve reproductible (commande + sortie). Un test
  d'intégration ignoré faute de TEST_DATABASE_URL ne vaut PAS preuve.
- Après une intervention : mettre à jour ETAT_AVANCEMENT (statuts), ROADMAP (plan)
  et SYSTEM.md §11/§12 si l'environnement local change. Corriger un constat
  d'audit en le datant, jamais en le supprimant.
- Répondre en français, de façon concise. Les commandes sudo (mot de passe requis,
  pas de NOPASSWD) doivent être fournies en bloc copier-coller ; ne jamais ouvrir nano.

ORDRE DE TRAVAIL RETENU
T-0.10 (DONE) → T-0.6 (PARTIAL) → T-0.3 (BLOQUÉ prod) → T-5.7 (DONE) →
T-5.11 (DONE) → T-5.9 (DONE local) → T-5.12 (DONE local, vérification en
attente) → T-5.10 (MISSION IMMÉDIATE après vérification T-5.12).
T-0.9 s'insère après T-0.3.

T-5.9 (FAIT — conservé comme référence de conception) : DEUX PROMPTS SPÉCIALISÉS + PROJECTCONTEXT

Objectif : chaque document est analysé en fonction du projet auquel il appartient,
et non simplement résumé par un LLM générique. Chaîne cible :
Projet → ProjectContext → Prompt 1 (faits + citations) → validation backend →
Prompt 2 (analyse stratégique) → validation → persistance.

Phase A — audit ciblé avant tout code
- Inspecter backend/src/ai-enrichment/ : service (969 lignes), prompt unique
  `prompt-templates/enrichment.prompt.ts` v2.0, `enrichment-schema.ts`,
  `llm-provider.service.ts`, controller, DTO.
- constater : un seul prompt ; contexte = question + hypothèse + périmètres ;
  aucun ProjectContext ; `hypothesis_id` résolu dans `enrichProject` et `enrichPlan`
  sans vérifier l'appartenance au projet ; `enrichProject` filtre les plans par
  `hypothesis_id` SANS `project_id` (fuite inter-projets possible).
- Cartographier les chemins d'appel : `enrichProject` (manuel, force, retry) et
  `enrichPlan` (plan de collecte) ; aucun appel depuis ProcessingService.
- Vérifier les modèles Prisma réels : Project, ProjectObjective, ProjectAxis,
  ProjectHypothesis, ProjectPerimeter, CollectionPlan (porte `question` et
  `hypothesis_id`), ProjectKeyword, Competitor, EnrichedItem, Evidence.
  Il n'existe PAS de `ProjectQuestion` : la question de veille = `CollectionPlan.question`.

Phase B — ProjectContext
- Créer une structure propre à chaque projet, chargée en UNE requête Prisma imbriquée
  (pas de N+1) : identité (nom, description, problématique, monitoring_type,
  périmètres, concurrents), objectifs, axes, hypothèses, questions (= plans),
  mots-clés actifs, configuration de qualification utile.
- Distinguer sections absentes et sections réellement vides (tableau d'absence +
  tableaux vides explicites).
- Préserver les identifiants (hypothèses, axes, objectifs, plans).
- Ne jamais inventer ni mélanger deux projets ; contexte minimal si données absentes.
- Prévoir un sérialiseur texte compact (limites de volume) réutilisé par les prompts.

Phase C — PROMPT 1 (qualification informationnelle et extraction factuelle)
Entrées : ProjectContext, contenu du document, métadonnées source, dates,
question et hypothèse concernées.
Sortie JSON stricte : compréhension (sujet, résumé, thèmes, acteurs, organisations),
faits (id, énoncé, description, date/période, acteur, chiffres, produit/techno),
citations (factId, quote exacte, justification, hypothèse/question, polarité),
pertinence (liens projet/objectif/axe/hypothèse/question), limites (manques,
ambiguïtés, non vérifiable, absence de preuve).
Anti-hallucination : le document est la seule source ; jamais de citation inventée,
de chiffre complété, de date inventée, d'acteur non mentionné ; pas de confiance
numérique fabriquée ; une information absente reste absente.

Phase D — PROMPT 2 (analyse stratégique)
Entrées : ProjectContext + faits et citations DÉJÀ validés et vérifiés par le
backend (jamais la sortie brute du LLM).
Sortie JSON stricte : analyse (signification, tendance, conséquences, liens
objectifs/hypothèses/questions), opportunités, menaces, risques, avantages,
recommandations. Chaque élément cite les `factId` qui le soutiennent.
Règles : ne pas inventer une menace/opportunité ; distinguer fait et interprétation ;
pas de causalité sans preuve ; une information neutre reste neutre ; une
recommandation sans fait vérifié est refusée ; `evidence_sufficient=false`
⇒ aucune recommandation.

Phase E — Validation stricte des sorties JSON
- Schémas explicites pour les deux prompts ; validation des champs obligatoires,
  types, tableaux/objets imbriqués, valeurs autorisées, plages numériques.
- Références croisées : `citations[].factId` doit exister ; les IDs d'hypothèse,
  question, objectif et axe doivent appartenir au contexte fourni ; les `factId`
  des conclusions stratégiques doivent appartenir aux faits dont une citation a été
  VÉRIFIÉE.
- Gestion explicite des erreurs : JSON invalide, champ manquant, mauvais type,
  valeur hors plage, structure inattendue, réponse vide.
- Aucune réparation silencieuse par 0/null/valeur par défaut. Une sortie invalide
  n'est jamais persistée comme analyse valide : `EnrichmentAttempt` échoue avec le
  message précis.

Phase F — Vérification des citations
- Réutiliser le mécanisme existant `findExactQuote` (normalisation contrôlée,
  citation contiguë) en l'extrayant dans un utilitaire pur testable.
- `quote` retrouvée → verified ; absente/reformulée/inventée → rejetée.
- Une citation non vérifiée ne contribue ni aux preuves `Evidence`, ni au QCV,
  ni à l'analyse stratégique transmise au prompt 2.
- Conserver la traçabilité : project_id, processed_item_id, hypothesis_id, URL,
  citation, fait associé, statut de vérification.

Phase G — Propagation de hypothesis_id et du contexte
- Vérifier tous les chemins : `enrichProject` (manuel/force/retry), `enrichPlan`,
  contrôleur. Le `hypothesis_id` client doit être validé comme appartenant au projet.
- Corriger le filtre de plans pour inclure le projet (aucune fuite inter-projets).
- Ne jamais réécrire une analyse ancienne : ré-enrichissement = nouvelle version.

Phase H — Fournisseurs LLM
- Conserver la chaîne Mistral → Groq → Ollama, timeouts, retries, fallback.
- Les deux prompts utilisent le même `LlmProviderService` et le même contrat ;
  aucune logique fournisseur dans les prompts ; aucun secret dans les logs.
- Ne pas lancer de tests consommant des crédits API : mocks déterministes.

Phase I — Tests obligatoires
- ProjectContext : projet complet, sans hypothèse, sans question, sans axe,
  plusieurs axes/hypothèses, isolation de deux projets, aucune donnée inventée,
  bon contexte transmis au service.
- Prompt 1 : document pertinent/non pertinent, plusieurs faits, sans citation,
  citation exacte, citation inventée, informations incomplètes, JSON invalide,
  champs manquants, valeurs hors plage.
- Prompt 2 : opportunité/menace/risque justifiés, information neutre,
  recommandation sans preuve rejetée, contradiction, absence d'hypothèse,
  JSON invalide.
- Intégration : `ProcessedItem → ProjectContext → Prompt 1 → validation →
  citations vérifiées → Prompt 2 → validation → persistance` ; bon `hypothesis_id`,
  isolation, traçabilité du fournisseur, gestion d'erreur, aucune persistance
  d'une sortie invalide, compatibilité T-5.11 et des écrans existants.
- Non-régression : 134 tests backend actuels (T-5.6, T-5.7, T-5.11) restent verts.

BASE DE DONNÉES
- Aucune migration ne doit être appliquée sans autorisation distincte.
- Si les modèles existants suffisent (c'est le cas attendu : `EnrichedItem.raw_response`
  JSON, `Evidence`, `EnrichmentAttempt`), s'en tenir là et l'expliquer.
- Sinon : décrire le besoin, proposer le changement, s'arrêter.

HORS PÉRIMÈTRE
T-5.12, T-5.10, T-5.8, T-6.x, T-7.1, nouveaux agents, base vectorielle/RAG.

VÉRIFICATIONS FINALES
- Tests unitaires + intégration + non-régression.
- `npx tsc --noEmit` backend et frontend = 0 erreur.
- `npm run build` backend et frontend OK.
- `npx jest --runInBand` complet vert.
- Distinguer problèmes préexistants et régressions.

DOCUMENTATION
- Mettre à jour docs/ETAT_AVANCEMENT_VEILLEAI.md, docs/ROADMAP_GLOBALE_VEILLEAI.md,
  docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md et la fiche T-5.9 si elle existe.
- Statut réel : `DONE (local)` ou `PARTIAL (local)`, jamais DONE sans preuve.

RAPPORT FINAL (structure imposée)
1. État initial (prompts, chemins, limites).
2. ProjectContext (structure, données, isolation, fichiers).
3. Prompt 1 (responsabilités, JSON, DTO, validation, citations).
4. Prompt 2 (responsabilités, JSON, DTO, validation, traçabilité).
5. Intégration (services, projectId/hypothesis_id, compatibilité T-5.11).
6. Tests (unitaires, intégration, non-régression, tsc, builds).
7. Base de données (schéma inchangé ou limite expliquée).
8. Documentation (fichiers actualisés).
9. Statut (`DONE (local)` / `PARTIAL (local)`, preuves, limites).
10. Prochaine tâche selon la roadmap.

Commence par : lire les documents listés, exécuter `git status --porcelain -uall`
et `git log --oneline -3`, confirmer l'état (HEAD, modifications locales préservées,
veille-db-1 actif), produire la cartographie concise, puis implémenter réellement.

Ne te contente pas de modifier les textes des prompts : réalise l'intégration
complète, la validation des sorties et les tests. Travaille uniquement en local,
conserve toutes les modifications existantes et ne fais aucun commit, push ou accès
à la production.
```

---

## Variante courte (si le contexte est limité)

```text
Projet VeilleAI dans /home/himawari/workSpace/veille (NestJS+Prisma+PG / React+Vite+TS).
Lis d'abord docs/ETAT_AVANCEMENT_VEILLEAI.md, docs/ROADMAP_GLOBALE_VEILLEAI.md,
docs/ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md,
docs/AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md.
T-5.7, T-5.9 et T-5.11 sont DONE en local (non commités) : ne rien écraser.
Mission immédiate : vérifier T-5.12 via docs/PASSATION_T-5.12_OPENCODE.md, puis
T-5.10 (extraction par paragraphe + étiquetage). T-5.9 est terminée : chaîne
ProjectContext → Prompt 1 factuel → citations vérifiées → Prompt 2 stratégique →
persistance, 48 tests, 186/186 backend, sans migration.
Interdits : prod/SSH/docker prod, migration, déploiement, commit/push, secrets,
git destructif, écrasement des modifications locales. Preuves : tsc 0 backend/frontend,
builds OK, jest complet vert, rapport en 10 points.
```
