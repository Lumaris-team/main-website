export const REVIEW_CATEGORIES = [
  {
    title: "1 · Apprendre un cours",
    methods: [
      { key: "feynman", label: "Méthode Feynman", desc: "Explique une notion avec tes mots — l'IA traque les incompréhensions" },
      { key: "guided", label: "Apprentissage guidé", desc: "Notion par notion, avec vérification à chaque étape" },
      { key: "chunking", label: "Segmentation", desc: "Petits blocs logiques de 3-5 idées, vérifiés un par un" },
      { key: "examples", label: "Par les exemples", desc: "Des exemples concrets pour illustrer chaque notion" },
      { key: "analogies", label: "Par les analogies", desc: "Relie chaque notion abstraite au quotidien" },
      { key: "socratic", label: "Questionnement socratique", desc: "L'IA te guide par questions, sans jamais donner la réponse" },
      { key: "dual_coding", label: "Dual coding", desc: "Texte + schémas décrits pour chaque notion" },
      { key: "active_recall", label: "Rappel actif", desc: "Questions sans indices — tu dois retrouver l'info de mémoire" },
    ],
  },
  {
    title: "2 · Réviser un cours",
    methods: [
      { key: "spaced", label: "Répétition espacée", desc: "Plan J0 → J+N : choisis semaines et intervalles", builtIn: true },
      { key: "targeted", label: "Révision ciblée", desc: "Uniquement tes notions les plus fragiles (selon ta maîtrise)" },
      { key: "cumulative", label: "Révision cumulative", desc: "Mélange tout le cours, le plus ancien d'abord — anti-oubli" },
      { key: "interleaving", label: "Révision intercalée", desc: "Mélange les types de notions au lieu de bloquer par sujet" },
      { key: "leitner", label: "Leitner", desc: "Cartes mémoire notées easy/hard — l'IA reprogramme la prochaine revue" },
      { key: "smart_plan", label: "Plan de révision intelligent", desc: "Document : quoi réviser, dans quel ordre, à quel rythme", gen: true },
    ],
  },
  {
    title: "3 · Relecture rapide",
    methods: [
      { key: "skim", label: "Skimming", desc: "Guide de lecture rapide : structure et grandes idées", gen: true },
      { key: "scan", label: "Scanning", desc: "Fiche de repérage : dates, définitions, formules, noms", gen: true },
      { key: "keywords", label: "Mots-clés", desc: "Les termes essentiels avec définition en une ligne", gen: true },
      { key: "outline_read", label: "Titres & sous-titres", desc: "Le squelette du cours pour parcourir vite", gen: true },
      { key: "synth_read", label: "Lecture synthétique", desc: "Version courte (~300 mots) de l'essentiel", gen: true },
      { key: "reactivation", label: "Réactivation", desc: "Rappels ultra-courts en rafale sur tout le cours" },
    ],
  },
  {
    title: "4 · Tester ses connaissances",
    methods: [
      { key: "quick_check", label: "Mini-test", desc: "3-5 questions — les notions clés sont-elles comprises ?" },
      { key: "open_questions", label: "Questions ouvertes", desc: "Tu formules ta réponse, l'IA évalue sa complétude" },
      { key: "true_false", label: "Vrai ou faux", desc: "Affirmations à vérifier, une par une" },
      { key: "fill_blanks", label: "Texte à trous", desc: "Retrouve les mots manquants des phrases du cours" },
      { key: "reverse_questions", label: "Questions inversées", desc: "L'IA donne la réponse, tu retrouves la question" },
      { key: "restatement", label: "Test de restitution", desc: "Reformule une section sans notes — l'IA compare" },
      { key: "diagnose", label: "Test diagnostique", desc: "Évalue ton niveau initial et liste les lacunes" },
      { key: "activities", label: "QCM · Examen blanc", desc: "Test chronométré, note /x, remarque de progression", builtIn: true },
    ],
  },
  {
    title: "5 · Structurer le cours",
    methods: [
      { key: "course_outline", label: "Plan hiérarchique", desc: "Chapitres → parties → notions, avec descriptions", gen: true },
      { key: "mindmap", label: "Carte mentale", desc: "La structure du cours en arborescence", gen: true },
      { key: "concept_map", label: "Concept map", desc: "Réseau de concepts et leurs relations logiques", gen: true },
      { key: "table", label: "Tableau comparatif", desc: "Notion | définition | exemple | erreur fréquente", gen: true },
      { key: "timeline", label: "Frise chronologique", desc: "Tous les événements datés dans l'ordre", gen: true },
      { key: "logic_tree", label: "Arbre logique", desc: "Cause → conséquence → dépendance entre notions", gen: true },
      { key: "glossary", label: "Glossaire", desc: "Tous les termes importants définis", gen: true },
      { key: "priorities", label: "Hiérarchisation", desc: "Notions classées : fondamental / secondaire / complémentaire", gen: true },
    ],
  },
  {
    title: "6 · Approfondir en s'exerçant",
    methods: [
      { key: "exercises", label: "Exercices progressifs", desc: "Du plus simple au plus dur, corrigé à chaque étape" },
      { key: "direct_application", label: "Application directe", desc: "Chaque exercice applique UNE notion immédiatement" },
      { key: "problems", label: "Résolution de problèmes", desc: "Problèmes concrets avec indices avant la solution" },
      { key: "transfer", label: "Transfert", desc: "Applique une notion du cours à un contexte nouveau" },
      { key: "pbl", label: "Apprentissage par problèmes", desc: "Tu découvres les notions en résolvant un problème ouvert" },
      { key: "learning_from_errors", label: "Apprentissage par erreurs", desc: "Repère et corrige les erreurs plantées par l'IA" },
      { key: "synthesis_exercises", label: "Exercices de synthèse", desc: "Mobilise plusieurs sections du cours à la fois" },
      { key: "case_study", label: "Cas pratiques", desc: "Scénarios réels à analyser avec le cours" },
      { key: "oral", label: "Interrogation orale", desc: "Examen oral simulé — question par question, verdict final" },
    ],
  },
  {
    title: "7 · Fiches de révision",
    methods: [
      { key: "summary", label: "Fiche synthétique", desc: "Résumé structuré : notions clés, définitions, formules", gen: true },
      { key: "fiches", label: "Fiches recto-verso", desc: "15-30 cartes Q/R couvrant tout le cours", gen: true },
      { key: "fiche_theme", label: "Fiches thématiques", desc: "Une fiche par notion : points clés + exemple + erreur", gen: true },
      { key: "fiche_definitions", label: "Fiche définitions", desc: "Toutes les définitions importantes regroupées", gen: true },
      { key: "fiche_formulas", label: "Fiche formules", desc: "Formules, propriétés et conditions d'utilisation", gen: true },
      { key: "fiche_method", label: "Fiche méthode", desc: "Les démarches pas à pas pour résoudre", gen: true },
      { key: "fiche_errors", label: "Fiche erreurs", desc: "Erreurs fréquentes et leurs corrections", gen: true },
      { key: "fiche_chrono", label: "Fiche chronologique", desc: "Dates et événements importants", gen: true },
    ],
  },
  {
    title: "8 · Flashcards",
    methods: [
      { key: "flashcards", label: "Flashcards", desc: "Cartes dues d'abord, notées Encore/Dur/Bien/Facile — l'IA reprogramme chaque carte (SM-2)", builtIn: true },
    ],
  },
  {
    title: "9 · Revoir le cours du jour",
    methods: [
      { key: "immediate_recall", label: "Rappel actif immédiat", desc: "Questions juste après le cours pour consolider" },
      { key: "blurting", label: "Blurting", desc: "Note tout ce dont tu te souviens, puis compare au cours" },
      { key: "mini_test", label: "Mini-test de compréhension", desc: "3-5 questions + verdict sur les notions fragiles" },
      { key: "today_fiche", label: "Fiche automatique du jour", desc: "Synthèse de la séance la plus récente", gen: true },
      { key: "prerequisites", label: "Révision des prérequis", desc: "Les connaissances antérieures nécessaires au nouveau cours" },
    ],
  },
  {
    title: "10 · Fonctionnalités intelligentes",
    methods: [
      { key: "error_journal", label: "Journal des erreurs", desc: "Consulte et complète les erreurs d'une matière, avec leur correction et leur gravité", builtIn: true },
      { key: "weekly_errors", label: "Erreurs de la semaine", desc: "Revois les erreurs rencontrées cette semaine, toutes matières confondues", builtIn: true },
      { key: "error_analysis", label: "Analyse des erreurs", desc: "Détecte tes erreurs récurrentes et leurs causes" },
      { key: "gap_prediction", label: "Prédiction des lacunes", desc: "Les notions futures qui te poseront problème" },
    ],
  },
  {
    title: "11 · Révision globale",
    methods: [
      { key: "global_synthesis", label: "Révision globale", desc: "Synthèse datée de toutes les matières, par exercices rapides ou flashcards" },
    ],
  },
];
