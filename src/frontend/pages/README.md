# Pages publiques

Les routes sont définies dans `src/index.ts`. À partir de la racine du dépôt, lancer `npm run dev` puis ouvrir `/`.

| Route | Contenu |
| --- | --- |
| `/` | Parcours 3D en deux séquences, puis présentation de l’app iOS |
| `/demo` | Galerie de captures du Workspace sur données fictives |
| `/how-it-works` | Prise en main, outils, catalogue des fonctions et méthodes, questions fréquentes |
| `/lumaquiz` | Résolution du code et participation sur le compte du créateur |
| `/about-us`, `/security` | Présentation et fonctionnement des services |
| `/sign-in`, `/sign-in-card` | Formulaire autonome et carte de reconnexion |
| `/sign-up` | Modalités d’accès et liens publics |

Les fichiers communs sont `style.css`, `script.js` et `icons.svg`. Les écrans de la démo se trouvent dans `../assets/preview` avec une capture mobile et une capture de bureau par vue. Les captures iOS publiques proviennent de `main-swift-app/docs` et sont copiées dans `../assets/app`. Le catalogue est généré par `node scripts/guide.mjs`. Pour le mettre à jour avec la version iOS, ajouter `--ios`.
