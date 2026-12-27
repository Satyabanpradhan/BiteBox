"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { getSupabaseClient } from "@/lib/supabase";
import { ThemeToggle } from "@/components/ThemeToggle";

type OrderItem = { id: string; item_name: string; quantity: number; unit_price: number };
type OrderRecord = {
  id: string;
  status: string;
  total: number;
  created_at: string;
  order_items: OrderItem[];
};

const progress = [
  { key: "confirmed", title: "Confirmed" },
  { key: "preparing", title: "Preparing" },
  { key: "ready_for_pickup", title: "Ready for pickup" },
  { key: "picked_up", title: "Out for delivery" },
  { key: "delivered", title: "Delivered" },
];

export default function OrderTrackingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    let channel: ReturnType<ReturnType<typeof getSupabaseClient>["channel"]> | undefined;

    async function loadOrder() {
      try {
        const supabase = getSupabaseClient();
        const { data, error: queryError } = await supabase
          .from("orders")
          .select("id,status,total,created_at,order_items(id,item_name,quantity,unit_price)")
          .eq("id", id)
          .single();
        if (queryError) throw queryError;
        if (!alive) return;
        setOrder(data as OrderRecord);
        channel = supabase
          .channel(`order-tracking-${id}`)
          .on("postgres_changes", { event: "UPDATE", schema: "public", table: "orders", filter: `id=eq.${id}` }, (payload) => {
            setOrder((current) => current ? { ...current, ...(payload.new as Partial<OrderRecord>) } : current);
          })
          .subscribe((status) => {
            if (status === "CHANNEL_ERROR") setError("Live updates are unavailable. Refresh to check the latest order status.");
          });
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
            {!isCancelled && <div className="status-steps">{progress.map((step, index) => <div key={step.key} className={`status-step ${index <= currentIndex ? "done" : ""}`}>{step.title}</div>)}</div>}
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
