import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q")?.trim();
  if (!query || query.length < 3 || query.length > 120) {
    return NextResponse.json({ error: "Enter a location with at least 3 characters." }, { status: 400 });
  }

  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("q", query);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", "1");
    url.searchParams.set("countrycodes", "in");
    const response = await fetch(url, {
      headers: {
        "User-Agent": `BiteBoxFoodApp/1.0 (contact: ${process.env.NOMINATIM_CONTACT_EMAIL ?? "support@example.com"})`,
      },
      next: { revalidate: 3600 },
    });
    if (!response.ok) {
      return NextResponse.json({ error: "Location search is temporarily unavailable." }, { status: 502 });
    }
    const results = (await response.json()) as Array<{ lat: string; lon: string; display_name: string }>;
    const match = results[0];
    if (!match) return NextResponse.json({ error: "No matching location found. Try a nearby area or city." }, { status: 404 });
    return NextResponse.json({ latitude: Number(match.lat), longitude: Number(match.lon), label: match.display_name });
  } catch (error) {
    console.error("Geocoding request failed", error);
    return NextResponse.json({ error: "Could not look up that location right now." }, { status: 500 });
  }
}
