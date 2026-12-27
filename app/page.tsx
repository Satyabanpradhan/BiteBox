"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Clock3, LocateFixed, MapPin, Menu, Search, ShoppingBag, Star, Utensils, X } from "lucide-react";
import { CartDrawer } from "@/components/CartDrawer";
import { RestaurantCard } from "@/components/RestaurantCard";
import { ThemeToggle } from "@/components/ThemeToggle";
import { getSupabaseClient } from "@/lib/supabase";
import type { CartItem, DietFilters, MenuItem, Restaurant } from "@/lib/types";
import { Button } from "@/components/ui/button";

type Coordinates = { latitude: number; longitude: number };
const EMPTY_FILTERS: DietFilters = { under150: false, highProtein: false, pureVeg: false, within15Minutes: false };
const CATEGORIES = [
  { name: "Pizza", count: "Wood-fired favourites", image: "https://images.unsplash.com/photo-1574071318508-1cdbab80d002?auto=format&fit=crop&w=320&q=80" },
  { name: "Burgers", count: "Big, juicy bites", image: "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=320&q=80" },
  { name: "Indian", count: "Comfort in every bite", image: "https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=320&q=80" },
  { name: "Healthy", count: "Feel-good bowls", image: "https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=320&q=80" },
  { name: "Dessert", count: "A little something sweet", image: "https://images.unsplash.com/photo-1551024506-0bccd828d307?auto=format&fit=crop&w=320&q=80" },
  { name: "Asian", count: "Fresh from the wok", image: "https://images.unsplash.com/photo-1569718212165-3a8278d5f624?auto=format&fit=crop&w=320&q=80" },
];

function distanceInMeters(from: Coordinates, to: Coordinates) {
  const radians = (value: number) => value * Math.PI / 180;
  const latitudeDelta = radians(to.latitude - from.latitude);
  const longitudeDelta = radians(to.longitude - from.longitude);
  const a = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function lookupLocationDirectly(query: string): Promise<Coordinates & { label: string }> {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("countrycodes", "in");
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("Location search is temporarily unavailable.");
  const matches = await response.json() as Array<{ lat: string; lon: string; display_name: string }>;
  if (!matches[0]) throw new Error("No matching location found. Try a nearby area or city.");
  return { latitude: Number(matches[0].lat), longitude: Number(matches[0].lon), label: matches[0].display_name };
}

export default function HomePage() {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [locationQuery, setLocationQuery] = useState("");
  const [locationLabel, setLocationLabel] = useState("");
  const [coordinates, setCoordinates] = useState<Coordinates | null>(null);
  const [radiusKm, setRadiusKm] = useState(15);
  const [filters, setFilters] = useState<DietFilters>(EMPTY_FILTERS);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [searchingLocation, setSearchingLocation] = useState(false);
  const [error, setError] = useState("");
  const [cartMessage, setCartMessage] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const loadRestaurants = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const supabase = getSupabaseClient();
      let distanceById = new Map<string, number>();
      let restaurantQuery = supabase
        .from("restaurants")
        .select("*, menu_items(*)")
        .eq("is_active", true)
        .eq("menu_items.is_available", true);
      if (coordinates) {
        const { data: nearby, error: nearbyError } = await supabase.rpc("nearby_restaurant_ids", {
          p_latitude: coordinates.latitude,
          p_longitude: coordinates.longitude,
          p_radius_meters: radiusKm * 1000,
        });
        if (nearbyError) throw nearbyError;
        const matches = (nearby ?? []) as Array<{ restaurant_id: string; distance_meters: number }>;
        if (!matches.length) {
          setRestaurants([]);
          return;
        }
        distanceById = new Map(matches.map((entry) => [entry.restaurant_id, entry.distance_meters]));
        restaurantQuery = restaurantQuery.in("id", matches.map((entry) => entry.restaurant_id));
      }
      const { data, error: queryError } = await restaurantQuery;
      if (queryError) throw queryError;
      setRestaurants((data ?? []).map((restaurant) => ({
        ...restaurant,
        ...(coordinates ? { distance_meters: distanceById.get(restaurant.id) } : {}),
      })) as Restaurant[]);
    } catch (loadError) {
      console.error("Could not load restaurants", loadError);
      setError(loadError instanceof Error ? loadError.message : "Could not load restaurants.");
    } finally {
      setLoading(false);
    }
  }, [coordinates, radiusKm]);

  useEffect(() => { void loadRestaurants(); }, [loadRestaurants]);

  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel("nearby-restaurant-feed")
      .on("postgres_changes", { event: "*", schema: "public", table: "restaurants" }, () => { void loadRestaurants(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "menu_items" }, () => { void loadRestaurants(); })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR") setError("Live menu updates are unavailable. Refresh to see the latest availability.");
      });
    return () => { void supabase.removeChannel(channel); };
  }, [loadRestaurants]);

  useEffect(() => {
    try {
      const savedItems = localStorage.getItem("bitebox-cart-v2");
      if (savedItems) setCartItems(JSON.parse(savedItems) as CartItem[]);
      const savedLocation = localStorage.getItem("bitebox-location-v2");
      if (savedLocation) {
        const parsed = JSON.parse(savedLocation) as { label: string; latitude: number; longitude: number };
        setLocationLabel(parsed.label);
        setLocationQuery(parsed.label);
        setCoordinates({ latitude: parsed.latitude, longitude: parsed.longitude });
      }
      if (new URLSearchParams(window.location.search).has("group")) setCartOpen(true);
    } catch (storageError) {
      console.error("Could not restore saved Bite Box state", storageError);
      localStorage.removeItem("bitebox-cart-v2");
      localStorage.removeItem("bitebox-location-v2");
    }
  }, []);

  useEffect(() => {
    localStorage.setItem("bitebox-cart-v2", JSON.stringify(cartItems));
  }, [cartItems]);

  useEffect(() => {
    if (!cartMessage) return;
    const timer = window.setTimeout(() => setCartMessage(""), 4000);
    return () => window.clearTimeout(timer);
  }, [cartMessage]);

  const nearbyRestaurants = useMemo(() => {
    const positioned = restaurants.map((restaurant) => ({
      ...restaurant,
      distance_meters: coordinates
        ? distanceInMeters(coordinates, { latitude: restaurant.latitude, longitude: restaurant.longitude })
        : undefined,
    }));
    const nearby = coordinates
      ? positioned.filter((restaurant) => (restaurant.distance_meters ?? Infinity) <= radiusKm * 1000)
      : positioned;
    return nearby.sort((a, b) => {
      if (a.distance_meters === undefined || b.distance_meters === undefined) return 0;
      return a.distance_meters - b.distance_meters;
    });
  }, [coordinates, radiusKm, restaurants]);

  const filteredRestaurants = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return nearbyRestaurants.flatMap((restaurant) => {
      if (filters.within15Minutes && restaurant.estimated_delivery_minutes > 15) return [];
      const matchingDishes = (restaurant.menu_items ?? []).filter((item) => {
        if (!item.is_available) return false;
        if (filters.under150 && item.price >= 150) return false;
        if (filters.highProtein && (item.protein_grams ?? 0) < 20) return false;
        if (filters.pureVeg && (!item.is_vegetarian || !restaurant.is_pure_veg)) return false;
        if (normalizedSearch && !`${item.name} ${item.description ?? ""} ${restaurant.name} ${restaurant.cuisine_type.join(" ")}`.toLowerCase().includes(normalizedSearch)) return false;
        return true;
      });
      return matchingDishes.length ? [{ restaurant, matchingDishes }] : [];
    });
  }, [filters, nearbyRestaurants, search]);

  const addToCart = useCallback((restaurant: Restaurant, item: MenuItem) => {
    if (cartItems.length && cartItems.some((line) => line.restaurant.id !== restaurant.id)) {
      setCartMessage("One order can come from one restaurant. Finish or clear your current cart before choosing another.");
      setCartOpen(true);
      return;
    }
    setCartMessage("");
    setCartItems((current) => {
      const existing = current.find((line) => line.item.id === item.id);
      if (existing) return current.map((line) => line.item.id === item.id ? { ...line, quantity: line.quantity + 1 } : line);
      return [...current, {
        item,
        restaurant: { id: restaurant.id, name: restaurant.name, delivery_fee: restaurant.delivery_fee },
        quantity: 1,
      }];
    });
    setCartOpen(true);
  }, [cartItems]);

  const updateLocation = useCallback(async (query: string) => {
    if (query.trim().length < 3) {
      setError("Enter at least 3 characters for your location.");
      return;
    }
    setSearchingLocation(true);
    setError("");
    try {
      let locationResult: Coordinates & { label?: string; error?: string };
      try {
        const response = await fetch(`/api/geocode?q=${encodeURIComponent(query.trim())}`);
        if (response.status === 502) {
          locationResult = await lookupLocationDirectly(query.trim());
        } else {
          locationResult = await response.json() as Coordinates & { label?: string; error?: string };
          if (!response.ok) throw new Error(locationResult.error ?? "Could not find that location.");
        }
      } catch (geocodeError) {
        if (geocodeError instanceof Error && geocodeError.message.startsWith("No matching location")) throw geocodeError;
        locationResult = await lookupLocationDirectly(query.trim());
      }
      const location = { latitude: locationResult.latitude, longitude: locationResult.longitude };
      const label = locationResult.label ?? query.trim();
      setCoordinates(location);
      setLocationLabel(label);
      setLocationQuery(label);
      localStorage.setItem("bitebox-location-v2", JSON.stringify({ ...location, label }));
    } catch (locationError) {
      setError(locationError instanceof Error ? locationError.message : "Could not find that location.");
    } finally {
      setSearchingLocation(false);
    }
  }, []);

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      setError("This browser does not support location services.");
      return;
    }
    setSearchingLocation(true);
    setError("");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const position = { latitude: coords.latitude, longitude: coords.longitude };
        setCoordinates(position);
        setLocationLabel("Your current location");
        setLocationQuery("Your current location");
        localStorage.setItem("bitebox-location-v2", JSON.stringify({ ...position, label: "Your current location" }));
        setSearchingLocation(false);
      },
      (geoError) => {
        setError(geoError.code === geoError.PERMISSION_DENIED
          ? "Location permission was denied. Enter your area or city instead."
          : "Could not read your current location. Enter your area or city instead.");
        setSearchingLocation(false);
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  }

  function toggleFilter(name: keyof DietFilters) {
    setFilters((current) => ({ ...current, [name]: !current[name] }));
  }

  const cartCount = cartItems.reduce((sum, line) => sum + line.quantity, 0);

  return (
    <main className="page-shell">
      <div className="announcement">Free delivery on your first order <span>Use code: BITEFREE</span></div>
      <header className="site-header">
        <div className="header-inner">
          <a className="logo" href="/" aria-label="BiteBox home"><span className="logo-mark"><Utensils size={19} /></span><span>Bite<span>Box</span></span></a>
          <nav className="main-nav" aria-label="Main navigation">
            <a href="#restaurants">Browse</a><a href="#how-it-works">How it works</a><a href="#offers">Offers</a>
          </nav>
          <div className="header-actions">
            <button className="location-trigger" onClick={() => document.getElementById("location-input")?.focus()} aria-label="Set delivery location">
              <MapPin size={17} /><span>{locationLabel || "Set your location"}</span>
            </button>
            <a className="account-link" href="/account">My orders</a>
            <a className="account-link" href="/login">Sign in</a>
            <ThemeToggle />
            <button className="header-cart" onClick={() => setCartOpen(true)} aria-label={`Open cart, ${cartCount} items`}>
              <ShoppingBag size={17} /> Cart ({cartCount})
            </button>
            <button
              className="mobile-menu-toggle"
              onClick={() => setMobileMenuOpen((open) => !open)}
              aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-navigation"
            >
              {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
        {mobileMenuOpen && <nav className="mobile-menu" id="mobile-navigation" aria-label="Mobile navigation">
          <a href="#restaurants" onClick={() => setMobileMenuOpen(false)}>Browse restaurants</a>
          <a href="#how-it-works" onClick={() => setMobileMenuOpen(false)}>How it works</a>
          <a href="#offers" onClick={() => setMobileMenuOpen(false)}>Offers</a>
          <a href="/account" onClick={() => setMobileMenuOpen(false)}>My orders & account</a>
          <a href="/login" onClick={() => setMobileMenuOpen(false)}>Sign in</a>
        </nav>}
      </header>

      <section className="hero">
        <div className="hero-content hero-layout">
          <div className="hero-copy">
            <div className="eyebrow"><span /> Fresh from local kitchens</div>
            <h1>Good food.<br /><em>Great mood.</em></h1>
            <p>Discover the best flavours around you and get them delivered fresh to your door.</p>
            <form className="search-row" onSubmit={(event) => { event.preventDefault(); void updateLocation(locationQuery); }}>
              <label className="search-input" htmlFor="location-input"><MapPin size={19} /><input id="location-input" value={locationQuery} onChange={(event) => setLocationQuery(event.target.value)} placeholder="Enter area, landmark, or city" /></label>
              <Button type="submit" disabled={searchingLocation}>{searchingLocation ? "Finding..." : "Find food"}</Button>
            </form>
            <div className="hero-secondary">
              <button className="location-link" onClick={useCurrentLocation} disabled={searchingLocation}><LocateFixed size={15} /> Use my current location</button>
              {locationLabel && <label className="radius-select">Within <select value={radiusKm} onChange={(event) => setRadiusKm(Number(event.target.value))}><option value={5}>5 km</option><option value={15}>15 km</option><option value={25}>25 km</option></select></label>}
            </div>
            <small className="map-attribution">Location search © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a></small>
            {error && <p className="error-message" role="alert">{error}</p>}
          </div>
          <div className="hero-visual" aria-label="Featured pizza">
            <div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" />
            <div className="hero-food-image"><img src="https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=900&q=85" alt="Freshly baked pizza" /></div>
            <div className="floating-card rating-card"><span className="rating-icon"><Star size={17} fill="currentColor" /></span><div><strong>4.9 <span>★</span></strong><small>12k+ happy foodies</small></div></div>
            <div className="floating-card delivery-card"><span className="delivery-icon">⚡</span><div><strong>25 min</strong><small>Average delivery</small></div></div>
          </div>
        </div>
      </section>

      <section className="category-section" id="offers" aria-labelledby="categories-title">
        <div className="section-heading"><div><span className="section-kicker">WHAT ARE YOU CRAVING?</span><h2 className="section-title" id="categories-title">Explore categories</h2></div></div>
        <div className="category-grid">
          {CATEGORIES.map((category) => <button className="category-card" key={category.name} onClick={() => { setSearch(category.name); document.getElementById("restaurants")?.scrollIntoView({ behavior: "smooth" }); }}>
            <strong>{category.name}</strong><small>{category.count}</small><img src={category.image} alt="" loading="lazy" />
          </button>)}
        </div>
      </section>

      <section className="filter-section" id="restaurants" aria-labelledby="filter-title">
        <h2 className="section-title" id="filter-title">Smart filters</h2>
        <p className="section-subtitle">Simple choices. No hidden fees or noisy pop-ups.</p>
        <div className="filters">
          <button className={`filter-button ${filters.under150 ? "active" : ""}`} onClick={() => toggleFilter("under150")}>Under ₹150</button>
          <button className={`filter-button ${filters.highProtein ? "active" : ""}`} onClick={() => toggleFilter("highProtein")}>High protein · 20g+</button>
          <button className={`filter-button ${filters.pureVeg ? "active" : ""}`} onClick={() => toggleFilter("pureVeg")}>Pure veg</button>
          <button className={`filter-button ${filters.within15Minutes ? "active" : ""}`} onClick={() => toggleFilter("within15Minutes")}>15-min delivery</button>
          <label className="dish-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search dish or restaurant" aria-label="Search dishes and restaurants" /></label>
        </div>
      </section>

      <section className="restaurant-section" aria-labelledby="restaurants-title">
        <div className="section-header"><div><span className="section-kicker">NEAR YOU</span><h2 className="section-title" id="restaurants-title">{locationLabel ? `Popular near ${locationLabel.split(",")[0]}` : "Popular right now"}</h2><p className="section-subtitle">{coordinates ? `Showing restaurants within ${radiusKm} km, sorted by distance.` : "Set your location to see nearby restaurants."}</p></div><Button variant="secondary" onClick={() => void loadRestaurants()} disabled={loading}>{loading ? "Loading..." : "Refresh"}</Button></div>
        {loading && <div className="empty-state">Loading restaurants and menus from Supabase…</div>}
        {!loading && error && restaurants.length === 0 && <div className="empty-state">{error}<br />Check your Supabase environment variables and apply the SQL schema.</div>}
        {!loading && !error && filteredRestaurants.length === 0 && <div className="empty-state">{coordinates ? `No matching restaurants within ${radiusKm} km. Try a larger radius or another location.` : "No restaurants match those filters yet. Set your location or adjust your filters."}</div>}
        {!loading && filteredRestaurants.length > 0 && (
          <div className="restaurant-grid">
            {filteredRestaurants.map(({ restaurant, matchingDishes }) => (
              <RestaurantCard key={restaurant.id} restaurant={restaurant} dishes={matchingDishes} onAdd={addToCart} />
            ))}
          </div>
        )}
      </section>

      <section className="how-section" id="how-it-works">
        <div className="how-content"><span className="section-kicker">SIMPLE AS ONE, TWO, THREE</span><h2>How BiteBox works</h2><div className="steps-grid">
          <article><span>01</span><div className="step-icon"><MapPin /></div><h3>Choose your location</h3><p>Find nearby kitchens around your delivery address.</p></article>
          <article><span>02</span><div className="step-icon"><Utensils /></div><h3>Pick your favourites</h3><p>Explore menus and order what you love.</p></article>
          <article><span>03</span><div className="step-icon"><Clock3 /></div><h3>Delivered fresh</h3><p>Track your order from kitchen to doorstep.</p></article>
        </div></div>
      </section>
      <footer className="site-footer"><a className="logo" href="/"><span className="logo-mark"><Utensils size={17} /></span><span>Bite<span>Box</span></span></a><p>Good food, wherever you are.</p><a href="/login?role=admin">Admin sign in</a><a href="/login">Partner sign in</a><small>© 2026 BiteBox · Restaurant availability depends on verified Supabase data.</small></footer>
      <CartDrawer open={cartOpen} items={cartItems} onItemsChange={setCartItems} onClose={() => setCartOpen(false)} />
      {cartMessage && <div className="toast show" role="status">{cartMessage}</div>}
    </main>
  );
}
