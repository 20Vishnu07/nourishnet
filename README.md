![React](https://img.shields.io/badge/React-TypeScript-61DAFB?logo=react&logoColor=20232A) ![FastAPI](https://img.shields.io/badge/FastAPI-Backend-009688?logo=fastapi&logoColor=white)

# NourishNet

NourishNet is an AI-powered, real-time surplus food redistribution platform. It helps donors list available food, enables NGOs and volunteers to coordinate claims, and provides location-aware visibility into active donations.

## Highlights

- Role-based workflows for donors, NGOs, and volunteers
- Real-time donation and claim updates through WebSockets
- Interactive donation and live-tracking maps
- Firebase authentication and JWT sessions
- FastAPI backend with SQLAlchemy persistence and Alembic migrations
- ML-powered surplus and donation prediction endpoints
- Multilingual interface support for English, Hindi, Kannada, and Tamil
- Deployment configuration for Railway and Vercel

## Stack

- **Frontend:** React, TypeScript, Vite, Tailwind-compatible styling
- **Backend:** Python, FastAPI, SQLAlchemy/PostgreSQL, WebSockets
- **Authentication:** Firebase and JWT helpers
- **Data and ML:** pandas, scikit-learn-compatible model artifacts

## Repository layout

```text
backend/     FastAPI service, database models, migrations, tests, and ML code
frontend/    React application and role-specific dashboards
```

## Local development

### Backend

```bash
cd backend
python -m venv .venv
# Activate .venv using the command for your shell
pip install -r requirements.txt
cp .env.example .env
uvicorn main:app --reload
```

For local development, the backend example selects `APP_ENV=development`; Firebase verification has a development-only fallback when Admin credentials are absent. Do not use that mode with real accounts.

### Frontend

```bash
cd frontend
npm ci
cp .env.example .env
npm run dev
```

Replace the `VITE_FIREBASE_*` placeholders with your Firebase web-app configuration before using phone authentication. These values are client configuration, not service-account secrets, but restrict the API key in Firebase/Google Cloud. Never commit populated `.env` files or Firebase Admin service-account JSON files.

## Deployment and limitations

Set `APP_ENV=production`, a unique `SECRET_KEY` with at least 32 characters, and a valid Firebase Admin service-account path in the backend deployment. Startup rejects the development JWT placeholder in production, and Firebase verification fails closed if Admin credentials cannot initialize. Supply the `VITE_FIREBASE_*`, `VITE_API_BASE_URL`, and `VITE_WS_URL` values to the frontend build environment. If Firebase frontend configuration is absent, public pages remain available and authentication is disabled with an explicit message; configure the frontend deployment environment rather than committing credentials.

The default SQLite database is for development and single-instance demonstrations; production needs a persistent volume or managed PostgreSQL and verified backups/migrations. WebSocket connections are held in process memory, so live updates are not shared across multiple backend instances. The donation and claim endpoints currently trust caller-supplied user IDs rather than enforcing JWT roles and ownership, and password reset codes are returned by the API and stored only in process memory. Treat the current role-based workflows as a prototype: do not use them with real user data until server-side authorization and a secure password-reset delivery flow are implemented.

## Testing

```bash
cd backend
python -m pytest
```

Frontend checks:

```bash
cd frontend
npm test
npm run lint
npm run build
```

See [`frontend/README.md`](frontend/README.md) for frontend setup, supported API routes, and accessibility details.

`test_production_e2e.py` is a data-writing smoke test. It targets `http://127.0.0.1:8000` by default; set `NOURISHNET_API_BASE_URL` only to a disposable environment. It creates test accounts and workflow data and does not clean them up.
