import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const assignableRoles = ["customer", "restaurant_admin", "delivery_partner"] as const;
type AssignableRole = typeof assignableRoles[number];

async function authorizeSuperAdmin(request: Request) {
  const configuredEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  if (!configuredEmail) {
    return { response: NextResponse.json({ error: "Super-admin email is not configured on the server." }, { status: 503 }) };
  }

  const authorization = request.headers.get("authorization");
  const accessToken = authorization?.startsWith("Bearer ") ? authorization.slice(7) : null;
  if (!accessToken) {
    return { response: NextResponse.json({ error: "Sign in to continue." }, { status: 401 }) };
  }

  let supabase;
  try {
    supabase = getSupabaseAdmin();
  } catch (error) {
    console.error("Super-admin role management is not configured", error);
    return { response: NextResponse.json({ error: "Server role-management keys are not configured." }, { status: 503 }) };
  }

  const { data: { user }, error: authError } = await supabase.auth.getUser(accessToken);
  if (authError || !user) {
    return { response: NextResponse.json({ error: "Your session could not be verified." }, { status: 401 }) };
  }
  if (user.email?.trim().toLowerCase() !== configuredEmail) {
    return { response: NextResponse.json({ error: "Only the configured super-admin can manage account roles." }, { status: 403 }) };
  }

  const { data: profile, error: profileError } = await supabase
    .from("users")
    .select("role")
    .eq("id", user.id)
    .single();
  if (profileError) {
    console.error("Could not verify super-admin profile", profileError);
    return { response: NextResponse.json({ error: "Could not verify the account role." }, { status: 500 }) };
  }
  if (profile.role !== "admin") {
    return { response: NextResponse.json({ error: "The configured account must first be assigned the admin role." }, { status: 403 }) };
  }

  return { supabase, user };
}

export async function GET(request: Request) {
  try {
    const authorization = await authorizeSuperAdmin(request);
    if ("response" in authorization) return authorization.response;
    return NextResponse.json({ canManageRoles: true });
  } catch (error) {
    console.error("Could not check super-admin access", error);
    return NextResponse.json({ error: "Could not check super-admin access." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const authorization = await authorizeSuperAdmin(request);
    if ("response" in authorization) return authorization.response;
    const { supabase, user: currentUser } = authorization;

    let body: { email?: unknown; role?: unknown };
    try {
      body = await request.json() as { email?: unknown; role?: unknown };
    } catch {
      return NextResponse.json({ error: "Invalid role update request." }, { status: 400 });
    }

    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const role = body.role;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof role !== "string" ||
        !assignableRoles.includes(role as AssignableRole)) {
      return NextResponse.json({ error: "Enter a valid email and select an allowed account role." }, { status: 400 });
    }

    const perPage = 1000;
    let targetUser: { id: string; email?: string } | undefined;
    for (let page = 1; page <= 1000; page += 1) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
      if (error) throw error;
      targetUser = data.users.find((candidate) => candidate.email?.trim().toLowerCase() === email);
      if (targetUser || data.users.length < perPage) break;
    }

    if (!targetUser) {
      return NextResponse.json({ error: "No registered account was found for that email. Ask the user to sign up first." }, { status: 404 });
    }
    if (targetUser.id === currentUser.id) {
      return NextResponse.json({ error: "The super-admin account cannot change its own role here." }, { status: 400 });
    }

    const { data: targetProfile, error: targetProfileError } = await supabase
      .from("users")
      .select("role")
      .eq("id", targetUser.id)
      .maybeSingle();
    if (targetProfileError) {
      console.error("Could not verify target account role", targetProfileError);
      return NextResponse.json({ error: "Could not verify the account role." }, { status: 500 });
    }
    if (targetProfile?.role === "admin") {
      return NextResponse.json({ error: "The one-time platform admin role cannot be changed here." }, { status: 409 });
    }

    const { data: profile, error: updateError } = await supabase
      .from("users")
      .update({ role: role as AssignableRole })
      .eq("id", targetUser.id)
      .select("id")
      .maybeSingle();
    if (updateError) {
      console.error("Could not update account role", updateError);
      return NextResponse.json({ error: "The account profile could not be updated." }, { status: 500 });
    }
    if (!profile) {
      return NextResponse.json({ error: "The account has no BiteBox profile yet. Ask the user to finish signup first." }, { status: 409 });
    }

    return NextResponse.json({ email, role }, { status: 200 });
  } catch (error) {
    console.error("Super-admin role update failed", error);
    return NextResponse.json({ error: "Could not update this account role." }, { status: 500 });
  }
}
