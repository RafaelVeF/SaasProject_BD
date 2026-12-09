# Analyse des résultats – TD1 Partie II

Ce document présente le protocole et les observations des tests de réplication, de sharding et de panne du cluster MongoDB. L'architecture et la justification de la clé de sharding sont dans [SPEC_TECHNIQUE.md §6](SPEC_TECHNIQUE.md).

> [!IMPORTANT]
> Les cases **Mesuré** sont à remplir avec la sortie réelle de `npm run test:cluster` et `npm run test:perf`, exécutés sur le cluster démarré par `docker compose up -d --build`. Les valeurs **Attendu** découlent de la configuration et des assertions du script ; ce ne sont pas des mesures.

## Environnement

| Élément | Valeur |
| :--- | :--- |
| Démarrage | `docker compose up -d --build`, sans aucune commande manuelle |
| MongoDB | 7.0 (image `mongo:7.0`) |
| Topologie | `rs-config` (3 nœuds), `rs-shard1` (3 nœuds), `rs-shard2` (3 nœuds), `mongos1`, `mongos2` |
| Fixtures | 12 entreprises, 12 projets, 203 tâches, 121 notifications (`scripts/seed-cluster.js`) |
| Machine de test | _à compléter (OS, CPU, RAM, version de Docker)_ |
| Date d'exécution | _à compléter_ |

## 1. Démarrage automatisé

**Protocole** : `docker compose down -v` puis `docker compose up -d --build`, puis `docker compose ps` et `docker logs nexusflow-mongo-setup`.

| Observation | Attendu | Mesuré |
| :--- | :--- | :--- |
| État de `nexusflow-mongo-setup` | `Exited (0)` | _à compléter_ |
| Dernière ligne du log de setup | `=== Cluster MongoDB prêt et opérationnel ! ===` | _à compléter_ |
| Durée jusqu'à `nexusflow-app` healthy | Quelques dizaines de secondes | _à compléter_ |
| `GET /api/health` | `database: CONNECTED`, `cluster.mode: sharded`, 2 shards | _à compléter_ |

## 2. Réplication

**Protocole** : étape `[1/3]` de `npm run test:cluster` (`rs.status()` sur chaque shard). Contrôle complémentaire : lire un même document sur un Secondary.

```bash
docker exec nexusflow-shard1-b mongosh --port 27018 --quiet --eval \
  'db.getMongo().setReadPref("secondary"); db.getSiblingDB("nexusflow_saas").tasks.countDocuments()'
```

| Observation | Attendu | Mesuré |
| :--- | :--- | :--- |
| `rs-shard1` | 1 PRIMARY (`shard1-a`, priorité 2) + 2 SECONDARY | _à compléter_ |
| `rs-shard2` | 1 PRIMARY (`shard2-a`, priorité 2) + 2 SECONDARY | _à compléter_ |
| `rs-config` | 1 PRIMARY + 2 SECONDARY | _à compléter_ |
| Nombre de tâches lu sur un Secondary et sur le Primary du même shard | Identique : chaque document existe en 3 copies | _à compléter_ |

**Interprétation** : chaque document est présent sur les 3 membres de son shard. La perte d'un nœud ne perd aucune donnée validée par la majorité (`w: "majority"` est le défaut en MongoDB 7.0).

## 3. Sharding et répartition

**Protocole** : étape `[2/3]` de `npm run test:cluster`, et pour la répartition en documents :

```bash
docker exec nexusflow-mongos1 mongosh nexusflow_saas --quiet --eval \
  'db.tasks.getShardDistribution(); db.notifications.getShardDistribution()'
```

| Observation | Attendu | Mesuré |
| :--- | :--- | :--- |
| Chunks de `tasks` | Présents sur `rs-shard1` et `rs-shard2` | _à compléter_ |
| Chunks de `notifications` | Présents sur `rs-shard1` et `rs-shard2` | _à compléter_ |
| Documents `tasks` par shard | Les deux shards non vides ; proportions dépendant du hachage des 12 `companyId` | _à compléter_ |
| `explain()` d'une requête filtrée par `companyId` | `SINGLE_SHARD` (un seul shard interrogé) | _à compléter_ |

**Points d'interprétation** :

- La répartition se fait **par entreprise** : toutes les tâches d'une entreprise sont sur le même shard. Avec 12 entreprises, l'équilibre en documents n'est pas parfait (une entreprise de démonstration ou deux peuvent peser plus) ; il s'améliore avec le nombre de tenants.
- Le nombre de chunks par shard ne mesure pas à lui seul le volume : il faut lire `getShardDistribution()` pour le nombre de documents.
- Une requête sans `companyId` (par exemple `countDocuments()` global) est diffusée aux deux shards (`SHARD_MERGE`). L'application ne fait pas ce type de requête sur les collections filles.

## 4. Panne du Primary

**Protocole** : étape `[3/3]` de `npm run test:cluster` :

1. identification du Primary de `rs-shard1` ;
2. `docker stop` de ce conteneur ;
3. attente d'un nouveau Primary (sondage chaque seconde, 20 s maximum) ;
4. pendant la panne : `GET /api/health`, `GET /api/companies`, `GET /api/projects` et création d'une tâche via l'API ;
5. `docker start` du nœud arrêté et contrôle de son retour en SECONDARY.

| Observation | Attendu | Mesuré |
| :--- | :--- | :--- |
| Délai d'élection d'un nouveau Primary | De l'ordre de `electionTimeoutMillis` (10 s) plus quelques secondes de détection | _à compléter_ |
| Nouveau Primary | `shard1-b` ou `shard1-c` | _à compléter_ |
| `/api/health` pendant la panne | `CONNECTED` | _à compléter_ |
| Création de tâche après l'élection | Succès, sans redémarrage de l'application | _à compléter_ |
| État du nœud redémarré | `SECONDARY`, puis éventuellement PRIMARY à nouveau (priorité 2) | _à compléter_ |
| Intervention manuelle nécessaire | Aucune | _à compléter_ |

**Interprétation et limites** :

- Le script vérifie l'application **après** l'élection. Pendant la fenêtre d'élection, une écriture vers ce shard peut échouer ; le driver la rejoue une fois (*retryable writes*), ce qui couvre une élection courte mais pas toute la fenêtre. Les lectures et écritures des entreprises situées sur `rs-shard2` ne sont pas affectées.
- Le nœud arrêté, ayant la priorité 2, reprend normalement le rôle de Primary après sa resynchronisation, ce qui provoque une seconde élection brève.
- Test complémentaire possible : arrêter `nexusflow-mongos1` et vérifier que l'application continue via `mongos2`, ou arrêter un config server et vérifier que `rs-config` garde sa majorité.

## 5. Performance (indicatif)

**Protocole** : `npm run test:perf` : 200 requêtes, concurrence 20, 1/3 d'écritures (création de tâches) et 2/3 de lectures Kanban, réparties sur toutes les entreprises.

| Indicateur | Mesuré |
| :--- | :--- |
| Débit (req/s) | _à compléter_ |
| Latence moyenne / p50 / p95 / max (ms) | _à compléter_ |
| Taux d'erreur | _à compléter (attendu : 0 %)_ |

Tous les conteneurs tournant sur une seule machine, ces chiffres mesurent le surcoût du routage `mongos` et de la réplication, pas un gain de capacité : le gain du sharding n'apparaît que lorsque les shards sont sur des machines distinctes.

## 6. Conclusion

_À rédiger après l'exécution : confirmer ou nuancer chacun des quatre points demandés (fonctionnement de l'application, copies multiples, répartition entre shards, reprise automatique après perte du Primary), en citant les valeurs mesurées ci-dessus._
