"""Claims router — create and update claim status, volunteer coordination, and live GPS tracking."""

import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import or_, update
from sqlalchemy.orm import Session

from app.auth.dependencies import get_optional_current_user
from app.database import get_db
from app.models.claim import Claim, ClaimStatus
from app.models.donation import Donation, DonationStatus
from app.models.user import User, UserRole
from app.schemas import UserResponse
from app.schemas.claim import (
    ClaimCreate,
    ClaimResponse,
    ClaimStatusUpdate,
    VolunteerLocationUpdate,
)
from app.websocket import manager

router = APIRouter(prefix="/claims", tags=["claims"])


def _generate_handoff_pin() -> str:
    """Generate a 4-digit numeric handoff PIN for pickup verification."""
    return str(secrets.randbelow(9000) + 1000)


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _is_expired(dt: datetime, now_utc: datetime | None = None) -> bool:
    ref = now_utc or datetime.now(timezone.utc)
    return _ensure_utc(dt) <= ref


def _redact_user_pii(user: UserResponse | None) -> None:
    if user is None:
        return
    user.email = None
    user.phone = None
    user.firebase_uid = None
    user.address = None


def _serialize_claim(
    claim: Claim,
    *,
    redact_pin: bool = False,
    redact_unverified_pin: bool = False,
    redact_pii: bool = False,
) -> ClaimResponse:
    resp = ClaimResponse.model_validate(claim)
    if redact_pin or (redact_unverified_pin and not resp.pin_verified):
        resp.handoff_pin = None
    if redact_pii:
        _redact_user_pii(resp.ngo)
        _redact_user_pii(resp.volunteer)
        if resp.donation is not None:
            _redact_user_pii(resp.donation.donor)
    return resp


@router.post("/", response_model=ClaimResponse, status_code=status.HTTP_201_CREATED)
async def create_claim(
    claim: ClaimCreate,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    """Create a new claim on a donation and broadcast in real-time."""
    if current_user is not None and current_user.id != claim.ngo_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to create claims for another NGO",
        )

    # Verify donation exists, is available, and is not expired
    donation = db.query(Donation).filter(Donation.id == claim.donation_id).first()
    if not donation:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Donation {claim.donation_id} not found",
        )
    if donation.status != DonationStatus.available:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Donation {claim.donation_id} is not available (status: {donation.status.value})",
        )
    if _is_expired(donation.expiry_time):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Donation {claim.donation_id} has expired and is no longer available",
        )

    # Check no existing active claim on this donation
    existing_claim = (
        db.query(Claim)
        .filter(
            Claim.donation_id == claim.donation_id,
            Claim.status.notin_([ClaimStatus.cancelled]),
        )
        .first()
    )
    if existing_claim:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This donation has already been claimed",
        )

    # Atomically transition donation from available -> claimed to prevent double-claim races
    update_result = db.execute(
        update(Donation)
        .where(
            Donation.id == claim.donation_id,
            Donation.status == DonationStatus.available,
        )
        .values(status=DonationStatus.claimed)
    )
    if update_result.rowcount == 0:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This donation has already been claimed",
        )

    # Create claim with auto-generated 4-digit handoff PIN
    db_claim = Claim(
        donation_id=claim.donation_id,
        ngo_id=claim.ngo_id,
        volunteer_id=claim.volunteer_id,
        needs_volunteer=claim.needs_volunteer,
        handoff_pin=_generate_handoff_pin(),
        pin_verified=False,
        status=ClaimStatus.pending,
    )
    db.add(db_claim)
    db.commit()
    db.expire(donation)
    db.refresh(db_claim)

    claim_dict = {
        "id": db_claim.id,
        "donation_id": db_claim.donation_id,
        "ngo_id": db_claim.ngo_id,
        "volunteer_id": db_claim.volunteer_id,
        "needs_volunteer": db_claim.needs_volunteer,
        "handoff_pin": db_claim.handoff_pin if (db_claim.pin_verified or not db_claim.volunteer_id) else None,
        "has_handoff_pin": bool(db_claim.handoff_pin),
        "pin_verified": db_claim.pin_verified,
        "status": db_claim.status.value,
    }

    # Broadcast real-time claim notification
    await manager.broadcast_claim_status_change(
        claim_data=claim_dict,
        donor_id=donation.donor_id,
        ngo_id=db_claim.ngo_id,
        volunteer_id=db_claim.volunteer_id,
    )

    if db_claim.needs_volunteer:
        volunteer_claim_dict = {
            **claim_dict,
            "handoff_pin": db_claim.handoff_pin if db_claim.pin_verified else None,
        }
        await manager.broadcast_volunteer_request(volunteer_claim_dict)

    return _serialize_claim(
        db_claim,
        redact_unverified_pin=(current_user is not None and current_user.role == UserRole.volunteer),
    )


@router.get("/", response_model=list[ClaimResponse])
def list_claims(
    ngo_id: int | None = None,
    volunteer_id: int | None = None,
    donor_id: int | None = None,
    available_for_volunteer: bool = False,
    needs_volunteer: bool | None = None,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    """List claims, optionally filtered by NGO, volunteer, donor, or open delivery requests."""
    if current_user is not None:
        if available_for_volunteer and current_user.role != UserRole.volunteer:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only volunteers can browse open delivery requests",
            )
        if donor_id is not None and current_user.id != donor_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to view another donor's claims",
            )
        if ngo_id is not None and current_user.id != ngo_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to view another NGO's claims",
            )
        if volunteer_id is not None and current_user.id != volunteer_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to view another volunteer's claims",
            )

    query = db.query(Claim)
    if available_for_volunteer:
        query = query.filter(
            Claim.needs_volunteer.is_(True),
            Claim.volunteer_id.is_(None),
            Claim.status.notin_([ClaimStatus.cancelled, ClaimStatus.delivered, ClaimStatus.picked_up]),
        )
    else:
        if ngo_id is not None:
            query = query.filter(Claim.ngo_id == ngo_id)
        if volunteer_id is not None:
            query = query.filter(Claim.volunteer_id == volunteer_id)
        if donor_id is not None:
            query = query.join(Donation, Claim.donation_id == Donation.id).filter(
                Donation.donor_id == donor_id
            )
        if needs_volunteer is not None:
            query = query.filter(Claim.needs_volunteer == needs_volunteer)
        if (
            current_user is not None
            and ngo_id is None
            and volunteer_id is None
            and donor_id is None
        ):
            query = query.outerjoin(Donation, Claim.donation_id == Donation.id).filter(
                or_(
                    Claim.ngo_id == current_user.id,
                    Claim.volunteer_id == current_user.id,
                    Donation.donor_id == current_user.id,
                )
            )

    claims = query.order_by(Claim.id.desc()).all()

    if available_for_volunteer:
        now_utc = datetime.now(timezone.utc)
        claims = [
            c
            for c in claims
            if c.donation is not None
            and c.donation.status != DonationStatus.expired
            and not _is_expired(c.donation.expiry_time, now_utc)
        ]
        claims.sort(key=lambda c: _ensure_utc(c.donation.expiry_time))

    if current_user is None:
        return [
            _serialize_claim(c, redact_pin=True, redact_pii=True)
            for c in claims
        ]

    is_volunteer_view = (
        available_for_volunteer
        or volunteer_id is not None
        or current_user.role == UserRole.volunteer
    )
    return [
        _serialize_claim(c, redact_unverified_pin=is_volunteer_view)
        for c in claims
    ]


@router.post("/{claim_id}/request-volunteer", response_model=ClaimResponse)
async def request_volunteer_delivery(
    claim_id: int,
    needs_volunteer: bool = True,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    """NGO toggles volunteer delivery assistance for an active claim."""
    claim = db.query(Claim).filter(Claim.id == claim_id).first()
    if not claim:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Claim {claim_id} not found",
        )
    if current_user is not None and current_user.id != claim.ngo_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the claiming NGO can toggle volunteer delivery",
        )
    if claim.status in (ClaimStatus.picked_up, ClaimStatus.delivered, ClaimStatus.cancelled):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot modify volunteer delivery on a '{claim.status.value}' claim",
        )

    claim.needs_volunteer = needs_volunteer
    if (
        not needs_volunteer
        and claim.volunteer_id is None
        and claim.status in (ClaimStatus.pending, ClaimStatus.assigned)
    ):
        # Revert status if unassigned
        claim.status = ClaimStatus.pending

    db.commit()
    db.refresh(claim)

    claim_dict = {
        "id": claim.id,
        "donation_id": claim.donation_id,
        "ngo_id": claim.ngo_id,
        "volunteer_id": claim.volunteer_id,
        "needs_volunteer": claim.needs_volunteer,
        "has_handoff_pin": bool(claim.handoff_pin),
        "pin_verified": claim.pin_verified,
        "status": claim.status.value,
    }

    donation = db.query(Donation).filter(Donation.id == claim.donation_id).first()
    donor_id = donation.donor_id if donation else 0

    await manager.broadcast_claim_status_change(
        claim_data=claim_dict,
        donor_id=donor_id,
        ngo_id=claim.ngo_id,
        volunteer_id=claim.volunteer_id,
    )

    if needs_volunteer:
        volunteer_claim_dict = {
            **claim_dict,
            "handoff_pin": claim.handoff_pin if claim.pin_verified else None,
        }
        await manager.broadcast_volunteer_request(volunteer_claim_dict)

    return _serialize_claim(
        claim,
        redact_unverified_pin=(current_user is None or current_user.role == UserRole.volunteer),
    )


@router.post("/{claim_id}/accept", response_model=ClaimResponse)
async def accept_volunteer_delivery(
    claim_id: int,
    volunteer_id: int,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    """A volunteer accepts an open delivery request."""
    claim = db.query(Claim).filter(Claim.id == claim_id).first()
    if not claim:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Claim {claim_id} not found",
        )
    if current_user is not None and (
        current_user.role != UserRole.volunteer or current_user.id != volunteer_id
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the authenticated volunteer can accept this delivery",
        )
    if (
        claim.status in (ClaimStatus.cancelled, ClaimStatus.delivered, ClaimStatus.picked_up)
        or not claim.needs_volunteer
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This claim is not open for volunteer delivery",
        )
    if claim.volunteer_id is not None and claim.volunteer_id != volunteer_id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This delivery has already been accepted by another volunteer",
        )

    if claim.volunteer_id != volunteer_id:
        result = db.execute(
            update(Claim)
            .where(
                Claim.id == claim_id,
                Claim.volunteer_id.is_(None),
                Claim.needs_volunteer.is_(True),
                Claim.status == ClaimStatus.pending,
            )
            .values(
                volunteer_id=volunteer_id,
                needs_volunteer=True,
                status=ClaimStatus.assigned,
            )
        )
        if result.rowcount == 0:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This delivery has already been accepted by another volunteer",
            )
        db.commit()
        db.expire(claim)
        db.refresh(claim)

    donation = db.query(Donation).filter(Donation.id == claim.donation_id).first()
    donor_id = donation.donor_id if donation else 0

    claim_dict = {
        "id": claim.id,
        "donation_id": claim.donation_id,
        "ngo_id": claim.ngo_id,
        "volunteer_id": claim.volunteer_id,
        "needs_volunteer": claim.needs_volunteer,
        "has_handoff_pin": bool(claim.handoff_pin),
        "pin_verified": claim.pin_verified,
        "status": claim.status.value,
    }

    await manager.broadcast_claim_status_change(
        claim_data=claim_dict,
        donor_id=donor_id,
        ngo_id=claim.ngo_id,
        volunteer_id=claim.volunteer_id,
    )

    return _serialize_claim(
        claim,
        redact_unverified_pin=(current_user is None or current_user.role == UserRole.volunteer),
    )


@router.post("/{claim_id}/location", response_model=ClaimResponse)
async def update_volunteer_location(
    claim_id: int,
    location: VolunteerLocationUpdate,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    """Volunteer updates their live GPS location, streaming in real-time to the NGO."""
    claim = db.query(Claim).filter(Claim.id == claim_id).first()
    if not claim:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Claim {claim_id} not found",
        )
    if current_user is not None and current_user.id != claim.volunteer_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the assigned volunteer can update delivery location",
        )

    claim.volunteer_lat = location.lat
    claim.volunteer_lng = location.lng
    claim.volunteer_updated_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(claim)

    # Broadcast live GPS coordinates to NGO and volunteer
    await manager.broadcast_volunteer_location(
        claim_id=claim.id,
        ngo_id=claim.ngo_id,
        volunteer_id=claim.volunteer_id or 0,
        lat=location.lat,
        lng=location.lng,
        status=claim.status.value,
    )

    return _serialize_claim(
        claim,
        redact_unverified_pin=(current_user is None or current_user.role == UserRole.volunteer),
    )


@router.patch("/{claim_id}/status", response_model=ClaimResponse)
async def update_claim_status(
    claim_id: int,
    update: ClaimStatusUpdate,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    """Update a claim's status, optionally assign a volunteer, and broadcast in real-time."""
    claim = db.query(Claim).filter(Claim.id == claim_id).first()
    if not claim:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Claim {claim_id} not found",
        )

    donation = db.query(Donation).filter(Donation.id == claim.donation_id).first()
    if current_user is not None:
        allowed_user_ids = {claim.ngo_id, claim.volunteer_id, donation.donor_id if donation else None}
        if current_user.id not in allowed_user_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to update this claim's status",
            )

    if claim.status in (ClaimStatus.delivered, ClaimStatus.cancelled):
        has_other_mutations = any(
            [
                update.volunteer_id is not None,
                update.needs_volunteer is not None,
                update.delivery_photo is not None,
                update.handoff_pin is not None,
                update.verify_pin,
            ]
        )
        if (update.status is not None and update.status != claim.status) or has_other_mutations:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot modify claim in terminal status '{claim.status.value}'",
            )
        return _serialize_claim(
            claim,
            redact_unverified_pin=(current_user is None or current_user.role == UserRole.volunteer),
        )

    if update.status is not None:
        if (
            claim.status == ClaimStatus.picked_up
            and update.status in (ClaimStatus.pending, ClaimStatus.assigned)
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid backward transition from '{claim.status.value}' to '{update.status.value}'",
            )
        if update.status == ClaimStatus.picked_up and (
            update.verify_pin or update.handoff_pin is not None
        ):
            expected_pin = (claim.handoff_pin or "").strip()
            submitted_pin = (update.handoff_pin or "").strip()
            if expected_pin and submitted_pin != expected_pin:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Invalid 4-digit handoff PIN. Ask the donor for their pickup PIN.",
                )
            if expected_pin and submitted_pin == expected_pin:
                claim.pin_verified = True
        claim.status = update.status

    if update.volunteer_id is not None:
        claim.volunteer_id = update.volunteer_id

    if update.needs_volunteer is not None:
        claim.needs_volunteer = update.needs_volunteer

    if update.delivery_photo is not None:
        claim.delivery_photo = update.delivery_photo

    # Sync donation status with claim status
    if donation and update.status is not None:
        status_map = {
            ClaimStatus.picked_up: DonationStatus.picked_up,
            ClaimStatus.delivered: DonationStatus.delivered,
            ClaimStatus.cancelled: DonationStatus.available,
        }
        if update.status in status_map:
            donation.status = status_map[update.status]

    db.commit()
    db.refresh(claim)

    # Broadcast real-time claim status update to donor, ngo, and volunteer
    await manager.broadcast_claim_status_change(
        claim_data={
            "id": claim.id,
            "donation_id": claim.donation_id,
            "ngo_id": claim.ngo_id,
            "volunteer_id": claim.volunteer_id,
            "needs_volunteer": claim.needs_volunteer,
            "handoff_pin": claim.handoff_pin if (claim.pin_verified or not claim.volunteer_id) else None,
            "has_handoff_pin": bool(claim.handoff_pin),
            "pin_verified": claim.pin_verified,
            "status": claim.status.value,
            "delivery_photo": claim.delivery_photo,
        },
        donor_id=donation.donor_id if donation else 0,
        ngo_id=claim.ngo_id,
        volunteer_id=claim.volunteer_id,
    )

    return _serialize_claim(
        claim,
        redact_unverified_pin=(current_user is None or current_user.role == UserRole.volunteer),
    )

