from datetime import datetime

from pydantic import BaseModel, Field, field_validator

from app.models.donation import DonationStatus
from app.schemas import UserResponse


class DonationCreate(BaseModel):
    food_type: str = Field(..., max_length=100)
    quantity: float = Field(..., gt=0)
    unit: str = Field(..., max_length=20)
    expiry_time: datetime
    pickup_lat: float = Field(..., ge=-90, le=90)
    pickup_lng: float = Field(..., ge=-180, le=180)
    image_url: str | None = None
    food_category: str | None = Field(default=None, max_length=30)
    dietary_type: str | None = Field(default=None, max_length=30)
    storage_type: str | None = Field(default=None, max_length=30)
    hygiene_confirmed: bool = False

    @field_validator("hygiene_confirmed", mode="before")
    @classmethod
    def _coerce_hygiene_confirmed(cls, v):
        return False if v is None else bool(v)


class DonationUpdate(BaseModel):
    food_type: str | None = None
    quantity: float | None = Field(default=None, gt=0)
    unit: str | None = None
    expiry_time: datetime | None = None
    pickup_lat: float | None = Field(default=None, ge=-90, le=90)
    pickup_lng: float | None = Field(default=None, ge=-180, le=180)
    status: DonationStatus | None = None
    image_url: str | None = None
    food_category: str | None = Field(default=None, max_length=30)
    dietary_type: str | None = Field(default=None, max_length=30)
    storage_type: str | None = Field(default=None, max_length=30)
    hygiene_confirmed: bool | None = None


class DonationResponse(BaseModel):
    id: int
    donor_id: int
    food_type: str
    quantity: float
    unit: str
    expiry_time: datetime
    pickup_lat: float
    pickup_lng: float
    status: DonationStatus
    image_url: str | None = None
    food_category: str | None = None
    dietary_type: str | None = None
    storage_type: str | None = None
    hygiene_confirmed: bool = False
    created_at: datetime
    donor: UserResponse | None = None

    @field_validator("hygiene_confirmed", mode="before")
    @classmethod
    def _coerce_hygiene_confirmed(cls, v):
        return False if v is None else bool(v)

    model_config = {"from_attributes": True}


class PublicDonationPreview(BaseModel):
    """Anonymized donation pin metadata exposed safely to unauthenticated landing visitors."""

    id: int
    food_type: str
    food_category: str | None = None
    dietary_type: str | None = None
    storage_type: str | None = None
    quantity: float
    unit: str
    status: DonationStatus
    pickup_lat: float
    pickup_lng: float
    expiry_time: datetime
    created_at: datetime


class PublicImpactStatsResponse(BaseModel):
    """Aggregate live community metrics shown on the public landing counter bar."""

    meals_rescued: int
    kg_saved: int
    available_now: int
    active_ngos: int
    active_volunteers: int
    partner_kitchens: int
    total_donations: int
