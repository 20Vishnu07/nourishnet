import { useEffect, useRef, useState, useCallback } from "react";
import { useAuth } from "../contexts/AuthContext";

export interface RealtimeDonation {
  id: number;
  donor_id: number;
  food_type: string;
  quantity: number;
  unit: string;
  expiry_time: string;
  status: string;
  pickup_lat: number;
  pickup_lng: number;
  image_url?: string | null;
  created_at?: string;
}

export interface RealtimeClaim {
  id: number;
  donation_id: number;
  ngo_id: number;
  volunteer_id?: number | null;
  status: string;
  needs_volunteer?: boolean;
  volunteer_lat?: number | null;
  volunteer_lng?: number | null;
  volunteer_updated_at?: string | null;
  created_at?: string;
  donation?: RealtimeDonation;
}

export interface VolunteerLocationData {
  claim_id: number;
  lat: number;
  lng: number;
  status?: string;
  volunteer_id?: number;
}

export interface WebSocketMessage {
  type: "NEW_DONATION" | "CLAIM_STATUS_UPDATED" | "VOLUNTEER_LOCATION_UPDATED" | "VOLUNTEER_REQUEST_CREATED";
  donation?: RealtimeDonation;
  claim?: RealtimeClaim;
  claim_id?: number;
  ngo_id?: number;
  volunteer_id?: number;
  lat?: number;
  lng?: number;
  status?: string;
}

interface UseRealtimeOptions {
  onNewDonation?: (donation: RealtimeDonation) => void;
  onClaimStatusUpdated?: (claim: RealtimeClaim) => void;
  onVolunteerLocationUpdated?: (data: VolunteerLocationData) => void;
  onVolunteerRequestCreated?: (claim: RealtimeClaim) => void;
  onPollFallback?: () => void;
  pollIntervalMs?: number;
}

export function useRealtimeUpdates({
  onNewDonation,
  onClaimStatusUpdated,
  onVolunteerLocationUpdated,
  onVolunteerRequestCreated,
  onPollFallback,
  pollIntervalMs = 10000,
}: UseRealtimeOptions = {}) {
  const { token } = useAuth();
  const [isConnected, setIsConnected] = useState(false);
  const [isFallbackMode, setIsFallbackMode] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimeoutRef = useRef<number | null>(null);
  const pollingIntervalRef = useRef<number | null>(null);
  const callbacksRef = useRef({
    onNewDonation,
    onClaimStatusUpdated,
    onVolunteerLocationUpdated,
    onVolunteerRequestCreated,
    onPollFallback,
  });

  useEffect(() => {
    callbacksRef.current = {
      onNewDonation,
      onClaimStatusUpdated,
      onVolunteerLocationUpdated,
      onVolunteerRequestCreated,
      onPollFallback,
    };
  }, [
    onNewDonation,
    onClaimStatusUpdated,
    onVolunteerLocationUpdated,
    onVolunteerRequestCreated,
    onPollFallback,
  ]);

  const startFallbackPolling = useCallback(() => {
    if (pollingIntervalRef.current) return;
    setIsFallbackMode(true);
    console.info("[Realtime] WebSocket unavailable. Activating fallback REST polling.");
    if (callbacksRef.current.onPollFallback) {
      callbacksRef.current.onPollFallback();
      pollingIntervalRef.current = window.setInterval(() => {
        callbacksRef.current.onPollFallback?.();
      }, pollIntervalMs);
    }
  }, [pollIntervalMs]);

  const stopFallbackPolling = useCallback(() => {
    if (pollingIntervalRef.current) {
      clearInterval(pollingIntervalRef.current);
      pollingIntervalRef.current = null;
    }
    setIsFallbackMode(false);
  }, []);

  const connect = useCallback(() => {
    if (!token) {
      setIsConnected(false);
      return;
    }

    const defaultWsFromApi = import.meta.env.VITE_API_BASE_URL
      ? `${import.meta.env.VITE_API_BASE_URL.replace(/^http/, "ws")}/ws`
      : "wss://nourishnet-yrql.onrender.com/ws";
    const wsBaseUrl = import.meta.env.VITE_WS_URL || defaultWsFromApi;
    const wsUrl = `${wsBaseUrl}?token=${encodeURIComponent(token)}`;

    try {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setIsConnected(true);
        reconnectAttemptsRef.current = 0;
        stopFallbackPolling();
        console.info("[Realtime] WebSocket connected.");
      };

      ws.onmessage = (event) => {
        try {
          const data: WebSocketMessage = JSON.parse(event.data);
          const cbs = callbacksRef.current;
          if (data.type === "NEW_DONATION" && cbs.onNewDonation && data.donation) {
            cbs.onNewDonation(data.donation);
          } else if (data.type === "CLAIM_STATUS_UPDATED" && cbs.onClaimStatusUpdated && data.claim) {
            cbs.onClaimStatusUpdated(data.claim);
          } else if (
            data.type === "VOLUNTEER_LOCATION_UPDATED" &&
            cbs.onVolunteerLocationUpdated &&
            data.claim_id != null &&
            data.lat != null &&
            data.lng != null
          ) {
            cbs.onVolunteerLocationUpdated({
              claim_id: data.claim_id,
              lat: data.lat,
              lng: data.lng,
              status: data.status,
              volunteer_id: data.volunteer_id,
            });
          } else if (data.type === "VOLUNTEER_REQUEST_CREATED" && cbs.onVolunteerRequestCreated && data.claim) {
            cbs.onVolunteerRequestCreated(data.claim);
          }
        } catch (err) {
          console.warn("[Realtime] Malformed message received:", err);
        }
      };

      ws.onerror = (err) => {
        console.warn("[Realtime] WebSocket error observed:", err);
      };

      ws.onclose = (event) => {
        setIsConnected(false);
        wsRef.current = null;

        // If rejected due to auth (policy violation 1008), do not reconnect
        if (event.code === 1008) {
          console.error("[Realtime] WebSocket connection rejected: unauthorized.");
          startFallbackPolling();
          return;
        }

        // Retry connection with exponential backoff up to 3 times before activating polling
        if (reconnectAttemptsRef.current < 3) {
          const delay = Math.min(1000 * Math.pow(2, reconnectAttemptsRef.current), 8000);
          reconnectAttemptsRef.current += 1;
          reconnectTimeoutRef.current = window.setTimeout(connect, delay);
        } else {
          startFallbackPolling();
        }
      };
    } catch (err) {
      console.warn("[Realtime] Failed to initialize WebSocket:", err);
      startFallbackPolling();
    }
  }, [token, startFallbackPolling, stopFallbackPolling]);

  useEffect(() => {
    connect();

    return () => {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      stopFallbackPolling();
    };
  }, [connect, stopFallbackPolling]);

  return { isConnected, isFallbackMode };
}
