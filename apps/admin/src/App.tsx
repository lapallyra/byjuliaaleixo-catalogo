import React, { Suspense } from "react";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "./components/AuthProvider";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AdminOrchestratorProvider } from "./components/AdminOrchestratorSystem";
import { LoadingScreen } from "./components/LoadingScreen";
import { AppDialogProvider } from "./components/AppDialogProvider";
import { AdminApp } from "./components/Admin/AdminApp";

function resolveAdminBasename(): string {
  if (typeof window === "undefined") return "/";
  const hostname = window.location.hostname.toLowerCase();
  const path = window.location.pathname;

  // On dedicated admin subdomain (admin.byjuliaaleixo.online), strip legacy /admin prefix
  // so old shared bookmarks like /admin/pedidos/:id work transparently at /pedidos/:id.
  if (hostname.startsWith("admin.")) {
    if (path === "/admin" || path.startsWith("/admin/")) {
      const normalized = path.replace(/^\/admin(?=\/|$)/, "") || "/";
      const nextUrl = `${normalized}${window.location.search || ""}${window.location.hash || ""}`;
      window.history.replaceState(window.history.state, "", nextUrl);
    }
    return "/";
  }

  if (path === "/admin" || path.startsWith("/admin/")) {
    return "/admin";
  }
  const configuredBase = String(import.meta.env.BASE_URL || "/").replace(/\/+$/, "");
  return configuredBase || "/";
}

export default function App() {
  const basename = resolveAdminBasename();

  return (
    <AuthProvider>
      <ErrorBoundary>
        <AppDialogProvider>
          <BrowserRouter basename={basename === "/" ? undefined : basename}>
            <AdminOrchestratorProvider>
              <Suspense fallback={<LoadingScreen />}>
                <Routes>
                  <Route path="/*" element={<AdminApp />} />
                </Routes>
              </Suspense>
            </AdminOrchestratorProvider>
          </BrowserRouter>
        </AppDialogProvider>
      </ErrorBoundary>
    </AuthProvider>
  );
}
