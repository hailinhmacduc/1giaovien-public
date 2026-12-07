"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createBrowserSupabase } from "../lib/supabase/client.js";
import { Button } from "./ui/button.js";

/** Signs the user out client-side and returns them to /login. */
export function SignOutButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function handleSignOut() {
    setLoading(true);
    const supabase = createBrowserSupabase();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <Button type="button" variant="secondary" onClick={handleSignOut} disabled={loading}>
      Đăng xuất
    </Button>
  );
}
