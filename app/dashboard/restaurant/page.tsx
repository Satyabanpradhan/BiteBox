"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DashboardGate } from "@/components/DashboardGate";
import { getSupabaseClient } from "@/lib/supabase";
import type { MenuItem, Restaurant } from "@/lib/types";
import { Button } from "@/components/ui/button";

type DeliveryPartner = { id: string; full_name: string | null; phone: string | null };
type RestaurantOrder = {
  id: string;
  status: string;
  total: number;
  customer_name: string;
  customer_phone: string;
  delivery_address: string;
  delivery_partner_id: string | null;
  created_at: string;
  order_items: Array<{ item_name: string; quantity: number; unit_price: number }>;
};

function RestaurantConsole({ userId }: { userId: string }) {
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<RestaurantOrder[]>([]);
  const [partners, setPartners] = useState<DeliveryPartner[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const supabase = getSupabaseClient();
      const { data: listing, error: listingError } = await supabase
        .from("restaurants").select("*").eq("owner_id", userId).maybeSingle();
      if (listingError) throw listingError;
      setRestaurant(listing as Restaurant | null);
      if (!listing) {
        setMenu([]);
        setOrders([]);
        return;
      }
      const [menuResult, ordersResult, partnerResult] = await Promise.all([
        supabase.from("menu_items").select("*").eq("restaurant_id", listing.id).order("created_at", { ascending: false }),
        supabase.from("orders").select("id,status,total,customer_name,customer_phone,delivery_address,delivery_partner_id,created_at,order_items(item_name,quantity,unit_price)").eq("restaurant_id", listing.id).order("created_at", { ascending: false }).limit(50),
        supabase.rpc("restaurant_delivery_partners", { p_restaurant_id: listing.id }),
      ]);
      if (menuResult.error) throw menuResult.error;
      if (ordersResult.error) throw ordersResult.error;
      if (partnerResult.error) throw partnerResult.error;
      setMenu((menuResult.data ?? []) as MenuItem[]);
      setOrders((ordersResult.data ?? []) as RestaurantOrder[]);
      setPartners((partnerResult.data ?? []) as DeliveryPartner[]);
    } catch (error) {
      console.error("Could not load restaurant dashboard", error);
      setMessage(error instanceof Error ? error.message : "Could not load restaurant dashboard.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { void loadDashboard(); }, [loadDashboard]);
  useEffect(() => {
    if (!restaurant) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`restaurant-orders-${restaurant.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `restaurant_id=eq.${restaurant.id}` }, () => { void loadDashboard(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "menu_items", filter: `restaurant_id=eq.${restaurant.id}` }, () => { void loadDashboard(); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [restaurant, loadDashboard]);

  async function createRestaurant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const { data, error } = await getSupabaseClient().from("restaurants").insert({
        owner_id: userId,
        name: String(form.get("name")).trim(),
        description: String(form.get("description") || "").trim() || null,
        cuisine_type: String(form.get("cuisine_type")).split(",").map((value) => value.trim()).filter(Boolean),
        address: String(form.get("address")).trim(),
        latitude: Number(form.get("latitude")),
        longitude: Number(form.get("longitude")),
        delivery_fee: Number(form.get("delivery_fee")),
        minimum_order: Number(form.get("minimum_order")),
        estimated_delivery_minutes: Number(form.get("delivery_minutes")),
        is_pure_veg: form.get("is_pure_veg") === "on",
        image_url: String(form.get("image_url") || "").trim() || null,
        is_active: false,
      }).select("id").single();
      if (error) throw error;
      formElement.reset();
      setMessage("Restaurant listing submitted. It will appear to customers after BiteBox admin approval.");
      await loadDashboard();
    } catch (error) {
      console.error("Could not create restaurant listing", error);
      setMessage(error instanceof Error ? error.message : "Could not create restaurant listing.");
    } finally {
      setBusy(false);
    }
  }

  async function updateRestaurant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!restaurant) return;
    setBusy(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const { data, error } = await getSupabaseClient()
        .from("restaurants")
        .update({
          name: String(form.get("name")).trim(),
          description: String(form.get("description") || "").trim() || null,
          cuisine_type: String(form.get("cuisine_type")).split(",").map((value) => value.trim()).filter(Boolean),
          address: String(form.get("address")).trim(),
          latitude: Number(form.get("latitude")),
          longitude: Number(form.get("longitude")),
          delivery_fee: Number(form.get("delivery_fee")),
          minimum_order: Number(form.get("minimum_order")),
          estimated_delivery_minutes: Number(form.get("delivery_minutes")),
          is_pure_veg: form.get("is_pure_veg") === "on",
          image_url: String(form.get("image_url") || "").trim() || null,
        })
        .eq("id", restaurant.id)
        .eq("owner_id", userId)
        .select("*")
        .single();
      if (error) throw error;
      setRestaurant(data as Restaurant);
      setMessage("Your restaurant details have been updated.");
    } catch (error) {
      console.error("Could not update restaurant details", error);
      setMessage(error instanceof Error ? error.message : "Could not update your restaurant details.");
    } finally {
      setBusy(false);
    }
  }

  async function addDish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!restaurant) return;
    setBusy(true);
    setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const { error } = await getSupabaseClient().from("menu_items").insert({
        restaurant_id: restaurant.id,
        name: String(form.get("name")).trim(),
        description: String(form.get("description") || "").trim() || null,
        price: Number(form.get("price")),
        image_url: String(form.get("image_url") || "").trim() || null,
        preview_video_url: String(form.get("preview_video_url") || "").trim() || null,
        is_vegetarian: form.get("is_vegetarian") === "on",
        protein_grams: String(form.get("protein_grams") || "") ? Number(form.get("protein_grams")) : null,
        tax_rate: Number(form.get("tax_rate")),
      });
      if (error) throw error;
      formElement.reset();
      setMessage("Menu item added.");
      await loadDashboard();
    } catch (error) {
      console.error("Could not add menu item", error);
      setMessage(error instanceof Error ? error.message : "Could not add menu item.");
    } finally {
      setBusy(false);
    }
  }

  async function saveDish(item: MenuItem) {
    setBusy(true);
    setMessage("");
    try {
      const { error } = await getSupabaseClient().from("menu_items").update({
        name: item.name.trim(),
        price: item.price,
        description: item.description,
      }).eq("id", item.id).eq("restaurant_id", restaurant?.id);
      if (error) throw error;
      setMessage(`${item.name} updated.`);
      await loadDashboard();
    } catch (error) {
      console.error("Could not update menu item", error);
      setMessage(error instanceof Error ? error.message : "Could not update menu item.");
    } finally {
      setBusy(false);
    }
  }

  async function setDishAvailability(item: MenuItem) {
    setBusy(true);
    setMessage("");
    try {
      const { error } = await getSupabaseClient().from("menu_items")
        .update({ is_available: !item.is_available }).eq("id", item.id);
      if (error) throw error;
      await loadDashboard();
    } catch (error) {
      console.error("Could not change dish availability", error);
      setMessage(error instanceof Error ? error.message : "Could not change availability.");
    } finally {
      setBusy(false);
    }
  }

  async function updateOrderStatus(orderId: string, status: "preparing" | "ready_for_pickup") {
    setMessage("");
    try {
      const { error } = await getSupabaseClient().from("orders").update({ status }).eq("id", orderId);
      if (error) throw error;
      await loadDashboard();
    } catch (error) {
      console.error("Could not update order", error);
      setMessage(error instanceof Error ? error.message : "Could not update order status.");
    }
  }

  async function assignPartner(orderId: string, partnerId: string) {
    if (!partnerId) return;
    setMessage("");
    try {
      const { error } = await getSupabaseClient().from("orders").update({ delivery_partner_id: partnerId }).eq("id", orderId);
      if (error) throw error;
      setMessage("Delivery partner assigned.");
      await loadDashboard();
    } catch (error) {
      console.error("Could not assign delivery partner", error);
      setMessage(error instanceof Error ? error.message : "Could not assign delivery partner.");
    }
  }

  return (
    <section className="dashboard-content">
      <div className="dashboard-title-row"><div><span className="section-kicker">RESTAURANT WORKSPACE</span><h1>{restaurant?.name ?? "Set up your restaurant"}</h1><p>Manage your menu and move live orders through the kitchen.</p></div><button className="secondary-button" onClick={() => void loadDashboard()}>Refresh</button></div>
      {message && <p className="dashboard-message" role="status">{message}</p>}
      {loading && <div className="empty-state">Loading your restaurant workspace…</div>}
      {!loading && !restaurant && <section className="dashboard-panel"><h2>Create restaurant listing</h2><p>Use the restaurant's real address and coordinates. New listings stay hidden until BiteBox admin approval.</p>
        <form className="dashboard-form dashboard-form-grid" onSubmit={(event) => void createRestaurant(event)}>
          <label>Restaurant name<input name="name" required maxLength={120} /></label>
          <label>Description<input name="description" maxLength={500} /></label>
          <label>Cuisines (comma separated)<input name="cuisine_type" required placeholder="Indian, Biryani" /></label>
          <label>Address<input name="address" required /></label>
          <label>Latitude<input name="latitude" type="number" min="-90" max="90" step="any" required /></label>
          <label>Longitude<input name="longitude" type="number" min="-180" max="180" step="any" required /></label>
          <label>Delivery fee (₹)<input name="delivery_fee" type="number" min="0" step="0.01" defaultValue="0" required /></label>
          <label>Minimum order (₹)<input name="minimum_order" type="number" min="0" step="0.01" defaultValue="0" required /></label>
          <label>Delivery time (minutes)<input name="delivery_minutes" type="number" min="1" defaultValue="30" required /></label>
          <label>Cover image URL<input name="image_url" type="url" /></label>
          <label className="checkbox-label"><input name="is_pure_veg" type="checkbox" /> Pure vegetarian restaurant</label>
          <Button type="submit" disabled={busy}>Create listing</Button>
        </form>
      </section>}
      {!loading && restaurant && <>
        <div className="dashboard-stats"><article><span>Menu items</span><strong>{menu.length}</strong></article><article><span>Orders</span><strong>{orders.length}</strong></article><article><span>Delivery partners</span><strong>{partners.length}</strong></article></div>
        <section className="dashboard-panel"><div className="panel-heading"><div><h2>Your restaurant details</h2><p>You can edit only the restaurant linked to your account.</p></div></div>
          <form className="dashboard-form dashboard-form-grid" onSubmit={(event) => void updateRestaurant(event)}>
            <label>Restaurant name<input name="name" required maxLength={120} defaultValue={restaurant.name} /></label>
            <label>Description<input name="description" maxLength={500} defaultValue={restaurant.description ?? ""} /></label>
            <label>Cuisines (comma separated)<input name="cuisine_type" required defaultValue={restaurant.cuisine_type.join(", ")} /></label>
            <label>Address<input name="address" required defaultValue={restaurant.address} /></label>
            <label>Latitude<input name="latitude" type="number" min="-90" max="90" step="any" required defaultValue={restaurant.latitude} /></label>
            <label>Longitude<input name="longitude" type="number" min="-180" max="180" step="any" required defaultValue={restaurant.longitude} /></label>
            <label>Delivery fee (₹)<input name="delivery_fee" type="number" min="0" step="0.01" required defaultValue={restaurant.delivery_fee} /></label>
            <label>Minimum order (₹)<input name="minimum_order" type="number" min="0" step="0.01" required defaultValue={restaurant.minimum_order} /></label>
            <label>Delivery time (minutes)<input name="delivery_minutes" type="number" min="1" required defaultValue={restaurant.estimated_delivery_minutes} /></label>
            <label>Cover image URL<input name="image_url" type="url" defaultValue={restaurant.image_url ?? ""} /></label>
            <label className="checkbox-label"><input name="is_pure_veg" type="checkbox" defaultChecked={restaurant.is_pure_veg} /> Pure vegetarian restaurant</label>
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save restaurant details"}</Button>
          </form>
        </section>
        <section className="dashboard-panel"><div className="panel-heading"><div><h2>Menu</h2><p>Edit prices, details, and availability.</p></div></div>
          <form className="dashboard-form menu-add-form" onSubmit={(event) => void addDish(event)}>
            <h3>Add a dish</h3>
            <div className="dashboard-form-grid">
              <label>Name<input name="name" required maxLength={120} /></label><label>Price (₹)<input name="price" type="number" min="0" step="0.01" required /></label>
              <label>Description<input name="description" maxLength={500} /></label><label>Image URL<input name="image_url" type="url" /></label>
              <label>5-second preview video URL<input name="preview_video_url" type="url" /></label><label>Protein (g)<input name="protein_grams" type="number" min="0" step="0.1" /></label>
              <label>Tax rate (e.g. 0.05)<input name="tax_rate" type="number" min="0" max="1" step="0.0001" defaultValue="0.05" required /></label>
              <label className="checkbox-label"><input name="is_vegetarian" type="checkbox" /> Vegetarian</label>
            </div><Button type="submit" disabled={busy}>Add to menu</Button>
          </form>
          {!menu.length && <div className="empty-state">No dishes yet. Add the first item to your menu.</div>}
          <div className="manage-list">{menu.map((item) => <article className="manage-row" key={item.id}>
            <img src={item.image_url ?? "/food-placeholder.svg"} alt="" />
            <label>Dish name<input value={item.name} onChange={(event) => setMenu((current) => current.map((entry) => entry.id === item.id ? { ...entry, name: event.target.value } : entry))} /></label>
            <label>Price<input type="number" min="0" step="0.01" value={item.price} onChange={(event) => setMenu((current) => current.map((entry) => entry.id === item.id ? { ...entry, price: Number(event.target.value) } : entry))} /></label>
            <span className={item.is_available ? "availability available" : "availability unavailable"}>{item.is_available ? "Available" : "Sold out"}</span>
            <div className="manage-actions"><button className="secondary-button" disabled={busy} onClick={() => void saveDish(item)}>Save</button><button className="text-button" disabled={busy} onClick={() => void setDishAvailability(item)}>{item.is_available ? "Mark sold out" : "Make available"}</button></div>
          </article>)}</div>
        </section>
        <section className="dashboard-panel"><div className="panel-heading"><div><h2>Incoming orders</h2><p>Changes sync live with the customer tracking page.</p></div></div>
          {!orders.length && <div className="empty-state">No orders have come in yet.</div>}
          <div className="order-list">{orders.map((order) => <article className="manage-order" key={order.id}>
            <div className="order-title"><div><strong>Order #{order.id.slice(0, 8)}</strong><small>{new Date(order.created_at).toLocaleString()}</small></div><span className="availability available">{order.status.replaceAll("_", " ")}</span></div>
            <p>{order.customer_name} · {order.customer_phone}<br />{order.delivery_address}</p>
            <ul>{order.order_items.map((item, index) => <li key={`${item.item_name}-${index}`}>{item.quantity} × {item.item_name} · ₹{item.unit_price}</li>)}</ul>
            <div className="order-title"><strong>₹{Number(order.total).toFixed(2)}</strong><div className="manage-actions">
              {order.status === "confirmed" && <button className="primary-button" onClick={() => void updateOrderStatus(order.id, "preparing")}>Start preparing</button>}
              {order.status === "preparing" && <button className="primary-button" onClick={() => void updateOrderStatus(order.id, "ready_for_pickup")}>Ready for pickup</button>}
              {order.status === "ready_for_pickup" && <select aria-label="Assign delivery partner" value={order.delivery_partner_id ?? ""} onChange={(event) => void assignPartner(order.id, event.target.value)}><option value="">Assign delivery partner</option>{partners.map((partner) => <option value={partner.id} key={partner.id}>{partner.full_name ?? partner.phone ?? partner.id}</option>)}</select>}
            </div></div>
          </article>)}</div>
        </section>
      </>}
    </section>
  );
}

export default function RestaurantDashboardPage() {
  return <DashboardGate role="restaurant_admin" title="Restaurant dashboard">{(userId) => <RestaurantConsole userId={userId} />}</DashboardGate>;
}
