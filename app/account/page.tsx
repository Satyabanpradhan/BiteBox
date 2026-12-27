"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, MapPin, Star, Trash2 } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ThemeToggle";

type Address = { id: string; label: string; recipient_name: string; recipient_phone: string; address_line: string; is_default: boolean };
type AccountOrder = {
  id: string;
  restaurant_id: string;
  status: string;
  payment_status: string;
  total: number;
  created_at: string;
  restaurants: { name: string } | Array<{ name: string }> | null;
};
type Review = { order_id: string; rating: number; comment: string | null };

function isMissingFeatureTable(error: { code?: string }) {
  return error.code === "42P01" || error.code === "PGRST205";
}

export default function AccountPage() {
  const [userId, setUserId] = useState("");
  const [email, setEmail] = useState("");
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [orders, setOrders] = useState<AccountOrder[]>([]);
  const [reviews, setReviews] = useState<Record<string, Review>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const loadAccount = useCallback(async (id: string) => {
    const supabase = getSupabaseClient();
    const [profileResult, addressResult, orderResult, reviewResult] = await Promise.all([
      supabase.from("users").select("full_name,phone").eq("id", id).maybeSingle(),
      supabase.from("customer_addresses").select("id,label,recipient_name,recipient_phone,address_line,is_default").eq("customer_id", id).order("is_default", { ascending: false }).order("created_at", { ascending: false }),
      supabase.from("orders").select("id,restaurant_id,status,payment_status,total,created_at,restaurants(name)").eq("customer_id", id).order("created_at", { ascending: false }).limit(50),
      supabase.from("restaurant_reviews").select("order_id,rating,comment").eq("customer_id", id),
    ]);
    if (profileResult.error) throw profileResult.error;
    if (orderResult.error) throw orderResult.error;
    if (addressResult.error && !isMissingFeatureTable(addressResult.error)) throw addressResult.error;
    if (reviewResult.error && !isMissingFeatureTable(reviewResult.error)) throw reviewResult.error;
    setName(profileResult.data?.full_name ?? "");
    setPhone(profileResult.data?.phone ?? "");
    setAddresses((addressResult.error ? [] : addressResult.data ?? []) as Address[]);
    setOrders((orderResult.data ?? []) as unknown as AccountOrder[]);
    setReviews(Object.fromEntries((reviewResult.error ? [] : reviewResult.data ?? []).map((review) => [review.order_id, review as Review])));
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data: { session }, error } = await getSupabaseClient().auth.getSession();
        if (error) throw error;
        if (!session?.user) return;
        if (active) {
          setUserId(session.user.id);
          setEmail(session.user.email ?? "");
          setIsAnonymous(session.user.is_anonymous ?? false);
          await loadAccount(session.user.id);
        }
      } catch (error) {
        console.error("Could not load customer account", error);
        if (active) setMessage(error instanceof Error ? error.message : "Could not load your account.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [loadAccount]);

  async function signOut() {
    setBusy(true);
    try {
      const { error } = await getSupabaseClient().auth.signOut();
      if (error) throw error;
      setUserId("");
      setEmail("");
      setIsAnonymous(false);
      setAddresses([]);
      setOrders([]);
      setMessage("You have been signed out.");
    } catch (error) {
      console.error("Could not sign out", error);
      setMessage(error instanceof Error ? error.message : "Could not sign out.");
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const { error } = await getSupabaseClient().from("users").update({ full_name: name.trim(), phone: phone.trim() }).eq("id", userId);
      if (error) throw error;
      setMessage("Profile saved.");
    } catch (error) {
      console.error("Could not save customer profile", error);
      setMessage(error instanceof Error ? error.message : "Could not save your profile.");
    } finally {
      setBusy(false);
    }
  }

  async function addAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const makeDefault = form.get("is_default") === "on" || addresses.length === 0;
    try {
      const supabase = getSupabaseClient();
      if (makeDefault) {
        const { error } = await supabase.from("customer_addresses").update({ is_default: false }).eq("customer_id", userId).eq("is_default", true);
        if (error) throw error;
      }
      const { error } = await supabase.from("customer_addresses").insert({
        customer_id: userId,
        label: String(form.get("label")).trim(),
        recipient_name: String(form.get("recipient_name")).trim(),
        recipient_phone: String(form.get("recipient_phone")).trim(),
        address_line: String(form.get("address_line")).trim(),
        is_default: makeDefault,
      });
      if (error) throw error;
      formElement.reset();
      await loadAccount(userId);
      setMessage("Delivery address saved.");
    } catch (error) {
      console.error("Could not save delivery address", error);
      setMessage(error instanceof Error ? error.message : "Could not save this address.");
    } finally {
      setBusy(false);
    }
  }

  async function setDefaultAddress(address: Address) {
    setBusy(true);
    setMessage("");
    try {
      const supabase = getSupabaseClient();
      const { error: clearError } = await supabase.from("customer_addresses").update({ is_default: false }).eq("customer_id", userId).eq("is_default", true);
      if (clearError) throw clearError;
      const { error } = await supabase.from("customer_addresses").update({ is_default: true }).eq("id", address.id).eq("customer_id", userId);
      if (error) throw error;
      await loadAccount(userId);
    } catch (error) {
      console.error("Could not change default delivery address", error);
      setMessage(error instanceof Error ? error.message : "Could not change the default address.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteAddress(address: Address) {
    setBusy(true);
    setMessage("");
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.from("customer_addresses").delete().eq("id", address.id).eq("customer_id", userId);
      if (error) throw error;
      await loadAccount(userId);
      setMessage("Address removed.");
    } catch (error) {
      console.error("Could not remove delivery address", error);
      setMessage(error instanceof Error ? error.message : "Could not remove this address.");
    } finally {
      setBusy(false);
    }
  }

  async function saveReview(event: FormEvent<HTMLFormElement>, order: AccountOrder) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const { error } = await getSupabaseClient().from("restaurant_reviews").upsert({
        order_id: order.id,
        restaurant_id: order.restaurant_id,
        customer_id: userId,
        rating: Number(form.get("rating")),
        comment: String(form.get("comment") ?? "").trim() || null,
      }, { onConflict: "order_id" });
      if (error) throw error;
      await loadAccount(userId);
      setMessage("Thanks?your restaurant review is saved.");
    } catch (error) {
      console.error("Could not save restaurant review", error);
      setMessage(error instanceof Error ? error.message : "Could not save your review.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="account-page">
      <header className="account-header"><Link className="logo" href="/"><span className="logo-mark">B</span><span>Bite<span>Box</span></span></Link><div><ThemeToggle /><Link href="/" className="account-back"><ArrowLeft size={15} /> Browse restaurants</Link>{userId && <button className="account-signout" type="button" disabled={busy} onClick={() => void signOut()}>Sign out</button>}</div></header>
      <div className="account-main">
        <div className="account-title"><span className="section-kicker">YOUR BITEBOX</span><h1>Account & orders</h1><p>{email || (isAnonymous ? "Guest checkout account" : "Manage your profile, addresses, and recent orders.")}</p></div>
        {message && <p className="dashboard-message" role="status">{message}</p>}
        {loading && <div className="empty-state">Loading your account?</div>}
        {!loading && !userId && <section className="account-panel"><h2>Sign in to your account</h2><p>Sign in to manage your profile and see your order history.</p><Link href="/login" className="primary-button button-link">Sign in</Link></section>}
        {!loading && !!userId && <div className="account-grid">
          <section className="account-panel"><div className="account-panel-heading"><div><h2>Profile</h2><p>{isAnonymous ? "This is your current guest checkout session." : "Keep your contact details up to date."}</p></div></div>
            <form className="dashboard-form" onSubmit={(event) => void saveProfile(event)}><label>Full name<input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} /></label><label>Phone number<input type="tel" maxLength={20} value={phone} onChange={(event) => setPhone(event.target.value)} /></label><Button type="submit" disabled={busy}>Save profile</Button></form>
          </section>
          <section className="account-panel"><div className="account-panel-heading"><div><h2>Saved addresses</h2><p>Choose a delivery spot for your next order.</p></div></div>
            {!addresses.length && <p className="account-muted">No saved addresses yet.</p>}
            <div className="saved-address-list">{addresses.map((address) => <article className="saved-address" key={address.id}><div><div className="saved-address-title"><MapPin size={15} /><strong>{address.label}</strong>{address.is_default && <span className="address-default">Default</span>}</div><p>{address.recipient_name} ? {address.recipient_phone}<br />{address.address_line}</p></div><div className="saved-address-actions">{!address.is_default && <button type="button" disabled={busy} onClick={() => void setDefaultAddress(address)}>Make default</button>}<button type="button" disabled={busy} aria-label={`Delete ${address.label} address`} onClick={() => void deleteAddress(address)}><Trash2 size={15} /></button></div></article>)}</div>
            <form className="dashboard-form address-form" onSubmit={(event) => void addAddress(event)}><h3>Add a delivery address</h3><label>Label<input name="label" required maxLength={40} placeholder="Home, Work?" /></label><label>Recipient name<input name="recipient_name" required maxLength={100} defaultValue={name} /></label><label>Phone<input name="recipient_phone" required type="tel" pattern="[+]?[0-9 ()-]{8,20}" defaultValue={phone} /></label><label>Full address<textarea name="address_line" required maxLength={500} placeholder="Flat, street, area, city" /></label>{addresses.length > 0 && <label className="checkbox-label"><input name="is_default" type="checkbox" /> Make this my default address</label>}<Button type="submit" disabled={busy}>Save address</Button></form>
          </section>
          <section className="account-panel account-orders"><div className="account-panel-heading"><div><h2>Order history</h2><p>Your latest 50 orders and restaurant reviews.</p></div></div>
            {!orders.length && <div className="empty-state">No orders yet. Browse restaurants to place your first order.</div>}
            <div className="account-order-list">{orders.map((order) => { const restaurant = Array.isArray(order.restaurants) ? order.restaurants[0] : order.restaurants; const review = reviews[order.id]; return <article className="account-order" key={order.id}><div className="account-order-heading"><div><strong>{restaurant?.name ?? "BiteBox restaurant"}</strong><small>Order #{order.id.slice(0, 8)} ? {new Date(order.created_at).toLocaleString()}</small></div><span className={`account-order-status ${order.status === "cancelled" ? "cancelled" : ""}`}>{order.status.replaceAll("_", " ")}</span></div><div className="account-order-footer"><span>Total ?{Number(order.total).toFixed(2)} ? {order.payment_status}</span><Link href={`/orders/${order.id}`}>Track order</Link></div>{order.status === "delivered" && <form className="review-form" onSubmit={(event) => void saveReview(event, order)}><label>Your rating<select name="rating" defaultValue={String(review?.rating ?? 5)}><option value="5">5 ? Excellent</option><option value="4">4 ? Good</option><option value="3">3 ? Okay</option><option value="2">2 ? Poor</option><option value="1">1 ? Bad</option></select></label><label>Review<textarea name="comment" maxLength={1000} defaultValue={review?.comment ?? ""} placeholder="What did you enjoy?" /></label><Button type="submit" disabled={busy}>{review ? "Update review" : "Review restaurant"}</Button></form>}</article>; })}</div>
          </section>
        </div>}
      </div>
    </main>
  );
}
