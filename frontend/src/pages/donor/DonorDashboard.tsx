import { useState, useEffect, useCallback, useRef, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../contexts/AuthContext";
import { apiFetch } from "../../config/api";
import { useGeolocation } from "../../hooks/useGeolocation";
import LocationPicker from "../../components/Map/LocationPicker";
import { useRealtimeUpdates } from "../../hooks/useRealtimeUpdates";
import { blastPaperConfetti } from "../../utils/confetti";
import {
  buildGoogleMapsDirectionsUrl,
  buildWhatsAppHandoffUrl,
  formatExpiryCountdown,
} from "../../utils/handoff";

interface Donation {
  id: number;
  donor_id: number;
  food_type: string;
  food_category?: string | null;
  dietary_type?: string | null;
  storage_type?: string | null;
  hygiene_confirmed?: boolean;
  quantity: number;
  unit: string;
  expiry_time: string;
  status: string;
  pickup_lat: number;
  pickup_lng: number;
  image_url?: string | null;
  created_at: string;
}

interface DonorClaimInfo {
  id: number;
  donation_id: number;
  status: string;
  handoff_pin?: string | null;
  pin_verified?: boolean;
  needs_volunteer?: boolean;
  ngo?: {
    name?: string | null;
    org_name?: string | null;
    phone?: string | null;
    address?: string | null;
  } | null;
  volunteer?: {
    name?: string | null;
    phone?: string | null;
  } | null;
}

function getHoursUntil11Pm(): string {
  const now = new Date();
  const target = new Date(now);
  target.setHours(23, 0, 0, 0);
  if (target.getTime() <= now.getTime() + 1800000) {
    target.setDate(target.getDate() + 1);
  }
  const diffHours = Math.max(1, Math.round((target.getTime() - now.getTime()) / 3600000));
  return String(diffHours);
}

export default function DonorDashboard() {
  const { t } = useTranslation();
  const { appUser, token } = useAuth();
  const { lat, lng, isAutoDetected, refreshExactGps } = useGeolocation();

  const [foodType, setFoodType] = useState("");
  const [foodCategory, setFoodCategory] = useState("Cooked");
  const [dietaryType, setDietaryType] = useState("Veg");
  const [storageType, setStorageType] = useState("Hot");
  const [quantity, setQuantity] = useState("25");
  const [unit, setUnit] = useState("plates");
  const [expiryHours, setExpiryHours] = useState("2");
  const [hygieneConfirmed, setHygieneConfirmed] = useState(false);
  const [pickupLat, setPickupLat] = useState(lat);
  const [pickupLng, setPickupLng] = useState(lng);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [foodPhoto, setFoodPhoto] = useState<string | null>(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const manuallyPinned = useRef(false);

  // Client-side auto-downsampling for fast, lightweight base64 photo storage
  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setError("Please select an image file (JPEG, PNG, WebP).");
      return;
    }

    setPhotoUploading(true);
    const reader = new FileReader();
    reader.onerror = () => {
      setPhotoUploading(false);
      setError("Failed to read image file.");
    };
    reader.onload = (event) => {
      const img = new Image();
      img.onerror = () => {
        setPhotoUploading(false);
        setError("Failed to process image.");
      };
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
          const compressedDataUrl = canvas.toDataURL("image/jpeg", 0.78);
          setFoodPhoto(compressedDataUrl);
        }
        setPhotoUploading(false);
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  // Automatically update pickup coordinates when GPS/IP auto-detection succeeds on mount
  useEffect(() => {
    if (lat && lng && !manuallyPinned.current) {
      setPickupLat(lat);
      setPickupLng(lng);
    }
  }, [lat, lng]);

  const handleAutoDetect = async () => {
    setDetectingLocation(true);
    setError(null);
    try {
      const coords = await refreshExactGps();
      if (coords) {
        setPickupLat(coords.lat);
        setPickupLng(coords.lng);
        const accStr = coords.accuracy ? ` (~${Math.round(coords.accuracy)}m accuracy)` : "";
        setSuccess(
          `📍 Exact Live GPS Locked: ${coords.city || "Current Location"} (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})${accStr}`
        );
      }
    } catch {
      setError("Failed to auto-detect location. You can select coordinates directly on the map.");
    } finally {
      setDetectingLocation(false);
    }
  };
  const [myDonations, setMyDonations] = useState<Donation[]>([]);
  const [claimsByDonation, setClaimsByDonation] = useState<Record<number, DonorClaimInfo>>({});
  const [activeTab, setActiveTab] = useState<"overview" | "create" | "donations">("overview");
  const [statusFilter, setStatusFilter] = useState<"all" | "available" | "claimed" | "delivered">("all");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [liveNotice, setLiveNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showCelebration, setShowCelebration] = useState(false);

  const loadMyDonations = useCallback(async () => {
    try {
      const donationsEndpoint = appUser?.id
        ? `/donations/?donor_id=${appUser.id}`
        : "/donations/";
      const [donations, claims] = await Promise.all([
        apiFetch<Donation[]>(donationsEndpoint, { token }),
        appUser?.id
          ? apiFetch<DonorClaimInfo[]>(`/claims/?donor_id=${appUser.id}`, { token }).catch(() => [])
          : Promise.resolve([] as DonorClaimInfo[]),
      ]);
      setMyDonations(
        appUser?.id ? donations.filter((d) => d.donor_id === appUser.id) : donations
      );
      const claimMap: Record<number, DonorClaimInfo> = {};
      for (const c of claims) {
        if (c.status !== "cancelled" && !claimMap[c.donation_id]) {
          claimMap[c.donation_id] = c;
        }
      }
      setClaimsByDonation(claimMap);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load donations");
    }
  }, [appUser?.id, token]);

  const onClaimStatusUpdated = useCallback((claim: { donation_id: number; status: string }) => {
    setLiveNotice(`🔔 Real-time: Your donation #${claim.donation_id} status updated to "${claim.status}"!`);
    loadMyDonations();
  }, [loadMyDonations]);

  const { isConnected, isFallbackMode } = useRealtimeUpdates({
    onClaimStatusUpdated,
    onPollFallback: loadMyDonations,
    pollIntervalMs: 10000,
  });

  interface RecurringPattern {
    donor_id: number;
    food_type: string;
    food_category?: string | null;
    dietary_type?: string | null;
    storage_type?: string | null;
    typical_quantity: number;
    unit: string;
    day_name: string;
    consecutive_weeks: number;
    confidence: number;
    suggestion: string;
  }

  interface PredictionData {
    predicted_surplus_kg: number;
    confidence: number;
    model_status: string;
    message: string;
    recurring_patterns?: RecurringPattern[];
    top_suggestion?: string | null;
  }

  const [prediction, setPrediction] = useState<PredictionData | null>(null);

  const prefillFromPattern = (pattern: RecurringPattern) => {
    setFoodType(pattern.food_type);
    setQuantity(String(pattern.typical_quantity));
    setUnit(pattern.unit || "plates");
    if (pattern.food_category) setFoodCategory(pattern.food_category);
    if (pattern.dietary_type) setDietaryType(pattern.dietary_type);
    if (pattern.storage_type) setStorageType(pattern.storage_type);
    setActiveTab("create");
  };

  const loadPrediction = useCallback(async () => {
    if (!appUser?.id) return;
    try {
      const pred = await apiFetch<PredictionData>(`/predictions/${appUser.id}`, { token });
      setPrediction(pred);
    } catch {
      // Non-critical ML widget
    }
  }, [appUser?.id, token]);

  useEffect(() => {
    loadMyDonations();
    loadPrediction();
  }, [loadMyDonations, loadPrediction]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!foodType.trim()) {
      setError("Please fill in all fields");
      return;
    }

    if (!quantity || Number(quantity) <= 0 || Number.isNaN(Number(quantity))) {
      setError("Please enter a valid positive quantity");
      return;
    }

    if (!expiryHours || Number(expiryHours) <= 0 || Number.isNaN(Number(expiryHours))) {
      setError("Please specify a valid number of hours for expiry");
      return;
    }

    if (!hygieneConfirmed) {
      setError("Please confirm the food hygiene and safety check before posting.");
      return;
    }

    setLoading(true);
    try {
      const expiry = new Date(
        Date.now() + Number(expiryHours) * 3600000,
      ).toISOString();

      const donation = await apiFetch<Donation>(
        `/donations/?donor_id=${appUser?.id}`,
        {
          method: "POST",
          token,
          body: {
            food_type: foodType,
            food_category: foodCategory,
            dietary_type: dietaryType,
            storage_type: storageType,
            hygiene_confirmed: hygieneConfirmed,
            quantity: Number(quantity),
            unit,
            expiry_time: expiry,
            pickup_lat: pickupLat,
            pickup_lng: pickupLng,
            image_url: foodPhoto || undefined,
          },
        },
      );

      setMyDonations((prev) => [donation, ...prev]);
      setSuccess(t("donor.createdSuccess", { foodType }));
      setFoodType("");
      setQuantity("25");
      setFoodPhoto(null);
      setHygieneConfirmed(false);
      setActiveTab("overview");

      // Colorful blasting papers confetti celebration for food donor
      blastPaperConfetti({
        particleCount: 220,
        colors: ["#10b981", "#0d7a5f", "#34d399", "#f59e0b", "#3b82f6", "#ef4444", "#ec4899", "#8b5cf6"],
      });
      setShowCelebration(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create donation");
    } finally {
      setLoading(false);
    }
  };

  const totalKg = myDonations.reduce(
    (acc, d) => acc + (d.unit === "kg" ? Number(d.quantity) : Number(d.quantity) * 0.5),
    0
  );
  const totalMeals = Math.round(totalKg * 2);
  const co2Prevented = (totalKg * 2.5).toFixed(1);
  const availableCount = myDonations.filter((d) => d.status === "available").length;
  const activeCount = myDonations.filter(
    (d) => d.status === "claimed" || d.status === "picked_up"
  ).length;
  const deliveredCount = myDonations.filter((d) => d.status === "delivered").length;

  const filteredDonations = myDonations.filter((d) => {
    if (statusFilter === "all") return true;
    if (statusFilter === "available") return d.status === "available";
    if (statusFilter === "claimed")
      return d.status === "claimed" || d.status === "picked_up";
    if (statusFilter === "delivered") return d.status === "delivered";
    return true;
  });

  const quickCategories = [
    { label: "🍲 Cooked Meals", val: "Cooked Meals" },
    { label: "🍞 Bread & Bakery", val: "Fresh Bakery & Bread" },
    { label: "🥗 Fresh Produce", val: "Fresh Fruits & Vegetables" },
    { label: "📦 Packaged Food", val: "Packaged Dry Groceries" },
    { label: "🥛 Dairy", val: "Milk & Dairy Products" },
  ];

  const aiForecastBanner = prediction ? (
    <div
      style={{
        background: "linear-gradient(135deg, #ecfdf5 0%, #f0fdf4 100%)",
        border: "1px solid #a7f3d0",
        borderRadius: "14px",
        padding: "1rem 1.25rem",
        display: "flex",
        flexDirection: "column",
        gap: "0.4rem",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
        <span style={{ fontWeight: 800, color: "#065f46", fontSize: "0.95rem" }}>
          🤖 {t("donor.aiForecastTitle")}
        </span>
        <span
          style={{
            fontSize: "0.75rem",
            padding: "3px 10px",
            borderRadius: "12px",
            background: prediction.model_status === "trained_prediction" ? "#dcfce7" : "#fef3c7",
            color: prediction.model_status === "trained_prediction" ? "#166534" : "#92400e",
            fontWeight: 700,
          }}
        >
          {prediction.model_status === "trained_prediction" ? t("donor.personalizedModel") : t("donor.regionalBaseline")}
        </span>
      </div>
      <p style={{ margin: "2px 0 0", fontSize: "0.9rem", color: "#334155" }}>
        {t("donor.expectedSurplus")}{" "}
        <strong className="dash-mono" style={{ color: "#0d7a5f", fontSize: "1.1rem" }}>
          ~{prediction.predicted_surplus_kg} kg
        </strong>{" "}
        <span className="dash-mono" style={{ fontSize: "0.8rem", color: "#4b5b53" }}>
          ({t("donor.confidence")} {Math.round(prediction.confidence * 100)}%)
        </span>
      </p>
      {prediction.recurring_patterns && prediction.recurring_patterns.length > 0 && (
        <div style={{ marginTop: "8px", paddingTop: "10px", borderTop: "1px solid #a7f3d0", display: "flex", flexDirection: "column", gap: "8px" }}>
          {prediction.recurring_patterns.slice(0, 2).map((pat) => (
            <div
              key={`${pat.food_type}-${pat.day_name}`}
              style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}
            >
              <span style={{ fontSize: "0.85rem", color: "#065f46", fontWeight: 600 }}>
                🔥 <strong>{pat.consecutive_weeks}-week {pat.day_name} pattern:</strong> {pat.suggestion}
              </span>
              <button
                type="button"
                className="dash-btn"
                onClick={() => prefillFromPattern(pat)}
                style={{
                  background: "#0d7a5f",
                  color: "#ffffff",
                  border: "none",
                }}
              >
                ⚡ {t("donor.prefillRecurring", `Prefill ${pat.day_name} ${pat.food_type}`)}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  ) : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
      {/* Top Real-time Network Indicator */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "1.45rem", fontWeight: 800, color: "#14221b" }}>
            🍲 {t("donor.title")}
          </h2>
          <p style={{ margin: "2px 0 0", fontSize: "0.85rem", color: "#4b5b53" }}>
            Manage your surplus food donations and track pickups by local shelters.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span
            style={{
              fontSize: "0.75rem",
              padding: "5px 12px",
              borderRadius: "20px",
              background: isConnected ? "#ecfdf5" : isFallbackMode ? "#fef3c7" : "#f1f5f9",
              color: isConnected ? "#065f46" : isFallbackMode ? "#92400e" : "#475569",
              border: `1px solid ${isConnected ? "#a7f3d0" : isFallbackMode ? "#fde68a" : "#cbd5e1"}`,
              fontWeight: 700,
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            {isConnected ? `🟢 Live Network Active` : isFallbackMode ? `🟡 Syncing via Polling` : `⚪ Connecting...`}
          </span>
          <button
            onClick={() => setActiveTab(activeTab === "create" ? "overview" : "create")}
            style={{
              background: activeTab === "create" ? "#f1f5f9" : "#0d7a5f",
              color: activeTab === "create" ? "#14221b" : "#ffffff",
              border: activeTab === "create" ? "1px solid #cbd5e1" : "none",
              padding: "7px 16px",
              borderRadius: "10px",
              fontWeight: 700,
              fontSize: "0.85rem",
              cursor: "pointer",
              boxShadow: activeTab === "create" ? "none" : "0 2px 6px rgba(5, 150, 105, 0.3)",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            {activeTab === "create" ? "← Back to Homepage" : "➕ Donate Surplus Food"}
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

      {showCelebration && (
        <div
          style={{
            background: "linear-gradient(135deg, #0d7a5f 0%, #10b981 100%)",
            color: "#ffffff",
            padding: "1.25rem 1.5rem",
            borderRadius: "14px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            boxShadow: "0 8px 25px rgba(16, 185, 129, 0.35)",
            border: "2px solid #a7f3d0",
            marginBottom: "0.75rem",
            flexWrap: "wrap",
            gap: "12px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            <span style={{ fontSize: "2.4rem" }}>🎊</span>
            <div>
              <h4 style={{ margin: 0, fontSize: "1.2rem", fontWeight: 800 }}>
                🎉 Surplus Food Donated Successfully!
              </h4>
              <p style={{ margin: "4px 0 0", fontSize: "0.9rem", opacity: 0.95 }}>
                Local shelters and volunteer couriers have been alerted on their live surplus radar. Thank you for reducing food waste and feeding families!
              </p>
            </div>
          </div>
          <button
            onClick={() => setShowCelebration(false)}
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
      {success && <div style={styles.success}>✅ {success}</div>}

      {/* 1. IMPACT & OVERVIEW METRICS CARDS */}
      <div className="nn-kpi-grid">
        <div className="nn-kpi-card">
          <span className="nn-kpi-card__label">🍲 Total Donations Posted</span>
          <span className="nn-kpi-card__value">{myDonations.length}</span>
        </div>
        <div className="nn-kpi-card">
          <span className="nn-kpi-card__label">⚖️ Surplus Food Rescued</span>
          <span className="nn-kpi-card__value" style={{ color: "#0d7a5f" }}>{totalKg.toFixed(1)} kg</span>
        </div>
        <div className="nn-kpi-card">
          <span className="nn-kpi-card__label">🍽️ Meals Provided</span>
          <span className="nn-kpi-card__value" style={{ color: "#1d63b8" }}>~{totalMeals}</span>
        </div>
        <div className="nn-kpi-card">
          <span className="nn-kpi-card__label">🌿 CO₂ Emissions Saved</span>
          <span className="nn-kpi-card__value" style={{ color: "#085c47" }}>~{co2Prevented} kg</span>
        </div>
      </div>

      {/* 2. TAB CONTROLS */}
      <div className="dash-tabs" role="tablist" aria-label="Donor workspace sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "overview"}
          onClick={() => setActiveTab("overview")}
          className="dash-tab-btn"
          style={{
            background: activeTab === "overview" ? "#ffffff" : "transparent",
            border: `1.5px solid ${activeTab === "overview" ? "#a7f3d0" : "transparent"}`,
            color: activeTab === "overview" ? "#0d7a5f" : "#4b5b53",
            boxShadow: activeTab === "overview" ? "0 1px 3px rgba(20,34,27,0.06)" : "none",
          }}
        >
          <span>🏠 Overview Homepage</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "create"}
          onClick={() => setActiveTab("create")}
          className="dash-tab-btn"
          style={{
            background: activeTab === "create" ? "#ffffff" : "transparent",
            border: `1.5px solid ${activeTab === "create" ? "#a7f3d0" : "transparent"}`,
            color: activeTab === "create" ? "#0d7a5f" : "#4b5b53",
            boxShadow: activeTab === "create" ? "0 1px 3px rgba(20,34,27,0.06)" : "none",
          }}
        >
          <span>➕ Post Surplus Food</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "donations"}
          onClick={() => setActiveTab("donations")}
          className="dash-tab-btn"
          style={{
            background: activeTab === "donations" ? "#ffffff" : "transparent",
            border: `1.5px solid ${activeTab === "donations" ? "#a7f3d0" : "transparent"}`,
            color: activeTab === "donations" ? "#0d7a5f" : "#4b5b53",
            boxShadow: activeTab === "donations" ? "0 1px 3px rgba(20,34,27,0.06)" : "none",
          }}
        >
          <span>📋 My Donation Listings</span>
          <span
            className="dash-mono"
            style={{
              fontSize: "0.75rem",
              background: activeTab === "donations" ? "#ecfdf7" : "#e7e5df",
              color: activeTab === "donations" ? "#064e3b" : "#4b5b53",
              padding: "2px 8px",
              borderRadius: "12px",
            }}
          >
            {myDonations.length}
          </span>
        </button>
      </div>

      {/* TAB 0: HOMEPAGE OVERVIEW */}
      {activeTab === "overview" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
          {/* Welcome Action Hero Banner */}
          <div
            style={{
              background: "linear-gradient(135deg, #0d7a5f 0%, #085c47 100%)",
              borderRadius: "16px",
              padding: "2rem",
              color: "#ffffff",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "1.25rem",
              boxShadow: "0 4px 14px rgba(5, 150, 105, 0.25)",
            }}
          >
            <div style={{ maxWidth: "600px" }}>
              <div style={{ display: "inline-block", background: "rgba(255,255,255,0.2)", padding: "3px 10px", borderRadius: "12px", fontSize: "0.8rem", fontWeight: 700, marginBottom: "8px" }}>
                🌱 Food Donor Command Center
              </div>
              <h3 style={{ margin: "0 0 0.5rem", fontSize: "1.5rem", fontWeight: 800 }}>
                Welcome, {appUser?.org_name || appUser?.name}! 🍲
              </h3>
              <p style={{ margin: 0, fontSize: "0.92rem", opacity: 0.95, lineHeight: 1.5 }}>
                Your kitchen is actively connected to the NourishNet redistribution grid. Post your fresh surplus food batches and local shelters or volunteer couriers will pick them up before expiry.
              </p>
            </div>
            <button
              onClick={() => setActiveTab("create")}
              style={{
                background: "#ffffff",
                color: "#085c47",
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
              <span>➕ Donate Surplus Food</span>
              <span>→</span>
            </button>
          </div>

          {/* Active Listings & Information Board */}
          <div style={{ background: "#ffffff", borderRadius: "16px", padding: "1.5rem", border: "1px solid #e7e5df", boxShadow: "0 2px 8px rgba(0,0,0,0.04)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem", flexWrap: "wrap", gap: "0.5rem" }}>
              <div>
                <h4 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: "#14221b" }}>
                  📦 Active Food Listings & Real-Time Status
                </h4>
                <p style={{ margin: "2px 0 0", fontSize: "0.82rem", color: "#4b5b53" }}>
                  Live overview of meals currently published, claimed, or being transported.
                </p>
              </div>
              {myDonations.length > 0 && (
                <button
                  onClick={() => setActiveTab("donations")}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#0d7a5f",
                    fontWeight: 700,
                    fontSize: "0.85rem",
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  View All ({myDonations.length}) →
                </button>
              )}
            </div>

            {myDonations.length === 0 ? (
              <div style={{ textAlign: "center", padding: "2.5rem 1rem", background: "#faf8f4", borderRadius: "12px", border: "1px dashed #cbd5e1" }}>
                <div style={{ fontSize: "2.5rem", marginBottom: "0.5rem" }}>🥣</div>
                <h5 style={{ margin: "0 0 0.25rem", fontSize: "1rem", color: "#334155", fontWeight: 700 }}>No Active Donations Posted Yet</h5>
                <p style={{ margin: "0 0 1rem", fontSize: "0.82rem", color: "#4b5b53" }}>
                  Have surplus bread, cooked lunch, or fresh produce today? Post a batch to connect with local shelters immediately.
                </p>
                <button
                  onClick={() => setActiveTab("create")}
                  style={{
                    background: "#0d7a5f",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: "8px",
                    padding: "8px 18px",
                    fontWeight: 700,
                    fontSize: "0.85rem",
                    cursor: "pointer",
                  }}
                >
                  ➕ Post Your First Food Donation
                </button>
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "1rem" }}>
                {myDonations.slice(0, 4).map((d) => {
                  const activeClaim = claimsByDonation[d.id];
                  const countdown = formatExpiryCountdown(d.expiry_time);
                  const isExpiredAvailable = d.status === "available" && countdown.expired;
                  const displayStatus = isExpiredAvailable ? "expired" : d.status;
                  const contactPhone = activeClaim?.volunteer?.phone || activeClaim?.ngo?.phone;
                  const partnerLabel =
                    activeClaim?.volunteer?.name || activeClaim?.ngo?.org_name || activeClaim?.ngo?.name;
                  return (
                  <div
                    key={d.id}
                    className="nn-card"
                    style={{
                      borderRadius: "14px",
                      padding: "1.1rem",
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
                          {d.food_type}
                        </span>
                        <span
                          style={{
                            fontSize: "0.72rem",
                            fontWeight: 700,
                            padding: "3px 8px",
                            borderRadius: "12px",
                            background:
                              displayStatus === "available"
                                ? "#ecfdf5"
                                : displayStatus === "claimed"
                                ? "#eff6ff"
                                : displayStatus === "picked_up"
                                ? "#fffbeb"
                                : displayStatus === "expired"
                                ? "#f1f5f9"
                                : "#f0fdf4",
                            color:
                              displayStatus === "available"
                                ? "#065f46"
                                : displayStatus === "claimed"
                                ? "#1e40af"
                                : displayStatus === "picked_up"
                                ? "#9a5414"
                                : displayStatus === "expired"
                                ? "#475569"
                                : "#166534",
                            border: `1px solid ${
                              displayStatus === "available"
                                ? "#a7f3d0"
                                : displayStatus === "claimed"
                                ? "#bfdbfe"
                                : displayStatus === "picked_up"
                                ? "#fde68a"
                                : displayStatus === "expired"
                                ? "#cbd5e1"
                                : "#bbf7d0"
                            }`,
                            textTransform: "capitalize",
                          }}
                        >
                          {displayStatus === "available"
                            ? "🟢 Available"
                            : displayStatus === "expired"
                            ? "⌛ Expired"
                            : displayStatus === "claimed"
                            ? "🔵 Claimed by Shelter"
                            : displayStatus === "picked_up"
                            ? "🚗 In Transit"
                            : "✅ Delivered"}
                        </span>
                      </div>
                      <div style={{ fontSize: "0.85rem", color: "#475569" }}>
                        <strong>Quantity:</strong> {d.quantity} {d.unit}
                      </div>
                      <div style={{ fontSize: "0.78rem", color: "#4b5b53", marginTop: "4px" }}>
                        Expires: {new Date(d.expiry_time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </div>
                      {activeClaim?.handoff_pin && (d.status === "claimed" || d.status === "picked_up") && (
                        <div
                          style={{
                            marginTop: "12px",
                            paddingTop: "12px",
                            borderTop: "1px solid #e7e5df",
                            display: "flex",
                            flexDirection: "column",
                            gap: "10px",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                            <div>
                              <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "#064e3b" }}>
                                🔐 {t("donor.handoffPinTitle", "4-Digit Pickup Handoff PIN")}
                              </div>
                              <div style={{ fontSize: "0.75rem", color: "#4b5b53", marginTop: "2px" }}>
                                {partnerLabel ? `Partner: ${partnerLabel}` : "Share code at pickup"}
                                {activeClaim.pin_verified ? " · ✅ Verified" : ""}
                              </div>
                            </div>
                            <div className="nn-pin-badge">
                              <span className="nn-pin-badge__eyebrow">Handoff PIN</span>
                              <span className="nn-pin-badge__code">{activeClaim.handoff_pin}</span>
                            </div>
                          </div>

                          <div className="dash-btn-row">
                            <a
                              href={buildWhatsAppHandoffUrl({
                                phone: contactPhone,
                                foodType: d.food_type,
                                quantity: d.quantity,
                                unit: d.unit,
                                lat: d.pickup_lat,
                                lng: d.pickup_lng,
                                address: appUser?.address,
                                handoffPin: activeClaim.handoff_pin,
                                dietaryType: d.dietary_type,
                                foodCategory: d.food_category,
                                partnerName: partnerLabel,
                              })}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="dash-btn"
                              style={{
                                background: "#0d7a5f",
                                color: "#ffffff",
                                border: "none",
                                flex: 1,
                              }}
                            >
                              💬 {t("donor.coordinateWhatsapp", "Coordinate on WhatsApp")}
                            </a>
                          </div>
                        </div>
                      )}
                    </div>

                    <div style={{ fontSize: "0.75rem", color: "#94a3b8", borderTop: "1px solid #e7e5df", paddingTop: "6px" }}>
                      Posted: {new Date(d.created_at).toLocaleDateString()}
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* AI Surplus Forecast (Relocated to Donor Dashboard) */}
          {aiForecastBanner}

          {/* Safety, Packaging & Guidelines */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "1rem" }}>
            <div style={{ background: "#ffffff", borderRadius: "14px", padding: "1.25rem", border: "1px solid #e7e5df" }}>
              <div style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>🌡️</div>
              <h5 style={{ margin: "0 0 0.35rem", fontSize: "0.95rem", fontWeight: 700, color: "#14221b" }}>
                Temperature & Freshness Control
              </h5>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "#4b5b53", lineHeight: 1.5 }}>
                Keep prepared hot food above 60°C or chilled below 5°C before courier handover to maintain maximum nutrition and safety.
              </p>
            </div>

            <div style={{ background: "#ffffff", borderRadius: "14px", padding: "1.25rem", border: "1px solid #e7e5df" }}>
              <div style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>🍱</div>
              <h5 style={{ margin: "0 0 0.35rem", fontSize: "0.95rem", fontWeight: 700, color: "#14221b" }}>
                Clean Food-Grade Packaging
              </h5>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "#4b5b53", lineHeight: 1.5 }}>
                Pack meals in sealed, clean containers or boxes with food type and prep time marked to make distribution rapid for shelters.
              </p>
            </div>

            <div style={{ background: "#ffffff", borderRadius: "14px", padding: "1.25rem", border: "1px solid #e7e5df" }}>
              <div style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>🤝</div>
              <h5 style={{ margin: "0 0 0.35rem", fontSize: "0.95rem", fontWeight: 700, color: "#14221b" }}>
                Direct Courier Coordination
              </h5>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "#4b5b53", lineHeight: 1.5 }}>
                When a shelter claims your food, volunteer couriers receive pickup directions directly to your designated door.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: MY DONATIONS & TRACKING */}
      {activeTab === "donations" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          {/* Sub-filter chips */}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <span style={{ fontSize: "0.85rem", fontWeight: 700, color: "#4b5b53", marginRight: "4px" }}>Filter:</span>
            {[
              { id: "all", label: "All Donations", count: myDonations.length },
              { id: "available", label: "🟢 Available", count: availableCount },
              { id: "claimed", label: "🔵 Claimed / In Transit", count: activeCount },
              { id: "delivered", label: "✅ Delivered", count: deliveredCount },
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setStatusFilter(f.id as "all" | "available" | "claimed" | "delivered")}
                style={{
                  background: statusFilter === f.id ? "#0d7a5f" : "#ffffff",
                  color: statusFilter === f.id ? "#ffffff" : "#475569",
                  border: `1px solid ${statusFilter === f.id ? "#0d7a5f" : "#cbd5e1"}`,
                  borderRadius: "20px",
                  padding: "5px 14px",
                  fontSize: "0.8rem",
                  fontWeight: 600,
                  cursor: "pointer",
                  transition: "all 0.15s ease",
                }}
              >
                {f.label} ({f.count})
              </button>
            ))}
          </div>

          {filteredDonations.length === 0 ? (
            <div
              style={{
                background: "#ffffff",
                border: "2px dashed #cbd5e1",
                borderRadius: "16px",
                padding: "3.5rem 1.5rem",
                textAlign: "center",
              }}
            >
              <div style={{ fontSize: "3rem", marginBottom: "0.75rem" }}>🍲</div>
              <h3 style={{ margin: "0 0 0.5rem", fontSize: "1.25rem", color: "#14221b" }}>
                {statusFilter === "all" ? "No donations posted yet" : `No donations matching "${statusFilter}"`}
              </h3>
              <p style={{ margin: "0 auto 1.25rem", color: "#4b5b53", fontSize: "0.9rem", maxWidth: "420px" }}>
                {statusFilter === "all"
                  ? "Post your surplus cooked meals, bakery goods, or produce to share with local community shelters."
                  : "Try clearing your filter or post a new donation."}
              </p>
              <button
                onClick={() => setActiveTab("create")}
                style={{
                  background: "#0d7a5f",
                  color: "#ffffff",
                  border: "none",
                  padding: "10px 22px",
                  borderRadius: "10px",
                  fontSize: "0.95rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  boxShadow: "0 4px 10px rgba(5, 150, 105, 0.25)",
                }}
              >
                ➕ Post Food Donation Now
              </button>
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "1rem" }}>
              {filteredDonations.map((d) => {
                const activeClaim = claimsByDonation[d.id];
                const countdown = formatExpiryCountdown(d.expiry_time);
                const isExpiredAvailable = d.status === "available" && countdown.expired;
                const displayStatus = isExpiredAvailable ? "expired" : d.status;
                const contactPhone = activeClaim?.volunteer?.phone || activeClaim?.ngo?.phone;
                const partnerLabel =
                  activeClaim?.volunteer?.name || activeClaim?.ngo?.org_name || activeClaim?.ngo?.name;
                return (
                <div
                  key={d.id}
                  style={{
                    background: "#ffffff",
                    borderRadius: "14px",
                    padding: "1.25rem",
                    border: "1px solid #e7e5df",
                    boxShadow: "0 2px 6px rgba(0,0,0,0.04)",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    gap: "0.85rem",
                  }}
                >
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                      <h4 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800, color: "#14221b" }}>
                        {d.food_type}
                      </h4>
                      <span style={styles.status(displayStatus)}>
                        {displayStatus === "available"
                          ? "🟢 Available"
                          : displayStatus === "expired"
                          ? "⌛ Expired"
                          : displayStatus === "claimed"
                          ? "🔵 Claimed"
                          : displayStatus === "picked_up"
                          ? "🟡 In Transit"
                          : displayStatus === "delivered"
                          ? "✅ Delivered"
                          : displayStatus}
                      </span>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px", marginTop: "6px" }}>
                      <span style={{ fontSize: "1rem", fontWeight: 800, color: "#0d7a5f" }}>
                        📦 {d.quantity} {d.unit}
                      </span>
                      {(d.food_category || d.dietary_type || d.storage_type) && (
                        <span
                          style={{
                            fontSize: "0.75rem",
                            fontWeight: 700,
                            padding: "2px 8px",
                            borderRadius: "999px",
                            background: "#f3f0e8",
                            color: "#4b5b53",
                          }}
                        >
                          {[d.food_category, d.dietary_type, d.storage_type].filter(Boolean).join(" · ")}
                        </span>
                      )}
                      <span style={{ fontSize: "0.75rem", color: "#94a3b8" }}>•</span>
                      <span style={{ fontSize: "0.8rem", color: countdown.urgent ? "#c26d1f" : "#4b5b53", fontWeight: countdown.urgent ? 700 : 500 }}>
                        ⏰ {countdown.label}
                      </span>
                    </div>

                    {d.image_url && (
                      <div style={{ marginTop: "0.75rem" }}>
                        <img
                          src={d.image_url}
                          alt={d.food_type}
                          style={{
                            width: "100%",
                            height: "140px",
                            objectFit: "cover",
                            borderRadius: "10px",
                            border: "1px solid #e7e5df",
                          }}
                        />
                      </div>
                    )}
                  </div>

                  <div style={{ borderTop: "1px solid #f1f5f9", paddingTop: "0.85rem", display: "flex", flexDirection: "column", gap: "10px" }}>
                    <span className="dash-mono" style={{ fontSize: "0.8rem", color: "#475569" }}>
                      📍 Pickup: {d.pickup_lat != null ? Number(d.pickup_lat).toFixed(4) : "—"}, {d.pickup_lng != null ? Number(d.pickup_lng).toFixed(4) : "—"}
                    </span>

                    {activeClaim?.handoff_pin && (d.status === "claimed" || d.status === "picked_up") && (
                      <div
                        style={{
                          padding: "10px 12px",
                          background: "#ecfdf5",
                          borderRadius: "10px",
                          border: "1px solid #a7f3d0",
                          fontSize: "0.84rem",
                          color: "#065f46",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "10px",
                          flexWrap: "wrap",
                        }}
                      >
                        <span>
                          🔐 <strong>{t("donor.handoffPinTitle", "4-Digit Pickup Handoff PIN")}:</strong>{" "}
                          <code className="dash-mono" style={{ fontSize: "1rem", fontWeight: 700, background: "#ffffff", padding: "3px 9px", borderRadius: "6px", border: "1px solid #a7f3d0" }}>
                            {activeClaim.handoff_pin}
                          </code>
                          {activeClaim.pin_verified ? " ✅ Verified" : ""}
                        </span>
                      </div>
                    )}

                    <div className="dash-utility-row">
                      <a
                        href={buildGoogleMapsDirectionsUrl(d.pickup_lat, d.pickup_lng)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="dash-btn"
                        style={{
                          color: "#0d7a5f",
                          background: "#ecfdf5",
                          border: "1.5px solid #a7f3d0",
                        }}
                      >
                        🧭 {t("donor.navigateMaps", "Navigate via Google Maps")}
                      </a>
                      {activeClaim?.handoff_pin && (d.status === "claimed" || d.status === "picked_up") && (
                        <a
                          href={buildWhatsAppHandoffUrl({
                            phone: contactPhone,
                            foodType: d.food_type,
                            quantity: d.quantity,
                            unit: d.unit,
                            lat: d.pickup_lat,
                            lng: d.pickup_lng,
                            address: appUser?.address,
                            handoffPin: activeClaim.handoff_pin,
                            dietaryType: d.dietary_type,
                            foodCategory: d.food_category,
                            partnerName: partnerLabel,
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
                          💬 {t("donor.coordinateWhatsapp", "Coordinate on WhatsApp")}
                        </a>
                      )}
                    </div>

                    {d.status === "claimed" && (
                      <div
                        style={{
                          padding: "6px 10px",
                          background: "#eff6ff",
                          borderRadius: "8px",
                          border: "1px solid #bfdbfe",
                          fontSize: "0.8rem",
                          color: "#1e40af",
                          fontWeight: 600,
                        }}
                      >
                        🤝 <strong>Claimed by {activeClaim?.ngo?.org_name || activeClaim?.ngo?.name || "NGO"}!</strong>{" "}
                        {activeClaim?.volunteer?.name
                          ? `Volunteer ${activeClaim.volunteer.name} assigned.`
                          : "Pickup coordination underway."}
                      </div>
                    )}

                    {d.status === "picked_up" && (
                      <div
                        style={{
                          padding: "6px 10px",
                          background: "#fef3c7",
                          borderRadius: "8px",
                          border: "1px solid #fde68a",
                          fontSize: "0.8rem",
                          color: "#92400e",
                          fontWeight: 600,
                        }}
                      >
                        🚗 <strong>In Transit:</strong> Picked up and en route to shelter.
                      </div>
                    )}

                    {d.status === "delivered" && (
                      <div
                        style={{
                          padding: "6px 10px",
                          background: "#f0fdf4",
                          borderRadius: "8px",
                          border: "1px solid #bbf7d0",
                          fontSize: "0.8rem",
                          color: "#166534",
                          fontWeight: 600,
                        }}
                      >
                        ✅ <strong>Delivered!</strong> Meals distributed to shelter residents.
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

      {/* TAB 2: POST SURPLUS FOOD */}
      {activeTab === "create" && (
        <div style={{ background: "#ffffff", borderRadius: "16px", padding: "1.75rem", border: "1px solid #e7e5df", boxShadow: "0 2px 8px rgba(0,0,0,0.04)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
            <button
              onClick={() => setActiveTab("overview")}
              style={{
                background: "none",
                border: "none",
                color: "#0d7a5f",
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
            <span style={{ fontSize: "0.8rem", color: "#4b5b53" }}>Step 1 of 1: Batch Details & Location</span>
          </div>

          <h3 style={{ margin: "0 0 0.5rem", fontSize: "1.25rem", color: "#14221b", fontWeight: 800 }}>
            ➕ Post Surplus Food for Redistribution
          </h3>
          <p style={{ margin: "0 0 1.25rem", fontSize: "0.85rem", color: "#4b5b53" }}>
            Fill in details of your surplus food. It will immediately appear on the live radar for nearby verified shelters to claim.
          </p>

          {aiForecastBanner && <div style={{ marginBottom: "1.5rem" }}>{aiForecastBanner}</div>}

          {/* Quick Categories Selection */}
          <div style={{ marginBottom: "1.25rem" }}>
            <label style={{ ...styles.label, marginBottom: "6px" }}>⚡ Quick Select Category:</label>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {quickCategories.map((c) => (
                <button
                  type="button"
                  key={c.label}
                  onClick={() => setFoodType(c.val)}
                  style={{
                    background: foodType === c.val ? "#ecfdf5" : "#faf8f4",
                    color: foodType === c.val ? "#0d7a5f" : "#334155",
                    border: `1px solid ${foodType === c.val ? "#10b981" : "#e7e5df"}`,
                    borderRadius: "18px",
                    padding: "6px 14px",
                    fontSize: "0.85rem",
                    fontWeight: 600,
                    cursor: "pointer",
                    transition: "all 0.15s ease",
                  }}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleSubmit} style={styles.form}>
            <p style={{ margin: "0 0 0.25rem", color: "#4b5b53", fontSize: "0.86rem", fontWeight: 600 }}>
              ⚡ {t("donor.quickPostSubtitle", "Post surplus meals in under 30 seconds — with dietary tags & pickup window")}
            </p>

            {/* 1. Food Type, Category, Dietary & Storage */}
            <div style={styles.row}>
              <div style={styles.field}>
                <label style={styles.label}>{t("donor.foodType")} *</label>
                <input
                  type="text"
                  placeholder={t("donor.foodPlaceholder")}
                  value={foodType}
                  onChange={(e) => setFoodType(e.target.value)}
                  style={styles.input}
                  required
                />
              </div>
              <div style={styles.field}>
                <label style={styles.label}>{t("donor.foodCategoryLabel", "Preparation Type")}</label>
                <div className="dash-chip-group">
                  {["Cooked", "Raw", "Packaged"].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className="dash-chip"
                      onClick={() => setFoodCategory(cat)}
                      style={{
                        border: `1.5px solid ${foodCategory === cat ? "#0d7a5f" : "#cbd5e1"}`,
                        background: foodCategory === cat ? "#ecfdf5" : "#ffffff",
                        color: foodCategory === cat ? "#085c47" : "#475569",
                      }}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div style={styles.row}>
              <div style={styles.field}>
                <label style={styles.label}>{t("donor.dietaryTypeLabel", "Dietary Type")}</label>
                <div className="dash-chip-group">
                  {["Veg", "Non-Veg", "Vegan"].map((diet) => (
                    <button
                      key={diet}
                      type="button"
                      className="dash-chip"
                      onClick={() => setDietaryType(diet)}
                      style={{
                        border: `1.5px solid ${dietaryType === diet ? "#0d7a5f" : "#cbd5e1"}`,
                        background: dietaryType === diet ? "#ecfdf5" : "#ffffff",
                        color: dietaryType === diet ? "#085c47" : "#475569",
                      }}
                    >
                      {diet === "Veg" ? "🥬 Veg" : diet === "Non-Veg" ? "🍗 Non-Veg" : "🌱 Vegan"}
                    </button>
                  ))}
                </div>
              </div>
              <div style={styles.field}>
                <label style={styles.label}>{t("donor.storageTypeLabel", "Storage / Temp")}</label>
                <div className="dash-chip-group">
                  {["Hot", "Chilled", "Ambient"].map((temp) => (
                    <button
                      key={temp}
                      type="button"
                      className="dash-chip"
                      onClick={() => setStorageType(temp)}
                      style={{
                        border: `1.5px solid ${storageType === temp ? "#c26d1f" : "#cbd5e1"}`,
                        background: storageType === temp ? "#fffbeb" : "#ffffff",
                        color: storageType === temp ? "#9a5414" : "#475569",
                      }}
                    >
                      {temp}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 2. Quantity + Simple Portion Presets */}
            <div style={styles.row}>
              <div style={styles.field}>
                <label style={styles.label}>{t("donor.portionPresetLabel", "Quick Portion Presets")}</label>
                <div className="dash-chip-group" style={{ marginBottom: "10px" }}>
                  {[
                    { label: "10–25 meals", qty: "20" },
                    { label: "25–50 meals", qty: "40" },
                    { label: "50–100+ meals", qty: "80" },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className="dash-chip"
                      onClick={() => {
                        setQuantity(preset.qty);
                        setUnit("plates");
                      }}
                      style={{
                        border: `1.5px solid ${quantity === preset.qty && unit === "plates" ? "#0d7a5f" : "#cbd5e1"}`,
                        background: quantity === preset.qty && unit === "plates" ? "#ecfdf5" : "#faf8f4",
                        color: quantity === preset.qty && unit === "plates" ? "#085c47" : "#334155",
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <label style={styles.label}>{t("donor.quantity")} *</label>
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <input
                    type="number"
                    placeholder="25"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    style={{ ...styles.input, flex: 1 }}
                    min="0.1"
                    step="0.1"
                    required
                  />
                  <select
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    style={{ ...styles.input, width: "110px" }}
                  >
                    <option value="plates">plates</option>
                    <option value="kg">kg</option>
                    <option value="packets">packets</option>
                    <option value="boxes">boxes</option>
                    <option value="pieces">pieces</option>
                    <option value="liters">liters</option>
                  </select>
                </div>
              </div>

              {/* 3. Safe Pickup Window Quick Chips */}
              <div style={styles.field}>
                <label style={styles.label}>{t("donor.pickupWindowLabel", "Safe Pickup Window")}</label>
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "8px" }}>
                  {[
                    { label: "Next 1 Hour", hrs: "1" },
                    { label: "Next 2 Hours", hrs: "2" },
                    { label: "Next 4 Hours", hrs: "4" },
                    { label: "Until 11 PM", hrs: getHoursUntil11Pm() },
                  ].map((win) => (
                    <button
                      key={win.label}
                      type="button"
                      onClick={() => setExpiryHours(win.hrs)}
                      style={{
                        padding: "6px 12px",
                        borderRadius: "999px",
                        border: `1px solid ${expiryHours === win.hrs ? "#c26d1f" : "#cbd5e1"}`,
                        background: expiryHours === win.hrs ? "#fffbeb" : "#faf8f4",
                        color: expiryHours === win.hrs ? "#9a5414" : "#334155",
                        fontWeight: 700,
                        fontSize: "0.8rem",
                        cursor: "pointer",
                      }}
                    >
                      ⏱️ {win.label}
                    </button>
                  ))}
                </div>
                <label style={styles.label}>{t("donor.expiresHours")}</label>
                <input
                  type="number"
                  value={expiryHours}
                  onChange={(e) => setExpiryHours(e.target.value)}
                  style={styles.input}
                  min="1"
                  max="72"
                />
              </div>
            </div>

            <div style={styles.field}>
              <label style={{ ...styles.label, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span>📸 Food & Packaging Photo <span style={{ fontWeight: 400, color: "#4b5b53", fontSize: "0.8rem" }}>(Optional)</span></span>
                <span style={{ fontSize: "0.75rem", color: "#0d7a5f", fontWeight: 600 }}>Helps NGO & Volunteer inspect packaging</span>
              </label>
              {foodPhoto ? (
                <div style={{ position: "relative", display: "inline-block", marginTop: "0.35rem" }}>
                  <img
                    src={foodPhoto}
                    alt="Food packaging preview"
                    style={{
                      width: "140px",
                      height: "105px",
                      objectFit: "cover",
                      borderRadius: "10px",
                      border: "2px solid #10b981",
                      boxShadow: "0 2px 6px rgba(0,0,0,0.12)",
                      display: "block",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setFoodPhoto(null)}
                    style={{
                      position: "absolute",
                      top: "-8px",
                      right: "-8px",
                      background: "#ef4444",
                      color: "#fff",
                      border: "none",
                      borderRadius: "50%",
                      width: "24px",
                      height: "24px",
                      cursor: "pointer",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      boxShadow: "0 2px 4px rgba(0,0,0,0.2)",
                    }}
                    title="Remove photo"
                  >
                    ✕
                  </button>
                </div>
              ) : (
                <label
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "0.4rem",
                    padding: "1rem",
                    border: "2px dashed #cbd5e1",
                    borderRadius: "10px",
                    background: "#faf8f4",
                    cursor: "pointer",
                    transition: "border-color 0.2s, background 0.2s",
                    marginTop: "0.35rem",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderColor = "#10b981";
                    e.currentTarget.style.background = "#f0fdf4";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderColor = "#cbd5e1";
                    e.currentTarget.style.background = "#faf8f4";
                  }}
                >
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handlePhotoSelect}
                    style={{ display: "none" }}
                  />
                  <span style={{ fontSize: "1.5rem" }}>📷</span>
                  <span style={{ fontSize: "0.85rem", fontWeight: 600, color: "#334155" }}>
                    {photoUploading ? "Compressing photo..." : "Upload or take photo of packed food"}
                  </span>
                  <span style={{ fontSize: "0.75rem", color: "#94a3b8" }}>
                    Max size auto-compressed · JPG, PNG, WebP
                  </span>
                </label>
              )}
            </div>

            <div style={styles.field}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "6px" }}>
                <label style={{ ...styles.label, marginBottom: 0 }}>
                  {t("donor.pickupLocation")} {appUser?.address ? `(${appUser.address})` : ""}
                </label>
                <button
                  type="button"
                  onClick={handleAutoDetect}
                  disabled={detectingLocation}
                  style={{
                    background: "#ecfdf5",
                    color: "#085c47",
                    border: "1px solid #a7f3d0",
                    borderRadius: "8px",
                    padding: "5px 12px",
                    fontSize: "0.8rem",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  📍 {detectingLocation ? t("common.loading") : t("donor.useCurrentGps", "Use Current GPS Location")}
                </button>
              </div>
              <LocationPicker
                position={{ lat: pickupLat, lng: pickupLng }}
                onPositionChange={(newLat, newLng) => {
                  manuallyPinned.current = true;
                  setPickupLat(newLat);
                  setPickupLng(newLng);
                }}
                onDetectLocation={handleAutoDetect}
                isAutoDetected={isAutoDetected}
                detecting={detectingLocation}
              />
            </div>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                padding: "10px 12px",
                borderRadius: "10px",
                background: "#f0fdf4",
                border: "1px solid #bbf7d0",
                fontSize: "0.84rem",
                fontWeight: 600,
                color: "#14532d",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={hygieneConfirmed}
                onChange={(e) => setHygieneConfirmed(e.target.checked)}
                style={{ width: "16px", height: "16px", accentColor: "#0d7a5f" }}
              />
              <span>
                {t(
                  "donor.hygieneCheck",
                  "I confirm this food is freshly prepared, unspoiled, and safe for consumption."
                )}
              </span>
            </label>

            <button type="submit" style={styles.button} disabled={loading}>
              {loading ? t("donor.donating") : `🍽️ ${t("donor.donateButton")}`}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

const statusColors: Record<string, string> = {
  available: "#4caf50",
  claimed: "#2196f3",
  picked_up: "#f59e0b",
  delivered: "#4caf50",
  expired: "#9e9e9e",
  cancelled: "#f44336",
};

const styles = {
  form: { display: "flex", flexDirection: "column" as const, gap: "1rem" },
  row: { display: "flex", gap: "1rem", flexWrap: "wrap" as const },
  field: { flex: 1, minWidth: "200px" },
  label: { display: "block", fontSize: "0.85rem", fontWeight: 600, marginBottom: "4px", color: "#333" },
  input: { width: "100%", padding: "0.6rem", borderRadius: "6px", border: "1px solid #ddd", fontSize: "0.9rem", boxSizing: "border-box" as const },
  button: { padding: "0.8rem", borderRadius: "10px", border: "none", background: "#0d7a5f", color: "white", fontSize: "1rem", fontWeight: 700, cursor: "pointer", boxShadow: "0 2px 4px rgba(5, 150, 105, 0.2)" },
  error: { background: "#fee2e2", border: "1px solid #fca5a5", borderRadius: "8px", padding: "0.75rem", color: "#b91c1c", fontSize: "0.85rem", marginBottom: "1rem" },
  success: { background: "#ecfdf5", border: "1px solid #a7f3d0", borderRadius: "8px", padding: "0.75rem", color: "#065f46", fontSize: "0.85rem", marginBottom: "1rem" },
  hr: { border: "none", borderTop: "1px solid #e7e5df", margin: "2rem 0" },
  empty: { color: "#94a3b8", textAlign: "center" as const, padding: "2rem" },
  list: { display: "flex", flexDirection: "column" as const, gap: "0.5rem" },
  card: { background: "#ffffff", borderRadius: "10px", padding: "1rem 1.25rem", border: "1px solid #e7e5df", boxShadow: "0 1px 3px rgba(0,0,0,0.05)" },
  cardHeader: { display: "flex", justifyContent: "space-between", alignItems: "center" },
  cardInfo: { margin: "0.25rem 0 0", color: "#4b5b53", fontSize: "0.85rem" },
  status: (s: string) => ({
    fontSize: "0.75rem",
    fontWeight: 700,
    padding: "3px 10px",
    borderRadius: "12px",
    color: "white",
    background: statusColors[s] || "#4b5b53",
    textTransform: "uppercase" as const,
  }),
};
