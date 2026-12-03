"use client";

import { useSyncExternalStore } from "react";

/** The app-wide theme key the shell writes (MC / SI toggles, Settings). */
export const THEME_KEY = "iq-theme";

export function readStoredTheme(storage: Pick<Storage, "getItem"> | null): "dark" | "light" {
  try {
    return storage?.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === THEME_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

/**
 * The theme for standalone pages outside the app shell (Manage Plan): the
 * same saved choice as the rest of the app, updated when another tab switches
 * it. Dark on the server (static export), the saved choice on the client.
 */
export function useStoredTheme(): "dark" | "light" {
  return useSyncExternalStore(
    subscribe,
    () => readStoredTheme(window.localStorage),
    () => "dark",
  );
}
