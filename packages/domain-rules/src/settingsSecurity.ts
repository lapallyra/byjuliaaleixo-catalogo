/**
 * Security boundary helpers for system settings.
 * Ensures secrets/tokens never live in public settings or client writes,
 * and separates public storefront/checkout config from private admin data.
 * Also locks public visual identity colors to the institutional palette
 * without deleting or mutating legacy records stored in Firestore.
 */

import { enforceInstitutionalSettings } from "@lapallyra/brand-tokens";

export const FORBIDDEN_SECRET_SETTING_KEYS = [
  "mercadopago_token",
  "mp_access_token",
  "access_token",
  "accessToken",
  "telegram_bot_token",
  "telegram_chat_id",
  "bot_token",
  "secret",
  "password",
  "apiKey",
  "api_key",
  "webhook_secret",
  "client_secret",
] as const;

const FORBIDDEN_SECRET_KEY_SET = new Set<string>(
  FORBIDDEN_SECRET_SETTING_KEYS.map((k) => k.toLowerCase())
);

/**
 * Strict allowlist of non-secret settings fields safe for anonymous storefront,
 * visual identity, catalog, and checkout consumption (`public_settings`).
 */
export const PUBLIC_SAFE_SETTINGS_KEYS = [
  "id",
  "companyId",
  "updatedAt",
  "store_name",
  "store_legal_name",
  "store_slogan",
  "store_logo",
  "store_logo_mobile_height",
  "store_logo_desktop_height",
  "store_logo_scale",
  "store_logo_rotate",
  "store_logo_x",
  "store_logo_y",
  "store_isotipo",
  "store_contact",
  "store_address",
  "store_city",
  "store_state",
  "store_cnpj",
  "store_description",
  "about_us",
  "about_me_photo",
  "about_me_title",
  "about_me_bio",
  "about_me_purpose",
  "instagram",
  "facebook",
  "whatsapp_main_message",
  "whatsapp_product_message",
  "theme_primary_color",
  "theme_accent_color",
  "theme_text_color",
  "checkout_banner",
  "surprise_card_back_image",
  "store_qrcode",
  "store_pix_name",
  "roulette_prizes",
  "customDates",
  "shipping_rules",
  "pickup_available_days",
  "pickup_available_hours",
  "urgency_price",
  "urgency_description",
  "product_allow_upload",
  "product_file_limit",
  "product_require_custom",
  "product_exclusive",
  "product_default_fields",
  "approval_flow",
  "approval_allow_adjustments",
  "approval_lock_after",
  "approval_version_history",
  "payment_mercado_pago",
  "payment_pix",
  "payment_webhooks",
  "payment_auto_update",
  "pix_automatico_active",
  "test_mode",
  "sound_notifications_active",
  "receipt_footer",
  "quote_footer",
  "receipt_message",
  "coupon_message",
] as const;

const PUBLIC_SAFE_KEY_SET = new Set<string>(PUBLIC_SAFE_SETTINGS_KEYS);

const PRIVATE_ONLY_KEY_SET = new Set<string>([
  "store_pix_key",
  "pixkey",
  "monthly_goal",
  "global_fixed_costs",
  "global_labor_cost_per_hour",
  "global_labor_cost_per_minute",
  "global_tax_rate",
  "fixed_costs_list",
  "taxes_list",
  "labor_list",
  "labor_minute_list",
  "system_auto_backup",
  "payment_environment",
  "notify_new_order",
  "notify_approved",
  "notify_adjustments",
  "notify_payment",
  "notify_incomplete_client",
]);

export function isForbiddenSecretSettingKey(key: string): boolean {
  const clean = String(key || "").trim();
  if (!clean) return false;
  const lower = clean.toLowerCase();
  if (FORBIDDEN_SECRET_KEY_SET.has(lower)) return true;
  if (
    lower.includes("token") ||
    lower.includes("secret") ||
    lower.includes("password") ||
    lower.includes("apikey") ||
    lower.includes("api_key") ||
    lower.includes("credential") ||
    lower.includes("private_key") ||
    lower.includes("privatekey")
  ) {
    return true;
  }
  return false;
}

export function stripSecretSettings<T extends Record<string, any>>(
  input: T | null | undefined
): Record<string, any> {
  if (!input || typeof input !== "object") return {};
  const cleaned: Record<string, any> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (isForbiddenSecretSettingKey(key)) continue;
    cleaned[key] = value;
  }
  return cleaned;
}

export function pickPublicSiteSettings(
  input: Record<string, any> | null | undefined,
  docId?: string
): Record<string, any> {
  if (!input || typeof input !== "object") {
    return enforceInstitutionalSettings(docId ? { id: docId } : {});
  }
  const output: Record<string, any> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (isForbiddenSecretSettingKey(key)) continue;
    if (PRIVATE_ONLY_KEY_SET.has(key.toLowerCase())) continue;
    if (!PUBLIC_SAFE_KEY_SET.has(key)) continue;
    output[key] = value;
  }
  if (docId && !output.id) {
    output.id = docId;
  }
  return enforceInstitutionalSettings(output);
}

export function redactSettingsSecrets(input: any): any {
  if (!input || typeof input !== "object") return input;
  const copy: Record<string, any> = {};
  for (const [key, value] of Object.entries(input)) {
    const lk = key.toLowerCase();
    if (
      isForbiddenSecretSettingKey(key) ||
      lk === "store_pix_key" ||
      lk === "pixkey"
    ) {
      copy[key] = value ? "[PROTEGIDO]" : "";
    } else {
      copy[key] = value;
    }
  }
  return copy;
}
