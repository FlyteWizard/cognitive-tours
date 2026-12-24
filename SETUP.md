# SETUP.md

## Prerequisites

- Node.js 24 and npm (`nvm use` reads the included `.nvmrc`)
- A GitHub account (to fork or clone)
- A Turso account, free tier is fine (only needed if you want a deployed/shared instance rather than local-only)
- A Vercel account (only if deploying, not needed for local-only use)

## 1. Clone the repo

git clone <https://github.com/margaretstorey/cognitive-tours.git>
cd cognitive-tours
npm install

**A note on Bram.** This repo is maintained using [Bram](https://github.com/judell/bram), a workspace that routes AI-agent changes through an approval Worklist. If you don't use Bram, ignore the Bram sections: the "driven through Bram" part of `AGENTS.md` and the `bram:start`/`bram:end` import at the end of `CLAUDE.md`. Nothing in the app depends on Bram. If your AI agent starts proposing "worklist items", tell it Bram isn't in use here, or delete those lines from your copy. To use Bram yourself, install it and run its Setup on your clone.

## 2. Set up your database

**Local-only (simplest, good for trying it out):**

- Use SQLite locally, no Turso account needed.
- Run `npm run setup:local` and enter a project name and GitHub repository URL
  when prompted. Both are optional. If `.env`
  does not exist, the command creates it from `.env.example` with a local
  SQLite URL. Otherwise it preserves existing settings, including
  `DATABASE_URL`; check that URL points to your local database before running
  migrations. Setup does not modify any database.
- The project name appears in the browser title and exports. When a repository
  is configured, a GitHub icon in the header links to it; a repository saved in
  the browser takes precedence. To change either setting, rerun
  `npm run setup:local` or edit its managed block in `.env`, then restart the
  development server. Leave a prompt blank to keep its current setting.
  Higher-priority environment files or shell variables can override these
  settings, and setup will report those.
- For browser tests, `npm run test:browser` creates a disposable database;
  no test environment file is required. For a separate local test server,
  copy `.env.test.example` to `.env.test`, then run
  `npx dotenv -o -e .env.test -- npx prisma db push` and
  `npx dotenv -o -e .env.test -- next dev`. This uses a separate, ignored
  `prisma/test.local.db`, not the disposable browser-test database.

**Deployed/persistent (like the production setup):**

- Create a Turso database under your own account.
- Set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` in your production environment.
- These are your own credentials, entirely separate from the original production database.

## 3. Run migrations

npx prisma migrate deploy

This creates the schema (waypoints, tours, TourWaypoint join table with narrative/Bridge field, etc.) in your own database.
Back up an existing database before migrating it. For deployed sites, apply
the waypoint-metadata migration to every database before deploying this version;
see [migration and rollback](docs/RESTORE.md#waypoint-metadata-migration-and-rollback).

## 4. Clear or replace the seed data

- Open `mock-data.ts`.
- Either empty it out to start with a blank slate, or replace it with a couple of example waypoints describing your own project, so the app isn't showing Cognitive Tours' own architecture.

## 5. Run it locally

npm run dev

Visit `localhost:3000`, confirm the three-panel layout loads with your (empty or sample) data.

## 6. (Optional) Deploy your own instance

- Connect your fork to Vercel.
- Add your Turso `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` as Vercel environment variables (never commit these).
- Deploy. This gives you your own URL, fully independent of the original deployment.

## What you get for free

The whole comprehension model, waypoint types, tour navigation, docent mode, markdown view, the underlying ontology.

## What you build yourself

The actual waypoints and tours describing your codebase.
