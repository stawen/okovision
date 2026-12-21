# Configuration de son Env de Dev

Ce guide décrit le lancement local et les précautions d'exploitation d'OkoVision.
La migration est en cours : les modes Docker existent, mais le raccordement des
données métier, la persistance des fichiers de configuration et la bascule
vers une installation en service restent à valider. Voir l'[état à date de la
migration](./migration-v1-to-v2/06-etat-a-date-de-la-migration.md) avant tout déploiement.

## Prérequis

- Pour développer : Node.js 26, selon [`.nvmrc`](../.nvmrc), et npm.
- Un accès MySQL/MariaDB pour utiliser les pages métier.
- Pour Docker : Docker Engine avec Docker Compose.

Installer les dépendances et lancer le serveur de développement :

```sh
nvm use
npm ci
npm run dev -- --host 127.0.0.1
```

Ouvrir <http://localhost:5173>. Le dépôt utilise npm, le
lockfile `package-lock.json` et les versions directes verrouillées dans
[`package.json`](../package.json). Le plugin SvelteKit, le compilateur et
`adapter-node` sont configurés dans [`vite.config.ts`](../vite.config.ts).

## Configuration locale

Créer un `.env` privé à partir de [`.env.remote.example`](../.env.remote.example).
La connexion DB reste définie par les variables d'environnement. Les paramètres
métier se saisissent dans `/setup` et sont lus dans `oko_configuration`.
Le fichier `config.json` n'est plus lu ni copié automatiquement par Node;
conserver celui d'une installation PHP en service sans le modifier.

### Base MySQL/MariaDB

- `DB_ADRESSE` : nom DNS ou adresse IP, avec port facultatif (3306 par défaut).
- `DB_NAME`, `DB_USER`, `DB_PASSWORD` : base et compte applicatif. En Docker,
  `DB_PASSWORD_FILE` permet de lire le secret depuis un fichier monté.
- `DB_TLS_CA_FILE` : chemin vers une CA privée si nécessaire.
- `DB_TLS_MODE=disabled` désactive explicitement chiffrement et vérification;
  ne l'utiliser que sur un réseau de confiance lorsque le serveur ne propose
  pas TLS. Il n'y a pas de repli automatique en clair.

Utiliser un compte limité aux droits nécessaires. La lecture de l'accueil
nécessite l'accès aux tables métier; l'import et la collecte écrivent dans les
relevés et synthèses.

La page privée « Matrice de lecture du CSV » crée ou met à jour la matrice à
partir du fichier du jour de la chaudière, selon le fuseau configuré. Elle ajoute
des colonnes à `oko_historique_full` et modifie `oko_capteur` : des droits ALTER
et d'écriture sont nécessaires. Les capteurs retirés sont désactivés sans
effacer leurs données; les capteurs existants conservent leurs colonnes.
Sauvegarder et tester sur une copie isolée avant utilisation en service.
Les tables MyISAM et le DDL ne sont pas transactionnels : en cas d'échec,
inspecter la base et restaurer si nécessaire avant de réessayer. Une colonne
historique sans capteur associé bloque l'opération pour éviter sa réutilisation.
La collecte et les imports Node utilisent le même verrou; arrêter les autres
écrivains, notamment le cron PHP, avant toute modification.
Après une mise à jour, les imports refusent un CSV dont les positions des
capteurs actifs ne correspondent pas à la matrice courante, afin d'éviter
d'enregistrer des valeurs dans les mauvaises colonnes.
L'en-tête doit commencer par `Datum` ou `Date`, puis `Zeit`, `Time` ou
`Heure`; les noms de capteurs vides ou en double sont refusés.
Les dictionnaires de correspondance s'appliquent aux nouveaux capteurs uniquement :
modifier un dictionnaire ne corrige pas les identifiants chaudière déjà stockés
dans la matrice. Un en-tête inconnu reste utilisé comme nom, sans identifiant chaudière.
Les correspondances dépendent du modèle et du firmware : les variables de
[supervision Ökofen](http://fernwartung.pelletsheizung.at/res/remotecontrol/v02.00m/js/config.min.js)
ne constituent pas une liste d'en-têtes CSV. Certaines colonnes supplémentaires
ont été vérifiées dans un [exemple de CSV public](https://github.com/jibidus/monitofen/blob/f936a6fb77952d5f96efc538114a2200b8e4da8b/sample-files/touch_20201210.csv).

Vérifier uniquement la connectivité et l'authentification avec :

```sh
npm run db:check
```

La commande exécute `SELECT 1` puis ferme la connexion. Elle ne modifie pas la
base, ne valide pas les droits métier et ne prouve pas que la collecte ou les
imports fonctionneront. L'application ne lance pas le SQL historique au
démarrage.

### Migrations de structure avec Knex

[Knex](https://knexjs.org/guide/migrations.html) sert uniquement à gérer les
évolutions du schéma; les repositories continuent d'utiliser `mysql2`.
La configuration dans [`knexfile.js`](../knexfile.js) reprend la validation
`DB_*` de l'application, les secrets par fichier et les options TLS.

Les commandes suivantes chargent respectivement `.env`, `.env.dev` ou
`.env.appsetup`; elles ne démarrent pas MariaDB :

| Commande | Environnement |
|---|---|
| `npm run db:migrate -- <commande Knex>` | `.env` facultatif, ou variables du processus |
| `node --env-file=.env.dev ./node_modules/knex/bin/cli.js --knexfile knexfile.js <commande Knex>` | `.env.dev` |
| `node --env-file=.env.appsetup ./node_modules/knex/bin/cli.js --knexfile knexfile.js <commande Knex>` | `.env.appsetup` |

Exemple pour ajouter une table, **d'abord sur une base locale jetable** :

```sh
docker compose --env-file .env.dev -f compose.dev.yaml up -d --wait db
node --env-file=.env.dev ./node_modules/knex/bin/cli.js --knexfile knexfile.js migrate:make ajouter_ma_table
# Implémenter et relire up/down dans le fichier créé.
node --env-file=.env.dev ./node_modules/knex/bin/cli.js --knexfile knexfile.js migrate:list
node --env-file=.env.dev ./node_modules/knex/bin/cli.js --knexfile knexfile.js migrate:latest
```

Les migrations sont des modules ESM `.mjs` dans [`migrations/`](../migrations/),
avec des fonctions `up(knex)` et `down(knex)`. Le squelette généré échoue
explicitement tant qu'il n'est pas implémenté, pour ne pas enregistrer
accidentellement une migration vide. Ne pas modifier une migration déjà
appliquée : en ajouter une nouvelle.

Knex crée ses tables `knex_migrations` et `knex_migrations_lock` à la première
utilisation des commandes de suivi/application, y compris `migrate:list`.
La consultation du statut n'est donc pas strictement en lecture seule et
nécessite les droits correspondants. Le registre conserve les noms, lots et
dates des migrations réussies; ce n'est pas un journal persistant des échecs.
Un verrou empêche deux lots de migrations de s'exécuter simultanément.

Sur une base existante, les migrations ajoutent uniquement les évolutions
explicitement codées : aucun SQL legacy ni jeu de données V1/V2 n'est exécuté
automatiquement. La première migration crée `oko_configuration`, avec exactement `param`
(clé primaire) et `value`, puis les onze paramètres initialement vides. Elle
ne réinstalle aucune table historique. Le setup d'une base vierge utilise
séparément [`setup/install.sql`](../setup/install.sql), sans fixture V1.
Ce SQL crée `oko_saisons` vide; après l'enregistrement de la configuration,
le setup crée la première saison, dont le début correspond au jour courant dans
le fuseau configuré.
La migration du calendrier complète les dates manquantes dans `oko_dateref`,
du 1er janvier de l'année courante moins trois ans au 31 décembre de l'année
courante plus vingt-cinq ans. Elle utilise le fuseau de l'installation ; si
aucun fuseau n'est encore configuré hors setup, elle utilise UTC. Elle conserve
les dates existantes et ne supprime pas les doublons déjà présents. Son retour
arrière automatique est refusé. Une réinstallation confirmée conserve cette
table de calendrier.
La migration `complete_legacy_hotwater_sensor_type` complète uniquement le type
vide ou `NULL` du capteur historique `WW1 Pumpe` avec `hotwater[0]`. Les types
déjà renseignés, les colonnes, les relevés et les synthèses sont conservés.
Son `down` refuse le rollback : il ne peut pas distinguer un type complété d'un
type déjà configuré. Tester cette correction sur une copie sauvegardée avant
toute application à une base en service.
Une future migration doit vérifier ses préconditions sur le schéma legacy;
Knex ne détecte pas automatiquement les modifications manuelles.

Pour une base existante sauvegardée et validée, `npm run db:migrate --
migrate:latest` applique les migrations en attente via `.env`. Ne pas l'exécuter
sur l'installation en service avant les essais sur copie. Le compte utilisé
doit disposer des droits DDL requis. Au démarrage, l'application applique les
migrations en attente si le schéma historique existe; elle les diffère pour une
base vierge ou partielle, qui doit passer par le setup. `dev:local` vérifie la
connexion avant de lancer SvelteKit; les migrations sont ensuite gérées au
démarrage de l'application. La validation du setup les applique avant
d'enregistrer les paramètres.

Knex se base sur les noms enregistrés dans `knex_migrations` : une migration
déjà appliquée n'est pas rejouée, même si son fichier a changé. Il faut créer
une nouvelle migration pour toute évolution ultérieure. L'application attend
la fin des migrations avant de démarrer; un échec empêche son démarrage et peut
laisser du DDL partiellement appliqué. Sauvegarder la base et tester sur une
copie isolée avant toute mise à jour en service.

`node --env-file=.env.dev ./node_modules/knex/bin/cli.js --knexfile knexfile.js migrate:rollback`
annule le dernier lot selon ses
fonctions `down`, qui peuvent supprimer des données. MySQL/MariaDB peut valider
implicitement les DDL : le squelette désactive les transactions de migration
et un échec peut laisser des changements partiels. Après un échec, vérifier
le schéma avant de relancer; sauvegarde et procédure de reprise sont
indispensables. Après un arrêt brutal, ne libérer un verrou qu'après avoir
vérifié qu'aucune migration ne tourne encore.

L'image Docker embarque également la configuration et les migrations pour une
exécution explicite par l'opérateur; elles ne sont pas exécutées au build.

### Reprise des indicateurs énergétiques

La migration historique ajoute les colonnes nullables aux synthèses ; la migration
suivante invalide leurs calculs et supprime la table `oko_energy_state`, si elle
existe. Elle ne modifie ni les relevés ni les consommations d'origine. Le retour
arrière automatique est refusé. L'installation vierge ne conserve pas cette table.
Après sauvegarde vérifiée et essais sur copie isolée, arrêter les autres
écrivains, notamment PHP, avant toute migration ou reprise. Le verrou Node ne
protège pas des écritures externes. Le DDL MyISAM peut rester partiellement
appliqué en cas d'échec ; inspecter le schéma avant relance ou restauration.

Au démarrage de l'application configurée, le recalcul reprend automatiquement
toutes les synthèses invalidées avec les paramètres actuels, sans importer de
relevés. Il se répète après modification des synthèses, livraisons ou paramètres.
Une interruption laisse `cumul_partiel` à NULL sur au moins une synthèse et
masque l'énergie dans l'historique ; une nouvelle tentative intervient à
l'ouverture de l'historique, au prochain changement ou au redémarrage. Les
erreurs sont journalisées. Le recalcul individuel de nombreuses journées peut
être long. Ces mécanismes restent à valider sur une base jetable avant usage.

### Post-installation et `oko_configuration`

Le serveur inspecte le schéma au lancement et lors des requêtes applicatives :

- `oko_capteur` absente et base vierge : affichage de `/setup`, puis exécution
  de `setup/install.sql` **après validation du formulaire**, jamais sur un GET.
- `oko_capteur` absente et d'autres tables présentes : avertissement de base
  partielle. Pour réinstaller, cocher la confirmation destructive et saisir
  `INSTALLER`. Les tables historiques visées par le SQL sont supprimées et
  recréées, sauf le calendrier `oko_dateref` qui est conservé. Les autres tables
  ne sont pas supprimées, sauf `oko_energy_state` si sa migration de suppression
  est en attente. Sauvegarder impérativement avant.
- `oko_capteur` présente, mais `oko_configuration` absente, `surfaceMaison`
  absente, vide ou non positive : formulaire de configuration sans réinstallation
  des tables historiques ni remplacement des comptes existants.
- Configuration terminée : `/setup` renvoie vers l'accueil et refuse une
  nouvelle installation. Une panne DB produit une erreur 503, pas un état vierge.

Les tâches en mémoire et la collecte ne démarrent pas avant la fin du setup;
elles peuvent démarrer à la requête suivant sa validation, sans redémarrage.
`/login` reste accessible pour un administrateur existant et `/api/v1/health`
reste une simple vérification HTTP indépendante de MySQL.

L'administrateur lance et complète le setup sans jeton ni connexion préalable.
L'assistant est accessible tant que l'installation est incomplète; réserver
l'accès à l'application à l'administrateur pendant cette étape. Une session
administrateur existante permet de préremplir les paramètres déjà enregistrés,
mais n'est pas obligatoire. Les protections CSRF, la limite de tentatives,
les confirmations de réinstallation et le blocage après configuration restent
en place. Sur base vierge, le SQL d'installation insère une ligne admin;
le setup remplace son mot de passe OkoVision par celui choisi et confirmé
(12 caractères minimum), haché avec scrypt, sans ajouter un second compte.
Les champs `login_boiler` et `pass_boiler` insérés par le SQL sont conservés.
L'authentification des comptes SHA-1 existants reste compatible.

Les formulaires du setup et des paramètres d'administration regroupent les
champs en deux sections : « Installation » et « Granulés et stockage ».
Les explications se déplient avec « Plus d'informations » dans chaque section;
le format de l'adresse chaudière et la condition de capacité du silo restent
visibles lorsque le champ correspondant est affiché. Le mode de chargement
reprend les choix historiques « Utilisation de sacs » et « Présence d'un silo ».
La capacité n'est affichée et obligatoire qu'en mode silo; sa valeur est
conservée lors du passage au mode sacs. Le changement de mode nécessite JavaScript.
Le setup présélectionne le mode silo et « Europe/Paris » pour le fuseau horaire,
sans remplacer les valeurs déjà configurées.
Dans le setup, les exemples des champs vides sont préfixés par « ex: » et
affichés plus légèrement; ils ne sont jamais enregistrés comme valeurs.

Dans le setup et les paramètres d'administration, le bouton « Tester » interroge
depuis le navigateur l'adresse saisie, sans enregistrer la configuration. Une
réponse HTTP permet d'afficher le lien direct vers `/logfiles/pelletronic/` ;
elle ne garantit pas que les fichiers CSV existent ou sont accessibles. Ce
test nécessite JavaScript et peut être bloqué par le navigateur (notamment
contenu mixte HTTP/HTTPS ou restrictions d'accès au réseau local). Il ne
vérifie pas la connexion depuis le serveur OkoVision.

Les opérations du setup sont sérialisées par verrou MySQL; Knex possède aussi
son verrou de migrations. Les écritures de configuration sont transactionnelles.
Le SQL historique et ses DDL ne le sont pas : après une erreur, consulter les
journaux et inspecter/restaurer la copie avant toute reprise. Un échec après la
création de `oko_capteur` peut nécessiter une réparation manuelle; son existence
n'est pas une validation complète du schéma. Ne pas utiliser ce parcours sur
une installation en service.

La table contient les entrées `chaudiere`, `tcRef`, `poidsPellet`,
`surfaceMaison`, `timezone`, `hasSilo`, `siloSize` et `ashtray`. Aucun ancien
fichier privé n'est importé silencieusement; saisir les valeurs vérifiées dans
le formulaire.

- `APP_LANG=FR`, `EN`, `ES` ou `DE` dans `.env` choisit la langue de l'installation;
  français par défaut. Une valeur vide ou inconnue est une erreur.
- `poidsPellet` : poids de granulés en grammes par minute de vis.
- `timezone` : fuseau IANA de l'installation.
- `chaudiere` : hôte de la chaudière, avec port facultatif. Remplacer la valeur
  indicative de l'exemple avant d'utiliser une fonction qui la contacte.
- `tcRef` : température de référence. Une adresse chaudière valide est
  obligatoire pour la collecte automatique.
- `ashtray` : seuil positif de consommation en kg correspondant au remplissage
  du cendrier.
- `surfaceMaison` : surface positive obligatoire pour terminer le setup.
- `hasSilo`, `siloSize` : présence et capacité du silo, obligatoire s'il est présent.
- `APP_LANG` détermine la langue de l'interface; elle n'est pas enregistrée
  dans `oko_configuration`.

Les paramètres utilisent les clés camelCase listées ci-dessus. Pour
reprendre une configuration historique, travailler sur une copie et convertir
`tc_ref`, `poids_pellet`, `surface_maison`, `has_silo` et `silo_size` en
`tcRef`, `poidsPellet`, `surfaceMaison`, `hasSilo` et `siloSize`.
Ne pas modifier le fichier utilisé par une installation PHP en service.

La lecture temps réel utilise les champs `login_boiler` et `pass_boiler`
du compte `admin` dans `oko_user`. Le mot de passe chaudière est décodé depuis
le Base64 historique avant envoi; cet encodage n'est pas un chiffrement.
Il n'y a pas de compte fixe de secours : des identifiants absents ou invalides
sont signalés explicitement. Vérifier les valeurs de l'installation avant
de contacter la chaudière. Le mot de passe du compte admin OkoVision, choisi
au setup, reste indépendant de ces identifiants chaudière.

### Suivi et modification des réglages chaudière

L'espace membre permet de consulter `oko_boiler`, préparer les 19 réglages
historiquement modifiables. Dès qu'un réglage a changé, « Enregistrer et
appliquer » sauvegarde un instantané complet puis commande immédiatement les
seules valeurs modifiées, sans confirmation intermédiaire. La date et l'heure sont fixées au
moment de l'enregistrement dans le fuseau configuré; la saisie d'une date
historique n'est pas proposée. Les brouillons sont conservés entre les écrans temps
réel, mais perdus après rechargement ou départ confirmé.

Les limites et diviseurs proviennent de la chaudière et sont validés côté
serveur; une valeur changée depuis sa lecture bloque la commande. Après envoi,
les valeurs sont relues. Une erreur d'application peut laisser l'instantané
enregistré sans que la commande ait réussi; elle est signalée. Si le résultat est incertain, vérifier la chaudière
et recharger avant toute nouvelle tentative : l'envoi n'est pas répété
automatiquement. Les commandes sont journalisées sans identifiants. L'historique
existant ne garantit pas que ses valeurs aient été appliquées.

**Précaution :** ce parcours peut modifier physiquement la chaudière. Le valider
au préalable sur simulateur ou matériel isolé et sur une copie de base
sauvegardée, jamais sur une installation en service. Les changements effectués
en parallèle par PHP ou un autre client ne sont pas protégés par le verrou Node.

## Base Docker pour le développement et les tests

[`compose.dev.yaml`](../compose.dev.yaml) ne lance que MariaDB 11.4, avec un
projet `okovision-dev` propre. Les bases sont temporaires (`tmpfs`), sans volume
de données persistant. Les ports sont liés à `127.0.0.1` : 3307 pour V2,
3309 pour le setup, 3311 pour V1, 3308 et 3310 pour les tests. Aucun accès à une
base distante ni aux compositions d'exploitation n'est nécessaire.

```sh
cp .env.dev.example .env.dev
mkdir -p secrets
umask 077
openssl rand -hex 32 > secrets/dev-db-password.txt
openssl rand -hex 32 > secrets/dev-db-root-password.txt
npm run dev:local -- --host 127.0.0.1
```

Docker doit être démarré. `dev:local` recrée `db`, attend MariaDB, vérifie la
connexion, puis lance SvelteKit. Le schéma et les données viennent du dump V2;
l'application applique les migrations en attente à son démarrage.
**Chaque lancement efface les modifications de cette base locale.** Si Docker
ou la connexion échouent, SvelteKit n'est pas lancé; si une migration échoue,
l'initialisation de l'application échoue.
`node --env-file=.env.dev scripts/check-db.ts` permet de vérifier séparément la
connexion applicative.
Après Ctrl+C, MariaDB reste démarrée; `npm run db:down` arrête tous les services
de cette composition et efface leurs données temporaires.

Pour démarrer l'application avec le jeu historique V1, lancer
`npm run dev:v1 -- --host 127.0.0.1`. `predev:v1` recrée la base temporaire
`db-v1` sur `DEV_V1_DB_PORT` (3311 par défaut), chargée avec
[`tests/sql/okovision-dataset-v1.sql`](../tests/sql/okovision-dataset-v1.sql),
puis l'application se connecte à cette base sans appliquer les migrations.
La recréation efface les données locales de `db-v1` à chaque lancement; elle ne
touche pas aux bases V2, setup ou de test. Ce jeu V1 ne contient pas `oko_configuration` :
la première ouverture redirige donc vers `/setup`.
La validation du formulaire applique aussi la correction du type ECS de la
matrice existante. Le jeu V1 reste inchangé pour tester cette mise à niveau;
aucune recréation de matrice ni réinstallation des tables n'est nécessaire.

Ne pas écraser des secrets déjà créés : leur changement ne modifie pas le mot
de passe d'une base initialisée. `.env.dev` et les secrets sont ignorés par Git.
Votre `.env` existant est conservé; `dev:local` utilise `.env.dev` à sa place.
Si un port est occupé, modifier `DEV_DB_PORT`, `DEV_V1_DB_PORT` ou
`DEV_TEST_DB_PORT` dans `.env.dev`. Les trois commandes `dev:*` imposent
`DB_ADRESSE` à `127.0.0.1` avec le port de leur service, ainsi que `DB_NAME` et
`DB_USER` à `okovision`. Pour les commandes directes de vérification et de
migration avec `.env.dev`, adapter également `DB_ADRESSE` en cas de changement
du port V2. Un environnement shell
déjà exporté a priorité sur les fichiers env : ne pas exporter de paramètres de
production dans ce terminal. Le jeu V2 contient déjà `oko_configuration` avec
les huit paramètres historiques et les valeurs initiales du PCI des granulés
(4,90 kWh/kg) et du rendement de la chaudière (89,50 %) : le setup n'est pas
nécessaire pour cette base de développement.
La planification automatique reste désactivée en développement. Ne pas utiliser
les actions contactant une chaudière réelle.

À chaque création du conteneur de développement, MariaDB charge
[`setup/install.sql`](../setup/install.sql), puis le dump complet
[`tests/sql/okovision-dataset-v2.sql`](../tests/sql/okovision-dataset-v2.sql).
Le dump remplace les tables du schéma initial et inclut les colonnes capteurs.
Les tests de migration conservent
[`tests/sql/okovision-dataset-v1.sql`](../tests/sql/okovision-dataset-v1.sql),
sans configuration préinstallée. Les bases `db-setup` et `db-setup-test`
restent vierges, sans chargement de SQL.
Ces SQL sont **destructifs et réservés aux bases locales jetables**; ne jamais
les exécuter sur une installation en service. Le schéma est hors des routes
SvelteKit et l'archive PHP reste intacte.

Les synthèses sont décalées du même nombre de jours pour que la dernière
corresponde à hier, en UTC. Leur historique de quatre ans et huit mois tient
dans les cinq dernières années. Les événements silo/cendrier, timestamps
chaudière, dates de référence et bornes des saisons suivent exactement le même
décalage. Les libellés de saisons suivent leurs nouvelles années; leurs bornes
ne tombent donc plus nécessairement en septembre/août. Les dates futures de la
table de référence et les fins de saisons restent des bornes, pas des mesures.
Les valeurs capteurs, consommations, DJU, cycles, quantités et prix sont conservés.
La consommation ECS absente du dump reste `NULL`.

Le dump ne contient **aucun relevé détaillé** : `oko_historique_full` reste vide,
les courbes journalières aussi. Aucun relevé n'est inventé. La matrice V2 associe
`WW1 Pumpe` au type `hotwater[0]`, nécessaire au calcul ECS après import de
relevés réels, comme la matrice créée par le setup. Cela ne complète pas les
consommations ECS absentes des synthèses historiques.
Les jeux V1 et V2
définissent le compte de démonstration **admin / okouser**, avec le hash SHA-1
historique. Ce mot de passe public est réservé au développement local, jamais
à une installation en service. Ne pas déclencher de connexion vers une
chaudière réelle.

### Tester le premier lancement avec une base vierge

Le mode `dev:setup` utilise un service `db-setup` séparé, lié uniquement à
`127.0.0.1:3309`, sans chargement de schéma ni de fixtures. MariaDB crée la base
`okovision` et le compte applicatif, mais **aucune table applicative**.
Le formulaire `/setup` installe le schéma et crée le compte admin avec un mot
de passe choisi. Il ajoute `oko_configuration` via Knex, sans charger de
mesures de démonstration.

```sh
cp .env.appsetup.example .env.appsetup
# Réutiliser les fichiers secrets locaux créés ci-dessus, sans les écraser.
npm run dev:setup -- --host 127.0.0.1
```

Ouvrir <http://localhost:5173/setup>. Arrêter un serveur Vite existant pour
réutiliser ce port, sinon consulter l'adresse affichée par Vite.
La commande attend MariaDB et vérifie la connexion applicative par `SELECT 1`
avant de lancer Vite. Elle charge `.env.appsetup`, sans modifier `.env` ou
`.env.dev`. Renseigner les variables `DB_*` et les chemins des secrets dans ce
fichier privé; si le port change, modifier `DEV_SETUP_DB_PORT` (et `DB_ADRESSE`
pour les commandes de migration manuelles). Comme pour `dev:local`, ne pas
exporter des paramètres de production dans le terminal.

Chaque lancement recrée `db-setup` et efface son contenu, même si le conteneur
était encore démarré. Après Ctrl+C, `npm run appsetup:down` arrête uniquement
`db-setup`; son stockage `tmpfs` est perdu à l'arrêt.
Les services de développement avec fixtures et de tests ne sont pas arrêtés
par cette commande. Le simple lancement ne crée aucune table : valider le
formulaire pour installer. Le cartouche du setup reste orange tant que le test
« Tester » n'a pas confirmé une réponse HTTP pour l'adresse courante; il devient
vert si ce test réussit. Après enregistrement, l'application tente alors de lire
le CSV du jour côté serveur et de créer la matrice. Le test navigateur ne
garantit pas la présence du CSV : cette lecture, en mode lecture seule côté
chaudière, reste la vérification effective avant l'ajout de colonnes et de
capteurs en base. Tester sur une copie isolée et sauvegardée. Si le test n'est
pas positif, ou si le CSV manque, la configuration reste enregistrée, la
collecte reste désactivée et un administrateur peut réessayer depuis `/setup`.
La collecte ne démarre qu'une fois la matrice initialisée. Le calendrier
historique n'est pas encore rempli par le setup.
Les fichiers de jobs ne sont pas des données de base et restent séparément
persistés dans `data/`.

### Tests sur une vraie base

```sh
npm run test:db
```

Cette commande recrée uniquement `db-test` et `db-setup-test` (port 3310,
modifiable via `DEV_SETUP_TEST_DB_PORT`), attend leur disponibilité et vérifie
les dates, les valeurs des synthèses, les événements, les saisons, les timestamps
et les états sans données. Sa base est en mémoire (`tmpfs`) : la recréation
recharge les fixtures sans toucher à la base de développement. Les tests
vérifient aussi la création/application de migrations Knex, l'absence de
réapplication, la reprise après une migration non implémentée et l'annulation
d'une table de test sans modification des synthèses legacy, puis le setup sur
V1 et sur base vierge : confirmation forcée, mot de passe choisi, verrou
concurrent, absence de réinstallation et conservation des données. Les tests
unitaires existants restent indépendants et se lancent avec `npm test`.
Après les tests, `npm run db:down` arrête tous les services de la composition,
y compris les bases de développement; leurs données sont perdues. Les conteneurs
de test restent disponibles jusque-là.

Pour **effacer uniquement la base locale de développement** et recharger les
fixtures avec les dates du jour (les modifications locales en base sont perdues) :

```sh
docker compose --env-file .env.dev -f compose.dev.yaml stop db
docker compose --env-file .env.dev -f compose.dev.yaml up -d --wait db
```

Un arrêt ou un redémarrage du conteneur perd toutes les modifications locales
en base et recharge les fixtures avec les dates recalées. Arrêter seulement
SvelteKit avec Ctrl+C ne stoppe pas MariaDB et ne réinitialise donc pas la base.
Un ancien volume `okovision-dev_dev_db_data`, créé avant le passage en `tmpfs`,
n'est plus utilisé; il peut être supprimé séparément avec
`docker volume rm okovision-dev_dev_db_data` après recréation du service `db`.
Pour un import SQL reproductible hors Compose, définir `@DEV_REFERENCE_DATE`
avant de charger le dump dans la même session SQL.

## Comportement utile à l'exploitation

- Les lectures du tableau de bord utilisent les graphiques, capteurs, relevés et
  annotations configurés dans MySQL. Un jour vide, une erreur ou une donnée
  manquante reste indisponible et n'est pas transformé en mesure nulle.
- Le zoom et le déplacement synchronisés recalculent les quatre indicateurs
  pour la plage choisie via `GET /api/v1/indicators`. Les axes et bornes sont en
  UTC comme dans le comportement historique.
- Le suivi du cendrier compare la consommation journalière après le dernier
  événement `ASHES` au seuil configuré. Le stock utilise le dernier événement
  `PELLET` ou `BAG` et les synthèses postérieures; ce sont des estimations, pas
  des mesures physiques.
- Les pages mensuelles et saisonnières lisent les synthèses existantes. La
  température moyenne affichée reprend la moyenne des extrêmes; le mois courant
  est exclu du graphique saisonnier mais reste dans les totaux et le tableau.
  Les limites et formules détaillées sont répertoriées dans l'[inventaire
  fonctionnel](./migration-v1-to-v2/02-inventaire-fonctionnel-actuel.md).
- La liste des années provient des synthèses journalières, pas des années
  futures de `oko_dateref`. Les sélections de période utilisent des formulaires,
  sans paramètres dans l'URL; un rechargement revient aux périodes par défaut.
  Les anciennes URL avec paramètres sont redirigées vers l'historique.
- Les axes mensuels sont fixes (−10 à 50 °C, 0 à 80 kg/DJU, 0 à 60 cycles) et
  les maxima saisonniers sont fixés à 50 °C, 2 000 kg/DJU et 400 cycles. Les
  valeurs hors limites sont signalées mais ne sont pas entièrement visibles.
- `GET /api/v1/health` contrôle la vitalité HTTP uniquement; il ne contrôle ni
  MySQL ni la chaudière.

## Collecte et imports

N'activer la collecte qu'après sauvegarde, validation sur une copie isolée et
arrêt de tout cron PHP ou autre processus qui écrirait dans les mêmes tables.
Les verrous de l'application Node ne protègent pas contre un écrivain externe.
Ne faire tourner qu'une instance applicative.

Après configuration, la collecte IP démarre automatiquement puis s'exécute à
la minute 02 toutes les deux heures (`2 */2 * * *`) selon `timezone`. La
planification est désactivée en développement. Le mode sans IP n'est pas porté.

### Déclenchement manuel en développement

Après setup et initialisation de la matrice CSV, un administrateur connecté peut
appeler `POST /api/v1/scheduler` pour lancer immédiatement une collecte ponctuelle.
Cette API n'est disponible qu'avec le serveur de développement (`npm run dev`),
pas dans le build de production. Elle n'active pas le calendrier automatique.
Depuis la console du navigateur sur l'application, après connexion :

```js
const response = await fetch('/api/v1/scheduler', { method: 'POST' });
console.log(response.status, await response.json());
```

Avec curl, fournir le cookie de la session administrateur et une origine
identique à celle de l'application (adapter le port) :

```sh
curl -X POST http://127.0.0.1:5173/api/v1/scheduler \
  -H 'Origin: http://127.0.0.1:5173' \
  --cookie 'okovision_session=<session-administrateur>'
```

La réponse `202` contient la tâche (`id`, `status`, etc.), pas le résultat final
de la collecte. Suivre son état via `/private/api/jobs/<id>` : `completed`,
`failed` ou `interrupted`. Les appels simultanés renvoient la même collecte en
attente ou en cours; une collecte planifiée en attente est activée sans doublon.
Les collectes manuelles en attente sont conservées dans le processus; elles ne
reprennent pas après son redémarrage. En développement, les collectes seulement
planifiées restent en attente jusqu'à une activation manuelle.
Les refus sont `401` sans session, `403` sans rôle administrateur ou sans origine
identique, `404` hors développement et `503` si la création de tâche échoue
ou si le setup n'est pas prêt.

**Attention :** ce déclenchement contacte la chaudière configurée, importe ses
CSV et écrit les relevés et synthèses dans la base configurée. Vérifier les
destinations chaudière et `DB_*`, utiliser une copie isolée sauvegardée et
arrêter les autres écrivains avant l'appel. Il ne commande pas la chaudière.

### Traitement et suivi des tâches

La collecte considère une journée complète lorsqu'un relevé à `23:59:00` est
présent; cela ne garantit pas qu'il n'y ait aucun trou. Les journées incomplètes
sont importées puis leur synthèse est recalculée; le jour courant n'est pas
synthétisé. Une interruption peut laisser des écritures MyISAM partielles; les
jobs interrompus sont signalés tant que le processus reste actif. Les jours
partiellement importés sont conservés en mémoire pour être recalculés lors de la
collecte suivante.

Les tâches, leur progression et leurs résultats sont conservés uniquement dans
la mémoire du processus Node. Les tâches terminées, échouées ou interrompues
expirent une heure après leur dernière mise à jour; celles en attente ou en cours
ne sont pas supprimées par ce délai. Un redémarrage ou un arrêt brutal perd
l'historique des tâches et les tâches en attente; aucune reprise après
redémarrage n'est garantie. Aucun dossier `JOBS_DIR` n'est nécessaire. Les CSV
sont actuellement limités à 16 Mio et chargés en mémoire avant insertion. Le
comportement sur une base MyISAM et la latence pendant un import représentatif
restent à valider avant mise en service.

L'import manuel depuis la chaudière crée une tâche asynchrone et prend en charge
les fichiers `touch_YYYYMMDD.csv`. Comme dans le legacy, l'import manuel et la
collecte utilisent la date de chaque ligne CSV sans la comparer à celle du nom
du fichier. Les dates, heures, valeurs et colonnes restent validées avant
insertion; les secondes sont ramenées à `00` et les doublons sont ignorés.
Un relevé du lendemain à minuit est donc conservé sous sa date réelle.
Les imports locaux/USB et en masse ne sont
pas portés. Les membres connectés peuvent consulter les 100 tâches récentes sur
`/private/api/jobs` et une tâche sur `/private/api/jobs/<id>`.

## Connexion membre et reverse proxy

La connexion lit les comptes existants de `oko_user` en reproduisant le hash
historique SHA-1 et son échappement PHP; elle accepte aussi les comptes scrypt
créés par une installation neuve. Seul le setup neuf crée un compte; le login ne
change pas les mots de passe. Tous les membres connectés disposent des routes privées.
Dans « Changer mot de passe », le mot de passe actuel est nécessaire pour choisir et confirmer
un nouveau mot de passe de 12 à 1024 caractères. Il est enregistré en scrypt,
puis la session courante est détruite et la connexion est à renouveler. Les autres
sessions restent actives jusqu'à leur expiration ou leur déconnexion. Comme pour les
comptes créés au setup, le hash scrypt n'est pas compatible avec la connexion PHP
historique : ne pas tester ce changement sur une base partagée avec une installation PHP en service.

Les sessions sont propres à Node, en mémoire, valides huit heures et invalidées
au redémarrage. Le cookie est HttpOnly, SameSite=Lax et Secure sous HTTPS. La
limite partagée de connexion et de changement de mot de passe est de dix tentatives
par adresse sur quinze minutes; son compteur est également en mémoire. Ces choix supposent un seul processus sans
réplica. En exploitation, utiliser HTTPS; derrière un proxy, définir `ORIGIN`
et ne configurer `ADDRESS_HEADER`/`XFF_DEPTH` que si le proxy de confiance
remplace les en-têtes correspondants.

## Docker Compose

L'image applicative s'exécute sans root et le service applicatif écoute derrière
un reverse proxy HTTPS. Le port de l'hôte est lié à l'interface locale par
défaut. Ne pas activer plusieurs réplicas.
Le [guide d'installation Docker](./installation-docker.md) détaille les deux
modes Compose, avec MariaDB locale persistante ou base distante existante.

### Publication d'une release stable

Le workflow doit être présent sur la branche par défaut. Avant le lancement,
mettre à jour `version` dans `package.json` et `package-lock.json`, puis pousser
ce commit sur la branche à publier. Dans GitHub, lancer
**Actions → Release → Run workflow**, choisir cette branche,
saisir la version stable sans `v` (par exemple `2.0.0`) et cocher
**Publier aussi cette version sous le tag latest** uniquement si cette version
doit devenir la version courante.

Le workflow exige que la version saisie corresponde à `package.json` et que le
tag `vX.Y.Z` soit disponible. Il vérifie le démarrage de l'image `linux/amd64`
sans base, publie l'image `linux/amd64` et `linux/arm64` sur GHCR, puis crée le
tag Git et la release GitHub. Le tag Docker `latest` est ajouté uniquement si
la case a été cochée; sinon, il reste inchangé. La publication ne lance aucune
migration et ne certifie pas la mise en service.

### Publication d'une release candidate

Dans GitHub, lancer **Actions → Release candidate → Run workflow**, sélectionner
la branche ou le tag à publier et saisir un nouveau tag de la forme
`v2.0.0-rc.1` : la version doit correspondre à celle de `package.json`.
Le workflow doit être présent sur la branche par défaut et GitHub Actions doit
être autorisé à écrire les releases et les paquets du dépôt.
Le workflow vérifie le démarrage de l'image `linux/amd64` sans base, publie
l'image `linux/amd64` et `linux/arm64` sur GHCR, puis crée une préversion
GitHub pointant vers le commit sélectionné. Il ne lance aucune migration et ne
modifie pas le tag `latest`.

L'image est disponible sous `ghcr.io/<propriétaire>/<dépôt>:<tag>`, avec le
nom du dépôt en minuscules. La visibilité du paquet GHCR et les droits de
lecture doivent être configurés sur GitHub; un paquet privé nécessite une
authentification pour le récupérer. Si la
création de la préversion échoue après la publication, l'image peut rester
sur GHCR : vérifier le paquet et le tag avant de relancer.

```sh
docker pull ghcr.io/stawen/okovision:v2.0.0-rc.1
```

Le contrôle de vitalité ne vérifie ni la base ni la chaudière, et la variante
ARM64 n'est pas démarrée par ce workflow. La publication ne certifie pas la
mise en service : suivre les précautions et validations décrites ci-dessous.

### Base distante

Suivre l'[option base distante](./installation-docker.md#option-2--okovision-avec-une-base-de-données-distante).
Ce mode ne crée aucun service ni volume DB local.

La connexion depuis le conteneur peut être vérifiée avec :

```sh
docker compose exec okovision node scripts/check-db.ts
```

Ce contrôle exécute uniquement `SELECT 1` : il ne valide ni les droits métier,
ni la compatibilité du schéma, ni la connexion à la chaudière.

### MariaDB locale isolée

Suivre l'[option MariaDB locale](./installation-docker.md#option-1--okovision-avec-une-base-de-données-persistante-docker).
Elle crée une base vide, pas les tables métier ni les mesures historiques.
Ne pas monter les SQL destructifs de l'archive comme scripts d'initialisation.
Toute reprise doit être explicite, sauvegardée et faite d'abord sur une copie
isolée. La commande `docker compose exec okovision node scripts/check-db.ts`
fonctionne aussi dans ce mode.

### Limites actuelles des compositions

Les tâches sont conservées en mémoire et ne nécessitent pas de volume. Avec le
système de fichiers en lecture seule, seuls les autres chemins réellement
inscriptibles doivent être montés avec des permissions compatibles avec
l'utilisateur `node`. Les modes Compose et le raccordement d'une base métier ne
sont pas certifiés par le seul démarrage des conteneurs.

## Commandes de validation

```sh
npm run check
npm run lint
npm test
npm run build
```

Ces commandes valident le code et le build local; elles ne remplacent ni les
tests de parité avec PHP, ni les essais de reprise MyISAM, ni un exercice de
sauvegarde/restauration. Les vérifications déjà effectuées et les conditions
de bascule sont suivies dans l'[état à date](./migration-v1-to-v2/06-etat-a-date-de-la-migration.md)
et l'[analyse de faisabilité](./migration-v1-to-v2/01-analyse-technique-et-faisabilite-node-svelte.md).

## Organisation du code pour les contributions

[`src/lib/server/data-access.ts`](../src/lib/server/data-access.ts) assemble
les repositories au premier besoin et réutilise le pool partagé. Les routes
accèdent aux domaines via `getDataAccess()` et ne gèrent pas directement le
pool.

Les repositories de [`src/lib/server/repositories/`](../src/lib/server/repositories/)
reçoivent leur client SQL à la création, limité aux méthodes nécessaires
(`execute`, `query`); ils ne récupèrent ni ne ferment le pool et laissent
remonter les erreurs. Les tests injectent un faux client. Pour ajouter un
domaine, compléter le câblage commun; extraire un service métier seulement si
des règles ou coordinations concrètes le justifient. Ne pas conserver d'état
propre à une requête dans l'assemblage partagé.

Les textes UI et messages sont centralisés dans [`src/lib/ui/i18n.ts`](../src/lib/ui/i18n.ts),
[`src/lib/ui/setup.ts`](../src/lib/ui/setup.ts)
et [`src/lib/server/messages.ts`](../src/lib/server/messages.ts). Les codes
d'événement du logger restent stables quelle que soit la langue. Les détails
d'erreurs des bibliothèques externes ne doivent pas être exposés aux utilisateurs.

Les URL et noms de dossiers de pages sont en anglais, indépendamment de la
langue affichée. Les routes privées et leurs actions sont sous
[`src/routes/private/`](../src/routes/private/), avec le préfixe `/private`.
Les nombres sont formatés en `fr-FR` ou `en-GB`; les dates suivent le fuseau
configuré pour l'installation. La navigation contient des clés de traduction,
pas les libellés eux-mêmes.

L'archive PHP est exclue du lint, des tests, de TypeScript et du contexte Docker;
les accès Vite directs à ses fichiers sont refusés. Ne jamais exposer le dépôt
comme racine statique.

## Vérifications initiales documentées

Le socle initial a été vérifié avec Node.js 26.10.0 : contrôle de types sans
erreur ni avertissement, lint, deux tests SSR, build `adapter-node` et démarrage
à partir d'une copie du seul build avec `npm ci --omit=dev --ignore-scripts`.
Les contrôles HTTP ont couvert l'accueil, les styles, le healthcheck et l'absence
d'accès public à l'archive; le rendu a été regardé en 1440 px et 375 px. Les
204 fichiers archivés et les liens documentaires avaient aussi été contrôlés.

Ces contrôles datent du socle initial, avant les derniers ajouts métier, et
doivent être réexécutés pour un état courant. L'audit npm initial rapportait
14 alertes dans les dépendances de développement (4 faibles, 10 modérées,
notamment `deepmerge` et `minimatch`); `npm audit --omit=dev` ne signalait rien.
Réévaluer cet audit avec les dépendances et la version de Node destinées à la
livraison.
