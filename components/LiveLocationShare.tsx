"use client";

import { useEffect, useRef, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase";
import { Button } from "@/components/ui/button";

type ActiveWatch = { id: number; stop: () => Promise<void> };
const activeWatches = new Map<string, ActiveWatch>();

export async function stopLocationSharing(orderId: string, removeStoredLocation = true) {
  const watch = activeWatches.get(orderId);
  if (watch) {
    await watch.stop();
    activeWatches.delete(orderId);
  }

  if (!removeStoredLocation) return;
  const { error } = await getSupabaseClient()
    .from("delivery_locations")
    .delete()
    .eq("order_id", orderId);
  if (error) throw error;
}

export function LiveLocationShare({ orderId }: { orderId: string }) {
  const [sharing, setSharing] = useState(false);
  const [message, setMessage] = useState("");
  const watchRef = useRef<ActiveWatch | null>(null);

  useEffect(() => () => {
    const watch = watchRef.current;
    if (watch) {
      void watch.stop();
      if (activeWatches.get(orderId) === watch) activeWatches.delete(orderId);
    }
  }, [orderId]);

  async function stopWatch() {
    const watch = watchRef.current;
    if (watch) {
      await watch.stop();
      if (activeWatches.get(orderId) === watch) activeWatches.delete(orderId);
      watchRef.current = null;
    }
    setSharing(false);
  }

  function startSharing() {
    setMessage("");
    if (watchRef.current) return;
    if (!navigator.geolocation) {
      setMessage("This device or browser does not support location sharing.");
      return;
    }

    let lastSentAt = 0;
    let stopped = false;
    let pendingWrite: Promise<void> | null = null;
    const watchId = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (stopped || pendingWrite) return;
        const now = Date.now();
        if (now - lastSentAt < 5000) return;
        lastSentAt = now;

        pendingWrite = (async () => {
          try {
            const { error } = await getSupabaseClient().from("delivery_locations").upsert({
              order_id: orderId,
              latitude: coords.latitude,
              longitude: coords.longitude,
              accuracy_meters: Math.round(coords.accuracy),
            });
            if (error) throw error;
            if (!stopped) setMessage("");
          } catch (error) {
            console.error("Could not share delivery location", error);
            if (!stopped) setMessage("Location could not be shared. Check your connection and try again.");
          } finally {
            pendingWrite = null;
          }
        })();
      },
      (error) => {
        stopped = true;
        const watch = watchRef.current;
        if (watch) {
          navigator.geolocation.clearWatch(watch.id);
          if (activeWatches.get(orderId) === watch) activeWatches.delete(orderId);
          watchRef.current = null;
        }
        setSharing(false);
        setMessage(error.code === error.PERMISSION_DENIED
          ? "Allow location access in your browser settings to share your delivery location."
          : "Could not get your location. Check GPS and try again.");
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );

    const watch: ActiveWatch = {
      id: watchId,
      stop: async () => {
        stopped = true;
        navigator.geolocation.clearWatch(watchId);
        if (pendingWrite) await pendingWrite;
      },
    };
    watchRef.current = watch;
    activeWatches.set(orderId, watch);
    setSharing(true);
    setMessage("Sharing this order's live location with its customer only.");
  }

  async function toggleSharing() {
    if (!sharing) {
      startSharing();
      return;
    }
    try {
      await stopWatch();
      await stopLocationSharing(orderId);
      setMessage("Live location sharing stopped.");
    } catch (error) {
      console.error("Could not stop delivery location sharing", error);
      setMessage(error instanceof Error ? error.message : "Could not stop location sharing.");
    }
  }

  return (
    <div className="live-location-share">
      <Button variant={sharing ? "secondary" : "primary"} onClick={() => void toggleSharing()}>
        {sharing ? "Stop sharing location" : "Share live location"}
      </Button>
      {message && <p className="location-share-message" role="status">{message}</p>}
    </div>
  );
}
