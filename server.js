require('dotenv').config({ path: './config.env' });
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');

const companiesRouter = require('./src/routes/companies');
const usersRouter = require('./src/routes/users');
const projectsRouter = require('./src/routes/projects');
const tasksRouter = require('./src/routes/tasks');
const seedRouter = require('./src/routes/seed');
const authRouter = require('./src/routes/auth');

const app = express();

// Middlewares
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Healthcheck route (enrichi pour exposer l'état du cluster shardé en Partie II)
app.get('/api/health', async (req, res) => {
    const isConnected = mongoose.connection.readyState === 1;
    const payload = {
        status: 'UP',
        database: isConnected ? 'CONNECTED' : 'DISCONNECTED',
        cluster: {
            mode: 'standalone',
            shards: []
        }
    };

    if (isConnected && mongoose.connection.db) {
        try {
            const shardInfo = await mongoose.connection.db.admin().command({ listShards: 1 });
            if (Array.isArray(shardInfo.shards)) {
                payload.cluster.mode = 'sharded';
                payload.cluster.shards = shardInfo.shards.map(s => ({
                    id: s._id,
                    host: s.host,
                    state: s.state
                }));
            }
        } catch {
            // Ignoré si exécuté sur une instance non-shardée (tests unitaires / standalone)
        }
    }

    res.json(payload);
});

// API Routes
app.use('/api/auth', authRouter);
app.use('/api/companies', companiesRouter);
app.use('/api/users', usersRouter);
app.use('/api/projects', projectsRouter);
app.use('/api/notifications', require('./src/routes/notifications'));
app.use('/api/seed', seedRouter);
app.use('/api', tasksRouter);

// Database connection & Server initialization
const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI;

let server = null;

if (MONGO_URI && process.env.NODE_ENV !== 'test') {
    mongoose.connect(MONGO_URI, {
        maxPoolSize: parseInt(process.env.MONGO_MAX_POOL_SIZE || '20', 10),
        serverSelectionTimeoutMS: parseInt(process.env.MONGO_TIMEOUT_MS || '5000', 10)
    })
        .then(() => {
            console.log(`[MongoDB] Connecté avec succès à : ${MONGO_URI}`);
        })
        .catch(err => {
            console.error('[MongoDB] Erreur de connexion critique :', err.message);
        });
}

// Start listening only when not required as a module in tests or start explicitly
if (require.main === module) {
    server = app.listen(PORT, () => {
        console.log(`[NexusFlow SaaS] Serveur démarré sur http://localhost:${PORT}`);
    });
}

module.exports = { app, server };
