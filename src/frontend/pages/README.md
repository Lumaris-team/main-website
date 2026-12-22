# Pages publiques

Les routes sont définies dans `src/index.ts`. À partir de la racine du dépôt, lancer `npm run dev` puis ouvrir `/`.

| Route | Contenu |
| --- | --- |
| `/` | Démonstration avec données fictives et catalogue consultable sans compte |
| `/how-it-works` | Parcours de prise en main |
| `/lumaquiz` | Résolution du code et participation sur le compte du créateur |
| `/about-us`, `/security` | Présentation et fonctionnement des services |
| `/sign-in`, `/sign-in-card` | Formulaire autonome et carte de reconnexion |
| `/sign-up` | Modalités d’accès et liens publics |

Les fichiers communs sont `style.css`, `script.js`, `landscape.js` et `icons.svg`. Le catalogue est généré par `node scripts/guide.mjs`. Pour le mettre à jour avec la version iOS, ajouter `--ios`.
