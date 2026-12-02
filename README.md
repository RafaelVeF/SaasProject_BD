# NexusFlow SaaS – Outil de Gestion de Projet Multi-Tenant
> **TD1 : Architecture SaaS & Bases de Données NoSQL – PARTIE II (Haute Disponibilité & Sharding)**

Plateforme SaaS multi-tenant inspirée de Trello, Notion et ClickUp, développée avec Node.js, Express, Mongoose et MongoDB 7.0. L'application repose sur une isolation logicielle stricte par entreprise (`companyId`) et s'appuie désormais sur un **cluster MongoDB distribué** intégrant réplication (Replica Sets), partitionnement horizontal (Hashed Sharding), serveur de configuration et routeur `mongos`.

---

## Démarrage Rapide (Commande Unique – 100 % Automatisé)

Comme exigé par le sujet, l'ensemble de l'infrastructure distribuée (Config Server, 2 Shards de 3 nœuds chacun, routeur `mongos`, initialisation automatique des Replica Sets, configuration du sharding, injection des fixtures et serveur applicatif) démarre avec **une seule commande** à la racine du projet, sans aucune manipulation manuelle :

```bash
docker compose up -d --build