// Registers the admin-only offline Service Worker without touching the public storefront or checkout.

export function registerAdminOfflineServiceWorker(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    void navigator.serviceWorker
      .register("/admin-sw.js", { scope: "/admin" })
      .catch(() => {
        // Non-fatal in restricted iframe/sandbox contexts
      });
  } catch {
    // Ignore registration errors
  }
}
