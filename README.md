![React](https://img.shields.io/badge/React-TypeScript-61DAFB?logo=react&logoColor=20232A) ![FastAPI](https://img.shields.io/badge/FastAPI-Backend-009688?logo=fastapi&logoColor=white)

# NourishNet

NourishNet is an AI-powered, real-time surplus food redistribution platform connecting food donors (restaurants, caterers, event hosts) with verified NGOs and volunteer couriers across four languages (`English`, `தமிழ்`, `हिन्दी`, `ಕನ್ನಡ`).

## Key Capabilities

- **Public Live Surplus Preview & Community Counters**: Unauthenticated visitors can inspect active non-expired surplus pins (`GET /donations/public-preview`) and live community impact counters (`GET /donations/public-stats`) before signing in, with donor PII omitted and coordinates coarsened.
- **30-Second Donor Quick Post**: Preparation (`Cooked`, `Raw`, `Packaged`), dietary (`Veg`, `Non-Veg`, `Vegan`), and storage (`Hot`, `Chilled`, `Ambient`) tags; portion presets; pickup window quick chips; GPS lock; hygiene verification; and 4-digit Handoff PIN display.
- **Urgency-Sorted NGO Split Workspace**: Side-by-side Leaflet map and urgency-sorted feed (`expiry_time` ascending, expired filtered out), one-click **Claim & Self-Pickup** or **Claim & Request Volunteer**, live driver GPS map, and 4-digit pickup PIN confirmation.
- **4-Digit Handoff PIN & WhatsApp/Map Coordination**: Auto-generated 4-digit pickup OTPs (`Claim.handoff_pin`), PIN-redacted open volunteer feeds (`has_handoff_pin`), pre-filled Click-to-WhatsApp (`https://wa.me/...`) handoff messages, Google Maps turn-by-turn deep links, and optional Meta WhatsApp Cloud API broadcasts (`backend/app/services/whatsapp.py`).
- **ML Surplus Forecasting & Recurring Regular Donor AI**: Donor surplus predictions (`GET /predictions/{donor_id}`) plus consecutive-week weekday pattern detection (`GET /predictions/recurring/insights`) that identifies regular donors (e.g., donating every Sunday for 2+ weeks) and provides proactive NGO & Donor prefill suggestions.
- **Real-Time WebSockets & Strict Role Routing**: Role-isolated portals (`/donor`, `/ngo`, `/volunteer`), live WebSocket broadcasts with silent REST fallback polling, and optional Firebase + email/password JWT authentication.

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Leaflet / React-Leaflet, i18next (`en`, `ta`, `hi`, `kn`), `Fraunces` / `Space Grotesk` / `DM Sans` / `JetBrains Mono`
- **Backend:** Python, FastAPI, SQLAlchemy (SQLite local / PostgreSQL production), Alembic migrations, WebSockets, HTTPX
- **ML:** scikit-learn, joblib, consecutive-week weekday pattern detector

## Repository Layout

```text
backend/     FastAPI API, SQLAlchemy models, idempotent migrations, ML engine, pytest suite
frontend/    React + Vite application, role dashboards, localization, node tests
```

## Local Development

### Backend

```bash
cd backend
python -m venv .venv
# Activate .venv for your shell
pip install -r requirements.txt
cp .env.example .env
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

### Frontend

```bash
cd frontend
npm ci
cp .env.example .env
npm run dev
```

Never commit populated `.env`, `firebase-credentials*.json`, local `*.db` databases, or `users_backup.json` files (all ignored by `.gitignore`).

## Verification

- **Backend tests**:
  ```bash
  cd backend
  python -m pytest -v
  ```
- **Frontend checks & localization parity**:
  ```bash
  cd frontend
  npm test
  npm run lint
  npm run build
  python verify_translations.py
  ```

---

Created by **Vishnu** ([github.com/20Vishnu07/nourishnet](https://github.com/20Vishnu07/nourishnet)).
