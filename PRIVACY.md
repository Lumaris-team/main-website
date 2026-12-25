# Préparer la notice de confidentialité d’une installation

Le texte affiché sur `/security#rgpd` explique les flux prévus par le code. L’exploitation réelle et les contrats doivent être vérifiés avant publication. Distribuer du code libre, exploiter le site commun, gérer un annuaire, organiser un quiz et administrer une instance sont des activités différentes. Pour chacune, identifier qui décide des objectifs et des moyens. Ne pas déduire ce rôle de la seule propriété du compte Cloudflare.

## Vérifications à consigner

| Périmètre | Utilité et données | Durée et points à vérifier |
|---|---|---|
| Site, ressources et connexion | Afficher les pages et sécuriser les accès. Adresse IP, requêtes, identifiant d’instance, préférences et cookie de connexion | Session de 30 jours maximum. Vérifier les durées des journaux, les copies historiques et les destinataires des requêtes de polices et bibliothèques. |
| Annuaire commun | Associer une adresse e-mail et un identifiant. Le serveur et sa base sont distincts des instances. | Définir la durée après clôture, la procédure de suppression et le cycle des sauvegardes. |
| Instance | Cours, travaux, profil, résultats et fichiers. Vérifier les accès parentaux et toute intervention d’assistance. | Corbeille de 30 jours pour les éléments datés concernés. Vérifier les suppressions planifiées et les données conservées après fermeture. |
| Services facultatifs | Données scolaires, stockage MEGA, notifications Apple ou Google, traitements IA, historique, index et partenaires des fournisseurs | Copie temporaire d’import scolaire utilisable 7 jours au plus puis purge quotidienne. Les données synchronisées restent séparées. Documenter la conservation chez chaque prestataire. |
| LumaQuiz | Annuaire temporaire du code et de l’hôte. Pseudo, réponses, classement et éventuelle correction IA chez l’hôte. | Expiration de la partie après 6 heures. Vérifier les résultats éventuellement conservés par l’organisateur. |

Pour chaque ligne, préciser les finalités, la base juridique applicable, la source, les champs obligatoires et les conséquences d’un refus. Recenser les destinataires, lieux de traitement, éventuels transferts hors EEE et garanties. Examiner les contrats, les traceurs, la nécessité d’une analyse d’impact et les règles applicables aux mineurs. Un choix dans les réglages ne suffit pas à lui seul à établir une base juridique.

## Publication et exercice des droits

Faire valider ces éléments avec un adulte de confiance et la personne ou la structure qui exploite effectivement les services. Prévoir une adresse fonctionnelle surveillée, utilisable hors connexion. Ne publier aucune coordonnée personnelle d’un mineur. Renseigner `PUBLIC_PRIVACY_NOTICE` dans l’environnement du Worker du site avec le nom de l’exploitant, le périmètre et le canal privé, ainsi que les coordonnées du délégué si applicable. Cette variable s’affiche en texte public. Ne jamais y déposer de secret. Compléter le contenu de la page pour les bases juridiques, durées et garanties propres au déploiement.

Tester la réception d’une demande, vérifier l’identité proportionnellement au risque, tracer le traitement et la réponse dans les délais applicables. Séparer l’annuaire, les données de l’instance, les historiques IA et leurs index, les fichiers, sauvegardes, appareils et éventuels résultats invités. L’export des données structurées couvre une partie de ce périmètre. Vérifier chaque effacement chez les prestataires et consigner les exceptions justifiées. Prévoir un canal privé pour signaler un incident.

Consulter le [RGPD, notamment les articles 4 à 8, 12 à 22 et 24 à 35](https://eur-lex.europa.eu/legal-content/FR/TXT/?uri=CELEX%3A32016R0679) et les [exemples de mentions d’information de la CNIL](https://www.cnil.fr/fr/rgpd-exemples-de-mentions-dinformation).
