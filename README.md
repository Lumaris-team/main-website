# Lumaris · site et espaces personnels

Le worker sert les pages publiques de `src/frontend/pages` et les espaces sous `/account/{identifiant}/pages/{page}`. Le chemin court `/account/{identifiant}/` ouvre le tableau de bord. Le navigateur adresse les requêtes de données à `main-client-worker` du compte actif.

## Développement

Utiliser Node 24 pour exécuter directement les tests TypeScript.

```sh
npm ci
npm test
npx tsc --noEmit
npm run dev
```

La démo de la page d’accueil est locale. La connexion et les données de compte nécessitent des workers configurés. Le formulaire de connexion utilise Turnstile. Les jetons courants restent dans le stockage de session de l’onglet. La case « Rester connecté » demande un cookie propriétaire via `/auth/remember`.

## Catalogue

Les rubriques principales sont dans `scripts/guide.mjs`. Le catalogue importe les méthodes du menu des chapitres depuis `src/frontend/lib/review-methods.mjs`. Les visiteurs peuvent lire les rubriques du HTML même si JavaScript est désactivé.

```sh
node scripts/guide.mjs
node scripts/guide.mjs --ios
node scripts/guide.mjs --check
```

La deuxième commande écrit aussi le guide hors ligne dans le dépôt voisin `../main-swift-app/src/Guide.json`. Le test du site vérifie que le HTML correspond aux sources.

## LumaQuiz

Le registre global `QuizDirectory` associe un code au compte créateur. Chaque inscription réserve un code pour six heures. Un conflit HTTP 409 invite le worker du compte à en tirer un autre. Le navigateur invité ouvre le worker LumaQuiz du créateur, qui émet son propre jeton de joueur. Les questions restent sur le compte du créateur.

### Mise en ligne coordonnée

1. Remplacer l’ancienne valeur publique par un nouveau secret aléatoire commun. Utiliser `npx wrangler secret put LUMAQUIZ_DIRECTORY_KEY` sur le site et sur le `main-client-worker` de chaque compte, dans leur environnement de déploiement. L’outil de mise à jour conserve ce secret lors des prochaines versions et ignore l’ancienne variable en clair. En local, utiliser un secret de test identique dans les fichiers `.dev.vars` ignorés par Git.
2. Appliquer la migration Wrangler de `QuizDirectory` sur ce site et celle de `QuizStore` sur chaque `main-client-worker`, puis mettre à jour `lumaquiz-client-worker`. Le worker LumaQuiz doit conserver sa liaison locale `MAIN_CLIENT`.
3. Vérifier une création et une participation dans deux navigateurs distincts. Seul l’hôte doit pouvoir démarrer la partie. Recharger la page du joueur doit conserver sa place.
