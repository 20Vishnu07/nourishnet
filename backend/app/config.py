from typing import List, Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    app_env: Literal["development", "production"] = "development"
    database_url: str = "sqlite:///./nourishnet.db"
    firebase_credentials_path: str = "./firebase-credentials.json"
    cors_origins: List[str] = ["http://localhost:5173"]
    secret_key: str = "change-me-to-a-random-secret"

    @model_validator(mode="after")
    def validate_production_secrets(self):
        secret_key = self.secret_key.strip().lower()
        if self.app_env == "production" and (
            len(secret_key) < 32
            or secret_key.startswith(("change-me", "replace-with", "your-"))
        ):
            raise ValueError(
                "SECRET_KEY must be configured with at least 32 non-placeholder characters in production"
            )
        return self

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}


settings = Settings()
