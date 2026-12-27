"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Copy, X } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { calculateTransparentBill } from "@/lib/pricing";
import type { CartItem, GroupCartPayloadItem, MenuItem, Restaurant } from "@/lib/types";
import { Button } from "@/components/ui/button";

type Props = {
  open: boolean;
  items: CartItem[];
  onItemsChange: (items: CartItem[]) => void;
  onClose: () => void;
};

type GroupCart = { id: string; share_code: string; participant_ids: string[]; name: string };
type SavedAddress = { id: string; label: string; recipient_name: string; recipient_phone: string; address_line: string; is_default: boolean };
type CheckoutResponse = {
  order_id: string;
  payment_method: "razorpay" | "cash";
  amount: number;
  currency: string;
  razorpay_order_id: string | null;
  razorpay_key_id: string | null;
  restaurant_name: string;
  customer_name: string;
  customer_phone: string;
};
type RazorpayResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RazorpayOptions = {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill: { name: string; contact: string };
  theme: { color: string };
  handler: (response: RazorpayResponse) => void;
  modal: { ondismiss: () => void };
};

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => { open: () => void };
  }
}

export function CartDrawer({ open, items, onItemsChange, onClose }: Props) {
  const [group, setGroup] = useState<GroupCart | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [checkoutName, setCheckoutName] = useState("");
  const [checkoutPhone, setCheckoutPhone] = useState("");
  const [checkoutAddress, setCheckoutAddress] = useState("");
  const skipNextSync = useRef(false);
  const remoteItems = useRef(new Map<string, number>());
  const router = useRouter();
  const bill = calculateTransparentBill(items);
  const groupId = group?.id;

  const ensureUser = useCallback(async () => {
    const supabase = getSupabaseClient();
    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (session?.user) return session.user;
    const { data, error } = await supabase.auth.signInAnonymously();
    if (error) throw new Error(`Sign in to use group ordering. ${error.message}`);
    if (!data.user) throw new Error("Could not start a group-order session.");
    return data.user;
  }, []);

  const loadGroup = useCallback(async (shareCode: string) => {
    const supabase = getSupabaseClient();
    const user = await ensureUser();
    const { error: joinError } = await supabase.rpc("join_group_cart", { p_share_code: shareCode });
    if (joinError) throw joinError;
    const { data, error } = await supabase.from("group_carts").select("id,share_code,participant_ids,name,items").eq("share_code", shareCode).single();
    if (error) throw error;
    const row = data as GroupCart & { items: GroupCartPayloadItem[] };
    const itemIds = row.items.map((item) => item.menu_item_id);
    if (itemIds.length) {
      const { data: menuData, error: menuError } = await supabase
        .from("menu_items")
        .select("*, restaurants(id,name,delivery_fee)")
        .in("id", itemIds);
      if (menuError) throw menuError;
      const menuById = new Map((menuData ?? []).map((item) => [item.id, item]));
      const mapped: CartItem[] = row.items.flatMap((line) => {
        const menu = menuById.get(line.menu_item_id);
        if (!menu) return [];
        const restaurant = menu.restaurants as Pick<Restaurant, "id" | "name" | "delivery_fee">;
        return [{ item: menu as MenuItem, restaurant, quantity: line.quantity }];
      });
      remoteItems.current = new Map(mapped.map((line) => [line.item.id, line.quantity]));
      onItemsChange(mapped);
    } else {
      remoteItems.current = new Map();
      onItemsChange([]);
    }
    skipNextSync.current = true;
    setGroup(row);
    setMessage(`Group order joined as ${user.is_anonymous ? "guest" : user.email ?? "member"}.`);
  }, [ensureUser, onItemsChange]);

  useEffect(() => {
    if (!open) return;
    const code = new URLSearchParams(window.location.search).get("group");
    if (!code) return;
    void loadGroup(code).catch((error: unknown) => {
      console.error("Could not join group cart", error);
      setMessage(error instanceof Error ? error.message : "Could not join this group order.");
    });
  }, [open, loadGroup]);

  useEffect(() => {
    if (!groupId) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`group-cart-${groupId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "group_carts", filter: `id=eq.${groupId}` }, (payload) => {
        const updated = payload.new as GroupCart & { items: GroupCartPayloadItem[] };
        remoteItems.current = new Map(updated.items.map((line) => [line.menu_item_id, line.quantity]));
        skipNextSync.current = true;
        setGroup(updated);
        void (async () => {
          try {
            const itemIds = updated.items.map((line) => line.menu_item_id);
            if (!itemIds.length) {
              onItemsChange([]);
              return;
            }
            const { data, error } = await supabase.from("menu_items").select("*, restaurants(id,name,delivery_fee)").in("id", itemIds);
            if (error) throw error;
            const menuById = new Map((data ?? []).map((item) => [item.id, item]));
            const mapped = updated.items.flatMap((line) => {
              const menu = menuById.get(line.menu_item_id);
              if (!menu) return [];
              return [{
                item: menu as MenuItem,
                restaurant: menu.restaurants as Pick<Restaurant, "id" | "name" | "delivery_fee">,
                quantity: line.quantity,
              }];
            });
            onItemsChange(mapped);
          } catch (error) {
            console.error("Could not refresh shared cart", error);
            setMessage("Could not refresh the shared cart. Please reload.");
          }
        })();
      })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR") setMessage("Live group updates are unavailable. Check Supabase Realtime configuration.");
      });
    return () => { void supabase.removeChannel(channel); };
  }, [groupId, onItemsChange]);

  useEffect(() => {
    if (!group) return;
    if (skipNextSync.current) {
      skipNextSync.current = false;
      return;
    }
    const nextQuantities = new Map(items.map((line) => [line.item.id, line.quantity]));
    const itemIds = new Set([...remoteItems.current.keys(), ...nextQuantities.keys()]);
    const changes = [...itemIds]
      .map((menuItemId) => ({
        menuItemId,
        delta: (nextQuantities.get(menuItemId) ?? 0) - (remoteItems.current.get(menuItemId) ?? 0),
      }))
      .filter((change) => change.delta !== 0);
    if (!changes.length) return;
    remoteItems.current = nextQuantities;
    void (async () => {
      const supabase = getSupabaseClient();
      const results = await Promise.all(changes.map(({ menuItemId, delta }) =>
        supabase.rpc("change_group_cart_item", {
          p_group_cart_id: group.id,
          p_menu_item_id: menuItemId,
          p_delta: delta,
        }),
      ));
      const failed = results.find((result) => result.error);
      if (failed?.error) {
        console.error("Could not update shared group cart", failed.error);
        setMessage("A cart change could not be saved. Restoring the last saved group cart.");
        try {
          await loadGroup(group.share_code);
        } catch (error) {
          console.error("Could not restore group cart", error);
          setMessage("The shared cart could not be refreshed. Reload the page and try again.");
        }
      }
    })();
  }, [items, group, loadGroup]);

  useEffect(() => {
    if (!checkoutOpen) return;
    let active = true;
    void (async () => {
      try {
        const supabase = getSupabaseClient();
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.user) return;
        const { data, error } = await supabase
          .from("customer_addresses")
          .select("id,label,recipient_name,recipient_phone,address_line,is_default")
          .eq("customer_id", session.user.id)
          .order("is_default", { ascending: false });
        if (error) {
          if (error.code === "42P01" || error.code === "PGRST205") return;
          throw error;
        }
        if (active) {
          const addresses = (data ?? []) as SavedAddress[];
          setSavedAddresses(addresses);
          const preferred = addresses.find((address) => address.is_default);
          if (preferred) {
            setSelectedAddressId(preferred.id);
            setCheckoutName(preferred.recipient_name);
            setCheckoutPhone(preferred.recipient_phone);
            setCheckoutAddress(preferred.address_line);
          }
        }
      } catch (error) {
        console.error("Could not load saved delivery addresses", error);
      }
    })();
    return () => { active = false; };
  }, [checkoutOpen]);

  async function startGroupOrder() {
    if (!items.length) {
      setMessage("Add at least one dish before starting a group order.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const supabase = getSupabaseClient();
      const user = await ensureUser();
      const groupItems: GroupCartPayloadItem[] = items.map((line) => ({ menu_item_id: line.item.id, quantity: line.quantity, added_by: user.id }));
      const { data, error } = await supabase.from("group_carts").insert({
        owner_id: user.id,
        participant_ids: [user.id],
        name: "Bite Box group order",
        items: groupItems,
      }).select("id,share_code,participant_ids,name").single();
      if (error) throw error;
      const created = data as GroupCart;
      remoteItems.current = new Map(items.map((line) => [line.item.id, line.quantity]));
      skipNextSync.current = true;
      setGroup(created);
      const shareUrl = `${window.location.origin}${window.location.pathname}?group=${created.share_code}`;
      try {
        await navigator.clipboard.writeText(shareUrl);
        setMessage("Share link copied. Friends can join and add dishes to this live cart.");
      } catch {
        setMessage("Group created. Copy the share link shown below to invite friends.");
      }
    } catch (error) {
      console.error("Could not create group cart", error);
      setMessage(error instanceof Error ? error.message : "Could not create a group order.");
    } finally {
      setBusy(false);
    }
  }

  async function copyGroupLink() {
    if (!group) return;
    const shareUrl = `${window.location.origin}${window.location.pathname}?group=${group.share_code}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setMessage("Group link copied.");
    } catch {
      setMessage(shareUrl);
    }
  }

  async function loadRazorpayScript() {
    if (window.Razorpay) return;
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Could not load Razorpay checkout."));
      document.body.appendChild(script);
    });
    if (!window.Razorpay) throw new Error("Razorpay checkout did not initialize.");
  }

  async function submitOrder(event: FormEvent<HTMLFormElement>) {
      event.preventDefault();
      if (!items.length) return;
      if (new Set(items.map((line) => line.restaurant.id)).size > 1) {
        setMessage("Checkout supports one restaurant per order. Remove dishes from other restaurants first.");
        return;
      }
      setBusy(true);
      setMessage("");
      try {
        const supabase = getSupabaseClient();
        await ensureUser();
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError || !session?.access_token) throw new Error("Your session could not be verified. Please try again.");
        const form = new FormData(event.currentTarget);
        const paymentMethod = String(form.get("payment_method")) as "razorpay" | "cash";
        if (paymentMethod === "razorpay") await loadRazorpayScript();
        const response = await fetch("/api/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({
            customer_name: form.get("customer_name"),
            customer_phone: form.get("customer_phone"),
            delivery_address: form.get("delivery_address"),
            payment_method: paymentMethod,
            items: items.map((line) => ({ menu_item_id: line.item.id, quantity: line.quantity })),
          }),
        });
        const result = await response.json() as CheckoutResponse & { error?: string };
        if (!response.ok) throw new Error(result.error ?? "Could not create your order.");
        if (result.payment_method === "cash") {
          onItemsChange([]);
          router.push(`/orders/${result.order_id}`);
          return;
        }
        if (!result.razorpay_order_id || !result.razorpay_key_id || !window.Razorpay) {
          throw new Error("Payment checkout details are incomplete. Please contact support.");
        }
        const razorpay = new window.Razorpay({
          key: result.razorpay_key_id,
          amount: result.amount,
          currency: result.currency,
          name: "Bite Box",
          description: `Order from ${result.restaurant_name}`,
          order_id: result.razorpay_order_id,
          prefill: { name: result.customer_name, contact: result.customer_phone },
          theme: { color: "#15845d" },
          handler: (payment) => {
            void (async () => {
              try {
                const verifyResponse = await fetch("/api/checkout/verify", {
                  method: "POST",
                  headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
                  body: JSON.stringify({ order_id: result.order_id, ...payment }),
                });
                const verified = await verifyResponse.json() as { error?: string };
                if (!verifyResponse.ok) throw new Error(verified.error ?? "Payment verification failed.");
                onItemsChange([]);
                router.push(`/orders/${result.order_id}`);
              } catch (verificationError) {
                console.error("Payment confirmation needs attention", verificationError);
                setMessage(verificationError instanceof Error ? verificationError.message : "Payment could not be confirmed. Contact support before paying again.");
                setBusy(false);
              }
            })();
          },
          modal: { ondismiss: () => setBusy(false) },
        });
        razorpay.open();
      } catch (checkoutError) {
        console.error("Could not place order", checkoutError);
        setMessage(checkoutError instanceof Error ? checkoutError.message : "Could not place your order.");
        setBusy(false);
    }
  }

  const backdropClass = open ? "drawer-backdrop open" : "drawer-backdrop";
  const drawerClass = open ? "cart-drawer open" : "cart-drawer";

  return (
    <>
      <button className={backdropClass} onClick={onClose} aria-label="Close cart" tabIndex={open ? 0 : -1} />
      <aside className={drawerClass} aria-label="Shopping cart" aria-hidden={!open}>
        <div className="drawer-header">
          <div><h2>Your cart</h2><span className="restaurant-meta">{items.reduce((sum, line) => sum + line.quantity, 0)} items</span></div>
          <button className="icon-button" onClick={onClose} aria-label="Close cart"><X size={18} /></button>
        </div>
        <div className="drawer-items">
          {!items.length && <div className="empty-state">Your cart is empty.<br />Add a dish to get started.</div>}
          {items.map((line) => (
            <div className="cart-line" key={line.item.id}>
              <img src={line.item.image_url ?? "/food-placeholder.svg"} alt={line.item.name} />
              <div><h4>{line.item.name}</h4><small>₹{line.item.price} · {line.restaurant.name}</small></div>
              <div className="quantity-control">
                <button aria-label={`Remove one ${line.item.name}`} onClick={() => onItemsChange(line.quantity === 1 ? items.filter((item) => item.item.id !== line.item.id) : items.map((item) => item.item.id === line.item.id ? { ...item, quantity: item.quantity - 1 } : item))}>−</button>
                <span>{line.quantity}</span>
                <button aria-label={`Add one ${line.item.name}`} onClick={() => onItemsChange(items.map((item) => item.item.id === line.item.id ? { ...item, quantity: item.quantity + 1 } : item))}>+</button>
              </div>
            </div>
          ))}
        </div>
        <div className="group-panel">
          <h3>{group ? "Group order is live" : "Ordering with friends?"}</h3>
          <p>{group ? `${group.participant_ids.length} participant${group.participant_ids.length === 1 ? "" : "s"} · about ₹${Math.ceil(bill.grandTotal / Math.max(group.participant_ids.length, 1))} per person` : "Share a live cart, let everyone add dishes, and split the estimated bill evenly."}</p>
          {group ? (
            <div className="group-link"><input readOnly value={`${typeof window !== "undefined" ? window.location.origin : ""}?group=${group.share_code}`} aria-label="Group cart link" /><Button variant="secondary" onClick={() => void copyGroupLink()}><Copy size={14} /></Button></div>
          ) : <Button variant="secondary" disabled={busy} onClick={() => void startGroupOrder()}>{busy ? "Creating link..." : "Start a group order"}</Button>}
          {message && <p role="status" className="group-message">{message}</p>}
        </div>
        {!!items.length && (
          <div className="bill">
            <div className="bill-row"><span>Item total</span><strong>₹{bill.itemTotal.toFixed(2)}</strong></div>
            <div className="bill-row"><span>Delivery fee</span><strong>₹{bill.deliveryFee.toFixed(2)}</strong></div>
            <div className="bill-row"><span>Estimated food tax</span><strong>₹{bill.taxes.toFixed(2)}</strong></div>
            <div className="bill-row total"><span>Total</span><strong>₹{bill.grandTotal.toFixed(2)}</strong></div>
            <p className="bill-note">No platform or packaging fee is added. Tax is an estimate; restaurant tax configuration determines the final payable amount.</p>
            <Button onClick={() => { setMessage(""); setCheckoutOpen((current) => !current); }}>
              {checkoutOpen ? "Hide checkout" : "Continue to checkout"}
            </Button>
            {checkoutOpen && (
              <form className="checkout-form" onSubmit={(event) => void submitOrder(event)}>
                {savedAddresses.length > 0 && <label>Saved delivery address<select value={selectedAddressId} onChange={(event) => {
                  const address = savedAddresses.find((candidate) => candidate.id === event.target.value);
                  setSelectedAddressId(address?.id ?? "");
                  setCheckoutName(address?.recipient_name ?? "");
                  setCheckoutPhone(address?.recipient_phone ?? "");
                  setCheckoutAddress(address?.address_line ?? "");
                }}><option value="">Enter a different address</option>{savedAddresses.map((address) => <option value={address.id} key={address.id}>{address.label}{address.is_default ? " ? Default" : ""}</option>)}</select></label>}
                <label>Your name<input name="customer_name" required maxLength={100} placeholder="Full name" value={checkoutName} onChange={(event) => setCheckoutName(event.target.value)} /></label>
                <label>Phone number<input name="customer_phone" required type="tel" pattern="[+]?[0-9 ()-]{8,20}" placeholder="+91 98765 43210" value={checkoutPhone} onChange={(event) => setCheckoutPhone(event.target.value)} /></label>
                <label>Delivery address<textarea name="delivery_address" required maxLength={500} placeholder="Flat, street, area, city" value={checkoutAddress} onChange={(event) => setCheckoutAddress(event.target.value)} /></label>
                <p className="checkout-address-note">Save or manage delivery addresses in <a href="/account">My account</a>.</p>
                <label>Payment method<select name="payment_method" defaultValue="razorpay"><option value="razorpay">Razorpay (test mode)</option><option value="cash">Cash on delivery</option></select></label>
                <Button type="submit" disabled={busy}>{busy ? "Processing..." : "Place order"} · ₹{bill.grandTotal.toFixed(2)}</Button>
              </form>
            )}
          </div>
        )}
      </aside>
    </>
  );
}
