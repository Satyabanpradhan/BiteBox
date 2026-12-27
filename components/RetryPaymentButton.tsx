"use client";

import { useState } from "react";
import { getSupabaseClient } from "@/lib/supabase";
import { Button } from "@/components/ui/button";

type PaymentInfo = {
  order_id: string;
  amount: number;
  currency: string;
  razorpay_order_id: string;
  razorpay_key_id: string;
  restaurant_name: string;
  customer_name: string;
  customer_phone: string;
};
type PaymentResult = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RazorpayOptions = {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill: { name: string; contact: string };
  theme: { color: string };
  handler: (result: PaymentResult) => void;
  modal: { ondismiss: () => void };
};

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => { open: () => void };
  }
}

export function RetryPaymentButton({ orderId }: { orderId: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function retryPayment() {
    setBusy(true);
    setMessage("");
    try {
      const supabase = getSupabaseClient();
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("Sign in to continue this payment.");
      const response = await fetch("/api/checkout/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ order_id: orderId }),
      });
      const data = await response.json() as PaymentInfo & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Could not retry payment.");
      if (!window.Razorpay) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://checkout.razorpay.com/v1/checkout.js";
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("Could not load Razorpay checkout."));
          document.body.appendChild(script);
        });
      }
      if (!window.Razorpay) throw new Error("Razorpay checkout did not initialize.");
      const checkout = new window.Razorpay({
        key: data.razorpay_key_id,
        amount: data.amount,
        currency: data.currency,
        name: "BiteBox",
        description: `Order from ${data.restaurant_name}`,
        order_id: data.razorpay_order_id,
        prefill: { name: data.customer_name, contact: data.customer_phone },
        theme: { color: "#ff5a1f" },
        handler: (payment) => {
          void (async () => {
            try {
              const verifyResponse = await fetch("/api/checkout/verify", {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
                body: JSON.stringify({ order_id: orderId, ...payment }),
              });
              const verified = await verifyResponse.json() as { error?: string };
              if (!verifyResponse.ok) throw new Error(verified.error ?? "Payment verification failed.");
              window.location.assign(`/orders/${orderId}`);
            } catch (error) {
              console.error("Could not verify retried payment", error);
              setMessage(error instanceof Error ? error.message : "Payment confirmation failed.");
              setBusy(false);
            }
          })();
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      checkout.open();
    } catch (error) {
      console.error("Could not retry order payment", error);
      setMessage(error instanceof Error ? error.message : "Could not retry payment.");
      setBusy(false);
    }
  }

  return <div className="retry-payment"><Button type="button" disabled={busy} onClick={() => void retryPayment()}>{busy ? "Opening secure payment?" : "Retry payment"}</Button>{message && <p className="tracking-error" role="alert">{message}</p>}</div>;
}
