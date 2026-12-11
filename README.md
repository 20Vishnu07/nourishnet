![React](https://img.shields.io/badge/React-TypeScript-61DAFB?logo=react&logoColor=20232A) ![FastAPI](https://img.shields.io/badge/FastAPI-Backend-009688?logo=fastapi&logoColor=white)

# NourishNet

NourishNet is an AI-powered, real-time surplus food redistribution platform. It helps donors list available food, enables NGOs and volunteers to coordinate claims, and provides location-aware visibility into active donations.

[![Visit NourishNet](https://img.shields.io/badge/Website-nourishnet.me-087f5b)](https://www.nourishnet.me/)

## Highlights

- Role-based workflows for donors, NGOs, and volunteers
- Real-time donation and claim updates through WebSockets
- Interactive donation and live-tracking maps
- Firebase authentication and JWT sessions
- FastAPI backend with SQLAlchemy persistence and Alembic migrations
- ML-powered surplus and donation prediction endpoints
- Multilingual interface support for English, Hindi, Kannada, and Tamil
- Vercel frontend configuration and a Render-hosted API endpoint

## Stack

- **Frontend runtime:** React 18.3.1, React DOM 18.3.1, TypeScript 5.5.4, Vite 5.4.14, and `@vitejs/plugin-react` 4.3.4.
- **Routing and UI:** React Router DOM declared as `^6.28.1`, Leaflet 1.9.4, React Leaflet 4.2.1, and responsive CSS with custom properties and theme tokens. The app uses Plus Jakarta Sans; it does not currently use Tailwind.
- **Maps and location:** OpenStreetMap tiles; Nominatim forward/reverse address search with BigDataCloud reverse-geocoding fallback; browser geolocation (`getCurrentPosition` / `watchPosition`) and IP-location fallbacks (`ipwho.is`, `freeipapi.com`, and the backend proxy).
- **Realtime and localization:** Native browser WebSocket client with REST polling fallback; FastAPI WebSockets; i18next 24.2.2, react-i18next 15.4.1, and browser language detection 8.0.4. UI translations are provided in English, Tamil, Hindi, and Kannada.
- **Frontend authentication:** Firebase JavaScript SDK 10.14.1 alongside the app's email/password API and JWT session flow. Missing Firebase web configuration leaves public pages available but disables authentication.
- **Frontend tooling:** ESLint 9.17.0, typescript-eslint 8.18.2, and Prettier 3.4.2.
- **Backend runtime and API:** Python 3.12.8, FastAPI 0.115.6, Uvicorn 0.34.0, Pydantic 2.10.4, and pydantic-settings 2.7.1.
- **Persistence and migrations:** SQLAlchemy 2.0.36 and Alembic 1.14.1. The default local database is SQLite (`nourishnet.db`). `DATABASE_URL` is configurable, but the current engine setup passes SQLite-specific connection arguments; other database engines require code/driver changes and validation.
- **Backend auth and security libraries:** Firebase Admin 6.6.0 and python-jose 3.3.0 (HS256 JWT). Password hashes are generated with salted stdlib PBKDF2-HMAC-SHA256; `passlib[bcrypt]` is listed as a dependency but is not used by the current password utility.
- **Forecasting and tests:** scikit-learn 1.6.1 (`GradientBoostingRegressor`), joblib 1.4.2, NumPy, httpx 0.28.1, and pytest 8.3.4.
- **Hosting and source control:** Frontend deployment configuration is in `frontend/vercel.json`; the configured API default is `https://nourishnet-yrql.onrender.com` with WebSocket endpoint `/ws`. Source is hosted on GitHub.

## Implemented architecture

```mermaid
flowchart LR
    People["Donor · NGO · Volunteer"] --> SPA

    subgraph Browser["Browser — React SPA"]
        SPA["App.tsx · React Router"]
        Pages["Landing · Login · Role dashboards"]
        Context["AuthContext · client session"]
        APIClient["apiFetch · REST client"]
        Realtime["useRealtimeUpdates"]
        Maps["Leaflet maps · geolocation"]
        SPA --> Pages
        Pages --> Context
        Pages --> APIClient
        Pages --> Realtime
        Pages --> Maps
    end

    subgraph Services["External services"]
        Firebase["Firebase web / Admin SDK"]
        OSM["OpenStreetMap tiles"]
        Geo["Nominatim · BigDataCloud · IP geolocation"]
    end

    subgraph Backend["FastAPI service"]
        Auth["/auth"]
        Donations["/donations"]
        Claims["/claims"]
        Predictions["/predictions"]
        WS["/ws · authenticated WebSocket"]
        Manager["In-process ConnectionManager"]
        Model["scikit-learn predictor · joblib model"]
        Auth --> Firebase
        Donations --> Manager
        Claims --> Manager
        WS --> Manager
        Predictions --> Model
    end

    subgraph Persistence["Backend persistence"]
        ORM["SQLAlchemy models and sessions"]
        DB["SQLite by default · DATABASE_URL configurable"]
    end

    APIClient -->|HTTP JSON + JWT| Auth
    APIClient -->|HTTP JSON| Donations
    APIClient -->|HTTP JSON| Claims
    APIClient -->|HTTP JSON| Predictions
    Realtime -->|JWT query parameter| WS
    Realtime -. REST polling fallback .-> APIClient
    Maps --> OSM
    Maps --> Geo
    Auth --> ORM
    Donations --> ORM
    Claims --> ORM
    Model --> ORM
    ORM --> DB
```

### Request and event flow

1. **Authentication:** The browser's email/password forms call `POST /auth/register` or `POST /auth/login`. The API hashes passwords with salted PBKDF2-HMAC-SHA256 and returns its own HS256 JWT; the frontend stores that session locally. `POST /auth/verify` is a separate Firebase ID-token verification endpoint. Firebase web configuration is currently also required to enable the frontend auth context; without it, public pages remain available and authentication is disabled.
2. **Food recovery:** Donor dashboards create and list donations through the REST API. NGOs create claims; claim and donation state is stored through SQLAlchemy. Volunteer assignment, delivery state, and location updates use the claims API. The ML prediction endpoint loads or trains the local joblib model and returns a forecast, including a fixed cold-start baseline when a donor has no history.
3. **Live updates:** The browser connects to `/ws` with its JWT. The in-process connection manager broadcasts donation, claim, volunteer-request, and volunteer-location events to connected users. The frontend reconnects and falls back to REST polling when the WebSocket is unavailable.
4. **Maps and location:** The UI renders OpenStreetMap tiles with Leaflet. Browser GPS, address search/reverse geocoding, and IP-based location fallback are handled in the frontend and call third-party geolocation services where applicable.

## Repository layout

```text
backend/     FastAPI service, database models, migrations, tests, and ML code
frontend/    React application and role-specific dashboards
```

### Source-code map

| Area | Key files | Responsibility |
|---|---|---|
| API bootstrap and runtime | [`backend/main.py`](backend/main.py), [`backend/Procfile`](backend/Procfile), [`backend/runtime.txt`](backend/runtime.txt) | FastAPI app, route registration, startup database setup, CORS, WebSocket route, and ASGI launch command. |
| API routes | [`auth.py`](backend/app/routers/auth.py), [`donations.py`](backend/app/routers/donations.py), [`claims.py`](backend/app/routers/claims.py), [`predictions.py`](backend/app/routers/predictions.py) | Account, donation, claim/delivery, and surplus prediction endpoints. |
| Data and configuration | [`models/`](backend/app/models/), [`schemas/`](backend/app/schemas/), [`database.py`](backend/app/database.py), [`config.py`](backend/app/config.py), [`alembic/`](backend/alembic/) | SQLAlchemy entities, Pydantic request/response shapes, DB sessions/settings, and Alembic migrations. |
| Authentication and live events | [`auth/`](backend/app/auth/), [`websocket.py`](backend/app/websocket.py) | Firebase token verification, password hashing, JWT helpers, request dependencies, and in-process event broadcasts. |
| Forecasting | [`train.py`](backend/app/ml/train.py), [`seed_data.py`](backend/app/ml/seed_data.py), [`predictor.py`](backend/app/ml/predictor.py) | Synthetic seed generation, Gradient Boosting training, serialized model, donor forecasts, and cold-start behavior. |
| Frontend application | [`App.tsx`](frontend/src/App.tsx), [`pages/`](frontend/src/pages/), [`AuthContext.tsx`](frontend/src/contexts/AuthContext.tsx), [`ProtectedRoute.tsx`](frontend/src/components/ProtectedRoute.tsx) | SPA routes, public/login pages, role-specific dashboards, and client auth/session state. |
| Frontend integration | [`config/`](frontend/src/config/), [`hooks/`](frontend/src/hooks/), [`Map/`](frontend/src/components/Map/), [`locales/`](frontend/src/locales/), [`styles/`](frontend/src/styles/) | API/Firebase setup, geolocation, WebSocket/polling, mapping UI, translations, and theme styles. |
| Deployment and checks | [`vercel.json`](frontend/vercel.json), [`DATABASE_DEPLOYMENT_GUIDE.md`](backend/DATABASE_DEPLOYMENT_GUIDE.md), [`test_api.py`](backend/tests/test_api.py), [`frontend/tests/`](frontend/tests/) | Vercel SPA routing, optional database deployment guidance, backend API tests, and focused frontend tests. |

## Local development

### Backend

```bash
cd backend
python --version  # Python 3.12.8 is configured in runtime.txt
python -m venv .venv
# Activate .venv using the command for your shell
pip install -r requirements.txt
cp .env.example .env
uvicorn main:app --reload
```

Configure backend values in `backend/.env` using `backend/.env.example`: `APP_ENV`, `DATABASE_URL`, `FIREBASE_CREDENTIALS_PATH`, `CORS_ORIGINS`, and `SECRET_KEY`. The example defaults to local development settings. Firebase token verification has a development-only fallback when Admin credentials are absent; do not use that mode with real accounts.

### Frontend

```bash
cd frontend
npm ci
cp .env.example .env
npm run dev
```

Configure `VITE_API_BASE_URL`, `VITE_WS_URL`, and the six `VITE_FIREBASE_*` web-app settings shown in `frontend/.env.example`. The default API URL points to the Render endpoint listed above. Firebase web settings are client configuration, not Admin credentials, but restrict the API key in Firebase/Google Cloud. Without Firebase frontend configuration, the public landing page still works but login, registration, and password recovery are disabled. Never commit populated `.env` files or Firebase Admin service-account JSON files.

## Deployment and limitations

The frontend has Vercel SPA rewrite/build configuration in `frontend/vercel.json`. The backend provides a `Procfile`, pins Python in `backend/runtime.txt`, and defaults its API/WebSocket clients to the Render endpoint shown in the Stack section. These files document the application's deployment integration; set and verify the corresponding deployment environment variables in the hosting dashboards. Set backend `APP_ENV=production`, a unique `SECRET_KEY` with at least 32 characters, and a valid Firebase Admin service-account path. Startup rejects the development JWT placeholder in production, and Firebase verification fails closed if Admin credentials cannot initialize. Supply the `VITE_FIREBASE_*`, `VITE_API_BASE_URL`, and `VITE_WS_URL` values to the frontend build environment; do not commit credentials.

The default SQLite database is for development and single-instance demonstrations; production needs persistent storage and verified backups/migrations. PostgreSQL is not a drop-in supported configuration: the current engine setup has SQLite-specific connection arguments and the PostgreSQL driver is not in `backend/requirements.txt`. WebSocket connections are held in process memory, so live updates are not shared across multiple backend instances. The donation and claim endpoints currently trust caller-supplied user IDs rather than enforcing JWT roles and ownership. Password reset codes use an in-memory store, are returned by the API, and are not delivered through a secure email/SMS service. The ML training path can generate synthetic seed donations; forecasts and its cold-start baseline are not verified real-world impact metrics.

The auth router also contains a legacy local user-backup/restore helper that writes profile fields and password hashes to a JSON file on disk. Keep that file out of Git and deployment artifacts; remove or redesign this mechanism before handling real user accounts. Treat the current role-based workflows as a prototype: do not use them with real user data until server-side authorization, backup handling, and a secure password-reset delivery flow are implemented.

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
