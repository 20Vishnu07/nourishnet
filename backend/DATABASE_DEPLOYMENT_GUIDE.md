# NourishNet — Database Deployment Notes (Railway Examples)

> [!WARNING]
> ### Critical Notice: Railway Ephemeral Filesystem & SQLite Persistence
> By default, Railway containers utilize an **ephemeral filesystem**. Every redeploy, configuration change, or container restart re-spawns from the build image, completely wiping any un-mounted local SQLite database file (`nourishnet.db`).
>
> If you run SQLite without a persistent volume in production, **all user accounts, food donations, and claim history will be lost on every deployment**.

> [!IMPORTANT]
> This file contains optional Railway examples, not the repository's verified current hosting or database setup. The application currently defaults to SQLite, passes SQLite-specific connection arguments in `backend/app/database.py`, and does not include a PostgreSQL driver in `backend/requirements.txt`. The PostgreSQL option below is therefore not a drop-in configuration: do not use it until the engine setup and dependencies are updated and migrations, persistence, and backup/restore behavior have been tested against the selected database.

---

## Deployment Options

### Option A: Railway Persistent Volume (Quickest SQLite Fix)

If you wish to retain SQLite for low-traffic or prototype environments without setting up an external database:

1. **Add a Volume on Railway**:
   - In your Railway project dashboard, click **+ New** > **Volume**.
   - Attach the volume to your `nourishnet-backend` service.
   - Set the Mount Path to `/data`.
2. **Configure Environment Variable**:
   - Set `DATABASE_URL` in your Railway environment variables:
     ```env
     DATABASE_URL=sqlite:////data/nourishnet.db
     ```
3. **Redeploy**:
   - Railway will persist the `/data` directory across all container redeploys and restarts.

---

### Option B: Railway Managed PostgreSQL (Recommended for Production)

For high concurrency, spatial GIS operations, multi-instance horizontal scaling, and enterprise durability, migrating to PostgreSQL is recommended.

#### Step 1: Add PostgreSQL on Railway
1. In your Railway dashboard, click **+ New** > **Database** > **Add PostgreSQL**.
2. Railway will automatically provision a managed Postgres instance and provide the connection string variable: `${{Postgres.DATABASE_URL}}`.

#### Step 2: Add psycopg2 driver to requirements.txt
Add the PostgreSQL driver to `backend/requirements.txt`:
```txt
psycopg2-binary==2.9.10
```

#### Step 3: Connect Backend to PostgreSQL
In your backend service's environment variables on Railway:
```env
DATABASE_URL=${{Postgres.DATABASE_URL}}
```

#### Step 4: Run Database Migrations
SQLAlchemy and Alembic in NourishNet are completely database-agnostic. Run the migration to apply all 4 tables directly to Postgres:
```bash
alembic upgrade head
```

All models (`User`, `Donation`, `Claim`, `Notification`), indexes, and foreign keys will be created automatically.

---

## Pre-Deployment Verification Checklist

- [ ] Set `APP_ENV=production`, a unique `SECRET_KEY` of at least 32 characters, and valid Firebase Admin credentials.
- [ ] Choose persistent SQLite storage or PostgreSQL; configure the PostgreSQL driver when using PostgreSQL.
- [ ] Apply migrations and verify restore procedures against the selected database.
- [ ] Run `python -m pytest` from `backend/`, then `npm run lint` and `npm run build` from `frontend/`.
- [ ] Regenerate `app/ml/surplus_model.joblib` with the pinned scikit-learn and joblib versions when training data or model code changes.
- [ ] Verify CORS origins, frontend Firebase configuration, API and WebSocket URLs, and the production health check.
- [ ] Account for the in-memory WebSocket manager: live updates are not shared across multiple backend instances.
- [ ] Do not use real accounts until donation and claim endpoints enforce role/ownership authorization and password resets use a secure delivery flow.
