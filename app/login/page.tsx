"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ThemeToggle";

type LoginRole = "customer" | "restaurant_admin" | "admin" | "delivery_partner";

const LOGIN_OPTIONS: Array<{ role: Exclude<LoginRole, "delivery_partner">; label: string; description: string }> = [
  { role: "customer", label: "Customer", description: "Order food and manage your account." },
  { role: "restaurant_admin", label: "Restaurant", description: "Manage your restaurant, menu, and orders." },
  { role: "admin", label: "Admin", description: "Manage BiteBox restaurant listings and orders." },
];

const ROLE_ROUTES: Record<LoginRole, string> = {
  customer: "/",
  restaurant_admin: "/dashboard/restaurant",
  admin: "/dashboard/admin",
  delivery_partner: "/dashboard/delivery",
};

export default function LoginPage() {
  const [role, setRole] = useState<LoginRole>("customer");
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("role") === "admin") setRole("admin");
  }, []);
  const [registering, setRegistering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpEmail, setOtpEmail] = useState("");
  const router = useRouter();

  async function goToDashboard(userId: string, expectedRole: LoginRole) {
    const { data, error } = await getSupabaseClient().from("users").select("role").eq("id", userId).single();
    if (error) throw error;
    if (data.role !== expectedRole) {
      const { error: signOutError } = await getSupabaseClient().auth.signOut();
      if (signOutError) throw signOutError;
      setMessage(`This account is not registered as a ${expectedRole === "restaurant_admin" ? "restaurant" : expectedRole.replace("_", " ")} account. Choose the correct sign-in option or contact the BiteBox administrator.`);
      return;
    }
    router.push(ROLE_ROUTES[expectedRole]);
  }

  async function sendAdminCode(address: string) {
    const { error } = await getSupabaseClient().auth.signInWithOtp({
      email: address,
      options: {
        shouldCreateUser: false,
        emailRedirectTo: `${window.location.origin}/login?role=admin&magic_link=1`,
      },
    });
    if (error) throw error;
    setOtpEmail(address);
    setOtpSent(true);
    setMessage("Check your email for an admin sign-in link. If the email contains a 6-digit code instead, enter it below.");
  }

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("magic_link") !== "1") return;
    let active = true;
    void (async () => {
      try {
        const { data: { session }, error } = await getSupabaseClient().auth.getSession();
        if (error) throw error;
        if (!session?.user) throw new Error("The sign-in link could not be verified. Request a new email and try again.");
        if (active) await goToDashboard(session.user.id, "admin");
      } catch (error) {
        console.error("Could not complete admin email sign-in", error);
        if (active) setMessage(error instanceof Error ? error.message : "Could not verify the admin sign-in link.");
      }
    })();
    return () => { active = false; };
  }, []);

  async function requestPasswordReset() {
    if (!email.trim()) {
      setMessage("Enter the account email first, then request a password reset.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const { error } = await getSupabaseClient().auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      setMessage("If an account exists for this email, Supabase has sent a password reset link.");
    } catch (error) {
      console.error("Could not request password reset", error);
      setMessage(error instanceof Error ? error.message : "Could not send a password reset email.");
    } finally {
      setBusy(false);
    }
  }

  async function resendAdminCode() {
    setBusy(true);
    setMessage("");
    try {
      await sendAdminCode(otpEmail);
    } catch (error) {
      console.error("Could not resend admin sign-in code", error);
      setMessage("Could not send a new code. Check the email address and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    const formEmail = String(form.get("email")).trim();
    const password = String(form.get("password"));
    const fullName = String(form.get("full_name") ?? "").trim();
    try {
      const supabase = getSupabaseClient();
      if (registering) {
        const { data, error } = await supabase.auth.signUp({
          email: formEmail,
          password,
          options: { data: { full_name: fullName } },
        });
        if (error) throw error;
        if (!data.session || !data.user) {
          setMessage("Check your inbox for the BiteBox account confirmation, then sign in here.");
          return;
        }
        await goToDashboard(data.user.id, "customer");
      } else if (role === "admin" && !otpSent) {
        await sendAdminCode(formEmail);
      } else if (role === "admin") {
        if (formEmail.toLowerCase() !== otpEmail.toLowerCase()) {
          setMessage("Use the same email address where the sign-in code was sent.");
          return;
        }
        const token = String(form.get("otp")).trim();
        const { data, error } = await supabase.auth.verifyOtp({
          email: otpEmail,
          token,
          type: "email",
        });
        if (error) throw error;
        if (!data.user) throw new Error("The verified account was not returned.");
        await goToDashboard(data.user.id, "admin");
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email: formEmail, password });
        if (error) throw error;
        await goToDashboard(data.user.id, role);
      }
    } catch (error) {
      console.error("Authentication failed", error);
      const details = error instanceof Error ? error.message.toLowerCase() : "";
      if (details.includes("invalid login credentials")) {
        setMessage("Email or password is incorrect. Check your details and try again.");
      } else if (details.includes("invalid") && role === "admin" && otpSent) {
        setMessage("That code is incorrect or expired. Request a new code and try again.");
      } else if (details.includes("rate limit")) {
        setMessage("Too many code requests. Wait a little while, then try again.");
      } else if (details.includes("email not confirmed")) {
        setMessage("Please confirm your email from the message in your inbox, then sign in again.");
      } else if (details.includes("already registered")) {
        setMessage("An account with this email already exists. Sign in instead.");
      } else if (details.includes("user not found") || details.includes("not found")) {
        setMessage("No account was found for this email. Create a customer account first, then ask the BiteBox owner to assign the correct role.");
      } else if (details.includes("next_public_supabase_url") || details.includes("authentication is not configured")) {
        setMessage(error instanceof Error ? error.message : "BiteBox authentication is not configured.");
      } else if (details.includes("failed to fetch")) {
        setMessage("BiteBox could not connect right now. Check your internet connection and try again.");
      } else {
        setMessage("BiteBox could not complete this request. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  const selectedDescription = role === "restaurant_admin"
    ? LOGIN_OPTIONS[1].description
    : role === "admin"
      ? LOGIN_OPTIONS[2].description
      : role === "delivery_partner"
        ? "Sign in to view your assigned deliveries."
        : LOGIN_OPTIONS[0].description;

  return (
    <main className="auth-page">
      <header className="auth-header">
        <Link className="logo" href="/"><span className="logo-mark">B</span><span>Bite<span>Box</span></span></Link>
        <div className="auth-header-actions"><ThemeToggle /><Link href="/" className="dashboard-home-link">Back to browse</Link></div>
      </header>
      <section className="auth-card">
        <span className="section-kicker">WELCOME TO BITEBOX</span>
        <h1>{registering ? "Create your account" : "Sign in to BiteBox"}</h1>
        <p>{selectedDescription}</p>
        {!registering && <div className="auth-role-options" aria-label="Choose how to sign in">
          {LOGIN_OPTIONS.map((option) => (
            <button
              type="button"
              key={option.role}
              className={`auth-role-option ${role === option.role ? "selected" : ""}`}
              aria-pressed={role === option.role}
              onClick={() => {
                setRole(option.role);
                setOtpSent(false);
                setOtpEmail("");
                setMessage("");
              }}
            >
              {option.label}
            </button>
          ))}
        </div>}
        {role !== "customer" && <p className="auth-role-note">Restaurant and admin accounts are created or approved by a trusted BiteBox administrator. This page does not grant roles.</p>}
        <form className="dashboard-form" onSubmit={(event) => void submit(event)}>
          {registering && <label>Full name<input name="full_name" required maxLength={100} autoComplete="name" placeholder="Your name" /></label>}
          <label>Email<input name="email" type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(event) => setEmail(event.target.value)} readOnly={role === "admin" && otpSent} /></label>
          {role === "admin" && otpSent
            ? <label>Email sign-in code<input name="otp" type="text" required inputMode="numeric" autoComplete="one-time-code" minLength={6} maxLength={6} pattern="[0-9]{6}" placeholder="Enter the 6-digit code" /></label>
            : (role !== "admin" || registering) && <label>Password<input name="password" type="password" required minLength={8} autoComplete={registering ? "new-password" : "current-password"} placeholder="At least 8 characters" /></label>}
          {message && <p className="form-message" role="status">{message}</p>}
          <Button type="submit" disabled={busy}>{busy ? "Please wait…" : registering ? "Create customer account" : role === "admin" ? otpSent ? "Verify email code" : "Email me a sign-in link" : `Sign in as ${role === "restaurant_admin" ? "restaurant" : role === "delivery_partner" ? "delivery partner" : role}`}</Button>
        </form>
        {!registering && role !== "admin" && <button type="button" className="auth-delivery-link" disabled={busy} onClick={() => void requestPasswordReset()}>Forgot password?</button>}
        {role === "admin" && otpSent && <div className="auth-otp-actions">
          <button type="button" className="auth-delivery-link" disabled={busy} onClick={() => void resendAdminCode()}>Send a new sign-in email</button>
          <button type="button" className="auth-delivery-link" disabled={busy} onClick={() => { setOtpSent(false); setOtpEmail(""); setMessage(""); }}>Use a different email</button>
        </div>}
        {role === "customer" && <button className="auth-switch" onClick={() => { setRegistering((value) => !value); setMessage(""); }}>
          {registering ? "Already have an account? Sign in" : "New to BiteBox? Create an account"}
        </button>}
        {!registering && role !== "delivery_partner" && <button className="auth-delivery-link" onClick={() => { setRole("delivery_partner"); setMessage(""); }}>
          Delivery partner? Sign in here
        </button>}
        {role === "delivery_partner" && <button className="auth-delivery-link" onClick={() => { setRole("customer"); setMessage(""); }}>
          Back to customer sign in
        </button>}
      </section>
    </main>
  );
}
