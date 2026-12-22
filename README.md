# Sporthèque : Carnet de quart

Site web pour l'équipe d'entretien de la Sporthèque (Gatineau) : la liste de tâches de chaque quart,
les signalements et l'horaire de l'équipe. Il s'ouvre dans le navigateur; rien à installer.

- Site avec le serveur (comptes, historique) : https://sportheque-checklist.netlify.app/
- Copie GitHub Pages, mise à jour à chaque envoi sur `main` : https://aeonchiron.github.io/sportheque-checklist/
  Elle utilise le même serveur Netlify : mêmes comptes, même historique.
- Pour le superviseur : [GUIDE-SUPERVISEUR.md](GUIDE-SUPERVISEUR.md). Pour continuer le travail : [HANDOFF.md](HANDOFF.md).

## Ce que ça fait

- **Employé** : son quart se bâtit tout seul à partir du manuel. Il coche, marque « Pas pu faire » avec une raison,
  signale un problème (3 photos au plus), puis termine le quart. Il peut le corriger pendant 12 h.
- **Superviseur** : « Hier en bref », les signalements, les rapports, l'horaire, les tâches spéciales et l'équipe.
- **Mode formation** : une équipe inventée, dans le navigateur seulement. Rien n'est envoyé; tout s'efface en quittant.
- **Sans réseau** : le quart et les signalements restent sur le téléphone et partent au retour du réseau, une seule fois.
- Aucun courriel n'est envoyé (`emailAlerts: false`). Un problème urgent alerte les superviseurs qui ont activé les avis.

## Planification (`js/planner.js`)

- Horaires de référence (7 h 30 à 15 h 30, 16 h 30 à 23 h) : ceux du manuel, à la minute.
- Autres heures : même ordre, mêmes durées; ce qui n'entre pas va dans « Si tu as du temps ».
- Repas de 1 h au-delà de 5 h de présence, un seul par quart. Pause de 15 min dès 4 h.
- Rotation A, B, C continue (semaine 1 : lundi 19 octobre 2026). Compost le soir à 19 h.

## Réglages

Dans `js/config.js` : horaires proposés, superviseurs, adresse du serveur (`api`), début du cycle.
Dans Netlify (variables d'environnement, jamais dans le code) :

| Variable | Rôle |
|---|---|
| `EMPLOYEE_CODE` | code d'inscription des employés |
| `SUPERVISOR_CODE` | code d'inscription des superviseurs, toujours demandé |
| `ADMIN_CODE` | code de l'administrateur |
| `OPEN_SIGNUP` | `yes` : les employés s'inscrivent sans code; `no` : leur code est demandé |

Un code changé dans l'app par l'admin passe avant celui de Netlify.

## Développement

```sh
npm ci
npm run dev   # http://localhost:3000, données en mémoire (codes d'essai : equipe / patron)
npm run sw    # après chaque changement : refait la liste des fichiers hors ligne
npm test
```

Netlify publie seulement si le message du commit contient `[netlify]` (ça utilise des crédits).

## Fichiers

- `js/app.js`, `index.html`, `styles.css`, `js/i18n.js` : l'interface, en français et en anglais
- `js/manual.js`, `js/planner.js`, `js/method.js` : le manuel, le plan des quarts, La méthode
- `js/auth.js`, `js/board.js`, `js/problems.js`, `js/photos.js` : comptes, quarts, signalements, photos
- `js/fictive.js` : l'équipe inventée du Mode formation
- `netlify/lib/api.mjs`, `netlify/functions/` : le serveur et les rappels
- `mobile/`, `api/send-report.js` : anciens essais, pas utilisés par le site
