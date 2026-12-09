# `@studely/webflow-odoo-sync`

Synchronisation Webflow Forms vers Odoo Helpdesk, en deux chemins complémentaires :

- webhook `form_submission` servi par une fonction Vercel : création du ticket en quelques secondes
- poller de rattrapage en cron Vercel quotidien : reprend ce que le webhook a raté, sert aussi au backfill initial

L'idempotence sur `x_webflow_submission_id` empêche les doublons entre les deux chemins. Aucun module Odoo custom : le package utilise les champs Studio `x_webflow_submission_id`, `x_webflow_page`, `x_webflow_locale` et XML-RPC avec un utilisateur technique à droits réduits.

## Modes

```bash
node dist/cli.js --once   # un run, pour cron externe ou test
node dist/cli.js --watch  # boucle interne POLL_INTERVAL_MS, mode Docker par défaut
```

`DRY_RUN=true` journalise les tickets qui seraient créés et n'écrit rien dans Odoo.

## Configuration

Copier `.env.example` vers `.env`, renseigner les secrets, puis ne jamais committer `.env`.

Points critiques :

- `WEBFLOW_LOCALE_MAP` doit contenir les vrais `localeId` Webflow du site, par exemple `{"68fb…":"fr"}`. `null` signifie locale primaire et utilise `WEBFLOW_DEFAULT_LOCALE`.
- `ODOO_TEAM_ID` et `ODOO_TAG_ID` sont des ids numériques Odoo, pas des noms.
- `START_DATE` pilote le rattrapage initial. Une marge `START_LOOKBACK_MS` évite de rater les soumissions proches de la frontière.

## Docker

Depuis ce dossier :

```bash
docker compose build
docker compose up -d
```

Ou depuis la racine du monorepo :

```bash
docker build -f packages/webflow-odoo-sync/Dockerfile -t studely/webflow-odoo-sync .
docker run --rm --env-file packages/webflow-odoo-sync/.env studely/webflow-odoo-sync
```

## Déploiement Vercel (webhook + cron filet)

Le repo déploie déjà scripts.studely.com depuis sa racine. Le sync vit dans un second projet Vercel importé depuis le même repo, avec `packages/webflow-odoo-sync` comme Root Directory. Les deux projets restent indépendants.

### Ordre des opérations

1. Prérequis Odoo d'abord : utilisateur technique `webflow-integration`, clé API, champs Studio sur `helpdesk.ticket`, tag « Site web », ids numériques de l'équipe et du tag. Sans eux le déploiement fonctionne mais aucun ticket ne se crée.
2. Token Webflow avec deux scopes : `forms:read` et `sites:write`. Le second ne sert qu'à enregistrer le webhook.
3. Créer le projet Vercel : même repo, Root Directory `packages/webflow-odoo-sync`, framework « Other », aucune commande de build. Vercel compile `api/*.ts` en fonctions serverless tout seul. Cocher l'option d'inclusion des fichiers hors root directory si proposée : le lockfile pnpm vit à la racine du monorepo.
4. Variables d'environnement Production depuis `.env.example`, avec `WEBFLOW_REQUEST_INTERVAL_MS=200` et un `CRON_SECRET` aléatoire long. `WEBFLOW_WEBHOOK_SECRET` reste vide à ce stade.
5. Premier déploiement, puis test du filet : `curl -H "Authorization: Bearer <CRON_SECRET>" https://<projet>.vercel.app/api/cron` doit répondre un résumé JSON.
6. Enregistrement du webhook depuis une machine locale :

```bash
WEBFLOW_TOKEN=xxx node scripts/register-webhook.mjs https://<projet>.vercel.app/api/webhook
```

Le script affiche la réponse complète de l'API Webflow. Copier le secret retourné dans `WEBFLOW_WEBHOOK_SECRET` sur Vercel, puis redéployer. `node scripts/register-webhook.mjs --list` inventorie les webhooks existants du site.

7. Soumettre le formulaire sur studely.com, vérifier le ticket dans Helpdesk en quelques secondes.
8. Backfill des soumissions en attente, en local, une fois : `DRY_RUN=false node dist/cli.js --once` avec un `.env` renseigné.
9. Couper le canal email dans le Designer (Footer, Footer IN, FooterES) après validation des tickets.

### Points de sécurité

La fonction vérifie la signature HMAC (`x-webflow-signature`, fenêtre de 5 minutes) avant tout traitement. L'authentification Odoo est paresseuse : une requête non signée ne génère aucun trafic vers Odoo. Le cron exige le bearer `CRON_SECRET` quand celui-ci est configuré.

### Limites connues

- Plan Hobby : un cron par jour maximum, la configuration `vercel.json` actuelle (4h23 UTC) reste dans cette limite.
- Timeout fonction Hobby de 60 s : d'où `WEBFLOW_REQUEST_INTERVAL_MS=200`, qui garde le scan complet sous la barre tout en respectant la limite de 60 requêtes/minute de Webflow.
- Idempotence webhook : la clé utilisée est `id` du payload. À valider sur une vraie soumission contre l'`id` remonté par l'API list, puisque le poller utilise celui-ci. Si les deux diffèrent, un doublon peut apparaître entre webhook et cron. Le test de validation de l'étape 7 couvre ce point.
- Installation monorepo non encore testée sur Vercel : si le build échoue sur le lockfile, ajuster la commande d'install du projet.

## Exploitation

Logs JSON, sans email/téléphone/message. Événements principaux : `sync.start`, `sync.ticket.created`, `sync.ticket.dry_run`, `sync.ticket.error`, `sync.end`.

Le verrou fichier empêche deux exécutions simultanées. En mode `--watch`, l'utilisation d'un cron externe est inutile.

Note API : Webflow ne documente ni tri ni filtre serveur par date pour `form_submissions`. Le poller scanne donc les pages jusqu'à épuisement, avec `WEBFLOW_REQUEST_INTERVAL_MS=1000` pour rester sous la limite de 60 requêtes/minute.
