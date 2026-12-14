"use client";

import { useEffect } from "react";

export function PwaProvider() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }
    // somebody who only opens a share link does not need the app shell cached
    if (window.location.pathname.startsWith("/share")) return;

    void navigator.serviceWorker.register("/sw.js");
  }, []);

  return null;
}
