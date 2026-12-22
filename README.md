# Cognitive Tours

**Maps and guided tours of your code that you write yourself, linking why to how.**

**[Try the demo](https://cognitive-tours-demo.vercel.app)** · [Install](#install) · [Quick start](#quick-start) · [Things to try](#things-to-try) · [The research](#the-research)

[![A tour in Cognitive Tours: the map of waypoints on the left, the current stop and the bridge to the next one in Tour Controls on the right](docs/images/graph-view.png)](https://cognitive-tours-demo.vercel.app)

## Why

- **Code outruns understanding.** With AI writing more of it, teams ship code nobody fully understands, and lose track of _why_ it is the way it is (cognitive debt and intent debt).
- **Writing the tour is how you get it back.** You place waypoints (goals, needs, decisions, code, tests, risks, open questions), connect them, and write guided tours that walk from why to how. Tours you write yourself rebuild your own understanding; tours you share pass some of it on.
- **AI is a scaffold, not a substitute.** Claude Code skills can draft a starting map or ask you the right questions, but the understanding stays yours.

**Status:** a research prototype, built by its author with AI assistance (Claude Code), and used on itself: the map and tours describe how it was built. Feedback and ideas are welcome.

## Try it in two minutes, no install

- **[The demo](https://cognitive-tours-demo.vercel.app):** a real map, of Cognitive Tours itself. Click **Intro** for a one-minute walkthrough, then pick **"A Research Story Behind Cognitive Tours"** and step through it. Anyone can edit it; it resets every hour.
- **A sandbox of your own** to write waypoints and tours: ask the author for one.

More in **[Getting started](docs/GETTING-STARTED.md)**, including a map of Flask, a codebase the author didn't write.

## Install

The Claude Code plugin **cognitive-tours** works in any repo. In your terminal:

```sh
claude plugin install cognitive-tours --marketplace margaretstorey/cognitive-tours
```

Then restart Claude Code. Details, other ways to install, and updating: [Skills for Claude Code](#skills-for-claude-code).

## Quick start

1. Open your repo in Claude Code.
2. Ask: **"Make a starting map of this repo."** The first time, use the full command from your site's **Claude Code skills** button, which tells the skill which map is yours; it offers to remember it.
3. Read the drafted map on your site, then rewrite it in your own words: it's marked as drafted by Claude until you do.

## Things to try

| Ask Claude Code                        | On the map                                                     |
| -------------------------------------- | -------------------------------------------------------------- |
| "Make a starting map of this repo"     | Click **Intro** for the walkthrough                            |
| "Help me record what I just did"       | Pick a tour and step through it with **Next**                  |
| "Add this to a tour"                   | Open a stop's file in VS Code or on GitHub                     |
| "Is my map out of date with the code?" | Write the bridge from one stop to the next in **Edit tour**    |
| "Which of my tours are stale?"         | Filter by layer (intent, technical) to see one view of the map |

## The research

- [From Technical Debt to Cognitive and Intent Debt](https://queue.acm.org/doi/10.1145/3807966) (Storey, ACM Queue, 2026), the research foundation.
- [_Cognitive Tours: Making Understanding a Deliverable in AI-Assisted Development_](https://arxiv.org/abs/2611.08456) (arXiv, 2026), a longer version of the ICSE 2027 demo paper, which is under review.
- [An early demo video](https://www.youtube.com/watch?v=I2S5Ee3bzi8) (4 min, Oct 23, 2026); newer walkthroughs coming soon.
- **Earlier work, 20 years ago:** [_Shared waypoints and social tagging to support collaboration in software development_](https://doi.org/10.1145/1180875.1180906) (Storey, Cheng, Bull and Rigby, CSCW 2006), which introduced waypoints in TagSEA, and [_Presentations by programmers for programmers_](https://doi.org/10.1109/ICSE.2007.67) (Cheng, Desmond and Storey, ICSE 2007), which introduced tours of code ([PDF](docs/papers/tours-2006.pdf)).

---

## What it does

Cognitive Tours lets you place waypoints on an interactive graph — each
waypoint is a meaningful place in your project: a user need, a design
decision, a risk, a key component, a test, or an open question. You then
connect waypoints into guided tours that tell the story of your codebase.

The app is self-documenting: the waypoints and tours in the live app
describe Cognitive Tours itself.

When a database has no waypoints, the default seed introduces the app with
three tours: orientation, why waypoints and tours matter, and a
code-linked repository walkthrough for contributors.
Its initial waypoint positions were arranged with ELK. Maps with existing
waypoints are left unchanged; set `SEED_ON_EMPTY=false` to start with an empty
map instead.

Tours support **docent mode** — per-step narrative written by the tour author
that guides the reader between waypoints, like a museum audio guide. Tours can
also be toggled to a **markdown view** and exported as dated snapshots to the
`tours/` folder. The graph panel has a **search/filter bar** to find nodes
quickly as the map grows.

New waypoints, whether a skill added them, a teammate did, or you just made
one, wear a **red halo** until you click into their description, so nothing
slips in unnoticed; the filter panel's **New to you only** shows just those.
Come back to the tab after running a skill and the map **reloads by itself**,
so what it added appears, with its halo.
When something new lands on top of others, the map **makes room** by nudging
only the waypoints in the way, so the layout you know stays put. Deleting a
waypoint or a link can be **undone** (Undo, or Ctrl/⌘-Z).

On the full map, **Arrange map** uses ELK to arrange all waypoints, including
filtered-out ones, from left to right. After confirmation it saves the new
positions, which also changes their placement in tours. **Undo layout**
restores the previous arrangement unless a waypoint was moved, added or
deleted afterward. Links can still cross: their routes are not rearranged.

**Import backup** accepts the `{ waypoints, edges, tours }` JSON backup format
returned by `/api/data` (also available from **Download backup**). Choose a
file, check how many records will be added or skipped, and select **Import
map**. On a populated map, select **Data → Import backup** in the top bar while
viewing the full map; on an empty map, the import control appears below
**Add first waypoint**.

Previously imported records are skipped without overwriting local edits;
new records are added beside the map. If a matching tour differs, you can
compare its details, stops and narratives with the backup and opt to replace
it. Tours are skipped by default; replacing one discards its local tour edits
but leaves its identity, creation date and existing waypoint content intact.
If the reviewed data changes before import, review the refreshed preview and
select again.

Backups now include source identities. For older backups without them, only
the same unchanged backup can be recognized on a later import; copies made
before source tracking cannot be identified reliably. Arbitrary JSON and
markdown exports are not supported.

**Upgrading an existing site:** back up and migrate every affected database
before deploying this version. See the [migration and rollback guide](./docs/RESTORE.md#layout-recovery-migration-and-rollback)
for local SQLite, Turso, verification, and recovery.

For an isolated automated test and a manual import checklist, see
[Testing JSON import](./docs/RESTORE.md#testing-json-import).

---

## Ontology (in progress!)

Waypoints are typed - and for now hardcoded. Edges are not typed.
Waypoints can be of type: Goal, User need, feature, ADR, risk, open question, code components
Tours link waypoints according to a goal (name of the tour)

---

## Skills for Claude Code

A Claude Code plugin, **cognitive-tours**, bundles six skills that work in
any repo. Install it once, **in your terminal**:

```sh
claude plugin install cognitive-tours --marketplace margaretstorey/cognitive-tours
```

or **inside Claude Code** (at Claude's prompt, not the shell's):

```sh
/plugin install cognitive-tours --marketplace margaretstorey/cognitive-tours
```

(Older Claude Code: `/plugin marketplace add margaretstorey/cognitive-tours`,
then `/plugin install cognitive-tours@cognitive-tours`.) Restart any open
Claude Code session to pick up the skills. To get a newer version later:
`claude plugin update cognitive-tours`.

You don't have to remember the commands: ask Claude Code in your own words,
such as "make a starting map of this repo", "help me record what I just
did", "add this to a tour" or "which of my tours are stale?", and it picks
the right skill.

- **`/cognitive-tours:first-tours site <url>`**: no blank page on a repo you
  don't know yet. It reads the repo and, after you OK the plan, adds a
  starting map: about a dozen waypoints and two short tours (the user's view
  and the builder's view), marked as drafted by Claude for you to check and
  rewrite. An empty map's **Copy command** button gives you this command
  with the site filled in.
- **`suggest-waypoint`, `suggest-tour`**: record recent work. After you OK
  each small batch, they add the waypoints (placed beside related ones) or
  the tour stops for you; you write the descriptions and narratives in the
  app, with help if you ask.
- **`audit-waypoints`, `audit-tours`**: report where the map has drifted from
  the code: descriptions that no longer match their files, file paths that
  no longer exist (with the commit that removed them), stale tour
  narratives, and edge labels drifting apart.
- **`audit-intent`**: checks your intent against the code: your goals, user
  needs, features and decisions (on the map and in the repo's constitution,
  specs and ADRs) against what recent commits did. Each finding asks you
  which it is: a change that works against your intent, or intent that's
  out of date because the code moved on deliberately. It only reports.

**Try the skills on the demo.** The skills run in a copy of the repo a map
describes, and the demo maps this repo. In a terminal:

```sh
git clone https://github.com/margaretstorey/cognitive-tours && cd cognitive-tours && claude
```

Then copy a command from the demo's **Claude Code skills** button (it has
the demo's address filled in) and paste it into Claude Code. The demo has
no passcode, and it resets every hour, so nothing you add there lasts.

Or try it on a blank sandbox of your own (ask the author for one).
Details in [docs/GETTING-STARTED.md](docs/GETTING-STARTED.md#3-the-ai-skills-claude-code).
The plugin's files are in [`plugins/cognitive-tours/`](plugins/cognitive-tours/).

---

## Running your own instance

See [SETUP.md](./SETUP.md) for instructions on cloning this to run against your own database and project.

## Running locally

```bash
git clone https://github.com/margaretstorey/cognitive-tours
cd cognitive-tours
npm install
npm run setup:local
npx prisma generate
npx prisma migrate dev
npm run dev
```

Setup asks for a project name and GitHub repository URL and creates `.env` from `.env.example` if
needed. Existing settings are preserved; confirm `DATABASE_URL` points to your
local SQLite database before running migrations. Rerun setup to change the
name or repository, then restart the dev server. See [SETUP.md](./SETUP.md) for details.

Open <http://localhost:3000>.

### Development checks

Prettier uses its default settings. Run `npm run format` to format the
repository or `npm run format:check` to check it. To format a single file,
run `npx prettier --write path/to/file`.

Run `npm run lint` for ESLint and `npx tsc --noEmit` for the TypeScript
check. Install Chromium with `npx playwright install chromium`, then run
`npm test` for the unit, browser, and isolated import tests. To run just one
group, use `npm run test:unit`, `npm run test:browser`, or
`npm run test:import-e2e`. Pass Playwright options after `--`, for example
`npm run test:browser -- tests/start-here.spec.ts`.
The main browser suite can also be discovered and run with the Playwright
VS Code extension or `npx playwright test`. Run the isolated import suite
with its npm command rather than directly from the editor.

The browser tests copy the checked-in test database to a temporary directory
and never use your development or production database. They start a server
on port 3000; the import tests use port 3101. GitHub Actions runs these tests
and all three checks on pushes and pull requests, along with a production
build using a disposable local database URL.

On a browser-test failure, download `playwright-failures` from the GitHub
Actions run's artifacts. It contains available screenshots and traces
from both browser suites and expires after seven days. These artifacts can
contain rendered test data; share them accordingly. Locally, failure output
is in `playwright-results/` or `playwright-import-results/`.
Each suite clears its own output directory when it next runs. To delete both
directories manually from the repository root (macOS or Linux), run:

```bash
rm -rf -- playwright-results playwright-import-results
```

The `.nvmrc` selects Node 24, matching CI; run `nvm use` if you use nvm.
VS Code recommends the Prettier extension and formats supported files on
save; change the workspace settings if you prefer not to.

### Environment variables

The app uses local SQLite outside production. Copy `.env.example` to `.env`
and set `DATABASE_URL` to your local database. For a separate local test
server, see `.env.test.example` and [SETUP.md](./SETUP.md).

Production uses Turso: set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` in
your deployment environment. Never commit credentials.

**Note:** The shared database has no conflict protection. If two people
edit simultaneously, changes can overwrite each other silently. Coordinate
with Margaret-Anne before making significant changes, and back up `/api/data`
first.

---

## Architecture

- **Next.js 16 + TypeScript + Tailwind + React Flow**
- **Three-panel layout:** graph (left), waypoint detail (right), tour bar (top)
- **Persistence:** SQLite + Prisma locally, Turso in production
- **State:** single root component `CognitiveToursApp.tsx` owns all app state

See `CLAUDE.md` for the full project state, key decisions, and backlog.

---

## Contributing

**If you are a new collaborator, start here:** open the demo and follow
the tours before reading any code. "A Research Story Behind Cognitive Tours"
explains the research motivation, and "Architecture of the Cognitive Tours
App Code" walks through the code. The app is self-documenting: the tours are
the onboarding.

Read `CLAUDE.md` before touching any code. It is the cognitive layer — the
bridge between intent, understanding, and code.

This project uses a two-Claude workflow: one Claude instance handles
planning and architecture (working from CLAUDE.md), another handles
implementation via Claude Code. If you are contributing as a developer,
start Claude Code from the repo root and it will read CLAUDE.md
automatically.

**Note for collaborators:** Before making significant changes, visit
/api/data and save the JSON as a backup. Deleting a waypoint or a link can
be undone; nothing else can.

The constitution (8 principles) lives at `.specify/memory/constitution.md`.
Read it before adding any feature.

## License

MIT. See [LICENSE](LICENSE).
