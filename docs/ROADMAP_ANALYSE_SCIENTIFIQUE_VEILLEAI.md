# Roadmap — analyse scientifique de l'information — VeilleAI

> **⚠️ Document historique (2026-12-06).** Ce document décrit les phases
> scientifiques `P1`–`P13` et un découpage `Phase 0`–`Phase 7` qui ne doit plus être
> utilisé pour le suivi. La référence canonique est
> [`ROADMAP_GLOBALE_VEILLEAI.md`](./ROADMAP_GLOBALE_VEILLEAI.md) (`CH-0`…`CH-9`,
> `T-x.y`) ; la table de correspondance est dans
> [`ETAT_AVANCEMENT_VEILLEAI.md`](./ETAT_AVANCEMENT_VEILLEAI.md) §6. Le contenu
> scientifique reste valable.

> **Date** : 2026-12-05
> **Objet** : proposer un plan d'évolution **sans exécution** pendant cette mission, en
> réconciliant les constats de l'audit avec la roadmap existante
> (`docs/PLAN_AMELIORATION_VEILLEAI.md`).
> **Règle** : chaque phase est décrite par son objectif, ses livrables, ses critères
> d'acceptation et ses dépendances. **Aucune ligne de cette roadmap n'a été implémentée.**
> **Statut** : proposition soumise à autorisation.

---

## 0. Principes directeurs

1. **Ne pas fusionner les indicateurs** : pertinence, fiabilité, crédibilité, criticité,
   force du signal et bruit restent séparés, stockés et affichés avec justification.
2. **Mesurer avant de scorer** : aucune métrique publiée sans dénominateur ni protocole.
3. **Brancher l'existant avant d'ajouter** : le moteur de qualification P3.3 est prêt ; il
   doit être exposé avant toute nouvelle sophistication.
4. **Toute correction passe par un test** ; toute suppression exige une justification et une
   autorisation explicite.
5. **Reproductibilité** : version de prompt, modèle, configuration et corpus conservés.

---

## 1. État de départ (rappel)

| Acquis solide | Dette bloquante |
|---|---|
| Collecte RSS/WEB/PDF + dédup hash | Pipeline non orchestré |
| Traitement HTML + langue | Pas d'OCR, pas de segmentation |
| Enrichissement LLM Mistral→Groq→Ollama | Sortie LLM non validée (P0) |
| Preuves à citation exacte | Fidélité `claim`/citation non vérifiée |
| QCV pondéré + indépendance | Seuils non paramétrables |
| Registre de fiabilité A–E versionné | Peu peuplé |
| Qualification P3.3 testée | **Non branchée** |
| Tendances / signaux / anomalies | Bugs signaux faibles ; pas de significativité |
| Dashboards / rapports / alertes | `analyseProject` stub ; seuils fixes |

---

## 2. Phases

### Phase 0 — Sécuriser et fiabiliser la base (P0)

**Objectif** : éliminer les risques qui invalident toute mesure ultérieure.

**Livrables**
1. Validation de schéma de la sortie LLM (zod/ajv) avec clamp des plages (`relevance`,
   `confidence`, `sentiment`, `hypothesis_impact`).
2. Application systématique de `OrgAccessService.assertProjectRead/Write` sur **tous** les
   endpoints projet.
3. Suppression du repli `'SECRET_KEY_SUPER_FORTE'` : échec au démarrage si `JWT_SECRET`
   absent.
4. Vérification `.gitignore` et rotation des clés exposées dans `.env`.

**Critères d'acceptation**
- Une sortie LLM hors schéma est rejetée et journalisée, jamais stockée.
- Un test d'accès croisé (projet A → projet B) renvoie 403 sur chaque endpoint.
- Le démarrage échoue sans `JWT_SECRET`.
- `npm test` vert (y compris `scheduler.service.spec.ts` corrigé ou retiré du run par défaut).

**Dépendances** : aucune. **Risque** : rupture de compatibilité sur des données existantes →
prévoir une passe de validation tolérante (valeurs invalides → `null`, jamais de réécriture
silencieuse).

---

### Phase 1 — Brancher la qualification (P1)

**Objectif** : rendre opérationnelle la décision `KEEP` / `REVIEW` / `EXCLUDE`.

**Livrables**
1. Controller `qualification` : `POST /projects/:id/qualify`, `GET /projects/:id/qualifications`.
2. Appel de `QualificationService` dans le flux de traitement (après `ProcessedItem`).
3. Externalisation de la liste de pays de `geo-matcher.ts` en configuration projet.
4. Écran de revue des décisions + raisons, avec possiblité de re-qualifier.
5. `DocumentQualification` alimenté en base.

**Critères d'acceptation**
- Chaque `ProcessedItem` traité reçoit une décision traçable.
- La géographie n'est plus limitée aux 24 pays codés en dur.
- L'écran affiche décision, raisons, `config_hash`, version.
- Les tests `08` (idempotence) tournent en CI.

**Dépendances** : Phase 0 (validation d'entrée). **Risque** : volumétrie de `DocumentQualification`
→ prévoir rétention/purge documentée.

---

### Phase 2 — Orchestrer le pipeline (P1)

**Objectif** : supprimer le pilotage manuel étage par étage.

**Livrables**
1. Un orchestrateur (service ou job) : `collecte → traitement → qualification → enrichissement
   → insights`.
2. Statut par étape et reprise sur erreur (idempotence).
3. Planification configurable par projet (fréquence déjà présente dans `Project.frequency`).
4. Journal d'exécution (`PipelineRun`) — **nouveau modèle**, donc migration à valider.

**Critères d'acceptation**
- Un projet planifié s'exécute de bout en bout sans intervention.
- Une étape en échec n'entraîne pas de doublons ni de perte.
- Le journal permet de rejouer une étape.

**Dépendances** : Phases 0 et 1. **Risque** : coût LLM → quota et budget par projet.

---

### Phase 3 — Qualité de la mesure (P1/P2)

**Objectif** : rendre les indicateurs défendables scientifiquement.

**Livrables**
1. Corpus doré (~50 documents) stratifié, annoté par 2 analystes.
2. Calcul précision / rappel / F1 de la qualification et de la pertinence, **avec dénominateurs
   explicites**.
3. Taux de bruit (doublons + incomplets + publicités + hors périmètre) persisté par job.
4. Accord inter-annotateurs (kappa / alpha) avant publication.
5. Rejouabilité : script d'évaluation versionné.

**Critères d'acceptation**
- Un rapport d'évaluation reproductible existe.
- Chaque métrique affiche son dénominateur.
- Le taux de bruit est disponible avant/après filtrage.

**Dépendances** : Phase 1 (décisions réelles à évaluer). **Risque** : coût d'annotation →
échantillon réduit mais stratifié.

---

### Phase 4 — Crédibilité du contenu et fidélité (P2)

**Objectif** : distinguer fiabilité de source et crédibilité de contenu.

**Livrables**
1. Grille CRAAP de contenu (champs séparés) ou équivalent documenté.
2. Vérification de fidélité `claim` ↔ citation (NLI ou second LLM contrôlé), avec score.
3. Traçabilité du modèle et des paramètres **au niveau preuve**.
4. Signalement des citations acceptées mais sémantiquement non fidèles.

**Critères d'acceptation**
- La crédibilité de contenu est un indicateur distinct, justifié, jamais fusionné avec la
  fiabilité.
- Un `claim` non fidèle est détecté sur un échantillon de contrôle.

**Dépendances** : Phase 0 (schéma), Phase 3 (évaluation). **Risque** : faux négatifs NLI →
double lecture sur échantillon.

---

### Phase 5 — Criticité du risque (P2)

**Objectif** : prioriser par `Probabilité × Impact`, sans jamais produire de criticité sans
risque identifié.

**Livrables**
1. Modèle `Risk` : `probability` (1–5), `impact` (1–5), `criticality = P × I`, justification,
   horizon, source, preuves liées.
2. Matrice 5×5 dans l'UI et le rapport.
3. Règle : une criticité n'est calculable que si probabilité **et** impact sont justifiés.

**Critères d'acceptation**
- Aucune criticité n'est affichée pour un article sans risque identifié.
- La matrice respecte les seuils (1–4, 5–9, 10–14, 15–25).
- `hypothesis_impact` et `Anomaly.severity` restent distincts de la criticité.

**Dépendances** : Phases 0 et 1. **Risque** : subjectivité P/I → protocole d'annotation.

---

### Phase 6 — Analyse plus fine (P2)

**Objectif** : passer de l'article au fait.

**Livrables**
1. Segmentation en paragraphes + offsets (et page PDF).
2. Extraction d'informations élémentaires rattachées à un passage.
3. Similarité sémantique pour l'indépendance (détecter les reformulations).
4. Tests de significativité sur tendances/anomalies (z-score, IC).
5. Correction des bugs signaux faibles (`entityType`, `itemIds`, historique).

**Critères d'acceptation**
- Une preuve pointe un passage précis (offsets).
- Deux reformulations du même communiqué comptent pour une voix.
- Les signaux faibles conservent leur historique.

**Dépendances** : Phases 1, 2, 3. **Risque** : complexité → livrer par incréments.

---

### Phase 7 — Nettoyage et unification (P3)

**Objectif** : réduire la dette sans casser.

**Livrables**
1. Factorisation `GRADE_SCORES` et défauts QCV.
2. Suppression du pipeline legacy (`EtlService`, `RawData`, `WatchResult`) — **avec
   justification et autorisation**.
3. Suppression des méthodes mortes (`detectSentiment`, `detectTrend`, `extractKeywords`).
4. Suppression du score `INDIRECT` mort ou activation explicite.
5. Paramétrage des seuils d'alerte et QCV par projet.

**Critères d'acceptation**
- Aucune régression fonctionnelle (tests verts).
- Aucune donnée supprimée sans sauvegarde ni autorisation.

**Dépendances** : Phases 0–6. **Risque** : suppression accidentelle → revue de code obligatoire.

---

## 3. Séquençage recommandé

```
Phase 0 (P0) ──▶ Phase 1 (P1) ──▶ Phase 2 (P1)
                      │                 │
                      ├──▶ Phase 3 (P1/P2)
                      │        │
                      │        ├──▶ Phase 4 (P2)
                      │        └──▶ Phase 6 (P2)
                      └──▶ Phase 5 (P2)
                                   │
                              Phase 7 (P3, en continu)
```

- **0 → 1 → 2** : rend le système sûr et autonome.
- **3** : rend la mesure crédible.
- **4, 5, 6** : enrichissent l'analyse une fois la base fiable.
- **7** : en continu, sous autorisation.

---

## 4. Réconciliation avec la roadmap existante

| Élément `PLAN_AMELIORATION_VEILLEAI.md` | Statut audit | Action proposée |
|---|---|---|
| QCV pondéré (P1) | ✅ implémenté | Maintenir, rendre seuils paramétrables (Ph. 7) |
| Preuves / indépendance (P2) | ✅ implémenté | Ajouter similarité sémantique (Ph. 6) |
| Qualification (P3) | 🟡 moteur prêt, non branché | **Brancher (Ph. 1)** |
| Matrice criticité (P11/P12) | ❌ | Phase 5 |
| Précision / rappel (jeu annoté) | ❌ | Phase 3 |
| Bruit / faux positifs | ❌ | Phase 3 |
| Checklist « aucun hardcode Tunisie/Algérie/France » (ligne 92) | ❌ fausse | Corriger la doc ; externaliser la géo (Ph. 1) |
| Pipeline legacy | ⚠️ mort | Phase 7 |

**Action documentaire immédiate (hors code)** : mettre à jour la checklist de
`PLAN_AMELIORATION_VEILLEAI.md:92` pour refléter la présence de `geo-matcher.ts` et
`text-normalize.ts`.

---

## 5. Indicateurs de succès de la roadmap

| Indicateur | Cible |
|---|---|
| Décisions de qualification tracées | 100 % des documents traités |
| Métriques avec dénominateur explicite | 100 % des métriques publiées |
| Pipeline autonome | exécution de bout en bout planifiée |
| Précision / rappel mesurés | sur corpus doré ≥ 50 documents |
| Criticité | uniquement avec P et I justifiés |
| Tests verts | 100 % (hors tests d'intégration conditionnels documentés) |
| Secrets | aucun repli en dur |

---

## 6. Ce qui reste interdit sans autorisation explicite

- Toute modification de schéma Prisma.
- Toute migration ou backfill réel.
- Toute suppression de code/données (pipeline legacy, méthodes mortes, dossier éventuel).
- Tout commit, push ou déploiement.
- Toute implémentation de phase de cette roadmap.

Cette roadmap est une **proposition**. Elle ne sera exécutée qu'après validation explicite.

---

## 7. Renvois

- Fonctionnel : `FONCTIONNEL_VEILLEAI.md`
- Méthodologie : `METHODOLOGIE_SCIENTIFIQUE_ANALYSE_INFORMATION.md`
- Formules : `FORMULAIRES_SCIENTIFIQUES_ET_INDICATEURS.md`
- Architecture : `ARCHITECTURE_TECHNIQUE_ANALYSE_INFORMATION.md`
- Audit : `AUDIT_FONCTIONNALITES_ANALYSE_VEILLEAI.md`
