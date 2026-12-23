import type { Request, Response } from "express";
import { dbAdmin } from "../config/firebaseAdmin.js";
import { getStoreCheckoutConfig } from "../utils/orderPaymentRules.js";
import {
  DEFAULT_PICKUP_DAYS,
  DEFAULT_PICKUP_HOURS,
  DEFAULT_STORE_CITY,
  DEFAULT_STORE_STATE,
  LOCAL_DELIVERY_FEE,
} from "../../utils/orderRules.js";
import { OFFICIAL_COMPANY_ID, isOfficialOperationRecord } from "../../config/company.js";
import { pickPublicSiteSettings } from "../../utils/settingsSecurity.js";

const isQuotaError = (error: any): boolean => {
  const msg = String(error?.message || "");
  return (
    error?.code === 8 ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("Quota exceeded") ||
    msg.includes("Quota limit exceeded")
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
      const customersSnap = await dbAdmin.collection("customers").where("cpfCnpj", "==", cpf).get();
      if (customersSnap.empty) {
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
    const { data } = req.body;
    try {
      const customersRef = dbAdmin.collection("customers");
      const snap = await customersRef.where("contact", "==", data.contact).limit(1).get();

      if (!snap.empty) {
        const doc = snap.docs[0];
        const existingData = doc.data();
        const updateData: any = {};
        if (data.name && !existingData.name) updateData.name = data.name;
        if (data.cpfCnpj && !existingData.cpfCnpj) updateData.cpfCnpj = data.cpfCnpj;
        if (data.email && !existingData.email) updateData.email = data.email;
        if (Object.keys(updateData).length > 0) {
          await doc.ref.update(updateData);
        }
        res.json({ success: true, customer: doc.data() });
      } else {
        const newCustomerData = { ...data, companyId: OFFICIAL_COMPANY_ID, createdAt: new Date() };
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
      const [publicSnap, settingsSnap] = await Promise.all([
        dbAdmin.collection("public_settings").limit(20).get(),
        dbAdmin.collection("settings").limit(20).get(),
      ]);

      const mergedByDoc: Record<string, Record<string, any>> = {};
      for (const d of settingsSnap.docs) {
        if (!PUBLIC_SETTINGS_DOC_IDS.has(d.id)) continue;
        mergedByDoc[d.id] = pickPublicSiteSettings({ id: d.id, ...d.data() }, d.id);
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
      const [publicDoc, settingsDoc] = await Promise.all([
        dbAdmin.collection("public_settings").doc(rawId).get(),
        dbAdmin.collection("settings").doc(rawId).get(),
      ]);

      const base = settingsDoc.exists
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
