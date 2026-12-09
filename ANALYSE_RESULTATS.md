# Analyse des résultats – TD1 Partie II

Ce document présente les observations des tests de réplication, de sharding et de panne du cluster MongoDB. L'architecture et la justification de la clé de sharding sont dans [SPEC_TECHNIQUE.md §6](SPEC_TECHNIQUE.md).

Toutes les valeurs ci-dessous ont été mesurées le 9 décembre 2026 sur un cluster démarré avec `docker compose up -d --build`, sans aucune commande manuelle.

## Environnement

| Élément | Valeur |
| :--- | :--- |
| Machine | Windows 11, AMD Ryzen 7 7435HS (16 threads), 15,8 Go de RAM |
| Docker | Docker Desktop, moteur 29.9.3 (VM Linux : 16 CPU, 7,7 Go) |
| MongoDB | 7.0.48 (image `mongo:7.0`) |
| Topologie | `rs-config` (3 nœuds), `rs-shard1` (3 nœuds), `rs-shard2` (3 nœuds), `mongos1`, `mongos2`, application |
| Fixtures | 12 entreprises, 13 utilisateurs, 12 projets, 203 tâches, 121 notifications (`scripts/seed-cluster.js`) |
| Outils | `npm run test:cluster`, `npm run test:perf`, une sonde HTTP qui écrit une tâche toutes les 250 ms pendant les pannes, et `mongosh` |

## 1. Démarrage automatisé

| Observation | Résultat |
| :--- | :--- |
| Démarrage des `mongod` → tous `healthy` | ≈ 8 s |
| Durée du conteneur `mongo-setup` (initialisation des Replica Sets, des shards et du sharding, puis fixtures) | 18,2 s, code de sortie `0` |
| Premier `mongod` démarré → application lancée | 27 s |
| Application `healthy` | ≈ 10 s après son lancement |
| `GET /api/health` | `database: CONNECTED`, `cluster.mode: sharded`, `rs-shard1` et `rs-shard2` à l'état 1 |

Le journal de `mongo-setup` montre les 5 étapes dans l'ordre et se termine par `Cluster MongoDB prêt et opérationnel !`. Aucune commande n'a été nécessaire après `docker compose up`.

## 2. Réplication

Les documents ont été comptés directement sur chaque nœud de chaque shard, sans passer par `mongos` :

| Nœud | Rôle | tasks | projects | notifications | users | companies |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| shard1-a | PRIMARY | 101 | 6 | 60 | 13 | 12 |
| shard1-b | SECONDARY | 101 | 6 | 60 | 13 | 12 |
| shard1-c | SECONDARY | 101 | 6 | 60 | 13 | 12 |
| shard2-a | PRIMARY | 102 | 6 | 61 | 0 | 0 |
| shard2-b | SECONDARY | 102 | 6 | 61 | 0 | 0 |
| shard2-c | SECONDARY | 102 | 6 | 61 | 0 | 0 |

`rs-config` : 1 PRIMARY et 2 SECONDARY.

**Observations** :

- Les 3 membres d'un même shard ont exactement les mêmes comptes. Chaque document existe donc en **3 copies**.
- `users` et `companies`, qui ne sont pas shardées, se trouvent uniquement sur `rs-shard1`, le shard primaire de la base (`config.databases` indique `primary: rs-shard1`). Elles sont elles aussi répliquées 3 fois.

## 3. Sharding et répartition

| Collection | Clé | Documents rs-shard1 | Documents rs-shard2 | Chunks (shard1 / shard2) |
| :--- | :--- | ---: | ---: | :--- |
| tasks | `{ companyId: "hashed" }` | 101 (49,8 %) | 102 (50,2 %) | 2 / 2 puis 1 / 1 |
| projects | `{ companyId: "hashed" }` | 6 | 6 | 1 / 1 |
| notifications | `{ companyId: "hashed" }` | 60 (49,6 %) | 61 (50,4 %) | 2 / 2 puis 1 / 1 |

Placement des entreprises, déterminé avec `explain()` sur chaque `companyId` : **6 entreprises sur `rs-shard1` et 6 sur `rs-shard2`**.

| Requête via `mongos` | Plan | Shards interrogés |
| :--- | :--- | :--- |
| `tasks.find({ companyId: <Nebula Tech> })` | `SINGLE_SHARD` | `rs-shard2` uniquement |
| `tasks.find({ status: "TODO" })` (sans `companyId`) | `SHARD_MERGE` | `rs-shard1` et `rs-shard2` |

**Observations** :

- La répartition est effective et presque équilibrée. Le `shardCollection` sur une collection vide crée tout de suite 2 chunks par shard, sans attendre le balancer. Plus tard dans la journée, nous avons relevé 1 chunk par shard pour les trois collections : depuis MongoDB 7.0, l'AutoMerger fusionne les chunks voisins d'un même shard. Les plages couvertes et les documents ne changent pas de shard, chaque shard garde exactement ses entreprises.
- L'équilibre à 50/50 est en partie dû au hasard : la répartition se fait par entreprise et non par document. Avec 12 tenants, une entreprise beaucoup plus volumineuse aurait déséquilibré les shards ; l'équilibre s'améliore avec le nombre d'entreprises.
- Les requêtes de l'application, qui filtrent toujours `companyId`, n'interrogent qu'un seul shard. Seule une requête sans `companyId` est diffusée aux deux, et l'application n'en fait pas sur ces collections.

## 4. Pannes

### 4.1 Arrêt propre du Primary (`npm run test:cluster`)

`docker stop nexusflow-shard1-a` :
- `shard1-b` est élu Primary en **5,0 s** ;
- `/api/health`, la liste des entreprises et des projets, et la création d'une tâche réussissent ;
- après `docker start`, `shard1-a` revient en SECONDARY, puis reprend le rôle de Primary grâce à sa priorité 2 (constaté ensuite dans `rs.status()`).

L'élection est rapide parce qu'un `docker stop` envoie SIGTERM : le Primary se retire de lui-même (*step down*) avant de s'arrêter.

### 4.2 Crash du Primary d'un shard (`docker kill`)

Le Primary `shard2-a` est tué par SIGKILL pendant qu'une sonde crée une tâche toutes les 250 ms pour une entreprise hébergée sur `rs-shard2`.

| Mesure | Résultat |
| :--- | :--- |
| Nouveau Primary | `shard2-c`, élu **10,8 s** après le crash |
| Requêtes de la sonde après le crash | 36 |
| **Échecs** | **0** |
| Requête en cours pendant l'élection | Mise en attente **10,5 s**, puis réussie |
| Latence des requêtes suivantes | 14 à 37 ms (normale) |
| Retour de `shard2-a` | Redémarré, il a rattrapé son retard puis est redevenu PRIMARY (priorité 2) |

**Observations** :

- Les 10,8 s correspondent au délai `electionTimeoutMillis` (10 s), plus le temps de détecter la panne grâce aux heartbeats.
- Le service ne renvoie pas d'erreur : `mongos` et le driver retiennent l'écriture jusqu'à l'élection du nouveau Primary. L'utilisateur subit un **délai** d'environ 10 s sur cette requête, sans perte de données.
- L'application n'a jamais été redémarrée. La reprise est entièrement automatique.
- Seules les entreprises hébergées sur `rs-shard2` sont concernées. Celles de `rs-shard1` ne dépendent pas de ce Replica Set ; cela n'a pas été mesuré pendant ce test.

### 4.3 Crash d'un routeur (`docker kill nexusflow-mongos1`)

| Mesure | Résultat |
| :--- | :--- |
| Requêtes après le crash | 37 |
| Échecs | 0 |
| Latence maximale | 34 ms |

Le driver bascule immédiatement sur `mongos2`, listé dans `MONGO_URI`, sans délai perceptible.

### 4.4 Crash du Primary des config servers (`docker kill nexusflow-configsvr1`)

| Mesure | Résultat |
| :--- | :--- |
| Nouveau Primary de `rs-config` | `configsvr2`, élu en 11,3 s |
| Création de tâche via l'API pendant la panne | HTTP 201 (réussie) |
| Retour de `configsvr1` | SECONDARY |

Les métadonnées de routage étant déjà en cache dans les `mongos`, les requêtes de l'application continuent de fonctionner même pendant l'élection.

## 5. Performance (indicatif)

`npm run test:perf` : 200 requêtes, concurrence 20, un tiers d'écritures (création de tâches) et deux tiers de lectures Kanban, réparties sur les 12 entreprises. Trois exécutions :

| Exécution | Débit | Moyenne | p50 | p95 | Max | Erreurs |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 126,7 req/s | 153,8 ms | 141,3 ms | 283,7 ms | 510,1 ms | 0 % |
| 2 | 144,7 req/s | 134,5 ms | 126,0 ms | 211,9 ms | 290,9 ms | 0 % |
| 3 | 173,5 req/s | 111,3 ms | 107,2 ms | 152,4 ms | 283,4 ms | 0 % |

**Observations** :

- Aucune erreur. Les performances s'améliorent d'une exécution à l'autre (caches chauds).
- Une requête isolée prend 14 à 37 ms (mesuré par la sonde) ; sous une concurrence de 20, la latence monte à environ 110–150 ms.
- Les 13 conteneurs partagent la même machine. Ces chiffres montrent donc le coût du routage par `mongos` et de la réplication, mais **pas** le gain de capacité du sharding, qui n'apparaît que si les shards tournent sur des machines distinctes.

## 6. Conclusion

| Exigence du sujet | Constat |
| :--- | :--- |
| Application fonctionnelle sur la nouvelle infrastructure | Oui : démarrage en une commande, API saine, tests de bout en bout et benchmark sans erreur. |
| Plusieurs copies des données | Oui : 3 copies identiques par shard, et 3 copies des métadonnées dans `rs-config`. |
| Répartition effective entre les shards | Oui : 6 entreprises par shard, 101 / 102 tâches, 60 / 61 notifications ; requêtes applicatives ciblées sur un seul shard. |
| Reprise automatique après la perte du Primary | Oui : nouveau Primary en 10,8 s après un crash, 0 requête en échec, aucune intervention manuelle. Le seul effet visible est un délai d'environ 10 s sur les écritures du shard touché. |

**Limites constatées** :

- Le délai d'élection d'environ 10 s pourrait être réduit en baissant `electionTimeoutMillis`, au prix de plus d'élections inutiles en cas de lenteur réseau.
- Une entreprise ne peut pas dépasser la capacité d'un shard (clé `companyId` hachée).
- Tout le cluster tourne sur un seul hôte : la panne de la machine n'est pas couverte.
