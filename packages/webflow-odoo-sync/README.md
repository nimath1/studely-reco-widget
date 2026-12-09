# `@studely/webflow-odoo-sync`

Poller Dockerisé Webflow Forms → Odoo Helpdesk. Aucun module Odoo custom : il utilise les champs Studio `x_webflow_submission_id`, `x_webflow_page`, `x_webflow_locale` et XML-RPC avec un utilisateur technique à droits minimaux.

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

Architecture : le webhook `form_submission` crée les tickets en temps réel, le cron quotidien rattrape ce qui aurait été raté. Le conteneur Docker sert au backfill initial, en local.

Mise en place :

1. Créer le projet Vercel avec pour racine `packages/webflow-odoo-sync`, variables d'environnement depuis `.env.example` (dont `WEBFLOW_REQUEST_INTERVAL_MS=200`).
2. Token Webflow avec deux scopes : `forms:read` (lecture + réception) et `sites:write` (création du webhook). Le token `forms:read` seul ne suffit pas à enregistrer le webhook.
3. Enregistrer le webhook : `WEBFLOW_TOKEN=xxx node scripts/register-webhook.mjs https://<projet>.vercel.app/api/webhook`. Le script affiche la réponse complète : copier le secret retourné dans `WEBFLOW_WEBHOOK_SECRET` côté Vercel. `--list` inventorie les webhooks existants.
4. Redéployer, soumettre le formulaire sur le site, vérifier le ticket dans Helpdesk.

Points de sécurité : la fonction vérifie la signature HMAC (`x-webflow-signature`, fenêtre 5 minutes) avant tout appel Odoo. L'authentification Odoo est paresseuse, une requête non signée ne génère aucun trafic vers Odoo.

Attention idempotence : la clé utilisée est `formId` du payload webhook (documenté comme id de soumission). À valider sur une vraie soumission contre l'id remonté par l'API list, puisque le poller utilise l'`id` de celle-ci. Si les deux diffèrent, un doublon peut apparaître entre webhook et cron. Le test de validation couvre ce point.

## Exploitation

Logs JSON, sans email/téléphone/message. Événements principaux : `sync.start`, `sync.ticket.created`, `sync.ticket.dry_run`, `sync.ticket.error`, `sync.end`.

Le verrou fichier empêche deux exécutions simultanées. En mode `--watch`, l'utilisation d'un cron externe est inutile.

Note API : Webflow ne documente ni tri ni filtre serveur par date pour `form_submissions`. Le poller scanne donc les pages jusqu'à épuisement, avec `WEBFLOW_REQUEST_INTERVAL_MS=1000` pour rester sous la limite de 60 requêtes/minute.
