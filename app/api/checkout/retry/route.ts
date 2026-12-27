import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  const accessToken = authorization?.startsWith("Bearer ") ? authorization.slice(7) : null;
  if (!accessToken) return NextResponse.json({ error: "Sign in before retrying payment." }, { status: 401 });

  let body: { order_id?: unknown };
  try {
    body = await request.json() as { order_id?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid payment retry request." }, { status: 400 });
  }
  if (typeof body.order_id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.order_id)) {
    return NextResponse.json({ error: "Invalid order reference." }, { status: 400 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: { user }, error: userError } = await supabase.auth.getUser(accessToken);
    if (userError || !user) return NextResponse.json({ error: "Your session expired. Please try again." }, { status: 401 });

    const { data: order, error } = await supabase
      .from("orders")
      .select("id,customer_id,status,payment_method,payment_status,total,razorpay_order_id,customer_name,customer_phone,restaurants(name)")
      .eq("id", body.order_id)
      .eq("customer_id", user.id)
      .maybeSingle();
    if (error) throw error;
    if (!order) return NextResponse.json({ error: "This order could not be found." }, { status: 404 });
    if (order.payment_method !== "razorpay" || order.payment_status !== "pending" || order.status !== "pending_payment" || !order.razorpay_order_id) {
      return NextResponse.json({ error: "This order does not have a retryable payment." }, { status: 409 });
    }
    const keyId = process.env.RAZORPAY_KEY_ID;
    if (!keyId) return NextResponse.json({ error: "Razorpay is not configured on the server." }, { status: 503 });
    const restaurant = Array.isArray(order.restaurants) ? order.restaurants[0] : order.restaurants;
    return NextResponse.json({
      order_id: order.id,
      amount: Math.round(Number(order.total) * 100),
      currency: "INR",
      razorpay_order_id: order.razorpay_order_id,
      razorpay_key_id: keyId,
      restaurant_name: restaurant?.name ?? "BiteBox restaurant",
      customer_name: order.customer_name,
      customer_phone: order.customer_phone,
    });
  } catch (error) {
    console.error("Could not prepare payment retry", error);
    return NextResponse.json({ error: "Could not retry this payment. Please try again." }, { status: 500 });
  }
}
