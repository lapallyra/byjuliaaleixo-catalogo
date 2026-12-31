import { useCallback, useEffect, useMemo, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

export type AdminPwaPlatform =
  | "android-chromium"
  | "android-other"
  | "ios-safari"
  | "ios-other"
  | "desktop-chromium"
  | "desktop-other";

export function detectAdminPwaPlatform(userAgent?: string, maxTouchPoints?: number): AdminPwaPlatform {
  const ua = (userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "")).toLowerCase();
  const touchPoints =
    maxTouchPoints ?? (typeof navigator !== "undefined" ? navigator.maxTouchPoints || 0 : 0);

  const isIos =
    /iphone|ipad|ipod/.test(ua) || (/macintosh/.test(ua) && touchPoints > 1);
  if (isIos) {
    const isCriOS = ua.includes("crios");
    const isFxiOS = ua.includes("fxios");
    const isEdgiOS = ua.includes("edgios");
    const isOpiOS = ua.includes("opios") || ua.includes("opt/");
    const isSafari = ua.includes("safari") && !isCriOS && !isFxiOS && !isEdgiOS && !isOpiOS;
    return isSafari ? "ios-safari" : "ios-other";
  }

  const isAndroid = ua.includes("android");
  if (isAndroid) {
    const isChromium =
      (ua.includes("chrome") || ua.includes("chromium") || ua.includes("edga") || ua.includes("samsungbrowser") || ua.includes("opr/")) &&
      !ua.includes("firefox") &&
      !ua.includes("; wv)");
    return isChromium ? "android-chromium" : "android-other";
  }

  const isDesktopChromium =
    ua.includes("chrome") || ua.includes("edg/") || ua.includes("chromium") || ua.includes("opr/");
  return isDesktopChromium ? "desktop-chromium" : "desktop-other";
}

function checkIsStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const mediaMatch =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone = Boolean((window.navigator as any)?.standalone === true);
  return mediaMatch || iosStandalone;
}

const ADMIN_PWA_ATTR = "data-admin-pwa";

function injectClientAdminPwaTags(): () => void {
  if (typeof document === "undefined") return () => {};
  const created: HTMLElement[] = [];

  const ensureTag = (
    selector: string,
    create: () => HTMLElement
  ) => {
    if (document.head.querySelector(selector)) return;
    const el = create();
    el.setAttribute(ADMIN_PWA_ATTR, "true");
    document.head.appendChild(el);
    created.push(el);
  };

  const base = String(import.meta.env.BASE_URL || "/");
  const normBase = base.endsWith("/") ? base : `${base}/`;
  const manifestHref = `${normBase}manifest.webmanifest`;
  const appleIconHref = `${normBase}icons/apple-touch-icon.png`;

  ensureTag(`link[rel="manifest"][href="${manifestHref}"]`, () => {
    const link = document.createElement("link");
    link.rel = "manifest";
    link.href = manifestHref;
    return link;
  });

  ensureTag('meta[name="theme-color"]', () => {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.content = "#0F2C59";
    return meta;
  });

  ensureTag('meta[name="mobile-web-app-capable"]', () => {
    const meta = document.createElement("meta");
    meta.name = "mobile-web-app-capable";
    meta.content = "yes";
    return meta;
  });

  ensureTag('meta[name="apple-mobile-web-app-capable"]', () => {
    const meta = document.createElement("meta");
    meta.name = "apple-mobile-web-app-capable";
    meta.content = "yes";
    return meta;
  });

  ensureTag('meta[name="apple-mobile-web-app-status-bar-style"]', () => {
    const meta = document.createElement("meta");
    meta.name = "apple-mobile-web-app-status-bar-style";
    meta.content = "black-translucent";
    return meta;
  });

  ensureTag('meta[name="apple-mobile-web-app-title"]', () => {
    const meta = document.createElement("meta");
    meta.name = "apple-mobile-web-app-title";
    meta.content = "Madrinha Admin";
    return meta;
  });

  ensureTag('link[rel="apple-touch-icon"]', () => {
    const link = document.createElement("link");
    link.rel = "apple-touch-icon";
    link.sizes = "180x180";
    link.href = appleIconHref;
    return link;
  });

  // Update title & viewport-fit cleanly while inside /admin
  const prevTitle = document.title;
  document.title = "Madrinha Admin";

  const viewportMeta = document.head.querySelector('meta[name="viewport"]') as HTMLMetaElement | null;
  const prevViewport = viewportMeta?.content || "";
  if (viewportMeta && !/viewport-fit\s*=/i.test(viewportMeta.content)) {
    viewportMeta.content = `${viewportMeta.content}, viewport-fit=cover`;
  }

  return () => {
    created.forEach((el) => el.remove());
    // Also remove SSR-injected admin PWA tags if user navigates back to public site (/)
    document.head
      .querySelectorAll(`[${ADMIN_PWA_ATTR}="true"]`)
      .forEach((el) => el.remove());
    if (prevTitle) document.title = prevTitle;
    if (viewportMeta && prevViewport) viewportMeta.content = prevViewport;
  };
}

export function useAdminPwa() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(() => checkIsStandalone());
  const [isInstalled, setIsInstalled] = useState<boolean>(() => checkIsStandalone());
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);

  const platform = useMemo(() => detectAdminPwaPlatform(), []);

  useEffect(() => {
    const cleanupHead = injectClientAdminPwaTags();

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setIsStandalone(true);
      setDeferredPrompt(null);
      setIsInstallModalOpen(false);
    };

    const mediaQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(display-mode: standalone)")
        : null;
    const handleDisplayModeChange = () => {
      const standalone = checkIsStandalone();
      setIsStandalone(standalone);
      if (standalone) setIsInstalled(true);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    mediaQuery?.addEventListener?.("change", handleDisplayModeChange);

    return () => {
      cleanupHead();
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
      mediaQuery?.removeEventListener?.("change", handleDisplayModeChange);
    };
  }, []);

  const triggerNativeInstall = useCallback(async (): Promise<"accepted" | "dismissed" | "unavailable"> => {
    if (!deferredPrompt) return "unavailable";
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setIsInstalled(true);
        setDeferredPrompt(null);
        setIsInstallModalOpen(false);
      }
      return choice.outcome;
    } catch {
      return "unavailable";
    }
  }, [deferredPrompt]);

  return {
    platform,
    isStandalone,
    isInstalled,
    canPromptNativeInstall: Boolean(deferredPrompt),
    isInstallModalOpen,
    openInstallModal: () => setIsInstallModalOpen(true),
    closeInstallModal: () => setIsInstallModalOpen(false),
    triggerNativeInstall,
  };
}
