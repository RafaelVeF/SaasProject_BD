# Spécification Technique & Modélisation NoSQL (MongoDB)
## Plateforme SaaS Multi-Tenant : NexusFlow (TD1 - Parties I & II)

---

## 1. Principes d'Architecture & Stratégie Multi-Tenant

### 1.1 Modèle Multi-Tenant : Isolation Logique Stricte (*Shared Database, Shared Schema*)
Dans cette architecture SaaS, toutes les données résident au sein d'une même base de données MongoDB, optimisant la mutualisation des ressources matérielles, la simplicité opérationnelle et les coûts d'hébergement.

Pour garantir une **isolation logique étanche entre les entreprises** :
- **Clé de cloisonnement (`companyId`)** : Présente obligatoirement et immuable au premier niveau des collections filles (`users`, `projects`, `tasks`, `notifications`).
- **Filtrage par middleware (`requireTenant`)** : Les routes des collections filles valident `X-Company-Id`, puis les opérations filtrent ce contexte. Les routes d'authentification, de gestion des entreprises et de seed ont un périmètre distinct ; le seed réinitialise globalement la base.
- **Validation anti-fuite inter-entreprises** : Lors de l'assignation de membres à un projet ou à une tâche, l'API valide en amont que chaque identifiant d'utilisateur appartient strictement au `companyId` actif. Tout écart renvoie immédiatement un code HTTP `403 Forbidden`.

### 1.2 Sharding & Montée en Charge (Partie II, déployé)
> [!IMPORTANT]
> **Shard key déployée : `{ "companyId": "hashed" }`** sur `projects`, `tasks` et `notifications`.
>
> 1. **État actuel** : cluster shardé (2 shards en Replica Set de 3 nœuds, Config Server Replica Set de 3 nœuds, 2 routeurs `mongos`), initialisé automatiquement par `scripts/init-cluster.sh`. Voir la section 6.
> 2. **Placement** : une valeur hachée unique ne peut pas être découpée ; toutes les données d'une entreprise résident donc sur un seul shard. La répartition se fait entre entreprises, pas à l'intérieur d'une entreprise (justification en 6.4).
> 3. **Connexion agnostique du code source** : L'application lit exclusivement la chaîne de connexion depuis `MONGO_URI` (dans `config.env`). Le passage du standalone (Partie I) aux routeurs `mongos` (Partie II) n'a demandé aucune modification du code métier.

---

## 2. Modélisation Détaillée des Collections (Structures JSON)

### 2.1 Collection `companies` (Entreprises / Tenants)
Représente l'entité juridique et organisationnelle souscrivant au service SaaS.

```json
{
  "_id": { "$oid": "670d1a000000000000000001" },
  "name": "Nebula Tech (SaaS Cloud)",
  "plan": "ENTERPRISE",
  "createdAt": { "$date": "2026-10-14T16:00:00Z" }
}
```

### 2.2 Collection `users` (Collaborateurs)
Collaborateurs rattachés obligatoirement à une entreprise hôte.

```json
{
  "_id": { "$oid": "670d1b000000000000000010" },
  "companyId": { "$oid": "670d1a000000000000000001" },
  "name": "Sarah Connor",
  "email": "sarah@nebula.io",
  "role": "CTO",
  "avatarColor": "#6366f1",
  "createdAt": { "$date": "2026-10-14T16:05:00Z" }
}
```

### 2.3 Collection `projects` (Espaces Projets)
Espace de travail regroupant une équipe de collaborateurs et un ensemble de tâches Kanban.

```json
{
  "_id": { "$oid": "670d1c000000000000000020" },
  "companyId": { "$oid": "670d1a000000000000000001" },
  "name": "Cluster MongoDB Sharding",
  "description": "Préparation de l'architecture distribuée Partie II",
  "archived": false,
  "memberIds": [
    { "$oid": "670d1b000000000000000010" },
    { "$oid": "670d1b000000000000000011" }
  ],
  "createdAt": { "$date": "2026-10-14T16:10:00Z" }
}
```

### 2.4 Collection `tasks` (Tâches, Kanban & Fil de Discussion)
Unités de travail visualisables et déplaçables au sein du tableau Kanban, supportant la multi-assignation et l'embarquement (*Embedding NoSQL*) des commentaires de discussion.

```json
{
  "_id": { "$oid": "670d1d000000000000000030" },
  "companyId": { "$oid": "670d1a000000000000000001" },
  "projectId": { "$oid": "670d1c000000000000000020" },
  "assigneeId": { "$oid": "670d1b000000000000000010" },
  "assigneeIds": [
    { "$oid": "670d1b000000000000000010" },
    { "$oid": "670d1b000000000000000011" }
  ],
  "title": "Définir la Shard Key {companyId: 1}",
  "description": "Assurer la colocalisation des documents par entreprise sur le cluster",
  "status": "DONE",
  "priority": "CRITICAL",
  "tags": ["Database", "MongoDB", "Architecture"],
  "comments": [
    {
      "userId": { "$oid": "670d1b000000000000000010" },
      "authorName": "Sarah Connor",
      "text": "La shard key composite {companyId: 1, _id: 1} est validée pour la Partie II !",
      "createdAt": { "$date": "2026-10-14T16:20:00Z" }
    }
  ],
  "dueDate": { "$date": "2026-10-25T00:00:00Z" },
  "history": [
    {
      "actorId": { "$oid": "670d1b000000000000000010" },
      "actorName": "Sarah Connor",
      "action": "updated",
      "changes": [{ "field": "status", "before": "TODO", "after": "DONE" }],
      "createdAt": { "$date": "2026-10-14T16:25:00Z" }
    }
  ],
  "createdAt": { "$date": "2026-10-14T16:15:00Z" }
}
```

> **Justification du choix d'Embedding pour les commentaires :**  
> Les commentaires constituent des sous-documents indissociables de la tâche. L'imbrication (*Embedding*) tire pleinement parti du modèle document de MongoDB : une seule opération atomique de lecture charge la carte Kanban et son historique d'échanges sans jointure (*$lookup*) coûteuse, et la suppression en cascade de la tâche élimine naturellement ses commentaires.

---

### 2.5 Collection `notifications`

Documents persistants contenant `companyId` (obligatoire, immuable), `userId` (destinataire obligatoire, immuable), `taskId`, `projectId`, `type` (`assignment` ou `comment`), `message`, `readAt` (initialement `null`) et `createdAt`.

Les lectures et modifications de lecture filtrent à la fois `companyId` et `userId`. L'acteur est exclu et les destinataires sont dédupliqués puis validés dans l'entreprise avant insertion.

### 2.6 Règles de persistance

- `Project.archived` vaut `false` par défaut ; les anciens documents sans ce champ sont traités comme actifs.
- `dueDate` est facultatif, normalisé à minuit UTC depuis une date calendaire valide. `null` ou chaîne vide efface l'échéance.
- `Task.history` est produit par le serveur pour création, modification directe et commentaire (`created`, `updated`, `commented`). Les différences utilisent les valeurs après conversion/trim Mongoose ; l'historique client est ignoré.
- `optimisticConcurrency` protège les sauvegardes de tâches par contrôle de version ; il n'y a pas de fusion automatique en cas de conflit.
- L'historique est embarqué, sans pagination ni rétention ; il ne constitue pas un journal d'audit exhaustif des nettoyages en masse. La taille des documents et la limite MongoDB de 16 Mio restent à surveiller.
- Les notifications sont écrites après la tâche, sans transaction multi-documents ni outbox. Une erreur de livraison est journalisée sans annuler la mutation sauvegardée ; aucune relivraison n'est garantie.
- Les suppressions de tâche/projet/utilisateur/entreprise nettoient les notifications correspondantes. Les cascades ne sont pas transactionnelles ; le seed efface aussi les notifications.

## 3. Stratégie d'Indexation & Optimisation

Les index composés des collections filles respectent la **règle du préfixe `companyId`** pour soutenir les filtres d'entreprise :

| Collection | Spécification de l'index | Rôle & Justification |
| :--- | :--- | :--- |
| **`companies`** | `{ "_id": 1 }` *(Index primaire)* | Résolution directe et validation rapide de l'existence de l'entreprise. |
| **`users`** | `{ "companyId": 1, "email": 1 }` *(Unique)* | Unicité de l'email au sein de chaque tenant (permet le même email dans deux entreprises différentes si nécessaire). |
| **`projects`** | `{ "companyId": 1, "_id": 1 }` | Recherche d'un projet dans son entreprise. La shard key hachée ajoute l'index `{ "companyId": "hashed" }`. |
| **`tasks`** | `{ "companyId": 1, "projectId": 1, "status": 1 }` | Filtres d'entreprise, de projet et de statut ; ne couvre pas à lui seul tous les champs retournés ni le tri par création. |
| **`notifications`** | `{ "companyId": 1, "userId": 1, "createdAt": -1 }` | Chargement des notifications récentes d'un destinataire dans son entreprise. |

Ces index ne sont pas une preuve de requêtes couvertes ou d'absence de scan. Valider les plans avec `explain()` et la volumétrie cible ; la recherche titre/tags est locale aux tâches déjà chargées, pas un index texte MongoDB.

---

## 4. Configuration de connexion

L'application s'appuie sur le fichier `config.env` :
```env
PORT=3000
MONGO_URI=mongodb://mongos1:27017,mongos2:27017/nexusflow_saas
MONGO_MAX_POOL_SIZE=20
MONGO_TIMEOUT_MS=10000
```

- Les deux routeurs `mongos` sont listés : le driver répartit les connexions entre eux et bascule sur le second si l'un tombe. Il n'y a ni option `replicaSet` ni `directConnection=true`, qui ne s'appliquent pas à des `mongos`.
- En Partie I, la valeur était `mongodb://mongodb:27017/nexusflow_saas?directConnection=true` (standalone). Seule cette ligne a changé.
- La création des Replica Sets, des shards, des shard keys et des fixtures est réalisée par le conteneur `mongo-setup`, pas par l'application (section 6.3).

## 5. API, interface et limites de sécurité

- [Référence API](docs/API.md) : routes, en-têtes, archives et notifications.
- [Recette](docs/TESTING.md) : commandes, tests HTTP isolés et vérifications manuelles.
- `public/dialogs.js` / `dialogs.css` gèrent les dialogues ; `task-tools.js` gère recherche/retard ; `productivity.js` gère historique, archives et boîte de notifications.
- La connexion vérifie un mot de passe, mais les appels suivants utilisent des en-têtes contrôlés par le client. `localStorage` n'est pas une session serveur et les rôles métier ne constituent pas un contrôle d'accès.
- Notifications : les 100 plus récentes sont renvoyées, avec un compteur couvrant toutes les non-lues. Actualisation à l'ouverture/changement de contexte, pas de push ni e-mail.

---

## 6. Architecture distribuée (Partie II)

### 6.1 Serveurs

Tous les conteneurs sont définis dans `compose.yml` et partagent le réseau Docker `saas-network` (bridge). Seul le port `3000` de l'application est publié sur l'hôte.

| Rôle | Conteneurs | Port interne | Replica Set | Rôle dans le cluster |
| :--- | :--- | :--- | :--- | :--- |
| Application | `nexusflow-app` | `3000` (publié) | — | Express + SPA ; client MongoDB unique via `mongos`. |
| Routeurs | `nexusflow-mongos1`, `nexusflow-mongos2` | `27017` | — | Point d'entrée du cluster ; routent chaque requête vers le ou les shards concernés selon la table des chunks. Sans état : deux instances pour éviter un point unique de défaillance. |
| Config Servers | `nexusflow-configsvr1/2/3` | `27019` | `rs-config` (`configsvr: true`) | Métadonnées : liste des shards, collections shardées, plages de chunks. 3 nœuds, majorité 2/3. |
| Shard 1 | `nexusflow-shard1-a/b/c` | `27018` | `rs-shard1` | Données ; `shard1-a` a la priorité 2 (Primary préféré), `b` et `c` priorité 1. |
| Shard 2 | `nexusflow-shard2-a/b/c` | `27018` | `rs-shard2` | Idem pour le second shard. |
| Initialisation | `nexusflow-mongo-setup` | — | — | Conteneur éphémère : initialise les Replica Sets, ajoute les shards, shard les collections, injecte les fixtures, puis se termine (`Exited 0`). |

Total : 12 conteneurs permanents (3 config, 6 shard, 2 mongos, 1 app) et 1 conteneur d'initialisation.

### 6.2 Flux réseau

```text
Navigateur ──HTTP :3000──► nexusflow-app
                              │  MONGO_URI = mongos1:27017,mongos2:27017
                              ▼
                 ┌──────── mongos1 / mongos2 (:27017) ────────┐
                 │   lit la table des chunks                   │
                 ▼                                              ▼
     rs-config (:27019)                        rs-shard1 (:27018)   rs-shard2 (:27018)
     configsvr1/2/3                            shard1-a/b/c         shard2-a/b/c
                                                  │  réplication oplog  │
                                                  └ Primary ──► Secondaries ┘
```

| Source | Destination | Port | Contenu |
| :--- | :--- | :--- | :--- |
| Navigateur (hôte) | `app` | 3000 | API REST + fichiers statiques. |
| `app` | `mongos1`, `mongos2` | 27017 | Toutes les lectures/écritures de l'application. L'app ne parle jamais directement aux shards. |
| `mongos` | `configsvr1/2/3` | 27019 | Lecture des métadonnées et de la table de routage. |
| `mongos` | Primary de chaque shard | 27018 | Requêtes ciblées (`SINGLE_SHARD`) ou diffusées (scatter-gather) si le filtre ne contient pas `companyId`. |
| Membres d'un même Replica Set | entre eux | 27018 / 27019 | Réplication (oplog) et heartbeats toutes les 2 s, servant à détecter la panne du Primary. |
| Primaries des shards | `rs-config` | 27019 | Mise à jour des métadonnées (migrations de chunks par le balancer). |
| `mongo-setup` | tous les nœuds | 27017-27019 | Uniquement au démarrage. |

### 6.3 Automatisation du démarrage

`docker compose up -d --build` suffit :

1. Les 9 `mongod` démarrent ; leur healthcheck (`ping`) passe à `healthy`.
2. `mongo-setup` attend ces 9 healthchecks puis exécute `scripts/init-cluster.sh` :
   - `rs.initiate` de `rs-config`, `rs-shard1`, `rs-shard2` (idempotent : ignoré si déjà initialisé) ;
   - attente d'un Primary sur chaque Replica Set et de la disponibilité de `mongos1` ;
   - `sh.addShard` des deux Replica Sets, `sh.enableSharding("nexusflow_saas")`, `sh.shardCollection` des trois collections ;
   - `scripts/seed-cluster.js` : fixtures (12 entreprises), ignorées si la base contient déjà des données.
3. `app` ne démarre qu'après la fin réussie de `mongo-setup` (`service_completed_successfully`).

Les volumes nommés conservent les données entre deux `docker compose up` ; `docker compose down -v` repart d'un cluster vide.

### 6.4 Choix et justification de la clé de sharding

**Clé retenue : `{ companyId: "hashed" }`** pour `projects`, `tasks` et `notifications`.

Critères évalués :

| Critère | Évaluation pour `companyId` haché |
| :--- | :--- |
| Présence dans les requêtes | Toutes les requêtes des collections filles filtrent `companyId` (middleware `requireTenant`). `mongos` cible donc un seul shard (`SINGLE_SHARD`), vérifié par `explain()` dans `tests/cluster.verification.js`. |
| Isolation multi-tenant | Toutes les données d'une entreprise sont sur le même shard : aucune requête d'un tenant ne touche le shard d'un autre, et les suppressions en cascade (projet → tâches → notifications) restent locales à un shard. |
| Répartition des écritures | Le hachage distribue les entreprises uniformément entre les shards, y compris les nouvelles. Une clé `companyId` par plage (non hachée) enverrait toutes les nouvelles entreprises (`ObjectId` croissants) sur le même dernier chunk. |
| Pré-découpage | Sur une collection vide, une clé hachée simple crée immédiatement des chunks sur les deux shards : la répartition est visible dès les fixtures, sans attendre le balancer. |
| Cardinalité | Une valeur par entreprise. Suffisant tant qu'il y a beaucoup plus d'entreprises que de shards. |
| Immuabilité | `companyId` est immuable dans les schémas Mongoose, ce qui évite toute migration de document entre shards. |

**Pourquoi `notifications` utilise aussi `companyId` (et pas `userId`)** : les lectures filtrent `companyId` + `userId` et restent ciblées avec les deux clés ; en revanche, les nettoyages par entreprise, projet ou tâche ne filtrent pas `userId` et auraient été diffusés à tous les shards avec `{ userId: "hashed" }`. Une clé commune colocalise aussi les notifications avec les tâches qui les produisent.

**Collections non shardées** : `companies` (une ligne par tenant, petite table de référence) et `users` (faible volume, lue à chaque connexion ; non shardée, son index unique `{ companyId: 1, email: 1 }` garantit simplement l'unicité de l'email par entreprise, sans les contraintes que MongoDB impose aux index uniques des collections shardées). Elles résident sur le shard primaire de la base et restent répliquées.

**Alternatives écartées** :

| Clé | Raison du rejet |
| :--- | :--- |
| `{ _id: "hashed" }` | Répartition parfaite mais aucune requête métier ne filtre `_id` seul : chaque lecture Kanban deviendrait un scatter-gather sur tous les shards. |
| `{ companyId: 1 }` (plage) | `ObjectId` monotones : toutes les nouvelles entreprises écrivent sur le même shard (hotspot). |
| `{ companyId: 1, _id: 1 }` (envisagée en Partie I) | Permet de découper une grosse entreprise, mais même problème de monotonie sur les nouveaux tenants, et pas de pré-découpage : avec les fixtures, tout resterait sur un shard jusqu'au passage du balancer. |
| `{ projectId: "hashed" }` | Bonne répartition, mais les vues par entreprise (dashboard, équipe, nettoyage) deviendraient multi-shards et l'isolation par tenant serait perdue. |

**Limite assumée** : une entreprise ne peut pas dépasser la capacité d'un shard, car son chunk (une seule valeur hachée) est indivisible (*jumbo chunk*). Si un très gros client apparaissait, l'évolution serait `{ companyId: 1, _id: "hashed" }` (clé hachée composée, MongoDB ≥ 4.4) avec des zones pré-découpées, via `reshardCollection` (MongoDB ≥ 5.0) sans interruption de service.

### 6.5 Haute disponibilité

- **Panne du Primary d'un shard** : les Secondaries ne reçoivent plus de heartbeat ; après `electionTimeoutMillis` (10 s par défaut), un Secondary est élu Primary par la majorité restante (2/3). `mongos` découvre le nouveau Primary et reprend le routage sans intervention.
- **Écritures pendant l'élection** : elles peuvent recevoir une erreur réessayable ; les *retryable writes* du driver Node (activés par défaut) les rejouent une fois. Une écriture arrivant pendant toute la durée de l'élection peut néanmoins échouer.
- **Retour du nœud arrêté** : il redémarre comme Secondary, rattrape l'oplog puis, ayant la priorité 2, peut reprendre le rôle de Primary (*priority takeover*).
- **Panne d'un config server** : `rs-config` garde sa majorité (2/3) ; les métadonnées restent lisibles et modifiables.
- **Panne d'un `mongos`** : le driver utilise l'autre routeur listé dans `MONGO_URI`.
- **Non couvert** : perte simultanée de 2 nœuds d'un même Replica Set (plus de majorité, shard en lecture seule si un Secondary survit), et tous les conteneurs sur un seul hôte Docker (pas de tolérance à la panne de la machine).
