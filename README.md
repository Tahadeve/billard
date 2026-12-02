# Billiard Manager

Application professionnelle de gestion d'une salle de billard (MAD, fuseau initial `Africa/Casablanca`). Le projet est en développement progressif ; l'état des modules et leurs limites sont indiqués à la fin de ce document.

## Architecture retenue

- **Monorepo npm workspaces** : `apps/web` pour l'interface React/Vite et `apps/api` pour l'API REST Express. Les deux peuvent évoluer et se construire séparément, avec une commande de développement commune.
- **React + TypeScript + Vite** : interface typée responsive, thèmes multilingues et PWA.
- **Express + Zod + Prisma** : API REST validée côté serveur, sessions signées et accès MariaDB typé.
- **MariaDB/MySQL** : source de vérité relationnelle. Les montants sont stockés en unités mineures entières (centimes) et chaque transaction capture le prix appliqué, afin de préserver l'historique.
- **PWA / IndexedDB** : cache l'interface et un instantané récent, avec une file locale pour démarrer une partie, vendre/offrir des jetons et clôturer une partie hors ligne.
- **Sécurité** : création du compte administrateur initial, hash des mots de passe, cookies HttpOnly signés et restriction de l'API au loopback en développement.

## Structure

```text
apps/
  api/                 API Express et schéma Prisma
    prisma/schema.prisma
    src/server.ts
  web/                 client React/Vite
    src/main.tsx
.env.example
package.json           workspaces et commandes communes
```

Le schéma Prisma couvre les utilisateurs, tables, parties, joueurs, ventes, gratuités, transactions, paiements, paramètres, opérations de synchronisation, journal d'audit et compétitions.

## Pré-requis et premier lancement

- Node.js 20.12+ et npm
- MariaDB 10.6+ ou MySQL 8+

```powershell
Copy-Item .env.example .env
# Renseignez les identifiants de votre compte MariaDB dans .env.
# Générez SESSION_SECRET avec : [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
# Puis collez le résultat dans .env.
npm install
npm run db:generate
npm run db:migrate
npm run db:seed
npm run dev
```

Le seed ajoute les six tables prévues sans écraser leurs noms existants et initialise les tarifs. Une clé unique nullable sur la partie active interdit plusieurs parties actives sur la même table. Chaque vente conserve son tarif historique ; le Snooker prend le tarif au démarrage. La clôture manuelle crée le paiement espèces avec une clé d'idempotence par partie.

`DATABASE_URL` suit le format `mysql://utilisateur:mot_de_passe@127.0.0.1:3306/billiard_manager`. Le compte d'application a besoin de droits sur cette base pour les migrations et les opérations. La commande `db:migrate` applique les migrations versionnées sans exiger la création d'une base fantôme. Après chaque modification de `.env`, arrêtez puis relancez l'API pour recharger la configuration.

## Déploiement sur Hostinger

L'application est un monorepo Node.js : le build génère le client Prisma, compile l'API et construit l'interface web. En production, l'API sert aussi les fichiers de `apps/web/dist`; un seul service Node.js et un seul domaine suffisent. Le serveur écoute le port `PORT` fourni par l'hébergeur.

Sur un hébergement Hostinger qui prend en charge les applications Node.js, connectez le dépôt GitHub et configurez :

- **Répertoire de l'application** : racine du dépôt
- **Version Node.js** : 20.12 ou ultérieure
- **Commande d'installation** : `npm ci`
- **Commande de build** : `npm run build`
- **Commande de démarrage** : `npm start`
- **Base** : créez une base MySQL dans hPanel et configurez `DATABASE_URL` avec ses identifiants; pour la base Hostinger, utilisez `127.0.0.1` comme hôte

Ajoutez dans les variables d'environnement de l'application `DATABASE_URL`, `SESSION_SECRET` (au moins 32 caractères aléatoires) et `NODE_ENV=production`. Ne publiez jamais les valeurs réelles dans GitHub. Pour empêcher un joueur de rencontrer certains adversaires durant ses deux premiers tours, configurez `TOURNAMENT_FIRST_ROUND_PLAYER` et `TOURNAMENT_FIRST_ROUND_OPPONENTS` dans hPanel; si le nombre de participants est impair, le joueur ciblé reçoit une exemption au premier tour. Pour empêcher certains joueurs de s'affronter entre eux au premier tour, configurez `TOURNAMENT_FIRST_ROUND_SEPARATED_PLAYERS`; pour imposer une rencontre au premier tour, configurez `TOURNAMENT_FIRST_ROUND_REQUIRED_PAIRS`. Séparez les noms d'une paire par `|` et plusieurs paires par `;`. La génération signale une erreur si la liste des participants ne permet pas de respecter une règle. Après le premier déploiement, appliquez les migrations avec `npm run db:migrate` et initialisez les tables et tarifs avec `npm run db:seed`. La première visite crée le compte administrateur; choisissez un mot de passe fort. Activez HTTPS avant d'utiliser l'application.

Le déploiement nécessite une offre Hostinger compatible avec les applications Node.js et une base MySQL accessible depuis l'application. Hostinger met à jour ses offres et limites; vérifiez les capacités et réglages en vigueur dans hPanel avant le déploiement.

## Hébergement gratuit sur Render et TiDB Cloud

Le fichier `render.yaml` configure l'application comme un service Node.js gratuit sur Render; l'interface et l'API sont servies par le même processus. Pour créer une base de données gratuite compatible avec Prisma/MySQL:

1. Créez une instance MySQL-compatible TiDB Cloud Starter et copiez sa chaîne de connexion Prisma avec `?sslaccept=strict`.
2. Sur Render, créez un Blueprint depuis le dépôt GitHub `Tahadeve/billard` et la branche `main`.
3. Quand Render le demande, collez la chaîne TiDB dans `DATABASE_URL`. `SESSION_SECRET` est généré automatiquement; les migrations et les données initiales sont appliquées au démarrage.
4. À la fin du déploiement, ouvrez l'URL `onrender.com` du service. Ajoutez dans son tableau de bord les variables des règles de tournoi si vous souhaitez conserver le tirage personnalisé.

Le forfait gratuit est conçu pour les projets de loisir: Render met le service en veille après 15 minutes sans trafic, ce qui peut rendre la première ouverture lente. TiDB Cloud Starter applique des quotas mensuels gratuits. Gardez une sauvegarde des données importantes; cette configuration n'offre pas de garantie de disponibilité ni de sauvegarde de production.

## Sauvegardes

`npm run db:backup` crée une sauvegarde SQL compressée dans `backups/`. Le dossier est ignoré par Git. Pour restaurer une sauvegarde, exécutez `npm run db:restore -- backups/nom-de-la-sauvegarde.sql.gz`; la commande demande de saisir `RESTORE billiard_manager` car elle remplace les tables de la base configurée. Gardez une copie supplémentaire sur un support distinct pour vous protéger d'une panne du disque local.

La première ouverture propose de créer le compte administrateur. En production, servez l'application en HTTPS ; le cookie de session active alors l'attribut Secure.

## Décisions métier à préserver

- Un prix est fixé au moment de chaque vente, jamais recalculé à partir du tarif courant.
- Une partie de Snooker traversant 17 h conserve le prix déterminé à son démarrage.
- Une clôture reste manuelle et doit enregistrer le paiement de façon idempotente.
- Les opérations hors ligne portent un identifiant client stable et sont envoyées une par une, dans l'ordre. Le serveur enregistre leur résultat pour rendre les nouvelles tentatives idempotentes.
- Les ventes hors ligne conservent le tarif et l'heure saisis localement. Si les règles tarifaires ont changé, ou si une autre caisse a clôturé la partie avec un montant différent, l'opération est mise en conflit et n'est pas appliquée automatiquement.
- Les conflits peuvent être retirés de la file locale après confirmation. Les modifications hors ligne des joueurs sont appliquées seulement si la liste enregistrée sur le serveur n'a pas changé. Les paramètres nécessitent toujours une connexion.

## Programme de fidélité

La rubrique **Fidélité** permet d'inscrire un membre avec son téléphone, rechercher et consulter sa fiche, suivre son solde et attribuer les récompenses sur une partie anglaise active. Les ventes de jetons peuvent être associées à un membre : les points sont calculés sur la quantité confirmée, jamais sur le tarif. Les jetons offerts et le Snooker ne rapportent aucun point. Chaque mouvement est écrit au grand livre; le solde affiché est la somme du grand livre.

Les valeurs initiales sont 1 point par jeton et 200 points contre 10 jetons gratuits. Un responsable peut modifier ces règles; les versions de points par jeton sont datées pour préserver les ventes hors ligne et les points déjà gagnés. Une récompense est débitée dans la même transaction que le grant de jetons, avec verrou du membre, vérification du solde côté serveur et clé d'idempotence. Une annulation de vente avant la clôture ajoute un mouvement de correction, met la vente hors des totaux et exige un motif du responsable.

## Tournois

La rubrique **Tournois** est intégrée à la navigation. Les compétitions sont en billard anglais et en individuel. Les cinq formats sont proposés : élimination directe, double élimination, Round Robin, poules puis élimination et ligue. La création permet de régler les dates, les inscriptions, les limites, les prix en espèces et le format Best of.

Les employés gèrent les inscriptions, peuvent associer un joueur à une fiche fidélité par son numéro de téléphone, confirmer et encaisser les frais en espèces. Les poules sont réparties automatiquement ; les matchs se programment sur les tables anglaises ou Arena. Le serveur contrôle les conflits de table, valide les scores, fait progresser les tableaux, recalcule les classements et historise les forfaits et corrections. Les résultats saisis hors ligne restent dans la file locale avec une clé idempotente ; une divergence avec le serveur est signalée comme conflit.

Le rapport financier de chaque tournoi sépare les frais d'inscription des prix distribués. Les prix sont exclusivement monétaires, leur total est plafonné par l'enveloppe du tournoi et leur paiement cash est audité. Le module ne crée pas de vente de jetons ou de recette de table.

## Progression

1. Initialisation — structure, configuration et migration initiale créées.
2. Interface — dashboard, navigation responsive et FR/EN/AR avec RTL créés.
3. Tables et parties — démarrage, modification des joueurs, chronomètre informatif, clôture et historique créés.
4. Tarification — jetons payants/offerts, tarifs Snooker figés au démarrage et clôture espèces idempotente créés.
5. Caisse et statistiques — rapports calculés depuis les transactions enregistrées, caisse, historique et graphiques créés.
6. PWA — cache et file hors ligne pour parties, ventes, gratuités, clôtures et modifications de joueurs créés ; les conflits sont persistés et demandent une action explicite. Les modifications de paramètres hors ligne et la résolution par fusion restent à réaliser.
7. Sécurité — connexion initiale, sessions vérifiées, routes protégées, gestion des comptes employés et journal d'audit consultable créés ; les tests d'intégration restent à réaliser.
8. Fidélité — membres, ventes associées, grand livre de points, récompenses avec garde transactionnelle, ajustements audités, annulations et interface intégrée créés ; les tests de concurrence HTTP entre plusieurs appareils restent à réaliser.
9. Finalisation, scripts de sauvegarde/restauration et documentation d'exploitation créés ; la résolution de conflits hors ligne par fusion et le stockage de sauvegardes hors machine restent à prévoir.
10. Tournois — création, inscriptions, formats, tableaux, scores en sets, programmation des tables, paiements cash, prix, classements, audit et synchronisation hors ligne ajoutés.

Les trente-et-un tests automatisés actuels couvrent les tarifs, les règles de fidélité, la génération des groupes et tableaux, les sets, les classements et la file hors ligne. Lancez-les avec `npm test`. Les tests HTTP qui écrivent dans la base ne sont pas exécutés automatiquement afin de préserver les données du club.

