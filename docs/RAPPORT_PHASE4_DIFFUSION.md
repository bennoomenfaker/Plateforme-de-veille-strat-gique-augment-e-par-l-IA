# Rapport final — Phase 4 Diffusion stratégique VeilleAI

Date : 2026-12-27 · Branche : `main` · Base : `d20bbb51e61db9e1e60e30d63cecfd505b71a0c8`

## État initial constaté (audit Lot 1)

- `Alert` existait (message, isRead, severity, alert_type, source_entity, explanation Json, dedup_key, is_validated) avec génération déterministe `evaluateStrategicAlerts` (risques critiques ≥15, hypothèses QCV contredites, insights validés, signaux faibles multi-sources) et cron horaire documentaire.
- `MailService` nodemailer existait (welcome/invitation/reset + alerte score simple, retry 3× sans trace).
- Aucun modèle Notification / préférences / historique de diffusion ; aucun cycle de vie complet ; aucun digest ; dashboards frontend non segmentés par rôle.
- Rôles existants : `OrgRole` (PROPRIETAIRE, MANAGER, EQUIPE_VEILLE, LECTEUR) + `OrgAccessService` — réutilisés tels quels.

## Fonctionnalités déjà existantes (réutilisées, non réécrites)

Génération d’alertes déterministe et idempotente, validation `is_validated`, marquer lu, compteur non-lues (layout), transport SMTP + retry existant, pages Alertes/Dashboard, QCV/CRAAP (inchangés).

## Fonctionnalités corrigées

- Déduplication des alertes documentaires fragiles (`message contains`) : conservée pour compatibilité, le chemin stratégique utilise `dedup_key` structuré.
- E-mail d’alerte « score seul » remplacé fonctionnellement par un e-mail stratégique détaillé tracé (l’ancien `sendAlertEmail` reste pour le chemin documentaire historique).

## Fonctionnalités ajoutées (par lot)

| Lot | Ajout | Commit |
|---|---|---|
| 1 | Modèles `Notification`, `UserNotificationPreference`, `DeliveryHistory` + cycle de vie `Alert` (migration idempotente additive) | `514e62d` |
| 2 | Cycle de vie gardé (DETECTED→…→ARCHIVED), rejet motivé, affectation membre/propriétaire, accusé/résolution, historique, endpoints lifecycle/detail/transition | `de5422c` |
| 3 | Notifications internes + préférences (canaux, sévérité min., projets, silences, fréquence), branchement best-effort | `649fb1a` |
| 4 | E-mail stratégique HTML+texte tracé `SENT_TO_PROVIDER` (jamais « livré »), anti-doublon, échecs FAILED, endpoint deliveries | `73f3a10` |
| 5 | Synthèses quotidienne/hebdomadaire (crons 07:00), jamais de digest vide, dedup par période | `37b7eee` |
| 6 | Dashboards backend `groupBy` réels par projet/rôle, endpoints dashboard | `086a232` |
| 7 | Centre d’alertes frontend (Alertes/Notifications/Préférences, détail + actions) | `e78bc9e` |
| 8 | Section « Vue par rôle » dans le dashboard existant | `b1b63cb` |
| 9 | Design system palette Cetacean/Lavender/Ghost (`--va-*` remappées + mode clair optionnel) | `e8eaa36` |
| 10 | Validation complète + ce rapport | (ce commit) |

## Modifications backend / frontend / base de données

- Backend : `alertes/*` étendu, nouveau module `notifications/*` (service, controller, email-dispatch, digest, dashboard), `MailService.sendStrategicAlert` (réutilise transport+retry), `AppModule` (+NotificationsModule).
- Frontend : `AlertesPage` restructurée, section rôle dans `DashboardPage`, services API étendus, `index.css` palette.
- Base : 1 migration additive idempotente (`20261227120000_phase4_diffusion_lot1`), aucune suppression, aucun impact `Evidence.weight`/CRAAP/QCV. Aucune bibliothèque ajoutée.

## Tests exécutés et résultats

- Suite backend complète : **885 passed / 200 skipped** (skips préexistants), 0 échec.
- Tests ciblés Phase 4 : alertes 9/9, notifications 6/6, e-mail 5/5, digest 4/4, dashboards 4/4.
- `tsc --noEmit` OK, builds backend + frontend OK (alerte bundle >500 kB préexistante, non bloquante).
- Scan secrets sur le diff Phase 4 : aucun secret.

## Tests non exécutés et raisons

- Envoi SMTP réel : non exécuté (aucun serveur SMTP de test dans cet environnement) — le chemin est couvert par tests unitaires avec transport mocké (succès, échec, doublon, préférences). À valider en recette avec un vrai SMTP.
- Parcours navigateur E2E réels (clic par clic) : non exécutés faute d’environnement applicatif démarré ici ; les API et pages sont buildées et testées unitairement. À valider en recette.
- Migration appliquée sur base réelle : le SQL est idempotent et validé par `prisma validate/generate` ; l’application `migrate deploy` doit être faite sur l’environnement cible.

## Limites restantes

- Couleurs inline historiques (~400 occurrences) migrées progressivement vers les tokens palette ; les nouvelles surfaces Phase 4 utilisent déjà la palette.
- Pas de WebSocket (polling React Query) — choix sobre assumé du brief.
- Rôle « Direction » mappé sur `PROPRIETAIRE` d’organisation ; le propriétaire direct d’un projet individuel est « Responsable veille ».
- Pas d’accusé de lecture e-mail (impossible sans fournisseur adapté) : statut honnête `SENT_TO_PROVIDER`.

## Statut par fonctionnalité

- Génération + explication des alertes : **TERMINÉE ET VALIDÉE**
- Cycle de vie + affectation + historique : **TERMINÉE ET VALIDÉE**
- Notifications internes + préférences : **TERMINÉE ET VALIDÉE**
- E-mail détaillé + fiabilisation tracée : **IMPLÉMENTÉE, VALIDATION PARTIELLE** (SMTP réel à recetter)
- Synthèses quotidiennes/hebdomadaires : **TERMINÉE ET VALIDÉE** (hors envoi SMTP réel)
- Dashboards par rôle (backend + frontend) : **TERMINÉE ET VALIDÉE**
- Design system palette : **IMPLÉMENTÉE, VALIDATION PARTIELLE** (migration inline progressive)
- E2E navigateur réels : **NON IMPLÉMENTÉE** dans cet environnement (à recetter)

## Commits Phase 4 (vérifiés sur GitHub)

`514e62d` · `de5422c` · `649fb1a` · `73f3a10` · `37b7eee` · `086a232` · `e78bc9e` · `b1b63cb` · `e8eaa36` · Lot 10 (ce rapport). SHA local = SHA distant vérifiés à chaque lot.
