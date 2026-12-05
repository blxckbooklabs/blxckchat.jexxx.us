"use client";

import { useEffect } from "react";
import { useAuth } from "@clerk/nextjs";
import { startPresence } from "@/lib/presence";

/** Records this app's last-active heartbeat for the signed-in user. Renders nothing. */
export function PresenceBeacon() {
  const { isSignedIn, userId, getToken } = useAuth();

  useEffect(() => {
    if (!isSignedIn || !userId) return;
    return startPresence({
      url: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      getToken: () => getToken(),
      hostname: window.location.hostname,
    });
  }, [isSignedIn, userId, getToken]);

  return null;
}
