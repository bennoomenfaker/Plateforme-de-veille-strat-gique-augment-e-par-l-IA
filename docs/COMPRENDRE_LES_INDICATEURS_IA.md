# Comprendre les indicateurs IA de VeilleAI

> **Périmètre de ce document**
> Il décrit l'application **VeilleAI** — dépôt `bennoomenfaker/Plateforme-de-veille-strat-gique-augment-e-par-l-IA`,
> dossier local `workSpace/veille` (NestJS + React + PostgreSQL + Ollama/Mistral), qui est
> **la seule application déployée** derrière `http://veille.falta.tn:8080`.
>
> Le dossier `PFE_Veille_IA` (FastAPI + `static/index.html`) est un **prototype séparé**,
> non versionné dans ce dépôt, qui tourne uniquement en local sur `127.0.0.1:8000`.
> Il ne doit pas être confondu avec l'application déployée : ses champs et ses prompts
> sont différents (voir §7).

---

## 1. D'où viennent les chiffres affichés

Tous les indicateurs par article (`pertinence`, `confiance`, `sentiment`, `impact sur hypothèse`)
proviennent d'**un seul appel au LLM**, au moment de l'enrichissement :

| Étape | Fichier |
|---|---|
| Construction du prompt | `backend/src/ai-enrichment/prompt-templates/enrichment.prompt.ts` |
| Appel du modèle + parsing | `backend/src/ai-enrichment/ai-enrichment.service.ts` |
| Persistance | modèle Prisma `EnrichedItem` (`backend/prisma/schema.prisma`) |

Le modèle utilisé est enregistré dans `EnrichedItem.model_used` (ex. `mistral`) et la version
du prompt dans `EnrichedItem.prompt_version` (ex. `v1.0`). Ces deux champs servent à
l'audit : ils permettent de savoir avec quoi un chiffre a été produit, **pas** de le valider.

> **Point essentiel** : ce sont des **estimations auto-déclarées par le modèle de langage**.
> Ce ne sont ni des mesures statistiques, ni des taux de couverture, ni des vérités métier.
> Aucun de ces scores n'est comparé à une source externe ou à une annotation humaine.

---

## 2. Tableau de correspondance

| Affichage UI | Champ en base | Type | Producteur | Signification réelle |
|---|---|---|---|---|
| Pertinence 90 % | `relevance_score` | float 0–1 | LLM | Note que le modèle s'attribue sur « ce contenu concerne-t-il le projet ? » |
| Confiance 85 % | `confidence_score` | float 0–1 | LLM | Note que le modèle s'attribue sur « suis-je sûr de mon analyse ? » |
| POSITIF / NÉGATIF / NEUTRE | `sentiment` | string | LLM | Tonalité du contenu, **sans destinataire explicite** |
| Supportée / Contredite / À approfondir | `hypothesis_impact` | enum `HypothesisImpact` | LLM | Effet supposé du contenu sur une hypothèse |
| — | `hypothesis_id` | string? | code | Hypothèse réellement visée (voir §4) |

Enum `HypothesisImpact` (`backend/prisma/schema.prisma`) :

```
OPEN | PARTIALLY_SUPPORTED | SUPPORTED | CONTRADICTED | NEEDS_MORE_RESEARCH
```

Correspondance UI : `OPEN` → *Ouverte*, `PARTIALLY_SUPPORTED` → *Partiellement supportée*,
`SUPPORTED` → *Supportée*, `CONTRADICTED` → *Contredite*,
`NEEDS_MORE_RESEARCH` → *À approfondir*.

---

## 3. Ce que chaque indicateur mesure — et ne mesure pas

### 3.1 Pertinence (`relevance_score`)

- **Mesure** : la proximité sémantique perçue entre le contenu et le projet (thème, périmètre,
  mots-clés), telle que jugée par le LLM.
- **Ne mesure pas** : la qualité de la source, la fraîcheur, l'importance stratégique réelle,
  ni un pourcentage d'adéquation calculé. Un article hors zone géographique peut obtenir 90 %
  si son sujet ressemble au thème du projet.
- **Conséquence** : un score élevé veut dire « le modèle pense que c'est dans le sujet »,
  **pas** « c'est une opportunité » ni « c'est fiable ».

### 3.2 Confiance (`confidence_score`)

- **Mesure** : l'assurance que le modèle déclare avoir dans sa propre analyse.
- **Ne mesure pas** : la fiabilité de la source, la véracité de l'information, la précision
  de l'extraction. C'est une méta-évaluation du LLM sur lui-même, non calibrée.
- **Conséquence** : 85 % de confiance ne signifie pas « 85 % de chances que ce soit vrai ».
  Il ne faut pas présenter ce chiffre comme une garantie.

### 3.3 Sentiment (`sentiment`)

- **Mesure** : la tonalité générale du texte (positive / négative / neutre) selon le LLM.
- **Ne mesure pas** : l'effet pour **notre** société. Le prompt d'enrichissement de VeilleAI
  ne précise pas « du point de vue de notre société ». Un article peut donc être `NEGATIF`
  parce qu'il critique un **concurrent**, ce qui est en réalité une bonne nouvelle pour nous.
- **Différence avec le prototype** : `PFE_Veille_IA/app/ai/prompts.py` précise explicitement
  que le sentiment est celui ressenti par notre société ; le prompt de VeilleAI ne le fait pas.

### 3.4 Impact sur hypothèse (`hypothesis_impact`)

- **Mesure** : le jugement du LLM sur l'effet du contenu vis-à-vis d'une hypothèse du projet
  (soutient / contredit / ne tranche pas).
- **Ne mesure pas** : une preuve. Le contenu n'est pas rattaché à l'hypothèse concernée (voir §4),
  et le LLM ne cite pas de passage précis à l'appui.
- **Conséquence** : les libellés *Supportée* / *Contredite* sont des **hypothèses de lecture**,
  pas des conclusions validées. Dans l'interface, ils doivent être lus comme
  « le modèle estime que… ».

---

## 4. Anomalie connue : `hypothesis_id` toujours `null`

Dans `backend/src/ai-enrichment/ai-enrichment.service.ts`, l'enrichissement persiste
`hypothesis_id: null` de façon systématique : le modèle renvoie bien un
`hypothesis_impact`, mais **aucune hypothèse du projet n'est renseignée**.

Effets observés sur le projet « Cellule de veille Tunisie Booking » :

- Onglet Hypothèses : QCV1–QCV5 affichent **0 preuve, 0 %, statut Ouvert** ;
- Onglet Impacts : les compteurs `Supportée` / `Contredite` existent, mais sont agrégés
  au niveau du plan, sans lien avec une hypothèse précise ;
- `backend/src/insight-engine/hypothesis-insight.service.ts`, qui compte les preuves par
  hypothèse, ne trouve donc jamais rien à compter.

**Tant que ce champ n'est pas corrigé, aucun statut d'hypothèse affiché par l'application
ne doit être présenté comme une preuve métier.**

---

## 5. Conséquence sur les alertes

`backend/src/alertes/alertes.service.ts` déclenche les alertes sur des **seuils fixes**
appliqués à ces mêmes scores. Les seuls types réellement produits sont :

- `Score élevé` — `relevance_score` au-dessus d'un seuil ;
- `Contenu pertinent` — combinaison pertinence / sentiment ;
- `Hypothèse contredite` — `hypothesis_impact = CONTRADICTED`.

Une alerte « Score élevé » signifie donc « le LLM a noté cet article haut », pas
« cet article est stratégiquement important ». Les alertes héritent des limites ci-dessus
et ne constituent pas une validation.

---

## 6. Règles de lecture à appliquer dans l'UI et les rapports

1. Toujours qualifier ces valeurs d'**estimation IA** (infobulle, légende, mention dans les rapports).
2. Ne jamais écrire « 90 % de pertinence » comme un taux mesuré, ni « 85 % de confiance »
   comme une probabilité de vérité.
3. Ne jamais présenter *Supportée* / *Contredite* comme une preuve tant que `hypothesis_id`
   n'est pas renseigné (§4).
4. Pour le sentiment, préciser explicitement **pour qui** il est évalué (notre société,
   le concurrent, le marché) — le prompt actuel ne le fait pas.
5. Rappeler la date d'enrichissement (`enriched_at`) et le modèle (`model_used`) : un score
   sans sa date ni son modèle n'est pas interprétable.

---

## 7. Différences avec le prototype `PFE_Veille_IA`

| Aspect | VeilleAI (`workSpace/veille`, déployé) | `PFE_Veille_IA` (prototype local) |
|---|---|---|
| Stack | NestJS + React + Prisma | FastAPI + Jinja/`static/index.html` |
| Versionné | Oui, dépôt GitHub du PFE | **Non** (aucun `.git`) |
| Accès | `http://veille.falta.tn:8080` | `http://127.0.0.1:8000` |
| Champs d'analyse | `sentiment`, `relevance_score`, `confidence_score`, `hypothesis_impact` | `opportunites`, `menaces`, `score_impact`, `concurrent`, `categorie`, `recommandation` |
| Sentiment | Non orienté « notre société » | Prompt explicite : ressenti par notre société |
| Finalité | Application réelle avec collecte, jobs, alertes | Démonstration texte, données seedées |

Le prototype est plus proche du **vocabulaire métier attendu** (opportunité / menace /
concurrent / recommandation), mais il ne collecte pas réellement et n'est pas déployé.
Toute évolution de l'app réelle doit donc s'inspirer de son schéma, pas l'inverse.

---

## 8. Fichiers de référence

- `backend/src/ai-enrichment/prompt-templates/enrichment.prompt.ts`
- `backend/src/ai-enrichment/ai-enrichment.service.ts`
- `backend/prisma/schema.prisma` (modèles `EnrichedItem`, enum `HypothesisImpact`)
- `backend/src/insight-engine/hypothesis-insight.service.ts`
- `backend/src/alertes/alertes.service.ts`
- `backend/src/collection-engine/filters/keyword.filter.ts` (filtrage par mots-clés, sans gate géographique)
- `backend/src/collection-engine/collection.manager.ts` (périmètres ajoutés aux mots-clés)
