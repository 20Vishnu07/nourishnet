from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Query
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text, inspect
import logging

from app.config import settings
from app.database import engine, Base
from app.routers import auth, donations, claims, predictions
from app.websocket import manager

from contextlib import asynccontextmanager

logger = logging.getLogger("uvicorn")


def run_db_migration():
    """Ensure database schema is up-to-date with new columns."""
    try:
        Base.metadata.create_all(bind=engine)
        with engine.connect() as conn:
            with conn.begin():
                inspector = inspect(conn)
                table_names = set(inspector.get_table_names())
                if "users" in table_names:
                    columns = [c["name"] for c in inspector.get_columns("users")]
                    if "email" not in columns:
                        logger.info("Migrating users table: adding email column")
                        conn.execute(text("ALTER TABLE users ADD COLUMN email VARCHAR(120)"))
                    if "hashed_password" not in columns:
                        logger.info("Migrating users table: adding hashed_password column")
                        conn.execute(text("ALTER TABLE users ADD COLUMN hashed_password VARCHAR(255)"))
                    if "org_name" not in columns:
                        logger.info("Migrating users table: adding org_name column")
                        conn.execute(text("ALTER TABLE users ADD COLUMN org_name VARCHAR(150)"))
                    if "address" not in columns:
                        logger.info("Migrating users table: adding address column")
                        conn.execute(text("ALTER TABLE users ADD COLUMN address VARCHAR(255)"))
                    # Try dropping phone not-null/unique constraints on Postgres if they exist
                    if engine.dialect.name == "postgresql":
                        try:
                            with conn.begin_nested():
                                conn.execute(text("ALTER TABLE users ALTER COLUMN phone DROP NOT NULL"))
                        except Exception:
                            pass
                        try:
                            with conn.begin_nested():
                                conn.execute(text("ALTER TABLE users DROP CONSTRAINT IF EXISTS users_phone_key"))
                        except Exception:
                            pass

                if "claims" in table_names:
                    c_columns = [c["name"] for c in inspector.get_columns("claims")]
                    if "needs_volunteer" not in c_columns:
                        logger.info("Migrating claims table: adding needs_volunteer column")
                        conn.execute(text("ALTER TABLE claims ADD COLUMN needs_volunteer BOOLEAN DEFAULT FALSE"))
                    if "volunteer_lat" not in c_columns:
                        logger.info("Migrating claims table: adding volunteer_lat column")
                        conn.execute(text("ALTER TABLE claims ADD COLUMN volunteer_lat FLOAT"))
                    if "volunteer_lng" not in c_columns:
                        logger.info("Migrating claims table: adding volunteer_lng column")
                        conn.execute(text("ALTER TABLE claims ADD COLUMN volunteer_lng FLOAT"))
                    if "volunteer_updated_at" not in c_columns:
                        logger.info("Migrating claims table: adding volunteer_updated_at column")
                        conn.execute(text("ALTER TABLE claims ADD COLUMN volunteer_updated_at TIMESTAMP"))
                    if "delivery_photo" not in c_columns:
                        logger.info("Migrating claims table: adding delivery_photo column")
                        conn.execute(text("ALTER TABLE claims ADD COLUMN delivery_photo TEXT"))
                    if "handoff_pin" not in c_columns:
                        logger.info("Migrating claims table: adding handoff_pin column")
                        conn.execute(text("ALTER TABLE claims ADD COLUMN handoff_pin VARCHAR(4)"))
                    if "pin_verified" not in c_columns:
                        logger.info("Migrating claims table: adding pin_verified column")
                        conn.execute(text("ALTER TABLE claims ADD COLUMN pin_verified BOOLEAN DEFAULT FALSE"))

                if "donations" in table_names:
                    d_columns = [c["name"] for c in inspector.get_columns("donations")]
                    if "image_url" not in d_columns:
                        logger.info("Migrating donations table: adding image_url column")
                        conn.execute(text("ALTER TABLE donations ADD COLUMN image_url TEXT"))
                    if "food_category" not in d_columns:
                        logger.info("Migrating donations table: adding food_category column")
                        conn.execute(text("ALTER TABLE donations ADD COLUMN food_category VARCHAR(30)"))
                    if "dietary_type" not in d_columns:
                        logger.info("Migrating donations table: adding dietary_type column")
                        conn.execute(text("ALTER TABLE donations ADD COLUMN dietary_type VARCHAR(30)"))
                    if "storage_type" not in d_columns:
                        logger.info("Migrating donations table: adding storage_type column")
                        conn.execute(text("ALTER TABLE donations ADD COLUMN storage_type VARCHAR(30)"))
                    if "hygiene_confirmed" not in d_columns:
                        logger.info("Migrating donations table: adding hygiene_confirmed column")
                        conn.execute(text("ALTER TABLE donations ADD COLUMN hygiene_confirmed BOOLEAN DEFAULT FALSE"))

            logger.info("Database migration completed successfully.")
    except Exception as e:
        logger.error(f"Error during database migration: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    run_db_migration()
    yield


app = FastAPI(
    title="NourishNet API",
    description="Surplus food redistribution platform API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        *settings.cors_origins,
        "https://nourishnet.me",
        "https://www.nourishnet.me",
    ],
    allow_origin_regex=r"https://.*\.vercel\.app|https://.*\.onrender\.com|https://.*\.nourishnet\.me|http://localhost:\d+",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/migrate")
def trigger_migration():
    run_db_migration()
    return {"status": "migration completed"}



# Register routers
app.include_router(auth.router)
app.include_router(donations.router)
app.include_router(claims.router)
app.include_router(predictions.router)



@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: str | None = Query(None)):
    """
    Authenticated WebSocket endpoint for real-time updates.
    Rejects unauthenticated connections with code 1008.
    Gracefully handles client disconnects without crashing.
    """
    user_id = await manager.connect(websocket, token)
    if user_id is None:
        return

    try:
        while True:
            # Keep connection open; receive heartbeats or messages from client
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket)
    except Exception:
        manager.disconnect(websocket)


@app.get("/")
def root():
    return {
        "name": "NourishNet API",
        "status": "online",
        "docs": "/docs",
        "health": "/health",
        "version": "0.1.0"
    }


@app.get("/health")
def health_check():
    return {"status": "healthy"}

