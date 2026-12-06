# DailyGrid

**DailyGrid** is a personal, offline-first Progressive Web App (PWA) for daily habit tracking, intentional spending, recurring bill planning, and collaborative household restocking. Each registered user has an isolated tenant workspace backed by local browser SQLite (`sql.js` + IndexedDB) that automatically syncs with a central Node.js SQLite (`node:sqlite` WAL) database whenever online.

---

## Core Features

### 1. Prayer Reminder & Habit Tracker
- Location-aware daily prayer times (**Aladhan API** online + local **Adhan** calculation offline).
- One-page daily checklist with scheduled time, completion status, and full-screen weekly/monthly progress charts.
- Configurable before-adhan, after-adhan, and polite missed-prayer nudge alerts in **Settings**.
- Bulk completion and bulk log deletion with confirmation dialogs.

### 2. Wishlist & Budget Allocation
- Track target purchases with priority, category, target price, and estimated target date.
- Manage income entries (salary, bonus, freelance, savings) and allocate installments in the full-screen **Budget Allocation** view.
- Automatically deducts active **Recurring Monthly Bills** from projected discretionary income so wishlist plans remain realistic.

### 3. Recurring Bills & Subscription Reminder
- Track monthly bills (electricity, internet, mobile credit, subscriptions, utilities) with due days and advance reminders.
- Mark bills paid for the current billing month individually or in bulk.
- Automatically feeds active monthly commitments into Wishlist budget capacity.

### 4. Smart Grocery / Restock List & Multi-User Sharing
- Track everyday household staples (`Bath Soap`, `Rice`, `Bottled Water`, etc.) with **Out**, **Low**, and **Stocked** indicators.
- Reusable consumable flag allows one-tap **Reuse List** reset after shopping trips so staples never have to be retyped.
- **Share with other users**:
  - Enter a target `username` and assign **Read-only** or **Editable** access.
  - Target users receive an in-app notification to **Approve** or **Decline**.
  - Approved lists appear under the **Shared** button with a user selector when multiple people share lists with you.
  - **Editable** recipients can add new items and update existing items, while only the list owner can delete items (including items added by shared users).

### 5. Multi-Tenant Authentication & Admin User Management
- Local **Admin Console** (`Users` menu) to create, edit, enable/disable, or bulk-delete tenant accounts.
- Users authenticate with username & password (`scrypt`-hashed on server, signed bearer session tokens held in memory).
- Supports first-run inline admin setup if environment admin credentials are not preset.

---

## Tech Stack & Architecture

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, `vite-plugin-pwa`
- **Client Offline DB**: `sql.js` (SQLite compiled to WebAssembly) persisted in IndexedDB
- **Backend Server**: Express + Node.js 22 built-in `node:sqlite` (`DatabaseSync` with WAL mode)
- **Migrations & Ops**: Versioned `schema_migrations` (`server/dbMigrations.mjs`) and CLI scripts (`scripts/db-*.mjs`)

```text
├── Dockerfile                 # Multi-stage Node 22 production build
├── docker-compose.yml         # Container orchestration + persistent volume mounts
├── docker-entrypoint.sh       # Automatic DB integrity & migration check before start
├── server.ts                  # Express API + multi-tenant sync + SPA static server
├── server/
│   └── dbMigrations.mjs       # Versioned, transactional SQLite schema migrations
├── scripts/
│   ├── db-check.mjs           # Integrity, schema version & pending update check
│   ├── db-backup.mjs          # Atomic WAL-safe backup via VACUUM INTO
│   └── db-restore.mjs         # Verified restore + safety snapshot + auto-upgrade
└── src/                       # React SPA, offline sql.js store, PWA & UI views
```

---

## Configuration (Environment Variables)

Copy `.env.example` to `.env` before deploying:

```bash
cp .env.example .env
```

| Variable | Description | Default |
| --- | --- | --- |
| `PORT` | Internal HTTP port exposed by Express | `3000` |
| `PUBLISH_PORT` | Host port published by Docker Compose (mapped to container port `3000`) | `3000` |
| `APP_URL` | Public URL where DailyGrid is hosted | `http://localhost:3000` |
| `DATA_DIR` | Directory storing `miqati.sqlite` (and WAL files) | `./data` (Docker: `/app/data`) |
| `BACKUP_DIR` | Directory storing SQLite backups | `./backups` (Docker: `/app/backups`) |
| `DB_PATH` | Optional explicit full file path to SQLite DB | `<DATA_DIR>/miqati.sqlite` |
| `LOCAL_ADMIN_USERNAME` | Initial local admin username (optional; can claim in UI if omitted) | — |
| `LOCAL_ADMIN_PASSWORD` | Initial local admin password (recommended for production) | — |
| `SESSION_SECRET` | Optional persistent HMAC secret so login tokens survive container restarts | Random per boot |

---

## Local Development

**Prerequisites**: Node.js `>= 22.13` (for `node:sqlite`).

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env

# 3. Start development server (Express + Vite middleware on port 3000)
npm run dev

# 4. Type-check & build production assets
npm run lint
npm run build
npm run build:server
```

---

## Docker Deployment

### Quick Start with Docker Compose (Recommended)

1. **Create `.env` and set admin credentials** (and optional `SESSION_SECRET`):

   ```bash
   cp .env.example .env
   ```

   Edit `.env`:

   ```env
   PUBLISH_PORT=8080
   APP_URL=https://your-domain.example
   LOCAL_ADMIN_USERNAME=admin
   LOCAL_ADMIN_PASSWORD=your-strong-password
   SESSION_SECRET=replace-with-a-long-random-string
   ```

   *(Set `PUBLISH_PORT` to whichever host port you want Docker to expose, e.g., `3000` or `8080`. Inside the container, Express always listens on `3000`.)*

2. **Build and start the container**:

   ```bash
   docker compose up -d --build
   ```

   Or override the published port on the command line:

   ```bash
   PUBLISH_PORT=8080 docker compose up -d --build
   ```

   Docker mounts `./data:/app/data` and `./backups:/app/backups` so your SQLite database and backups live outside the container filesystem.

3. **Verify deployment health**:

   ```bash
   docker compose ps
   curl http://localhost:${PUBLISH_PORT:-3000}/api/health
   ```

   Example `/api/health` response:

   ```json
   {
     "status": "ok",
     "engine": "sqlite",
     "schemaVersion": 4,
     "latestSchemaVersion": 4,
     "pendingUpdates": 0,
     "integrityOk": true,
     "serverTime": "2026-12-05T17:50:00.000Z"
   }
   ```

### Standalone `docker build` & `docker run`

```bash
docker build -t dailygrid:latest .

# Replace 8080 with your desired host publish port
docker run -d \
  --name dailygrid \
  --restart unless-stopped \
  -p 8080:3000 \
  -v "$(pwd)/data:/app/data" \
  -v "$(pwd)/backups:/app/backups" \
  -e LOCAL_ADMIN_USERNAME=admin \
  -e LOCAL_ADMIN_PASSWORD=your-strong-password \
  -e SESSION_SECRET=replace-with-a-long-random-string \
  dailygrid:latest
```

---

## Checking & Applying Database Updates When Deploying

DailyGrid tracks SQLite schema versions in the `schema_migrations` table (`server/dbMigrations.mjs`).

1. **Automatic Update Check on Container Start**:
   - Every time the Docker container starts (including new image deployments), `docker-entrypoint.sh` automatically runs:
     ```bash
     node --no-warnings /app/scripts/db-check.mjs --apply
     ```
   - It verifies SQLite integrity (`PRAGMA integrity_check`), checks `schema_migrations`, applies any new migrations inside transactions, checkpoints the WAL, and then boots the server.
   - The container `HEALTHCHECK` also verifies `integrityOk === true` and `pendingUpdates === 0`.

2. **Check Database Status Before or After Deployment**:

   Inside Docker:
   ```bash
   docker compose exec dailygrid npm run db:check
   ```

   Locally on host:
   ```bash
   npm run db:check
   ```

   Use `--strict` in CI/CD pipelines to fail if pending updates exist before running migrations, or `--json` for machine-readable output:
   ```bash
   npm run db:check -- --json
   ```

3. **Recommended Zero-Risk Upgrade Flow**:

   ```bash
   # 1. Create a verified backup before pulling/building updates
   docker compose exec dailygrid npm run db:backup

   # 2. Pull latest code and rebuild + restart container
   git pull
   docker compose up -d --build

   # 3. Confirm health & schema version
   docker compose exec dailygrid npm run db:check
   ```

---

## Database Backup & Restore

DailyGrid uses SQLite in **WAL mode** (`miqati.sqlite`, `miqati.sqlite-wal`, `miqati.sqlite-shm`). Always use the built-in backup and restore commands instead of manually copying files while the server is running so uncommitted WAL frames are safely checkpointed.

### Create a Backup

Inside Docker (writes to `./backups/dailygrid-backup-YYYY-MM-DDTHH-MM-SS.sqlite`):

```bash
docker compose exec dailygrid npm run db:backup
```

Optional custom filename inside `BACKUP_DIR`:

```bash
docker compose exec dailygrid npm run db:backup -- --out before-upgrade.sqlite
```

This runs `PRAGMA wal_checkpoint(TRUNCATE)`, executes an atomic `VACUUM INTO` snapshot, and verifies the backup file with `PRAGMA integrity_check`.

### List Available Backups

```bash
docker compose run --rm dailygrid npm run db:restore -- --list
```

### Restore a Backup Safely

Stop the running app container first so no active process holds open file handles, then run `db:restore` against the mounted volumes and bring the app back up:

```bash
# 1. Stop the running server (checkpoints WAL cleanly on SIGTERM)
docker compose stop dailygrid

# 2. Restore from a backup inside ./backups/
docker compose run --rm dailygrid npm run db:restore -- dailygrid-backup-2026-12-05T17-50-00.sqlite

# 3. Start the server again
docker compose up -d dailygrid
```

What `db:restore` does automatically:
1. Validates the backup file with `PRAGMA integrity_check` **before** modifying the live database.
2. Saves a pre-restore safety snapshot of your current live DB (`backups/pre-restore-<timestamp>.sqlite`).
3. Removes stale `-wal` / `-shm` sidecar files and atomically swaps in the restored database.
4. Runs `applyDatabaseMigrations()` so even backups from older DailyGrid releases are automatically upgraded to the current schema version and checked for integrity.
