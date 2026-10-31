![React](https://img.shields.io/badge/React-TypeScript-61DAFB?logo=react&logoColor=20232A) ![FastAPI](https://img.shields.io/badge/FastAPI-Backend-009688?logo=fastapi&logoColor=white)

# NourishNet

NourishNet is an AI-powered, real-time surplus food redistribution platform. It helps donors list available food, enables NGOs and volunteers to coordinate claims, and provides location-aware visibility into active donations.

## Highlights

- Role-based workflows for donors, NGOs, and volunteers
- Real-time donation and claim updates through WebSockets
- Interactive donation and live-tracking maps
- Firebase authentication with protected frontend routes
- FastAPI backend with PostgreSQL persistence and Alembic migrations
- ML-powered surplus and donation prediction endpoints
- Multilingual interface support for English, Hindi, Kannada, and Tamil
- Redis-backed caching and deployment configuration for Railway and Vercel

## Stack

- **Frontend:** React, TypeScript, Vite, Tailwind-compatible styling
- **Backend:** Python, FastAPI, SQLAlchemy/PostgreSQL, WebSockets
- **Authentication:** Firebase and JWT helpers
- **Data and ML:** pandas, scikit-learn-compatible model artifacts, Redis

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
python main.py
```

### Frontend

```bash
cd frontend
npm install
cp .env.example .env
npm run dev
```

Configure PostgreSQL, Redis, Firebase, and the required environment variables before using authenticated or real-time features. Never commit populated `.env` files or production credentials.

## Testing

```bash
cd backend
pytest
```

The repository also includes `test_production_e2e.py` for production smoke and end-to-end checks.