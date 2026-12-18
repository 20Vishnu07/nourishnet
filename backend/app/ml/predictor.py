"""
Inference engine & recurring pattern detector for NourishNet Surplus Prediction.

Combines:
1. Trained scikit-learn surplus estimator with explicit cold-start handling.
2. Consecutive-week weekday pattern analysis (`detect_recurring_donor_patterns`)
   to identify regular donors (e.g., a donor contributing 100 Idli every Sunday
   for 2+ consecutive weeks) and surface proactive NGO & Donor suggestions.
"""

import math
import os
from collections import defaultdict
from datetime import datetime, timedelta, timezone

import joblib
import numpy as np
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.donation import Donation
from app.models.user import User, UserRole
from app.ml.train import MODEL_PATH, train_and_serialize_model

_model_cache = None

DAY_NAMES = (
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
)


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    earth_r = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(dlng / 2) ** 2
    )
    return earth_r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _compute_latest_weekly_streak(week_dates: list[datetime.date], ref_date: datetime.date) -> int:
    """Count consecutive weekly occurrences separated by 7 days, allowing current/last week recency."""
    unique_dates = sorted(set(week_dates))
    if not unique_dates:
        return 0

    # Walk backwards from the latest occurrence counting exact 7-day steps (or <= 1 day jitter around same weekday)
    streak = 1
    for i in range(len(unique_dates) - 1, 0, -1):
        delta_days = (unique_dates[i] - unique_dates[i - 1]).days
        if delta_days == 7:
            streak += 1
        else:
            break

    # Pattern stays active if latest occurrence happened within the past 14 days
    if (ref_date - unique_dates[-1]).days > 14:
        return 0
    return streak


def detect_recurring_donor_patterns(
    db: Session,
    *,
    donor_id: int | None = None,
    min_weeks: int = 2,
    reference_dt: datetime | None = None,
    lat: float | None = None,
    lng: float | None = None,
    radius_km: float | None = None,
    include_contact: bool = True,
) -> list[dict]:
    """Detect donors who donate the same food item on the same weekday across consecutive weeks."""
    now_utc = _ensure_utc(reference_dt) if reference_dt else datetime.now(timezone.utc)
    ref_date = now_utc.date()

    query = (
        db.query(Donation, User)
        .join(User, Donation.donor_id == User.id)
        .filter(User.role == UserRole.donor)
    )
    if donor_id is not None:
        query = query.filter(Donation.donor_id == donor_id)

    rows = query.order_by(Donation.created_at.asc()).all()
    if not rows:
        return []

    # Bucket by (donor_id, normalized_food_type, weekday)
    buckets: dict[tuple[int, str, int], list[tuple[Donation, User]]] = defaultdict(list)
    for donation, donor in rows:
        created = _ensure_utc(donation.created_at) if donation.created_at else now_utc
        norm_food = " ".join((donation.food_type or "").strip().lower().split())
        if not norm_food:
            continue
        buckets[(donor.id, norm_food, created.weekday())].append((donation, donor))

    insights: list[dict] = []
    for (b_donor_id, _norm_food, weekday), entries in buckets.items():
        dates = [_ensure_utc(d.created_at or now_utc).date() for d, _ in entries]
        streak = _compute_latest_weekly_streak(dates, ref_date)
        if streak < min_weeks:
            continue

        # Use the most recent consecutive streak weeks for fresh quantity/label averages
        sorted_entries = sorted(entries, key=lambda pair: _ensure_utc(pair[0].created_at or now_utc))
        streak_dates = set(sorted(set(dates))[-streak:])
        recent_entries = [
            pair
            for pair in sorted_entries
            if _ensure_utc(pair[0].created_at or now_utc).date() in streak_dates
        ]
        latest_donation, donor = recent_entries[-1]

        quantities = [float(d.quantity) for d, _ in recent_entries]
        avg_qty = round(sum(quantities) / len(quantities), 1)
        display_qty = int(avg_qty) if avg_qty.is_integer() else avg_qty

        # Check relative quantity consistency to score prediction confidence
        mean_q = max(0.1, sum(quantities) / len(quantities))
        spread = max(quantities) - min(quantities)
        cv_penalty = min(0.12, (spread / mean_q) * 0.1)
        confidence = round(min(0.97, max(0.65, 0.64 + 0.10 * min(streak, 3) - cv_penalty)), 2)

        donor_label = (donor.org_name or donor.name).strip()
        day_name = DAY_NAMES[weekday]
        days_until = (weekday - ref_date.weekday()) % 7
        next_date = ref_date + timedelta(days=days_until)
        is_today = days_until == 0
        is_upcoming_soon = days_until <= 2

        timing_phrase = (
            f"today ({day_name})"
            if is_today
            else f"this {day_name}"
            if days_until <= 6
            else f"on {day_name}"
        )

        distance_km = None
        if lat is not None and lng is not None:
            distance_km = round(
                _haversine_km(lat, lng, latest_donation.pickup_lat, latest_donation.pickup_lng),
                1,
            )
            if radius_km is not None and distance_km > radius_km:
                continue

        unit = latest_donation.unit
        food_label = latest_donation.food_type.strip()
        suggestion = (
            f"{donor_label} donated ~{display_qty} {unit} of {food_label} for "
            f"{streak} consecutive {day_name}s — likely donating {food_label} {timing_phrase}."
        )

        hours = [_ensure_utc(d.created_at or now_utc).hour for d, _ in recent_entries]
        typical_hour = round(sum(hours) / len(hours))

        insights.append(
            {
                "donor_id": b_donor_id,
                "donor_name": donor_label,
                "donor_phone": donor.phone if include_contact else None,
                "donor_address": donor.address if include_contact else None,
                "pickup_lat": latest_donation.pickup_lat if include_contact else round(latest_donation.pickup_lat, 3),
                "pickup_lng": latest_donation.pickup_lng if include_contact else round(latest_donation.pickup_lng, 3),
                "distance_km": distance_km,
                "food_type": food_label,
                "food_category": latest_donation.food_category,
                "dietary_type": latest_donation.dietary_type,
                "storage_type": latest_donation.storage_type,
                "typical_quantity": avg_qty,
                "unit": unit,
                "day_of_week": weekday,
                "day_name": day_name,
                "typical_hour": typical_hour,
                "consecutive_weeks": streak,
                "total_occurrences": len(entries),
                "confidence": confidence,
                "is_today": is_today,
                "is_upcoming_soon": is_upcoming_soon,
                "next_expected_date": next_date.isoformat(),
                "suggestion": suggestion,
            }
        )

    # Prioritize matches happening today / within 48h, then longest streak & highest confidence
    insights.sort(
        key=lambda item: (
            not item["is_today"],
            not item["is_upcoming_soon"],
            -item["consecutive_weeks"],
            -item["confidence"],
            item["distance_km"] if item["distance_km"] is not None else 9999.0,
        )
    )
    return insights


def get_model():
    """Load or train and cache the model artifact."""
    global _model_cache
    if _model_cache is not None:
        return _model_cache

    if not os.path.exists(MODEL_PATH):
        train_and_serialize_model()

    _model_cache = joblib.load(MODEL_PATH)
    return _model_cache


def predict_donor_surplus(
    donor_id: int,
    db: Session,
    target_datetime: datetime | None = None,
) -> dict:
    """
    Predict expected surplus food for a given donor.

    Cold-start policy:
    If the donor has no donation history in the database, returns the
    documented default baseline without throwing a 500 error.
    """
    bundle = get_model()
    model = bundle["model"]
    default_kg = bundle["cold_start_default_kg"]

    dt = target_datetime or datetime.now()
    day_of_week = dt.weekday()
    hour_of_day = dt.hour

    # Query donor's historical donation statistics
    history_stats = (
        db.query(
            func.count(Donation.id).label("total_count"),
            func.avg(Donation.quantity).label("avg_quantity"),
        )
        .filter(Donation.donor_id == donor_id)
        .first()
    )

    donation_count = history_stats.total_count if history_stats else 0
    avg_quantity = float(history_stats.avg_quantity) if history_stats and history_stats.avg_quantity else 0.0

    # Cold start case: no historical activity
    if donation_count == 0:
        return {
            "donor_id": donor_id,
            "predicted_surplus_kg": default_kg,
            "confidence": 0.45,
            "model_status": "cold_start_default",
            "historical_donations_count": 0,
            "target_time": dt.isoformat(),
            "algorithm": bundle["algorithm"],
            "message": (
                f"No previous donation history recorded for donor {donor_id}. "
                f"Returned default regional baseline surplus estimate ({default_kg} kg)."
            ),
            "recurring_patterns": [],
            "top_suggestion": None,
        }

    # Detect recurring consecutive-week patterns for this donor
    recurring_patterns = detect_recurring_donor_patterns(
        db,
        donor_id=donor_id,
        min_weeks=2,
        reference_dt=dt,
        include_contact=True,
    )
    top_suggestion = recurring_patterns[0]["suggestion"] if recurring_patterns else None

    # Trained prediction using historical pattern
    features = np.array([[float(donor_id % 10 or 1), float(day_of_week), float(hour_of_day), avg_quantity]])
    pred = model.predict(features)[0]
    predicted_kg = round(max(1.0, float(pred)), 2)

    confidence = min(0.95, 0.65 + (donation_count * 0.03))
    if recurring_patterns:
        confidence = max(confidence, recurring_patterns[0]["confidence"])

    return {
        "donor_id": donor_id,
        "predicted_surplus_kg": predicted_kg,
        "confidence": round(confidence, 2),
        "model_status": "trained_prediction",
        "historical_donations_count": donation_count,
        "historical_avg_kg": round(avg_quantity, 2),
        "target_time": dt.isoformat(),
        "algorithm": bundle["algorithm"],
        "message": (
            top_suggestion
            if top_suggestion
            else f"Successfully predicted expected surplus based on {donation_count} past donation(s) "
            f"and temporal signals (Day {day_of_week}, Hour {hour_of_day}:00)."
        ),
        "recurring_patterns": recurring_patterns,
        "top_suggestion": top_suggestion,
    }
