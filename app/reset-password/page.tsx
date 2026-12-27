"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ThemeToggle";

export default function ResetPasswordPage() {
  const [ready, setReady] = useState(false);
  const [valid, setValid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const router = useRouter();

  useEffect(() => {
    let active = true;
    void getSupabaseClient().auth.getSession().then(({ data, error }) => {
      if (!active) return;
      setValid(Boolean(!error && data.session?.user));
      if (error) setMessage("This password reset link could not be verified. Request a new one from sign-in.");
      setReady(true);
    }).catch((error: unknown) => {
      console.error("Could not verify password reset link", error);
      if (active) {
        setMessage("This password reset link could not be verified. Request a new one from sign-in.");
        setReady(true);
      }
    });
    return () => { active = false; };
  }, []);

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password"));
    const confirm = String(form.get("confirm_password"));
    if (password !== confirm) {
      setBusy(false);
      setMessage("Passwords do not match.");
      return;
    }
    try {
      const { error } = await getSupabaseClient().auth.updateUser({ password });
      if (error) throw error;
      setMessage("Password updated. Taking you to sign in?");
      window.setTimeout(() => router.push("/login"), 900);
    } catch (error) {
      console.error("Could not update password", error);
      setMessage(error instanceof Error ? error.message : "Could not update your password.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="auth-page"><header className="auth-header"><Link className="logo" href="/"><span className="logo-mark">B</span><span>Bite<span>Box</span></span></Link><div className="auth-header-actions"><ThemeToggle /><Link href="/login" className="dashboard-home-link">Back to sign in</Link></div></header><section className="auth-card"><span className="section-kicker">ACCOUNT SECURITY</span><h1>Reset your password</h1><p>Choose a new password for your BiteBox account.</p>{!ready && <p role="status">Verifying your reset link?</p>}{ready && valid && <form className="dashboard-form" onSubmit={(event) => void updatePassword(event)}><label>New password<input name="password" type="password" required minLength={8} autoComplete="new-password" placeholder="At least 8 characters" /></label><label>Confirm new password<input name="confirm_password" type="password" required minLength={8} autoComplete="new-password" placeholder="Enter it again" /></label><Button type="submit" disabled={busy}>{busy ? "Saving?" : "Update password"}</Button></form>}{message && <p className="form-message" role="status">{message}</p>}{ready && !valid && <Link href="/login" className="primary-button button-link">Request a new reset link</Link>}</section></main>;
}
