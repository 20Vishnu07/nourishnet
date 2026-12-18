import { useEffect, useMemo, useState } from "react";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import { type LatLngExpression } from "leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { formatExpiryCountdown } from "../../utils/handoff";

L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
});

export interface PublicSurplusPin {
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
  created_at: string;
}

const availablePinIcon = L.divIcon({
  className: "public-surplus-marker",
  html: `<div style="
    background:#0d7a5f;
    color:#fff;
    width:34px;
    height:34px;
    border-radius:50%;
    display:flex;
    align-items:center;
    justify-content:center;
    font-size:16px;
    border:2.5px solid #ffffff;
    box-shadow:0 4px 10px rgba(13,122,95,0.42);
  ">🍲</div>`,
  iconSize: [34, 34],
  iconAnchor: [17, 17],
  popupAnchor: [0, -18],
});

const rescuedPinIcon = L.divIcon({
  className: "public-surplus-marker",
  html: `<div style="
    background:#c26d1f;
    color:#fff;
    width:32px;
    height:32px;
    border-radius:50%;
    display:flex;
    align-items:center;
    justify-content:center;
    font-size:15px;
    border:2.5px solid #ffffff;
    box-shadow:0 4px 10px rgba(194,109,31,0.38);
  ">✓</div>`,
  iconSize: [32, 32],
  iconAnchor: [16, 16],
  popupAnchor: [0, -18],
});

function FitPreviewPins({ pins }: { pins: PublicSurplusPin[] }) {
  const map = useMap();

  useEffect(() => {
    const t = setTimeout(() => map.invalidateSize(), 180);
    const firstPin = pins[0];
    if (pins.length === 1 && firstPin) {
      map.setView([firstPin.pickup_lat, firstPin.pickup_lng], 13);
    } else if (pins.length > 1) {
      const bounds = L.latLngBounds(pins.map((p) => [p.pickup_lat, p.pickup_lng]));
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 13 });
    }
    return () => clearTimeout(t);
  }, [map, pins]);

  return null;
}

interface PublicSurplusMapProps {
  pins: PublicSurplusPin[];
  loading: boolean;
}

export default function PublicSurplusMap({ pins, loading }: PublicSurplusMapProps) {
  const { t } = useTranslation();
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const visiblePins = useMemo(
    () =>
      pins.filter(
        (p) => !(p.status === "available" && formatExpiryCountdown(p.expiry_time).expired)
      ),
    [pins]
  );

  const defaultCenter: LatLngExpression = useMemo(() => {
    const firstPin = visiblePins[0];
    if (firstPin) {
      return [firstPin.pickup_lat, firstPin.pickup_lng];
    }
    return [13.0827, 80.2707];
  }, [visiblePins]);

  const sortedFeed = useMemo(() => {
    const avail = visiblePins.filter((p) => p.status === "available");
    const rescued = visiblePins.filter((p) => p.status !== "available");
    return [...avail, ...rescued].slice(0, 5);
  }, [visiblePins]);

  return (
    <div className="public-map-grid">
      <div className="public-map-canvas-wrap">
        <MapContainer
          center={defaultCenter}
          zoom={12}
          scrollWheelZoom={false}
          style={{ height: "100%", width: "100%", minHeight: "360px" }}
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <FitPreviewPins pins={visiblePins} />

          {visiblePins.map((pin) => {
            const isAvailable = pin.status === "available";
            const countdown = formatExpiryCountdown(pin.expiry_time);
            return (
              <Marker
                key={pin.id}
                position={[pin.pickup_lat, pin.pickup_lng]}
                icon={isAvailable ? availablePinIcon : rescuedPinIcon}
                eventHandlers={{
                  click: () => setSelectedId(pin.id),
                }}
              >
                <Popup>
                  <div style={{ fontSize: "0.84rem", lineHeight: 1.45, minWidth: "165px" }}>
                    <strong style={{ color: "#14221b", display: "block", marginBottom: "4px" }}>
                      {pin.food_type}
                    </strong>
                    <div style={{ color: "#0d7a5f", fontWeight: 700 }}>
                      {pin.quantity} {pin.unit}
                    </div>
                    {(pin.food_category || pin.dietary_type || pin.storage_type) && (
                      <div style={{ color: "#4b5b53", fontSize: "0.76rem", marginTop: "3px" }}>
                        {[pin.food_category, pin.dietary_type, pin.storage_type]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    )}
                    <div
                      style={{
                        marginTop: "6px",
                        fontSize: "0.75rem",
                        fontWeight: 700,
                        color: isAvailable ? "#0d7a5f" : "#c26d1f",
                      }}
                    >
                      {isAvailable
                        ? `${t("landing.availableNow", "Available Now")} (${countdown.label})`
                        : t("landing.rescuedTag", "Rescued / In Progress")}
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}
        </MapContainer>

        {!loading && visiblePins.length === 0 && (
          <div className="public-map-empty-overlay">
            <strong>{t("landing.liveMapEmptyTitle", "Live Surplus Radar Ready")}</strong>
            <span>
              {t(
                "landing.liveMapEmptyDesc",
                "Active surplus food pins and recent community rescues appear here in real time."
              )}
            </span>
            <Link to="/login?mode=signup&role=donor" className="landing-inline-link">
              {t("landing.donateFoodBtn", "Donate Surplus Food")} →
            </Link>
          </div>
        )}
      </div>

      <aside className="public-map-feed" aria-label={t("landing.liveFeedHeading", "Live surplus feed")}>
        <div className="public-map-feed-head">
          <span className="public-live-dot" aria-hidden="true" />
          <h3>{t("landing.liveFeedHeading", "Live Surplus Feed")}</h3>
        </div>

        {loading ? (
          <p className="public-feed-muted">{t("common.loading", "Loading...")}</p>
        ) : sortedFeed.length === 0 ? (
          <div className="public-feed-empty">
            <p>
              {t(
                "landing.liveMapEmptyDesc",
                "Active surplus food pins and recent community rescues appear here in real time."
              )}
            </p>
            <Link to="/login?mode=signup&role=donor" className="landing-inline-link">
              {t("landing.donateFoodBtn", "Donate Surplus Food")} →
            </Link>
          </div>
        ) : (
          <ul className="public-feed-list">
            {sortedFeed.map((pin) => {
              const isAvailable = pin.status === "available";
              const countdown = formatExpiryCountdown(pin.expiry_time);
              return (
                <li
                  key={pin.id}
                  className={`public-feed-item${selectedId === pin.id ? " is-selected" : ""}`}
                >
                  <div className="public-feed-item-top">
                    <strong>{pin.food_type}</strong>
                    <span className={`public-status-pill ${isAvailable ? "is-available" : "is-rescued"}`}>
                      {isAvailable
                        ? `${t("landing.availableNow", "Available Now")} · ${countdown.label}`
                        : t("landing.rescuedTag", "Rescued")}
                    </span>
                  </div>
                  <div className="public-feed-item-meta">
                    <span>
                      {pin.quantity} {pin.unit}
                    </span>
                    {(pin.food_category || pin.dietary_type || pin.storage_type) && (
                      <span>
                        {[pin.food_category, pin.dietary_type, pin.storage_type]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="public-feed-cta">
          <Link to="/login?mode=signin&role=ngo" className="landing-inline-link">
            {t("landing.claimOnNgoDashboard", "Claim listings on NGO Dashboard →")}
          </Link>
        </div>
      </aside>
    </div>
  );
}
