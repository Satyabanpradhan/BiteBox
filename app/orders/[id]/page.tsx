"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { getSupabaseClient } from "@/lib/supabase";
import { ThemeToggle } from "@/components/ThemeToggle";
import { RetryPaymentButton } from "@/components/RetryPaymentButton";

type OrderItem = { id: string; item_name: string; quantity: number; unit_price: number };
type OrderRecord = {
  id: string;
  status: string;
  payment_method: string;
  payment_status: string;
  total: number;
  created_at: string;
  order_items: OrderItem[];
};
type DeliveryLocation = {
  order_id: string;
  latitude: number;
  longitude: number;
  accuracy_meters: number | null;
  updated_at: string;
};

const progress = [
  { key: "pending_payment", title: "Payment pending" },
  { key: "confirmed", title: "Confirmed" },
  { key: "preparing", title: "Preparing" },
  { key: "ready_for_pickup", title: "Ready for pickup" },
  { key: "picked_up", title: "Out for delivery" },
  { key: "delivered", title: "Delivered" },
];

export default function OrderTrackingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [deliveryLocation, setDeliveryLocation] = useState<DeliveryLocation | null>(null);
  const [error, setError] = useState("");
  const [locationError, setLocationError] = useState("");
  const [now, setNow] = useState(0);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 10000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    let channel: ReturnType<ReturnType<typeof getSupabaseClient>["channel"]> | undefined;

    async function loadOrder() {
      try {
        const supabase = getSupabaseClient();
        const { data, error: queryError } = await supabase
          .from("orders")
          .select("id,status,payment_method,payment_status,total,created_at,order_items(id,item_name,quantity,unit_price)")
          .eq("id", id)
          .single();
        if (queryError) throw queryError;
        if (!alive) return;
        const currentOrder = data as OrderRecord;
        setOrder(currentOrder);

        async function loadDeliveryLocation() {
          const { data: location, error: locationQueryError } = await supabase
            .from("delivery_locations")
            .select("order_id,latitude,longitude,accuracy_meters,updated_at")
            .eq("order_id", id)
            .maybeSingle();
          if (locationQueryError) throw locationQueryError;
          if (alive) {
            setDeliveryLocation(location as DeliveryLocation | null);
            setLocationError("");
          }
        }

        channel = supabase
          .channel(`order-tracking-${id}`)
          .on("postgres_changes", { event: "UPDATE", schema: "public", table: "orders", filter: `id=eq.${id}` }, (payload) => {
            const update = payload.new as Partial<OrderRecord>;
            setOrder((current) => current ? { ...current, ...update } : current);
            if (update.status && update.status !== "picked_up") setDeliveryLocation(null);
            if (update.status === "picked_up") void loadDeliveryLocation().catch((locationLoadError) => {
              console.error("Could not load delivery location", locationLoadError);
              if (alive) setLocationError("Live location is unavailable. Please refresh and try again.");
            });
          })
          .on("postgres_changes", { event: "*", schema: "public", table: "delivery_locations", filter: `order_id=eq.${id}` }, (payload) => {
            if (payload.eventType === "DELETE") {
              setDeliveryLocation(null);
            } else {
              setDeliveryLocation(payload.new as DeliveryLocation);
              setLocationError("");
            }
          })
          .subscribe((status) => {
            if (status === "CHANNEL_ERROR") setError("Live updates are unavailable. Refresh to check the latest order status.");
          });
        if (currentOrder.status === "picked_up") {
          await loadDeliveryLocation().catch((locationLoadError) => {
            console.error("Could not load delivery location", locationLoadError);
            if (alive) setLocationError("Live location is unavailable. Apply the live-delivery-location SQL setup and refresh.");
          });
        } else {
          setDeliveryLocation(null);
        }
      } catch (loadError) {
        console.error("Could not load order", loadError);
        if (alive) setError(loadError instanceof Error ? loadError.message : "Could not load this order.");
      }
    }

    void loadOrder();
    return () => {
      alive = false;
      if (channel) void getSupabaseClient().removeChannel(channel);
    };
  }, [id]);

  const currentIndex = progress.findIndex((step) => step.key === order?.status);
  const isCancelled = order?.status === "cancelled";
  const currentTitle = progress.find((step) => step.key === order?.status)?.title ?? order?.status.replaceAll("_", " ");
  const locationIsFresh = Boolean(deliveryLocation && now - Date.parse(deliveryLocation.updated_at) < 60000);
  const mapEmbedUrl = deliveryLocation && locationIsFresh
    ? `https://www.openstreetmap.org/export/embed.html?bbox=${deliveryLocation.longitude - 0.01},${deliveryLocation.latitude - 0.01},${deliveryLocation.longitude + 0.01},${deliveryLocation.latitude + 0.01}&layer=mapnik&marker=${deliveryLocation.latitude},${deliveryLocation.longitude}`
    : "";
  const mapLink = deliveryLocation
    ? `https://www.openstreetmap.org/?mlat=${deliveryLocation.latitude}&mlon=${deliveryLocation.longitude}#map=17/${deliveryLocation.latitude}/${deliveryLocation.longitude}`
    : "";

  return (
    <main className="tracking-page">
      <div className="tracking-header">
        <Link className="logo" href="/"><span className="logo-mark">B</span>Bite Box</Link>
        <ThemeToggle />
      </div>
      <div className="tracking-card">
        <div className="eyebrow">LIVE ORDER TRACKING</div>
        <h1 className="tracking-title">Your order</h1>
        <p className="tracking-description">Order ID: {id}</p>
        {error && <div className="tracking-error" role="alert">{error}</div>}
        {!order && !error && <div className="empty-state">Loading your order status…</div>}
        {order && (
          <>
            <div className="order-status"><span className={`status-dot ${isCancelled ? "cancelled" : ""}`} />{isCancelled ? "Cancelled" : currentTitle}</div>
            {order.status === "pending_payment" && <><p className="tracking-description">Your order will reach the restaurant after payment is confirmed.</p><RetryPaymentButton orderId={order.id} /></>}
            {!isCancelled && <div className="status-steps">{progress.map((step, index) => <div key={step.key} className={`status-step ${index <= currentIndex ? "done" : ""}`}>{step.title}</div>)}</div>}
            {order.status === "picked_up" && (
              <section className="live-tracking-panel" aria-live="polite">
                <div className="live-tracking-heading">
                  <div><span className="section-kicker">LIVE DELIVERY</span><h2>Delivery partner location</h2></div>
                  {locationIsFresh && <span className="live-indicator"><span /> Live</span>}
                </div>
                {locationError && <p className="tracking-error" role="alert">{locationError}</p>}
                {locationIsFresh && deliveryLocation ? (
                  <>
                    <iframe className="delivery-live-map" title="Live delivery partner location map" src={mapEmbedUrl} loading="lazy" />
                    <div className="live-location-details">
                      <span>{deliveryLocation.accuracy_meters === null ? "GPS location" : `GPS accuracy about ±${deliveryLocation.accuracy_meters} m`}</span>
                      <time dateTime={deliveryLocation.updated_at}>Updated {new Date(deliveryLocation.updated_at).toLocaleTimeString()}</time>
                      <a href={mapLink} target="_blank" rel="noreferrer">Open larger map</a>
                    </div>
                  </>
                ) : (
                  <p className="tracking-description">
                    {deliveryLocation
                      ? "The partner's location has not updated for over a minute. Waiting for a fresh location."
                      : "Waiting for the delivery partner to start sharing their location."}
                  </p>
                )}
              </section>
            )}
            <h2 className="order-items-heading">Order summary</h2>
            {order.order_items.map((item) => <div className="tracking-item" key={item.id}><span>{item.quantity} × {item.item_name}</span><strong>₹{(item.quantity * item.unit_price).toFixed(2)}</strong></div>)}
            <div className="tracking-total"><span>Order total</span><strong>₹{Number(order.total).toFixed(2)}</strong></div>
            <p className="tracking-description">Placed {new Date(order.created_at).toLocaleString()}</p>
          </>
        )}
      </div>
    </main>
  );
}
