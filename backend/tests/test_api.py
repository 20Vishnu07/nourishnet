"""
Tests for NourishNet API endpoints.

Uses FastAPI TestClient with a separate in-memory SQLite database
so tests don't touch the real database.
"""

import pytest
from datetime import datetime, timedelta, timezone
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from main import app
from app.database import Base, get_db


# --- Test Database Setup ---

SQLALCHEMY_DATABASE_URL = "sqlite://"  # in-memory

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def override_get_db():
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()


app.dependency_overrides[get_db] = override_get_db


@pytest.fixture(autouse=True)
def setup_db(tmp_path, monkeypatch):
    """Create tables before each test and drop after."""
    import app.models  # noqa: F401

    from app.routers import auth as auth_router

    monkeypatch.setattr(auth_router, "BACKUP_FILE", tmp_path / "users_backup.json")
    Base.metadata.create_all(bind=engine)
    yield
    Base.metadata.drop_all(bind=engine)


client = TestClient(app)


# --- Helpers ---


def _create_user_and_get_token(
    phone: str = "+919876543210",
    role: str = "donor",
    name: str = "Test Donor",
) -> tuple[dict, str]:
    """Create a user via auth/verify and return (user_data, token)."""
    # In dev mode, id_token is used as firebase_uid
    response = client.post(
        "/auth/verify",
        json={
            "id_token": f"dev-token-{phone}",
            "name": name,
            "role": role,
            "language_pref": "en",
        },
    )
    assert response.status_code == 200
    data = response.json()
    return data["user"], data["access_token"]


def _auth_header(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


# --- Health Check ---


def test_health():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "healthy"}


# --- Auth ---


def test_auth_verify_creates_new_user():
    response = client.post(
        "/auth/verify",
        json={
            "id_token": "test-uid-123",
            "name": "Test User",
            "role": "donor",
        },
    )
    assert response.status_code == 200
    data = response.json()
    assert data["is_new_user"] is True
    assert data["user"]["name"] == "Test User"
    assert data["user"]["role"] == "donor"
    assert "access_token" in data


def test_auth_verify_returns_existing_user():
    # Create user
    client.post(
        "/auth/verify",
        json={"id_token": "uid-existing", "name": "First", "role": "donor"},
    )
    # Verify again with same token
    response = client.post(
        "/auth/verify",
        json={"id_token": "uid-existing"},
    )
    assert response.status_code == 200
    data = response.json()
    assert data["is_new_user"] is False
    assert data["user"]["name"] == "First"


def test_auth_verify_new_user_requires_name_and_role():
    response = client.post(
        "/auth/verify",
        json={"id_token": "new-user-no-role"},
    )
    assert response.status_code == 400
    assert "must provide name and role" in response.json()["detail"]


def test_firebase_verification_fails_closed_outside_development(monkeypatch):
    from app.auth import firebase

    monkeypatch.setattr(firebase, "_init_firebase", lambda: False)
    monkeypatch.setattr(firebase.settings, "app_env", "production")

    assert firebase.verify_firebase_token("not-a-real-token") is None
    assert firebase.verify_firebase_token("demo_ngo_test") is None


def test_invalid_firebase_token_fails_closed_in_production(monkeypatch):
    from firebase_admin import auth

    from app.auth import firebase

    def reject_token(_token):
        raise ValueError("invalid test token")

    monkeypatch.setattr(firebase, "_init_firebase", lambda: True)
    monkeypatch.setattr(firebase.settings, "app_env", "production")
    monkeypatch.setattr(auth, "verify_id_token", reject_token)

    assert firebase.verify_firebase_token("eyJ1aWQiOiJmb3JnZWQifQ.invalid") is None


def test_production_settings_reject_placeholder_jwt_secret():
    from pydantic import ValidationError

    from app.config import Settings

    with pytest.raises(ValidationError, match="SECRET_KEY"):
        Settings(_env_file=None, app_env="production")


def test_auth_register_and_login():
    # 1. Register new donor
    reg_res = client.post(
        "/auth/register",
        json={
            "email": "donor1@example.com",
            "password": "strongpassword123",
            "name": "Sunshine Bakery",
            "role": "donor",
            "phone": "+919876543210",
            "org_name": "Sunshine Cafe Pvt Ltd",
            "address": "12 Anna Nagar, Chennai",
        },
    )
    assert reg_res.status_code == 200
    data = reg_res.json()
    assert data["is_new_user"] is True
    assert data["user"]["email"] == "donor1@example.com"
    assert data["user"]["name"] == "Sunshine Bakery"
    assert data["user"]["org_name"] == "Sunshine Cafe Pvt Ltd"
    assert "access_token" in data

    # 2. Duplicate registration fails
    dup_res = client.post(
        "/auth/register",
        json={
            "email": "donor1@example.com",
            "password": "differentpass",
            "name": "Duplicate",
            "role": "donor",
        },
    )
    assert dup_res.status_code == 400
    assert "already registered" in dup_res.json()["detail"]

    # 3. Successful login with correct credentials
    login_res = client.post(
        "/auth/login",
        json={
            "email": "donor1@example.com",
            "password": "strongpassword123",
        },
    )
    assert login_res.status_code == 200
    login_data = login_res.json()
    assert login_data["user"]["name"] == "Sunshine Bakery"
    assert login_data["is_new_user"] is False

    # 4. Failed login with wrong password
    bad_res = client.post(
        "/auth/login",
        json={
            "email": "donor1@example.com",
            "password": "wrongpassword",
        },
    )
    assert bad_res.status_code == 401

    wrong_role_res = client.post(
        "/auth/login",
        json={
            "email": "donor1@example.com",
            "password": "strongpassword123",
            "role": "ngo",
        },
    )
    assert wrong_role_res.status_code == 403



def test_auth_me():
    _, token = _create_user_and_get_token()
    response = client.get("/auth/me", headers=_auth_header(token))
    assert response.status_code == 200
    assert response.json()["phone"].startswith("dev-")


def test_auth_me_invalid_token():
    response = client.get(
        "/auth/me",
        headers={"Authorization": "Bearer invalid-token"},
    )
    assert response.status_code == 401


def test_auth_update_profile_language_pref():
    user, token = _create_user_and_get_token("+919998887776", "donor", "Language Tester")
    assert user["language_pref"] == "en"

    # Update to Tamil
    res = client.patch(
        "/auth/me",
        json={"language_pref": "ta", "name": "மொழி சோதனையாளர்"},
        headers=_auth_header(token),
    )
    assert res.status_code == 200
    updated = res.json()
    assert updated["language_pref"] == "ta"
    assert updated["name"] == "மொழி சோதனையாளர்"

    # Confirm persistence
    get_res = client.get("/auth/me", headers=_auth_header(token))
    assert get_res.json()["language_pref"] == "ta"


# --- Donations CRUD ---


def _create_test_donation(token: str, donor_id: int, lat: float = 13.0827, lng: float = 80.2707):
    """Helper to create a donation."""
    expiry = (datetime.now() + timedelta(hours=6)).isoformat()
    response = client.post(
        f"/donations/?donor_id={donor_id}",
        json={
            "food_type": "Rice",
            "quantity": 10.0,
            "unit": "kg",
            "expiry_time": expiry,
            "pickup_lat": lat,
            "pickup_lng": lng,
        },
    )
    return response


def test_create_donation():
    user, token = _create_user_and_get_token()
    response = _create_test_donation(token, user["id"])
    assert response.status_code == 201
    data = response.json()
    assert data["food_type"] == "Rice"
    assert data["quantity"] == 10.0
    assert data["status"] == "available"
    assert data.get("image_url") is None


def test_create_donation_with_photo():
    user, token = _create_user_and_get_token()
    expiry = (datetime.utcnow() + timedelta(hours=6)).isoformat()
    mock_photo = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD..."
    response = client.post(
        f"/donations/?donor_id={user['id']}",
        json={
            "food_type": "Meals Tray Box",
            "quantity": 15.0,
            "unit": "packets",
            "expiry_time": expiry,
            "pickup_lat": 13.0827,
            "pickup_lng": 80.2707,
            "image_url": mock_photo,
        },
    )
    assert response.status_code == 201
    data = response.json()
    assert data["food_type"] == "Meals Tray Box"
    assert data["image_url"] == mock_photo


def test_list_donations():
    user, token = _create_user_and_get_token()
    _create_test_donation(token, user["id"])
    _create_test_donation(token, user["id"])

    response = client.get("/donations/")
    assert response.status_code == 200
    assert len(response.json()) == 2


def test_get_donation():
    user, token = _create_user_and_get_token()
    create_resp = _create_test_donation(token, user["id"])
    donation_id = create_resp.json()["id"]

    response = client.get(f"/donations/{donation_id}")
    assert response.status_code == 200
    assert response.json()["id"] == donation_id


def test_get_donation_not_found():
    response = client.get("/donations/9999")
    assert response.status_code == 404


def test_update_donation():
    user, token = _create_user_and_get_token()
    create_resp = _create_test_donation(token, user["id"])
    donation_id = create_resp.json()["id"]

    response = client.patch(
        f"/donations/{donation_id}",
        json={"food_type": "Biryani", "quantity": 5.0},
    )
    assert response.status_code == 200
    assert response.json()["food_type"] == "Biryani"
    assert response.json()["quantity"] == 5.0


def test_delete_donation():
    user, token = _create_user_and_get_token()
    create_resp = _create_test_donation(token, user["id"])
    donation_id = create_resp.json()["id"]

    response = client.delete(f"/donations/{donation_id}")
    assert response.status_code == 204

    response = client.get(f"/donations/{donation_id}")
    assert response.status_code == 404


def test_nearby_donations():
    user, token = _create_user_and_get_token()
    _create_test_donation(token, user["id"], lat=13.0827, lng=80.2707)
    _create_test_donation(token, user["id"], lat=28.6139, lng=77.2090)

    response = client.get("/donations/nearby?lat=13.08&lng=80.27&radius_km=50")
    assert response.status_code == 200
    nearby = response.json()
    assert len(nearby) == 1
    assert nearby[0]["pickup_lat"] == pytest.approx(13.0827, abs=0.01)


# --- Claims ---


def test_create_claim():
    donor, _ = _create_user_and_get_token("+911111111111", "donor", "Donor")
    ngo, _ = _create_user_and_get_token("+912222222222", "ngo", "NGO")
    donation = _create_test_donation("", donor["id"]).json()

    response = client.post(
        "/claims/",
        json={"donation_id": donation["id"], "ngo_id": ngo["id"]},
    )
    assert response.status_code == 201
    data = response.json()
    assert data["donation_id"] == donation["id"]
    assert data["ngo_id"] == ngo["id"]
    assert data["status"] == "pending"


def test_create_claim_donation_not_found():
    ngo, _ = _create_user_and_get_token("+912222222222", "ngo", "NGO")
    response = client.post(
        "/claims/",
        json={"donation_id": 9999, "ngo_id": ngo["id"]},
    )
    assert response.status_code == 404


def test_create_claim_duplicate():
    donor, _ = _create_user_and_get_token("+911111111111", "donor", "Donor")
    ngo, _ = _create_user_and_get_token("+912222222222", "ngo", "NGO")
    donation = _create_test_donation("", donor["id"]).json()

    first = client.post(
        "/claims/",
        json={"donation_id": donation["id"], "ngo_id": ngo["id"]},
    )
    assert first.status_code == 201

    response = client.post(
        "/claims/",
        json={"donation_id": donation["id"], "ngo_id": ngo["id"]},
    )
    assert response.status_code == 400
    assert "not available" in response.json()["detail"]


def test_update_claim_status():
    donor, _ = _create_user_and_get_token("+911111111111", "donor", "Donor")
    ngo, _ = _create_user_and_get_token("+912222222222", "ngo", "NGO")
    vol, _ = _create_user_and_get_token("+913333333333", "volunteer", "Vol")
    donation = _create_test_donation("", donor["id"]).json()
    claim = client.post(
        "/claims/",
        json={"donation_id": donation["id"], "ngo_id": ngo["id"]},
    ).json()

    response = client.patch(
        f"/claims/{claim['id']}/status",
        json={"status": "picked_up", "volunteer_id": vol["id"]},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "picked_up"
    assert response.json()["volunteer_id"] == vol["id"]

    donation_resp = client.get(f"/donations/{donation['id']}")
    assert donation_resp.json()["status"] == "picked_up"


def test_update_claim_status_delivered():
    donor, _ = _create_user_and_get_token("+911111111111", "donor", "Donor")
    ngo, _ = _create_user_and_get_token("+912222222222", "ngo", "NGO")
    donation = _create_test_donation("", donor["id"]).json()
    claim = client.post(
        "/claims/",
        json={"donation_id": donation["id"], "ngo_id": ngo["id"]},
    ).json()

    response = client.patch(
        f"/claims/{claim['id']}/status",
        json={"status": "delivered"},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "delivered"

    donation_resp = client.get(f"/donations/{donation['id']}")
    assert donation_resp.json()["status"] == "delivered"


# --- Real-Time WebSocket Tests ---


def test_websocket_unauthenticated_rejected():
    from starlette.websockets import WebSocketDisconnect
    # Connecting without a token must be rejected
    with pytest.raises(WebSocketDisconnect) as exc_info:
        with client.websocket_connect("/ws") as ws:
            ws.receive_text()
    assert exc_info.value.code == 1008


def test_websocket_donation_broadcast_to_ngo():
    ngo_user, ngo_token = _create_user_and_get_token("+919999999999", "ngo", "Live NGO")
    donor_user, donor_token = _create_user_and_get_token("+918888888888", "donor", "Live Donor")

    # NGO connects via WebSocket
    with client.websocket_connect(f"/ws?token={ngo_token}") as ws:
        # Donor posts a new donation via REST
        _create_test_donation(donor_token, donor_user["id"])

        # NGO WebSocket receives broadcast
        msg = ws.receive_json()
        assert msg["type"] == "NEW_DONATION"
        assert msg["donation"]["food_type"] == "Rice"
        assert msg["donation"]["donor_id"] == donor_user["id"]


def test_websocket_claim_broadcast_to_donor():
    donor_user, donor_token = _create_user_and_get_token("+918888888881", "donor", "Live Donor 2")
    ngo_user, _ = _create_user_and_get_token("+919999999991", "ngo", "Live NGO 2")
    donation = _create_test_donation(donor_token, donor_user["id"]).json()

    # Donor connects via WebSocket
    with client.websocket_connect(f"/ws?token={donor_token}") as donor_ws:
        # NGO claims the donation
        client.post(
            "/claims/",
            json={"donation_id": donation["id"], "ngo_id": ngo_user["id"]},
        )

        # Donor WebSocket receives the CLAIM_STATUS_UPDATED broadcast
        msg = donor_ws.receive_json()
        assert msg["type"] == "CLAIM_STATUS_UPDATED"
        assert msg["claim"]["donation_id"] == donation["id"]
        assert msg["claim"]["status"] == "pending"


# --- ML Surplus Prediction Tests ---


def test_prediction_donor_not_found():
    res = client.get("/predictions/99999")
    assert res.status_code == 404
    assert "not found" in res.json()["detail"].lower()


def test_prediction_cold_start_new_donor():
    # Register a new donor with 0 past donations
    donor_user, _ = _create_user_and_get_token("+917777777771", "donor", "Cold Start Donor")
    donor_id = donor_user["id"]

    res = client.get(f"/predictions/{donor_id}")
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["donor_id"] == donor_id
    assert data["model_status"] == "cold_start_default"
    assert data["predicted_surplus_kg"] == 15.0  # Documented default baseline
    assert data["historical_donations_count"] == 0
    assert "baseline" in data["message"].lower()


def test_prediction_trained_donor_with_history():
    donor_user, donor_token = _create_user_and_get_token("+917777777772", "donor", "Experienced Donor")
    donor_id = donor_user["id"]

    # Seed 2 donations for this donor
    _create_test_donation(donor_token, donor_id)
    _create_test_donation(donor_token, donor_id)

    res = client.get(f"/predictions/{donor_id}")
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["donor_id"] == donor_id
    assert data["model_status"] == "trained_prediction"
    assert data["historical_donations_count"] == 2
    assert data["predicted_surplus_kg"] > 0
    assert data["confidence"] >= 0.65


# --- Volunteer Coordination & Live GPS Tracking Tests ---


def test_register_multiple_users_without_phone():
    """Verify that multiple users registering without phone don't collide."""
    reg1 = client.post(
        "/auth/register",
        json={
            "email": "testvol1@example.com",
            "password": "password123",
            "name": "Volunteer One",
            "role": "volunteer",
        },
    )
    assert reg1.status_code == 200

    reg2 = client.post(
        "/auth/register",
        json={
            "email": "testvol2@example.com",
            "password": "password123",
            "name": "Volunteer Two",
            "role": "volunteer",
        },
    )
    assert reg2.status_code == 200


def test_volunteer_coordination_and_live_tracking():
    # 1. Setup donor, NGO, and volunteer
    donor, donor_token = _create_user_and_get_token("+911234567890", "donor", "Live Food Donor")
    ngo, ngo_token = _create_user_and_get_token("+911234567891", "ngo", "Community Shelter NGO")
    vol, vol_token = _create_user_and_get_token("+911234567892", "volunteer", "Speedy Volunteer")

    # 2. Donor posts a donation
    donation = _create_test_donation(donor_token, donor["id"]).json()

    # 3. NGO claims the donation with needs_volunteer=False initially
    claim_resp = client.post(
        "/claims/",
        json={"donation_id": donation["id"], "ngo_id": ngo["id"], "needs_volunteer": False},
    )
    assert claim_resp.status_code == 201
    claim = claim_resp.json()
    assert claim["needs_volunteer"] is False
    assert claim["volunteer_id"] is None

    # 4. NGO decides to request a volunteer for delivery
    req_resp = client.post(f"/claims/{claim['id']}/request-volunteer?needs_volunteer=true")
    assert req_resp.status_code == 200
    assert req_resp.json()["needs_volunteer"] is True

    # 5. Volunteer queries available deliveries
    avail_resp = client.get("/claims/?available_for_volunteer=true")
    assert avail_resp.status_code == 200
    avail_claims = avail_resp.json()
    assert any(c["id"] == claim["id"] for c in avail_claims)

    # 6. Volunteer accepts the delivery
    accept_resp = client.post(f"/claims/{claim['id']}/accept?volunteer_id={vol['id']}")
    assert accept_resp.status_code == 200
    accepted = accept_resp.json()
    assert accepted["volunteer_id"] == vol["id"]
    assert accepted["status"] == "assigned"

    # Claim should no longer be in available list
    avail_after = client.get("/claims/?available_for_volunteer=true").json()
    assert not any(c["id"] == claim["id"] for c in avail_after)

    # 7. Volunteer streams live GPS location
    loc_resp = client.post(
        f"/claims/{claim['id']}/location",
        json={"lat": 13.0850, "lng": 80.2720},
    )
    assert loc_resp.status_code == 200
    loc_data = loc_resp.json()
    assert loc_data["volunteer_lat"] == pytest.approx(13.0850, abs=0.001)
    assert loc_data["volunteer_lng"] == pytest.approx(80.2720, abs=0.001)
    assert loc_data["volunteer_updated_at"] is not None

    # 8. Volunteer marks picked up and attaches delivery photo
    mock_photo = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP"
    pickup_resp = client.patch(
        f"/claims/{claim['id']}/status",
        json={"status": "picked_up", "delivery_photo": mock_photo},
    )
    assert pickup_resp.status_code == 200
    pickup_data = pickup_resp.json()
    assert pickup_data["status"] == "picked_up"
    assert pickup_data["delivery_photo"] == mock_photo

    # 9. Volunteer marks delivered
    delivered_resp = client.patch(
        f"/claims/{claim['id']}/status",
        json={"status": "delivered"},
    )
    assert delivered_resp.status_code == 200
    assert delivered_resp.json()["status"] == "delivered"


def test_detect_location_endpoint():
    res = client.get("/auth/detect-location")
    assert res.status_code == 200
    data = res.json()
    assert "lat" in data
    assert "lng" in data
    assert isinstance(data["lat"], float)
    assert isinstance(data["lng"], float)
    assert "city" in data


def test_public_preview_and_stats_hide_pii():
    donor, _ = _create_user_and_get_token("+919999988888", "donor", "Private Kitchen")
    _create_user_and_get_token("+919999977777", "ngo", "City Shelter")

    future_expiry = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()
    create_res = client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "Veg Biryani",
            "food_category": "Cooked",
            "dietary_type": "Veg",
            "storage_type": "Hot",
            "hygiene_confirmed": True,
            "quantity": 30,
            "unit": "plates",
            "expiry_time": future_expiry,
            "pickup_lat": 13.0827,
            "pickup_lng": 80.2707,
        },
    )
    assert create_res.status_code == 201
    created = create_res.json()
    assert created["food_category"] == "Cooked"
    assert created["dietary_type"] == "Veg"
    assert created["storage_type"] == "Hot"
    assert created["hygiene_confirmed"] is True

    preview_res = client.get("/donations/public-preview")
    assert preview_res.status_code == 200
    pins = preview_res.json()
    assert len(pins) == 1
    pin = pins[0]
    assert pin["food_type"] == "Veg Biryani"
    assert pin["food_category"] == "Cooked"
    assert "donor" not in pin
    assert "donor_id" not in pin
    assert "phone" not in pin

    stats_res = client.get("/donations/public-stats")
    assert stats_res.status_code == 200
    stats = stats_res.json()
    assert stats["available_now"] == 1
    assert stats["active_ngos"] >= 1
    assert stats["partner_kitchens"] >= 1
    assert stats["total_donations"] >= 1


def test_handoff_pin_generation_and_verification():
    donor, donor_token = _create_user_and_get_token("+919000100001", "donor", "PIN Donor")
    ngo, ngo_token = _create_user_and_get_token("+919000100002", "ngo", "PIN NGO")
    vol, vol_token = _create_user_and_get_token("+919000100003", "volunteer", "PIN Vol")

    future_expiry = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()
    donation = client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "Idli & Sambar",
            "quantity": 25,
            "unit": "plates",
            "expiry_time": future_expiry,
            "pickup_lat": 13.0827,
            "pickup_lng": 80.2707,
        },
        headers=_auth_header(donor_token),
    ).json()

    claim_res = client.post(
        "/claims/",
        json={"donation_id": donation["id"], "ngo_id": ngo["id"], "needs_volunteer": True},
        headers=_auth_header(ngo_token),
    )
    assert claim_res.status_code == 201
    claim = claim_res.json()
    pin = claim["handoff_pin"]
    assert pin is not None
    assert len(pin) == 4
    assert pin.isdigit()
    assert claim["has_handoff_pin"] is True
    assert claim["pin_verified"] is False

    # Authenticated donor sees PIN
    donor_claims = client.get(
        f"/claims/?donor_id={donor['id']}",
        headers=_auth_header(donor_token),
    ).json()
    assert any(c["id"] == claim["id"] and c["handoff_pin"] == pin for c in donor_claims)

    # Unauthenticated request redacts handoff_pin and user PII
    unauth_claims_res = client.get(f"/claims/?donor_id={donor['id']}")
    assert unauth_claims_res.status_code == 200
    unauth_claims = unauth_claims_res.json()
    assert len(unauth_claims) == 1
    assert unauth_claims[0]["handoff_pin"] is None
    assert unauth_claims[0]["has_handoff_pin"] is True
    assert unauth_claims[0]["ngo"]["phone"] is None
    assert unauth_claims[0]["ngo"]["email"] is None
    assert unauth_claims[0]["ngo"]["firebase_uid"] is None
    assert unauth_claims[0]["ngo"]["address"] is None
    assert unauth_claims[0]["donation"]["donor"]["phone"] is None

    # Authenticated cross-user access is forbidden
    cross_res = client.get(
        f"/claims/?donor_id={donor['id']}",
        headers=_auth_header(ngo_token),
    )
    assert cross_res.status_code == 403

    # Volunteer views expose has_handoff_pin=True while redacting handoff_pin before verification
    vol_avail = client.get(
        "/claims/?available_for_volunteer=true",
        headers=_auth_header(vol_token),
    ).json()
    vol_avail_claim = next(c for c in vol_avail if c["id"] == claim["id"])
    assert vol_avail_claim["has_handoff_pin"] is True
    assert vol_avail_claim["handoff_pin"] is None

    vol_accept = client.post(
        f"/claims/{claim['id']}/accept?volunteer_id={vol['id']}",
        headers=_auth_header(vol_token),
    )
    assert vol_accept.status_code == 200
    assert vol_accept.json()["has_handoff_pin"] is True
    assert vol_accept.json()["handoff_pin"] is None

    vol_claims = client.get(
        f"/claims/?volunteer_id={vol['id']}",
        headers=_auth_header(vol_token),
    ).json()
    vol_claim = next(c for c in vol_claims if c["id"] == claim["id"])
    assert vol_claim["has_handoff_pin"] is True
    assert vol_claim["handoff_pin"] is None

    wrong_pin = "0000" if pin != "0000" else "9999"
    bad_res = client.patch(
        f"/claims/{claim['id']}/status",
        json={"status": "picked_up", "handoff_pin": wrong_pin, "verify_pin": True},
        headers=_auth_header(vol_token),
    )
    assert bad_res.status_code == 400

    # Whitespace-trimmed matching PIN succeeds
    good_res = client.patch(
        f"/claims/{claim['id']}/status",
        json={"status": "picked_up", "handoff_pin": f" {pin} ", "verify_pin": True},
        headers=_auth_header(vol_token),
    )
    assert good_res.status_code == 200
    assert good_res.json()["status"] == "picked_up"
    assert good_res.json()["pin_verified"] is True


def test_urgency_sorting_and_expired_filtering():
    donor, _ = _create_user_and_get_token("+919000200001", "donor", "Urg Donor")

    past_expiry = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    later_expiry = (datetime.now(timezone.utc) + timedelta(hours=5)).isoformat()
    sooner_expiry = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()

    client.post(
        f"/donations/?donor_id={donor['id']}",
        json={"food_type": "Stale Bread", "quantity": 5, "unit": "kg", "expiry_time": past_expiry, "pickup_lat": 13.08, "pickup_lng": 80.27},
    )
    client.post(
        f"/donations/?donor_id={donor['id']}",
        json={"food_type": "Later Curries", "quantity": 10, "unit": "plates", "expiry_time": later_expiry, "pickup_lat": 13.08, "pickup_lng": 80.27},
    )
    client.post(
        f"/donations/?donor_id={donor['id']}",
        json={"food_type": "Urgent Meals", "quantity": 15, "unit": "plates", "expiry_time": sooner_expiry, "pickup_lat": 13.08, "pickup_lng": 80.27},
    )

    res = client.get("/donations/?status=available&urgency_sort=true&exclude_expired=true")
    assert res.status_code == 200
    items = res.json()
    names = [d["food_type"] for d in items]
    assert "Stale Bread" not in names
    assert names[0] == "Urgent Meals"
    assert names[1] == "Later Curries"


def test_public_stats_empty_db_and_public_preview_rounding_and_expiry():
    empty_stats = client.get("/donations/public-stats")
    assert empty_stats.status_code == 200
    assert empty_stats.json() == {
        "meals_rescued": 0,
        "kg_saved": 0,
        "available_now": 0,
        "active_ngos": 0,
        "active_volunteers": 0,
        "partner_kitchens": 0,
        "total_donations": 0,
    }

    donor, donor_token = _create_user_and_get_token("+919000300001", "donor", "Rounding Donor")
    past_expiry = (datetime.now(timezone.utc) - timedelta(minutes=30)).isoformat()
    future_expiry = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()

    client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "Expired Item",
            "quantity": 10,
            "unit": "meals",
            "expiry_time": past_expiry,
            "pickup_lat": 13.082745,
            "pickup_lng": 80.270789,
        },
        headers=_auth_header(donor_token),
    )
    client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "Live Rounded Item",
            "quantity": 20,
            "unit": "meals",
            "expiry_time": future_expiry,
            "pickup_lat": 13.082745,
            "pickup_lng": 80.270789,
        },
        headers=_auth_header(donor_token),
    )

    preview = client.get("/donations/public-preview")
    assert preview.status_code == 200
    pins = preview.json()
    assert [p["food_type"] for p in pins] == ["Live Rounded Item"]
    assert pins[0]["pickup_lat"] == round(13.082745, 3)
    assert pins[0]["pickup_lng"] == round(80.270789, 3)


def test_patch_claim_status_pin_verification_edge_cases():
    donor, donor_token = _create_user_and_get_token("+919000400001", "donor", "Edge Donor")
    ngo, ngo_token = _create_user_and_get_token("+919000400002", "ngo", "Edge NGO")
    future_expiry = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()

    d1 = client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "Meals Batch 1",
            "quantity": 10,
            "unit": "meals",
            "expiry_time": future_expiry,
            "pickup_lat": 13.08,
            "pickup_lng": 80.27,
        },
        headers=_auth_header(donor_token),
    ).json()
    c1 = client.post(
        "/claims/",
        json={"donation_id": d1["id"], "ngo_id": ngo["id"], "needs_volunteer": False},
        headers=_auth_header(ngo_token),
    ).json()

    # verify_pin=True with omitted or empty handoff_pin fails with 400
    omitted_res = client.patch(
        f"/claims/{c1['id']}/status",
        json={"status": "picked_up", "verify_pin": True},
        headers=_auth_header(ngo_token),
    )
    assert omitted_res.status_code == 400

    empty_res = client.patch(
        f"/claims/{c1['id']}/status",
        json={"status": "picked_up", "handoff_pin": "   ", "verify_pin": True},
        headers=_auth_header(ngo_token),
    )
    assert empty_res.status_code == 400

    # Trimmed valid PIN succeeds with pin_verified=True
    valid_res = client.patch(
        f"/claims/{c1['id']}/status",
        json={"status": "picked_up", "handoff_pin": f"  {c1['handoff_pin']}  ", "verify_pin": True},
        headers=_auth_header(ngo_token),
    )
    assert valid_res.status_code == 200
    assert valid_res.json()["pin_verified"] is True

    # Backward compatibility: omitted PIN + verify_pin=False succeeds
    d2 = client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "Meals Batch 2",
            "quantity": 12,
            "unit": "meals",
            "expiry_time": future_expiry,
            "pickup_lat": 13.08,
            "pickup_lng": 80.27,
        },
        headers=_auth_header(donor_token),
    ).json()
    c2 = client.post(
        "/claims/",
        json={"donation_id": d2["id"], "ngo_id": ngo["id"], "needs_volunteer": False},
        headers=_auth_header(ngo_token),
    ).json()

    legacy_res = client.patch(
        f"/claims/{c2['id']}/status",
        json={"status": "picked_up"},
        headers=_auth_header(ngo_token),
    )
    assert legacy_res.status_code == 200
    assert legacy_res.json()["status"] == "picked_up"
    assert legacy_res.json()["pin_verified"] is False


def test_claims_concurrency_and_state_transition_guards():
    donor, donor_token = _create_user_and_get_token("+919000500001", "donor", "Guard Donor")
    ngo, ngo_token = _create_user_and_get_token("+919000500002", "ngo", "Guard NGO")
    vol1, vol1_token = _create_user_and_get_token("+919000500003", "volunteer", "Guard Vol 1")
    vol2, vol2_token = _create_user_and_get_token("+919000500004", "volunteer", "Guard Vol 2")

    past_expiry = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    future_expiry = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()

    expired_donation = client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "Expired Curry",
            "quantity": 5,
            "unit": "kg",
            "expiry_time": past_expiry,
            "pickup_lat": 13.08,
            "pickup_lng": 80.27,
        },
        headers=_auth_header(donor_token),
    ).json()
    exp_claim_res = client.post(
        "/claims/",
        json={"donation_id": expired_donation["id"], "ngo_id": ngo["id"]},
        headers=_auth_header(ngo_token),
    )
    assert exp_claim_res.status_code == 400

    # Claim with needs_volunteer=False cannot be accepted by a volunteer
    d_self = client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "Self Pickup Soup",
            "quantity": 10,
            "unit": "liters",
            "expiry_time": future_expiry,
            "pickup_lat": 13.08,
            "pickup_lng": 80.27,
        },
        headers=_auth_header(donor_token),
    ).json()
    c_self = client.post(
        "/claims/",
        json={"donation_id": d_self["id"], "ngo_id": ngo["id"], "needs_volunteer": False},
        headers=_auth_header(ngo_token),
    ).json()
    assert (
        client.post(
            f"/claims/{c_self['id']}/accept?volunteer_id={vol1['id']}",
            headers=_auth_header(vol1_token),
        ).status_code
        == 400
    )

    # Cancelled claim cannot be accepted or have volunteer requested
    assert (
        client.patch(
            f"/claims/{c_self['id']}/status",
            json={"status": "cancelled"},
            headers=_auth_header(ngo_token),
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/claims/{c_self['id']}/accept?volunteer_id={vol1['id']}",
            headers=_auth_header(vol1_token),
        ).status_code
        == 400
    )
    assert (
        client.post(
            f"/claims/{c_self['id']}/request-volunteer?needs_volunteer=true",
            headers=_auth_header(ngo_token),
        ).status_code
        == 400
    )
    assert (
        client.patch(
            f"/claims/{c_self['id']}/status",
            json={"status": "delivered"},
            headers=_auth_header(ngo_token),
        ).status_code
        == 400
    )
    assert (
        client.patch(
            f"/claims/{c_self['id']}/status",
            json={"needs_volunteer": True},
            headers=_auth_header(ngo_token),
        ).status_code
        == 400
    )

    # Volunteer claim: duplicate accept -> 409, backward transition -> 400, terminal delivered -> 400
    d_vol = client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "Volunteer Rice",
            "quantity": 25,
            "unit": "meals",
            "expiry_time": future_expiry,
            "pickup_lat": 13.08,
            "pickup_lng": 80.27,
        },
        headers=_auth_header(donor_token),
    ).json()
    c_vol = client.post(
        "/claims/",
        json={"donation_id": d_vol["id"], "ngo_id": ngo["id"], "needs_volunteer": True},
        headers=_auth_header(ngo_token),
    ).json()

    assert (
        client.post(
            f"/claims/{c_vol['id']}/accept?volunteer_id={vol1['id']}",
            headers=_auth_header(vol1_token),
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/claims/{c_vol['id']}/accept?volunteer_id={vol2['id']}",
            headers=_auth_header(vol2_token),
        ).status_code
        == 409
    )

    # Pick up -> cannot request volunteer or revert backward -> deliver -> cannot transition or accept
    assert (
        client.patch(
            f"/claims/{c_vol['id']}/status",
            json={"status": "picked_up"},
            headers=_auth_header(vol1_token),
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/claims/{c_vol['id']}/request-volunteer?needs_volunteer=false",
            headers=_auth_header(ngo_token),
        ).status_code
        == 400
    )
    assert (
        client.patch(
            f"/claims/{c_vol['id']}/status",
            json={"status": "pending"},
            headers=_auth_header(vol1_token),
        ).status_code
        == 400
    )
    assert (
        client.patch(
            f"/claims/{c_vol['id']}/status",
            json={"status": "delivered"},
            headers=_auth_header(vol1_token),
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/claims/{c_vol['id']}/request-volunteer?needs_volunteer=true",
            headers=_auth_header(ngo_token),
        ).status_code
        == 400
    )
    assert (
        client.patch(
            f"/claims/{c_vol['id']}/status",
            json={"status": "cancelled"},
            headers=_auth_header(ngo_token),
        ).status_code
        == 400
    )
    assert (
        client.patch(
            f"/claims/{c_vol['id']}/status",
            json={"needs_volunteer": True, "delivery_photo": "data:image/jpeg;base64,after"},
            headers=_auth_header(ngo_token),
        ).status_code
        == 400
    )
    assert (
        client.post(
            f"/claims/{c_vol['id']}/accept?volunteer_id={vol1['id']}",
            headers=_auth_header(vol1_token),
        ).status_code
        == 400
    )


def test_available_for_volunteer_excludes_expired_and_sorts_by_urgency():
    from app.models.donation import Donation

    donor, donor_token = _create_user_and_get_token("+919000600001", "donor", "VolFeed Donor")
    ngo, ngo_token = _create_user_and_get_token("+919000600002", "ngo", "VolFeed NGO")
    _, vol_token = _create_user_and_get_token("+919000600003", "volunteer", "VolFeed Vol")

    soon_exp = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
    later_exp = (datetime.now(timezone.utc) + timedelta(hours=4)).isoformat()
    will_expire = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()

    d_later = client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "Later Delivery",
            "quantity": 10,
            "unit": "meals",
            "expiry_time": later_exp,
            "pickup_lat": 13.08,
            "pickup_lng": 80.27,
        },
        headers=_auth_header(donor_token),
    ).json()
    d_soon = client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "Urgent Delivery",
            "quantity": 10,
            "unit": "meals",
            "expiry_time": soon_exp,
            "pickup_lat": 13.08,
            "pickup_lng": 80.27,
        },
        headers=_auth_header(donor_token),
    ).json()
    d_exp = client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "Expired After Claim",
            "quantity": 10,
            "unit": "meals",
            "expiry_time": will_expire,
            "pickup_lat": 13.08,
            "pickup_lng": 80.27,
        },
        headers=_auth_header(donor_token),
    ).json()

    c_later = client.post(
        "/claims/",
        json={"donation_id": d_later["id"], "ngo_id": ngo["id"], "needs_volunteer": True},
        headers=_auth_header(ngo_token),
    ).json()
    c_soon = client.post(
        "/claims/",
        json={"donation_id": d_soon["id"], "ngo_id": ngo["id"], "needs_volunteer": True},
        headers=_auth_header(ngo_token),
    ).json()
    c_exp = client.post(
        "/claims/",
        json={"donation_id": d_exp["id"], "ngo_id": ngo["id"], "needs_volunteer": True},
        headers=_auth_header(ngo_token),
    ).json()

    # Backdate d_exp expiry_time in DB to simulate a claimed listing whose expiry passed
    db = TestingSessionLocal()
    try:
        row = db.query(Donation).filter(Donation.id == d_exp["id"]).first()
        row.expiry_time = (datetime.now(timezone.utc) - timedelta(minutes=15)).replace(tzinfo=None)
        db.commit()
    finally:
        db.close()

    res = client.get(
        "/claims/?available_for_volunteer=true",
        headers=_auth_header(vol_token),
    )
    assert res.status_code == 200
    ids = [c["id"] for c in res.json()]
    assert c_exp["id"] not in ids
    assert ids == [c_soon["id"], c_later["id"]]


def test_donations_pagination_with_expired_rows_and_timezone_normalization():
    donor, donor_token = _create_user_and_get_token("+919000700001", "donor", "TZ Donor")

    past1 = (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat()
    past2 = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
    ist = timezone(timedelta(hours=5, minutes=30))
    # +05:30 timestamp equivalent to UTC now + 90 minutes (sooner than UTC now + 3h)
    ist_sooner = (datetime.now(ist) + timedelta(minutes=90)).isoformat()
    utc_later = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()

    for idx, exp in enumerate([past1, past2]):
        client.post(
            f"/donations/?donor_id={donor['id']}",
            json={
                "food_type": f"Expired {idx}",
                "quantity": 5,
                "unit": "kg",
                "expiry_time": exp,
                "pickup_lat": 13.08,
                "pickup_lng": 80.27,
            },
            headers=_auth_header(donor_token),
        )

    client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "UTC Later",
            "quantity": 8,
            "unit": "kg",
            "expiry_time": utc_later,
            "pickup_lat": 13.08,
            "pickup_lng": 80.27,
        },
        headers=_auth_header(donor_token),
    )
    client.post(
        f"/donations/?donor_id={donor['id']}",
        json={
            "food_type": "IST Sooner",
            "quantity": 8,
            "unit": "kg",
            "expiry_time": ist_sooner,
            "pickup_lat": 13.08,
            "pickup_lng": 80.27,
        },
        headers=_auth_header(donor_token),
    )

    res = client.get("/donations/?status=available&urgency_sort=true&exclude_expired=true&limit=2")
    assert res.status_code == 200
    items = res.json()
    assert [d["food_type"] for d in items] == ["IST Sooner", "UTC Later"]


def test_whatsapp_service_normalization_and_dispatch(monkeypatch):
    import asyncio
    import httpx
    from app.services import whatsapp

    assert whatsapp._normalize_whatsapp_digits("9876543210") == "919876543210"
    assert whatsapp._normalize_whatsapp_digits("09876543210") == "919876543210"
    assert whatsapp._normalize_whatsapp_digits("+91 98765-43210") == "919876543210"
    assert whatsapp._normalize_whatsapp_digits("12345") is None
    assert whatsapp._normalize_whatsapp_digits(None) is None

    # Unconfigured no-op
    monkeypatch.delenv("WHATSAPP_CLOUD_TOKEN", raising=False)
    monkeypatch.delenv("WHATSAPP_PHONE_NUMBER_ID", raising=False)
    assert whatsapp.is_whatsapp_cloud_configured() is False
    assert asyncio.run(whatsapp.send_whatsapp_text_message("09876543210", "hello")) is False
    assert (
        asyncio.run(
            whatsapp.notify_ngos_new_donation(["09876543210"], "Rice", 10, "kg", 13.08, 80.27)
        )
        == 0
    )

    # Configured mocked Graph API: 200 success vs 4xx failure
    monkeypatch.setenv("WHATSAPP_CLOUD_TOKEN", "test-wa-token")
    monkeypatch.setenv("WHATSAPP_PHONE_NUMBER_ID", "123456789")
    assert whatsapp.is_whatsapp_cloud_configured() is True

    calls = []

    class FakeResponse:
        def __init__(self, status_code: int, text: str = ""):
            self.status_code = status_code
            self.text = text

    class FakeAsyncClient:
        def __init__(self, status_to_return: int):
            self._status = status_to_return

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return False

        async def post(self, url, json=None, headers=None):
            calls.append((url, json, headers))
            return FakeResponse(self._status, "error" if self._status >= 400 else "ok")

    monkeypatch.setattr(httpx, "AsyncClient", lambda timeout=8.0: FakeAsyncClient(200))
    sent = asyncio.run(
        whatsapp.notify_ngos_new_donation(
            ["09876543210", "bad"], "Veg Meals", 25, "plates", 13.08, 80.27, "Veg"
        )
    )
    assert sent == 1
    assert calls[0][1]["to"] == "919876543210"
    assert "graph.facebook.com" in calls[0][0]

    monkeypatch.setattr(httpx, "AsyncClient", lambda timeout=8.0: FakeAsyncClient(400))
    assert asyncio.run(whatsapp.send_whatsapp_text_message("9876543210", "hello")) is False


def test_run_db_migration_idempotency(tmp_path, monkeypatch):
    import main

    mig_engine = create_engine(
        f"sqlite:///{tmp_path / 'migration_idempotency.db'}",
        connect_args={"check_same_thread": False},
    )
    monkeypatch.setattr(main, "engine", mig_engine)
    try:
        main.run_db_migration()
        main.run_db_migration()
    finally:
        mig_engine.dispose()


def test_recurring_donor_three_consecutive_sundays_saravanabhavan():
    from app.models.donation import Donation
    from app.models.user import User

    donor, _ = _create_user_and_get_token("+919840012345", "donor", "Saravana Bhavan")
    _, ngo_token = _create_user_and_get_token("+919840099999", "ngo", "Annai Shelter")

    now_utc = datetime.now(timezone.utc).replace(hour=9, minute=30, second=0, microsecond=0)
    days_since_sunday = (now_utc.weekday() - 6) % 7
    latest_sunday = now_utc - timedelta(days=days_since_sunday)
    sunday_dates = [
        latest_sunday - timedelta(days=14),
        latest_sunday - timedelta(days=7),
        latest_sunday,
    ]

    db = TestingSessionLocal()
    try:
        db_user = db.query(User).filter(User.id == donor["id"]).first()
        db_user.org_name = "Saravana Bhavan"
        db_user.phone = "+919840012345"
        db_user.address = "Anna Nagar, Chennai"
        for dt in sunday_dates:
            db.add(
                Donation(
                    donor_id=donor["id"],
                    food_type="Idli",
                    food_category="Cooked",
                    dietary_type="Veg",
                    storage_type="Hot",
                    hygiene_confirmed=True,
                    quantity=100.0,
                    unit="plates",
                    expiry_time=dt + timedelta(hours=3),
                    pickup_lat=13.0850,
                    pickup_lng=80.2100,
                    created_at=dt,
                )
            )
        db.commit()
    finally:
        db.close()

    auth_res = client.get(
        "/predictions/recurring/insights?min_weeks=2&lat=13.0827&lng=80.2707",
        headers=_auth_header(ngo_token),
    )
    assert auth_res.status_code == 200
    items = auth_res.json()
    assert len(items) == 1
    insight = items[0]
    assert insight["donor_name"] == "Saravana Bhavan"
    assert insight["donor_phone"] == "+919840012345"
    assert insight["food_type"] == "Idli"
    assert insight["typical_quantity"] == pytest.approx(100.0)
    assert insight["unit"] == "plates"
    assert insight["day_name"] == "Sunday"
    assert insight["consecutive_weeks"] == 3
    assert insight["total_occurrences"] == 3
    assert "Saravana Bhavan" in insight["suggestion"]
    assert "Idli" in insight["suggestion"]
    assert "3 consecutive Sundays" in insight["suggestion"]

    anon_res = client.get("/predictions/recurring/insights?min_weeks=2")
    assert anon_res.status_code == 200
    anon_item = anon_res.json()[0]
    assert anon_item["donor_phone"] is None
    assert anon_item["donor_address"] is None

    pred_res = client.get(f"/predictions/{donor['id']}")
    assert pred_res.status_code == 200
    pred_data = pred_res.json()
    assert len(pred_data["recurring_patterns"]) == 1
    assert pred_data["recurring_patterns"][0]["consecutive_weeks"] == 3
    assert "Saravana Bhavan" in (pred_data["top_suggestion"] or "")


def test_recurring_donor_two_week_threshold_and_non_consecutive_exclusion():
    from app.models.donation import Donation

    donor_2w, _ = _create_user_and_get_token("+919840022222", "donor", "Two Week Kitchen")
    donor_gap, _ = _create_user_and_get_token("+919840033333", "donor", "Skipped Week Kitchen")

    now_utc = datetime.now(timezone.utc).replace(hour=10, minute=0, second=0, microsecond=0)
    days_since_sunday = (now_utc.weekday() - 6) % 7
    latest_sunday = now_utc - timedelta(days=days_since_sunday)

    db = TestingSessionLocal()
    try:
        for dt in (latest_sunday - timedelta(days=7), latest_sunday):
            db.add(
                Donation(
                    donor_id=donor_2w["id"],
                    food_type="Pongal",
                    quantity=60.0,
                    unit="plates",
                    expiry_time=dt + timedelta(hours=3),
                    pickup_lat=13.08,
                    pickup_lng=80.27,
                    created_at=dt,
                )
            )

        for dt in (latest_sunday - timedelta(days=14), latest_sunday):
            db.add(
                Donation(
                    donor_id=donor_gap["id"],
                    food_type="Pongal",
                    quantity=60.0,
                    unit="plates",
                    expiry_time=dt + timedelta(hours=3),
                    pickup_lat=13.08,
                    pickup_lng=80.27,
                    created_at=dt,
                )
            )
        db.commit()
    finally:
        db.close()

    res_2w = client.get("/predictions/recurring/insights?min_weeks=2")
    assert res_2w.status_code == 200
    names_2w = [item["donor_name"] for item in res_2w.json()]
    assert "Two Week Kitchen" in names_2w
    assert "Skipped Week Kitchen" not in names_2w

    res_3w = client.get("/predictions/recurring/insights?min_weeks=3")
    assert res_3w.status_code == 200
    assert res_3w.json() == []


