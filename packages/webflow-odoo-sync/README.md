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

## Exploitation

Logs JSON, sans email/téléphone/message. Événements principaux : `sync.start`, `sync.ticket.created`, `sync.ticket.dry_run`, `sync.ticket.error`, `sync.end`.

Le verrou fichier empêche deux exécutions simultanées. En mode `--watch`, l'utilisation d'un cron externe est inutile.

Note API : Webflow ne documente ni tri ni filtre serveur par date pour `form_submissions`. Le poller scanne donc les pages jusqu'à épuisement, avec `WEBFLOW_REQUEST_INTERVAL_MS=1000` pour rester sous la limite de 60 requêtes/minute.
