# VeilleAI — LOT 3 : confiance informationnelle

Branche locale `lot3-confiance-informationnelle`, commit `d290b3d`, empilé sur le lot 2. **Non poussé.**

## Appliquer (après les lots 1 et 2)

```bash
git switch -c lot3-confiance-informationnelle lot2-croissance-normalisee
git am lot3-confiance-informationnelle.patch
cd backend && npx prisma migrate deploy && npx prisma generate
git push -u origin lot3-confiance-informationnelle
```

## Règles (confidence-rules-v1, non calibrées)

| Confiance | Condition |
|---|---|
| Non déterminable | aucun document lié |
| Faible | moins de 2 sources indépendantes, ou ni qualité acceptable ni preuve |
| Élevée | au moins 3 sources, dont 2 de qualité élevée, une preuve vérifiée, aucune contradiction |
| Moyenne | les autres cas |

Qualité d'un document : source A/B ou CRAAP exactitude et autorité à 2 = élevée ; D/E ou un score 0 = réserve. Une dimension inconnue reste inconnue. Le niveau ne modifie jamais le score d'émergence.

Matrice (émergence élevée si score ≥ 0,5) :

| Émergence / confiance | Faible | Moyenne | Élevée |
|---|---|---|---|
| Faible | observer ou écarter avec motif | surveiller | surveiller |
| Élevée | vérifier et corroborer | investigation prioritaire | soumettre à validation |

## Livré

- CRAAP effectif : corrections humaines prises en compte, évaluations rejetées exclues.
- API `GET /insight-engine/weak-signals/:projectId/matrix`, et provenance enrichie (confiance, motifs, historique).
- Historique des décisions : auteur, date, motif, état précédent et nouveau, score et confiance du moment.
- Confiance et orientation affichées sur chaque signal actif (50 au maximum).

## Tests

- Jest : 1085 réussis, 180 ignorés, 18 échecs préexistants.
- Builds, les trois patchs à la suite, migrations sur PostgreSQL vide et injection Nest du module : OK.

## Limites

- Les contradictions viennent des preuves liées aux hypothèses, pas d'une analyse propre au signal.
- Seuils modifiables dans le code seulement, pas par projet.
- Admiralty Code (crédibilité 1 à 6) non implémenté.
- La matrice calcule les signaux un par un : performance à mesurer.
- Les boutons de revue et l'écran de provenance sont prévus au lot 6.
- Application complète non testée avec une vraie base.
