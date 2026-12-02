const express = require('express');
const router = express.Router();
const Company = require('../models/Company');
const User = require('../models/User');
const Project = require('../models/Project');
const Task = require('../models/Task');

// POST /api/seed - Réinitialise et génère un jeu de données de démonstration multi-tenant
router.post('/', async (req, res) => {
    try {
        await Promise.all([
            Company.deleteMany({}),
            User.deleteMany({}),
            Project.deleteMany({}),
            Task.deleteMany({}),
            require('../models/Notification').deleteMany({})
        ]);

        // Entreprise 1 : Nebula Tech (SaaS Cloud)
        const compA = await Company.create({
            name: 'Nebula Tech (SaaS Cloud)',
            plan: 'ENTERPRISE'
        });

        const uA1 = await User.create({
            companyId: compA._id,
            name: 'Sarah Connor',
            email: 'sarah@nebula.io',
            role: 'CTO',
            avatarColor: '#6366f1'
        });

        const uA2 = await User.create({
            companyId: compA._id,
            name: 'Marc Levy',
            email: 'marc@nebula.io',
            role: 'DevSecOps',
            avatarColor: '#3b82f6'
        });

        const projA = await Project.create({
            companyId: compA._id,
            name: 'Cluster MongoDB Sharding',
            description: "Préparation de l'architecture distribuée Partie II",
            memberIds: [uA1._id, uA2._id]
        });

        await Task.create([
            {
                companyId: compA._id,
                projectId: projA._id,
                assigneeId: uA1._id,
                assigneeIds: [uA1._id, uA2._id],
                title: 'Définir la Shard Key {companyId: 1}',
                description: 'Assurer la colocalisation des documents par entreprise sur le cluster',
                status: 'DONE',
                priority: 'CRITICAL',
                tags: ['Database', 'MongoDB', 'Architecture'],
                comments: [
                    {
                        userId: uA1._id,
                        authorName: 'Sarah Connor',
                        text: 'La shard key composite {companyId: 1, _id: 1} est validée pour la Partie II !',
                        createdAt: new Date(Date.now() - 3600000 * 2)
                    },
                    {
                        userId: uA2._id,
                        authorName: 'Marc Levy',
                        text: 'Super, j\'ai aligné les index composites sur cette spécification.',
                        createdAt: new Date(Date.now() - 3600000)
                    }
                ]
            },
            {
                companyId: compA._id,
                projectId: projA._id,
                assigneeId: uA2._id,
                assigneeIds: [uA2._id],
                title: 'Configurer le Docker Compose',
                description: 'Intégrer les routeurs mongos et les config servers',
                status: 'IN_PROGRESS',
                priority: 'HIGH',
                tags: ['DevOps', 'Docker'],
                comments: [
                    {
                        userId: uA2._id,
                        authorName: 'Marc Levy',
                        text: 'Images Alpine configurées et healthcheck opérationnel.',
                        createdAt: new Date()
                    }
                ]
            },
            {
                companyId: compA._id,
                projectId: projA._id,
                assigneeId: uA1._id,
                assigneeIds: [uA1._id],
                title: 'Tester le failover du Replica Set',
                description: 'Simuler la panne du nœud primaire et valider la réélection',
                status: 'TODO',
                priority: 'MEDIUM',
                tags: ['Testing', 'ReplicaSet'],
                comments: []
            }
        ]);

        // Entreprise 2 : GreenSolar Collectif (Totalement isolée)
        const compB = await Company.create({
            name: 'GreenSolar Collectif',
            plan: 'PRO'
        });

        const uB1 = await User.create({
            companyId: compB._id,
            name: 'Elena Rostova',
            email: 'elena@greensolar.fr',
            role: 'Product Lead',
            avatarColor: '#10b981'
        });

        const projB = await Project.create({
            companyId: compB._id,
            name: 'Portail Autoconsommation',
            description: 'Calculateur de répartition énergétique solaire pour collectivités',
            memberIds: [uB1._id]
        });

        // Tenants supplémentaires pour maintenir la répartition multi-shards après un reset démo
        const statuses = ['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE'];
        const priorities = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
        const extraTasks = [];
        const extraNotifs = [];

        for (let i = 1; i <= 10; i++) {
            const tenant = await Company.create({
                name: `ScaleUp Tenant #${i}`,
                plan: i % 2 === 0 ? 'ENTERPRISE' : 'PRO'
            });
            const lead = await User.create({
                companyId: tenant._id,
                name: `Admin Tenant ${i}`,
                email: `admin${i}@tenant${i}.io`,
                role: 'Lead',
                avatarColor: '#0ea5e9'
            });
            const proj = await Project.create({
                companyId: tenant._id,
                name: `Roadmap Q${(i % 4) + 1} - Tenant ${i}`,
                description: 'Projet multi-tenant distribué',
                memberIds: [lead._id]
            });

            for (let t = 1; t <= 15; t++) {
                const taskId = new (require('mongoose').Types.ObjectId)();
                extraTasks.push({
                    _id: taskId,
                    companyId: tenant._id,
                    projectId: proj._id,
                    assigneeId: lead._id,
                    assigneeIds: [lead._id],
                    title: `Tâche #${t} (Tenant ${i})`,
                    description: 'Tâche distribuée sur cluster shardé',
                    status: statuses[t % 4],
                    priority: priorities[t % 4],
                    tags: ['Sharding', `Tenant${i}`]
                });
                if (t <= 10) {
                    extraNotifs.push({
                        companyId: tenant._id,
                        userId: lead._id,
                        projectId: proj._id,
                        taskId,
                        type: 'assignment',
                        message: `Assignation automatique tâche #${t}`
                    });
                }
            }
        }

        await Promise.all([
            Task.insertMany(extraTasks),
            require('../models/Notification').insertMany(extraNotifs)
        ]);

        await Task.create([
            {
                companyId: compB._id,
                projectId: projB._id,
                assigneeId: uB1._id,
                assigneeIds: [uB1._id],
                title: 'Valider les courbes de charge Enedis',
                description: 'Intégration API de télémétrie des compteurs Linky',
                status: 'IN_PROGRESS',
                priority: 'HIGH',
                tags: ['Energie', 'API'],
                comments: [
                    {
                        userId: uB1._id,
                        authorName: 'Elena Rostova',
                        text: 'Parsing des flux JSON opérationnel.',
                        createdAt: new Date()
                    }
                ]
            },
            {
                companyId: compB._id,
                projectId: projB._id,
                assigneeId: uB1._id,
                assigneeIds: [uB1._id],
                title: 'Design du dashboard client',
                description: 'Créer les graphiques de production en temps réel',
                status: 'TODO',
                priority: 'MEDIUM',
                tags: ['UI', 'Frontend'],
                comments: []
            }
        ]);

        res.json({
            message: 'Données de démonstration générées avec succès !',
            companies: [compA, compB]
        });


    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
