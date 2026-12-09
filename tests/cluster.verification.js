const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';

function dockerExec(args) {
    return execFileSync('docker', args, { encoding: 'utf8' }).trim();
}

function mongoshEval(container, port, js) {
    return dockerExec(['exec', container, 'mongosh', '--port', String(port), '--quiet', '--eval', js]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
    console.log('==========================================================');
    console.log('  AUDIT CLUSTER MONGODB DISTRIBUÉ (TD1 - PARTIE II)');
    console.log('==========================================================\n');

    // ----------------------------------------------------------
    // 1. VÉRIFICATION DE LA RÉPLICATION (Replica Sets)
    // ----------------------------------------------------------
    console.log('[1/3] Vérification des Replica Sets (rs-shard1 & rs-shard2)...');
    for (const [rsName, host] of [['rs-shard1', 'nexusflow-shard1-a'], ['rs-shard2', 'nexusflow-shard2-a']]) {
        const statusJson = mongoshEval(host, 27018, `
            const st = rs.status();
            JSON.stringify({
                set: st.set,
                members: st.members.map(m => ({ name: m.name, stateStr: m.stateStr, health: m.health }))
            });
        `);
        const st = JSON.parse(statusJson);
        const primaries = st.members.filter(m => m.stateStr === 'PRIMARY' && m.health === 1);
        const secondaries = st.members.filter(m => m.stateStr === 'SECONDARY' && m.health === 1);

        assert.equal(primaries.length, 1, `${rsName} doit avoir exactement 1 PRIMARY`);
        assert.equal(secondaries.length, 2, `${rsName} doit avoir 2 SECONDARY sains`);
        console.log(`  ✔ ${rsName} : 1 PRIMARY (${primaries[0].name}) + 2 SECONDARY (${secondaries.map(s => s.name).join(', ')})`);
    }

    // ----------------------------------------------------------
    // 2. VÉRIFICATION DU SHARDING & DE LA RÉPARTITION DES DONNÉES
    // ----------------------------------------------------------
    console.log('\n[2/3] Vérification de la répartition des données (Hashed Sharding)...');
    const distJson = mongoshEval('nexusflow-mongos1', 27017, `
        const dbSaaS = db.getSiblingDB('nexusflow_saas');
        const cfg = db.getSiblingDB('config');

        function shardCounts(collName) {
            const collMeta = cfg.collections.findOne({ _id: 'nexusflow_saas.' + collName });
            if (!collMeta) return [];
            return cfg.chunks.aggregate([
                { $match: { uuid: collMeta.uuid } },
                { $group: { _id: '$shard', chunks: { $sum: 1 } } }
            ]).toArray();
        }

        const explainTask = dbSaaS.tasks.find({ companyId: dbSaaS.companies.findOne()._id }).explain('executionStats');

        JSON.stringify({
            tasksTotal: dbSaaS.tasks.countDocuments(),
            notifsTotal: dbSaaS.notifications.countDocuments(),
            taskChunks: shardCounts('tasks'),
            notifChunks: shardCounts('notifications'),
            winningPlanStage: JSON.stringify(explainTask.queryPlanner.winningPlan)
        });
    `);

    const dist = JSON.parse(distJson);
    console.log(`  ✔ Total documents : ${dist.tasksTotal} tâches, ${dist.notifsTotal} notifications`);
    console.log(`  ✔ Répartition chunks 'tasks' { companyId: "hashed" } : ${JSON.stringify(dist.taskChunks)}`);
    console.log(`  ✔ Répartition chunks 'notifications' { companyId: "hashed" } : ${JSON.stringify(dist.notifChunks)}`);
    assert.ok(dist.taskChunks.length >= 2, 'Les chunks de tasks doivent être répartis sur au moins 2 shards');
    assert.ok(dist.notifChunks.length >= 2, 'Les chunks de notifications doivent être répartis sur au moins 2 shards');
    assert.ok(dist.winningPlanStage.includes('SINGLE_SHARD'), 'Une requête ciblée par companyId doit utiliser SINGLE_SHARD');
    console.log('  ✔ Routage mongos vérifié : requête ciblée SINGLE_SHARD (pas de scatter-gather)');

    // ----------------------------------------------------------
    // 3. TEST DE HAUTE DISPONIBILITÉ (FAILOVER AUTOMATIQUE)
    // ----------------------------------------------------------
    console.log('\n[3/3] Test de panne brutale (arrêt du PRIMARY de rs-shard1)...');
    const primaryHost = mongoshEval('nexusflow-shard1-a', 27018, `
        const p = rs.status().members.find(m => m.stateStr === 'PRIMARY');
        p ? p.name.split(':')[0] : '';
    `);
    const targetContainer = `nexusflow-${primaryHost}`;
    const survivingContainer = primaryHost === 'shard1-a' ? 'nexusflow-shard1-b' : 'nexusflow-shard1-a';

    // L'écriture de contrôle doit viser une entreprise hébergée sur rs-shard1,
    // sinon elle partirait sur rs-shard2 et ne testerait pas la panne.
    const compId = mongoshEval('nexusflow-mongos1', 27017, `
        const d = db.getSiblingDB('nexusflow_saas');
        let id = '';
        for (const c of d.companies.find({}, { _id: 1 }).toArray()) {
            const shards = d.tasks.find({ companyId: c._id }).explain().queryPlanner.winningPlan.shards || [];
            if (shards.length === 1 && shards[0].shardName === 'rs-shard1' && d.projects.countDocuments({ companyId: c._id }) > 0) {
                id = c._id.toString();
                break;
            }
        }
        id;
    `);
    assert.ok(compId, 'Une entreprise avec au moins un projet doit être hébergée sur rs-shard1');
    console.log(`  -> Entreprise de test hébergée sur rs-shard1 : ${compId}`);

    console.log(`  -> Primary actuel identifié : ${targetContainer}. Arrêt brutal (docker stop)...`);
    const t0 = Date.now();
    dockerExec(['stop', targetContainer]);

    let newPrimary = '';
    for (let i = 0; i < 20; i++) {
        await sleep(1000);
        newPrimary = mongoshEval(survivingContainer, 27018, `
            try {
                const p = rs.status().members.find(m => m.stateStr === 'PRIMARY');
                p ? p.name : '';
            } catch (e) { ''; }
        `);
        if (newPrimary && !newPrimary.startsWith(primaryHost)) break;
    }

    const electionDurationSec = ((Date.now() - t0) / 1000).toFixed(2);
    assert.ok(newPrimary, 'Un nouveau Primary doit être élu automatiquement');
    console.log(`  ✔ Élection automatique réussie en ${electionDurationSec}s -> Nouveau Primary : ${newPrimary}`);

    // Vérification fonctionnelle de l'application pendant la panne
    const healthRes = await fetch(`${BASE_URL}/api/health`).then(r => r.json());
    assert.equal(healthRes.database, 'CONNECTED');

    const companies = await fetch(`${BASE_URL}/api/companies`).then(r => r.json());
    assert.ok(companies.length >= 2, 'L’API doit continuer à lister les entreprises pendant la panne');

    const projects = await fetch(`${BASE_URL}/api/projects`, { headers: { 'X-Company-Id': compId } }).then(r => r.json());
    const createdTask = await fetch(`${BASE_URL}/api/projects/${projects[0]._id}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Company-Id': compId },
        body: JSON.stringify({ title: 'Test Résilience Failover', status: 'TODO', priority: 'HIGH' })
    }).then(r => r.json());
    assert.ok(createdTask._id, 'L’écriture d’une tâche via l’API doit réussir pendant la panne du Primary initial');

    await fetch(`${BASE_URL}/api/tasks/${createdTask._id}`, {
        method: 'DELETE',
        headers: { 'X-Company-Id': compId }
    });
    console.log('  ✔ Lecture et écriture applicatives validées sans interruption pendant la panne');

    // Redémarrage du nœud arrêté et vérification de sa resynchronisation
    console.log(`  -> Redémarrage de ${targetContainer} (docker start)...`);
    dockerExec(['start', targetContainer]);
    // Le nœud passe par STARTUP2/RECOVERING, puis SECONDARY ; avec priority 2,
    // shard1-a peut aussi avoir déjà repris le rôle de PRIMARY.
    let rejoinedState = 'UNKNOWN';
    for (let i = 0; i < 15; i++) {
        await sleep(1000);
        try {
            rejoinedState = mongoshEval(survivingContainer, 27018, `
                const m = rs.status().members.find(x => x.name.startsWith('${primaryHost}'));
                m ? m.stateStr : 'UNKNOWN';
            `);
        } catch { rejoinedState = 'UNKNOWN'; }
        if (rejoinedState === 'SECONDARY' || rejoinedState === 'PRIMARY') break;
    }
    assert.ok(['SECONDARY', 'PRIMARY'].includes(rejoinedState), `Le nœud redémarré doit réintégrer le Replica Set (état obtenu : ${rejoinedState})`);
    console.log(`  ✔ Réintégration automatique confirmée : ${targetContainer} est revenu en état ${rejoinedState}`);

    console.log('\n==========================================================');
    console.log('  SUCCÈS : TOUS LES TESTS DE CLUSTER SONT VALIDÉS !');
    console.log('==========================================================');
}

run().catch((err) => {
    console.error('\n[ÉCHEC TEST CLUSTER]', err);
    // S'assurer de redémarrer tous les nœuds en cas d'échec en cours de route
    try { execFileSync('docker', ['start', 'nexusflow-shard1-a', 'nexusflow-shard1-b', 'nexusflow-shard1-c']); } catch { }
    process.exitCode = 1;
});