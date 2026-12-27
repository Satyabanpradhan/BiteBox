import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

type VerifyRequest = {
  order_id?: string;
  razorpay_order_id?: string;
  razorpay_payment_id?: string;
  razorpay_signature?: string;
};

export async function POST(request: Request) {
  const accessToken = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!accessToken) return NextResponse.json({ error: "Sign in before verifying a payment." }, { status: 401 });

  let body: VerifyRequest;
  try {
    body = await request.json() as VerifyRequest;
  } catch {
    return NextResponse.json({ error: "Invalid payment verification request." }, { status: 400 });
  }
  const { order_id, razorpay_order_id, razorpay_payment_id, razorpay_signature } = body;
  if (!order_id || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return NextResponse.json({ error: "Missing payment verification details." }, { status: 400 });
  }

  try {
    const secret = process.env.RAZORPAY_KEY_SECRET;
    if (!secret) return NextResponse.json({ error: "Razorpay is not configured on the server." }, { status: 503 });
    const expected = createHmac("sha256", secret).update(`${razorpay_order_id}|${razorpay_payment_id}`).digest();
    const provided = Buffer.from(razorpay_signature, "hex");
    if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
      return NextResponse.json({ error: "Payment signature could not be verified." }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data: { user }, error: userError } = await supabase.auth.getUser(accessToken);
    if (userError || !user) return NextResponse.json({ error: "Your session expired. Please try again." }, { status: 401 });
    const { data: order, error: orderError } = await supabase
      .from("orders")
      .select("id,customer_id,razorpay_order_id,payment_status,status,total")
      .eq("id", order_id)
      .eq("customer_id", user.id)
      .single();
    if (orderError) throw orderError;
    if (order.razorpay_order_id !== razorpay_order_id) {
      return NextResponse.json({ error: "Payment does not belong to this order." }, { status: 400 });
    }
    if (order.payment_status === "paid") return NextResponse.json({ order_id: order.id });

    const keyId = process.env.RAZORPAY_KEY_ID;
    if (!keyId) return NextResponse.json({ error: "Razorpay is not configured on the server." }, { status: 503 });
    const paymentResponse = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpay_payment_id)}`, {
      headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}` },
      cache: "no-store",
    });
    if (!paymentResponse.ok) {
      console.error("Could not fetch Razorpay payment details", await paymentResponse.text());
      return NextResponse.json({ error: "Payment status could not be confirmed. Contact support before retrying." }, { status: 502 });
    }
    const payment = await paymentResponse.json() as {
      order_id: string;
      amount: number;
      currency: string;
      status: string;
    };
    if (payment.order_id !== razorpay_order_id || payment.currency !== "INR" ||
        payment.amount !== Math.round(Number(order.total) * 100)) {
      return NextResponse.json({ error: "Captured amount does not match the order total." }, { status: 409 });
    }
    if (payment.status === "authorized") {
      const captureResponse = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpay_payment_id)}/capture`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ amount: payment.amount, currency: payment.currency }),
      });
      if (!captureResponse.ok) {
        console.error("Razorpay capture failed", await captureResponse.text());
        return NextResponse.json({ error: "Payment is authorized but could not be captured yet." }, { status: 502 });
      }
      payment.status = (await captureResponse.json() as { status: string }).status;
    }
    if (payment.status !== "captured") {
      return NextResponse.json({ error: "Payment is not captured against this Bite Box order." }, { status: 409 });
    }

    const { error: updateError } = await supabase.from("orders").update({
      payment_status: "paid",
      status: order.status === "pending_payment" ? "confirmed" : order.status,
      razorpay_payment_id,
    }).eq("id", order.id);
    if (updateError) throw updateError;
    return NextResponse.json({ order_id: order.id });
  } catch (error) {
    console.error("Payment verification failed", error);
    return NextResponse.json({ error: "Could not verify payment. Contact support before retrying." }, { status: 500 });
  }
}
