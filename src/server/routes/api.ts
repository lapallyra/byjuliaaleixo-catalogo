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
import {
  createAdminSessionHandler,
  getAdminSessionHandler,
  requireAdminAuth,
} from "../middleware/adminSession.js";
// [TEMPORÁRIO PARA TESTE] Importação exclusiva de ambiente local/dev — remover após testes.
import {
  createDevTestSessionHandler,
  getDevTestBootstrapHandler,
  createDevTestOrderHandler,
  updateDevTestOrderHandler,
  deleteDevTestOrderHandler,
  createDevTestCustomerHandler,
} from "../middleware/tempAdminTestAccess.js";

const apiRouter = Router();

// Admin Session & Protected Trackable Links Routes
apiRouter.post("/admin/session", createAdminSessionHandler);
apiRouter.get("/admin/session", requireAdminAuth, getAdminSessionHandler);

// [TEMPORÁRIO PARA TESTE] Rotas exclusivas para testes locais em ambiente de desenvolvimento
if (process.env.NODE_ENV !== "production" && !process.env.VERCEL) {
  apiRouter.post("/admin/dev-test-session", createDevTestSessionHandler);
  apiRouter.get("/admin/dev-test-bootstrap", requireAdminAuth, getDevTestBootstrapHandler);
  apiRouter.post("/admin/dev-test-orders", requireAdminAuth, createDevTestOrderHandler);
  apiRouter.patch("/admin/dev-test-orders/:id", requireAdminAuth, updateDevTestOrderHandler);
  apiRouter.delete("/admin/dev-test-orders/:id", requireAdminAuth, deleteDevTestOrderHandler);
  apiRouter.post("/admin/dev-test-customers", requireAdminAuth, createDevTestCustomerHandler);
}

apiRouter.get("/admin/links", requireAdminAuth, trackableLinkController.listLinks);
apiRouter.post("/admin/links", requireAdminAuth, trackableLinkController.createLink);
apiRouter.patch("/admin/links/:code", requireAdminAuth, trackableLinkController.updateLink);
apiRouter.get("/admin/links/:code/events", requireAdminAuth, trackableLinkController.getLinkEvents);

// Protected Customer Self-Service & Admin Customer Management Routes
apiRouter.get("/customer/me", customerController.getMyProfile);
apiRouter.post("/customer/register", customerController.registerCustomer);
apiRouter.patch("/customer/me", customerController.updateMyProfile);
apiRouter.post("/admin/customers", requireAdminAuth, customerController.createAdminCustomer);
apiRouter.patch("/admin/customers/:id", requireAdminAuth, customerController.updateAdminCustomer);
apiRouter.delete("/admin/customers/:id", requireAdminAuth, customerController.deleteAdminCustomer);
apiRouter.post("/admin/customers/restore", requireAdminAuth, customerController.restoreCustomers);
apiRouter.post("/admin/customers/batch-delete", requireAdminAuth, customerController.batchDeleteCustomers);
apiRouter.post(
  "/admin/customers/:id/recalculate-indicators",
  requireAdminAuth,
  customerController.recalculateCustomerIndicators
);

// Customer Registration Completion Link (Admin generation + Public token redemption)
apiRouter.post(
  "/admin/customers/:customerId/completion-link",
  requireAdminAuth,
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
  checkoutController.verifyPendingOwnershipCode
);
apiRouter.post(
  "/checkout/pending-ownership/verify-link",
  checkoutController.verifyPendingOwnershipLink
);
apiRouter.post(
  "/checkout/pending-ownership/poll",
  checkoutController.pollPendingOwnershipChallenge
);
apiRouter.post("/checkout/create-order", checkoutController.createOrder);
apiRouter.post("/checkout/update-order", checkoutController.updateOrder);
apiRouter.post("/checkout/recovery/request-challenge", checkoutController.requestCheckoutRecovery);
apiRouter.post("/checkout/recovery/verify-code", checkoutController.verifyCheckoutRecoveryCode);
apiRouter.post("/checkout/recovery/poll", checkoutController.pollCheckoutRecovery);
apiRouter.post("/checkout/recovery/session", checkoutController.recoverCheckoutWithSession);
apiRouter.post("/checkout/play-roulette", checkoutController.playRoulette);

// Admin Pending Debt Review Alerts (legacy matches without CPF/CNPJ)
apiRouter.get("/admin/pending-debt-alerts", requireAdminAuth, checkoutController.listPendingDebtAlerts);
apiRouter.patch("/admin/pending-debt-alerts/:id", requireAdminAuth, checkoutController.updatePendingDebtAlert);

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
  personalizationFileController.getAdminUrl
);

// Order Routes
apiRouter.get("/customer/orders", orderController.listCustomerOrders);
apiRouter.get("/orders", requireAdminAuth, orderController.listOrders);
apiRouter.get("/orders/public/:slug", orderController.getPublicOrderBySlug);
apiRouter.post("/orders/public/recovery/request-challenge", orderController.requestRemainingRecovery);
apiRouter.post("/orders/public/recovery/verify-code", orderController.verifyRemainingRecoveryCode);
apiRouter.post("/orders/public/recovery/poll", orderController.pollRemainingRecovery);
apiRouter.post("/orders/public/recovery/session", orderController.recoverRemainingWithSession);
apiRouter.post("/public/tracking/recovery/request-challenge", trackingController.requestTrackingRecovery);
apiRouter.post("/public/tracking/recovery/verify-code", trackingController.verifyTrackingRecoveryCode);
apiRouter.post("/public/tracking/recovery/poll", trackingController.pollTrackingRecovery);
apiRouter.post("/public/tracking/recovery/session", trackingController.recoverTrackingWithSession);
apiRouter.get("/public/tracking/:code", trackingController.getPublicTracking);
apiRouter.post("/admin/orders", requireAdminAuth, orderController.createAdminOrder);
apiRouter.post("/admin/orders/link-customer", requireAdminAuth, orderController.linkOrdersToCustomer);
apiRouter.post("/admin/orders/link-batch", requireAdminAuth, orderController.linkOrdersToBatch);
apiRouter.post("/admin/orders/reset", requireAdminAuth, orderController.resetOrders);
apiRouter.post("/admin/orders/restore", requireAdminAuth, orderController.restoreOrders);
apiRouter.post("/admin/orders/reset-versions", requireAdminAuth, orderController.resetOrderVersions);
apiRouter.delete("/admin/orders/:id", requireAdminAuth, orderController.deleteAdminOrder);
apiRouter.post(
  "/admin/orders/:id/checkout-link",
  requireAdminAuth,
  checkoutController.getOrCreateAdminCheckoutLink
);
apiRouter.post(
  "/admin/orders/:id/remaining-link",
  requireAdminAuth,
  orderController.getOrCreateAdminRemainingLink
);
apiRouter.post(
  "/admin/orders/:id/tracking-link",
  requireAdminAuth,
  trackingController.getOrCreateAdminTrackingLink
);
apiRouter.post(
  "/admin/orders/:id/review-link",
  requireAdminAuth,
  orderReviewController.getOrCreateAdminReviewLink
);
apiRouter.post(
  "/admin/orders/:id/reschedule-delivery",
  requireAdminAuth,
  orderController.rescheduleDelivery
);
apiRouter.post(
  "/admin/orders/:id/production-checklist",
  requireAdminAuth,
  orderController.updateProductionChecklist
);
apiRouter.get("/public/order-review/:code", orderReviewController.getPublicOrderReview);
apiRouter.post("/public/order-review/:code/update", orderReviewController.updatePublicOrderReview);
apiRouter.post("/public/order-review/:code/confirm", orderReviewController.confirmPublicOrderReview);
apiRouter.get("/orders/:id", orderController.getOrder);
apiRouter.post("/orders/:id/update", requireAdminAuth, orderController.updateOrder);
apiRouter.post("/orders/:id/version", orderController.addVersion);

// Payment Routes
apiRouter.get("/payment/status", requireAdminAuth, paymentController.getStatus);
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
apiRouter.get("/data/customer-by-cpf", requireAdminAuth, dataController.getCustomerByCPF);
apiRouter.post("/data/sync-customer", requireAdminAuth, dataController.syncCustomer);

// Inventory Routes
apiRouter.get("/inventory/insumos", requireAdminAuth, inventoryController.listInsumos);
apiRouter.post("/inventory/insumos", requireAdminAuth, inventoryController.createInsumo);
apiRouter.post("/inventory/insumos/:id/update", requireAdminAuth, inventoryController.updateInsumo);
apiRouter.post("/inventory/insumos/:id/delete", requireAdminAuth, inventoryController.deleteInsumo);
apiRouter.post("/inventory/movement", requireAdminAuth, inventoryController.recordMovement);
apiRouter.post("/inventory/reserve-order", requireAdminAuth, inventoryController.reserveOrderStock);
apiRouter.post("/inventory/deduct-order", requireAdminAuth, inventoryController.deductOrderStock);
apiRouter.post("/inventory/adjust-order", requireAdminAuth, inventoryController.adjustOrderStock);
apiRouter.post("/inventory/restore-order", requireAdminAuth, inventoryController.restoreOrderStock);
apiRouter.post("/inventory/cancel-recover-order", requireAdminAuth, inventoryController.cancelAndRecoverOrderStock);

// Product Routes
apiRouter.post("/products", requireAdminAuth, productController.createProduct);
apiRouter.post("/products/:id/update", requireAdminAuth, productController.updateProduct);
apiRouter.post("/products/:id/delete", requireAdminAuth, productController.deleteProduct);
apiRouter.get("/products/:id/bom", requireAdminAuth, productController.getProductBOM);
apiRouter.post("/products/:id/bom", requireAdminAuth, productController.updateProductBOM);

// Production Routes
apiRouter.post("/production/start", requireAdminAuth, productionController.startProduction);
apiRouter.post("/production/cancel", requireAdminAuth, productionController.cancelProduction);
apiRouter.post("/production/stage", requireAdminAuth, productionController.updateStage);
apiRouter.post("/production/equipment-usage", requireAdminAuth, productionController.recordEquipmentUsage);

// Telegram Notification Routes (credentials kept exclusively in server env vars)
apiRouter.get("/telegram/status", requireAdminAuth, telegramController.getStatus);
apiRouter.patch("/telegram/preferences", requireAdminAuth, telegramController.updatePreferences);
apiRouter.post("/telegram/test", requireAdminAuth, telegramController.testConnection);
apiRouter.post("/telegram/send", requireAdminAuth, telegramController.send);
apiRouter.post("/telegram/resend/:logId", requireAdminAuth, telegramController.resend);
apiRouter.get("/telegram/logs", requireAdminAuth, telegramController.getLogs);

// Gift Lists Routes (Public read/status update via backend, Admin management via backend Admin SDK)
apiRouter.get("/public/gift-lists/:code", giftListController.getByCode);
apiRouter.post("/public/gift-lists/:code/status", giftListController.updateItemStatus);
apiRouter.get("/admin/gift-lists", requireAdminAuth, giftListController.list);
apiRouter.post("/admin/gift-lists", requireAdminAuth, giftListController.save);
apiRouter.delete("/admin/gift-lists/:code", requireAdminAuth, giftListController.delete);
apiRouter.post("/public/gift-lists/confirm-purchase", giftListController.confirmPurchase);

// Centralized Admin Storage Routes
const storageRawParser = express.raw({ type: ["image/*", "application/octet-stream", "application/pdf"], limit: "25mb" });
apiRouter.post("/admin/storage/upload", requireAdminAuth, storageRawParser, storageController.uploadFile);
apiRouter.post("/admin/storage/delete", requireAdminAuth, storageController.deleteFile);
apiRouter.post("/admin/storage/sanitize", requireAdminAuth, storageController.sanitizeStorage);

export { apiRouter };
