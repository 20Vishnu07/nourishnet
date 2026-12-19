import { useState, useEffect, useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../contexts/AuthContext";
import { apiFetch } from "../../config/api";
import { useGeolocation } from "../../hooks/useGeolocation";
import { useRealtimeUpdates } from "../../hooks/useRealtimeUpdates";
import { blastPaperConfetti } from "../../utils/confetti";
import LiveTrackingMap from "../../components/Map/LiveTrackingMap";
import {
  buildGoogleMapsDirectionsUrl,
  buildWhatsAppHandoffUrl,
  formatExpiryCountdown,
} from "../../utils/handoff";

interface Donation {
  id: number;
  food_type: string;
  food_category?: string | null;
  dietary_type?: string | null;
  storage_type?: string | null;
  quantity: number;
  unit: string;
  status: string;
  pickup_lat: number;
  pickup_lng: number;
  expiry_time: string;
  image_url?: string | null;
  donor?: {
    name: string;
    phone?: string | null;
    address?: string | null;
  } | null;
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
  donation?: Donation | null;
  ngo?: {
    id: number;
    name: string;
    org_name?: string | null;
    phone?: string | null;
    address?: string | null;
  } | null;
}

export default function VolunteerDashboard() {
  const { t } = useTranslation();
  const { appUser, token } = useAuth();
  const {
    lat: userLat,
    lng: userLng,
    isAutoDetected,
    isGpsPrecise,
    refreshExactGps,
  } = useGeolocation();

  const [currentLat, setCurrentLat] = useState(userLat);
  const [currentLng, setCurrentLng] = useState(userLng);
  const [detectingGps, setDetectingGps] = useState(false);

  useEffect(() => {
    if (userLat && userLng) {
      setCurrentLat(userLat);
      setCurrentLng(userLng);
    }
  }, [userLat, userLng]);

  const [activeTab, setActiveTab] = useState<"overview" | "available" | "my_deliveries">("overview");
  const [claims, setClaims] = useState<Claim[]>([]);
  const [availableClaims, setAvailableClaims] = useState<Claim[]>([]);
  const [donationDetails, setDonationDetails] = useState<Record<number, Donation>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [liveNotice, setLiveNotice] = useState<string | null>(null);
  const [isSharingLocation, setIsSharingLocation] = useState(true);
  const [deliveryPhotoMap, setDeliveryPhotoMap] = useState<Record<number, string>>({});
  const [showMissionCelebration, setShowMissionCelebration] = useState(false);
  const [expandedMapClaimId, setExpandedMapClaimId] = useState<number | null>(null);
  const [pinInputs, setPinInputs] = useState<Record<number, string>>({});

  const locationWatchIdRef = useRef<number | null>(null);

  const loadClaims = useCallback(async () => {
    if (!appUser?.id) return;
    try {
      const result = await apiFetch<Claim[]>(
        `/claims/?volunteer_id=${appUser.id}`,
        { token },
      );
      setClaims(result);

      // Fetch donation details
      const details: Record<number, Donation> = {};
      for (const claim of result) {
        if (claim.donation) {
          details[claim.donation_id] = claim.donation;
        } else {
          try {
            const d = await apiFetch<Donation>(`/donations/${claim.donation_id}`, { token });
            details[claim.donation_id] = d;
          } catch {
            // ignore
          }
        }
      }
      setDonationDetails((prev) => ({ ...prev, ...details }));
    } catch (err) {
      console.warn("Failed to load volunteer claims:", err);
    }
  }, [appUser?.id, token]);

  const loadAvailableClaims = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch<Claim[]>(
        `/claims/?available_for_volunteer=true`,
        { token },
      );
      setAvailableClaims(result);

      const details: Record<number, Donation> = {};
      for (const claim of result) {
        if (claim.donation) {
          details[claim.donation_id] = claim.donation;
        } else {
          try {
            const d = await apiFetch<Donation>(`/donations/${claim.donation_id}`, { token });
            details[claim.donation_id] = d;
          } catch {
            // ignore
          }
        }
      }
      setDonationDetails((prev) => ({ ...prev, ...details }));
    } catch (err) {
      console.warn("Failed to load available volunteer deliveries:", err);
    } finally {
      setLoading(false);
    }
  }, [token]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadClaims(), loadAvailableClaims()]);
  }, [loadClaims, loadAvailableClaims]);

  const onClaimStatusUpdated = useCallback((claim: { id: number; status: string }) => {
    setLiveNotice(`🔔 Real-time: Claim #${claim.id} updated to status "${claim.status}"`);
    refreshAll();
  }, [refreshAll]);

  const onVolunteerRequestCreated = useCallback((claim: { id: number }) => {
    setLiveNotice(`🚨 Real-time: An NGO just requested a volunteer courier for claim #${claim.id}!`);
    refreshAll();
  }, [refreshAll]);

  const { isConnected, isFallbackMode } = useRealtimeUpdates({
    onClaimStatusUpdated,
    onVolunteerRequestCreated,
    onPollFallback: refreshAll,
    pollIntervalMs: 3000,
  });

  useEffect(() => {
    refreshAll();

    const handleSync = () => {
      refreshAll();
    };
    window.addEventListener("focus", handleSync);
    document.addEventListener("visibilitychange", handleSync);
    return () => {
      window.removeEventListener("focus", handleSync);
      document.removeEventListener("visibilitychange", handleSync);
    };
  }, [refreshAll]);

  // Post location update to backend for active delivery
  const postLocation = useCallback(
    async (claimId: number, lat: number, lng: number) => {
      try {
        await apiFetch(`/claims/${claimId}/location`, {
          method: "POST",
          token,
          body: { lat, lng },
        });
      } catch (err) {
        console.warn("Failed to stream volunteer location:", err);
      }
    },
    [token],
  );

  // Active delivery that needs location tracking
  const activeDelivery = claims.find(
    (c) => c.status === "assigned" || c.status === "picked_up",
  );
  const activeDeliveryId = activeDelivery?.id ?? null;

  // Real-time high-accuracy GPS streaming effect (keyed by ID so 3s polling doesn't restart GPS watch)
  useEffect(() => {
    if (!isSharingLocation || !activeDeliveryId) {
      if (locationWatchIdRef.current !== null) {
        navigator.geolocation.clearWatch(locationWatchIdRef.current);
        locationWatchIdRef.current = null;
      }
      return;
    }

    if ("geolocation" in navigator) {
      locationWatchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          setCurrentLat(pos.coords.latitude);
          setCurrentLng(pos.coords.longitude);
          postLocation(
            activeDeliveryId,
            pos.coords.latitude,
            pos.coords.longitude,
          );
        },
        (err) => {
          console.warn("GPS watch error:", err);
        },
        { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 },
      );
    }

    return () => {
      if (locationWatchIdRef.current !== null) {
        navigator.geolocation.clearWatch(locationWatchIdRef.current);
        locationWatchIdRef.current = null;
      }
    };
  }, [isSharingLocation, activeDeliveryId, postLocation]);

  const handleAutoDetectGps = async () => {
    setDetectingGps(true);
    setError(null);
    try {
      const coords = await refreshExactGps();
      if (coords) {
        setCurrentLat(coords.lat);
        setCurrentLng(coords.lng);
        const accStr = coords.accuracy ? ` (~${Math.round(coords.accuracy)}m accuracy)` : "";
        setSuccess(
          `🎯 Exact Live GPS Locked: ${coords.city || "Current Location"} (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})${accStr}`
        );
        if (activeDelivery) {
          await postLocation(activeDelivery.id, coords.lat, coords.lng);
        }
      }
    } catch {
      setError("Failed to acquire exact GPS location. Please check device location permissions.");
    } finally {
      setDetectingGps(false);
    }
  };

  // Accept a delivery request
  const handleAcceptDelivery = async (claimId: number) => {
    if (!appUser?.id) return;
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/claims/${claimId}/accept?volunteer_id=${appUser.id}`, {
        method: "POST",
        token,
      });
      setSuccess("🎉 Delivery accepted! You are now assigned to this pickup.");
      setActiveTab("my_deliveries");
      await refreshAll();

      // Immediately post initial location
      postLocation(claimId, currentLat, currentLng);

      // Colorful blasting papers confetti celebration for accepting delivery mission
      blastPaperConfetti({
        particleCount: 220,
        colors: ["#f59e0b", "#c26d1f", "#fbbf24", "#10b981", "#3b82f6", "#ef4444", "#ec4899", "#8b5cf6"],
      });
      setShowMissionCelebration(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to accept delivery");
    }
  };

  const handleVolunteerPhotoSelect = (claimId: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const MAX_SIZE = 800;
        let width = img.width;
        let height = img.height;
        if (width > height) {
          if (width > MAX_SIZE) {
            height = Math.round((height * MAX_SIZE) / width);
            width = MAX_SIZE;
          }
        } else {
          if (height > MAX_SIZE) {
            width = Math.round((width * MAX_SIZE) / height);
            height = MAX_SIZE;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL("image/jpeg", 0.78);
          setDeliveryPhotoMap((prev) => ({ ...prev, [claimId]: compressed }));
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const updateStatus = async (
    claim: Claim,
    newStatus: string,
    deliveryPhoto?: string | null,
  ) => {
    setError(null);
    setSuccess(null);
    const enteredPin = (pinInputs[claim.id] || "").trim();
    const requiresPin = Boolean(claim.has_handoff_pin ?? claim.handoff_pin);
    if (newStatus === "picked_up" && requiresPin && enteredPin.length !== 4) {
      setError("Please enter the donor's 4-digit pickup handoff PIN before confirming pickup.");
      return;
    }
    try {
      await apiFetch(`/claims/${claim.id}/status`, {
        method: "PATCH",
        token,
        body: {
          status: newStatus,
          delivery_photo: deliveryPhoto || undefined,
          ...(newStatus === "picked_up" && requiresPin
            ? { handoff_pin: enteredPin, verify_pin: true }
            : {}),
        },
      });
      setSuccess(t("volunteer.claimUpdated", { status: newStatus }));
      if (newStatus === "delivered") {
        blastPaperConfetti({
          particleCount: 150,
          colors: ["#10b981", "#34d399", "#0d7a5f"],
        });
      }
      setDeliveryPhotoMap((prev) => {
        const copy = { ...prev };
        delete copy[claim.id];
        return copy;
      });
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update status");
    }
  };

  const statusFlow: Record<string, { next: string; label: string; emoji: string }> = {
    pending: { next: "picked_up", label: t("volunteer.markPickedUp"), emoji: "📦" },
    assigned: { next: "picked_up", label: t("volunteer.markPickedUp"), emoji: "📦" },
    picked_up: { next: "delivered", label: t("volunteer.markDelivered"), emoji: "✅" },
  };

  const visibleAvailableClaims = availableClaims.filter((claim) => {
    const d = claim.donation ?? donationDetails[claim.donation_id];
    return !(d && (d.status === "expired" || formatExpiryCountdown(d.expiry_time).expired));
  });
  const completedClaims = claims.filter((c) => c.status === "delivered");
  const activeMissions = claims.filter((c) => c.status === "assigned" || c.status === "picked_up");
  const primaryActiveMission = activeMissions[0];
  const totalKgTransported = completedClaims.reduce((acc, c) => {
    const d = donationDetails[c.donation_id];
    return acc + (d ? (d.unit === "kg" ? Number(d.quantity) : Number(d.quantity) * 0.5) : 0);
  }, 0);
  const rankTitle = completedClaims.length >= 10 ? "🥇 Gold Champion" : completedClaims.length >= 3 ? "🥈 Silver Guardian" : "🥉 Bronze Courier";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
      {/* Top Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1.45rem", fontWeight: 800, color: "#14221b" }}>
            🚗 {t("volunteer.title")}
          </h2>
          <p style={{ margin: "2px 0 0", fontSize: "0.85rem", color: "#4b5b53" }}>
            Pick up surplus food from donors and transport it directly to local shelters in need.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span
            style={{
              fontSize: "0.75rem",
              padding: "5px 12px",
              borderRadius: "20px",
              background: isConnected ? "#fffbeb" : isFallbackMode ? "#fef3c7" : "#f1f5f9",
              color: isConnected ? "#9a5414" : isFallbackMode ? "#92400e" : "#475569",
              border: `1px solid ${isConnected ? "#fde68a" : isFallbackMode ? "#fde68a" : "#cbd5e1"}`,
              fontWeight: 700,
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            {isConnected ? `🟢 Live Network Active` : isFallbackMode ? `🟡 Syncing via Polling` : `⚪ Connecting...`}
          </span>
          <button
            onClick={() => setActiveTab(activeTab === "available" ? "overview" : "available")}
            style={{
              background: activeTab === "available" ? "#f1f5f9" : "#c26d1f",
              color: activeTab === "available" ? "#14221b" : "#ffffff",
              border: activeTab === "available" ? "1px solid #cbd5e1" : "none",
              padding: "7px 16px",
              borderRadius: "10px",
              fontWeight: 700,
              fontSize: "0.85rem",
              cursor: "pointer",
              boxShadow: activeTab === "available" ? "none" : "0 2px 6px rgba(217, 119, 6, 0.3)",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            {activeTab === "available" ? "← Back to Homepage" : "🚗 Available Delivery Missions"}
          </button>
        </div>
      </div>

      {liveNotice && (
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
          <span>{liveNotice}</span>
          <button
            onClick={() => setLiveNotice(null)}
            style={{ background: "none", border: "none", cursor: "pointer", color: "#1e40af", fontWeight: 700 }}
          >
            ✕
          </button>
        </div>
      )}

      {showMissionCelebration && (
        <div
          style={{
            background: "linear-gradient(135deg, #c26d1f 0%, #f59e0b 100%)",
            color: "#ffffff",
            padding: "1.25rem 1.5rem",
            borderRadius: "14px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            boxShadow: "0 8px 25px rgba(217, 119, 6, 0.35)",
            border: "2px solid #fde68a",
            marginBottom: "0.75rem",
            flexWrap: "wrap",
            gap: "12px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            <span style={{ fontSize: "2.4rem" }}>🎉</span>
            <div>
              <h4 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 800 }}>
                🎊 Delivery Mission Accepted! You Are A Hero!
              </h4>
              <p style={{ margin: "4px 0 0", fontSize: "0.9rem", opacity: 0.95 }}>
                Follow the live route and step-by-step directions below to pick up the food and deliver it to the shelter.
              </p>
            </div>
          </div>
          <button
            onClick={() => setShowMissionCelebration(false)}
            style={{
              background: "rgba(255,255,255,0.25)",
              border: "none",
              color: "#ffffff",
              borderRadius: "8px",
              padding: "7px 14px",
              cursor: "pointer",
              fontWeight: 700,
              fontSize: "0.85rem",
            }}
          >
            ✕ Dismiss
          </button>
        </div>
      )}

      {error && <div style={styles.error}>⚠️ {error}</div>}
      {success && <div style={styles.success}>{success}</div>}

      {/* 1. VOLUNTEER MILESTONES & STATS CARDS */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
          gap: "1rem",
        }}
      >
        <div style={statsCardStyle}>
          <div style={{ fontSize: "1.8rem", marginBottom: "0.25rem" }}>🎯</div>
          <div style={{ fontSize: "1.6rem", fontWeight: 800, color: "#c26d1f" }}>{completedClaims.length}</div>
          <div style={{ fontSize: "0.8rem", color: "#4b5b53", fontWeight: 600 }}>Missions Completed</div>
        </div>
        <div style={statsCardStyle}>
          <div style={{ fontSize: "1.8rem", marginBottom: "0.25rem" }}>🚗</div>
          <div style={{ fontSize: "1.6rem", fontWeight: 800, color: "#14221b" }}>{activeMissions.length}</div>
          <div style={{ fontSize: "0.8rem", color: "#4b5b53", fontWeight: 600 }}>Active Deliveries In Progress</div>
        </div>
        <div style={statsCardStyle}>
          <div style={{ fontSize: "1.8rem", marginBottom: "0.25rem" }}>📦</div>
          <div style={{ fontSize: "1.6rem", fontWeight: 800, color: "#0d7a5f" }}>~{totalKgTransported.toFixed(1)} kg</div>
          <div style={{ fontSize: "0.8rem", color: "#4b5b53", fontWeight: 600 }}>Food Rescued & Delivered</div>
        </div>
        <div style={statsCardStyle}>
          <div style={{ fontSize: "1.8rem", marginBottom: "0.25rem" }}>🏅</div>
          <div style={{ fontSize: "1.25rem", fontWeight: 800, color: "#9a5414" }}>{rankTitle}</div>
          <div style={{ fontSize: "0.8rem", color: "#4b5b53", fontWeight: 600 }}>Courier Status Tier</div>
        </div>
      </div>

      {/* PINNED ACTIVE MISSION COCKPIT */}
      {primaryActiveMission && (
        <div
          style={{
            background: "linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)",
            border: "2px solid #f59e0b",
            borderRadius: "14px",
            padding: "1.25rem 1.5rem",
            boxShadow: "0 4px 12px rgba(217, 119, 6, 0.12)",
            display: "flex",
            flexDirection: "column",
            gap: "0.75rem",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span className="pulse-dot" style={{ background: "#c26d1f" }} />
              <strong style={{ fontSize: "1.05rem", color: "#92400e" }}>
                🚨 Active Delivery Mission #{primaryActiveMission.id} in Progress
              </strong>
            </div>
            <button
              onClick={() => setActiveTab("my_deliveries")}
              style={{
                background: "#c26d1f",
                color: "#ffffff",
                border: "none",
                borderRadius: "8px",
                padding: "6px 14px",
                fontSize: "0.85rem",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Open Mission Cockpit & Complete →
            </button>
          </div>
          <div style={{ fontSize: "0.9rem", color: "#78350f" }}>
            Food: <strong>{donationDetails[primaryActiveMission.donation_id]?.food_type || `Mission #${primaryActiveMission.id}`}</strong>
            {donationDetails[primaryActiveMission.donation_id]
              ? ` (${donationDetails[primaryActiveMission.donation_id]!.quantity} ${donationDetails[primaryActiveMission.donation_id]!.unit})`
              : ""}
            {" • "}
            Status: <strong>{primaryActiveMission.status === "picked_up" ? "📦 Food Picked Up - Heading to Shelter" : "🚗 Assigned - Head to Donor for Pickup"}</strong>
          </div>
        </div>
      )}

      {/* GPS BAR */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem", flexWrap: "wrap", gap: "12px" }}>
        <span className="dash-mono" style={{
          fontSize: "0.8rem",
          color: isAutoDetected ? "#0d7a5f" : "#475569",
          fontWeight: 600,
          display: "inline-flex",
          alignItems: "center",
          gap: "6px",
          background: isAutoDetected ? "#ecfdf5" : "#f1f5f9",
          padding: "7px 14px",
          borderRadius: "8px",
          border: isAutoDetected ? "1px solid #a7f3d0" : "1px solid #e7e5df",
        }}>
          📍 {isAutoDetected ? "Location Auto-Detected" : "Volunteer Location"}: {currentLat.toFixed(4)}, {currentLng.toFixed(4)}
        </span>

        <div className="dash-btn-row">
          <button
            type="button"
            className="dash-btn"
            onClick={handleAutoDetectGps}
            disabled={detectingGps}
            style={{
              background: detectingGps ? "#94a3b8" : "#c26d1f",
              color: "#ffffff",
              border: "none",
              cursor: detectingGps ? "not-allowed" : "pointer",
            }}
          >
            {detectingGps ? "⏳ Detecting..." : "🎯 Auto-Detect / Recalibrate GPS"}
          </button>
          <button
            type="button"
            className="dash-btn"
            onClick={refreshAll}
            style={{ background: "#ffffff", color: "#14221b", border: "1.5px solid #cbd5e1" }}
            disabled={loading || detectingGps}
          >
            {loading ? t("common.loading") : `🔄 ${t("common.refresh")}`}
          </button>
        </div>
      </div>

      {/* TABS NAVIGATION */}
      <div className="dash-tabs" role="tablist" aria-label="Volunteer workspace sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "overview"}
          className="dash-tab-btn"
          onClick={() => setActiveTab("overview")}
          style={{
            background: activeTab === "overview" ? "#ffffff" : "transparent",
            border: `1.5px solid ${activeTab === "overview" ? "#fed7aa" : "transparent"}`,
            color: activeTab === "overview" ? "#c26d1f" : "#4b5b53",
            boxShadow: activeTab === "overview" ? "0 1px 3px rgba(20,34,27,0.06)" : "none",
          }}
        >
          <span>🏠 Overview Homepage</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "available"}
          className="dash-tab-btn"
          onClick={() => setActiveTab("available")}
          style={{
            background: activeTab === "available" ? "#ffffff" : "transparent",
            border: `1.5px solid ${activeTab === "available" ? "#fed7aa" : "transparent"}`,
            color: activeTab === "available" ? "#c26d1f" : "#4b5b53",
            boxShadow: activeTab === "available" ? "0 1px 3px rgba(20,34,27,0.06)" : "none",
          }}
        >
          <span>📍 Open Delivery Requests</span>
          <span className="dash-mono" style={{
            background: activeTab === "available" ? "#fff7ed" : "#e7e5df",
            color: activeTab === "available" ? "#7c2d12" : "#4b5b53",
            padding: "2px 8px",
            borderRadius: "12px",
            fontSize: "0.75rem",
          }}>
            {visibleAvailableClaims.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "my_deliveries"}
          className="dash-tab-btn"
          onClick={() => setActiveTab("my_deliveries")}
          style={{
            background: activeTab === "my_deliveries" ? "#ffffff" : "transparent",
            border: `1.5px solid ${activeTab === "my_deliveries" ? "#fed7aa" : "transparent"}`,
            color: activeTab === "my_deliveries" ? "#c26d1f" : "#4b5b53",
            boxShadow: activeTab === "my_deliveries" ? "0 1px 3px rgba(20,34,27,0.06)" : "none",
          }}
        >
          <span>🚗 My Deliveries</span>
          <span className="dash-mono" style={{
            background: activeTab === "my_deliveries" ? "#fff7ed" : "#e7e5df",
            color: activeTab === "my_deliveries" ? "#7c2d12" : "#4b5b53",
            padding: "2px 8px",
            borderRadius: "12px",
            fontSize: "0.75rem",
          }}>
            {claims.length}
          </span>
        </button>
      </div>

      {/* TAB 0: VOLUNTEER OVERVIEW HOMEPAGE */}
      {activeTab === "overview" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
          {/* Welcome Action Hero Banner */}
          <div
            style={{
              background: "linear-gradient(135deg, #c26d1f 0%, #9a5414 100%)",
              borderRadius: "16px",
              padding: "2rem",
              color: "#ffffff",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "1.25rem",
              boxShadow: "0 4px 14px rgba(217, 119, 6, 0.25)",
            }}
          >
            <div style={{ maxWidth: "600px" }}>
              <div style={{ display: "inline-block", background: "rgba(255,255,255,0.2)", padding: "3px 10px", borderRadius: "12px", fontSize: "0.8rem", fontWeight: 700, marginBottom: "8px" }}>
                🚗 Volunteer Courier Command Center
              </div>
              <h3 style={{ margin: "0 0 0.5rem", fontSize: "1.5rem", fontWeight: 800 }}>
                Welcome, {appUser?.name}! ⚡
              </h3>
              <p style={{ margin: 0, fontSize: "0.92rem", opacity: 0.95, lineHeight: 1.5 }}>
                Help rescue surplus food from local restaurants and banquet halls and deliver it to shelters in need. Accept available rescue missions, follow live GPS routes, and make an immediate community impact.
              </p>
            </div>
            <button
              onClick={() => setActiveTab("available")}
              style={{
                background: "#ffffff",
                color: "#9a5414",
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
              <span>🚗 Available Delivery Missions</span>
              <span>→</span>
            </button>
          </div>

          {/* Active Mission Cockpit Card */}
          <div style={{ background: "#ffffff", borderRadius: "16px", padding: "1.5rem", border: "1px solid #e7e5df", boxShadow: "0 2px 8px rgba(0,0,0,0.04)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem", flexWrap: "wrap", gap: "0.5rem" }}>
              <div>
                <h4 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: "#14221b" }}>
                  📍 Active Mission Cockpit & Live Status
                </h4>
                <p style={{ margin: "2px 0 0", fontSize: "0.82rem", color: "#4b5b53" }}>
                  Step-by-step progress for deliveries currently assigned to you.
                </p>
              </div>
              {claims.length > 0 && (
                <button
                  onClick={() => setActiveTab("my_deliveries")}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#c26d1f",
                    fontWeight: 700,
                    fontSize: "0.85rem",
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  View All Deliveries ({claims.length}) →
                </button>
              )}
            </div>

            {primaryActiveMission ? (
              <div
                style={{
                  background: "linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)",
                  border: "2px solid #f59e0b",
                  borderRadius: "14px",
                  padding: "1.25rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "1rem",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "0.5rem" }}>
                  <div>
                    <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "#9a5414", background: "#fde68a", padding: "3px 8px", borderRadius: "10px" }}>
                      ⚡ Mission #{primaryActiveMission.id} in Progress
                    </span>
                    <h5 style={{ margin: "6px 0 2px", fontSize: "1.1rem", fontWeight: 800, color: "#14221b" }}>
                      {donationDetails[primaryActiveMission.donation_id]?.food_type || "Surplus Food Rescue"}
                    </h5>
                    <p style={{ margin: 0, fontSize: "0.85rem", color: "#475569" }}>
                      Quantity: <strong>{donationDetails[primaryActiveMission.donation_id]?.quantity} {donationDetails[primaryActiveMission.donation_id]?.unit}</strong>
                    </p>
                  </div>

                  <span
                    style={{
                      fontSize: "0.8rem",
                      fontWeight: 700,
                      padding: "4px 12px",
                      borderRadius: "12px",
                      background: primaryActiveMission.status === "picked_up" ? "#ecfdf5" : "#eff6ff",
                      color: primaryActiveMission.status === "picked_up" ? "#065f46" : "#1e40af",
                      border: `1px solid ${primaryActiveMission.status === "picked_up" ? "#a7f3d0" : "#bfdbfe"}`,
                    }}
                  >
                    {primaryActiveMission.status === "picked_up" ? "🚗 On Route to Shelter" : "📍 Heading to Donor"}
                  </span>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.75rem", background: "#ffffff", padding: "1rem", borderRadius: "10px", border: "1px solid #fed7aa" }}>
                  <div>
                    <div style={{ fontSize: "0.75rem", fontWeight: 700, color: "#4b5b53" }}>1. PICKUP POINT (Donor)</div>
                    <div style={{ fontSize: "0.88rem", fontWeight: 700, color: "#14221b", marginTop: "2px" }}>
                      {donationDetails[primaryActiveMission.donation_id]?.donor?.name || "Registered Food Donor"}
                    </div>
                    {donationDetails[primaryActiveMission.donation_id]?.donor?.phone && (
                      <a href={`tel:${donationDetails[primaryActiveMission.donation_id]?.donor?.phone}`} style={{ fontSize: "0.8rem", color: "#1d63b8", textDecoration: "none", fontWeight: 600 }}>
                        📞 {donationDetails[primaryActiveMission.donation_id]?.donor?.phone}
                      </a>
                    )}
                  </div>

                  <div>
                    <div style={{ fontSize: "0.75rem", fontWeight: 700, color: "#4b5b53" }}>2. DROPOFF POINT (Shelter)</div>
                    <div style={{ fontSize: "0.88rem", fontWeight: 700, color: "#14221b", marginTop: "2px" }}>
                      {primaryActiveMission.ngo?.org_name || primaryActiveMission.ngo?.name || "Local Community Shelter"}
                    </div>
                    {primaryActiveMission.ngo?.phone && (
                      <a href={`tel:${primaryActiveMission.ngo?.phone}`} style={{ fontSize: "0.8rem", color: "#1d63b8", textDecoration: "none", fontWeight: 600 }}>
                        📞 {primaryActiveMission.ngo?.phone}
                      </a>
                    )}
                  </div>
                </div>

                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "flex-end" }}>
                  <button
                    onClick={() => setActiveTab("my_deliveries")}
                    style={{
                      background: "#c26d1f",
                      color: "#ffffff",
                      border: "none",
                      borderRadius: "8px",
                      padding: "8px 16px",
                      fontWeight: 700,
                      fontSize: "0.85rem",
                      cursor: "pointer",
                    }}
                  >
                    Open Live Delivery Cockpit & Camera →
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ textAlign: "center", padding: "2.5rem 1rem", background: "#faf8f4", borderRadius: "12px", border: "1px dashed #cbd5e1" }}>
                <div style={{ fontSize: "2.5rem", marginBottom: "0.5rem" }}>🚗</div>
                <h5 style={{ margin: "0 0 0.25rem", fontSize: "1rem", color: "#334155", fontWeight: 700 }}>No Active Delivery In Progress</h5>
                <p style={{ margin: "0 0 1rem", fontSize: "0.82rem", color: "#4b5b53" }}>
                  Explore the open missions pool to claim a delivery and bring fresh meals to hungry families.
                </p>
                <button
                  onClick={() => setActiveTab("available")}
                  style={{
                    background: "#c26d1f",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: "8px",
                    padding: "8px 18px",
                    fontWeight: 700,
                    fontSize: "0.85rem",
                    cursor: "pointer",
                  }}
                >
                  🚗 View Available Rescue Missions ({visibleAvailableClaims.length})
                </button>
              </div>
            )}
          </div>

          {/* Courier Safety & Thermal Bag Standards */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "1rem" }}>
            <div style={{ background: "#ffffff", borderRadius: "14px", padding: "1.25rem", border: "1px solid #e7e5df" }}>
              <div style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>🧊</div>
              <h5 style={{ margin: "0 0 0.35rem", fontSize: "0.95rem", fontWeight: 700, color: "#14221b" }}>
                Temperature Protection
              </h5>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "#4b5b53", lineHeight: 1.5 }}>
                Carry thermal insulated delivery bags or clean containers to keep cooked meals warm or chilled during travel.
              </p>
            </div>

            <div style={{ background: "#ffffff", borderRadius: "14px", padding: "1.25rem", border: "1px solid #e7e5df" }}>
              <div style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>⚡</div>
              <h5 style={{ margin: "0 0 0.35rem", fontSize: "0.95rem", fontWeight: 700, color: "#14221b" }}>
                Direct Route Transit
              </h5>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "#4b5b53", lineHeight: 1.5 }}>
                Head straight from the donor to the shelter dropoff within 30-45 minutes to guarantee peak nutrition and taste.
              </p>
            </div>

            <div style={{ background: "#ffffff", borderRadius: "14px", padding: "1.25rem", border: "1px solid #e7e5df" }}>
              <div style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>📸</div>
              <h5 style={{ margin: "0 0 0.35rem", fontSize: "0.95rem", fontWeight: 700, color: "#14221b" }}>
                Dropoff Photo Verification
              </h5>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "#4b5b53", lineHeight: 1.5 }}>
                Snap a clear confirmation photo of the food batch handed over at the shelter to complete your mission and earn courier points!
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: AVAILABLE DELIVERIES */}
      {activeTab === "available" && (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
            <button
              onClick={() => setActiveTab("overview")}
              style={{
                background: "none",
                border: "none",
                color: "#c26d1f",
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
            <span style={{ fontSize: "0.8rem", color: "#4b5b53" }}>Available Surplus Delivery Dispatches</span>
          </div>

          {visibleAvailableClaims.length === 0 ? (
            <div style={styles.empty}>
              <div style={{ fontSize: "2.5rem", marginBottom: "0.5rem" }}>🌿</div>
              <h3 style={{ margin: "0 0 0.5rem", color: "#334155" }}>No open delivery requests</h3>
              <p style={{ color: "#4b5b53", fontSize: "0.88rem", margin: 0 }}>
                When NGOs claim food and request a volunteer courier, available deliveries will appear here in real time!
              </p>
            </div>
          ) : (
            <div style={styles.list}>
              {[...visibleAvailableClaims]
                .sort((a, b) => {
                  const da = donationDetails[a.donation_id];
                  const db = donationDetails[b.donation_id];
                  const ta = da ? new Date(da.expiry_time).getTime() : Number.MAX_SAFE_INTEGER;
                  const tb = db ? new Date(db.expiry_time).getTime() : Number.MAX_SAFE_INTEGER;
                  return ta - tb;
                })
                .map((claim) => {
                const donation = donationDetails[claim.donation_id];
                const countdown = donation ? formatExpiryCountdown(donation.expiry_time) : null;
                return (
                  <div key={claim.id} style={{ ...styles.card, borderLeft: "5px solid #c26d1f" }}>
                    <div style={styles.cardHeader}>
                      <div>
                        <strong style={{ fontSize: "1.05rem", color: "#14221b" }}>
                          🍲 {donation ? donation.food_type : `Claim #${claim.id}`}
                        </strong>
                        {donation && (
                          <span style={{ marginLeft: "8px", fontWeight: 700, color: "#c26d1f" }}>
                            ({donation.quantity} {donation.unit})
                          </span>
                        )}
                        {donation && (donation.food_category || donation.dietary_type || donation.storage_type) && (
                          <span style={{ marginLeft: "8px", fontSize: "0.75rem", fontWeight: 700, color: "#4b5b53", background: "#f3f0e8", padding: "2px 8px", borderRadius: "999px" }}>
                            {[donation.food_category, donation.dietary_type, donation.storage_type].filter(Boolean).join(" · ")}
                          </span>
                        )}
                      </div>
                      <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                        {countdown && (
                          <span style={{
                            background: countdown.urgent ? "#fef3c7" : "#ecfdf5",
                            color: countdown.urgent ? "#9a5414" : "#085c47",
                            padding: "3px 9px",
                            borderRadius: "12px",
                            fontSize: "0.74rem",
                            fontWeight: 800,
                          }}>
                            ⏰ {countdown.label}
                          </span>
                        )}
                        <span style={{
                          background: "#fef3c7",
                          color: "#9a5414",
                          padding: "3px 10px",
                          borderRadius: "12px",
                          fontSize: "0.75rem",
                          fontWeight: 700,
                          textTransform: "uppercase",
                        }}>
                          Needs Courier
                        </span>
                      </div>
                    </div>

                    {donation && (
                      <div style={styles.cardBody}>
                        {donation.donor && (
                          <p style={{ margin: "4px 0" }}>
                            👤 <strong>Pickup from Donor:</strong> {donation.donor.name} •{" "}
                            {donation.donor.phone ? (
                              <a href={`tel:${donation.donor.phone}`} style={{ color: "#c26d1f", fontWeight: 700, textDecoration: "none" }}>
                                📞 {donation.donor.phone}
                              </a>
                            ) : (
                              <span style={{ color: "#4b5b53" }}>No phone provided</span>
                            )}
                          </p>
                        )}
                        {claim.ngo && (
                          <p style={{ margin: "4px 0" }}>
                            🏢 <strong>Deliver to NGO:</strong> {claim.ngo.org_name || claim.ngo.name}
                            {claim.ngo.phone && ` • 📞 ${claim.ngo.phone}`}
                          </p>
                        )}
                        <p style={{ margin: "4px 0", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                          <span>
                            📍 <strong>Pickup Location:</strong> {donation.pickup_lat.toFixed(4)}, {donation.pickup_lng.toFixed(4)}
                          </span>
                          <a
                            href={`https://www.google.com/maps/dir/?api=1&origin=${currentLat},${currentLng}&destination=${donation.pickup_lat},${donation.pickup_lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              background: "#fef3c7",
                              color: "#9a5414",
                              border: "1px solid #fde68a",
                              padding: "2px 8px",
                              borderRadius: "6px",
                              fontWeight: 700,
                              fontSize: "0.8rem",
                              textDecoration: "none",
                            }}
                          >
                            🗺️ Preview Route
                          </a>
                        </p>
                        {donation.image_url && (
                          <div style={{ marginTop: "0.5rem", padding: "0.5rem", background: "#fff", borderRadius: "8px", border: "1px solid #fde68a", display: "flex", alignItems: "center", gap: "10px" }}>
                            <img
                              src={donation.image_url}
                              alt="Packaging condition"
                              style={{
                                width: "70px",
                                height: "52px",
                                objectFit: "cover",
                                borderRadius: "6px",
                                border: "1px solid #cbd5e1",
                                flexShrink: 0,
                              }}
                            />
                            <div>
                              <div style={{ fontSize: "0.8rem", fontWeight: 700, color: "#92400e" }}>
                                📸 Packaging Condition
                              </div>
                              <div style={{ fontSize: "0.74rem", color: "#4b5b53" }}>
                                Check package size & form before driving
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div style={{ marginTop: "0.75rem", paddingTop: "0.5rem", borderTop: "1px solid #f1f5f9" }}>
                      <button
                        onClick={() => handleAcceptDelivery(claim.id)}
                        style={{
                          ...styles.actionBtn,
                          background: "#0d7a5f",
                          fontSize: "0.9rem",
                          padding: "0.65rem 1.5rem",
                        }}
                      >
                        🚀 Accept This Delivery
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: MY DELIVERIES */}
      {activeTab === "my_deliveries" && (
        <div>
          {claims.length === 0 && !loading && (
            <div style={styles.empty}>
              <p>{t("volunteer.noClaimsYet")}</p>
              <p style={{ fontSize: "0.85rem", color: "#999" }}>
                Switch to "Open Delivery Requests" to claim available deliveries!
              </p>
            </div>
          )}

          <div style={styles.list}>
            {claims.map((claim) => {
              const donation = donationDetails[claim.donation_id];
              const nextAction = statusFlow[claim.status];
              const isCurrentActive = claim.status === "assigned" || claim.status === "picked_up";
              const requiresPin = Boolean(claim.has_handoff_pin ?? claim.handoff_pin);

              return (
                <div key={claim.id} style={styles.card}>
                  <div style={styles.cardHeader}>
                    <strong>
                      {donation ? donation.food_type : `Donation #${claim.donation_id}`}
                    </strong>
                    <span style={styles.statusBadge(claim.status)}>
                      {claim.status.replace("_", " ")}
                    </span>
                  </div>

                  {donation && (
                    <div style={styles.cardBody}>
                      <p>
                        📦 <strong>Quantity:</strong> {donation.quantity} {donation.unit}
                      </p>
                      {donation.donor && (
                        <p>
                          👤 <strong>Donor:</strong> {donation.donor.name} •{" "}
                          {donation.donor.phone ? (
                            <a href={`tel:${donation.donor.phone}`} style={{ color: "#c26d1f", fontWeight: 700, textDecoration: "none" }}>
                              📞 {donation.donor.phone}
                            </a>
                          ) : (
                            <span style={{ color: "#4b5b53" }}>No phone provided</span>
                          )}
                        </p>
                      )}
                      {claim.ngo && (
                        <p>
                          🏢 <strong>NGO Destination:</strong> {claim.ngo.org_name || claim.ngo.name}
                          {claim.ngo.phone && ` • 📞 ${claim.ngo.phone}`}
                        </p>
                      )}
                      <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "6px" }}>
                        <span className="dash-mono" style={{ fontSize: "0.84rem" }}>
                          📍 {t("volunteer.location")}: {donation.pickup_lat.toFixed(4)},{" "}
                          {donation.pickup_lng.toFixed(4)}
                        </span>
                        <div className="dash-utility-row" style={{ borderTop: "none", paddingTop: 0, marginTop: 0 }}>
                          <a
                            href={buildGoogleMapsDirectionsUrl(donation.pickup_lat, donation.pickup_lng)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="dash-btn"
                            style={{
                              background: "#fffbeb",
                              color: "#9a5414",
                              border: "1.5px solid #fde68a",
                            }}
                          >
                            🧭 {t("volunteer.navigateMaps", "Navigate via Google Maps")}
                          </a>
                          <a
                            href={buildWhatsAppHandoffUrl({
                              phone: donation.donor?.phone || claim.ngo?.phone,
                              foodType: donation.food_type,
                              quantity: donation.quantity,
                              unit: donation.unit,
                              lat: donation.pickup_lat,
                              lng: donation.pickup_lng,
                              address: donation.donor?.address,
                              dietaryType: donation.dietary_type,
                              foodCategory: donation.food_category,
                              partnerName: donation.donor?.name || claim.ngo?.org_name || claim.ngo?.name,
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
                            💬 {t("volunteer.coordinateWhatsapp", "Coordinate on WhatsApp")}
                          </a>
                        </div>
                      </div>
                      <p>
                        ⏰ {t("volunteer.expires")}: {new Date(donation.expiry_time).toLocaleString()}
                      </p>
                      {donation.image_url && (
                        <div style={{ marginTop: "0.5rem", padding: "0.5rem", background: "#faf8f4", borderRadius: "8px", border: "1px solid #cbd5e1", display: "flex", alignItems: "center", gap: "10px" }}>
                          <img
                            src={donation.image_url}
                            alt="Packaging condition"
                            style={{
                              width: "70px",
                              height: "52px",
                              objectFit: "cover",
                              borderRadius: "6px",
                              border: "1px solid #cbd5e1",
                              flexShrink: 0,
                            }}
                          />
                          <div>
                            <div style={{ fontSize: "0.8rem", fontWeight: 700, color: "#334155" }}>
                              📸 Visual Package Reference
                            </div>
                            <div style={{ fontSize: "0.74rem", color: "#4b5b53" }}>
                              Verify this package when collecting from donor
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* LIVE LOCATION STREAMING CONTROLS */}
                  {isCurrentActive && (
                    <div style={{
                      background: "#fffbeb",
                      border: "1px solid #fef3c7",
                      borderRadius: "10px",
                      padding: "0.75rem 1rem",
                      marginTop: "0.75rem",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "8px",
                    }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <span className="pulse-dot" style={{ background: isSharingLocation ? "#c26d1f" : "#94a3b8" }} />
                        <span style={{ fontSize: "0.82rem", color: "#92400e", fontWeight: 600 }}>
                          {isSharingLocation
                            ? "📡 Live GPS Broadcasting Active (Streaming to NGO)"
                            : "Live GPS Broadcasting Paused"}
                        </span>
                      </div>

                      <div className="dash-btn-row">
                        <button
                          type="button"
                          className="dash-btn"
                          onClick={handleAutoDetectGps}
                          disabled={detectingGps}
                          style={{
                            background: isGpsPrecise ? "#0d7a5f" : "#ffffff",
                            border: `1.5px solid ${isGpsPrecise ? "#0d7a5f" : "#c26d1f"}`,
                            color: isGpsPrecise ? "#ffffff" : "#9a5414",
                            cursor: detectingGps ? "not-allowed" : "pointer",
                          }}
                          title="Lock onto highest precision device GPS coordinates"
                        >
                          {detectingGps ? "⏳ Locking GPS..." : isGpsPrecise ? "🎯 GPS Locked ✓" : "🎯 Lock Exact GPS"}
                        </button>

                        <button
                          type="button"
                          className="dash-btn"
                          onClick={() => setIsSharingLocation(!isSharingLocation)}
                          style={{
                            background: "#ffffff",
                            border: "1.5px solid #c26d1f",
                            color: "#9a5414",
                          }}
                        >
                          {isSharingLocation ? "Pause GPS" : "Resume GPS"}
                        </button>

                        <button
                          type="button"
                          className="dash-btn"
                          onClick={() => setExpandedMapClaimId(expandedMapClaimId === claim.id ? null : claim.id)}
                          style={{
                            background: expandedMapClaimId === claim.id ? "#14221b" : "#ffffff",
                            border: "1.5px solid #14221b",
                            color: expandedMapClaimId === claim.id ? "#ffffff" : "#14221b",
                          }}
                        >
                          🗺️ {expandedMapClaimId === claim.id ? "Hide Route Map" : "View Route Map"}
                        </button>
                      </div>
                    </div>
                  )}

                  {isCurrentActive && expandedMapClaimId === claim.id && donation && (
                    <div style={{ marginTop: "0.75rem" }}>
                      <LiveTrackingMap
                        pickup={{
                          lat: donation.pickup_lat,
                          lng: donation.pickup_lng,
                          label: `${donation.food_type} (${donation.donor?.name || "Donor"})`,
                        }}
                        volunteer={{
                          lat: currentLat,
                          lng: currentLng,
                          name: appUser?.name || "You",
                          phone: appUser?.phone || undefined,
                        }}
                        status={claim.status}
                        height="280px"
                      />
                    </div>
                  )}

                    {/* OPTIONAL DELIVERY / PICKUP PHOTO UPLOAD */}
                    {nextAction && (
                      <div style={{
                        margin: "0.75rem 0",
                        padding: "0.6rem 0.85rem",
                        background: "#faf8f4",
                        border: "1px dashed #cbd5e1",
                        borderRadius: "8px",
                      }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
                          <span style={{ fontSize: "0.8rem", fontWeight: 700, color: "#334155" }}>
                            📸 {nextAction.next === "picked_up" ? "Pickup Package Photo (Optional)" : "Delivery Confirmation Photo (Optional)"}
                          </span>
                          {deliveryPhotoMap[claim.id] && (
                            <button
                              type="button"
                              onClick={() => setDeliveryPhotoMap((prev) => {
                                const copy = { ...prev };
                                delete copy[claim.id];
                                return copy;
                              })}
                              style={{ background: "none", border: "none", color: "#ef4444", fontSize: "0.75rem", cursor: "pointer", fontWeight: 600 }}
                            >
                              ✕ Remove Photo
                            </button>
                          )}
                        </div>

                        {deliveryPhotoMap[claim.id] ? (
                          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                            <img
                              src={deliveryPhotoMap[claim.id]}
                              alt="Attached photo"
                              style={{ width: "65px", height: "48px", objectFit: "cover", borderRadius: "6px", border: "1.5px solid #10b981" }}
                            />
                            <span style={{ fontSize: "0.75rem", color: "#0d7a5f", fontWeight: 600 }}>
                              ✓ Photo attached — will be shared with NGO upon confirming below!
                            </span>
                          </div>
                        ) : (
                          <label style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "6px",
                            cursor: "pointer",
                            fontSize: "0.78rem",
                            color: "#1d63b8",
                            fontWeight: 600,
                            padding: "4px 8px",
                            background: "#eff6ff",
                            borderRadius: "6px",
                            border: "1px solid #bfdbfe",
                          }}>
                            <span>📷 Take / Upload Photo</span>
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              onChange={(e) => handleVolunteerPhotoSelect(claim.id, e)}
                              style={{ display: "none" }}
                            />
                          </label>
                        )}
                      </div>
                    )}

                    {claim.delivery_photo && (
                      <div style={{ marginTop: "0.5rem", padding: "0.5rem", background: "#f0fdf4", borderRadius: "8px", border: "1px solid #bbf7d0", display: "flex", alignItems: "center", gap: "10px" }}>
                        <img
                          src={claim.delivery_photo}
                          alt="Delivery confirmation"
                          style={{ width: "70px", height: "52px", objectFit: "cover", borderRadius: "6px", border: "1px solid #86efac" }}
                        />
                        <div>
                          <div style={{ fontSize: "0.8rem", fontWeight: 700, color: "#166534" }}>
                            📸 Delivery Confirmation Photo
                          </div>
                          <div style={{ fontSize: "0.74rem", color: "#15803d" }}>
                            Saved and transmitted to NGO & Food Donor
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="dash-btn-row" style={{ marginTop: "1rem", paddingTop: "12px", borderTop: "1px solid #ece8de" }}>
                      {nextAction && nextAction.next === "picked_up" && requiresPin && (
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={4}
                          className="dash-mono"
                          placeholder={t("volunteer.enterHandoffPin", "Enter 4-Digit Handoff PIN")}
                          value={pinInputs[claim.id] || ""}
                          onChange={(e) =>
                            setPinInputs((prev) => ({
                              ...prev,
                              [claim.id]: e.target.value.replace(/\D/g, "").slice(0, 4),
                            }))
                          }
                          style={{
                            minHeight: "40px",
                            padding: "8px 12px",
                            borderRadius: "10px",
                            border: "1.5px solid #cbd5e1",
                            fontSize: "0.9rem",
                            fontWeight: 700,
                            width: "210px",
                          }}
                        />
                      )}
                      {nextAction && (
                        <button
                          className="dash-btn"
                          onClick={() => updateStatus(claim, nextAction.next, deliveryPhotoMap[claim.id])}
                          style={{
                            background: "#c26d1f",
                            color: "#ffffff",
                            border: "none",
                            boxShadow: "0 2px 6px rgba(194, 109, 31, 0.25)",
                          }}
                        >
                          {nextAction.emoji}{" "}
                          {nextAction.next === "picked_up" && requiresPin
                            ? t("volunteer.verifyAndPickup", "Verify PIN & Mark Picked Up")
                            : nextAction.label}
                        </button>
                      )}
                      {claim.status === "delivered" && (
                        <span style={styles.done}>✅ {t("volunteer.completed")}</span>
                      )}
                    </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

const statusColors: Record<string, string> = {
  pending: "#2196f3",
  assigned: "#ff9800",
  picked_up: "#f59e0b",
  delivered: "#4caf50",
  cancelled: "#f44336",
};

const styles = {
  error: { background: "#fee", border: "1px solid #fcc", borderRadius: "8px", padding: "0.75rem", color: "#c33", fontSize: "0.85rem", marginBottom: "1rem" },
  success: { background: "#efe", border: "1px solid #cfc", borderRadius: "8px", padding: "0.75rem", color: "#3a3", fontSize: "0.85rem", marginBottom: "1rem" },
  refreshBtn: { padding: "0.5rem 1rem", borderRadius: "6px", border: "1px solid #ddd", background: "white", cursor: "pointer", fontSize: "0.85rem", marginBottom: "1rem" },
  empty: { textAlign: "center" as const, padding: "3rem", color: "#666" },
  list: { display: "flex", flexDirection: "column" as const, gap: "0.75rem" },
  card: { background: "#ffffff", borderRadius: "14px", padding: "1.25rem", border: "1px solid #e7e5df", boxShadow: "0 2px 4px rgba(0,0,0,0.05)" },
  cardHeader: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" },
  cardBody: { fontSize: "0.85rem", color: "#475569", lineHeight: 1.6 },
  cardActions: { marginTop: "0.75rem", display: "flex", alignItems: "center", gap: "0.5rem" },
  actionBtn: { padding: "0.55rem 1.35rem", borderRadius: "8px", border: "none", background: "#c26d1f", color: "white", fontSize: "0.85rem", fontWeight: 700, cursor: "pointer", boxShadow: "0 2px 4px rgba(217, 119, 6, 0.2)" },
  done: { color: "#0d7a5f", fontWeight: 700, fontSize: "0.9rem" },
  statusBadge: (s: string) => ({
    fontSize: "0.75rem",
    fontWeight: 700,
    padding: "3px 10px",
    borderRadius: "12px",
    color: "white",
    background: statusColors[s] || "#4b5b53",
    textTransform: "uppercase" as const,
  }),
};

const statsCardStyle: React.CSSProperties = {
  background: "#ffffff",
  borderRadius: "14px",
  padding: "1.25rem",
  border: "1px solid #e7e5df",
  boxShadow: "0 2px 4px rgba(0,0,0,0.03)",
  textAlign: "center",
};
