import { useState, useEffect, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../contexts/AuthContext";
import { apiFetch } from "../../config/api";
import { useGeolocation } from "../../hooks/useGeolocation";
import DonationMap, { type DonationMarker } from "../../components/Map/DonationMap";
import LiveTrackingMap from "../../components/Map/LiveTrackingMap";
import { useRealtimeUpdates } from "../../hooks/useRealtimeUpdates";
import {
  buildGoogleMapsDirectionsUrl,
  buildWhatsAppHandoffUrl,
  formatExpiryCountdown,
} from "../../utils/handoff";

interface Donation extends DonationMarker {
  donor_id: number;
  created_at?: string;
}

interface Claim {
  id: number;
  donation_id: number;
  ngo_id: number;
  volunteer_id: number | null;
  needs_volunteer?: boolean;
  volunteer_lat?: number | null;
  volunteer_lng?: number | null;
  volunteer_updated_at?: string | null;
  delivery_photo?: string | null;
  handoff_pin?: string | null;
  has_handoff_pin?: boolean;
  pin_verified?: boolean;
  status: string;
  claimed_at: string;
  donation?: (Donation & {
    donor?: {
      id?: number;
      name: string;
      phone?: string | null;
      address?: string | null;
    } | null;
  }) | null;
  volunteer?: {
    id: number;
    name: string;
    phone?: string | null;
  } | null;
}

interface RecurringDonorInsight {
  donor_id: number;
  donor_name: string;
  donor_phone?: string | null;
  donor_address?: string | null;
  pickup_lat: number;
  pickup_lng: number;
  distance_km?: number | null;
  food_type: string;
  food_category?: string | null;
  dietary_type?: string | null;
  storage_type?: string | null;
  typical_quantity: number;
  unit: string;
  day_of_week: number;
  day_name: string;
  consecutive_weeks: number;
  total_occurrences: number;
  confidence: number;
  is_today: boolean;
  is_upcoming_soon: boolean;
  next_expected_date: string;
  suggestion: string;
}

export default function NGODashboard() {
  const { t } = useTranslation();
  const { appUser, token } = useAuth();
  const {
    lat,
    lng,
    error: geoError,
    isAutoDetected,
    isGpsPrecise,
    accuracy,
    refreshExactGps,
  } = useGeolocation();

  const [donations, setDonations] = useState<Donation[]>([]);
  const [myClaims, setMyClaims] = useState<Claim[]>([]);
  const [recurringInsights, setRecurringInsights] = useState<RecurringDonorInsight[]>([]);
  const [activeTab, setActiveTab] = useState<"overview" | "radar" | "claims">("overview");
  const [selectedDonation, setSelectedDonation] = useState<Donation | null>(null);
  const [radiusKm, setRadiusKm] = useState(10);
  const [showAllRegional, setShowAllRegional] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claimSuccess, setClaimSuccess] = useState<string | null>(null);
  const [liveNotification, setLiveNotification] = useState<string | null>(null);
  const [expandedTrackingId, setExpandedTrackingId] = useState<number | null>(null);
  const [actionLoadingId, setActionLoadingId] = useState<number | null>(null);
  const [pinInputs, setPinInputs] = useState<Record<number, string>>({});
  const [radarLat, setRadarLat] = useState(lat);
  const [radarLng, setRadarLng] = useState(lng);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const manualRegionalRef = useRef(false);
  const manualCenterRef = useRef(false);
  const showAllRegionalRef = useRef(showAllRegional);

  useEffect(() => {
    if (lat && lng && !manualCenterRef.current) {
      setRadarLat(lat);
      setRadarLng(lng);
      if (!manualRegionalRef.current) {
        showAllRegionalRef.current = false;
        setShowAllRegional(false);
      }
    }
  }, [lat, lng]);

  const loadNearby = useCallback(async (targetLat?: number, targetLng?: number, forceRegional?: boolean, silent: boolean = false) => {
    const isRegional = forceRegional !== undefined ? forceRegional : showAllRegionalRef.current;
    const qLat = typeof targetLat === "number" ? targetLat : radarLat;
    const qLng = typeof targetLng === "number" ? targetLng : radarLng;
    if (!silent) {
      setLoading(true);
    }
    setError(null);
    try {
      let result: Donation[] = [];
      if (isRegional || radiusKm >= 500) {
        const raw = await apiFetch<Donation[]>("/donations/?status=available&urgency_sort=true&exclude_expired=true", { token });
        result = raw.filter((d) => d.status === "available" && !formatExpiryCountdown(d.expiry_time).expired);
      } else {
        const raw = await apiFetch<Donation[]>(
          `/donations/nearby?lat=${qLat}&lng=${qLng}&radius_km=${radiusKm}`,
          { token },
        );
        result = raw.filter((d) => d.status === "available" && !formatExpiryCountdown(d.expiry_time).expired);
        // Smart fast detection: If local radius yielded 0 donations, automatically check regional surplus
        // so NGO instantly sees any active donations
        if (result.length === 0) {
          const all = await apiFetch<Donation[]>("/donations/?status=available&urgency_sort=true&exclude_expired=true", { token });
          const allFiltered = all.filter((d) => d.status === "available" && !formatExpiryCountdown(d.expiry_time).expired);
          if (allFiltered.length > 0) {
            result = allFiltered;
            showAllRegionalRef.current = true;
            setShowAllRegional(true);
            if (!silent) {
              setLiveNotification("💡 Showing all active regional food surplus so you don't miss any meals!");
            }
          }
        }
      }
      result.sort((a, b) => new Date(a.expiry_time).getTime() - new Date(b.expiry_time).getTime());
      setDonations(result);
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : "Failed to load donations");
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [radarLat, radarLng, radiusKm, token]);

  const handleAutoDetectLocation = async () => {
    setDetectingLocation(true);
    setError(null);
    manualCenterRef.current = false;
    try {
      const coords = await refreshExactGps();
      if (coords) {
        setRadarLat(coords.lat);
        setRadarLng(coords.lng);
        setLiveNotification(
          `🎯 Live GPS locked (${coords.lat?.toFixed(4) ?? 'N/A'}, ${coords.lng?.toFixed(4) ?? 'N/A'}) - Accuracy: ~${Math.round(coords.accuracy || 25)}m`
        );
        await loadNearby(coords.lat, coords.lng, manualRegionalRef.current ? true : false);
      }
    } catch {
      setError("Failed to auto-detect location. Please check browser permissions.");
    } finally {
      setDetectingLocation(false);
    }
  };

  const loadMyClaims = useCallback(async () => {
    if (!appUser?.id) return;
    try {
      const claims = await apiFetch<Claim[]>(`/claims/?ngo_id=${appUser.id}`, { token });
      setMyClaims(claims);
    } catch {
      // Silently fail if claims error
    }
  }, [appUser?.id, token]);

  const loadRecurringInsights = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ min_weeks: "2" });
      if (typeof radarLat === "number" && !Number.isNaN(radarLat)) {
        qs.set("lat", String(radarLat));
      }
      if (typeof radarLng === "number" && !Number.isNaN(radarLng)) {
        qs.set("lng", String(radarLng));
      }
      const items = await apiFetch<RecurringDonorInsight[]>(
        `/predictions/recurring/insights?${qs.toString()}`,
        { token },
      );
      setRecurringInsights(Array.isArray(items) ? items : []);
    } catch {
      // Non-critical ML insights panel
    }
  }, [radarLat, radarLng, token]);

  const onNewDonation = useCallback((newDonation: { food_type: string; quantity: number; unit: string }) => {
    setLiveNotification(`🔔 Real-time: New donation available! "${newDonation.food_type}" (${newDonation.quantity} ${newDonation.unit})`);
    loadNearby(undefined, undefined, undefined, true);
    loadRecurringInsights();
  }, [loadNearby, loadRecurringInsights]);

  const onClaimStatusUpdated = useCallback((updatedClaim: { id: number; status: string }) => {
    setLiveNotification(`🔔 Real-time: Claim #${updatedClaim.id} updated (${updatedClaim.status})`);
    loadNearby(undefined, undefined, undefined, true);
    loadMyClaims();
  }, [loadNearby, loadMyClaims]);

  const onVolunteerLocationUpdated = useCallback((data: { claim_id: number; lat: number; lng: number; status?: string }) => {
    setMyClaims((prev) =>
      prev.map((c) => {
        if (c.id === data.claim_id) {
          return {
            ...c,
            volunteer_lat: data.lat,
            volunteer_lng: data.lng,
            volunteer_updated_at: new Date().toISOString(),
            status: data.status || c.status,
          };
        }
        return c;
      })
    );
  }, []);

  const onPollFallback = useCallback(() => {
    loadNearby(undefined, undefined, undefined, true);
    loadMyClaims();
  }, [loadNearby, loadMyClaims]);

  const { isConnected, isFallbackMode } = useRealtimeUpdates({
    onNewDonation,
    onClaimStatusUpdated,
    onVolunteerLocationUpdated,
    onPollFallback,
    pollIntervalMs: 10000,
  });

  useEffect(() => {
    loadNearby();
    loadMyClaims();
    loadRecurringInsights();

    const handleSync = () => {
      loadNearby(undefined, undefined, undefined, true);
      loadMyClaims();
      loadRecurringInsights();
    };
    window.addEventListener("focus", handleSync);
    document.addEventListener("visibilitychange", handleSync);
    return () => {
      window.removeEventListener("focus", handleSync);
      document.removeEventListener("visibilitychange", handleSync);
    };
  }, [loadNearby, loadMyClaims, loadRecurringInsights]);

  const handleClaim = async (donation: Donation, requestVolunteerDelivery: boolean = false) => {
    setError(null);
    setClaimSuccess(null);
    try {
      await apiFetch("/claims/", {
        method: "POST",
        token,
        body: {
          donation_id: donation.id,
          ngo_id: appUser?.id,
          needs_volunteer: requestVolunteerDelivery,
        },
      });
      setClaimSuccess(t("ngo.claimSuccess", { foodType: donation.food_type }));
      setSelectedDonation(null);
      setActiveTab("claims");
      await loadNearby();
      await loadMyClaims();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to claim donation");
    }
  };

  const handleToggleVolunteerRequest = async (claimId: number, needsVolunteer: boolean) => {
    setActionLoadingId(claimId);
    setError(null);
    try {
      await apiFetch(`/claims/${claimId}/request-volunteer?needs_volunteer=${needsVolunteer}`, {
        method: "POST",
        token,
      });
      setLiveNotification(
        needsVolunteer
          ? "🚗 Volunteer delivery requested! Available couriers have been notified."
          : "Volunteer request cancelled (set to self-pickup)."
      );
      await loadMyClaims();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update volunteer request");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleSelfPickupStatus = async (claim: Claim, newStatus: "picked_up" | "delivered") => {
    setActionLoadingId(claim.id);
    setError(null);
    try {
      const enteredPin = (pinInputs[claim.id] || "").trim();
      const requiresPin = Boolean(claim.has_handoff_pin ?? claim.handoff_pin);
      if (newStatus === "picked_up" && requiresPin && enteredPin.length !== 4) {
        setError("Please enter the donor's 4-digit pickup handoff PIN before confirming.");
        setActionLoadingId(null);
        return;
      }
      await apiFetch(`/claims/${claim.id}/status`, {
        method: "PATCH",
        token,
        body: {
          status: newStatus,
          ...(newStatus === "picked_up" && requiresPin
            ? { handoff_pin: enteredPin, verify_pin: true }
            : {}),
        },
      });
      setClaimSuccess(`Claim #${claim.id} marked as ${newStatus.replace("_", " ")}!`);
      await loadMyClaims();
      await loadNearby();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update claim status");
    } finally {
      setActionLoadingId(null);
    }
  };

  const activeIncomingClaims = myClaims.filter((c) => c.status !== "delivered" && c.status !== "cancelled");
  const activeIncomingCount = activeIncomingClaims.length;
  const completedClaimsCount = myClaims.filter((c) => c.status === "delivered").length;
  const courierAssignedCount = myClaims.filter(
    (c) => c.volunteer_id && c.status !== "delivered" && c.status !== "cancelled"
  ).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
      {/* Top Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1.45rem", fontWeight: 800, color: "#14221b" }}>
            🏢 {t("ngo.title")}
          </h2>
          <p style={{ margin: "2px 0 0", fontSize: "0.85rem", color: "#4b5b53" }}>
            Real-time surplus food discovery, meal reservation, and volunteer courier dispatch.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span
            style={{
              fontSize: "0.75rem",
              padding: "5px 12px",
              borderRadius: "20px",
              background: isConnected ? "#f0f9ff" : isFallbackMode ? "#fef3c7" : "#f1f5f9",
              color: isConnected ? "#154d92" : isFallbackMode ? "#92400e" : "#475569",
              border: `1px solid ${isConnected ? "#bae6fd" : isFallbackMode ? "#fde68a" : "#cbd5e1"}`,
              fontWeight: 700,
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            {isConnected ? `🟢 Live Network Active` : isFallbackMode ? `🟡 Syncing via Polling` : `⚪ Connecting...`}
          </span>
          <button
            onClick={() => setActiveTab(activeTab === "radar" ? "overview" : "radar")}
            style={{
              background: activeTab === "radar" ? "#f1f5f9" : "#1d63b8",
              color: activeTab === "radar" ? "#14221b" : "#ffffff",
              border: activeTab === "radar" ? "1px solid #cbd5e1" : "none",
              padding: "7px 16px",
              borderRadius: "10px",
              fontWeight: 700,
              fontSize: "0.85rem",
              cursor: "pointer",
              boxShadow: activeTab === "radar" ? "none" : "0 2px 6px rgba(2, 132, 199, 0.3)",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            {activeTab === "radar" ? "← Back to Homepage" : "🔍 Find & Claim Food"}
          </button>
        </div>
      </div>

      {liveNotification && (
        <div
          style={{
            background: "#eff6ff",
            border: "1px solid #bfdbfe",
            borderRadius: "10px",
            padding: "0.85rem 1.25rem",
            color: "#1e40af",
            fontSize: "0.9rem",
            fontWeight: 600,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span>{liveNotification}</span>
          <button
            onClick={() => setLiveNotification(null)}
            style={{ background: "none", border: "none", cursor: "pointer", color: "#1e40af", fontWeight: 700 }}
          >
            ✕
          </button>
        </div>
      )}

      {geoError && <div style={styles.warning}>📍 {geoError}</div>}
      {error && <div style={styles.error}>⚠️ {error}</div>}
      {claimSuccess && <div style={styles.success}>✅ {claimSuccess}</div>}

      {/* 1. OPERATIONAL METRICS CARDS */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
          gap: "1rem",
        }}
      >
        <div style={statsCardStyle}>
          <div style={{ fontSize: "1.8rem", marginBottom: "0.25rem" }}>📡</div>
          <div style={{ fontSize: "1.6rem", fontWeight: 800, color: "#1d63b8" }}>{donations.length}</div>
          <div style={{ fontSize: "0.8rem", color: "#4b5b53", fontWeight: 600 }}>
            {showAllRegional ? "Active Regional Surplus Lots" : `Surplus Lots in ${radiusKm}km`}
          </div>
        </div>
        <div style={statsCardStyle}>
          <div style={{ fontSize: "1.8rem", marginBottom: "0.25rem" }}>📦</div>
          <div style={{ fontSize: "1.6rem", fontWeight: 800, color: "#14221b" }}>{activeIncomingCount}</div>
          <div style={{ fontSize: "0.8rem", color: "#4b5b53", fontWeight: 600 }}>Active Incoming Deliveries</div>
        </div>
        <div style={statsCardStyle}>
          <div style={{ fontSize: "1.8rem", marginBottom: "0.25rem" }}>🚗</div>
          <div style={{ fontSize: "1.6rem", fontWeight: 800, color: "#c26d1f" }}>{courierAssignedCount}</div>
          <div style={{ fontSize: "0.8rem", color: "#4b5b53", fontWeight: 600 }}>Volunteer Couriers Assigned</div>
        </div>
        <div style={statsCardStyle}>
          <div style={{ fontSize: "1.8rem", marginBottom: "0.25rem" }}>✅</div>
          <div style={{ fontSize: "1.6rem", fontWeight: 800, color: "#16a34a" }}>{completedClaimsCount}</div>
          <div style={{ fontSize: "0.8rem", color: "#4b5b53", fontWeight: 600 }}>Total Deliveries Received</div>
        </div>
      </div>

      {/* 2. TAB CONTROLS */}
      <div className="dash-tabs" role="tablist" aria-label="NGO workspace sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "overview"}
          onClick={() => setActiveTab("overview")}
          className="dash-tab-btn"
          style={{
            background: activeTab === "overview" ? "#ffffff" : "transparent",
            border: `1.5px solid ${activeTab === "overview" ? "#bfdbfe" : "transparent"}`,
            color: activeTab === "overview" ? "#1d63b8" : "#4b5b53",
            boxShadow: activeTab === "overview" ? "0 1px 3px rgba(20,34,27,0.06)" : "none",
          }}
        >
          <span>🏠 Overview Homepage</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "radar"}
          onClick={() => setActiveTab("radar")}
          className="dash-tab-btn"
          style={{
            background: activeTab === "radar" ? "#ffffff" : "transparent",
            border: `1.5px solid ${activeTab === "radar" ? "#bfdbfe" : "transparent"}`,
            color: activeTab === "radar" ? "#1d63b8" : "#4b5b53",
            boxShadow: activeTab === "radar" ? "0 1px 3px rgba(20,34,27,0.06)" : "none",
          }}
        >
          <span>📡 Available Surplus Radar</span>
          <span
            className="dash-mono"
            style={{
              fontSize: "0.75rem",
              background: activeTab === "radar" ? "#eff6ff" : "#e7e5df",
              color: activeTab === "radar" ? "#1e3a8a" : "#4b5b53",
              padding: "2px 8px",
              borderRadius: "12px",
            }}
          >
            {donations.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "claims"}
          onClick={() => setActiveTab("claims")}
          className="dash-tab-btn"
          style={{
            background: activeTab === "claims" ? "#ffffff" : "transparent",
            border: `1.5px solid ${activeTab === "claims" ? "#bfdbfe" : "transparent"}`,
            color: activeTab === "claims" ? "#1d63b8" : "#4b5b53",
            boxShadow: activeTab === "claims" ? "0 1px 3px rgba(20,34,27,0.06)" : "none",
          }}
        >
          <span>📦 Incoming Deliveries & Claims</span>
          <span
            className="dash-mono"
            style={{
              fontSize: "0.75rem",
              background: activeTab === "claims" ? "#eff6ff" : "#e7e5df",
              color: activeTab === "claims" ? "#1e3a8a" : "#4b5b53",
              padding: "2px 8px",
              borderRadius: "12px",
            }}
          >
            {myClaims.length}
          </span>
        </button>
      </div>

      {/* TAB 0: NGO OVERVIEW HOMEPAGE */}
      {activeTab === "overview" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
          {/* Welcome Action Hero Banner */}
          <div
            style={{
              background: "linear-gradient(135deg, #1d63b8 0%, #154d92 100%)",
              borderRadius: "16px",
              padding: "2rem",
              color: "#ffffff",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "1.25rem",
              boxShadow: "0 4px 14px rgba(2, 132, 199, 0.25)",
            }}
          >
            <div style={{ maxWidth: "600px" }}>
              <div style={{ display: "inline-block", background: "rgba(255,255,255,0.2)", padding: "3px 10px", borderRadius: "12px", fontSize: "0.8rem", fontWeight: 700, marginBottom: "8px" }}>
                🏢 Shelter & NGO Command Center
              </div>
              <h3 style={{ margin: "0 0 0.5rem", fontSize: "1.5rem", fontWeight: 800 }}>
                Welcome, {appUser?.org_name || appUser?.name}! 🍲
              </h3>
              <p style={{ margin: 0, fontSize: "0.92rem", opacity: 0.95, lineHeight: 1.5 }}>
                Discover available surplus food from local restaurants, cafes, and events. Claim batches for your community shelter and dispatch volunteer couriers with automated live GPS tracking.
              </p>
            </div>
            <button
              onClick={() => setActiveTab("radar")}
              style={{
                background: "#ffffff",
                color: "#154d92",
                border: "none",
                borderRadius: "12px",
                padding: "12px 24px",
                fontWeight: 800,
                fontSize: "1rem",
                cursor: "pointer",
                boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                transition: "transform 0.15s ease",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.transform = "scale(1.03)")}
              onMouseLeave={(e) => (e.currentTarget.style.transform = "scale(1)")}
            >
              <span>🔍 Find & Claim Food</span>
              <span>→</span>
            </button>
          </div>

          {/* Incoming Deliveries & Status Updates */}
          <div style={{ background: "#ffffff", borderRadius: "16px", padding: "1.5rem", border: "1px solid #e7e5df", boxShadow: "0 2px 8px rgba(0,0,0,0.04)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem", flexWrap: "wrap", gap: "0.5rem" }}>
              <div>
                <h4 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: "#14221b" }}>
                  🚚 Incoming Food Deliveries & Real-Time Status
                </h4>
                <p style={{ margin: "2px 0 0", fontSize: "0.82rem", color: "#4b5b53" }}>
                  Live overview of claimed food batches and active volunteer courier handovers.
                </p>
              </div>
              {myClaims.length > 0 && (
                <button
                  onClick={() => setActiveTab("claims")}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#1d63b8",
                    fontWeight: 700,
                    fontSize: "0.85rem",
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  View All ({myClaims.length}) →
                </button>
              )}
            </div>

            {activeIncomingClaims.length === 0 ? (
              <div style={{ textAlign: "center", padding: "2.5rem 1rem", background: "#faf8f4", borderRadius: "12px", border: "1px dashed #cbd5e1" }}>
                <div style={{ fontSize: "2.5rem", marginBottom: "0.5rem" }}>📡</div>
                <h5 style={{ margin: "0 0 0.25rem", fontSize: "1rem", color: "#334155", fontWeight: 700 }}>No Incoming Deliveries Right Now</h5>
                <p style={{ margin: "0 0 1rem", fontSize: "0.82rem", color: "#4b5b53" }}>
                  Explore the live radar to find and claim nearby cooked meals, bakery goods, or fresh produce for your shelter.
                </p>
                <button
                  onClick={() => setActiveTab("radar")}
                  style={{
                    background: "#1d63b8",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: "8px",
                    padding: "8px 18px",
                    fontWeight: 700,
                    fontSize: "0.85rem",
                    cursor: "pointer",
                  }}
                >
                  🔍 Open Surplus Food Radar
                </button>
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: "1rem" }}>
                {activeIncomingClaims.slice(0, 4).map((claim) => (
                  <div
                    key={claim.id}
                    style={{
                      border: "1px solid #e7e5df",
                      borderRadius: "12px",
                      padding: "1rem",
                      background: "#faf8f4",
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "space-between",
                      gap: "0.75rem",
                    }}
                  >
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "6px" }}>
                        <span style={{ fontWeight: 800, fontSize: "0.98rem", color: "#14221b" }}>
                          Claim #{claim.id} • {claim.donation?.food_type || "Surplus Meal"}
                        </span>
                        <span
                          style={{
                            fontSize: "0.72rem",
                            fontWeight: 700,
                            padding: "3px 8px",
                            borderRadius: "12px",
                            background:
                              claim.status === "pending"
                                ? "#eff6ff"
                                : claim.status === "assigned"
                                ? "#fef3c7"
                                : claim.status === "picked_up"
                                ? "#fffbeb"
                                : claim.status === "cancelled"
                                ? "#fee2e2"
                                : "#ecfdf5",
                            color:
                              claim.status === "pending"
                                ? "#1e40af"
                                : claim.status === "assigned"
                                ? "#9a5414"
                                : claim.status === "picked_up"
                                ? "#9a5414"
                                : claim.status === "cancelled"
                                ? "#991b1b"
                                : "#065f46",
                            border: `1px solid ${
                              claim.status === "pending"
                                ? "#bfdbfe"
                                : claim.status === "assigned"
                                ? "#fde68a"
                                : claim.status === "picked_up"
                                ? "#fde68a"
                                : claim.status === "cancelled"
                                ? "#fecaca"
                                : "#a7f3d0"
                            }`,
                            textTransform: "capitalize",
                          }}
                        >
                          {claim.status === "pending"
                            ? "🔵 Order Reserved"
                            : claim.status === "assigned"
                            ? "🚗 Courier Assigned"
                            : claim.status === "picked_up"
                            ? "🚗 Courier In Transit"
                            : claim.status === "delivered"
                            ? "✅ Delivered"
                            : claim.status === "cancelled"
                            ? "❌ Cancelled"
                            : claim.status}
                        </span>
                      </div>
                      <div style={{ fontSize: "0.85rem", color: "#475569" }}>
                        <strong>Quantity:</strong> {claim.donation ? `${claim.donation.quantity} ${claim.donation.unit}` : "Batch"}
                      </div>
                      {claim.volunteer ? (
                        <div style={{ fontSize: "0.8rem", color: "#1d63b8", marginTop: "4px", fontWeight: 600 }}>
                          🚗 Courier: {claim.volunteer.name}{" "}
                          {claim.volunteer.phone ? (
                            <a href={`tel:${claim.volunteer.phone}`} style={{ color: "#1d63b8", marginLeft: "4px" }}>
                              📞 {claim.volunteer.phone}
                            </a>
                          ) : (
                            <span style={{ color: "#4b5b53", marginLeft: "4px" }}>No phone provided</span>
                          )}
                        </div>
                      ) : (
                        <div style={{ fontSize: "0.8rem", color: "#c26d1f", marginTop: "4px", fontWeight: 600 }}>
                          ⏳ Awaiting volunteer courier pickup
                        </div>
                      )}
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px solid #e7e5df", paddingTop: "6px" }}>
                      <span style={{ fontSize: "0.75rem", color: "#94a3b8" }}>
                        {new Date(claim.claimed_at).toLocaleDateString()}
                      </span>
                      <button
                        onClick={() => {
                          setActiveTab("claims");
                          setExpandedTrackingId(claim.id);
                        }}
                        style={{
                          background: "#e0f2fe",
                          color: "#1d63b8",
                          border: "none",
                          borderRadius: "6px",
                          padding: "4px 10px",
                          fontSize: "0.75rem",
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        Track Delivery →
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Live Surplus Food Radar Preview Box on Homepage */}
          <div style={{ background: "#ffffff", borderRadius: "16px", padding: "1.5rem", border: "1px solid #e7e5df", boxShadow: "0 2px 8px rgba(0,0,0,0.04)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem", flexWrap: "wrap", gap: "0.5rem" }}>
              <div>
                <h4 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: "#14221b" }}>
                  📡 Live Surplus Food Radar Map
                </h4>
                <p style={{ margin: "2px 0 0", fontSize: "0.82rem", color: "#4b5b53" }}>
                  Real-time GPS map detecting available surplus food batches around your community.
                </p>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span style={{
                  fontSize: "0.78rem",
                  background: "#e0f2fe",
                  color: "#1d63b8",
                  padding: "4px 10px",
                  borderRadius: "12px",
                  fontWeight: 700,
                }}>
                  {donations.length} Available Nearby
                </span>
                <button
                  onClick={() => setActiveTab("radar")}
                  style={{
                    background: "#1d63b8",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: "8px",
                    padding: "6px 14px",
                    fontSize: "0.82rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Full Radar View →
                </button>
              </div>
            </div>

            <DonationMap
              center={{ lat: radarLat, lng: radarLng }}
              donations={donations}
              onDonationClick={(d) => {
                setSelectedDonation(d as Donation);
                setActiveTab("radar");
              }}
              onCenterChange={(newLat, newLng) => {
                manualCenterRef.current = true;
                setRadarLat(newLat);
                setRadarLng(newLng);
                loadNearby(newLat, newLng);
              }}
              onDetectLocation={handleAutoDetectLocation}
              detecting={detectingLocation}
            />
          </div>

          {/* ML Recurring Regular Donor Suggestions */}
          <div style={{ background: "#ffffff", borderRadius: "16px", padding: "1.5rem", border: "1px solid #e7e5df", boxShadow: "0 2px 8px rgba(0,0,0,0.04)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem", flexWrap: "wrap", gap: "12px" }}>
              <div>
                <h4 className="dash-partition-title" style={{ margin: 0, fontSize: "1.15rem", fontWeight: 700, color: "#14221b" }}>
                  🔮 {t("ngo.recurringTitle", "Predicted Regular Donors (Weekly Pattern AI)")}
                </h4>
                <p style={{ margin: "4px 0 0", fontSize: "0.84rem", color: "#4b5b53" }}>
                  {t(
                    "ngo.recurringSubtitle",
                    "Detected donors who consistently donate on the same weekday for 2+ consecutive weeks."
                  )}
                </p>
              </div>
              <button
                type="button"
                className="dash-btn"
                onClick={loadRecurringInsights}
                style={{
                  background: "#eff6ff",
                  color: "#1d63b8",
                  border: "1.5px solid #bfdbfe",
                }}
              >
                🔄 {t("common.refresh", "Refresh")}
              </button>
            </div>

            {recurringInsights.length === 0 ? (
              <div style={{ textAlign: "center", padding: "1.75rem 1rem", background: "#faf8f4", borderRadius: "12px", border: "1px dashed #cbd5e1", color: "#4b5b53", fontSize: "0.86rem" }}>
                {t(
                  "ngo.recurringEmpty",
                  "No 2+ week recurring weekday donation streaks detected in your database yet. As regular kitchens donate consistently (e.g. every Sunday), predictions appear here automatically."
                )}
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "1rem" }}>
                {recurringInsights.map((item) => (
                  <div
                    key={`${item.donor_id}-${item.food_type}-${item.day_of_week}`}
                    className="nn-card"
                    style={{
                      border: `1.5px solid ${item.is_today || item.is_upcoming_soon ? "#bfdbfe" : "#e7e5df"}`,
                      background: item.is_today ? "#eff6ff" : "#faf8f4",
                      borderRadius: "14px",
                      padding: "1.2rem",
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "space-between",
                      gap: "12px",
                    }}
                  >
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px", marginBottom: "6px" }}>
                        <strong className="dash-partition-title" style={{ fontSize: "1.02rem", color: "#14221b" }}>
                          🏪 {item.donor_name}
                        </strong>
                        <span
                          className="dash-mono"
                          style={{
                            fontSize: "0.74rem",
                            fontWeight: 700,
                            padding: "3px 9px",
                            borderRadius: "999px",
                            background: item.is_today ? "#1d63b8" : "#fef3c7",
                            color: item.is_today ? "#ffffff" : "#9a5414",
                            whiteSpace: "nowrap",
                          }}
                        >
                          🔥 {item.consecutive_weeks}w {item.day_name}
                        </span>
                      </div>

                      <div style={{ fontSize: "0.9rem", fontWeight: 700, color: "#0d7a5f", marginBottom: "4px" }}>
                        🍲 ~{item.typical_quantity} {item.unit} · {item.food_type}
                        {item.distance_km != null && (
                          <span className="dash-mono" style={{ color: "#4b5b53", fontWeight: 600, marginLeft: "8px", fontSize: "0.78rem" }}>
                            ({item.distance_km} km)
                          </span>
                        )}
                      </div>

                      <p style={{ margin: "6px 0 0", fontSize: "0.84rem", color: "#334155", lineHeight: 1.5 }}>
                        {item.suggestion}
                      </p>

                      <div className="dash-mono" style={{ marginTop: "6px", fontSize: "0.75rem", color: "#4b5b53", fontWeight: 600 }}>
                        {Math.round(item.confidence * 100)}% pattern confidence · Expected {item.is_today ? "Today" : item.next_expected_date}
                      </div>
                    </div>

                    <div className="dash-utility-row">
                      <a
                        href={buildGoogleMapsDirectionsUrl(item.pickup_lat, item.pickup_lng)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="dash-btn"
                        style={{
                          background: "#ffffff",
                          color: "#1d63b8",
                          border: "1.5px solid #bfdbfe",
                        }}
                      >
                        🧭 {t("ngo.navigateMaps", "Maps")}
                      </a>
                      <a
                        href={buildWhatsAppHandoffUrl({
                          phone: item.donor_phone,
                          foodType: item.food_type,
                          quantity: item.typical_quantity,
                          unit: item.unit,
                          lat: item.pickup_lat,
                          lng: item.pickup_lng,
                          address: item.donor_address,
                          dietaryType: item.dietary_type,
                          foodCategory: item.food_category,
                          partnerName: item.donor_name,
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="dash-btn"
                        style={{
                          background: "#16a34a",
                          color: "#ffffff",
                          border: "none",
                        }}
                      >
                        💬 {t("ngo.coordinateWhatsapp", "Coordinate on WhatsApp")}
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Shelter Operations & Food Safety Guidelines */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "1rem" }}>
            <div style={{ background: "#ffffff", borderRadius: "14px", padding: "1.25rem", border: "1px solid #e7e5df" }}>
              <div style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>🍲</div>
              <h5 style={{ margin: "0 0 0.35rem", fontSize: "0.95rem", fontWeight: 700, color: "#14221b" }}>
                Hot Holding & Prompt Serving
              </h5>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "#4b5b53", lineHeight: 1.5 }}>
                Ensure incoming cooked meals are served promptly or stored in thermal holding equipment at safe temperatures.
              </p>
            </div>

            <div style={{ background: "#ffffff", borderRadius: "14px", padding: "1.25rem", border: "1px solid #e7e5df" }}>
              <div style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>🏷️</div>
              <h5 style={{ margin: "0 0 0.35rem", fontSize: "0.95rem", fontWeight: 700, color: "#14221b" }}>
                Intake & Allergen Inspection
              </h5>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "#4b5b53", lineHeight: 1.5 }}>
                Check donor packaging seals and dietary indicators (Vegetarian / Halal / Dairy) before serving shelter beneficiaries.
              </p>
            </div>

            <div style={{ background: "#ffffff", borderRadius: "14px", padding: "1.25rem", border: "1px solid #e7e5df" }}>
              <div style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>📸</div>
              <h5 style={{ margin: "0 0 0.35rem", fontSize: "0.95rem", fontWeight: 700, color: "#14221b" }}>
                Verified Delivery Proofs
              </h5>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "#4b5b53", lineHeight: 1.5 }}>
                Volunteer couriers take a photo proof upon dropoff to guarantee accountability and complete transparency.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: RADAR */}
      {activeTab === "radar" && (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
            <button
              onClick={() => setActiveTab("overview")}
              style={{
                background: "none",
                border: "none",
                color: "#1d63b8",
                fontWeight: 700,
                fontSize: "0.88rem",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                padding: 0,
              }}
            >
              ← Back to Overview Homepage
            </button>
            <span style={{ fontSize: "0.8rem", color: "#4b5b53" }}>Live Surplus Map & Discovery Radar</span>
          </div>

      <div style={styles.controls}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
          <label style={styles.label}>
            {t("ngo.searchRadius")}{" "}
            <select
              value={showAllRegional ? 999 : radiusKm}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (val >= 500) {
                  manualRegionalRef.current = true;
                  showAllRegionalRef.current = true;
                  setShowAllRegional(true);
                  loadNearby(radarLat, radarLng, true);
                } else {
                  manualRegionalRef.current = false;
                  showAllRegionalRef.current = false;
                  setShowAllRegional(false);
                  setRadiusKm(val);
                  loadNearby(radarLat, radarLng, false);
                }
              }}
              style={styles.select}
            >
              <option value={5}>5 {t("common.km")}</option>
              <option value={10}>10 {t("common.km")}</option>
              <option value={25}>25 {t("common.km")}</option>
              <option value={50}>50 {t("common.km")}</option>
              <option value={100}>100 {t("common.km")} (District)</option>
              <option value={999}>🌐 All Regional Surplus</option>
            </select>
          </label>

          <span style={{
            fontSize: "0.8rem",
            color: isGpsPrecise ? "#0d7a5f" : isAutoDetected ? "#1d63b8" : "#475569",
            fontWeight: 600,
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
            background: isGpsPrecise ? "#ecfdf5" : isAutoDetected ? "#f0f9ff" : "#f1f5f9",
            padding: "4px 10px",
            borderRadius: "8px",
            border: isGpsPrecise ? "1px solid #a7f3d0" : isAutoDetected ? "1px solid #bae6fd" : "1px solid #e7e5df",
          }}>
            📍 {isGpsPrecise ? `Exact Satellite GPS (~${Math.round(accuracy || 20)}m)` : isAutoDetected ? "Auto-Detected Area" : "Radar"}: {radarLat?.toFixed(4) ?? 'N/A'}, {radarLng?.toFixed(4) ?? 'N/A'}
          </span>
        </div>

        <div className="dash-btn-row">
          <button
            type="button"
            className="dash-btn"
            onClick={handleAutoDetectLocation}
            disabled={detectingLocation || loading}
            style={{
              background: detectingLocation ? "#94a3b8" : isGpsPrecise ? "#0d7a5f" : "#ffffff",
              color: isGpsPrecise || detectingLocation ? "#ffffff" : "#1d63b8",
              border: isGpsPrecise || detectingLocation ? "none" : "1.5px solid #bfdbfe",
              cursor: detectingLocation ? "not-allowed" : "pointer",
            }}
            title="Acquire highest accuracy GPS satellite/device fix"
          >
            {detectingLocation ? "⏳ Locking GPS..." : isGpsPrecise ? "🎯 GPS Locked ✓" : "🎯 Lock Exact Live GPS"}
          </button>
          <button
            type="button"
            className="dash-btn"
            onClick={() => loadNearby()}
            style={{
              background: "#1d63b8",
              color: "#ffffff",
              border: "none",
            }}
            disabled={loading || detectingLocation}
          >
            {loading ? "⏳ Scanning..." : `⚡ Instant Radar Scan (${donations.length})`}
          </button>
        </div>
      </div>

      {showAllRegional && (
        <div style={{
          background: "#eff6ff",
          border: "1px solid #bfdbfe",
          borderRadius: "10px",
          padding: "8px 14px",
          fontSize: "0.82rem",
          color: "#1e40af",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "8px",
          marginBottom: "0.75rem",
        }}>
          <span>🌐 <strong>Regional Discovery Active:</strong> Displaying all available surplus donations so no food goes unnoticed.</span>
          <button
            type="button"
            onClick={() => {
              manualRegionalRef.current = false;
              showAllRegionalRef.current = false;
              setShowAllRegional(false);
              loadNearby(radarLat, radarLng, false);
            }}
            style={{
              background: "#ffffff",
              border: "1px solid #bfdbfe",
              color: "#1e40af",
              borderRadius: "6px",
              padding: "3px 8px",
              fontSize: "0.75rem",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Filter by {radiusKm} km Radius
          </button>
        </div>
      )}

      <div className="nn-split-radar">
        {/* Left: Sticky Interactive Leaflet Radar Map */}
        <div className="nn-split-radar__map">
          <DonationMap
            center={{ lat: radarLat, lng: radarLng }}
            donations={donations}
            onDonationClick={(d) => setSelectedDonation(d as Donation)}
            onCenterChange={(newLat, newLng) => {
              manualCenterRef.current = true;
              setRadarLat(newLat);
              setRadarLng(newLng);
              loadNearby(newLat, newLng);
            }}
            onDetectLocation={handleAutoDetectLocation}
            detecting={detectingLocation}
          />
          <p style={styles.count}>
            {showAllRegional
              ? `${donations.length} Active Regional Surplus ${donations.length === 1 ? "Lot" : "Lots"}`
              : t("ngo.foundWithin", { count: donations.length, radius: radiusKm })}
          </p>
        </div>

        {/* Right: Urgency-Sorted Live Feed */}
        <div
          className="nn-card"
          style={{
            padding: "1.15rem",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem", flexWrap: "wrap", gap: "6px" }}>
            <h3 style={{ margin: 0, fontSize: "1.05rem", fontWeight: 800, color: "#14221b" }}>
              ⚡ {t("ngo.availableDonations")} ({donations.length})
            </h3>
            <span style={{ fontSize: "0.76rem", fontWeight: 700, color: "#c26d1f", background: "#fffbeb", padding: "3px 9px", borderRadius: "999px", border: "1px solid #fde68a" }}>
              ⏰ {t("ngo.urgencySortedNote", "Sorted by soonest expiry")}
            </span>
          </div>

          {donations.length === 0 ? (
            <div style={{ textAlign: "center", padding: "2rem 1rem", background: "#faf8f4", borderRadius: "10px", color: "#4b5b53", fontSize: "0.88rem" }}>
              {t("ngo.noDonationsInArea")}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", maxHeight: "430px", overflowY: "auto", paddingRight: "2px" }}>
              {donations.map((d) => {
                const countdown = formatExpiryCountdown(d.expiry_time);
                const isSelected = selectedDonation?.id === d.id;
                return (
                  <div
                    key={d.id}
                    onClick={() => setSelectedDonation(d)}
                    style={{
                      border: `1.5px solid ${isSelected ? "#1d63b8" : countdown.urgent ? "#fde68a" : "#e7e5df"}`,
                      background: isSelected ? "#eff6ff" : "#faf8f4",
                      borderRadius: "12px",
                      padding: "0.85rem",
                      cursor: "pointer",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.5rem",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                      <div>
                        <strong style={{ fontSize: "0.98rem", color: "#14221b" }}>🍲 {d.food_type}</strong>
                        <div style={{ fontSize: "0.85rem", fontWeight: 700, color: "#1d63b8", marginTop: "2px" }}>
                          {d.quantity} {d.unit}
                          {(d.food_category || d.dietary_type || d.storage_type) && (
                            <span style={{ color: "#4b5b53", fontWeight: 600, marginLeft: "6px", fontSize: "0.78rem" }}>
                              · {[d.food_category, d.dietary_type, d.storage_type].filter(Boolean).join(" · ")}
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        style={{
                          fontSize: "0.74rem",
                          fontWeight: 800,
                          padding: "3px 8px",
                          borderRadius: "999px",
                          background: countdown.urgent ? "#fef3c7" : "#ecfdf5",
                          color: countdown.urgent ? "#9a5414" : "#085c47",
                          border: `1px solid ${countdown.urgent ? "#fde68a" : "#a7f3d0"}`,
                          whiteSpace: "nowrap",
                        }}
                      >
                        ⏰ {countdown.label}
                      </span>
                    </div>

                    <div
                      className="dash-btn-row"
                      style={{ marginTop: "6px" }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="dash-btn"
                        onClick={() => handleClaim(d, false)}
                        style={{
                          background: "#1d63b8",
                          color: "#ffffff",
                          border: "none",
                        }}
                      >
                        📋 {t("ngo.claimSelfPickup", "Claim & Self-Pickup")}
                      </button>
                      <button
                        type="button"
                        className="dash-btn"
                        onClick={() => handleClaim(d, true)}
                        style={{
                          background: "#c26d1f",
                          color: "#ffffff",
                          border: "none",
                        }}
                      >
                        🚗 {t("ngo.claimRequestVolunteer", "Claim & Request Volunteer")}
                      </button>
                    </div>
                    <div className="dash-utility-row" onClick={(e) => e.stopPropagation()}>
                      <a
                        href={buildGoogleMapsDirectionsUrl(d.pickup_lat, d.pickup_lng)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="dash-btn"
                        style={{
                          background: "#ffffff",
                          color: "#1d63b8",
                          border: "1.5px solid #bfdbfe",
                        }}
                      >
                        🧭 {t("ngo.navigateMaps", "Navigate via Google Maps")}
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {selectedDonation && (
        <div style={styles.detail}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
            <div>
              <h3 style={{ margin: "0 0 0.25rem", color: "#14221b", fontSize: "1.3rem" }}>
                🍲 {selectedDonation.food_type}
              </h3>
              <p style={{ margin: "0 0 0.5rem", color: "#1d63b8", fontWeight: 700, fontSize: "1.05rem" }}>
                📦 {selectedDonation.quantity} {selectedDonation.unit}
              </p>
            </div>
            <span style={{
              fontSize: "0.75rem",
              fontWeight: 700,
              padding: "4px 10px",
              borderRadius: "12px",
              color: "white",
              background: selectedDonation.status === "available" ? "#10b981" : "#1d63b8",
              textTransform: "uppercase",
            }}>
              {selectedDonation.status}
            </span>
          </div>

          {selectedDonation.image_url && (
            <div style={{
              marginTop: "0.75rem",
              borderRadius: "10px",
              overflow: "hidden",
              border: "1px solid #bfdbfe",
              background: "#14221b",
              display: "flex",
              flexDirection: "column",
            }}>
              <div style={{
                background: "linear-gradient(to right, #1d63b8, #0ea5e9)",
                color: "#ffffff",
                padding: "4px 12px",
                fontSize: "0.78rem",
                fontWeight: 700,
                display: "flex",
                alignItems: "center",
                gap: "6px",
              }}>
                📸 Food & Packaging Condition (Uploaded by Donor)
              </div>
              <img
                src={selectedDonation.image_url}
                alt="Food packaging condition"
                style={{
                  width: "100%",
                  maxHeight: "240px",
                  objectFit: "contain",
                  background: "#14221b",
                }}
              />
            </div>
          )}

          <div style={{
            background: "#ffffff",
            padding: "1rem",
            borderRadius: "10px",
            border: "1px solid #bfdbfe",
            marginTop: "0.75rem",
            marginBottom: "1rem",
            fontSize: "0.9rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.4rem",
          }}>
            <div>
              ⏰ <strong>{t("ngo.expires")}:</strong> {new Date(selectedDonation.expiry_time).toLocaleString()}
            </div>
            <div>
              📍 <strong>{t("ngo.pickupCoordinates")}:</strong> {selectedDonation.pickup_lat?.toFixed(4) ?? 'N/A'}, {selectedDonation.pickup_lng?.toFixed(4) ?? 'N/A'}
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${selectedDonation.pickup_lat},${selectedDonation.pickup_lng}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  marginLeft: "0.5rem",
                  color: "#1d63b8",
                  textDecoration: "none",
                  fontWeight: 600,
                  fontSize: "0.8rem",
                  padding: "2px 8px",
                  borderRadius: "6px",
                  background: "#e0f2fe",
                  border: "1px solid #bae6fd",
                }}
              >
                🗺️ {t("ngo.viewOnMap")}
              </a>
            </div>
            {selectedDonation.donor && (
              <div style={{
                marginTop: "0.4rem",
                paddingTop: "0.4rem",
                borderTop: "1px dashed #cbd5e1",
              }}>
                <div style={{ fontWeight: 700, color: "#14221b", marginBottom: "2px" }}>
                  👤 {t("ngo.donorDetails")}:
                </div>
                <div style={{ color: "#334155" }}>
                  <strong>{t("ngo.donorName")}:</strong> {selectedDonation.donor.name}
                </div>
                <div style={{ color: "#334155" }}>
                  <strong>{t("ngo.donorPhone")}:</strong>{" "}
                  {selectedDonation.donor.phone ? (
                    <a href={`tel:${selectedDonation.donor.phone}`} style={{ color: "#1d63b8", fontWeight: 600, textDecoration: "none" }}>
                      📞 {selectedDonation.donor.phone}
                    </a>
                  ) : (
                    <span style={{ color: "#4b5b53" }}>No phone provided</span>
                  )}
                </div>
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
            {selectedDonation.status === "available" && (
              <>
                <button
                  onClick={() => handleClaim(selectedDonation, false)}
                  style={styles.claimBtn}
                >
                  📋 Claim (NGO Self-Pickup)
                </button>
                <button
                  onClick={() => handleClaim(selectedDonation, true)}
                  style={{
                    ...styles.claimBtn,
                    background: "#c26d1f",
                  }}
                >
                  🚗 Claim & Request Volunteer Courier
                </button>
              </>
            )}
            <button
              onClick={() => setSelectedDonation(null)}
              style={styles.closeBtn}
            >
              {t("common.close")}
            </button>
          </div>
        </div>
      )}

      </div>
      )}

      {/* TAB 2: INCOMING DELIVERIES & CLAIMS */}
      {activeTab === "claims" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
            <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: "8px", fontSize: "1.25rem", color: "#14221b" }}>
              📋 {t("ngo.myClaimedFood")}
              <span style={{
                fontSize: "0.75rem",
                background: "#1d63b8",
                color: "white",
                padding: "2px 8px",
                borderRadius: "12px",
                fontWeight: 700,
              }}>
                {myClaims.length}
              </span>
            </h3>
            <button
              onClick={() => loadMyClaims()}
              style={{
                background: "#f1f5f9",
                border: "1px solid #cbd5e1",
                padding: "6px 14px",
                borderRadius: "8px",
                fontSize: "0.8rem",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              🔄 Refresh Claims
            </button>
          </div>

      {myClaims.length === 0 ? (
        <p style={{ color: "#94a3b8", textAlign: "center", padding: "1.5rem", background: "#faf8f4", borderRadius: "10px", border: "1px dashed #cbd5e1" }}>
          {t("ngo.noClaimedYet")}
        </p>
      ) : (
        <div style={styles.list}>
          {myClaims.map((claim) => {
            const donation = claim.donation;
            const isTracking = expandedTrackingId === claim.id || (!expandedTrackingId && claim.status === "picked_up");
            const hasVolunteer = Boolean(claim.volunteer_id);

            return (
              <div
                key={claim.id}
                style={{
                  ...styles.card,
                  borderLeft: `5px solid ${hasVolunteer ? "#c26d1f" : "#1d63b8"}`,
                  flexDirection: "column",
                  alignItems: "stretch",
                  gap: "0.75rem",
                  cursor: "default",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                  <div>
                    <strong style={{ fontSize: "1.05rem", color: "#14221b" }}>
                      🍲 {donation ? donation.food_type : `Claim #${claim.id}`}
                    </strong>
                    {donation && (
                      <span style={{ marginLeft: "8px", fontWeight: 700, color: "#1d63b8", fontSize: "0.95rem" }}>
                        ({donation.quantity} {donation.unit})
                      </span>
                    )}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    {claim.needs_volunteer && !hasVolunteer && (
                      <span style={{
                        fontSize: "0.72rem",
                        padding: "3px 8px",
                        borderRadius: "10px",
                        background: "#fef3c7",
                        color: "#9a5414",
                        fontWeight: 700,
                      }}>
                        ⏳ Volunteer Requested
                      </span>
                    )}
                    <span style={{
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      padding: "3px 10px",
                      borderRadius: "12px",
                      color: "white",
                      background: claim.status === "delivered" ? "#10b981" : claim.status === "picked_up" ? "#8b5cf6" : "#1d63b8",
                      textTransform: "uppercase",
                    }}>
                      {claim.status.replace("_", " ")}
                    </span>
                  </div>
                </div>

                {donation && (
                  <div style={{ fontSize: "0.85rem", color: "#475569", display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                    {donation.donor && (
                      <div>
                        👤 <strong>{t("ngo.donorDetails")}:</strong> {donation.donor.name} •{" "}
                        {donation.donor.phone ? (
                          <a href={`tel:${donation.donor.phone}`} style={{ color: "#1d63b8", textDecoration: "none", fontWeight: 600 }}>
                            📞 {donation.donor.phone}
                          </a>
                        ) : (
                          <span style={{ color: "#4b5b53" }}>No phone provided</span>
                        )}
                      </div>
                    )}
                    <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "6px" }}>
                      <span className="dash-mono" style={{ fontSize: "0.84rem" }}>
                        📍 <strong>{t("ngo.pickupCoordinates")}:</strong> {donation.pickup_lat?.toFixed(4) ?? 'N/A'}, {donation.pickup_lng?.toFixed(4) ?? 'N/A'}
                      </span>
                      <div className="dash-utility-row" style={{ borderTop: "none", paddingTop: 0, marginTop: 0 }}>
                        <a
                          href={buildGoogleMapsDirectionsUrl(donation.pickup_lat, donation.pickup_lng)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="dash-btn"
                          style={{
                            color: "#1d63b8",
                            background: "#eff6ff",
                            border: "1.5px solid #bfdbfe",
                          }}
                        >
                          🧭 {t("ngo.navigateMaps", "Navigate via Google Maps")}
                        </a>
                        <a
                          href={buildWhatsAppHandoffUrl({
                            phone: claim.volunteer?.phone || donation.donor?.phone,
                            foodType: donation.food_type,
                            quantity: donation.quantity,
                            unit: donation.unit,
                            lat: donation.pickup_lat,
                            lng: donation.pickup_lng,
                            address: donation.donor?.address,
                            handoffPin: claim.handoff_pin,
                            dietaryType: donation.dietary_type,
                            foodCategory: donation.food_category,
                            partnerName: claim.volunteer?.name || donation.donor?.name,
                          })}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="dash-btn"
                          style={{
                            color: "#ffffff",
                            background: "#16a34a",
                            border: "none",
                          }}
                        >
                          💬 {t("ngo.coordinateWhatsapp", "Coordinate on WhatsApp")}
                        </a>
                      </div>
                    </div>
                    {claim.handoff_pin && (
                      <div style={{ fontSize: "0.86rem", color: "#065f46", fontWeight: 600, marginTop: "4px" }}>
                        🔐 <strong>4-Digit Pickup PIN:</strong>{" "}
                        <code className="dash-mono" style={{ background: "#ecfdf5", padding: "3px 9px", borderRadius: "6px", border: "1px solid #a7f3d0", fontWeight: 700, fontSize: "0.96rem" }}>
                          {claim.handoff_pin}
                        </code>
                        {claim.pin_verified ? " ✅ Verified" : ""}
                      </div>
                    )}
                    {donation.image_url && (
                      <div style={{ marginTop: "0.4rem", display: "flex", alignItems: "center", gap: "10px" }}>
                        <img
                          src={donation.image_url}
                          alt="Packaging condition"
                          style={{
                            width: "80px",
                            height: "60px",
                            objectFit: "cover",
                            borderRadius: "6px",
                            border: "1px solid #cbd5e1",
                          }}
                        />
                        <span style={{ fontSize: "0.78rem", color: "#4b5b53" }}>
                          📸 Donor's food packaging photo
                        </span>
                      </div>
                    )}
                    {claim.delivery_photo && (
                      <div style={{ marginTop: "0.4rem", display: "flex", alignItems: "center", gap: "10px", background: "#f0fdf4", padding: "6px", borderRadius: "8px", border: "1px solid #bbf7d0" }}>
                        <img
                          src={claim.delivery_photo}
                          alt="Volunteer delivery proof"
                          style={{
                            width: "80px",
                            height: "60px",
                            objectFit: "cover",
                            borderRadius: "6px",
                            border: "1px solid #86efac",
                          }}
                        />
                        <div>
                          <div style={{ fontSize: "0.8rem", fontWeight: 700, color: "#166534" }}>
                            📸 Volunteer Delivery Confirmation Photo
                          </div>
                          <div style={{ fontSize: "0.74rem", color: "#15803d" }}>
                            Captured by courier during pickup / delivery
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* VOLUNTEER COORDINATION & LIVE TRACKING PANEL */}
                <div style={{
                  background: "#faf8f4",
                  borderRadius: "10px",
                  padding: "0.85rem",
                  border: "1px solid #e7e5df",
                  marginTop: "0.25rem",
                }}>
                  {hasVolunteer ? (
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "0.5rem" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <span style={{ fontSize: "1.2rem" }}>🚗</span>
                          <div>
                            <div style={{ fontWeight: 700, color: "#14221b", fontSize: "0.9rem" }}>
                              Volunteer Driver: {claim.volunteer?.name || "Assigned Volunteer Courier"}
                            </div>
                            <div style={{ fontSize: "0.8rem" }}>
                              {claim.volunteer?.phone ? (
                                <a href={`tel:${claim.volunteer.phone}`} style={{ color: "#c26d1f", fontWeight: 700, textDecoration: "none" }}>
                                  📞 Call Courier: {claim.volunteer.phone}
                                </a>
                              ) : (
                                <span style={{ color: "#4b5b53" }}>No phone provided</span>
                              )}
                            </div>
                          </div>
                        </div>

                        <button
                          onClick={() => setExpandedTrackingId(isTracking ? -1 : claim.id)}
                          style={{
                            background: isTracking ? "#14221b" : "#c26d1f",
                            color: "#ffffff",
                            border: "none",
                            borderRadius: "8px",
                            padding: "6px 12px",
                            fontSize: "0.8rem",
                            fontWeight: 700,
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "6px",
                          }}
                        >
                          🗺️ {isTracking ? "Hide Live Map" : "View Live Driver GPS Map"}
                        </button>
                      </div>

                      {/* Render Live Tracking Map */}
                      {isTracking && donation && (
                        <div style={{ marginTop: "0.75rem" }}>
                          <LiveTrackingMap
                            pickup={{
                              lat: donation.pickup_lat,
                              lng: donation.pickup_lng,
                              label: `${donation.food_type} (${donation.donor?.name || "Donor"})`,
                            }}
                            destination={{
                              lat: lat,
                              lng: lng,
                              label: appUser?.org_name || appUser?.name || "NGO Facility",
                            }}
                            volunteer={
                              claim.volunteer_lat && claim.volunteer_lng
                                ? {
                                    lat: claim.volunteer_lat,
                                    lng: claim.volunteer_lng,
                                    name: claim.volunteer?.name,
                                    phone: claim.volunteer?.phone || undefined,
                                    updatedAt: claim.volunteer_updated_at,
                                  }
                                : undefined
                            }
                            status={claim.status}
                            height="320px"
                          />
                        </div>
                      )}
                    </div>
                  ) : claim.needs_volunteer ? (
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <span className="pulse-dot" style={{ background: "#c26d1f" }} />
                        <span style={{ fontSize: "0.85rem", color: "#92400e", fontWeight: 600 }}>
                          Searching for nearby volunteer couriers...
                        </span>
                      </div>
                      <button
                        onClick={() => handleToggleVolunteerRequest(claim.id, false)}
                        disabled={actionLoadingId === claim.id}
                        style={{
                          background: "#ffffff",
                          border: "1px solid #cbd5e1",
                          color: "#4b5b53",
                          borderRadius: "6px",
                          padding: "4px 10px",
                          fontSize: "0.78rem",
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        Cancel Request (Pick Up Myself)
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                      {claim.status !== "delivered" && claim.status !== "cancelled" && (
                        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                          {claim.status === "pending" && (
                            <>
                              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                                {Boolean(claim.has_handoff_pin ?? claim.handoff_pin) && (
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    maxLength={4}
                                    placeholder={t("ngo.enterHandoffPin", "Enter Donor's 4-Digit PIN")}
                                    value={pinInputs[claim.id] || ""}
                                    onChange={(e) =>
                                      setPinInputs((prev) => ({
                                        ...prev,
                                        [claim.id]: e.target.value.replace(/\D/g, "").slice(0, 4),
                                      }))
                                    }
                                    style={{
                                      width: "175px",
                                      padding: "6px 10px",
                                      borderRadius: "7px",
                                      border: "1px solid #cbd5e1",
                                      fontSize: "0.82rem",
                                      fontWeight: 700,
                                    }}
                                  />
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleSelfPickupStatus(claim, "picked_up")}
                                  disabled={actionLoadingId === claim.id}
                                  style={{
                                    background: "#0d7a5f",
                                    color: "#ffffff",
                                    border: "none",
                                    borderRadius: "7px",
                                    padding: "6px 12px",
                                    fontSize: "0.8rem",
                                    fontWeight: 700,
                                    cursor: "pointer",
                                  }}
                                >
                                  ✅ Confirm Self-Pickup
                                </button>
                              </div>
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                                <span style={{ fontSize: "0.82rem", color: "#4b5b53" }}>
                                  Need help picking up this food?
                                </span>
                                <button
                                  onClick={() => handleToggleVolunteerRequest(claim.id, true)}
                                  disabled={actionLoadingId === claim.id}
                                  style={{
                                    background: "#c26d1f",
                                    color: "#ffffff",
                                    border: "none",
                                    borderRadius: "6px",
                                    padding: "5px 12px",
                                    fontSize: "0.8rem",
                                    fontWeight: 700,
                                    cursor: "pointer",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "4px",
                                  }}
                                >
                                  🚗 Request Volunteer Delivery
                                </button>
                              </div>
                            </>
                          )}
                          {claim.status === "picked_up" && (
                            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                              <button
                                type="button"
                                onClick={() => handleSelfPickupStatus(claim, "delivered")}
                                disabled={actionLoadingId === claim.id}
                                style={{
                                  background: "#1d63b8",
                                  color: "#ffffff",
                                  border: "none",
                                  borderRadius: "7px",
                                  padding: "6px 12px",
                                  fontSize: "0.8rem",
                                  fontWeight: 700,
                                  cursor: "pointer",
                                }}
                              >
                                🏁 Mark Shelter Received
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
        </div>
      )}
    </div>
  );
}

const statsCardStyle: React.CSSProperties = {
  background: "#ffffff",
  borderRadius: "14px",
  padding: "1.25rem",
  border: "1px solid #e7e5df",
  boxShadow: "0 2px 4px rgba(0,0,0,0.03)",
  textAlign: "center",
};

const styles = {
  controls: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem", flexWrap: "wrap" as const, gap: "0.5rem" },
  label: { fontSize: "0.9rem", fontWeight: 600 as const },
  select: { padding: "0.4rem", borderRadius: "4px", border: "1px solid #ddd", marginLeft: "0.5rem" },
  refreshBtn: { padding: "0.5rem 1rem", borderRadius: "6px", border: "1px solid #ddd", background: "white", cursor: "pointer", fontSize: "0.85rem" },
  warning: { background: "#fff3cd", border: "1px solid #ffc107", borderRadius: "8px", padding: "0.75rem", color: "#856404", fontSize: "0.85rem", marginBottom: "1rem" },
  error: { background: "#fee", border: "1px solid #fcc", borderRadius: "8px", padding: "0.75rem", color: "#c33", fontSize: "0.85rem", marginBottom: "1rem" },
  success: { background: "#efe", border: "1px solid #cfc", borderRadius: "8px", padding: "0.75rem", color: "#3a3", fontSize: "0.85rem", marginBottom: "1rem" },
  count: { color: "#666", fontSize: "0.85rem", textAlign: "center" as const, margin: "0.5rem 0" },
  detail: { background: "#f0f9ff", borderRadius: "16px", padding: "1.5rem", marginTop: "1rem", border: "2px solid #1d63b8", boxShadow: "0 10px 15px -3px rgba(0, 0, 0, 0.08)" },
  claimBtn: { padding: "0.6rem 1.5rem", borderRadius: "8px", border: "none", background: "#1d63b8", color: "white", fontSize: "0.9rem", fontWeight: 700, cursor: "pointer", marginRight: "0.5rem" },
  closeBtn: { padding: "0.6rem 1.5rem", borderRadius: "8px", border: "1px solid #cbd5e1", background: "white", cursor: "pointer", fontSize: "0.9rem", fontWeight: 600 },
  list: { display: "flex", flexDirection: "column" as const, gap: "0.5rem" },
  card: { background: "#ffffff", borderRadius: "10px", padding: "0.85rem 1.25rem", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" as const, gap: "0.5rem", border: "1px solid #e7e5df", boxShadow: "0 1px 3px rgba(0,0,0,0.05)" },
  qty: { color: "#1d63b8", fontWeight: 700, fontSize: "0.95rem" },
  expiry: { color: "#4b5b53", fontSize: "0.8rem" },
};
