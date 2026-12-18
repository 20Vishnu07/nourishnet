from datetime import datetime
from typing import Any

from pydantic import BaseModel, field_validator, model_validator

from app.models.claim import ClaimStatus
from app.schemas.donation import DonationResponse
from app.schemas import UserResponse


class ClaimCreate(BaseModel):
    donation_id: int
    ngo_id: int
    volunteer_id: int | None = None
    needs_volunteer: bool = False


class ClaimStatusUpdate(BaseModel):
    status: ClaimStatus | None = None
    volunteer_id: int | None = None
    needs_volunteer: bool | None = None
    delivery_photo: str | None = None
    handoff_pin: str | None = None
    verify_pin: bool = False


class VolunteerLocationUpdate(BaseModel):
    lat: float
    lng: float


class ClaimResponse(BaseModel):
    id: int
    donation_id: int
    ngo_id: int
    volunteer_id: int | None = None
    needs_volunteer: bool = False
    volunteer_lat: float | None = None
    volunteer_lng: float | None = None
    volunteer_updated_at: datetime | None = None
    delivery_photo: str | None = None
    handoff_pin: str | None = None
    has_handoff_pin: bool = False
    pin_verified: bool = False
    status: ClaimStatus
    claimed_at: datetime
    donation: DonationResponse | None = None
    ngo: UserResponse | None = None
    volunteer: UserResponse | None = None

    @field_validator("pin_verified", mode="before")
    @classmethod
    def _coerce_pin_verified(cls, v: Any) -> bool:
        return False if v is None else bool(v)

    @model_validator(mode="before")
    @classmethod
    def _populate_has_handoff_pin(cls, data: Any) -> Any:
        if isinstance(data, dict) and data.get("has_handoff_pin") is None:
            return {**data, "has_handoff_pin": bool(data.get("handoff_pin"))}
        return data

    @model_validator(mode="after")
    def _sync_has_handoff_pin(self) -> "ClaimResponse":
        if self.handoff_pin:
            self.has_handoff_pin = True
        return self

    model_config = {"from_attributes": True}
