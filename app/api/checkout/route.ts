import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

type CheckoutRequest = {
  customer_name?: string;
  customer_phone?: string;
  delivery_address?: string;
  payment_method?: "razorpay" | "cash";
  items?: Array<{ menu_item_id: string; quantity: number }>;
};

function getBearerToken(request: Request) {
  const authorization = request.headers.get("authorization");
  return authorization?.startsWith("Bearer ") ? authorization.slice(7) : null;
}

export async function POST(request: Request) {
  const accessToken = getBearerToken(request);
  if (!accessToken) return NextResponse.json({ error: "Sign in before placing an order." }, { status: 401 });

  let body: CheckoutRequest;
  try {
    body = await request.json() as CheckoutRequest;
  } catch {
    return NextResponse.json({ error: "Invalid checkout request." }, { status: 400 });
  }

  const name = body.customer_name?.trim();
  const phone = body.customer_phone?.trim();
  const address = body.delivery_address?.trim();
  const paymentMethod = body.payment_method;
  const requestedItems = body.items;
  if (!name || !phone || !address || address.length > 500 || !["razorpay", "cash"].includes(paymentMethod ?? "") ||
      !Array.isArray(requestedItems) || requestedItems.length < 1 || requestedItems.length > 30) {
    return NextResponse.json({ error: "Enter valid delivery details and select 1–30 menu items." }, { status: 400 });
  }
  if (requestedItems.some((item) => !item || typeof item.menu_item_id !== "string" ||
      !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 50)) {
    return NextResponse.json({ error: "Cart contains an invalid item or quantity." }, { status: 400 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data: { user }, error: userError } = await supabase.auth.getUser(accessToken);
    if (userError || !user) return NextResponse.json({ error: "Your session expired. Please try again." }, { status: 401 });

    const quantities = new Map<string, number>();
    for (const item of requestedItems) quantities.set(item.menu_item_id, (quantities.get(item.menu_item_id) ?? 0) + item.quantity);
    if ([...quantities.values()].some((quantity) => quantity > 50)) {
      return NextResponse.json({ error: "A dish quantity cannot exceed 50." }, { status: 400 });
    }
    const ids = [...quantities.keys()];
    const { data: menuItems, error: menuError } = await supabase
      .from("menu_items")
      .select("id,restaurant_id,name,price,tax_rate,is_available")
      .in("id", ids);
    if (menuError) throw menuError;
    if (!menuItems || menuItems.length !== ids.length || menuItems.some((item) => !item.is_available)) {
      return NextResponse.json({ error: "Some dishes are unavailable. Refresh your cart and try again." }, { status: 409 });
    }
    const restaurantIds = [...new Set(menuItems.map((item) => item.restaurant_id))];
    if (restaurantIds.length !== 1) {
      return NextResponse.json({ error: "A checkout can contain dishes from one restaurant only. Start a separate cart for another restaurant." }, { status: 400 });
    }
    const { data: restaurant, error: restaurantError } = await supabase
      .from("restaurants")
      .select("id,name,delivery_fee,minimum_order,is_active")
      .eq("id", restaurantIds[0])
      .single();
    if (restaurantError) throw restaurantError;
    if (!restaurant.is_active) return NextResponse.json({ error: "This restaurant is not accepting orders." }, { status: 409 });

    const lines = menuItems.map((item) => {
      const quantity = quantities.get(item.id)!;
      const unitPrice = Number(item.price);
      const lineSubtotal = Math.round(unitPrice * quantity * 100) / 100;
      const taxRate = Number(item.tax_rate);
      return {
        menu_item_id: item.id,
        item_name: item.name,
        quantity,
        unit_price: unitPrice,
        tax_rate: taxRate,
        line_subtotal: lineSubtotal,
        tax_amount: Math.round(lineSubtotal * taxRate * 100) / 100,
      };
    });
    const itemTotal = lines.reduce((sum, item) => sum + item.line_subtotal, 0);
    if (itemTotal < Number(restaurant.minimum_order)) {
      return NextResponse.json({ error: `This restaurant has a ₹${Number(restaurant.minimum_order)} minimum order.` }, { status: 409 });
    }
    const deliveryFee = Number(restaurant.delivery_fee);
    const taxTotal = lines.reduce((sum, item) => sum + item.tax_amount, 0);
    const total = Math.round((itemTotal + deliveryFee + taxTotal) * 100) / 100;
    let razorpayOrderId: string | null = null;

    if (paymentMethod === "razorpay") {
      const keyId = process.env.RAZORPAY_KEY_ID;
      const keySecret = process.env.RAZORPAY_KEY_SECRET;
      if (!keyId || !keySecret) {
        return NextResponse.json({ error: "Razorpay test keys are not configured on the server." }, { status: 503 });
      }
      const razorpayResponse = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: Math.round(total * 100),
          currency: "INR",
          receipt: `bb_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`,
          notes: { customer_id: user.id, restaurant_id: restaurant.id },
        }),
      });
      if (!razorpayResponse.ok) {
        console.error("Razorpay order creation failed", await razorpayResponse.text());
        return NextResponse.json({ error: "Payment setup failed. Please retry or choose cash on delivery." }, { status: 502 });
      }
      const razorpayOrder = await razorpayResponse.json() as { id: string };
      razorpayOrderId = razorpayOrder.id;
    }

    const { data: order, error: orderError } = await supabase.from("orders").insert({
      customer_id: user.id,
      restaurant_id: restaurant.id,
      customer_name: name,
      customer_phone: phone,
      delivery_address: address,
      payment_method: paymentMethod,
      payment_status: "pending",
      status: paymentMethod === "razorpay" ? "pending_payment" : "confirmed",
      razorpay_order_id: razorpayOrderId,
      item_total: itemTotal,
      delivery_fee: deliveryFee,
      tax_total: taxTotal,
      total,
    }).select("id").single();
    if (orderError) throw orderError;

    const { error: itemsError } = await supabase.from("order_items").insert(lines.map((line) => ({ ...line, order_id: order.id })));
    if (itemsError) {
      await supabase.from("orders").delete().eq("id", order.id);
      throw itemsError;
    }

    return NextResponse.json({
      order_id: order.id,
      payment_method: paymentMethod,
      amount: Math.round(total * 100),
      currency: "INR",
      razorpay_order_id: razorpayOrderId,
      razorpay_key_id: paymentMethod === "razorpay" ? process.env.RAZORPAY_KEY_ID : null,
      restaurant_name: restaurant.name,
      customer_name: name,
      customer_phone: phone,
    }, { status: 201 });
  } catch (error) {
    console.error("Checkout request failed", error);
    return NextResponse.json({ error: "Could not create this order. Please try again." }, { status: 500 });
  }
}
