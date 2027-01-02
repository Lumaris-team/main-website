# Lumaris · site et espaces personnels

Le site ne contient que des fichiers : aucun script ne tourne sur Cloudflare pour afficher une page. `src/frontend/_redirects` associe les adresses aux fichiers, y compris les espaces `/account/{identifiant}/pages/{page}`, et `src/frontend/_headers` définit la sécurité. `account-runtime.js` retrouve le compte dans l’adresse. Le navigateur adresse les requêtes de données à `main-client-worker` du compte actif.

La connexion (`/auth/*`) et l’annuaire LumaQuiz (`/api/*`) sont servis par `website-api-worker`, **à déployer avant ce site**. Les numéros App Store se trouvent dans `src/frontend/lib/app-store.js`.

## Développement

```sh
npm ci
npm test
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

Le registre global `QuizDirectory` de `website-api-worker` associe un code au compte créateur. Chaque inscription réserve un code pour six heures. Un conflit HTTP 409 invite le worker du compte à en tirer un autre. Le navigateur invité ouvre le worker LumaQuiz du créateur, qui émet son propre jeton de joueur. Les questions restent sur le compte du créateur.

### Mise en ligne coordonnée

1. Déployer `website-api-worker`, qui reprend le registre `QuizDirectory`. Le secret `LUMAQUIZ_DIRECTORY_KEY` est facultatif : sans lui, le compte créateur confirme lui-même chaque code.
2. Mettre à jour `main-client-worker` (migration `QuizStore`), puis `lumaquiz-client-worker`, qui garde sa liaison locale `MAIN_CLIENT`.
3. Vérifier une création et une participation dans deux navigateurs distincts. Seul l’hôte doit pouvoir démarrer la partie. Recharger la page du joueur doit conserver sa place.

## Luma

Luma est disponible dans l’espace connecté sur le site et dans l’app iPhone. Son cadenas active une écoute seule qui conserve les phrases jusqu’au déverrouillage; le bouton son coupe uniquement sa synthèse vocale. La préférence de voix coupée est partagée dans `workspace_prefs` via `luma.voice.muted`. Le micro reste arrêté pendant la génération et la lecture d’une réponse.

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
