# VeilleAI — LOT 2 : moteur de signaux faibles

Branche locale `lot2-croissance-normalisee`, commit `b215917`, empilé sur le lot 1. **Non poussé.**

## Appliquer (après le lot 1)

```bash
git switch -c lot2-croissance-normalisee lot1-independance-tracabilite
git am lot2-croissance-normalisee.patch
cd backend && npx prisma migrate deploy && npx prisma generate
git push -u origin lot2-croissance-normalisee
```

## Méthodes

- Part du corpus : f = documents du sujet / documents collectés. G = min(1, max(0, (f récent − f réf.) / f réf. / 5)).
- G = inconnu (contribution 0) si la référence est nulle ou si un corpus compte moins de 5 documents.
- Z robuste hebdomadaire = 0,6745 × (x − médiane) / MAD, au moins 6 semaines de référence, indéfini si MAD = 0. **Informatif, hors score.**
- Signal non redétecté : score conservé, `stale_since` renseigné, plus d'alerte.
- `legacy_score` = formule d'origine, pour comparer.

Les seuils (5 documents, 6 semaines, saturation à 5) sont des choix heuristiques **non calibrés** (lot 7).

## Tests

- Jest : 1078 réussis, 180 ignorés, 18 échecs préexistants.
- Builds, les deux patchs à la suite et les migrations sur PostgreSQL vide : OK.
- Attentes modifiées : les tests A et B (corpus composé du seul sujet) donnent maintenant une croissance de 0 ; le test des dates a reçu des URL, car sans provenance ni croissance le score passait sous 0,30.

## Limites

- Les petits projets détecteront moins de signaux.
- Le repli sur la date d'enrichissement peut fausser le corpus d'une période.
- Nouveauté sémantique non ajoutée : aucun modèle d'embeddings n'a été trouvé ; à justifier sur un corpus annoté avant d'ajouter une dépendance.
- Z classique non implémenté.
- Tendances et anomalies restent sur des comptes bruts (lot 4).
- Application complète non testée avec une vraie base.
