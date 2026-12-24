# If something goes wrong

What to do when a Cognitive Tours map has been damaged: waypoints deleted,
tours wiped, junk added, or a whole site emptied. Follow the steps in order.
If anything is unclear, ask Claude in this repo ("help me restore a team's site")
and go through it together.

## 1. First: don't panic, and back up what's there now

Nothing is lost yet. Every site is saved **every night** to Vercel, and
**every time you run the backup command**. Before changing anything, save
the current state too, so even a mistaken restore can be undone:

```sh
npx tsx scripts/backup-all-sites.ts
```

It's read-only: it only reads each site and saves a file. Yours goes to
`backups/backup-<date>.json`, everyone else's to
`backups/teams/<site>-<date>.json`.

## 2. Is it the code or the data?

- **Every site broke at once, right after a push** (a blank or error page):
  that's the code, and the maps are probably fine. Go to Vercel → the
  project → **Deployments**, find the last good deployment and click
  **Instant Rollback**. Stop here.
- **One map is missing things or has wrong things on it:** that's the data.
  Carry on below.

## 3. Reset the demo site

The demo has a fixed good copy, `backups/demo-canonical.json` (committed),
so resetting it always puts back the same map.

**Usually you don't need to:** the demo site resets itself
every hour, on the hour (`/api/reset-nightly`, nightly from Nov 4, hourly since Nov 7; see `CLAUDE.md`
→ Team sites), back to `backups/demo-canonical.json`. Use the steps below
only to reset it straight away. The other demo sites (demo-flask and the
blank ones) don't reset themselves; reset one the same way, with its own
backup (demo-flask: `backups/demo-flask.json`) or an empty one.

1. Sign in to Turso if you haven't today: `turso auth login`, with the
   [**mastorey@gmail.com**](mailto:mastorey@gmail.com) account. The browser window may stay blank;
   the terminal says "Logged in" when it's done.
2. Make the restore file. It changes nothing yet:

   ```sh
   npx tsx scripts/restore-production-from-backup.ts backups/demo-canonical.json demo
   ```

3. Run it:

   ```sh
   turso db shell ct-demo < backups/restore/demo-from-demo-canonical.sql
   ```

4. **Reload** <https://cognitive-tours-demo.vercel.app>, and any other tab
   that has it open. An old tab still shows the damaged map, and saving
   from it could put deleted things back.

## 4. Restore a student site (for example a team called Acme)

There's no fixed good copy for a team, because their map keeps growing.
You put back a backup from **before** the damage, and **anything the team
added after that backup is lost.**

1. **Tell the team first**, and ask them to stop editing until you're done.
2. **Choose the backup:** the most recent one from before the damage.
   - On your Mac: `ls backups/teams/acme-*` (a date per file; `b`, `c`
     are later the same day).
   - Or a nightly one (see 6).
3. Make the restore file. It prints what it will put back, plus the exact
   command for the next step:

   ```sh
   npx tsx scripts/restore-production-from-backup.ts backups/teams/acme-<date>.json acme
   ```

   Check the counts and tour names it lists. They should look like the
   team's map before the damage.

4. Sign in to Turso if needed (`turso auth login`), then run the command
   it printed:

   ```sh
   turso db shell ct-acme < backups/restore/acme-from-acme-<date>.sql
   ```

5. Reload the team's site and check it with them.

## 5. Restore your own map

The same as a student site, with the site name `mine`, the database
`cognitive-tours`, and your backups in `backups/backup-<date>.json`:

```sh
npx tsx scripts/restore-production-from-backup.ts backups/backup-<date>.json mine
turso db shell cognitive-tours < backups/restore/mine-from-backup-<date>.sql
```

## 6. Using a nightly backup

Use this when the damage happened before your last manual backup, or when
you don't have one.

1. On Vercel, go to your **team's** page, not a project's (storage stores
   belong to the team) → **Storage** in the left sidebar →
   **cognitive-tours-backups** → **Browser** → `nightly/<date>/<site>.json`
   (`mine.json` is yours).
2. Download it into `backups/teams/` (or `backups/` for yours), and rename
   it to `<site>-<date>-nightly.json` so it's clear what it is.
3. Follow 4 or 5 with that file.

_Not tried yet (Nov 3). Ask Claude to go through it with you the first
time._

## 7. If a restore stops with an error

**Nothing changed.** A restore either happens completely or not at all;
this was checked on Turso on Nov 3. Read the error message, then either
run the same command again or ask Claude.

The restore script itself refuses a backup that looks broken (for
example, a tour stop pointing at a waypoint that isn't in the backup) and
lists what's wrong. If that happens, pick a different backup.

The current restore script requires the import-origin, layout-recovery and
waypoint-metadata migrations on the target database. Backups with source identities retain them after restore;
older backups receive new identities and cannot identify copies imported
before source tracking existed.

## 8. Site names and databases

| Site         | Name for the script    | Turso database               | Address                           |
| ------------ | ---------------------- | ---------------------------- | --------------------------------- |
| Your own map | `mine`                 | `cognitive-tours`            | the `MY_SITE_URL` line in `.env`  |
| Demo         | `demo`                 | `ct-demo`                    | cognitive-tours-demo.vercel.app   |
| A team site  | its name (e.g. `acme`) | `ct-<name>` (e.g. `ct-acme`) | cognitive-tours-<name>.vercel.app |

The full list of team sites is kept out of the repo (anyone with a
team's address can edit its map): it's in `CLAUDE.local.md` on your Mac,
and the names are the `SITE_NAMES` line in `.env`. How a team is added is
in `CLAUDE.md` → Team sites.

## 9. What was tested, and when

On **Nov 3, 2026**:

- **Seven practice restores on a copy of the local database:** the demo,
  your map, the test site, three student team sites and an old July backup. Each was
  read back through the app and was identical to its backup, including
  positions, tour order, narratives and dates.
- **All 39 backups on disk** passed the script's checks.
- **On a temporary Turso database,** a restore made to fail halfway
  changed nothing, and `turso db shell` reported the failure (exit code 1).
  The database was then deleted.
- **On the real demo site,** a deliberately messed-up map (one waypoint
  moved, one deleted, a junk one added) was restored, and the live site
  then matched `backups/demo-canonical.json` exactly.

Not yet tried: restoring a student site or your own map for real, and
using a nightly backup.

## Full-map layout recovery

The layout API saves a full-map arrangement and its previous positions in
one transaction. **Undo layout** appears on the full map when a recovery
snapshot exists, including after a reload or in another browser. It restores
only the most recent saved layout; another successful layout replaces that
snapshot. Undo is refused if the waypoint set or any position has changed
since the layout, so later moves are not overwritten. Tour views use the
same saved positions. A map reset or backup restore clears the snapshot.
JSON backups do not contain it.

**Arrange map** uses ELK to lay out all waypoints, including filtered-out
ones. It asks for confirmation before replacing their saved positions.
Its calculation and save use the same `withPositionsLocked` barrier as
Undo layout in `CognitiveToursApp.tsx`: it waits for local position saves and
prevents dragging until the operation finishes. `POST /api/layout` accepts
the waypoints and edges used for the calculation and an array of
`{ id, position: { x, y } }` for every waypoint. It rejects a stale map
instead of saving; the next attempt must recalculate from current data.
Edits from another browser made **after** the transaction can still change
positions; undo then refuses rather than overwriting them.

### Waypoint metadata migration and rollback

Back up every site and pause edits as described under
[Before migrating](#before-migrating). Before deploying this code or using
the current restore script, apply
`prisma/migrations/20261223000000_add_waypoint_metadata/migration.sql` to
**every** site's database:

```sh
turso db shell <database-name> < prisma/migrations/20261223000000_add_waypoint_metadata/migration.sql
```

Stop on an error and check `PRAGMA table_info("Waypoint");` on each database.
The nullable columns preserve existing waypoints without inventing an author
or update date. New waypoint creations and content edits record an update
date; position-only changes do not. JSON backups retain known metadata; older
backups retain unknown values.

For local SQLite, back up the intended database first, then run
`NODE_ENV=development npx prisma migrate deploy` with `DATABASE_URL` pointing
to that database and run `npx prisma generate`. To roll back the application,
leave the additive columns in place; older code does not retain metadata when
it deletes and restores records. Follow [Rollback or restore](#rollback-or-restore)
before restoring an older database backup.

### Layout-recovery migration and rollback

Before deploying this code, back up every site and pause edits as described
under [Before migrating](#before-migrating). Apply
`prisma/migrations/20261219000000_add_layout_recovery/migration.sql` to
**every** site's database; the previous application can use the database
with this additive table. For each Turso database, run:

```sh
turso db shell <database-name> < prisma/migrations/20261219000000_add_layout_recovery/migration.sql
```

Stop on an error and check `PRAGMA table_info("LayoutRecovery");` on each
database before deploying. For local SQLite, back up the database first, then
run `NODE_ENV=development npx prisma migrate deploy` with `DATABASE_URL`
pointing to the intended database and run `npx prisma generate`. Never run
the new code or the current restore script against a database without this
migration.

If the code needs rolling back, roll back the deployment and leave the
additive table in place. The older app cannot use the undo snapshot. A
database-level restore can lose edits made since its backup; follow the
precautions in [Rollback or restore](#rollback-or-restore). Neither a JSON
backup nor restoring one preserves layout recovery history.

## Import-origin migration and rollback

The JSON import update adds an `origin` column to waypoints, edges, and
tours. It assigns identities to existing records and adds unique indexes
and insert triggers. Apply
`prisma/migrations/20261214000000_add_import_origins/migration.sql` before
deploying code that uses these columns. Migrate **every affected database**,
not just your own: your site and the sites on `stable` use separate databases.
Older deployments can keep using a migrated database during the rollout;
the triggers assign identities to new records they create.

### Before migrating

1. Tell users to pause edits until the backups and migration are verified.
   Otherwise changes made between a backup and a restore can be lost.
2. Run `npx tsx scripts/backup-all-sites.ts`. Confirm it succeeds for
   **every** site and keep the resulting JSON files safe. Check the site
   list against `SITE_NAMES` and `CLAUDE.local.md`; stop if a backup fails
   or a site is missing. This backs up the live sites, not local SQLite.
3. Keep the previous application deployment available. If possible, also
   make a database-level backup or note a usable Turso point-in-time restore
   point. A JSON map backup does not contain database schema or migration
   history.

### Local SQLite

1. Stop the local app and any other process writing to the database. Check
   the intended `DATABASE_URL` in your environment and `.env`: Prisma uses
   it outside production. The example below assumes it points to
   `prisma/dev.db`; do not run it against a different database.
2. Create a SQLite backup at a **new, unused** path (change the filename if
   it already exists):

   ```sh
   mkdir -p backups/restore
   sqlite3 prisma/dev.db ".backup 'backups/restore/dev-before-import-origins.db'"
   ```

   Confirm the backup exists and keep it. SQLite's backup command captures a
   consistent database, including changes in a write-ahead log.

3. Apply pending migrations and regenerate the Prisma client:

   ```sh
   NODE_ENV=development npx prisma migrate deploy
   npx prisma generate
   ```

   Check the output for errors, then restart the local app. Verify the three
   columns, indexes, triggers, and record identities using the checks below
   against `prisma/dev.db`, and open the map to check its contents. Compare
   counts with the backup if in doubt. Do not use `prisma db push` here.

### Turso sites

1. Sign in with `turso auth login`, run `turso db list`, and identify each
   site's database from `CLAUDE.local.md` (`cognitive-tours` for your site,
   `ct-<name>` for the others). Confirm the backups above cover each one.
2. For **each** database, substitute its exact name and run only this new
   migration:

   ```sh
   turso db shell <database-name> < prisma/migrations/20261214000000_add_import_origins/migration.sql
   ```

   Stop at the first error. This SQL file is not wrapped in a transaction:
   a failure may leave it **partly applied**. Do not rerun it blindly:
   inspect the schema, preserve the current state, and resolve or restore the
   affected database before continuing. This procedure applies SQL directly;
   it does not update Prisma's migration history on the Turso databases.

3. Verify each database using the checks below, and compare the map's
   waypoint, edge, tour and stop counts with its backup. Check that the
   previous deployment still reads the map. Only after all databases pass,
   deploy the new code to your site and release it to the other sites as
   described in `CLAUDE.md` → Team sites.

### Verify a database

Run the following SQL against each database: use `sqlite3 prisma/dev.db`
locally, or `turso db shell <database-name>` for Turso. Do not paste the
placeholder as an actual database name.

```sql
PRAGMA table_info("Waypoint");
PRAGMA table_info("Edge");
PRAGMA table_info("Tour");
SELECT name, type FROM sqlite_master
WHERE name IN ('Waypoint_origin_key', 'Edge_origin_key', 'Tour_origin_key',
               'Waypoint_origin_insert', 'Edge_origin_insert', 'Tour_origin_insert')
ORDER BY name;
SELECT 'Waypoint' AS kind, COUNT(*) AS records, COUNT(origin) AS with_origin,
       COUNT(DISTINCT origin) AS unique_origins FROM "Waypoint"
UNION ALL
SELECT 'Edge', COUNT(*), COUNT(origin), COUNT(DISTINCT origin) FROM "Edge"
UNION ALL
SELECT 'Tour', COUNT(*), COUNT(origin), COUNT(DISTINCT origin) FROM "Tour";
SELECT COUNT(*) AS stops FROM "TourWaypoint";
```

Each table must list an `origin` column; the second query must return all
three indexes and three triggers; and, for each record type, `records`,
`with_origin`, and `unique_origins` must match. Compare record and stop
counts with the pre-migration backup. These checks do not replace opening
the app and checking the map.

### Rollback or restore

- **Code problem, data intact:** roll back to the last good Vercel
  deployment for the affected site(s). Leave the additive database columns,
  indexes, triggers, and identities in place; do not drop them. Confirm the
  older deployment works. Any edits already saved remain, but the old code
  does not offer the new import behavior. Older code that replaces records
  (for example a demo reset or restore) can assign new identities and affect
  later duplicate detection.
- **Data damaged:** pause edits, back up the current state, and follow
  sections 1–7 above to restore the chosen JSON backup. A restore replaces
  the map and loses changes made after that backup. The current restore
  script requires a fully migrated target database. Backups made before this
  migration have no identities, so restoring one assigns new identities;
  previously imported copies may no longer be recognized as duplicates.
- **Local database rollback:** stop all processes using it and first back up
  its current state at a new, unused path. For example, to restore the
  local backup created above into `prisma/dev.db`:

  ```sh
  sqlite3 prisma/dev.db ".backup 'backups/restore/dev-before-rollback.db'"
  sqlite3 prisma/dev.db ".restore 'backups/restore/dev-before-import-origins.db'"
  ```

  Verify both paths and choose a different current-state backup filename if
  it already exists. The restore replaces the schema, migration history and
  data, including all changes since the backup. Check the restored map with
  an application version compatible with that schema; do not run the new
  application against the old schema.

- **Partially applied Turso migration or schema rollback:** stop and inspect
  the affected database. A JSON restore alone cannot repair missing columns,
  indexes, triggers, or migration history. Use a verified database-level
  restore or Turso point-in-time recovery according to Turso's current
  instructions, after preserving the current state and checking the recovery
  window. This may discard all changes after the recovery point. Coordinate
  the application version with the restored schema; don't deploy the new
  code against a pre-migration database. If no suitable database-level
  recovery point exists, investigate the partial schema before taking further
  action rather than rerunning or dropping columns.

## Testing JSON import

These checks use a disposable local database, not your map or a live site.
The test runner starts a separate app on `127.0.0.1:3101`, so that port must
be free. It copies the app to a temporary directory, applies its migrations,
and removes the temporary project and database when it exits. It does not
rehearse a Turso migration. Failure screenshots and traces remain in
`playwright-import-results/`.

For a fictional example, import [`import-initial.json`](../examples/import-initial.json)
first, then preview [`import-modified.json`](../examples/import-modified.json)
in a disposable map. The second preview shows 1 waypoint, 1 link and 1 tour
under **Add**, and 4 waypoints, 3 links and 1 tour under **Already present**.
Some waypoints include fictional authors and content-update dates; others
illustrate backups without optional metadata.
Expand **Review tour: Importing a map safely** to compare the changed tour;
replacing it is optional and discards its local edits. These examples add
records, so don't use a map you want to keep clean.

Run the automated browser-to-database test:

```sh
npx tsx tests/run-import-e2e.ts
```

If Playwright reports that Chromium is missing, first run
`npx playwright install chromium`.

For a manual check, start the same isolated app and leave the terminal open:

```sh
npx tsx tests/run-import-e2e.ts --manual
```

Open `http://127.0.0.1:3101`; confirm the empty-map screen appears. Use the
two files in `tests/fixtures/`, **not** a real site's backup:

1. Select `import-original.json`. Confirm the preview says 2 waypoints,
   1 link and 1 tour to add, and nothing appears on the map until you
   click **Import map**. Confirm the two waypoints and tour appear.
2. Select **Import test feature**, click **Edit**, change its description
   to `Edited locally`, and save.
3. In **Import backup**, select `import-expanded.json`. Confirm the preview
   says 1 waypoint, 1 link and 1 tour to add, and 2 waypoints, 1 link and
   1 tour to skip. Import, reload, and confirm the new waypoint and tour
   appear and the original description still says `Edited locally`.
4. Open **Import test tour** and confirm its original narrative and single
   stop remain; the source's changes to that existing tour were skipped.
   Check **Import test new tour** contains both the original feature and
   the newly imported waypoint.
5. Return to the full map and select `import-expanded.json` again. Confirm
   all 3 waypoints, 2 links and 2 tours are skipped and **Import map** is
   disabled. Expand **Review tour: Import test tour** and compare the
   current and backup details, stop order and narratives. Select **Replace
   this tour with the backup**, confirm one tour is marked to replace, and
   import. Confirm the tour now has both backup stops and the changed
   narrative, while the feature waypoint still says `Edited locally`.
6. A malformed JSON file should show an error without changing the map.
   To check the older-backup warning, make a copy of the original fixture
   with all `origin` fields removed, and select it. The preview should
   warn that older backups are recognized only if the same backup is
   imported again. Cancel; old backups do not identify copies imported
   before source tracking, and a changed old backup is treated as new.

Stop the isolated app with Ctrl-C when finished; its map is discarded.
For checks on a real site, first follow the backup and migration guidance
above and coordinate with anyone who can edit it.
