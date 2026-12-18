"""Donations router — full CRUD + nearby search + public landing previews."""

import math
from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from sqlalchemy import and_
from sqlalchemy.orm import Session, noload

from app.auth.dependencies import get_optional_current_user
from app.database import get_db
from app.models.donation import Donation, DonationStatus
from app.models.user import User, UserRole
from app.schemas.donation import (
    DonationCreate,
    DonationResponse,
    DonationUpdate,
    PublicDonationPreview,
    PublicImpactStatsResponse,
)
from app.services.whatsapp import is_whatsapp_cloud_configured, notify_ngos_new_donation

router = APIRouter(prefix="/donations", tags=["donations"])


def _to_naive_utc(dt: datetime) -> datetime:
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _is_expired(dt: datetime, now_utc: datetime | None = None) -> bool:
    ref = now_utc or datetime.now(timezone.utc)
    return _ensure_utc(dt) <= ref


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Calculate the Haversine distance in km between two lat/lng points."""
    R = 6371.0  # Earth radius in km
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(dlng / 2) ** 2
    )
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return R * c


from app.websocket import manager


@router.post("/", response_model=DonationResponse, status_code=status.HTTP_201_CREATED)
async def create_donation(
    donation: DonationCreate,
    background_tasks: BackgroundTasks,
    donor_id: int = Query(..., description="ID of the donor creating this donation"),
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    """Create a new donation and broadcast in real-time to active NGOs."""
    if current_user is not None and current_user.id != donor_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to create donations for another user",
        )

    db_donation = Donation(
        donor_id=donor_id,
        food_type=donation.food_type,
        quantity=donation.quantity,
        unit=donation.unit,
        expiry_time=_to_naive_utc(donation.expiry_time),
        pickup_lat=donation.pickup_lat,
        pickup_lng=donation.pickup_lng,
        image_url=donation.image_url,
        food_category=donation.food_category,
        dietary_type=donation.dietary_type,
        storage_type=donation.storage_type,
        hygiene_confirmed=donation.hygiene_confirmed,
        status=DonationStatus.available,
    )
    db.add(db_donation)
    db.commit()
    db.refresh(db_donation)

    # Broadcast to connected NGOs
    await manager.broadcast_new_donation({
        "id": db_donation.id,
        "food_type": db_donation.food_type,
        "quantity": db_donation.quantity,
        "unit": db_donation.unit,
        "expiry_time": db_donation.expiry_time.isoformat(),
        "pickup_lat": db_donation.pickup_lat,
        "pickup_lng": db_donation.pickup_lng,
        "image_url": db_donation.image_url,
        "food_category": db_donation.food_category,
        "dietary_type": db_donation.dietary_type,
        "storage_type": db_donation.storage_type,
        "hygiene_confirmed": db_donation.hygiene_confirmed,
        "status": db_donation.status.value,
        "donor_id": db_donation.donor_id,
    })

    # Optional WhatsApp Cloud API broadcast if credentials are configured
    if is_whatsapp_cloud_configured():
        ngo_phones = [
            phone
            for (phone,) in db.query(User.phone)
            .filter(User.role == UserRole.ngo, User.phone.is_not(None))
            .limit(25)
            .all()
        ]
        if ngo_phones:
            background_tasks.add_task(
                notify_ngos_new_donation,
                ngo_phones=ngo_phones,
                food_type=db_donation.food_type,
                quantity=db_donation.quantity,
                unit=db_donation.unit,
                lat=db_donation.pickup_lat,
                lng=db_donation.pickup_lng,
                dietary_type=db_donation.dietary_type,
            )

    return db_donation


@router.get("/public-stats", response_model=PublicImpactStatsResponse)
def get_public_stats(db: Session = Depends(get_db)):
    """Return aggregate live community counters without exposing PII."""
    now_utc = datetime.now(timezone.utc)
    rows = db.query(
        Donation.status,
        Donation.quantity,
        Donation.unit,
        Donation.expiry_time,
    ).all()

    meals_rescued = 0.0
    kg_saved = 0.0
    available_now = 0

    for d_status, d_quantity, d_unit, d_expiry_time in rows:
        if d_status == DonationStatus.available and not _is_expired(d_expiry_time, now_utc):
            available_now += 1
        elif d_status in (
            DonationStatus.claimed,
            DonationStatus.picked_up,
            DonationStatus.delivered,
        ):
            unit_lower = (d_unit or "").lower()
            if "kg" in unit_lower:
                kg_saved += d_quantity
                meals_rescued += d_quantity * 3.0
            else:
                meals_rescued += d_quantity
                kg_saved += d_quantity * 0.4

    active_ngos = db.query(User).filter(User.role == UserRole.ngo).count()
    active_volunteers = db.query(User).filter(User.role == UserRole.volunteer).count()
    partner_kitchens = db.query(User).filter(User.role == UserRole.donor).count()

    return PublicImpactStatsResponse(
        meals_rescued=int(round(meals_rescued)),
        kg_saved=int(round(kg_saved)),
        available_now=available_now,
        active_ngos=active_ngos,
        active_volunteers=active_volunteers,
        partner_kitchens=partner_kitchens,
        total_donations=len(rows),
    )


@router.get("/public-preview", response_model=list[PublicDonationPreview])
def get_public_preview(
    limit: int = Query(default=16, ge=1, le=50),
    db: Session = Depends(get_db),
):
    """Return anonymized live available pins and recent rescues for the public landing map."""
    now_utc = datetime.now(timezone.utc)
    now_naive_utc = now_utc.replace(tzinfo=None)

    available_rows = (
        db.query(Donation)
        .options(noload(Donation.donor))
        .filter(
            Donation.status == DonationStatus.available,
            Donation.expiry_time > now_naive_utc,
        )
        .order_by(Donation.expiry_time.asc())
        .limit(50)
        .all()
    )
    active_available = [
        d for d in available_rows if not _is_expired(d.expiry_time, now_utc)
    ]
    active_available.sort(key=lambda d: _ensure_utc(d.expiry_time))

    recent_rescues = (
        db.query(Donation)
        .options(noload(Donation.donor))
        .filter(
            Donation.status.in_(
                [
                    DonationStatus.claimed,
                    DonationStatus.picked_up,
                    DonationStatus.delivered,
                ]
            )
        )
        .order_by(Donation.created_at.desc())
        .limit(20)
        .all()
    )

    combined = (active_available[:12] + recent_rescues[:8])[:limit]
    return [
        PublicDonationPreview(
            id=d.id,
            food_type=d.food_type,
            food_category=d.food_category,
            dietary_type=d.dietary_type,
            storage_type=d.storage_type,
            quantity=d.quantity,
            unit=d.unit,
            status=d.status,
            pickup_lat=round(d.pickup_lat, 3),
            pickup_lng=round(d.pickup_lng, 3),
            expiry_time=d.expiry_time,
            created_at=d.created_at,
        )
        for d in combined
    ]


@router.get("/", response_model=list[DonationResponse])
def list_donations(
    status: str | None = None,
    donor_id: int | None = None,
    urgency_sort: bool = False,
    exclude_expired: bool = False,
    skip: int = 0,
    limit: int = Query(default=50, le=100),
    db: Session = Depends(get_db),
):
    """List all donations with pagination and optional urgency sorting."""
    query = db.query(Donation)
    if status is not None:
        query = query.filter(Donation.status == status)
    if donor_id is not None:
        query = query.filter(Donation.donor_id == donor_id)
    now_utc = datetime.now(timezone.utc)
    if exclude_expired:
        now_naive_utc = now_utc.replace(tzinfo=None)
        query = query.filter(
            Donation.status != DonationStatus.expired,
            ~and_(
                Donation.status == DonationStatus.available,
                Donation.expiry_time <= now_naive_utc,
            ),
        )
    if urgency_sort:
        query = query.order_by(Donation.expiry_time.asc())

    donations = query.offset(skip).limit(limit).all()
    if exclude_expired:
        donations = [
            d
            for d in donations
            if d.status != DonationStatus.expired
            and not (d.status == DonationStatus.available and _is_expired(d.expiry_time, now_utc))
        ]
    return donations


@router.get("/nearby", response_model=list[DonationResponse])
def get_nearby_donations(
    lat: float = Query(..., ge=-90, le=90),
    lng: float = Query(..., ge=-180, le=180),
    radius_km: float = Query(default=10.0, gt=0, le=100),
    db: Session = Depends(get_db),
):
    """Get active non-expired available donations within radius, sorted by urgency."""
    now_utc = datetime.now(timezone.utc)
    available = (
        db.query(Donation)
        .filter(Donation.status == DonationStatus.available)
        .all()
    )
    nearby = [
        d
        for d in available
        if not _is_expired(d.expiry_time, now_utc)
        and _haversine_km(lat, lng, d.pickup_lat, d.pickup_lng) <= radius_km
    ]
    nearby.sort(key=lambda d: _ensure_utc(d.expiry_time))
    return nearby


@router.get("/{donation_id}", response_model=DonationResponse)
def get_donation(donation_id: int, db: Session = Depends(get_db)):
    """Get a single donation by ID."""
    donation = db.query(Donation).filter(Donation.id == donation_id).first()
    if not donation:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Donation {donation_id} not found",
        )
    return donation


@router.patch("/{donation_id}", response_model=DonationResponse)
def update_donation(
    donation_id: int,
    updates: DonationUpdate,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    """Update a donation (partial update)."""
    donation = db.query(Donation).filter(Donation.id == donation_id).first()
    if not donation:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Donation {donation_id} not found",
        )
    if current_user is not None and current_user.id != donation.donor_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to update this donation",
        )
    update_data = updates.model_dump(exclude_unset=True)
    if "expiry_time" in update_data and update_data["expiry_time"] is not None:
        update_data["expiry_time"] = _to_naive_utc(update_data["expiry_time"])
    for field, value in update_data.items():
        setattr(donation, field, value)
    db.commit()
    db.refresh(donation)
    return donation


@router.delete("/{donation_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_donation(
    donation_id: int,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    """Delete a donation."""
    donation = db.query(Donation).filter(Donation.id == donation_id).first()
    if not donation:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Donation {donation_id} not found",
        )
    if current_user is not None and current_user.id != donation.donor_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to delete this donation",
        )
    db.delete(donation)
    db.commit()
