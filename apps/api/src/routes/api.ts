import express, { Router } from "express";
import { checkoutController } from "../controllers/checkoutController.js";
import { paymentController } from "../controllers/paymentController.js";
import { dataController } from "../controllers/dataController.js";
import { orderController } from "../controllers/orderController.js";
import { inventoryController } from "../controllers/inventoryController.js";
import { productController } from "../controllers/productController.js";
import { productionController } from "../controllers/productionController.js";
import { trackableLinkController } from "../controllers/trackableLinkController.js";
import { customerCompletionController } from "../controllers/customerCompletionController.js";
import { customerController } from "../controllers/customerController.js";
import { trackingController } from "../controllers/trackingController.js";
import { orderReviewController } from "../controllers/orderReviewController.js";
import { personalizationFileController } from "../controllers/personalizationFileController.js";
import { telegramController } from "../controllers/telegramController.js";
import { giftListController } from "../controllers/giftListController.js";
import { storageController } from "../controllers/storageController.js";
import { supabaseStorageController } from "../controllers/supabaseStorageController.js";
import { domainDataController } from "../controllers/domainDataController.js";
import { runWithFirestoreRestAuthToken } from "../repositories/firebase/FirestoreRestAdapter.js";
import { createDistributedRateLimiter } from "../services/distributedSecurityStore.js";
import {
  createAdminSessionHandler,
  getAdminPermissionsHandler,
  getAdminSessionHandler,
  linkIdentityHandler,
  logoutAdminSessionHandler,
  refreshAdminSessionHandler,
  requireAdminAuth,
  requirePermission,
  verifyAdminPinHandler,
} from "../middleware/adminSession.js";

const apiRouter = Router();

// Propagate caller Firebase Auth JWT (when present) into Firestore REST fallback context
// so Firestore Security Rules evaluate request.auth properly in preview/dev without Service Account.
apiRouter.use((req, _res, next) => {
  const explicitFbToken =
    typeof req.headers["x-firebase-id-token"] === "string"
      ? req.headers["x-firebase-id-token"].trim()
      : "";
  const authHeader =
    typeof req.headers.authorization === "string" ? req.headers.authorization.trim() : "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  const isJwt = (t: string) => t.split(".").length === 3 && !t.startsWith("adm_");
  const fbToken = isJwt(explicitFbToken) ? explicitFbToken : isJwt(bearer) ? bearer : null;
  runWithFirestoreRestAuthToken(fbToken, () => next());
});

const adminSessionLimiter = createDistributedRateLimiter({
  scope: "admin_session",
  maxRequests: 30,
  windowMs: 15 * 60 * 1000,
  errorCode: "ADMIN_SESSION_RATE_LIMITED",
  errorMessage: "Muitas tentativas de autenticação administrativa. Aguarde alguns minutos.",
});

const adminPinIpLimiter = createDistributedRateLimiter({
  scope: "admin_pin_ip",
  maxRequests: 25,
  windowMs: 15 * 60 * 1000,
  errorCode: "PIN_IP_RATE_LIMITED",
  errorMessage: "Muitas tentativas de verificação de PIN a partir deste endereço.",
});

const linkIdentityLimiter = createDistributedRateLimiter({
  scope: "link_identity",
  maxRequests: 15,
  windowMs: 15 * 60 * 1000,
  errorCode: "IDENTITY_LINK_RATE_LIMITED",
});

const publicRecoveryLimiter = createDistributedRateLimiter({
  scope: "public_recovery",
  maxRequests: 35,
  windowMs: 10 * 60 * 1000,
  errorCode: "RECOVERY_RATE_LIMITED",
});

const signedStorageLimiter = createDistributedRateLimiter({
  scope: "signed_storage",
  maxRequests: 60,
  windowMs: 10 * 60 * 1000,
  errorCode: "STORAGE_RATE_LIMITED",
});

// Admin Session, PIN, Logout, Refresh, Permissions & Identity Linking Routes
apiRouter.post("/admin/session", adminSessionLimiter, createAdminSessionHandler);
apiRouter.get("/admin/session", requireAdminAuth, getAdminSessionHandler);
apiRouter.post("/admin/session/refresh", adminSessionLimiter, requireAdminAuth, refreshAdminSessionHandler);
apiRouter.post("/admin/logout", requireAdminAuth, logoutAdminSessionHandler);
apiRouter.post("/admin/verify-pin", adminPinIpLimiter, requireAdminAuth, verifyAdminPinHandler);
apiRouter.get("/admin/permissions", requireAdminAuth, getAdminPermissionsHandler);
apiRouter.post("/auth/link-identity", linkIdentityLimiter, linkIdentityHandler);

// Protected Trackable Links Routes
apiRouter.get(
  "/admin/links",
  requireAdminAuth,
  requirePermission("trackable_links", "read"),
  trackableLinkController.listLinks
);
apiRouter.post(
  "/admin/links",
  requireAdminAuth,
  requirePermission("trackable_links", "create"),
  trackableLinkController.createLink
);
apiRouter.patch(
  "/admin/links/:code",
  requireAdminAuth,
  requirePermission("trackable_links", "update"),
  trackableLinkController.updateLink
);
apiRouter.get(
  "/admin/links/:code/events",
  requireAdminAuth,
  requirePermission("trackable_links", "read"),
  trackableLinkController.getLinkEvents
);

// Protected Customer Self-Service & Admin Customer Management Routes
apiRouter.get("/customer/me", customerController.getMyProfile);
apiRouter.post("/customer/register", customerController.registerCustomer);
apiRouter.patch("/customer/me", customerController.updateMyProfile);
apiRouter.post(
  "/admin/customers",
  requireAdminAuth,
  requirePermission("customers", "create"),
  customerController.createAdminCustomer
);
apiRouter.patch(
  "/admin/customers/:id",
  requireAdminAuth,
  requirePermission("customers", "update"),
  customerController.updateAdminCustomer
);
apiRouter.delete(
  "/admin/customers/:id",
  requireAdminAuth,
  requirePermission("customers", "soft_delete"),
  customerController.deleteAdminCustomer
);
apiRouter.post(
  "/admin/customers/restore",
  requireAdminAuth,
  requirePermission("customers", "update"),
  customerController.restoreCustomers
);
apiRouter.post(
  "/admin/customers/batch-delete",
  requireAdminAuth,
  requirePermission("customers", "soft_delete"),
  customerController.batchDeleteCustomers
);
apiRouter.post(
  "/admin/customers/:id/recalculate-indicators",
  requireAdminAuth,
  requirePermission("customers", "update"),
  customerController.recalculateCustomerIndicators
);

// Customer Registration Completion Link (Admin generation + Public token redemption)
apiRouter.post(
  "/admin/customers/:customerId/completion-link",
  requireAdminAuth,
  requirePermission("customers", "update"),
  customerCompletionController.createCompletionLink
);
apiRouter.get(
  "/public/customer-completion/:token",
  customerCompletionController.getPublicCompletionData
);
apiRouter.post(
  "/public/customer-completion/:token",
  customerCompletionController.submitPublicCompletionData
);

// Checkout Routes
apiRouter.post("/checkout/check-pending-balances", checkoutController.checkPendingBalances);
apiRouter.post(
  "/checkout/pending-ownership/request-challenge",
  checkoutController.requestPendingOwnershipChallenge
);
apiRouter.post(
  "/checkout/pending-ownership/verify-code",
  publicRecoveryLimiter,
  checkoutController.verifyPendingOwnershipCode
);
apiRouter.post(
  "/checkout/pending-ownership/verify-link",
  publicRecoveryLimiter,
  checkoutController.verifyPendingOwnershipLink
);
apiRouter.post(
  "/checkout/pending-ownership/poll",
  checkoutController.pollPendingOwnershipChallenge
);
apiRouter.post("/checkout/create-order", checkoutController.createOrder);
apiRouter.post("/checkout/update-order", checkoutController.updateOrder);
apiRouter.post("/checkout/recovery/request-challenge", publicRecoveryLimiter, checkoutController.requestCheckoutRecovery);
apiRouter.post("/checkout/recovery/verify-code", publicRecoveryLimiter, checkoutController.verifyCheckoutRecoveryCode);
apiRouter.post("/checkout/recovery/poll", checkoutController.pollCheckoutRecovery);
apiRouter.post("/checkout/recovery/session", publicRecoveryLimiter, checkoutController.recoverCheckoutWithSession);
apiRouter.post("/checkout/play-roulette", checkoutController.playRoulette);

// Admin Pending Debt Review Alerts (legacy matches without CPF/CNPJ)
apiRouter.get(
  "/admin/pending-debt-alerts",
  requireAdminAuth,
  requirePermission("finance", "read"),
  checkoutController.listPendingDebtAlerts
);
apiRouter.patch(
  "/admin/pending-debt-alerts/:id",
  requireAdminAuth,
  requirePermission("finance", "financial"),
  checkoutController.updatePendingDebtAlert
);

// Private Personalization Image Routes (anonymous session-scoped upload + signed temporary read)
const personalizationRawParser = express.raw({
  type: ["image/png", "image/jpeg", "image/webp"],
  limit: "5mb",
});
apiRouter.post(
  "/personalization/upload",
  (req, res, next) => {
    personalizationRawParser(req, res, (err: any) => {
      if (err) {
        if (err.type === "entity.too.large" || err.status === 413) {
          res.status(413).json({
            success: false,
            error: "A imagem excede o limite máximo de 5 MB.",
          });
          return;
        }
        res.status(400).json({
          success: false,
          error: "Falha ao ler os dados da imagem enviada.",
        });
        return;
      }
      next();
    });
  },
  personalizationFileController.upload
);
apiRouter.get("/personalization/files/:fileId", personalizationFileController.serve);
apiRouter.post("/personalization/files/:fileId/refresh", personalizationFileController.refreshUrl);
apiRouter.delete("/personalization/files/:fileId", personalizationFileController.remove);
apiRouter.get(
  "/admin/personalization/files/:fileId/url",
  requireAdminAuth,
  requirePermission("orders", "read"),
  personalizationFileController.getAdminUrl
);

// Order Routes
apiRouter.get("/customer/orders", orderController.listCustomerOrders);
apiRouter.get(
  "/orders",
  requireAdminAuth,
  requirePermission("orders", "read"),
  orderController.listOrders
);
apiRouter.get("/orders/public/:slug", orderController.getPublicOrderBySlug);
apiRouter.post("/orders/public/recovery/request-challenge", publicRecoveryLimiter, orderController.requestRemainingRecovery);
apiRouter.post("/orders/public/recovery/verify-code", publicRecoveryLimiter, orderController.verifyRemainingRecoveryCode);
apiRouter.post("/orders/public/recovery/poll", orderController.pollRemainingRecovery);
apiRouter.post("/orders/public/recovery/session", publicRecoveryLimiter, orderController.recoverRemainingWithSession);
apiRouter.post("/public/tracking/recovery/request-challenge", publicRecoveryLimiter, trackingController.requestTrackingRecovery);
apiRouter.post("/public/tracking/recovery/verify-code", publicRecoveryLimiter, trackingController.verifyTrackingRecoveryCode);
apiRouter.post("/public/tracking/recovery/poll", trackingController.pollTrackingRecovery);
apiRouter.post("/public/tracking/recovery/session", publicRecoveryLimiter, trackingController.recoverTrackingWithSession);
apiRouter.get("/public/tracking/:code", trackingController.getPublicTracking);
apiRouter.post(
  "/admin/orders",
  requireAdminAuth,
  requirePermission("orders", "create"),
  orderController.createAdminOrder
);
apiRouter.post(
  "/admin/orders/link-customer",
  requireAdminAuth,
  requirePermission("orders", "update"),
  orderController.linkOrdersToCustomer
);
apiRouter.post(
  "/admin/orders/link-batch",
  requireAdminAuth,
  requirePermission("orders", "update"),
  orderController.linkOrdersToBatch
);
apiRouter.post(
  "/admin/orders/reset",
  requireAdminAuth,
  requirePermission("orders", "soft_delete"),
  orderController.resetOrders
);
apiRouter.post(
  "/admin/orders/restore",
  requireAdminAuth,
  requirePermission("orders", "update"),
  orderController.restoreOrders
);
apiRouter.post(
  "/admin/orders/reset-versions",
  requireAdminAuth,
  requirePermission("orders", "soft_delete"),
  orderController.resetOrderVersions
);
apiRouter.delete(
  "/admin/orders/:id",
  requireAdminAuth,
  requirePermission("orders", "soft_delete"),
  orderController.deleteAdminOrder
);
apiRouter.post(
  "/admin/orders/:id/checkout-link",
  requireAdminAuth,
  requirePermission("orders", "financial"),
  checkoutController.getOrCreateAdminCheckoutLink
);
apiRouter.post(
  "/admin/orders/:id/remaining-link",
  requireAdminAuth,
  requirePermission("orders", "financial"),
  orderController.getOrCreateAdminRemainingLink
);
apiRouter.post(
  "/admin/orders/:id/tracking-link",
  requireAdminAuth,
  requirePermission("orders", "update"),
  trackingController.getOrCreateAdminTrackingLink
);
apiRouter.post(
  "/admin/orders/:id/review-link",
  requireAdminAuth,
  requirePermission("orders", "update"),
  orderReviewController.getOrCreateAdminReviewLink
);
apiRouter.post(
  "/admin/orders/:id/reschedule-delivery",
  requireAdminAuth,
  requirePermission("deliveries", "update"),
  orderController.rescheduleDelivery
);
apiRouter.post(
  "/admin/orders/:id/production-checklist",
  requireAdminAuth,
  requirePermission("production", "update"),
  orderController.updateProductionChecklist
);
apiRouter.get("/public/order-review/:code", orderReviewController.getPublicOrderReview);
apiRouter.post("/public/order-review/:code/update", orderReviewController.updatePublicOrderReview);
apiRouter.post("/public/order-review/:code/confirm", orderReviewController.confirmPublicOrderReview);
apiRouter.get("/orders/:id", orderController.getOrder);
apiRouter.post(
  "/orders/:id/update",
  requireAdminAuth,
  requirePermission("orders", "update"),
  orderController.updateOrder
);
apiRouter.post("/orders/:id/version", orderController.addVersion);

// Payment Routes
apiRouter.get(
  "/payment/status",
  requireAdminAuth,
  requirePermission("finance", "read"),
  paymentController.getStatus
);
apiRouter.post("/payment/create-preference", paymentController.createPreference);
apiRouter.post("/payment/order-pix", paymentController.getOrCreateOrderPix);
apiRouter.post("/payment/order-pix/status", paymentController.checkOrderPixStatus);
apiRouter.post("/payment/webhook", paymentController.webhook);
apiRouter.post("/payment/verify-return", paymentController.verifyReturn);

// Data Helper Routes
apiRouter.get("/public/settings", dataController.getPublicSettings);
apiRouter.get("/public/settings/:id", dataController.getPublicSettingsById);
apiRouter.get("/public/recovery-channels", dataController.getRecoveryChannels);
apiRouter.get("/data/pickup-slots", dataController.getPickupSlots);
apiRouter.get("/data/prizes", dataController.getPrizes);
apiRouter.get(
  "/data/customer-by-cpf",
  requireAdminAuth,
  requirePermission("customers", "read"),
  dataController.getCustomerByCPF
);
apiRouter.post(
  "/data/sync-customer",
  requireAdminAuth,
  requirePermission("customers", "update"),
  dataController.syncCustomer
);

// Inventory Routes
apiRouter.get(
  "/inventory/insumos",
  requireAdminAuth,
  requirePermission("inventory", "read"),
  inventoryController.listInsumos
);
apiRouter.post(
  "/inventory/insumos",
  requireAdminAuth,
  requirePermission("inventory", "create"),
  inventoryController.createInsumo
);
apiRouter.post(
  "/inventory/insumos/:id/update",
  requireAdminAuth,
  requirePermission("inventory", "update"),
  inventoryController.updateInsumo
);
apiRouter.post(
  "/inventory/insumos/:id/delete",
  requireAdminAuth,
  requirePermission("inventory", "soft_delete"),
  inventoryController.deleteInsumo
);
apiRouter.post(
  "/inventory/movement",
  requireAdminAuth,
  requirePermission("inventory", "update"),
  inventoryController.recordMovement
);
apiRouter.post(
  "/inventory/reserve-order",
  requireAdminAuth,
  requirePermission("inventory", "update"),
  inventoryController.reserveOrderStock
);
apiRouter.post(
  "/inventory/deduct-order",
  requireAdminAuth,
  requirePermission("inventory", "update"),
  inventoryController.deductOrderStock
);
apiRouter.post(
  "/inventory/adjust-order",
  requireAdminAuth,
  requirePermission("inventory", "update"),
  inventoryController.adjustOrderStock
);
apiRouter.post(
  "/inventory/restore-order",
  requireAdminAuth,
  requirePermission("inventory", "update"),
  inventoryController.restoreOrderStock
);
apiRouter.post(
  "/inventory/cancel-recover-order",
  requireAdminAuth,
  requirePermission("inventory", "update"),
  inventoryController.cancelAndRecoverOrderStock
);

// Product Routes
apiRouter.post(
  "/products",
  requireAdminAuth,
  requirePermission("products", "create"),
  productController.createProduct
);
apiRouter.post(
  "/products/:id/update",
  requireAdminAuth,
  requirePermission("products", "update"),
  productController.updateProduct
);
apiRouter.post(
  "/products/:id/delete",
  requireAdminAuth,
  requirePermission("products", "soft_delete"),
  productController.deleteProduct
);
apiRouter.get(
  "/products/:id/bom",
  requireAdminAuth,
  requirePermission("products", "read"),
  productController.getProductBOM
);
apiRouter.post(
  "/products/:id/bom",
  requireAdminAuth,
  requirePermission("products", "update"),
  productController.updateProductBOM
);

// Production Routes
apiRouter.post(
  "/production/start",
  requireAdminAuth,
  requirePermission("production", "update"),
  productionController.startProduction
);
apiRouter.post(
  "/production/cancel",
  requireAdminAuth,
  requirePermission("production", "update"),
  productionController.cancelProduction
);
apiRouter.post(
  "/production/stage",
  requireAdminAuth,
  requirePermission("production", "update"),
  productionController.updateStage
);
apiRouter.post(
  "/production/equipment-usage",
  requireAdminAuth,
  requirePermission("production", "update"),
  productionController.recordEquipmentUsage
);
apiRouter.get(
  "/production/losses",
  requireAdminAuth,
  requirePermission("losses_reworks", "read"),
  productionController.listLosses
);
apiRouter.post(
  "/production/losses",
  requireAdminAuth,
  requirePermission("losses_reworks", "create"),
  productionController.registerLosses
);
apiRouter.post(
  "/production/losses/:id/reverse",
  requireAdminAuth,
  requirePermission("losses_reworks", "update"),
  productionController.reverseLoss
);

// Telegram Notification Routes (credentials kept exclusively in server env vars)
apiRouter.get(
  "/telegram/status",
  requireAdminAuth,
  requirePermission("notifications", "read"),
  telegramController.getStatus
);
apiRouter.patch(
  "/telegram/preferences",
  requireAdminAuth,
  requirePermission("integrations", "update"),
  telegramController.updatePreferences
);
apiRouter.post(
  "/telegram/test",
  requireAdminAuth,
  requirePermission("integrations", "update"),
  telegramController.testConnection
);
apiRouter.post(
  "/telegram/send",
  requireAdminAuth,
  requirePermission("notifications", "create"),
  telegramController.send
);
apiRouter.post(
  "/telegram/resend/:logId",
  requireAdminAuth,
  requirePermission("notifications", "create"),
  telegramController.resend
);
apiRouter.get(
  "/telegram/logs",
  requireAdminAuth,
  requirePermission("notifications", "read"),
  telegramController.getLogs
);

// Gift Lists Routes (Public read/status update via backend, Admin management via backend Admin SDK)
apiRouter.get("/public/gift-lists/:code", giftListController.getByCode);
apiRouter.post("/public/gift-lists/:code/status", giftListController.updateItemStatus);
apiRouter.get(
  "/admin/gift-lists",
  requireAdminAuth,
  requirePermission("gift_lists", "read"),
  giftListController.list
);
apiRouter.post(
  "/admin/gift-lists",
  requireAdminAuth,
  requirePermission("gift_lists", "create"),
  giftListController.save
);
apiRouter.delete(
  "/admin/gift-lists/:code",
  requireAdminAuth,
  requirePermission("gift_lists", "soft_delete"),
  giftListController.delete
);
apiRouter.post("/public/gift-lists/confirm-purchase", giftListController.confirmPurchase);

// Centralized Admin Storage Routes
const storageRawParser = express.raw({
  type: ["image/*", "application/octet-stream", "application/pdf"],
  limit: "20mb",
});
apiRouter.post(
  "/admin/storage/upload",
  requireAdminAuth,
  requirePermission("storage", "create"),
  storageRawParser,
  storageController.uploadFile
);
apiRouter.post(
  "/admin/storage/delete",
  requireAdminAuth,
  requirePermission("storage", "soft_delete"),
  storageController.deleteFile
);
apiRouter.post(
  "/admin/storage/sanitize",
  requireAdminAuth,
  requirePermission("migration", "update"),
  storageController.sanitizeStorage
);

// Centralized Supabase Storage Architecture Routes (4 buckets + signed direct uploads + private signed reads)
apiRouter.get(
  "/storage/buckets-policy",
  requireAdminAuth,
  requirePermission("storage", "read"),
  supabaseStorageController.getBucketsPolicy
);
apiRouter.post("/storage/signed-upload", signedStorageLimiter, supabaseStorageController.requestSignedUpload);
apiRouter.post("/storage/confirm-upload", signedStorageLimiter, supabaseStorageController.confirmSignedUpload);
apiRouter.get("/storage/signed-url", supabaseStorageController.getSignedReadUrl);

// Unified Dual-Mode Data Gateway Routes (DATA_SOURCE_MODE = firebase | postgres)
apiRouter.get("/system/data-source", domainDataController.getDataSourceHealth);

// Public Storefront Read & Submissions (sanitized, cost-free responses)
apiRouter.get("/public/store/:collection", domainDataController.listPublicCollection);
apiRouter.get("/public/store/:collection/:id", domainDataController.getPublicDoc);
apiRouter.post("/public/feedbacks", domainDataController.createPublicFeedback);
apiRouter.post("/public/suggestions", domainDataController.createPublicSuggestion);
apiRouter.post("/public/checkout-funnel", domainDataController.logPublicCheckoutFunnel);

// Customer Portal Domain Data (ownership-isolated via verified Bearer token)
apiRouter.get("/customer/portal/:collection", domainDataController.listCustomerPortalCollection);
apiRouter.post("/customer/portal/:collection", domainDataController.createCustomerPortalDoc);
apiRouter.patch("/customer/portal/:collection/:id", domainDataController.updateCustomerPortalDoc);
apiRouter.delete("/customer/portal/:collection/:id", domainDataController.deleteCustomerPortalDoc);
apiRouter.put("/customer/favorites", domainDataController.updateCustomerFavorites);
apiRouter.put("/customer/cart", domainDataController.saveCustomerCart);

// Admin ERP Domain Data (RBAC enforced per collection + PIN verified + optimistic concurrency + atomic batches)
apiRouter.post("/admin/domain/batch", requireAdminAuth, domainDataController.executeAdminBatch);
apiRouter.get("/admin/domain/:collection", requireAdminAuth, domainDataController.listAdminCollection);
apiRouter.get("/admin/domain/:collection/:id", requireAdminAuth, domainDataController.getAdminDoc);
apiRouter.get(
  "/admin/domain/:collection/:id/:subcollection",
  requireAdminAuth,
  domainDataController.listAdminSubcollection
);
apiRouter.post("/admin/domain/:collection", requireAdminAuth, domainDataController.createAdminDoc);
apiRouter.patch("/admin/domain/:collection/:id", requireAdminAuth, domainDataController.updateAdminDoc);
apiRouter.delete("/admin/domain/:collection/:id", requireAdminAuth, domainDataController.deleteAdminDoc);

// Realtime Event Streams (SSE replacing direct Firestore onSnapshot listeners)
apiRouter.get("/realtime/public", domainDataController.streamPublicRealtime);
apiRouter.get("/realtime/admin", domainDataController.streamAdminRealtime);

export { apiRouter };
