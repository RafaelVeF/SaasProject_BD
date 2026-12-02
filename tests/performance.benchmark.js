const assert = require('node:assert/strict');

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';
const CONCURRENCY = 20;
const TOTAL_REQUESTS = 200;

function percentile(sorted, p) {
    const idx = Math.ceil((p / 100) * sorted.length) - 1;
    return sorted[Math.max(0, idx)];
}

async function runBenchmark() {
    console.log('==========================================================');
    console.log(`  BENCHMARK PERFORMANCE MULTI-TENANT (${TOTAL_REQUESTS} req, conc. ${CONCURRENCY})`);
    console.log('==========================================================');

    const companies = await fetch(`${BASE_URL}/api/companies`).then(r => r.json());
    assert.ok(companies.length >= 2, 'Au moins 2 entreprises requises');

    // Préparer les contextes projets de chaque entreprise
    const contexts = [];
    for (const c of companies) {
        const projs = await fetch(`${BASE_URL}/api/projects`, { headers: { 'X-Company-Id': c._id } }).then(r => r.json());
        if (projs.length > 0) {
            contexts.push({ companyId: c._id, projectId: projs[0]._id });
        }
    }

    const latencies = [];
    const createdTaskIds = [];
    let errors = 0;
    let index = 0;

    const startTime = performance.now();

    async function worker() {
        while (true) {
            const current = index++;
            if (current >= TOTAL_REQUESTS) break;

            const ctx = contexts[current % contexts.length];
            const t0 = performance.now();
            try {
                if (current % 3 === 0) {
                    // 33% d'opérations d'écriture (création de tâche routée vers un shard)
                    const res = await fetch(`${BASE_URL}/api/projects/${ctx.projectId}/tasks`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'X-Company-Id': ctx.companyId },
                        body: JSON.stringify({ title: `Bench Task #${current}`, status: 'TODO', priority: 'MEDIUM' })
                    });
                    if (!res.ok) errors++;
                    else {
                        const data = await res.json();
                        createdTaskIds.push({ id: data._id, companyId: ctx.companyId });
                    }
                } else {
                    // 67% d'opérations de lecture Kanban (Targeted Query par companyId)
                    const res = await fetch(`${BASE_URL}/api/projects/${ctx.projectId}/tasks`, {
                        headers: { 'X-Company-Id': ctx.companyId }
                    });
                    if (!res.ok) errors++;
                }
            } catch {
                errors++;
            } finally {
                latencies.push(performance.now() - t0);
            }
        }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    const totalDurationSec = (performance.now() - startTime) / 1000;

    // Nettoyage des tâches temporaires du benchmark
    for (const item of createdTaskIds) {
        await fetch(`${BASE_URL}/api/tasks/${item.id}`, {
            method: 'DELETE',
            headers: { 'X-Company-Id': item.companyId }
        });
    }

    latencies.sort((a, b) => a - b);
    const avg = latencies.reduce((acc, v) => acc + v, 0) / latencies.length;
    const p50 = percentile(latencies, 50);
    const p95 = percentile(latencies, 95);
    const max = latencies[latencies.length - 1];
    const rps = (TOTAL_REQUESTS / totalDurationSec).toFixed(1);

    console.log(`  • Requêtes exécutées : ${TOTAL_REQUESTS} (${TOTAL_REQUESTS - createdTaskIds.length} lectures, ${createdTaskIds.length} écritures)`);
    console.log(`  • Taux d'erreur      : ${errors} (${((errors / TOTAL_REQUESTS) * 100).toFixed(1)}%)`);
    console.log(`  • Débit global       : ${rps} req/s (durée totale : ${totalDurationSec.toFixed(2)}s)`);
    console.log(`  • Latence moyenne    : ${avg.toFixed(2)} ms`);
    console.log(`  • Latence médiane p50: ${p50.toFixed(2)} ms`);
    console.log(`  • Latence p95        : ${p95.toFixed(2)} ms`);
    console.log(`  • Latence max        : ${max.toFixed(2)} ms`);
    console.log('==========================================================');

    assert.equal(errors, 0, 'Aucune erreur HTTP ne doit survenir sous charge');
}

runBenchmark().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});