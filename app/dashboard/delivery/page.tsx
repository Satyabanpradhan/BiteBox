"use client";

import { useCallback, useEffect, useState } from "react";
import { Clock3, MapPin, Phone } from "lucide-react";
import { DashboardGate } from "@/components/DashboardGate";
import { LiveLocationShare, stopLocationSharing } from "@/components/LiveLocationShare";
import { getSupabaseClient } from "@/lib/supabase";
import { Button } from "@/components/ui/button";

type DeliveryOrder = {
  id: string;
  status: string;
  total: number;
  customer_name: string;
  customer_phone: string;
  delivery_address: string;
  created_at: string;
  restaurants: { name: string; address: string } | Array<{ name: string; address: string }> | null;
  order_items: Array<{ item_name: string; quantity: number }>;
};

function DeliveryConsole({ userId }: { userId: string }) {
  const [orders, setOrders] = useState<DeliveryOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setMessage("");
    try {
      const { data, error } = await getSupabaseClient()
        .from("orders")
        .select("id,status,total,customer_name,customer_phone,delivery_address,created_at,restaurants(name,address),order_items(item_name,quantity)")
        .eq("delivery_partner_id", userId)
        .in("status", ["ready_for_pickup", "picked_up"])
        .order("created_at", { ascending: true });
      if (error) throw error;
      setOrders((data ?? []).map((order) => ({
        ...order,
        restaurants: Array.isArray(order.restaurants) ? order.restaurants[0] ?? null : order.restaurants,
      })) as DeliveryOrder[]);
    } catch (error) {
      console.error("Could not load assigned deliveries", error);
      setMessage(error instanceof Error ? error.message : "Could not load assigned deliveries.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { void loadOrders(); }, [loadOrders]);
  useEffect(() => {
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`delivery-orders-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `delivery_partner_id=eq.${userId}` }, () => { void loadOrders(); })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR") setMessage("Live delivery updates are unavailable. Refresh to check assignments.");
      });
    return () => { void supabase.removeChannel(channel); };
  }, [loadOrders, userId]);

  async function updateStatus(orderId: string, status: "picked_up" | "delivered") {
    setMessage("");
    try {
      if (status === "delivered") await stopLocationSharing(orderId, false);
      const { error } = await getSupabaseClient().from("orders").update({ status }).eq("id", orderId);
      if (error) throw error;
      await loadOrders();
    } catch (error) {
      console.error("Could not update delivery status", error);
      setMessage(error instanceof Error ? error.message : "Could not update delivery status.");
    }
  }

  return (
    <section className="dashboard-content">
      <div className="dashboard-title-row"><div><span className="section-kicker">DELIVERY WORKSPACE</span><h1>Your deliveries</h1><p>Pick up assigned orders and keep customers updated in real time.</p></div><Button variant="secondary" onClick={() => void loadOrders()}>Refresh</Button></div>
      {message && <p className="dashboard-message" role="status">{message}</p>}
      {loading && <div className="empty-state">Loading assigned deliveries…</div>}
      {!loading && !orders.length && <div className="empty-state">No active deliveries assigned to your account.</div>}
      <div className="order-list">{orders.map((order) => {
        const restaurant = Array.isArray(order.restaurants) ? order.restaurants[0] : order.restaurants;
        return <article className="manage-order delivery-card" key={order.id}>
        <div className="order-title"><div><strong>Order #{order.id.slice(0, 8)}</strong><small><Clock3 size={13} /> {new Date(order.created_at).toLocaleString()}</small></div><span className="availability available">{order.status === "picked_up" ? "Out for delivery" : "Ready for pickup"}</span></div>
        <div className="delivery-route"><div><span>COLLECT FROM</span><strong>{restaurant?.name ?? "Restaurant"}</strong><p><MapPin size={14} /> {restaurant?.address ?? "Restaurant address unavailable"}</p></div><div><span>DELIVER TO</span><strong>{order.customer_name}</strong><p><MapPin size={14} /> {order.delivery_address}</p><a href={`tel:${order.customer_phone}`}><Phone size={14} /> {order.customer_phone}</a></div></div>
        <ul>{order.order_items.map((item, index) => <li key={`${item.item_name}-${index}`}>{item.quantity} × {item.item_name}</li>)}</ul>
        <div className="order-title"><strong>Order total ₹{Number(order.total).toFixed(2)}</strong>
          {order.status === "ready_for_pickup"
            ? <Button onClick={() => void updateStatus(order.id, "picked_up")}>Mark picked up</Button>
            : <Button onClick={() => void updateStatus(order.id, "delivered")}>Mark delivered</Button>}
        </div>
        {order.status === "picked_up" && <LiveLocationShare orderId={order.id} />}
      </article>;
      })}</div>
    </section>
  );
}

export default function DeliveryDashboardPage() {
  return <DashboardGate role="delivery_partner" title="Delivery dashboard">{(userId) => <DeliveryConsole userId={userId} />}</DashboardGate>;
}
