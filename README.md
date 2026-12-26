# Bite Box

Responsive Next.js App Router starter for a location-aware food ordering app. Restaurant and dish listings come from Supabase; address search uses OpenStreetMap Nominatim to translate an India address into coordinates, then the app filters actual Supabase restaurant coordinates by distance.

## Project layout

```text
app/
  api/
    checkout/route.ts             # Validates prices and creates Razorpay/COD orders
    checkout/verify/route.ts      # Verifies Razorpay payment signatures
    geocode/route.ts              # Address-to-coordinate lookup
  orders/[id]/page.tsx            # Supabase Realtime order tracking
  login/page.tsx                  # Email/password auth and role-based redirect
  dashboard/
    admin/page.tsx                # Platform overview and restaurant moderation
    restaurant/page.tsx           # Restaurant admin: menu and live order queue
    delivery/page.tsx             # Delivery partner: assignments and status updates
  globals.css
  layout.tsx
  page.tsx                        # Nearby restaurant search and diet/budget filters
components/
  CartDrawer.tsx                  # Transparent bill, checkout and group cart
  DashboardGate.tsx               # Authenticated role checks for partner pages
  RestaurantCard.tsx              # Dish cards and short video previews
  ui/button.tsx
lib/
  pricing.ts
  supabase.ts                     # Browser Supabase client
  supabase-admin.ts               # Server-only service-role client
  types.ts
supabase/
  schema.sql                      # Tables, RLS, role guard and Realtime publication
.env.example
```

## Local setup

1. Use Node.js 20.9 or newer and run `npm install`.
2. Copy `.env.example` to `.env.local`. Fill the Supabase URL, anon key, service-role key, Nominatim contact email, and Razorpay **test** keys. Never expose service-role or Razorpay secret keys to client-side code.
3. In Supabase Authentication, enable **Anonymous Sign-Ins** (used for guest orders and group carts).
4. Run `supabase/schema.sql` in the Supabase SQL Editor.
5. Add your real restaurants, menu items, image/video URLs, delivery fees, coordinates, and tax rates to Supabase. Restaurant discovery deliberately does not invent listings: it uses those stored coordinates to show nearby participating restaurants.
6. Create partner accounts from `/login`, then assign roles as a trusted administrator in the SQL Editor:
   ```sql
   update public.users set role = 'restaurant_admin'
   where id = (select id from auth.users where email = 'restaurant@example.com');

   update public.users set role = 'delivery_partner'
   where id = (select id from auth.users where email = 'courier@example.com');

   update public.users set role = 'admin'
   where id = (select id from auth.users where email = 'admin@example.com');
   ```
   For an existing database, run `supabase/add-admin-role.sql` by itself first, then rerun `supabase/schema.sql`. Create the admin account through `/login` before assigning its role. Role changes must be made by a trusted administrator in the SQL Editor; never allow public users to set their own role.
7. Run `npm run dev` and open `http://localhost:3000`.

`RAZORPAY_KEY_ID` is returned to the browser only after an authenticated checkout request; `RAZORPAY_KEY_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` are server-only. The checkout API recalculates prices and taxes from menu records before creating an order and verifies captured payment amount and signature server-side. Test Razorpay payments in test mode only.

## Location and data notes

The location field accepts a neighbourhood, landmark, or city and uses Nominatim with India-only search; the browser's current-location option uses the Geolocation API with permission. Nearby results are ordered by distance and filtered using restaurant latitude/longitude. Nominatim is a community geocoder with usage limits and no production SLA; for high traffic, replace `app/api/geocode/route.ts` with a contracted geocoding provider and follow its attribution and rate-limit requirements.

No live merchant/menu feed or Supabase credentials are included. Add verified merchant/menu data to Supabase before expecting location-based restaurant results. Dish video previews are optional and are capped at five seconds in the card UI.

## Implemented scope

- Nearby restaurant and menu search plus Under ₹150, High Protein, Pure Veg, and 15-minute delivery filters.
- PostGIS-backed radius lookup and Supabase Realtime refreshes for restaurant/menu availability.
- Transparent per-item tax, delivery fee, and bill; no platform or packaging fee is added by the app.
- Shared group carts with participant count, Realtime updates, and equal per-person estimated split.
- Customer checkout for Razorpay test mode and cash on delivery; order tracking subscribes to Supabase Realtime.
- Role-gated restaurant and delivery-partner workspaces, with menu/order updates protected by RLS.
- Role-gated platform admin workspace for restaurant moderation and recent-order monitoring.
- RLS-protected profile, restaurant, menu, order, order item, and group-cart tables.

