-- Etapa 05C: Estado distribuído de segurança (revogação/rate-limit/PIN lockout), views públicas sanitizadas e suporte a PDFs institucionais públicos + quarentena.

-- =============================================================================
-- 1. TABELAS DISTRIBUÍDAS DE SEGURANÇA EM app_security (SEM ALTERAR AS 88 TABELAS DE public)
-- =============================================================================
CREATE SCHEMA IF NOT EXISTS "app_security";
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "app_security"."security_revoked_tokens" (
  "jti" text PRIMARY KEY NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "revoked_by" text,
  "reason" text,
  "revoked_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "security_revoked_tokens_expires_idx"
  ON "app_security"."security_revoked_tokens" ("expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "app_security"."security_rate_limits" (
  "bucket_key" text PRIMARY KEY NOT NULL,
  "scope" text NOT NULL,
  "attempt_count" integer NOT NULL DEFAULT 0,
  "window_reset_at" timestamptz NOT NULL,
  "locked_until" timestamptz,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "security_rate_limits_window_idx"
  ON "app_security"."security_rate_limits" ("window_reset_at");
--> statement-breakpoint

ALTER TABLE "app_security"."security_revoked_tokens" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "app_security"."security_revoked_tokens" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "app_security"."security_rate_limits" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "app_security"."security_rate_limits" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

DROP POLICY IF EXISTS "backend_service_role_only" ON "app_security"."security_revoked_tokens";
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "app_security"."security_revoked_tokens"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint

DROP POLICY IF EXISTS "backend_service_role_only" ON "app_security"."security_rate_limits";
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "app_security"."security_rate_limits"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint

-- =============================================================================
-- 2. VIEWS SANITIZADAS PARA CATÁLOGO PÚBLICO, CONFIGURAÇÕES PÚBLICAS E CLIENTE
-- =============================================================================
CREATE OR REPLACE VIEW "public"."v_public_catalog_products"
WITH (security_invoker = true) AS
SELECT
  "id",
  "code",
  "company_id",
  "product_name",
  "slug",
  "description",
  "product_type_kind",
  "sale_mode",
  "is_wholesale_enabled",
  "wholesale_personalization_enabled",
  "wholesale_personalization_required",
  "wholesale_personalization_label",
  "wholesale_personalization_char_limit",
  "retail_price",
  "wholesale_price",
  "wholesale_min_qty",
  "wholesale_max_qty",
  "original_price",
  "current_price",
  "category_id",
  "subcategory_id",
  "product_type_id",
  "main_image",
  "hover_image",
  "gallery_images",
  "image_settings",
  "is_visible",
  "is_featured",
  "active_in_catalog",
  "is_exclusive",
  "is_last_units",
  "is_kit",
  "kit_type",
  "kit_discount_percentage",
  "stock",
  "production_time_days",
  "production_lead_time_tiers",
  "weight_grams",
  "dimensions_cm",
  "personalization_schema",
  "seo_title",
  "seo_description",
  "seo_keywords",
  "display_order",
  "created_at",
  "updated_at"
FROM "public"."products"
WHERE "active_in_catalog" = true AND "is_visible" = true;
--> statement-breakpoint

CREATE OR REPLACE VIEW "public"."v_public_institutional_settings"
WITH (security_invoker = true) AS
SELECT
  "id",
  "setting_scope",
  "company_id",
  "store_name",
  "store_legal_name",
  "store_slogan",
  "store_cnpj",
  "order_prefix",
  "official_palette",
  "settings_payload",
  "created_at",
  "updated_at"
FROM "public"."institutional_settings"
WHERE "setting_scope" = 'public_settings';
--> statement-breakpoint

CREATE OR REPLACE VIEW "public"."v_customer_orders_safe"
WITH (security_invoker = true) AS
SELECT
  "id",
  "order_code",
  "company_id",
  "customer_id",
  "source",
  "status",
  "payment_status",
  "payment_mode",
  "payment_modality",
  "payment_method",
  "delivery_type",
  "delivery_status",
  "approval_status",
  "production_stage",
  "current_version",
  "is_wholesale",
  "is_emergency",
  "subtotal",
  "discount",
  "shipping_cost",
  "pickup_fee",
  "total",
  "paid_amount",
  "remaining_amount",
  "pending_balance_amount",
  "consolidated_total",
  "delivery_date",
  "estimated_delivery",
  "retirada_date",
  "retirada_time",
  "estimated_production_days",
  "observations",
  "customer_observations",
  "coupon_code",
  "roulette_prize",
  "remaining_payment_slug",
  "created_at",
  "updated_at"
FROM "public"."orders";
--> statement-breakpoint

-- =============================================================================
-- 3. PROTEÇÃO POR COLUNA EM products PARA ROLE ANON E GRANTS EM VIEWS
-- =============================================================================
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "app_security"."security_revoked_tokens" FROM anon;
    REVOKE ALL ON "app_security"."security_rate_limits" FROM anon;
    REVOKE SELECT ON "public"."products" FROM anon;
    GRANT SELECT (
      "id",
      "code",
      "company_id",
      "product_name",
      "slug",
      "description",
      "product_type_kind",
      "sale_mode",
      "is_wholesale_enabled",
      "wholesale_personalization_enabled",
      "wholesale_personalization_required",
      "wholesale_personalization_label",
      "wholesale_personalization_char_limit",
      "retail_price",
      "wholesale_price",
      "wholesale_min_qty",
      "wholesale_max_qty",
      "original_price",
      "current_price",
      "category_id",
      "subcategory_id",
      "product_type_id",
      "main_image",
      "hover_image",
      "gallery_images",
      "image_settings",
      "is_visible",
      "is_featured",
      "active_in_catalog",
      "is_exclusive",
      "is_last_units",
      "is_kit",
      "kit_type",
      "kit_discount_percentage",
      "stock",
      "production_time_days",
      "production_lead_time_tiers",
      "weight_grams",
      "dimensions_cm",
      "personalization_schema",
      "seo_title",
      "seo_description",
      "seo_keywords",
      "display_order",
      "created_at",
      "updated_at"
    ) ON "public"."products" TO anon;
    GRANT SELECT ON "public"."v_public_catalog_products" TO anon;
    GRANT SELECT ON "public"."v_public_institutional_settings" TO anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "app_security"."security_revoked_tokens" FROM authenticated;
    REVOKE ALL ON "app_security"."security_rate_limits" FROM authenticated;
    GRANT SELECT ON "public"."v_public_catalog_products" TO authenticated;
    GRANT SELECT ON "public"."v_public_institutional_settings" TO authenticated;
    GRANT SELECT ON "public"."v_customer_orders_safe" TO authenticated;
  END IF;
END $$;
--> statement-breakpoint

-- =============================================================================
-- 4. ATUALIZAÇÃO DE BUCKETS/POLÍTICAS SUPABASE STORAGE (PDF INSTITUCIONAL + QUARENTENA)
-- =============================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    UPDATE "storage"."buckets"
    SET "allowed_mime_types" = ARRAY['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
    WHERE "id" = 'public-media';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "lapallyra_public_media_read" ON "storage"."objects";
    DROP POLICY IF EXISTS "lapallyra_public_media_write" ON "storage"."objects";

    CREATE POLICY "lapallyra_public_media_read" ON "storage"."objects"
      FOR SELECT USING (
        bucket_id = 'public-media'
        AND COALESCE((storage.foldername(name))[1], '') <> 'pending'
      );

    CREATE POLICY "lapallyra_public_media_write" ON "storage"."objects"
      FOR ALL USING (
        bucket_id = 'public-media'
        AND ("app_security"."is_service_backend"() OR "app_security"."has_staff_permission"('media', 'update') OR "app_security"."current_admin_role"() = 'ADMINISTRADOR')
      )
      WITH CHECK (
        bucket_id = 'public-media'
        AND COALESCE((storage.foldername(name))[1], '') <> 'pending'
        AND ("app_security"."is_service_backend"() OR "app_security"."has_staff_permission"('media', 'create') OR "app_security"."current_admin_role"() = 'ADMINISTRADOR')
      );
  END IF;
END $$;
