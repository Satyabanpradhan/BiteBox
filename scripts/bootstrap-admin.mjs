import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadLocalEnvironment() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || process.env[match[1]]) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    process.env[match[1]] = value;
  }
}

loadLocalEnvironment();

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
if (!url || !serviceRoleKey || !email) {
  throw new Error("Set NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPER_ADMIN_EMAIL in .env.local or the process environment.");
}

const supabase = createClient(url, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const { data: users, error: usersError } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
if (usersError) throw usersError;
const adminUser = users.users.find((user) => user.email?.trim().toLowerCase() === email);
if (!adminUser) throw new Error("No Supabase Auth account exists for SUPER_ADMIN_EMAIL. Sign up first.");
if (!adminUser.email_confirmed_at) throw new Error("Confirm this account's email before bootstrapping the platform admin role.");

const { data: currentAdmins, error: adminsError } = await supabase
  .from("users")
  .select("id")
  .eq("role", "admin")
  .limit(2);
if (adminsError) throw adminsError;
if (currentAdmins?.some((admin) => admin.id === adminUser.id)) {
  console.log("This verified account is already the BiteBox platform admin. No changes made.");
  process.exit(0);
}
if (currentAdmins?.length) {
  throw new Error("A different platform admin already exists. Refusing to create another one.");
}

const { data: profile, error: updateError } = await supabase
  .from("users")
  .update({ role: "admin" })
  .eq("id", adminUser.id)
  .select("id")
  .maybeSingle();
if (updateError) throw updateError;
if (!profile) throw new Error("The verified account has no BiteBox profile. Sign in once so Supabase can create its profile, then retry.");
console.log(`Verified account ${email} is now the one-time BiteBox platform admin.`);
