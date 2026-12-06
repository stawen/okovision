# OkoVision

Application de supervision de chaudière Ökofen, en cours de migration de PHP
vers SvelteKit, Svelte 5 et Node.js. Le nouveau serveur utilise un processus
Node unique et se connecte à une base MySQL/MariaDB existante.

La migration est partielle : certaines fonctions de supervision et
d'administration sont portées, d'autres restent à faire. L'application PHP
historique est conservée dans [`archive/php/`](./archive/php/) comme référence;
elle n'est ni exécutée ni publiée par la nouvelle application. **Ne pas
remplacer une installation PHP en service avant validation de la parité et du
plan de bascule.**

## Utiliser OkoVision avec Docker

Le [guide d'installation Docker](./docs/installation-docker.md) propose deux
fichiers Compose prêts à adapter : avec une base MariaDB persistante ou avec
une base distante existante. Il décrit également le
[test de l'image construite localement](./docs/installation-docker.md#tester-limage-construite-depuis-le-dépôt)
avec [`compose.test-local.yaml`](./compose.test-local.yaml).

## Développement local

Prérequis : Node.js 26 (voir [`.nvmrc`](./.nvmrc)) et npm.

Pour développer avec une base Docker temporaire, suivre les
[instructions locales](./docs/installation-et-exploitation.md#base-docker-pour-le-développement-et-les-tests),
puis choisir :

- `npm run dev:local` : jeu V2 et migrations à jour.
- `npm run dev:setup` : base vide, sans tables, pour tester `/setup`.
- `npm run dev:v1` : jeu historique V1, pour tester la post-installation.

Chaque commande recrée sa propre base en mémoire : ses modifications sont
perdues au prochain lancement ou à l'arrêt du conteneur. Ces bases sont
indépendantes des compositions d'exploitation et ne remplacent pas votre `.env`.

1. Préparer le fichier privé `.env` en suivant le
   [guide d'installation et d'exploitation](./docs/installation-et-exploitation.md).
2. Installer et lancer le serveur :

   ```sh
   nvm use
   npm ci
   npm run dev -- --host 127.0.0.1
   ```

3. Ouvrir <http://localhost:5173> et compléter la post-installation si demandée.

La vérification de connexion à la base peut être lancée avec
`npm run db:check` (elle exécute seulement `SELECT 1`).

Les évolutions de structure utilisent [Knex et ses commandes npm](./docs/installation-et-exploitation.md#migrations-de-structure-avec-knex).
Elles sont exécutées explicitement par la CLI ou par validation du setup, et
automatiquement uniquement pour la base jetable `dev:local`. La configuration
métier est lue dans `oko_configuration`; `config.json` n'est plus utilisé par
l'application Node.

Les paramètres d'énergie sont initialisés à un PCI de 4,90 kWh/kg et à un
rendement de 89,50 %. Vérifiez et adaptez ces valeurs à l'installation dans
l'administration. La migration conserve les valeurs déjà enregistrées.
L'énergie est estimée à partir des synthèses existantes ; elle n'est pas
mesurée directement. Une simulation puis une reprise explicite sont disponibles
sur la page des synthèses ; l'historique affiche les résultats et signale les
totaux incomplets. Voir les [précautions de reprise](./docs/installation-et-exploitation.md#reprise-des-indicateurs-énergétiques).

## Recalcul des synthèses journalières

La page membre `/private/configuration/daily-summaries` permet de choisir deux
dates incluses et d'afficher toutes les journées de la période, de la plus
ancienne à la plus récente. Le jour courant, selon le fuseau de l'installation,
est exclu.

Chaque ligne permet de recalculer sa synthèse. **Tout recalculer** traite les
lignes successivement, en commençant par la plus ancienne. Après une écriture
réussie, la ligne clignote en vert puis disparaît (sans clignotement si les
animations réduites sont activées). En cas d'échec, le traitement continue
avec la journée suivante ; la ligne reste affichée en rouge avec son erreur
pour permettre une nouvelle tentative, sans bandeau d'erreur en doublon.
Si aucun relevé n'existe dans `oko_historique_full` pour la journée, la ligne
affiche « Aucune donnée journalière pour ce jour » plutôt que l'erreur générique.
Le bouton **Tout recalculer** est situé
à droite au-dessus du tableau.

Le calcul réutilise les relevés enregistrés et les paramètres actuels
(`poidsPellet`, `tcRef`) ; il remplace la synthèse existante dans
`oko_resume_day` sous le verrou d'écriture partagé avec la collecte.
Il n'importe aucun fichier et n'envoie aucune commande à la chaudière.

## Build et contrôles

```sh
npm run check
npm run lint
npm run test:unit -- --run
npm run build
```

Pour lancer le build Node en local : `ORIGIN=http://localhost:3000 npm start`.
Pour Docker Compose, les modes base distante et MariaDB locale sont décrits
dans le [guide d'installation et d'exploitation](./docs/installation-et-exploitation.md).
La [publication d'une release stable Docker sur GHCR](./docs/installation-et-exploitation.md#publication-dune-release-stable)
et la [publication d'une release candidate](./docs/installation-et-exploitation.md#publication-dune-release-candidate)
se lancent manuellement depuis GitHub Actions.

## Construire localement l'image docker et la tester

Pour tester le code local plutôt qu'une image publiée, le dépôt fournit
[`compose.test-local.yaml`](../compose.test-local.yaml). Il construit l'image
avec le Dockerfile et démarre une MariaDB locale avec un volume persistant.
Ce projet de test est distinct de `compose.dev.yaml` et des exemples ci-dessous.
Il n'est pas destiné à une installation en service. Le port local 3000 doit être
libre ; arrêtez au préalable tout autre conteneur ou serveur qui l'utilise.

1. À la racine du dépôt, créez un fichier privé `.env.compose-test` contenant
   deux mots de passe **de test**, différents l'un de l'autre :

   ```dotenv
   COMPOSE_TEST_DB_PASSWORD='mot-de-passe-de-test-a-remplacer'
   COMPOSE_TEST_DB_ROOT_PASSWORD='mot-de-passe-root-de-test-a-remplacer'
   ```

   Protégez-le avec `chmod 600 .env.compose-test`. Il est ignoré par Git ;
   ne réutilisez pas de secrets de production. Les variables déjà exportées
   dans le shell ont priorité sur ce fichier.
2. Depuis la racine du dépôt, construisez et démarrez les conteneurs :

   ```sh
   docker compose --env-file .env.compose-test -f compose.test-local.yaml up -d --build
   ```

3. Vérifiez le statut et la connexion à la base :

   ```sh
   docker compose --env-file .env.compose-test -f compose.test-local.yaml ps
   docker compose --env-file .env.compose-test -f compose.test-local.yaml exec okovision node scripts/check-db.ts
   ```

   Ouvrez <http://localhost:3000/setup>. Le contrôle de base exécute seulement
   `SELECT 1` ; ni lui ni le contrôle HTTP ne valident les droits métier, le
   schéma ou la connexion à la chaudière.

Le projet `okovision-test-local` utilise le volume
`okovision-test-local_okovision-db` : un volume existant de ce nom est réutilisé
et n'est pas nécessairement vierge. La première création initialise une base
vide, sans tables métier ni historique. Les migrations ne sont pas exécutées au
démarrage ; la validation du setup crée les tables et applique les migrations.
La collecte peut ensuite démarrer : ne configurez pas de chaudière réelle pour
un simple test. L'arrêt avec `docker compose --env-file .env.compose-test -f
compose.test-local.yaml down` conserve le volume ; ne rajoutez pas `-v` si vous
voulez garder ses données. Modifier les mots de passe du fichier ne modifie pas
les comptes d'une base déjà initialisée.

## Documentation

- [État à date : réalisé, reste à faire et améliorations](./docs/etat-a-date-de-la-migration.md)
- [Installation et exploitation](./docs/installation-et-exploitation.md)
- [Inventaire fonctionnel historique](./docs/inventaire-fonctionnel-actuel.md)
- [Architecture cible Svelte/Node](./docs/architecture-cible-svelte-node.md)
- [Analyse technique et faisabilité](./docs/analyse-technique-et-faisabilite-node-svelte.md)
- [Réorganisation du dépôt et démarrage SvelteKit](./docs/reorganisation-depot-et-demarrage-sveltekit.md)
- [Actions à clarifier](./docs/actions-a-faire.md)
