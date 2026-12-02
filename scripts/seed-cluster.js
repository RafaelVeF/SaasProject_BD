const dbSaaS = db.getSiblingDB("nexusflow_saas");

if (dbSaaS.companies.countDocuments() > 0) {
    print("[Seed] Des données existent déjà, injection ignorée.");
    quit(0);
}

print("[Seed] Insertion des fixtures multi-tenant (démo + charge sharding)...");

// Mot de passe par défaut : "password123" (format scrypt compatible src/utils/auth.js)
const crypto = require("crypto");
function hashPassword(raw) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(raw, salt, 64).toString("hex");
    return `${salt}:${hash}`;
}
const defaultPass = hashPassword("password123");

// 1. Entreprises de démonstration principales (compatibles boutons 1-clic de l'UI)
const compNebula = new ObjectId();
const compGreen = new ObjectId();

dbSaaS.companies.insertMany([
    { _id: compNebula, name: "Nebula Tech (SaaS Cloud)", plan: "ENTERPRISE", createdAt: new Date() },
    { _id: compGreen, name: "GreenSolar Collectif", plan: "PRO", createdAt: new Date() }
]);

const uSarah = new ObjectId();
const uMarc = new ObjectId();
const uElena = new ObjectId();

dbSaaS.users.insertMany([
    { _id: uSarah, companyId: compNebula, name: "Sarah Connor", email: "sarah@nebula.io", role: "CTO", password: defaultPass, avatarColor: "#6366f1", createdAt: new Date() },
    { _id: uMarc, companyId: compNebula, name: "Marc Levy", email: "marc@nebula.io", role: "DevSecOps", password: defaultPass, avatarColor: "#3b82f6", createdAt: new Date() },
    { _id: uElena, companyId: compGreen, name: "Elena Rostova", email: "elena@greensolar.fr", role: "Product Lead", password: defaultPass, avatarColor: "#10b981", createdAt: new Date() }
]);

const projNebula = new ObjectId();
const projGreen = new ObjectId();

dbSaaS.projects.insertMany([
    { _id: projNebula, companyId: compNebula, name: "Cluster MongoDB Sharding", description: "Architecture distribuée Partie II", memberIds: [uSarah, uMarc], archived: false, createdAt: new Date() },
    { _id: projGreen, companyId: compGreen, name: "Portail Autoconsommation", description: "Suivi solaire collectivités", memberIds: [uElena], archived: false, createdAt: new Date() }
]);

const demoTask1 = new ObjectId();
dbSaaS.tasks.insertMany([
    { _id: demoTask1, companyId: compNebula, projectId: projNebula, assigneeId: uSarah, assigneeIds: [uSarah, uMarc], title: "Valider le Hashed Sharding", description: "Répartition automatique sur Shard 1 et Shard 2", status: "DONE", priority: "CRITICAL", tags: ["MongoDB", "Sharding"], comments: [], history: [], createdAt: new Date() },
    { _id: new ObjectId(), companyId: compNebula, projectId: projNebula, assigneeId: uMarc, assigneeIds: [uMarc], title: "Tester le failover Primary", description: "Éteindre shard1-a et vérifier l'élection", status: "IN_PROGRESS", priority: "HIGH", tags: ["ReplicaSet", "HA"], comments: [], history: [], createdAt: new Date() },
    { _id: new ObjectId(), companyId: compGreen, projectId: projGreen, assigneeId: uElena, assigneeIds: [uElena], title: "Courbes de charge Enedis", description: "Intégration API télémétrie", status: "TODO", priority: "MEDIUM", tags: ["API", "Energie"], comments: [], history: [], createdAt: new Date() }
]);

dbSaaS.notifications.insertOne({
    companyId: compNebula, userId: uMarc, projectId: projNebula, taskId: demoTask1,
    type: "assignment", message: "Sarah Connor vous a assigné : Valider le Hashed Sharding", readAt: null, createdAt: new Date()
});

// 2. Génération de 10 entreprises supplémentaires pour prouver la distribution sur les 2 shards
const statuses = ["TODO", "IN_PROGRESS", "REVIEW", "DONE"];
const priorities = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
const extraCompanies = [];
const extraUsers = [];
const extraProjects = [];
const extraTasks = [];
const extraNotifs = [];

for (let i = 1; i <= 10; i++) {
    const cId = new ObjectId();
    const uId = new ObjectId();
    const pId = new ObjectId();

    extraCompanies.push({ _id: cId, name: `ScaleUp Tenant #${i}`, plan: i % 2 === 0 ? "ENTERPRISE" : "PRO", createdAt: new Date() });
    extraUsers.push({ _id: uId, companyId: cId, name: `Admin Tenant ${i}`, email: `admin${i}@tenant${i}.io`, role: "Lead", password: defaultPass, avatarColor: "#0ea5e9", createdAt: new Date() });
    extraProjects.push({ _id: pId, companyId: cId, name: `Roadmap Q${(i % 4) + 1} - Tenant ${i}`, description: "Projet généré pour test de sharding", memberIds: [uId], archived: false, createdAt: new Date() });

    for (let t = 1; t <= 20; t++) {
        const tId = new ObjectId();
        extraTasks.push({
            _id: tId, companyId: cId, projectId: pId, assigneeId: uId, assigneeIds: [uId],
            title: `Tâche #${t} (Tenant ${i})`, description: "Fixture distribuée",
            status: statuses[t % 4], priority: priorities[t % 4], tags: ["Sharding", `T${i}`],
            comments: [], history: [], createdAt: new Date()
        });
        if (t <= 12) {
            extraNotifs.push({
                companyId: cId, userId: uId, projectId: pId, taskId: tId,
                type: "assignment", message: `Assignation automatique tâche #${t}`, readAt: null, createdAt: new Date()
            });
        }
    }
}

dbSaaS.companies.insertMany(extraCompanies);
dbSaaS.users.insertMany(extraUsers);
dbSaaS.projects.insertMany(extraProjects);
dbSaaS.tasks.insertMany(extraTasks);
dbSaaS.notifications.insertMany(extraNotifs);

print(`[Seed] Terminé : ${dbSaaS.companies.countDocuments()} entreprises, ${dbSaaS.tasks.countDocuments()} tâches, ${dbSaaS.notifications.countDocuments()} notifications.`);