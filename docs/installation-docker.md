# Installation Docker

Installez OkoVision avec Docker en choisissant **une seule** des deux options :
une base MariaDB sur la même machine, ou une base MySQL/MariaDB déjà existante.

## Prérequis

- [Docker et Docker Compose](https://docs.docker.com/compose/install/).
- Une machine qui reste allumée si vous souhaitez une collecte régulière.
- Pour les options d'installation : une image OkoVision publiée, avec le tag
  `latest` ou une version précise (par exemple `v2.0.0`), voir les
  [releases](https://github.com/stawen/okovision/releases).

## Tester l'image construite depuis le dépôt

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


## Option 1 : OkoVision avec une base de données persistante docker

1. Créez un dossier pour OkoVision et, dans ce dossier, un fichier
   `docker-compose.yml` contenant :

   ```yaml
   services:
     okovision:
       image: ghcr.io/stawen/okovision:latest
       restart: unless-stopped
       environment:
         ORIGIN: "http://localhost:3000"
         DB_ADRESSE: "database:3306"
         DB_NAME: "okovision"
         DB_USER: "okovision"
         DB_PASSWORD: "mot-de-passe-a-remplacer"
         DB_TLS_MODE: "disabled"
       ports:
         - "127.0.0.1:3000:3000"
       depends_on:
         database:
           condition: service_healthy
       read_only: true
       tmpfs:
         - /tmp

     database:
       image: mariadb:11.4
       restart: unless-stopped
       environment:
         MARIADB_DATABASE: "okovision"
         MARIADB_USER: "okovision"
         MARIADB_PASSWORD: "mot-de-passe-a-remplacer"
         MARIADB_ROOT_PASSWORD: "mot-de-passe-root-a-remplacer"
       volumes:
         - okovision-db:/var/lib/mysql
       healthcheck:
         test: ["CMD", "healthcheck.sh", "--connect", "--innodb_initialized"]
         interval: 10s
         timeout: 5s
         retries: 5
         start_period: 30s

   volumes:
     okovision-db:
   ```

2. Remplacez le tag de l'image par un tag publié. Choisissez un mot de passe
   de base de données et remplacez `mot-de-passe-a-remplacer` **aux deux
   endroits**. Choisissez un autre mot de passe pour
   `mot-de-passe-root-a-remplacer`. Le caractère `$` dans un mot de passe doit
   être écrit `$$` dans le fichier Compose.
3. Protégez ce fichier, qui contient les mots de passe, et l'accès à Docker :

   ```sh
   chmod 600 docker-compose.yml
   ```

4. Depuis ce dossier, démarrez les conteneurs :

   ```sh
   docker compose up -d
   ```

La base créée est vide : aucun historique n'est importé. Le volume
`okovision-db` conserve les données après l'arrêt ou la recréation des
conteneurs. **Ne lancez pas `docker compose down -v`** : cette commande
supprime aussi le volume. Prévoyez des sauvegardes et vérifiez leur restauration
sur un environnement isolé. Modifier les mots de passe dans le fichier ne
change pas les comptes d'une base déjà initialisée.

## Option 2 : OkoVision avec une base de données distante

1. Créez un dossier pour OkoVision et, dans ce dossier, un fichier
   `docker-compose.yml` contenant :

   ```yaml
   services:
     okovision:
       image: ghcr.io/stawen/okovision:latest
       restart: unless-stopped
       environment:
         ORIGIN: "http://localhost:3000"
         DB_ADRESSE: "adresse-de-la-base:3306"
         DB_NAME: "okovision"
         DB_USER: "utilisateur-a-remplacer"
         DB_PASSWORD: "mot-de-passe-a-remplacer"
         DB_TLS_MODE: "verify"
       ports:
         - "127.0.0.1:3000:3000"
       read_only: true
       tmpfs:
         - /tmp
   ```

2. Remplacez le tag de l'image par un tag publié et renseignez l'adresse, le
   nom de la base, l'utilisateur et son mot de passe. Le caractère `$` dans
   un mot de passe doit être écrit `$$` dans le fichier Compose.
   `localhost` désigne le conteneur, pas le serveur de base de données.
3. Protégez ce fichier, qui contient le mot de passe, et l'accès à Docker :

   ```sh
   chmod 600 docker-compose.yml
   ```

4. Depuis ce dossier, démarrez le conteneur :

   ```sh
   docker compose up -d
   ```

La connexion utilise TLS avec vérification par défaut. Si une autorité de
certification privée est nécessaire, montez son fichier dans le conteneur et
indiquez son chemin dans `DB_TLS_CA_FILE`. Ne désactivez TLS que si le serveur
ne le permet pas et si le réseau est de confiance.

Le compte doit disposer des droits nécessaires aux opérations envisagées : un
compte en lecture seule ne permet ni le setup ni les écritures. Avant toute
migration ou utilisation du setup sur une base existante, réalisez une
sauvegarde vérifiée et des essais sur une copie isolée. Une réinstallation
confirmée sur une base partielle peut supprimer et recréer des tables. La
collecte peut aussi démarrer avec une configuration existante : effectuez les
essais sur une copie isolée, sans accès à une chaudière réelle.

## Utilisation

Ouvrez <http://localhost:3000> sur la machine qui héberge Docker. Pour accéder à
l'application depuis une autre machine, utilisez un reverse proxy HTTPS et
remplacez `ORIGIN` par l'URL utilisée dans le navigateur. Ne publiez pas
directement l'application sur Internet.

Sur une base neuve, ouvrez `/setup` pour créer les tables et le compte
administrateur. Réservez ce parcours à l'administrateur. La collecte peut
démarrer après validation : vérifiez les paramètres de la chaudière avant de
confirmer. Le démarrage et le contrôle de santé HTTP ne garantissent pas la
connexion à la base ou à la chaudière.

Pour consulter les journaux :

```sh
docker compose logs -f okovision
```

## Mise à jour

Après sauvegarde vérifiée et essais sur une copie isolée, remplacez le tag de
l'image dans `docker-compose.yml` par celui de la version choisie, puis lancez :

```sh
docker compose pull
docker compose up -d
```

Consultez les notes de version et le
[guide d'exploitation](./installation-et-exploitation.md) avant toute mise à
jour. Les migrations ne sont pas appliquées automatiquement au démarrage.
