// The public catalogue and the offline iOS guide use the workspace's actual review menu.
import { readFileSync, writeFileSync } from 'node:fs';
import { REVIEW_CATEGORIES } from '../src/frontend/lib/review-methods.mjs';

const sections = [
  ["Organisation", "calendar", "De la première heure au dernier devoir", [
    ["Tableau de bord", "Repérez les retards, les devoirs du jour, les prochaines évaluations et la charge des sept prochains jours."],
    ["Tâches et événements", "Ajoutez des sous-tâches, des pièces jointes, une matière, une échéance et un temps de travail. Filtrez par jour, durée ou priorité."],
    ["Routines et modèles", "Programmez les tâches et événements récurrents, préparez des modèles et récupérez les éléments supprimés dans la corbeille."],
    ["Après les cours", "Retrouvez les séances de la journée pour reprendre un chapitre à chaud et préparer le travail du soir."],
    ["Contrôles et examens", "Reliez les chapitres à une évaluation, précisez le barème et la durée, puis planifiez les séances de révision avec votre modèle."],
  ]],
  ["ÉcoleDirecte", "school", "Votre établissement dans Lumaris", [
    ["Emploi du temps", "Consultez les deux semaines de cours, les horaires, les salles et les cours annulés."],
    ["Cahier de textes", "Retrouvez les devoirs par date et par matière, leur contenu et leur état d’avancement. Importez-les dans vos tâches."],
    ["Notes et moyennes", "Consultez vos résultats par période et par matière. Ajoutez une note manuelle dans Lumaris sans modifier le bulletin de l’établissement."],
    ["Alertes scolaires", "Sur un appareil configuré pour les notifications, recevez une alerte pour une nouvelle note, un cours annulé ou un devoir modifié ou supprimé."],
    ["Synchronisation", "Connectez votre compte ÉcoleDirecte, répondez au questionnaire de vérification si nécessaire et choisissez de conserver ou de retirer vos identifiants."],
    ["Espace parents", "Avec un accès parent configuré, suivez en lecture seule les tâches terminées, le travail restant, les durées estimées et les résultats."],
  ]],
  ["Cours", "book", "Du cahier à la fiche de révision", [
    ["Matières et chapitres", "Classez vos leçons, personnalisez les matières et rattachez des fichiers aux chapitres."],
    ["Import de leçons", "Collez un texte ou un lien, dictez votre cours, importez un PDF ou photographiez une page. La reconnaissance de caractères extrait le texte des images."],
    ["Brouillons et retouches", "Reprenez un import en cours, corrigez la transcription et demandez à l’IA de reformuler un passage selon vos consignes."],
    ["Lexique et langues", "Conservez les définitions et les traductions du chapitre et entraînez-vous sur le vocabulaire."],
    ["Supports visuels", "Organisez les notions en cartes mentales et en schémas animés. Retrouvez-les par matière."],
    ["Grapheur mathématique", "Tracez des fonctions, suites, récurrences, courbes paramétrées et données manuelles. Étudiez dérivées, primitives, intégrales, racines, extrema, limites, variations et régressions. Enregistrez par matière ou exportez un fichier réouvrable."],
    ["Traducteur de chapitre", "Traduisez un passage ou le contenu d’un chapitre dans le navigateur lorsqu’il prend en charge les langues choisies, ou avec Gemini selon vos réglages. Le résultat reste modifiable et n’est pas enregistré automatiquement."],
    ["Export de chapitre", "Choisissez le cours, les visuels, le lexique, les exercices avec ou sans corrigés et les flashcards. Sur le web, exportez en PDF, DOCX, PNG ou JPG."],
  ]],
  ["Révisions", "cards", "Une séance adaptée à vos réponses", [
    ["Flashcards et répétition espacée", "Retournez la carte et évaluez votre réponse. L’algorithme SM-2 ajuste la prochaine date de révision de chaque carte."],
    ["Parcours et lacunes", "Reprenez une séance, retrouvez les notions qui vous posent problème et obtenez des ressources ciblées."],
    ["Activités et corrections", "Entraînez-vous sur un ou plusieurs chapitres. Passez un test chronométré et reprenez les réponses avec leur correction."],
    ["LumaQuiz en direct", "L’hôte choisit le cours et la difficulté. L’IA prépare les questions. Les joueurs entrent un pseudo et un code à six chiffres, sans compte, pour participer au classement."],
    ["Formats de jeu", "Alternez vrai ou faux, choix unique ou multiple et réponses rédigées. Suivez les points, les séries et le podium de la partie."],
  ]],
  ["Assistant IA", "sparkles", "Des explications à partir de vos cours", [
    ["Conversation", "Posez une question, demandez un exemple ou reprenez un passage du chapitre avec l’assistant."],
    ["Modes et modèles", "Selon les modèles disponibles, choisissez la conversation, le raisonnement, la recherche web ou les images."],
    ["Préférences IA", "Choisissez parmi les modèles proposés par Gemini, Groq, Workers AI, OpenRouter, OpenAI (GPT) et Anthropic (Claude). Consultez les limites communiquées par chaque fournisseur et choisissez l’ordre des modèles pour les cours, les révisions, les exercices et l’assistant."],
    ["Suivi de consommation", "Retrouvez les requêtes et la consommation du jour par fournisseur dans les réglages."],
  ]],
  ["Fichiers et outils", "folder", "Tout garder à portée de main", [
    ["Stockage MEGA", "Avec un compte MEGA relié, créez des dossiers, importez, renommez, téléchargez et supprimez vos fichiers."],
    ["Cloud ÉcoleDirecte", "Parcourez le cloud élève, importez et téléchargez des documents, gérez les dossiers et consultez les espaces de travail partagés en lecture seule."],
    ["Sites favoris", "Enregistrez une page web sous un nom facile à retrouver et ouvrez-la depuis votre espace."],
    ["Minuteur Pomodoro", "Sur le web et sur iPhone, lancez 25 minutes de travail puis 5 minutes de pause. Vous pouvez suspendre le compte à rebours et le reprendre sur le même appareil."],
    ["Calculatrice scientifique", "Utilisez les fonctions trigonométriques, puissances, racines et logarithmes. Retrouvez ou effacez l’historique de calcul."],
    ["Convertisseur", "Convertissez longueurs, volumes, capacités et devises. Les taux de change nécessitent une connexion."],
    ["JavaScript", "Sur le web, testez un exercice de programmation et lisez les résultats et les erreurs dans la console intégrée."],
  ]],
  ["Compte et données", "settings", "Un espace à votre façon", [
    ["Apparence", "Personnalisez le thème, les couleurs, les dégradés, la police, la graisse et la taille du texte."],
    ["Paramètres de travail", "Adaptez les étiquettes, les priorités, les listes de choix et les modèles d’évaluation à vos habitudes."],
    ["Profil et notifications", "Modifiez votre nom et votre mot de passe, consultez vos notifications et marquez-les comme lues."],
    ["Sauvegarde et restauration", "Exportez les données structurées au format JSON et réimportez-les pour les fusionner. Les fichiers MEGA restent dans leur stockage."],
    ["Stockage et connexions", "Consultez la répartition des données et les quotas. Gérez les services associés et votre session."],
  ]],
  ["Apps Apple", "phone", "Du bureau au poignet", [
    ["iPhone", "Retrouvez tâches, chapitres, planning, révisions, quiz, assistant, fichiers et outils dans l’app native."],
    ["Calendrier Apple", "Avec votre accord, synchronisez les cours, tâches et événements à venir dans un calendrier Lumaris dédié."],
    ["Réveils", "Programmez une alarme dans Calendrier pour les jours de cours, le week-end, une date ou les jours de votre choix. Vous pouvez exclure les jours fériés."],
    ["Accès hors ligne", "Sur iPhone, retrouvez les dernières tâches, matières et leçons chargées. Le guide de découverte reste accessible avant la connexion."],
    ["Écran verrouillé et widgets", "Consultez le prochain cours et sa salle avec les activités en direct sur appareil compatible. Ajoutez les widgets Lumaris à votre écran."],
    ["Raccourcis", "Créez des automatisations avec les notes, moyennes, cours du jour ou annulés, devoirs, tâches, flashcards ou prochain contrôle."],
    ["Mac et Apple Watch", "Le projet Mac propose une navigation latérale et des widgets. La version montre donne accès aux listes et aux complications. Les fonctions varient selon l’appareil."],
  ]],
];
const guide = [...sections, ...REVIEW_CATEGORIES.map(({title, methods}) => [
  title.replace(/^\d+ · /, ''), 'cards', 'Méthodes de révision',
  methods.map(({label, desc}) => [label, desc])
])].map(([title, icon, intro, items]) => ({title, icon, intro, items}));
const json = JSON.stringify(guide, null, 2) + '\n';
const base = new URL('../src/frontend/pages/', import.meta.url);
const html = new URL('how-it-works/index.html', base);
const source = readFileSync(html, 'utf8');
const escape = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const anchors = ['organisation', 'ecoledirecte', 'cours', 'revisions', 'assistant', 'outils', 'compte', 'apple'];
const blocks = guide.map(({title, icon, intro, items}, i) =>
  `<details id="${anchors[i] || 'methode-' + (i - sections.length + 1)}" data-group="${i < sections.length ? 'spaces' : 'methods'}">
  <summary><svg aria-hidden="true"><use href="/pages/icons.svg#${icon}"/></svg><span>${escape(title)}<small>${escape(intro)}</small></span></summary>
  <dl>${items.map(([name, text]) => `<div><dt>${escape(name)}</dt><dd>${escape(text)}</dd></div>`).join('\n    ')}</dl>
</details>`).join('\n');
const output = source.replace(/<!-- guide -->[\s\S]*?<!-- end guide -->/, () => `<!-- guide -->\n${blocks}\n<!-- end guide -->`);
if (process.argv.includes('--check')) {
  if (output !== source || !source.includes(blocks)) throw Error('Run node scripts/guide.mjs to update the catalogue');
} else {
  writeFileSync(html, output);
  if (process.argv.includes('--ios')) writeFileSync(new URL('../../../../main-swift-app/src/Guide.json', base), json);
}
