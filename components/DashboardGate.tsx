"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";
import { ThemeToggle } from "@/components/ThemeToggle";

type Role = "admin" | "restaurant_admin" | "delivery_partner";

export function DashboardGate({ role, title, children }: {
  role: Role;
  title: string;
  children: (userId: string) => ReactNode;
}) {
  const [userId, setUserId] = useState("");
  const [message, setMessage] = useState("Checking your account…");
  const [ready, setReady] = useState(false);
  const router = useRouter();

  useEffect(() => {
    let active = true;
    async function checkRole() {
      try {
        const supabase = getSupabaseClient();
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.user || session.user.is_anonymous) {
          if (active) setMessage("Sign in with your registered partner account to continue.");
          return;
        }
        const { data, error } = await supabase.from("users").select("role").eq("id", session.user.id).single();
        if (error) throw error;
        if (data.role !== role) {
          if (active) setMessage("This account does not have access to this dashboard.");
          return;
        }
        if (active) {
          setUserId(session.user.id);
          setReady(true);
        }
      } catch (error) {
        console.error("Dashboard authorization check failed", error);
        if (active) setMessage(error instanceof Error ? error.message : "Could not verify this account.");
      }
    }
    void checkRole();
    return () => { active = false; };
  }, [role]);

  async function signOut() {
    try {
      const { error } = await getSupabaseClient().auth.signOut();
      if (error) throw error;
      router.push("/login");
    } catch (error) {
      console.error("Could not sign out", error);
      setMessage(error instanceof Error ? error.message : "Could not sign out.");
    }
  }

  return (
    <main className="dashboard-page">
      <header className="dashboard-header">
        <Link className="logo" href="/"><span className="logo-mark">B</span><span>Bite<span>Box</span></span></Link>
        <div className="dashboard-nav"><span>{title}</span><ThemeToggle /><button className="secondary-button" onClick={() => void signOut()}>Sign out</button></div>
      </header>
      {ready ? children(userId) : <section className="dashboard-gate">
        <h1>{message.startsWith("Checking") ? "Checking access" : "Dashboard access"}</h1>
        <p>{message}</p>
        {!message.startsWith("Checking") && <Link className="primary-button button-link" href="/login">Go to sign in</Link>}
        <Link className="dashboard-home-link" href="/">Return to BiteBox</Link>
      </section>}
    </main>
  );
}
