import type { Request, Response } from "express";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import { getStoreCheckoutConfig } from "../utils/orderPaymentRules.js";
import {
  DEFAULT_PICKUP_DAYS,
  DEFAULT_PICKUP_HOURS,
  DEFAULT_STORE_CITY,
  DEFAULT_STORE_STATE,
  LOCAL_DELIVERY_FEE,
} from "@lapallyra/domain-rules";
import { OFFICIAL_COMPANY_ID, isOfficialOperationRecord } from "@lapallyra/brand-tokens";
import { pickPublicSiteSettings } from "@lapallyra/domain-rules";

const isQuotaError = (error: any): boolean => {
  const msg = String(error?.message || "");
  return (
    error?.code === 8 ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("Quota exceeded") ||
    msg.includes("Quota limit exceeded")
  );
};

const isPermissionDeniedError = (error: any): boolean => {
  const code = error?.code;
  const msg = String(error?.message || "");
  return (
    code === 7 ||
    code === "PERMISSION_DENIED" ||
    code === "403" ||
    msg.includes("PERMISSION_DENIED") ||
    msg.includes("Missing or insufficient permissions")
  );
};

const PUBLIC_SETTINGS_DOC_IDS = new Set([
  "global",
  "madrinha",
  "pallyra",
  "guennita",
  "mimada",
  "tuttymimo",
]);

const pickupSlotsCache = new Map<string, { expiresAt: number; payload: any }>();
const prizesCache = new Map<string, { expiresAt: number; payload: any }>();
const publicSettingsCache = new Map<string, { expiresAt: number; payload: any }>();
const CACHE_TTL_MS = 60_000;

export const dataController = {
  getPickupSlots: async (req: Request, res: Response): Promise<void> => {
    const companyId = typeof req.query.companyId === "string" ? req.query.companyId : undefined;
    const cacheKey = companyId || "__default__";
    const cached = pickupSlotsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }
    try {
      const [ordersSnap, storeConfig] = await Promise.all([
        dbAdmin.collection("orders").where("deliveryType", "==", "retirada").limit(200).get(),
        getStoreCheckoutConfig(companyId),
      ]);
      const slots: string[] = [];
      ordersSnap.forEach((doc) => {
        const ms = doc.data();
        const status = String(ms?.status || "").toLowerCase();
        if (
          ms &&
          status !== "cancelled" &&
          status !== "cancelado" &&
          ms.retiradaDate &&
          ms.retiradaTime
        ) {
          slots.push(`${ms.retiradaDate}_${ms.retiradaTime}`);
        }
      });
      const payload = {
        success: true,
        slots: Array.from(new Set(slots)),
        storeCity: storeConfig.storeCity,
        storeState: storeConfig.storeState,
        pickupDays: storeConfig.pickupDays,
        pickupHours: storeConfig.pickupHours,
        pickupExtraFee: storeConfig.pickupExtraFee,
        deliveryFee: storeConfig.deliveryFee,
        storeAddress: storeConfig.storeAddress,
      };
      pickupSlotsCache.set(cacheKey, { expiresAt: Date.now() + 30_000, payload });
      res.json(payload);
    } catch (error: any) {
      if (isQuotaError(error)) {
        console.warn("[dataController.getPickupSlots] Firestore quota exceeded. Returning safe defaults.");
        res.status(200).json({
          success: true,
          quotaExceeded: true,
          slots: [],
          storeCity: DEFAULT_STORE_CITY,
          storeState: DEFAULT_STORE_STATE,
          pickupDays: DEFAULT_PICKUP_DAYS,
          pickupHours: DEFAULT_PICKUP_HOURS,
          pickupExtraFee: 10,
          deliveryFee: LOCAL_DELIVERY_FEE,
          storeAddress: `${DEFAULT_STORE_CITY} - ${DEFAULT_STORE_STATE}`,
        });
        return;
      }
      console.error("[dataController.getPickupSlots] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao buscar agendamentos." });
    }
  },

  getPrizes: async (_req: Request, res: Response): Promise<void> => {
    const cacheKey = "__unified__";
    const cached = prizesCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }
    try {
      const collectionRef = dbAdmin.collection("prizes");
      const snap = await collectionRef.limit(100).get();

      const prizes: Array<Record<string, any> & { id: string }> = snap.docs
        .map((doc) => ({
          id: doc.id,
          ...(doc.data() as Record<string, any>),
        }))
        .filter(
          (prize: Record<string, any>) =>
            isOfficialOperationRecord(prize) &&
            prize.active !== false &&
            String(prize.name || "").trim().length > 0
        );

      const payload = { success: true, prizes };
      prizesCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
      res.json(payload);
    } catch (error: any) {
      if (isQuotaError(error)) {
        console.warn("[dataController.getPrizes] Firestore quota exceeded. Returning empty prizes fallback.");
        res.status(200).json({ success: true, quotaExceeded: true, prizes: [] });
        return;
      }
      console.error("[dataController.getPrizes] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao buscar brindes." });
    }
  },

  getCustomerByCPF: async (req: Request, res: Response): Promise<void> => {
    const { cpf } = req.query;
    if (!cpf || typeof cpf !== "string") {
      res.status(400).json({ success: false, error: "CPF inválido." });
      return;
    }
    try {
      const customersSnap = await dbAdmin.collection("customers").where("cpfCnpj", "==", cpf).limit(2).get();
      if (customersSnap.empty || customersSnap.size > 1) {
        res.json({ success: true, customer: null });
        return;
      }
      res.json({ success: true, customer: customersSnap.docs[0].data() });
    } catch (error: any) {
      console.error("[dataController.getCustomerByCPF] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao buscar cliente." });
    }
  },

  syncCustomer: async (req: Request, res: Response): Promise<void> => {
    const { data } = req.body || {};
    if (!data || typeof data !== "object") {
      res.status(400).json({ success: false, error: "Dados de cliente inválidos." });
      return;
    }
    try {
      const rawDoc = String(data?.cpfCnpj || "").replace(/\D/g, "");
      const isPJ = data?.personType === "PJ" || rawDoc.length === 14;
      const customersRef = dbAdmin.collection("customers");
      const contactStr = typeof data?.contact === "string" ? data.contact.trim() : "";
      const snap = contactStr
        ? await customersRef.where("contact", "==", contactStr).limit(2).get()
        : null;

      if (snap && !snap.empty) {
        // Never overwrite or pick arbitrarily when multiple records share the contact
        if (snap.size > 1) {
          res.json({ success: true, customer: null });
          return;
        }
        const doc = snap.docs[0];
        const existingData = doc.data();
        const existingDocDigits = String(existingData?.cpfCnpj || "").replace(/\D/g, "");
        const existingIsPJ = existingData?.personType === "PJ" || existingDocDigits.length === 14;
        if (isPJ || existingIsPJ || (rawDoc && existingDocDigits && rawDoc !== existingDocDigits)) {
          res.json({ success: true, customer: { id: doc.id, ...existingData } });
          return;
        }
        const updateData: Record<string, any> = {};
        if (typeof data.name === "string" && data.name.trim() && !existingData.name) {
          updateData.name = data.name.trim().slice(0, 160);
        }
        if (typeof data.cpfCnpj === "string" && data.cpfCnpj.trim() && !existingData.cpfCnpj) {
          updateData.cpfCnpj = data.cpfCnpj.trim().slice(0, 30);
        }
        if (typeof data.email === "string" && data.email.trim() && !existingData.email) {
          updateData.email = data.email.trim().toLowerCase().slice(0, 160);
        }
        if (Object.keys(updateData).length > 0) {
          updateData.updatedAt = new Date();
          await doc.ref.update(updateData);
        }
        res.json({ success: true, customer: { id: doc.id, ...existingData, ...updateData } });
      } else {
        // New PJ records/departments sharing a CNPJ are authorized exclusively via Admin endpoint
        if (isPJ) {
          res.status(403).json({
            success: false,
            error: "Cadastro de pessoa jurídica e novos departamentos devem ser feitos pelo Admin.",
          });
          return;
        }
        if (rawDoc.length === 11) {
          const dupSnap = await customersRef.limit(2000).get();
          const hasDupCpf = dupSnap.docs.some(
            (d) => String(d.data()?.cpfCnpj || "").replace(/\D/g, "") === rawDoc
          );
          if (hasDupCpf) {
            res.status(409).json({
              success: false,
              error: "Este CPF já está cadastrado.",
            });
            return;
          }
        }
        const newCustomerData: Record<string, any> = {
          companyId: OFFICIAL_COMPANY_ID,
          personType: "PF",
          name: typeof data.name === "string" ? data.name.trim().slice(0, 160) : "Cliente",
          contact: contactStr.slice(0, 40),
          phone: contactStr.slice(0, 40),
          email: typeof data.email === "string" ? data.email.trim().toLowerCase().slice(0, 160) : "",
          cpfCnpj: typeof data.cpfCnpj === "string" ? data.cpfCnpj.trim().slice(0, 30) : "",
          address: typeof data.address === "string" ? data.address.trim().slice(0, 200) : "",
          number: typeof data.number === "string" ? data.number.trim().slice(0, 30) : "",
          neighborhood: typeof data.neighborhood === "string" ? data.neighborhood.trim().slice(0, 120) : "",
          city: typeof data.city === "string" ? data.city.trim().slice(0, 120) : "",
          state: typeof data.state === "string" ? data.state.trim().toUpperCase().slice(0, 2) : "",
          zipCode: typeof data.zipCode === "string" ? data.zipCode.trim().slice(0, 20) : "",
          // Strictly server-reserved financial fields always initialized to zero
          totalSpent: 0,
          ordersCount: 0,
          ticketMedio: 0,
          pendingBalance: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        const docRef = await customersRef.add(newCustomerData);
        res.json({ success: true, customer: { id: docRef.id, ...newCustomerData } });
      }
    } catch (error: any) {
      console.error("[dataController.syncCustomer] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao sincronizar cliente." });
    }
  },

  getPublicSettings: async (_req: Request, res: Response): Promise<void> => {
    const cacheKey = "__all_public_settings__";
    const cached = publicSettingsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }
    try {
      const [publicResult, settingsResult] = await Promise.allSettled([
        dbAdmin.collection("public_settings").limit(20).get(),
        dbAdmin.collection("settings").limit(20).get(),
      ]);

      if (publicResult.status === "rejected") {
        throw publicResult.reason;
      }

      if (
        settingsResult.status === "rejected" &&
        !isPermissionDeniedError(settingsResult.reason) &&
        !isQuotaError(settingsResult.reason)
      ) {
        console.warn(
          "[dataController.getPublicSettings] Fallback para public_settings:",
          settingsResult.reason?.message || settingsResult.reason
        );
      }

      const publicSnap = publicResult.value;
      const settingsSnap = settingsResult.status === "fulfilled" ? settingsResult.value : null;

      const mergedByDoc: Record<string, Record<string, any>> = {};
      if (settingsSnap) {
        for (const d of settingsSnap.docs) {
          if (!PUBLIC_SETTINGS_DOC_IDS.has(d.id)) continue;
          mergedByDoc[d.id] = pickPublicSiteSettings({ id: d.id, ...d.data() }, d.id);
        }
      }
      for (const d of publicSnap.docs) {
        if (!PUBLIC_SETTINGS_DOC_IDS.has(d.id)) continue;
        mergedByDoc[d.id] = {
          ...(mergedByDoc[d.id] || {}),
          ...pickPublicSiteSettings({ id: d.id, ...d.data() }, d.id),
        };
      }

      const payload = { success: true, settings: mergedByDoc };
      publicSettingsCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
      res.json(payload);
    } catch (error: any) {
      if (isQuotaError(error)) {
        res.status(200).json({ success: true, quotaExceeded: true, settings: {} });
        return;
      }
      console.error("[dataController.getPublicSettings] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao carregar configurações públicas." });
    }
  },

  getPublicSettingsById: async (req: Request, res: Response): Promise<void> => {
    const rawId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!rawId || !PUBLIC_SETTINGS_DOC_IDS.has(rawId)) {
      res.status(400).json({ success: false, error: "Identificador de configuração inválido." });
      return;
    }
    const cacheKey = `doc_${rawId}`;
    const cached = publicSettingsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }
    try {
      const [publicResult, settingsResult] = await Promise.allSettled([
        dbAdmin.collection("public_settings").doc(rawId).get(),
        dbAdmin.collection("settings").doc(rawId).get(),
      ]);

      if (publicResult.status === "rejected") {
        throw publicResult.reason;
      }

      if (
        settingsResult.status === "rejected" &&
        !isPermissionDeniedError(settingsResult.reason) &&
        !isQuotaError(settingsResult.reason)
      ) {
        console.warn(
          "[dataController.getPublicSettingsById] Fallback para public_settings:",
          settingsResult.reason?.message || settingsResult.reason
        );
      }

      const publicDoc = publicResult.value;
      const settingsDoc = settingsResult.status === "fulfilled" ? settingsResult.value : null;

      const base =
        settingsDoc && settingsDoc.exists
          ? pickPublicSiteSettings({ id: rawId, ...settingsDoc.data() }, rawId)
          : null;
      const pub = publicDoc.exists
        ? pickPublicSiteSettings({ id: rawId, ...publicDoc.data() }, rawId)
        : null;

      const resolved = base || pub ? { ...(base || {}), ...(pub || {}) } : null;
      const payload = { success: true, setting: resolved };
      publicSettingsCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
      res.json(payload);
    } catch (error: any) {
      if (isQuotaError(error)) {
        res.status(200).json({ success: true, quotaExceeded: true, setting: null });
        return;
      }
      console.error("[dataController.getPublicSettingsById] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao carregar configuração pública." });
    }
  },

  /**
   * GET /api/public/recovery-channels
   * Returns strictly boolean availability flags for configured verification channels (no secrets exposed).
   */
  getRecoveryChannels: async (_req: Request, res: Response): Promise<void> => {
    res.setHeader("Cache-Control", "no-store, private, max-age=0");
    const emailConfigured = Boolean(process.env.RESEND_API_KEY?.trim());
    const whatsappConfigured = Boolean(
      process.env.WHATSAPP_API_URL?.trim() && process.env.WHATSAPP_API_TOKEN?.trim()
    );
    res.status(200).json({
      success: true,
      channels: {
        email: emailConfigured,
        whatsapp: whatsappConfigured,
      },
    });
  },
};
