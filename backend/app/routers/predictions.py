"""
Predictions Router — ML food surplus forecasting and recurring donor insights endpoints.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.auth.dependencies import get_optional_current_user
from app.database import get_db
from app.models.user import User
from app.ml.predictor import detect_recurring_donor_patterns, predict_donor_surplus

router = APIRouter(prefix="/predictions", tags=["predictions"])


class RecurringPatternItem(BaseModel):
    donor_id: int
    donor_name: str
    donor_phone: str | None = None
    donor_address: str | None = None
    pickup_lat: float
    pickup_lng: float
    distance_km: float | None = None
    food_type: str
    food_category: str | None = None
    dietary_type: str | None = None
    storage_type: str | None = None
    typical_quantity: float
    unit: str
    day_of_week: int
    day_name: str
    typical_hour: int
    consecutive_weeks: int
    total_occurrences: int
    confidence: float
    is_today: bool
    is_upcoming_soon: bool
    next_expected_date: str
    suggestion: str


class PredictionResponse(BaseModel):
    donor_id: int
    predicted_surplus_kg: float
    confidence: float
    model_status: str
    historical_donations_count: int
    target_time: str
    algorithm: str
    message: str
    recurring_patterns: list[RecurringPatternItem] = []
    top_suggestion: str | None = None


@router.get("/recurring/insights", response_model=list[RecurringPatternItem])
def get_recurring_donor_insights(
    min_weeks: int = Query(default=2, ge=2, le=12),
    donor_id: int | None = None,
    lat: float | None = Query(default=None, ge=-90, le=90),
    lng: float | None = Query(default=None, ge=-180, le=180),
    radius_km: float | None = Query(default=None, gt=0, le=500),
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    """
    Identify donors with consecutive weekly donation patterns (e.g. 100 Idli every Sunday
    for 2+ weeks) so NGOs can proactively anticipate upcoming surplus.
    """
    return detect_recurring_donor_patterns(
        db,
        donor_id=donor_id,
        min_weeks=min_weeks,
        lat=lat,
        lng=lng,
        radius_km=radius_km,
        include_contact=(current_user is not None),
    )


@router.get("/{donor_id}", response_model=PredictionResponse)
def get_donor_surplus_prediction(
    donor_id: int,
    db: Session = Depends(get_db),
):
    """
    Predict surplus food quantity for a donor.

    Explicitly handles cold-start: if donor has no historical records,
    returns documented default expectation (15.0 kg) with status 'cold_start_default'
    without failing or throwing a 500.
    """
    donor = db.query(User).filter(User.id == donor_id).first()
    if not donor:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Donor with ID {donor_id} not found",
        )

    prediction = predict_donor_surplus(donor_id=donor_id, db=db)
    return prediction
