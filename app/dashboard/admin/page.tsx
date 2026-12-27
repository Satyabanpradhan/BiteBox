"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DashboardGate } from "@/components/DashboardGate";
import { getSupabaseClient } from "@/lib/supabase";
import { Button } from "@/components/ui/button";

type PlatformRestaurant = {
  id: string;
  name: string;
  address: string;
  cuisine_type: string[];
  is_active: boolean;
  created_at: string;
};

type PlatformOrder = {
  id: string;
  restaurant_id: string;
  status: string;
  total: number;
  created_at: string;
};

function AdminConsole() {
  const [restaurants, setRestaurants] = useState<PlatformRestaurant[]>([]);
  const [orders, setOrders] = useState<PlatformOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [message, setMessage] = useState("");
  const [canManageRoles, setCanManageRoles] = useState(false);
  const [roleAccessChecked, setRoleAccessChecked] = useState(false);
  const [roleEmail, setRoleEmail] = useState("");
  const [roleToAssign, setRoleToAssign] = useState<"admin" | "restaurant_admin" | "delivery_partner" | "customer">("restaurant_admin");
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleMessage, setRoleMessage] = useState("");

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data: { session }, error: sessionError } = await getSupabaseClient().auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) return;
        const response = await fetch("/api/admin/user-role", {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const result = await response.json() as { canManageRoles?: boolean; error?: string };
        if (response.status === 403) return;
        if (!response.ok) throw new Error(result.error ?? "Could not verify super-admin access.");
        if (active) setCanManageRoles(result.canManageRoles === true);
      } catch (error) {
        console.error("Could not check super-admin role management access", error);
        if (active) setRoleMessage(error instanceof Error ? error.message : "Could not verify super-admin access.");
      } finally {
        if (active) setRoleAccessChecked(true);
      }
    })();
    return () => { active = false; };
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setMessage("");
    try {
      const supabase = getSupabaseClient();
      const [restaurantResult, orderResult] = await Promise.all([
        supabase
          .from("restaurants")
          .select("id,name,address,cuisine_type,is_active,created_at")
          .order("created_at", { ascending: false }),
        supabase
          .from("orders")
          .select("id,restaurant_id,status,total,created_at")
          .order("created_at", { ascending: false })
          .limit(50),
      ]);
      if (restaurantResult.error) throw restaurantResult.error;
      if (orderResult.error) throw orderResult.error;
      setRestaurants((restaurantResult.data ?? []) as PlatformRestaurant[]);
      setOrders((orderResult.data ?? []) as PlatformOrder[]);
    } catch (error) {
      console.error("Could not load platform admin dashboard", error);
      setMessage(error instanceof Error ? error.message : "Could not load the admin dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel("platform-admin-updates")
      .on("postgres_changes", { event: "*", schema: "public", table: "restaurants" }, () => { void loadDashboard(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, () => { void loadDashboard(); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [loadDashboard]);

  async function setRestaurantActive(restaurant: PlatformRestaurant) {
    setBusyId(restaurant.id);
    setMessage("");
    try {
      const { error } = await getSupabaseClient()
        .from("restaurants")
        .update({ is_active: !restaurant.is_active })
        .eq("id", restaurant.id);
      if (error) throw error;
      setMessage(`${restaurant.name} is now ${restaurant.is_active ? "paused" : "active"}.`);
      await loadDashboard();
    } catch (error) {
      console.error("Could not update restaurant status", error);
      setMessage(error instanceof Error ? error.message : "Could not update restaurant status.");
    } finally {
      setBusyId("");
    }
  }

  async function updateUserRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRoleBusy(true);
    setRoleMessage("");
    try {
      const { data: { session }, error: sessionError } = await getSupabaseClient().auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("Sign in again before managing account roles.");
      const response = await fetch("/api/admin/user-role", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ email: roleEmail, role: roleToAssign }),
      });
      const result = await response.json() as { email?: string; role?: string; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not update this account role.");
      setRoleMessage(`Updated ${result.email} to ${result.role?.replaceAll("_", " ")}.`);
      setRoleEmail("");
    } catch (error) {
      console.error("Could not update account role", error);
      setRoleMessage(error instanceof Error ? error.message : "Could not update this account role.");
    } finally {
      setRoleBusy(false);
    }
  }

  const activeRestaurants = restaurants.filter((restaurant) => restaurant.is_active).length;
  const restaurantNames = new Map(restaurants.map((restaurant) => [restaurant.id, restaurant.name]));

  return (
    <section className="dashboard-content">
      <div className="dashboard-title-row">
        <div>
          <span className="section-kicker">BITEBOX OPERATIONS</span>
          <h1>Platform admin</h1>
          <p>Review restaurant listings and monitor recent orders.</p>
        </div>
        <Button variant="secondary" onClick={() => void loadDashboard()}>Refresh</Button>
      </div>
      {message && <p className="dashboard-message" role="status">{message}</p>}
      <div className="dashboard-stats">
        <article><span>Restaurants</span><strong>{restaurants.length}</strong></article>
        <article><span>Active listings</span><strong>{activeRestaurants}</strong></article>
        <article><span>Recent orders</span><strong>{orders.length}</strong></article>
      </div>
      {roleMessage && <p className="dashboard-message" role="status">{roleMessage}</p>}
      {roleAccessChecked && canManageRoles && <section className="dashboard-panel">
        <div className="panel-heading"><div><h2>Super-admin: manage account roles</h2><p>Only this configured account can assign roles. The user must already have signed up.</p></div></div>
        <form className="dashboard-form role-management-form" onSubmit={(event) => void updateUserRole(event)}>
          <label>Registered account email<input type="email" required value={roleEmail} onChange={(event) => setRoleEmail(event.target.value)} placeholder="person@example.com" /></label>
          <label>Role<select value={roleToAssign} onChange={(event) => setRoleToAssign(event.target.value as typeof roleToAssign)}>
            <option value="restaurant_admin">Restaurant</option>
            <option value="admin">Admin</option>
            <option value="delivery_partner">Delivery partner</option>
            <option value="customer">Customer</option>
          </select></label>
          <Button type="submit" disabled={roleBusy}>{roleBusy ? "Updating…" : "Save role"}</Button>
        </form>
      </section>}
      {loading && <div className="empty-state">Loading platform data…</div>}
      {!loading && <>
        <section className="dashboard-panel">
          <div className="panel-heading"><div><h2>Restaurant listings</h2><p>Pause or reactivate a restaurant in customer search.</p></div></div>
          {!restaurants.length && <div className="empty-state">No restaurant listings yet.</div>}
          <div className="order-list">
            {restaurants.map((restaurant) => (
              <article className="manage-order" key={restaurant.id}>
                <div className="order-title">
                  <div>
                    <strong>{restaurant.name}</strong>
                    <small>{restaurant.address}</small>
                  </div>
                  <span className={`availability ${restaurant.is_active ? "available" : "unavailable"}`}>
                    {restaurant.is_active ? "Active" : "Paused"}
                  </span>
                </div>
                <p>{restaurant.cuisine_type.join(" · ") || "Cuisine not specified"}</p>
                <div className="manage-actions">
                  <button
                    className="secondary-button"
                    disabled={busyId === restaurant.id}
                    onClick={() => void setRestaurantActive(restaurant)}
                  >
                    {busyId === restaurant.id ? "Saving…" : restaurant.is_active ? "Pause listing" : "Activate listing"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
        <section className="dashboard-panel">
          <div className="panel-heading"><div><h2>Recent orders</h2><p>Latest 50 orders across the platform.</p></div></div>
          {!orders.length && <div className="empty-state">No orders have been placed yet.</div>}
          <div className="order-list">
            {orders.map((order) => (
              <article className="manage-order" key={order.id}>
                <div className="order-title">
                  <div>
                    <strong>Order #{order.id.slice(0, 8)}</strong>
                    <small>{restaurantNames.get(order.restaurant_id) ?? "Restaurant"} · {new Date(order.created_at).toLocaleString()}</small>
                  </div>
                  <span className="availability available">{order.status.replaceAll("_", " ")}</span>
                </div>
                <p>Total ₹{Number(order.total).toFixed(2)}</p>
              </article>
            ))}
          </div>
        </section>
      </>}
    </section>
  );
}

export default function AdminDashboardPage() {
  return <DashboardGate role="admin" title="Platform admin">{() => <AdminConsole />}</DashboardGate>;
}
