# NexusFlow SaaS – Outil de Gestion de Projet Multi-Tenant
> **TD1 : Architecture SaaS & Bases de Données NoSQL – PARTIE II (Haute Disponibilité & Sharding)**

Plateforme SaaS multi-tenant inspirée de Trello, Notion et ClickUp, développée avec Node.js, Express, Mongoose et MongoDB 7.0. L'application repose sur une isolation logicielle stricte par entreprise (`companyId`) et s'appuie désormais sur un **cluster MongoDB distribué** intégrant réplication (Replica Sets), partitionnement horizontal (Hashed Sharding), serveur de configuration et routeur `mongos`.

---

## Démarrage Rapide (Commande Unique – 100 % Automatisé)

Comme exigé par le sujet, l'ensemble de l'infrastructure distribuée (Config Server Replica Set de 3 nœuds, 2 Shards de 3 nœuds chacun, 2 routeurs `mongos`, initialisation automatique des Replica Sets, configuration du sharding, injection des fixtures et serveur applicatif) démarre avec **une seule commande** à la racine du projet, sans aucune manipulation manuelle :

```bash
docker compose up -d --build
```
*(ou `docker-compose up -d --build` selon votre version de Docker)*

Une fois le conteneur `nexusflow-mongo-setup` terminé (`Exited 0`, ~20 secondes), l'application est accessible sur :
**http://localhost:3000**

---

## Architecture Distribuée & Flux Réseaux (Partie II)

L'orchestration Docker (`compose.yml`) déploie les composants suivants sur le réseau isolé `saas-network` :

| Composant | Conteneur(s) Docker | Port interne | Rôle |
| :--- | :--- | :--- | :--- |
| **Application SaaS** | `nexusflow-app` | `3000` (exposé hôte) | Serveur Express + SPA Kanban. Se connecte au cluster via `MONGO_URI=mongodb://mongos1:27017,mongos2:27017/nexusflow_saas`. |
| **Routeurs `mongos`** | `nexusflow-mongos1`, `nexusflow-mongos2` | `27017` | Point d'entrée du cluster distribué (2 instances pour la haute disponibilité). Route les requêtes vers les shards. |
| **Config Servers** | `nexusflow-configsvr1/2/3` | `27019` | Replica Set `rs-config` à 3 nœuds (quorum 2/3) hébergeant les métadonnées et la cartographie des chunks. |
| **Shard 1 (Replica Set)** | `nexusflow-shard1-a/b/c` | `27018` | Replica Set `rs-shard1` à 3 nœuds (quorum 2/3) assurant redondance et élection automatique. |
| **Shard 2 (Replica Set)** | `nexusflow-shard2-a/b/c` | `27018` | Replica Set `rs-shard2` à 3 nœuds (quorum 2/3) assurant redondance et élection automatique. |
| **Auto-Provisioning** | `nexusflow-mongo-setup` | — | Initialise `rs-config`, `rs-shard1`, `rs-shard2`, active le sharding et injecte les fixtures. |

### Stratégie de Sharding (*Hashed Sharding*)
* **`nexusflow_saas.notifications`** : `{ "companyId": "hashed" }` — Notifications colocalisées avec les tâches de l'entreprise ; nettoyages par projet/tâche ciblés sur un seul shard.
* **`nexusflow_saas.tasks`** : `{ "companyId": "hashed" }` — Distribution équilibrée des tâches entre `rs-shard1` et `rs-shard2` avec ciblage direct (`SINGLE_SHARD`) lors des requêtes filtrées par tenant.
* **`nexusflow_saas.projects`** : `{ "companyId": "hashed" }` — Colocalisation des espaces projets par entreprise.

`companies` et `users` ne sont pas shardées (petits volumes). La justification complète de la clé, les alternatives écartées et les flux réseau sont dans [SPEC_TECHNIQUE.md §6](SPEC_TECHNIQUE.md). Les observations des tests sont dans [ANALYSE_RESULTATS.md](ANALYSE_RESULTATS.md).

---

## Vérification & Tests Automatisés (Réplication, Sharding, Panne, Charge)

Une fois le cluster démarré (`docker compose up -d --build`), les suites de tests suivantes permettent de valider l'ensemble des exigences :

```bash
# 1. Tests unitaires et validation des schémas / sécurité / UI (55 tests)
npm test

# 2. Audit du cluster distribué : Replica Sets, distribution des chunks,
#    routage SINGLE_SHARD, test de panne brutale (docker stop du Primary)
#    avec élection automatique et réintégration du nœud
npm run test:cluster

# 3. Benchmark de performance multi-tenant sous charge concurrente
npm run test:perf

# 4. Tests d'intégration HTTP complets sur données temporaires isolées
node tests/productivity.integration.js
```

### Commandes manuelles utiles d'inspection (`mongosh`)
```bash
# État global du cluster shardé
docker exec nexusflow-mongos1 mongosh --quiet --eval "sh.status()"

# Distribution effective des chunks et documents entre Shard 1 et Shard 2
docker exec nexusflow-mongos1 mongosh nexusflow_saas --quiet --eval "db.tasks.getShardDistribution(); db.notifications.getShardDistribution();"

# État de réplication d'un shard (PRIMARY / SECONDARY)
docker exec nexusflow-shard1-a mongosh --port 27018 --quiet --eval "rs.status().members.map(m => ({ name: m.name, state: m.stateStr }))"
```

---

## Données de Démonstration & Isolation Multi-Tenant

Au premier démarrage, `scripts/seed-cluster.js` injecte automatiquement **12 entreprises, 203 tâches et 121 notifications**, dont deux comptes de démonstration accessibles en 1 clic depuis l'écran de connexion :
1. **Nebula Tech (SaaS Cloud)** : *Sarah Connor (CTO)*, *Marc Levy (DevSecOps)* — Projet *Cluster MongoDB Sharding*.
2. **GreenSolar Collectif** : *Elena Rostova (Product Lead)* — Projet *Portail Autoconsommation*.

> **Attention :** Le bouton **Réinitialiser & Démo** dans l'en-tête demande confirmation, puis remplace les données de toutes les entreprises.

### Fonctionnalités Applicatives
- **Isolation Multi-Tenant (*Shared Database, Shared Schema*)** : Clé `companyId` immuable au premier niveau des collections filles, validation par middleware `requireTenant` (`X-Company-Id`) et blocage HTTP 403 des assignations inter-entreprises.
- **Tableau Kanban Interactif** : 4 colonnes (*À faire*, *En cours*, *En revue*, *Terminé*), Drag & Drop HTML5, multi-assignation de collaborateurs, discussion/chat embarquée par tâche, tags, priorités et suivi des échéances.
- **Productivité & Pilotage** : Recherche instantanée insensible aux accents/casse, filtres dynamiques, historique serveur des modifications, archivage/restauration de projets, notifications internes par utilisateur et vues *Tableau de bord (KPI)* / *Équipe*.

---

## Structure du Projet

```text
.
├── compose.yml                # Orchestration Docker Compose du cluster distribué (12 conteneurs + 1 d'initialisation)
├── docker-compose.yml         # Alias de compatibilité
├── Dockerfile                 # Conteneurisation Node.js 20 Alpine
├── config.env                 # Configuration externalisée (MONGO_URI=mongodb://mongos1:27017,mongos2:27017/nexusflow_saas)
├── package.json               # Dépendances et scripts de tests (test, test:cluster, test:perf)
├── server.js                  # Point d'entrée Express et serveur SPA
├── scripts/
│   ├── init-cluster.sh        # Initialisation automatisée des Replica Sets et du Hashed Sharding
│   ├── seed-cluster.js        # Injection automatisée des fixtures multi-tenant
│   └── package-zip.sh         # Génération de l'archive de remise
├── src/
│   ├── middleware/tenant.js   # Middleware d'isolation multi-tenant stricte
│   ├── models/                # Company, User, Project, Task, Notification
│   ├── routes/                # Auth, CRUD, notifications et seed
│   └── utils/                 # Authentification scrypt, historique et notifications
├── public/                    # Interface SPA (Kanban, Dashboard, Équipe, Dialogues, Notifications)
├── tests/                     # Tests unitaires, cluster (failover/sharding) et benchmark
├── docs/                      # Référence API, guide de recette et historique
├── SPEC_TECHNIQUE.md          # Spécification technique (architecture serveurs & flux réseaux)
├── SPEC_FONCTIONNELLE.md      # Spécification fonctionnelle
└── ANALYSE_RESULTATS.md       # Analyse des tests de réplication, sharding, panne et performance
```

---

## Dialogues, Navigation et Limites

- Les confirmations et erreurs utilisent des dialogues harmonisés avec les thèmes clair et sombre, des actions destructrices rouges et le focus initial sur « Annuler ». Échap ferme le dialogue supérieur.
- L'identité utilise les en-têtes de démonstration `X-Company-Id` et `X-User-Id`, qui ne remplacent pas une authentification serveur de production.
- [Guide de tests manuels et automatisés](docs/TESTING.md) · [Référence des routes API](docs/API.md)