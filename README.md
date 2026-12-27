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
  ThemeToggle.tsx                 # Persisted light/dark theme switch
  ui/button.tsx
lib/
  pricing.ts
  supabase.ts                     # Browser Supabase client
  supabase-admin.ts               # Server-only service-role client
  types.ts
supabase/
  schema.sql                      # Tables, RLS, role guard and Realtime publication
  live-delivery-location.sql      # Consent-based, order-scoped live GPS sharing
.env.example
```

## Local setup

1. Use Node.js 20.9 or newer and run `npm install`.
2. Copy `.env.example` to `.env.local`. Fill the Supabase URL, anon key, service-role key, `SUPER_ADMIN_EMAIL`, Nominatim contact email, and Razorpay **test** keys. Never expose service-role or Razorpay secret keys to client-side code.
   For Vercel, add the two `NEXT_PUBLIC_SUPABASE_*` values under **Project Settings → Environment Variables** for the environments you deploy, then redeploy. `.env.local` is local-only and is not uploaded to GitHub.
3. In Supabase Authentication, enable **Anonymous Sign-Ins** (used for guest orders and group carts).
4. Run `supabase/schema.sql` in the Supabase SQL Editor, then run `supabase/one-time-admin.sql` to enforce one platform admin account.
   Then run `supabase/customer-features.sql` for saved addresses and delivered-order reviews, `supabase/restaurant-approval.sql` to require admin approval for new listings, `supabase/payment-state.sql` to hold online orders until payment is captured, and `supabase/live-delivery-location.sql` for secure live delivery-partner tracking.
5. Add your real restaurants, menu items, image/video URLs, delivery fees, coordinates, and tax rates to Supabase. Restaurant discovery deliberately does not invent listings: it uses those stored coordinates to show nearby participating restaurants.
6. Create the intended super-admin account from `/login` as a customer and confirm its email from Supabase. Set `SUPER_ADMIN_EMAIL` in `.env.local` to that exact address, then run `npm run bootstrap-admin`. The setup script refuses unverified accounts and refuses to replace an existing admin. Run it only after `supabase/one-time-admin.sql`; the database index also rejects a second admin. The dashboard can assign customer, restaurant, and delivery-partner roles, but cannot create or demote the platform admin. Admin email login verifies access through Supabase's sign-in link or OTP email. Never expose the service-role key to the browser.
7. Run `npm run dev` and open `http://localhost:3000`.

`RAZORPAY_KEY_ID` is returned to the browser only after an authenticated checkout request; `RAZORPAY_KEY_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` are server-only. The checkout API recalculates prices and taxes from menu records before creating an order and verifies captured payment amount and signature server-side. Test Razorpay payments in test mode only.

## Sign-in roles

The BiteBox sign-in page offers customer, restaurant, and admin choices. Customers can register themselves; restaurant and admin roles must be assigned by an administrator and are verified against the Supabase profile after sign-in. Admin sign-in uses a Supabase email link and also accepts a 6-digit code when the email template is configured for OTP. It does not create accounts. Add `http://localhost:3000/login?role=admin&magic_link=1`, `http://localhost:3000/reset-password`, and their production equivalents to Supabase Auth's allowed redirect URLs. For code-only emails, configure the Supabase Auth email template to include `{{ .Token }}`. Delivery partners retain a separate sign-in link. Restaurant owners can edit their own listing and menu; platform admins can review all listings and recent orders. Only the account configured in `SUPER_ADMIN_EMAIL` can assign roles from the admin dashboard.

The app's sign-in page and error messages use BiteBox wording. To change the sender name or branding in account-confirmation emails, configure Supabase Authentication email templates and SMTP settings in the Supabase dashboard.

## Location and data notes

The location field accepts a neighbourhood, landmark, or city and uses Nominatim with India-only search; the browser's current-location option uses the Geolocation API with permission. Nearby results are ordered by distance and filtered using restaurant latitude/longitude. Nominatim is a community geocoder with usage limits and no production SLA; for high traffic, replace `app/api/geocode/route.ts` with a contracted geocoding provider and follow its attribution and rate-limit requirements.

Live delivery tracking requires `supabase/live-delivery-location.sql`. A delivery partner must explicitly start sharing and allow browser location access while an order is out for delivery. The assigned customer sees the partner's latest GPS point on an OpenStreetMap map; points older than one minute are hidden, and the location record is deleted when sharing stops or the delivery ends. Browser geolocation requires HTTPS in production (localhost is allowed for development).

No live merchant/menu feed or Supabase credentials are included. Add verified merchant/menu data to Supabase before expecting location-based restaurant results. Dish video previews are optional and are capped at five seconds in the card UI.

## Implemented scope

- Nearby restaurant and menu search plus Under ₹150, High Protein, Pure Veg, and 15-minute delivery filters.
- Responsive mobile navigation and a persistent light/dark mode toggle across customer, login, dashboard, and order-tracking pages.
- PostGIS-backed radius lookup and Supabase Realtime refreshes for restaurant/menu availability.
- Transparent per-item tax, delivery fee, and bill; no platform or packaging fee is added by the app.
- Shared group carts with participant count, Realtime updates, and equal per-person estimated split.
- Customer checkout for Razorpay test mode and cash on delivery; unpaid Razorpay orders remain pending and can be retried from order tracking.
- Customer account with saved delivery addresses, recent order history, and one review per delivered order; restaurant ratings update from verified reviews.
- Customer password reset through Supabase email verification and a protected password-update page.
- Role-gated restaurant and delivery-partner workspaces, with menu/order updates protected by RLS; new restaurant listings require platform-admin approval.
- Opt-in live delivery GPS tracking, scoped to the assigned customer during active deliveries.
- Role-gated platform admin workspace for restaurant moderation and recent-order monitoring.
- RLS-protected profile, restaurant, menu, order, order item, live-delivery-location, and group-cart tables.

