import React, { Suspense, useEffect } from "react";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { resolveAdminBaseUrl } from "@lapallyra/api-client";
import { isOfficialBrandHost } from "@lapallyra/domain-rules";
import { AuthProvider } from "./components/AuthProvider";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LoadingScreen } from "./components/LoadingScreen";
import { AppDialogProvider } from "./components/AppDialogProvider";
import { SiteApp } from "./components/Site/SiteApp";
import { lazyWithRetry } from "./lib/lazyWithRetry";

const CustomerCompletionPage = lazyWithRetry(() =>
  import("./components/Site/CustomerCompletionPage").then((m) => ({ default: m.CustomerCompletionPage }))
);
const PublicOrderTrackingPage = lazyWithRetry(() =>
  import("./components/PublicOrderTrackingPage").then((m) => ({ default: m.PublicOrderTrackingPage }))
);
const OrderReviewPage = lazyWithRetry(() =>
  import("./components/Site/OrderReviewPage").then((m) => ({ default: m.OrderReviewPage }))
);
const OwnershipVerificationLinkPage = lazyWithRetry(() =>
  import("./components/Site/OwnershipVerificationLinkPage").then((m) => ({
    default: m.OwnershipVerificationLinkPage,
  }))
);

function LegacyAdminRedirect() {
  const location = useLocation();
  useEffect(() => {
    if (typeof window === "undefined") return;
    const subPath = location.pathname.replace(/^\/admin(?=\/|$)/i, "") || "/";
    const queryAndHash = `${location.search || ""}${location.hash || ""}`;
    if (isOfficialBrandHost(window.location.hostname)) {
      const target = `${resolveAdminBaseUrl().replace(/\/+$/, "")}${subPath}${queryAndHash}`;
      window.location.replace(target);
      return;
    }
    window.location.assign(`/admin${subPath === "/" ? "" : subPath}${queryAndHash}`);
  }, [location.pathname, location.search, location.hash]);

  return <LoadingScreen />;
}

export default function App() {
  return (
    <AuthProvider>
      <ErrorBoundary>
        <AppDialogProvider>
          <BrowserRouter>
            <Suspense fallback={<LoadingScreen />}>
              <Routes>
                <Route
                  path="/completar-cadastro/:token"
                  element={
                    <div data-surface="site" className="site-root w-full min-h-screen">
                      <CustomerCompletionPage />
                    </div>
                  }
                />
                <Route
                  path="/acompanhar/:code"
                  element={
                    <div data-surface="site" className="site-root w-full min-h-screen">
                      <PublicOrderTrackingPage />
                    </div>
                  }
                />
                <Route
                  path="/conferir-pedido/:code"
                  element={
                    <div data-surface="site" className="site-root w-full min-h-screen">
                      <OrderReviewPage />
                    </div>
                  }
                />
                {/* Canonical single route for legacy shared /approval/:code links (no duplicate inside SiteApp) */}
                <Route
                  path="/approval/:code"
                  element={
                    <div data-surface="site" className="site-root w-full min-h-screen">
                      <OrderReviewPage />
                    </div>
                  }
                />
                <Route
                  path="/confirmar-titularidade/:token"
                  element={
                    <div data-surface="site" className="site-root w-full min-h-screen">
                      <OwnershipVerificationLinkPage />
                    </div>
                  }
                />
                {/* Fallback redirect if client-side navigation hits /admin/* on the public site */}
                <Route path="/admin" element={<LegacyAdminRedirect />} />
                <Route path="/admin/*" element={<LegacyAdminRedirect />} />
                <Route path="/*" element={<SiteApp />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </AppDialogProvider>
      </ErrorBoundary>
    </AuthProvider>
  );
}
