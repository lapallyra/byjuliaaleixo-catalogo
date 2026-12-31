export function registerAdminOfflineServiceWorker(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const hostname = window.location.hostname.toLowerCase();
    const pathname = window.location.pathname;
    const isUnifiedLocalSubpath =
      !hostname.startsWith("admin.") &&
      (pathname === "/admin" || pathname.startsWith("/admin/"));

    const rawBase = isUnifiedLocalSubpath ? "/admin/" : String(import.meta.env.BASE_URL || "/");
    const scope = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;
    const swUrl = `${scope}sw.js`;

    void navigator.serviceWorker
      .register(swUrl, { scope })
      .catch(() => {
        // Non-fatal in restricted iframe/sandbox contexts
      });
  } catch {
    // Ignore registration errors
  }
}
