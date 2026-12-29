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

La démo de la page d’accueil utilise les vrais écrans du compte avec des données fictives. Pour refaire les captures PNG, exécuter `npm run capture:demo` avec Chromium de Playwright et le dépôt frère `shared-assets`. Le script intercepte les requêtes dans un navigateur isolé. Les vues de la galerie sont définies par les liens `data-caption` de `src/frontend/pages/index.html`. Le suffixe de chaque lien correspond aux deux fichiers `-desktop.png` et `-mobile.png` du dossier `assets/preview`.

La connexion et les données de compte nécessitent des workers configurés. Le formulaire de connexion utilise Turnstile. Les jetons courants restent dans le stockage de session de l’onglet. La case « Rester connecté » demande un cookie propriétaire via `/auth/remember`.

## Accueil 3D

Les dix étapes partagent un cadre fixe. Le défilement contrôle les transitions, la rotation et le zoom dans les deux sens. Les deux scènes utilisent les modèles GLB locaux de `src/frontend/assets/models`. Le script source est `scripts/orbit.js`. Après une modification de la scène, exécuter `npm run build:scenes` pour reconstruire le module Three.js livré avec le site et les fichiers de police. Sans WebGL, le rendu Canvas 2D projette les points des mêmes modèles. Les fichiers `galaxy.webp` et `tube.webp` servent d’aperçu au chargement ou si les modèles sont indisponibles.

Pour vérifier le défilement en local, exécuter `npx playwright install chromium` puis `npm run test:scroll`. Le test utilise directement les fichiers du site sans compte ni déploiement.

## Navigation publique

Le site et le compte utilisent le composant `site-navbar` de `shared-assets`. Pour actualiser le composant et ses icônes locales, placer le dépôt `shared-assets` à côté de `main-website` et exécuter `npm run build:navbar`. Le fichier généré `src/frontend/navbar.js` est livré avec le site.

Les liens internes défilent vers la section visée. Les changements de page utilisent les transitions natives du navigateur quand elles sont disponibles. Le test `npm run test:scroll` vérifie également la navigation mobile et la préférence de réduction des animations.

## Catalogue

Le guide se trouve sur `/how-it-works#fonctionnalites`. Les rubriques principales sont dans `scripts/guide.mjs`. Le catalogue importe les méthodes du menu des chapitres depuis `src/frontend/lib/review-methods.mjs`. Les visiteurs peuvent lire les rubriques du HTML même si JavaScript est désactivé.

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

## Luma

Luma est disponible dans l’espace connecté sur le site et dans l’app iPhone. Son cadenas active une écoute seule qui conserve les phrases jusqu’au déverrouillage; le bouton son coupe uniquement sa synthèse vocale. La préférence de voix coupée est partagée dans `workspace_prefs` via `luma.voice.muted`. Le micro reste arrêté pendant la génération et la lecture d’une réponse.
3. Vérifier une création et une participation dans deux navigateurs distincts. Seul l’hôte doit pouvoir démarrer la partie. Recharger la page du joueur doit conserver sa place.

## Réglages ÉcoleDirecte

Dans les réglages du compte, l’utilisateur peut suspendre les connexions et
requêtes directes à ÉcoleDirecte pour une durée ou jusqu’à réactivation. Le site
et l’app iOS lisent ce réglage partagé dans `workspace_prefs`; les miroirs déjà
enregistrés restent consultables. L’onglet « Copie D1 » des devoirs affiche
uniquement le miroir assaini, sans ouvrir de session ÉcoleDirecte.

Les mêmes réglages permettent de sélectionner des tâches récurrentes et des
dossiers à exclure des périodes explicitement marquées vacances, congés, jours
fériés ou fermeture dans le planning ED synchronisé. Les exceptions par tâche
ont priorité sur les dossiers. Ces options réutilisent `workspace_prefs` et
`school_data.ed_timetable`; elles ne nécessitent aucune nouvelle table ni
migration Wrangler.
