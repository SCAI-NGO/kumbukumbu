// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSyncExternalStore } from "react";

/** Chrome's and Edge's offer to install, which TypeScript's DOM types don't know. */
interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

let offered: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

/** Listens from the start: the browser makes its offer once, on load, long before About is opened. */
export function listenForInstall(): void {
  window.addEventListener("beforeinstallprompt", (e) => {
    // No mini-infobar of Chrome's on Android: the app's own hint leads to About, whose button asks.
    e.preventDefault();
    offered = e as InstallPrompt;
    tell();
  });
  window.addEventListener("appinstalled", () => {
    offered = null;
    tell();
  });
}

/** Whether the browser offered to install, and hasn't been asked yet. */
export function useInstallOffer(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => offered !== null,
  );
}

/** Shows the browser's own question; an offer is good for one, and the browser makes a new one if it may. */
export function install(): void {
  const prompt = offered;
  offered = null;
  tell();
  void prompt?.prompt();
}
