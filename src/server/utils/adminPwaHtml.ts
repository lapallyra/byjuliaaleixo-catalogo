// Injects PWA metadata exclusively for /admin routes.
// Keeps the public storefront (/) and /checkout strictly online-only with no manifest or install tags.

const ADMIN_PWA_HEAD_TAGS = [
  '<link rel="manifest" href="/admin-manifest.webmanifest" data-admin-pwa="true" />',
  '<meta name="theme-color" content="#0F2C59" data-admin-pwa="true" />',
  '<meta name="mobile-web-app-capable" content="yes" data-admin-pwa="true" />',
  '<meta name="apple-mobile-web-app-capable" content="yes" data-admin-pwa="true" />',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" data-admin-pwa="true" />',
  '<meta name="apple-mobile-web-app-title" content="Madrinha Admin" data-admin-pwa="true" />',
  '<meta name="application-name" content="Madrinha Admin" data-admin-pwa="true" />',
  '<link rel="apple-touch-icon" sizes="180x180" href="/admin-icons/apple-touch-icon.png" data-admin-pwa="true" />',
  '<link rel="icon" type="image/png" sizes="192x192" href="/admin-icons/icon-192.png" data-admin-pwa="true" />',
].join("\n    ");

export function isAdminPwaRoute(requestPath: string): boolean {
  const cleanPath = String(requestPath || "").split("?")[0].split("#")[0];
  return cleanPath === "/admin" || cleanPath.startsWith("/admin/");
}

export function injectAdminPwaHead(html: string, requestPath: string): string {
  if (!isAdminPwaRoute(requestPath)) return html;

  let next = html;

  // Ensure viewport supports safe-area insets on iPhone notch / home indicator in standalone mode
  next = next.replace(
    /<meta\s+name=["']viewport["']\s+content=["']([^"']*)["'][^>]*>/i,
    (match, content) => {
      if (/viewport-fit\s*=/i.test(content)) return match;
      return match.replace(content, `${content}, viewport-fit=cover`);
    }
  );

  // Sync admin title when served directly on /admin
  next = next.replace(
    /<title>[\s\S]*?<\/title>/i,
    "<title>Madrinha Admin</title>"
  );

  // Avoid duplicate injection
  if (!next.includes("admin-manifest.webmanifest")) {
    next = next.replace("</head>", `    ${ADMIN_PWA_HEAD_TAGS}\n  </head>`);
  }

  return next;
}
