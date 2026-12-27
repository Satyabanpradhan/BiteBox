import type { CartItem } from "@/lib/types";

export function calculateTransparentBill(items: CartItem[]) {
  const itemTotal = Math.round(items.reduce((sum, line) => sum + line.item.price * line.quantity, 0) * 100) / 100;
  const deliveryFee = items.length ? Math.max(...items.map((line) => line.restaurant.delivery_fee)) : 0;
  const taxes = items.reduce((sum, line) => {
    const lineSubtotal = line.item.price * line.quantity;
    return sum + Math.round(lineSubtotal * line.item.tax_rate * 100) / 100;
  }, 0);
  const grandTotal = Math.round((itemTotal + deliveryFee + taxes) * 100) / 100;
  return { itemTotal, deliveryFee, taxes, grandTotal };
}
