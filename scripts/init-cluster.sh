#!/bin/bash
set -e

echo "=== [1/5] Initialisation du Config Server Replica Set (rs-config) ==="
mongosh --host configsvr1:27019 --quiet --eval '
try {
  rs.status();
  print("rs-config déjà initialisé.");
} catch (e) {
  rs.initiate({
    _id: "rs-config",
    configsvr: true,
    members: [
      { _id: 0, host: "configsvr1:27019" },
      { _id: 1, host: "configsvr2:27019" },
      { _id: 2, host: "configsvr3:27019" }
    ]
  });
  print("rs-config initialisé.");
}
'

echo "=== [2/5] Initialisation de Shard 1 (rs-shard1) et Shard 2 (rs-shard2) ==="
mongosh --host shard1-a:27018 --quiet --eval '
try {
  rs.status();
  print("rs-shard1 déjà initialisé.");
} catch (e) {
  rs.initiate({
    _id: "rs-shard1",
    members: [
      { _id: 0, host: "shard1-a:27018", priority: 2 },
      { _id: 1, host: "shard1-b:27018", priority: 1 },
      { _id: 2, host: "shard1-c:27018", priority: 1 }
    ]
  });
  print("rs-shard1 initialisé.");
}
'

mongosh --host shard2-a:27018 --quiet --eval '
try {
  rs.status();
  print("rs-shard2 déjà initialisé.");
} catch (e) {
  rs.initiate({
    _id: "rs-shard2",
    members: [
      { _id: 0, host: "shard2-a:27018", priority: 2 },
      { _id: 1, host: "shard2-b:27018", priority: 1 },
      { _id: 2, host: "shard2-c:27018", priority: 1 }
    ]
  });
  print("rs-shard2 initialisé.");
}
'

echo "=== [3/5] Attente de l'élection des Primaries et de la disponibilité de mongos ==="
until mongosh --host configsvr1:27019 --quiet --eval '!!db.hello().primary' | grep -q "true"; do
  sleep 2
done
until mongosh --host shard1-a:27018 --quiet --eval '!!db.hello().primary' | grep -q "true"; do
  sleep 2
done
until mongosh --host shard2-a:27018 --quiet --eval '!!db.hello().primary' | grep -q "true"; do
  sleep 2
done
until mongosh --host mongos1:27017 --quiet --eval 'db.adminCommand({ ping: 1 }).ok' | grep -q "1"; do
  sleep 2
done

echo "=== [4/5] Ajout des Shards et activation du Hashed Sharding ==="
mongosh --host mongos1:27017 --quiet --eval '
const shards = db.adminCommand({ listShards: 1 }).shards.map(s => s._id);
if (!shards.includes("rs-shard1")) {
  sh.addShard("rs-shard1/shard1-a:27018,shard1-b:27018,shard1-c:27018");
}
if (!shards.includes("rs-shard2")) {
  sh.addShard("rs-shard2/shard2-a:27018,shard2-b:27018,shard2-c:27018");
}

sh.enableSharding("nexusflow_saas");

// Relancer shardCollection avec la même clé renvoie ok : 1 (redémarrage sans -v).
// Avec une clé différente, MongoDB renvoie AlreadyInitialized et le script échoue,
// ce qui signale un volume créé avec une ancienne clé (à recréer avec down -v).
sh.shardCollection("nexusflow_saas.notifications", { companyId: "hashed" });
sh.shardCollection("nexusflow_saas.tasks", { companyId: "hashed" });
sh.shardCollection("nexusflow_saas.projects", { companyId: "hashed" });

print("Sharding configuré avec succès.");
'

echo "=== [5/5] Injection automatique des fixtures (si base vide) ==="
mongosh --host mongos1:27017 /scripts/seed-cluster.js

echo "=== Cluster MongoDB prêt et opérationnel ! ==="