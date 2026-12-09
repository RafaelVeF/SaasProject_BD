const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

test('Docker configuration files exist and contain distributed cluster services (Part II)', () => {
    const dockerfilePath = path.join(__dirname, '../Dockerfile');
    const composePath = path.join(__dirname, '../compose.yml');
    const legacyComposePath = path.join(__dirname, '../docker-compose.yml');

    assert.ok(fs.existsSync(dockerfilePath), 'Dockerfile must exist');
    assert.ok(fs.existsSync(composePath), 'compose.yml must exist');
    assert.ok(fs.existsSync(legacyComposePath), 'docker-compose.yml must exist');

    const composeContent = fs.readFileSync(composePath, 'utf-8');
    const requiredContainers = [
        'nexusflow-configsvr1',
        'nexusflow-configsvr2',
        'nexusflow-configsvr3',
        'nexusflow-shard1-a',
        'nexusflow-shard1-b',
        'nexusflow-shard1-c',
        'nexusflow-shard2-a',
        'nexusflow-shard2-b',
        'nexusflow-shard2-c',
        'nexusflow-mongos1',
        'nexusflow-mongos2',
        'nexusflow-mongo-setup',
        'nexusflow-app'
    ];

    for (const container of requiredContainers) {
        assert.ok(composeContent.includes(container), `Service container ${container} must be configured`);
    }

    assert.ok(composeContent.includes('service_healthy'), 'Services must wait for healthy dependencies');
    assert.ok(composeContent.includes('service_completed_successfully'), 'App must wait for automated cluster setup');
    assert.ok(composeContent.includes('config.env'), 'App must load config.env');
    assert.ok(composeContent.includes('3000:3000'), 'App must map port 3000:3000');
});