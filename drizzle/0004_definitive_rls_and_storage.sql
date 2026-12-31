-- Etapa 05B: Políticas RLS definitivas em todas as 88 tabelas PostgreSQL + travas financeiras + buckets/políticas Supabase Storage.
-- Executável tanto no PostgreSQL/Supabase completo quanto em PGlite isolado.

-- =============================================================================
-- 1. SCHEMA DE SEGURANÇA E FUNÇÕES AUXILIARES (COMPATÍVEL SUPABASE JWT + PGLITE)
-- =============================================================================
CREATE SCHEMA IF NOT EXISTS "app_security";
--> statement-breakpoint
GRANT USAGE ON SCHEMA "app_security" TO PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."current_jwt_claims"()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  raw_claims text;
BEGIN
  raw_claims := NULLIF(BTRIM(current_setting('request.jwt.claims', true)), '');
  IF raw_claims IS NULL THEN
    RETURN '{}'::jsonb;
  END IF;
  RETURN raw_claims::jsonb;
EXCEPTION WHEN OTHERS THEN
  RETURN '{}'::jsonb;
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."current_jwt_role"()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT LOWER(BTRIM(COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF("app_security"."current_jwt_claims"()->>'role', ''),
    ''
  )));
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."current_auth_uid"()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT BTRIM(COALESCE(
    NULLIF(current_setting('request.jwt.claim.sub', true), ''),
    NULLIF("app_security"."current_jwt_claims"()->>'sub', ''),
    ''
  ));
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."current_auth_email"()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT LOWER(BTRIM(COALESCE(
    NULLIF(current_setting('request.jwt.claim.email', true), ''),
    NULLIF("app_security"."current_jwt_claims"()->>'email', ''),
    ''
  )));
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."is_service_backend"()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT (
    "app_security"."current_jwt_role"() = 'service_role'
    OR current_user = 'service_role'
    OR (
      current_setting('app.backend_service', true) = 'true'
      AND "app_security"."current_jwt_role"() NOT IN ('anon', 'authenticated')
    )
    OR (
      "app_security"."current_jwt_role"() NOT IN ('anon', 'authenticated')
      AND "app_security"."current_auth_uid"() = ''
      AND current_user = session_user
      AND EXISTS (
        SELECT 1
        FROM pg_roles r
        WHERE r.rolname = current_user
          AND (r.rolsuper = true OR r.rolbypassrls = true)
      )
    )
  );
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."linked_auth_uids"()
RETURNS SETOF text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, app_security, pg_temp
AS $$
  WITH current_id AS (
    SELECT "app_security"."current_auth_uid"() AS uid
  )
  SELECT uid FROM current_id WHERE uid <> ''
  UNION
  SELECT m.firebase_uid
  FROM "public"."legacy_identity_map" m, current_id c
  WHERE c.uid <> ''
    AND m.is_active = true
    AND (m.supabase_uid = c.uid OR m.firebase_uid = c.uid)
  UNION
  SELECT m.supabase_uid
  FROM "public"."legacy_identity_map" m, current_id c
  WHERE c.uid <> ''
    AND m.is_active = true
    AND m.supabase_uid IS NOT NULL
    AND (m.supabase_uid = c.uid OR m.firebase_uid = c.uid);
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."current_admin_role"()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, app_security, pg_temp
AS $$
DECLARE
  v_uid text;
  v_email text;
  v_jwt_role text;
  v_email_verified text;
  v_found_role text;
  v_found_active boolean;
BEGIN
  v_jwt_role := "app_security"."current_jwt_role"();
  IF v_jwt_role = 'anon' THEN
    RETURN NULL;
  END IF;

  v_uid := "app_security"."current_auth_uid"();
  v_email := "app_security"."current_auth_email"();
  v_email_verified := LOWER(COALESCE("app_security"."current_jwt_claims"()->>'email_verified', 'true'));

  IF v_uid = '' AND v_email = '' THEN
    RETURN NULL;
  END IF;

  -- Prioriza vínculo por UID / identidade legada
  IF v_uid <> '' THEN
    SELECT au.role, au.active
    INTO v_found_role, v_found_active
    FROM "public"."admin_users" au
    WHERE au.auth_uid IN (SELECT "app_security"."linked_auth_uids"())
       OR au.legacy_firebase_id IN (SELECT "app_security"."linked_auth_uids"())
    LIMIT 1;

    IF FOUND THEN
      IF v_found_active IS NOT TRUE THEN
        RETURN NULL;
      END IF;
      RETURN v_found_role;
    END IF;
  END IF;

  -- Fallback seguro por e-mail verificado do token
  IF v_email <> '' AND v_email_verified <> 'false' THEN
    SELECT au.role, au.active
    INTO v_found_role, v_found_active
    FROM "public"."admin_users" au
    WHERE LOWER(BTRIM(au.email)) = v_email
    LIMIT 1;

    IF FOUND THEN
      IF v_found_active IS NOT TRUE THEN
        RETURN NULL;
      END IF;
      RETURN v_found_role;
    END IF;

    -- Super admins históricos caso ainda não sincronizados em admin_users
    IF v_email IN ('juualleixo@gmail.com', 'lapallyra@gmail.com') THEN
      RETURN 'ADMINISTRADOR';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."has_staff_permission"(p_module text, p_action text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_role text;
BEGIN
  IF "app_security"."is_service_backend"() THEN
    RETURN true;
  END IF;

  v_role := "app_security"."current_admin_role"();
  IF v_role IS NULL THEN
    RETURN false;
  END IF;

  IF v_role = 'ADMINISTRADOR' THEN
    RETURN p_action IN ('read', 'create', 'update', 'soft_delete', 'financial');
  END IF;

  IF v_role = 'ATENDIMENTO' THEN
    IF p_action = 'read' THEN
      RETURN p_module IN (
        'dashboard', 'orders', 'customers', 'products', 'kits', 'addons',
        'collections', 'campaigns', 'promotional_campaigns', 'commemorative_dates',
        'coupons', 'gift_lists', 'prizes', 'feedbacks', 'deliveries',
        'trackable_links', 'media', 'notifications', 'storage'
      );
    ELSIF p_action = 'create' THEN
      RETURN p_module IN ('orders', 'customers', 'gift_lists', 'notifications', 'storage');
    ELSIF p_action = 'update' THEN
      RETURN p_module IN ('orders', 'customers', 'gift_lists', 'feedbacks', 'deliveries');
    END IF;
    RETURN false;
  END IF;

  IF v_role = 'PRODUCAO' THEN
    IF p_action = 'read' THEN
      RETURN p_module IN (
        'dashboard', 'orders', 'products', 'kits', 'addons', 'inventory',
        'components', 'purchases', 'production', 'efficiency', 'deliveries',
        'losses_reworks', 'media', 'storage'
      );
    ELSIF p_action = 'create' THEN
      RETURN p_module IN (
        'products', 'kits', 'addons', 'inventory', 'components', 'purchases',
        'production', 'losses_reworks', 'storage'
      );
    ELSIF p_action = 'update' THEN
      RETURN p_module IN (
        'orders', 'products', 'kits', 'addons', 'inventory', 'components',
        'purchases', 'production', 'deliveries', 'losses_reworks'
      );
    END IF;
    RETURN false;
  END IF;

  IF v_role = 'FINANCEIRO' THEN
    IF p_action = 'read' THEN
      RETURN p_module IN (
        'dashboard', 'orders', 'customers', 'products', 'inventory',
        'losses_reworks', 'finance', 'reports', 'audit'
      );
    ELSIF p_action = 'create' THEN
      RETURN p_module = 'finance';
    ELSIF p_action = 'update' THEN
      RETURN p_module IN ('customers', 'finance');
    ELSIF p_action = 'financial' THEN
      RETURN p_module IN ('orders', 'finance', 'reports');
    END IF;
    RETURN false;
  END IF;

  RETURN false;
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."is_active_staff"()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT ("app_security"."is_service_backend"() OR "app_security"."current_admin_role"() IS NOT NULL);
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."owns_customer"(p_customer_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, app_security, pg_temp
AS $$
  SELECT (
    p_customer_id IS NOT NULL
    AND "app_security"."current_auth_uid"() <> ''
    AND EXISTS (
      SELECT 1
      FROM "public"."customers" c
      WHERE c.id = p_customer_id
        AND LOWER(COALESCE(c.status, 'Ativo')) NOT IN ('excluido', 'deleted')
        AND c.auth_uid IS NOT NULL
        AND c.auth_uid IN (SELECT "app_security"."linked_auth_uids"())
    )
  );
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."owns_order"(p_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, app_security, pg_temp
AS $$
  SELECT (
    p_order_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM "public"."orders" o
      WHERE o.id = p_order_id
        AND "app_security"."owns_customer"(o.customer_id)
    )
  );
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."owns_cart"(p_cart_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, app_security, pg_temp
AS $$
  SELECT (
    p_cart_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM "public"."carts" ct
      WHERE ct.id = p_cart_id
        AND "app_security"."owns_customer"(ct.customer_id)
    )
  );
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."owns_gift_list"(p_gift_list_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, app_security, pg_temp
AS $$
  SELECT (
    p_gift_list_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM "public"."gift_lists" gl
      WHERE gl.id = p_gift_list_id
        AND "app_security"."owns_customer"(gl.owner_customer_id)
    )
  );
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."is_public_product"(p_product_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, app_security, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM "public"."products" p
    WHERE p.id = p_product_id
      AND p.active_in_catalog = true
      AND p.is_visible = true
  );
$$;
--> statement-breakpoint

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA "app_security" TO PUBLIC;
--> statement-breakpoint

-- =============================================================================
-- 2. TRIGGERS DE PROTEÇÃO DE INTEGRIDADE FINANCEIRA E ESCALAÇÃO DE PRIVILÉGIOS
-- =============================================================================
CREATE OR REPLACE FUNCTION "app_security"."protect_customer_server_fields"()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_security, pg_temp
AS $$
BEGIN
  IF "app_security"."is_service_backend"() OR "app_security"."current_admin_role"() = 'ADMINISTRADOR' THEN
    RETURN NEW;
  END IF;

  -- Equipe autorizada (ATENDIMENTO/FINANCEIRO) ou cliente titular não podem adulterar acumuladores financeiros calculados ou identidade
  IF NEW.total_spent IS DISTINCT FROM OLD.total_spent
     OR NEW.orders_count IS DISTINCT FROM OLD.orders_count
     OR NEW.pending_balance IS DISTINCT FROM OLD.pending_balance
     OR NEW.auth_uid IS DISTINCT FROM OLD.auth_uid
     OR NEW.legacy_firebase_id IS DISTINCT FROM OLD.legacy_firebase_id
     OR NEW.code IS DISTINCT FROM OLD.code
     OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.department_key IS DISTINCT FROM OLD.department_key THEN
    RAISE EXCEPTION 'Violação de segurança: campos financeiros ou identificadores de cliente são protegidos pelo backend.'
      USING ERRCODE = '42501';
  END IF;

  -- Cliente comum também não pode alterar CPF/CNPJ ou status comercial
  IF "app_security"."current_admin_role"() IS NULL THEN
    IF NEW.cpf_cnpj IS DISTINCT FROM OLD.cpf_cnpj
       OR NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'Violação de segurança: cliente não pode alterar CPF/CNPJ ou status comercial.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_protect_customer_server_fields" ON "public"."customers";
--> statement-breakpoint
CREATE TRIGGER "trg_protect_customer_server_fields"
  BEFORE UPDATE ON "public"."customers"
  FOR EACH ROW
  EXECUTE FUNCTION "app_security"."protect_customer_server_fields"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."protect_order_financial_fields"()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_security, pg_temp
AS $$
BEGIN
  IF "app_security"."is_service_backend"() OR "app_security"."has_staff_permission"('orders', 'financial') THEN
    RETURN NEW;
  END IF;

  IF NEW.subtotal IS DISTINCT FROM OLD.subtotal
     OR NEW.discount IS DISTINCT FROM OLD.discount
     OR NEW.shipping_cost IS DISTINCT FROM OLD.shipping_cost
     OR NEW.total IS DISTINCT FROM OLD.total
     OR NEW.paid_amount IS DISTINCT FROM OLD.paid_amount
     OR NEW.remaining_amount IS DISTINCT FROM OLD.remaining_amount
     OR NEW.pending_balance_amount IS DISTINCT FROM OLD.pending_balance_amount
     OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
    RAISE EXCEPTION 'Violação de segurança: valores financeiros ou titularidade do pedido exigem permissão financeira ou backend.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_protect_order_financial_fields" ON "public"."orders";
--> statement-breakpoint
CREATE TRIGGER "trg_protect_order_financial_fields"
  BEFORE UPDATE ON "public"."orders"
  FOR EACH ROW
  EXECUTE FUNCTION "app_security"."protect_order_financial_fields"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."protect_review_server_fields"()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_security, pg_temp
AS $$
BEGIN
  IF "app_security"."is_service_backend"() OR "app_security"."has_staff_permission"('feedbacks', 'update') THEN
    RETURN NEW;
  END IF;

  IF NEW.admin_reply IS DISTINCT FROM OLD.admin_reply
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.product_id IS DISTINCT FROM OLD.product_id
     OR NEW.auth_uid IS DISTINCT FROM OLD.auth_uid THEN
    RAISE EXCEPTION 'Violação de segurança: resposta administrativa ou vínculo de avaliação protegidos.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_protect_review_server_fields" ON "public"."reviews";
--> statement-breakpoint
CREATE TRIGGER "trg_protect_review_server_fields"
  BEFORE UPDATE ON "public"."reviews"
  FOR EACH ROW
  EXECUTE FUNCTION "app_security"."protect_review_server_fields"();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "app_security"."protect_admin_users_escalation"()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_security, pg_temp
AS $$
BEGIN
  IF "app_security"."is_service_backend"() OR "app_security"."current_admin_role"() = 'ADMINISTRADOR' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  RAISE EXCEPTION 'Violação de segurança: gestão de usuários administrativos restrita a ADMINISTRADOR ou backend.'
    USING ERRCODE = '42501';
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS "trg_protect_admin_users_escalation" ON "public"."admin_users";
--> statement-breakpoint
CREATE TRIGGER "trg_protect_admin_users_escalation"
  BEFORE INSERT OR UPDATE OR DELETE ON "public"."admin_users"
  FOR EACH ROW
  EXECUTE FUNCTION "app_security"."protect_admin_users_escalation"();
--> statement-breakpoint

-- =============================================================================
-- 3. LIMPEZA IDEMPOTENTE DE POLÍTICAS ANTERIORES EM TODAS AS 88 TABELAS
-- =============================================================================
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I;', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;
--> statement-breakpoint

-- Garante RLS ativo em todas as 88 tabelas
DO $$
DECLARE
  tbl text;
  all_tables text[] := ARRAY[
    'companies','legacy_firebase_mappings','customers','customer_contacts','customer_addresses',
    'customer_notes','customer_memories','product_categories','product_subcategories','product_types',
    'products','product_variation_groups','product_variation_options','product_variation_combinations',
    'product_wholesale_tiers','addons','product_available_addons','product_kit_items',
    'personalization_files','orders','order_versions','order_items','order_item_units',
    'order_item_personalizations','order_personalization_unit_links','carts','cart_items',
    'customer_favorites','reviews','feedbacks','gift_lists','gift_list_items','product_collections',
    'product_collection_items','campaigns','campaign_products','promotional_campaigns',
    'promotional_campaign_products','commemorative_dates','coupons','media_folders','media_files',
    'institutional_settings','measurement_units','unit_conversions','insumo_categories',
    'insumo_subcategories','suppliers','insumos','component_composition_items',
    'product_recipe_insumos','purchase_orders','purchase_order_items','stock_movements',
    'equipments','equipment_maintenances','product_equipments','order_equipment_usages',
    'production_batches','production_batch_orders','order_production_stages',
    'production_checklist_items','order_delivery_reschedules','production_losses_reworks',
    'finance_entries','order_payments','order_cost_snapshots','monthly_profit_history',
    'payment_settlements','payment_reconciliation_pending','legacy_identity_map','admin_users',
    'sku_counters','system_notifications','telegram_dedup','telegram_logs','trackable_links',
    'trackable_link_events','trackable_link_daily_uniques','audit_logs','operational_events',
    'appearance_status_settings','prizes','suggestions','checkout_funnel_logs',
    'customer_completion_tokens','pending_debt_review_alerts','pending_ownership_challenges'
  ];
BEGIN
  FOREACH tbl IN ARRAY all_tables LOOP
    EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY;', tbl);
  END LOOP;
END $$;
--> statement-breakpoint

-- =============================================================================
-- 4. TIER 1 — TABELAS PÚBLICAS (27 TABELAS)
-- =============================================================================

-- product_categories
CREATE POLICY "public_catalog_select_active" ON "public"."product_categories"
  FOR SELECT USING (active = true OR "app_security"."has_staff_permission"('products', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_products_write" ON "public"."product_categories"
  FOR ALL USING ("app_security"."has_staff_permission"('products', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('products', 'create') OR "app_security"."has_staff_permission"('products', 'update'));
--> statement-breakpoint

-- product_subcategories
CREATE POLICY "public_catalog_select_active" ON "public"."product_subcategories"
  FOR SELECT USING (active = true OR "app_security"."has_staff_permission"('products', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_products_write" ON "public"."product_subcategories"
  FOR ALL USING ("app_security"."has_staff_permission"('products', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('products', 'create') OR "app_security"."has_staff_permission"('products', 'update'));
--> statement-breakpoint

-- product_types
CREATE POLICY "public_catalog_select_active" ON "public"."product_types"
  FOR SELECT USING (active = true OR "app_security"."has_staff_permission"('products', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_products_write" ON "public"."product_types"
  FOR ALL USING ("app_security"."has_staff_permission"('products', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('products', 'create') OR "app_security"."has_staff_permission"('products', 'update'));
--> statement-breakpoint

-- products
CREATE POLICY "public_products_select_visible" ON "public"."products"
  FOR SELECT USING (
    (active_in_catalog = true AND is_visible = true)
    OR "app_security"."has_staff_permission"('products', 'read')
  );
--> statement-breakpoint
CREATE POLICY "staff_products_insert" ON "public"."products"
  FOR INSERT WITH CHECK ("app_security"."has_staff_permission"('products', 'create'));
--> statement-breakpoint
CREATE POLICY "staff_products_update" ON "public"."products"
  FOR UPDATE USING ("app_security"."has_staff_permission"('products', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('products', 'update'));
--> statement-breakpoint
CREATE POLICY "staff_products_delete" ON "public"."products"
  FOR DELETE USING ("app_security"."has_staff_permission"('products', 'soft_delete'));
--> statement-breakpoint

-- product_variation_groups
CREATE POLICY "public_child_visible_product_select" ON "public"."product_variation_groups"
  FOR SELECT USING ("app_security"."is_public_product"(product_id) OR "app_security"."has_staff_permission"('products', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_products_write" ON "public"."product_variation_groups"
  FOR ALL USING ("app_security"."has_staff_permission"('products', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('products', 'create') OR "app_security"."has_staff_permission"('products', 'update'));
--> statement-breakpoint

-- product_variation_options
CREATE POLICY "public_variation_options_select" ON "public"."product_variation_options"
  FOR SELECT USING (
    (active = true AND EXISTS (
      SELECT 1 FROM "public"."product_variation_groups" g
      WHERE g.id = group_id AND "app_security"."is_public_product"(g.product_id)
    ))
    OR "app_security"."has_staff_permission"('products', 'read')
  );
--> statement-breakpoint
CREATE POLICY "staff_products_write" ON "public"."product_variation_options"
  FOR ALL USING ("app_security"."has_staff_permission"('products', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('products', 'create') OR "app_security"."has_staff_permission"('products', 'update'));
--> statement-breakpoint

-- product_variation_combinations
CREATE POLICY "public_variation_combinations_select" ON "public"."product_variation_combinations"
  FOR SELECT USING (
    (active = true AND "app_security"."is_public_product"(product_id))
    OR "app_security"."has_staff_permission"('products', 'read')
  );
--> statement-breakpoint
CREATE POLICY "staff_products_write" ON "public"."product_variation_combinations"
  FOR ALL USING ("app_security"."has_staff_permission"('products', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('products', 'create') OR "app_security"."has_staff_permission"('products', 'update'));
--> statement-breakpoint

-- product_wholesale_tiers
CREATE POLICY "public_child_visible_product_select" ON "public"."product_wholesale_tiers"
  FOR SELECT USING ("app_security"."is_public_product"(product_id) OR "app_security"."has_staff_permission"('products', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_products_write" ON "public"."product_wholesale_tiers"
  FOR ALL USING ("app_security"."has_staff_permission"('products', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('products', 'create') OR "app_security"."has_staff_permission"('products', 'update'));
--> statement-breakpoint

-- addons
CREATE POLICY "public_catalog_select_active" ON "public"."addons"
  FOR SELECT USING (active = true OR "app_security"."has_staff_permission"('addons', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_addons_insert" ON "public"."addons"
  FOR INSERT WITH CHECK ("app_security"."has_staff_permission"('addons', 'create'));
--> statement-breakpoint
CREATE POLICY "staff_addons_update" ON "public"."addons"
  FOR UPDATE USING ("app_security"."has_staff_permission"('addons', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('addons', 'update'));
--> statement-breakpoint
CREATE POLICY "staff_addons_delete" ON "public"."addons"
  FOR DELETE USING ("app_security"."has_staff_permission"('addons', 'soft_delete'));
--> statement-breakpoint

-- product_available_addons
CREATE POLICY "public_available_addons_select" ON "public"."product_available_addons"
  FOR SELECT USING (
    ("app_security"."is_public_product"(product_id) AND EXISTS (
      SELECT 1 FROM "public"."addons" a WHERE a.id = addon_id AND a.active = true
    ))
    OR "app_security"."has_staff_permission"('products', 'read')
  );
--> statement-breakpoint
CREATE POLICY "staff_products_write" ON "public"."product_available_addons"
  FOR ALL USING ("app_security"."has_staff_permission"('products', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('products', 'create') OR "app_security"."has_staff_permission"('products', 'update'));
--> statement-breakpoint

-- product_kit_items
CREATE POLICY "public_kit_items_select" ON "public"."product_kit_items"
  FOR SELECT USING ("app_security"."is_public_product"(kit_product_id) OR "app_security"."has_staff_permission"('kits', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_kits_write" ON "public"."product_kit_items"
  FOR ALL USING ("app_security"."has_staff_permission"('kits', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('kits', 'create') OR "app_security"."has_staff_permission"('kits', 'update'));
--> statement-breakpoint

-- product_collections
CREATE POLICY "public_catalog_select_active" ON "public"."product_collections"
  FOR SELECT USING (active = true OR "app_security"."has_staff_permission"('collections', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_collections_write" ON "public"."product_collections"
  FOR ALL USING ("app_security"."has_staff_permission"('collections', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('collections', 'create') OR "app_security"."has_staff_permission"('collections', 'update'));
--> statement-breakpoint

-- product_collection_items
CREATE POLICY "public_collection_items_select" ON "public"."product_collection_items"
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM "public"."product_collections" c WHERE c.id = collection_id AND c.active = true)
    OR "app_security"."has_staff_permission"('collections', 'read')
  );
--> statement-breakpoint
CREATE POLICY "staff_collections_write" ON "public"."product_collection_items"
  FOR ALL USING ("app_security"."has_staff_permission"('collections', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('collections', 'create') OR "app_security"."has_staff_permission"('collections', 'update'));
--> statement-breakpoint

-- campaigns
CREATE POLICY "public_catalog_select_active" ON "public"."campaigns"
  FOR SELECT USING (active = true OR "app_security"."has_staff_permission"('campaigns', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_campaigns_write" ON "public"."campaigns"
  FOR ALL USING ("app_security"."has_staff_permission"('campaigns', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('campaigns', 'create') OR "app_security"."has_staff_permission"('campaigns', 'update'));
--> statement-breakpoint

-- campaign_products
CREATE POLICY "public_campaign_products_select" ON "public"."campaign_products"
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM "public"."campaigns" c WHERE c.id = campaign_id AND c.active = true)
    OR "app_security"."has_staff_permission"('campaigns', 'read')
  );
--> statement-breakpoint
CREATE POLICY "staff_campaigns_write" ON "public"."campaign_products"
  FOR ALL USING ("app_security"."has_staff_permission"('campaigns', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('campaigns', 'create') OR "app_security"."has_staff_permission"('campaigns', 'update'));
--> statement-breakpoint

-- promotional_campaigns
CREATE POLICY "public_catalog_select_active" ON "public"."promotional_campaigns"
  FOR SELECT USING (active = true OR "app_security"."has_staff_permission"('promotional_campaigns', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_promo_campaigns_write" ON "public"."promotional_campaigns"
  FOR ALL USING ("app_security"."has_staff_permission"('promotional_campaigns', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('promotional_campaigns', 'create') OR "app_security"."has_staff_permission"('promotional_campaigns', 'update'));
--> statement-breakpoint

-- promotional_campaign_products
CREATE POLICY "public_promo_campaign_products_select" ON "public"."promotional_campaign_products"
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM "public"."promotional_campaigns" c WHERE c.id = promotional_campaign_id AND c.active = true)
    OR "app_security"."has_staff_permission"('promotional_campaigns', 'read')
  );
--> statement-breakpoint
CREATE POLICY "staff_promo_campaigns_write" ON "public"."promotional_campaign_products"
  FOR ALL USING ("app_security"."has_staff_permission"('promotional_campaigns', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('promotional_campaigns', 'create') OR "app_security"."has_staff_permission"('promotional_campaigns', 'update'));
--> statement-breakpoint

-- commemorative_dates
CREATE POLICY "public_catalog_select_active" ON "public"."commemorative_dates"
  FOR SELECT USING (active = true OR "app_security"."has_staff_permission"('commemorative_dates', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_commemorative_dates_write" ON "public"."commemorative_dates"
  FOR ALL USING ("app_security"."has_staff_permission"('commemorative_dates', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('commemorative_dates', 'create') OR "app_security"."has_staff_permission"('commemorative_dates', 'update'));
--> statement-breakpoint

-- prizes
CREATE POLICY "public_catalog_select_active" ON "public"."prizes"
  FOR SELECT USING (active = true OR "app_security"."has_staff_permission"('prizes', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_prizes_write" ON "public"."prizes"
  FOR ALL USING ("app_security"."has_staff_permission"('prizes', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('prizes', 'create') OR "app_security"."has_staff_permission"('prizes', 'update'));
--> statement-breakpoint

-- feedbacks
CREATE POLICY "public_feedbacks_select_approved" ON "public"."feedbacks"
  FOR SELECT USING (status = 'approved' OR "app_security"."has_staff_permission"('feedbacks', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_feedbacks_write" ON "public"."feedbacks"
  FOR ALL USING ("app_security"."has_staff_permission"('feedbacks', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('feedbacks', 'create') OR "app_security"."has_staff_permission"('feedbacks', 'update'));
--> statement-breakpoint

-- reviews
CREATE POLICY "public_reviews_select" ON "public"."reviews"
  FOR SELECT USING (
    is_public = true
    OR auth_uid IN (SELECT "app_security"."linked_auth_uids"())
    OR "app_security"."has_staff_permission"('feedbacks', 'read')
  );
--> statement-breakpoint
CREATE POLICY "owner_or_staff_reviews_insert" ON "public"."reviews"
  FOR INSERT WITH CHECK (
    (
      "app_security"."current_auth_uid"() <> ''
      AND auth_uid IN (SELECT "app_security"."linked_auth_uids"())
      AND admin_reply IS NULL
      AND (customer_id IS NULL OR "app_security"."owns_customer"(customer_id))
    )
    OR "app_security"."has_staff_permission"('feedbacks', 'create')
  );
--> statement-breakpoint
CREATE POLICY "owner_or_staff_reviews_update" ON "public"."reviews"
  FOR UPDATE USING (
    auth_uid IN (SELECT "app_security"."linked_auth_uids"())
    OR "app_security"."has_staff_permission"('feedbacks', 'update')
  )
  WITH CHECK (
    auth_uid IN (SELECT "app_security"."linked_auth_uids"())
    OR "app_security"."has_staff_permission"('feedbacks', 'update')
  );
--> statement-breakpoint
CREATE POLICY "owner_or_staff_reviews_delete" ON "public"."reviews"
  FOR DELETE USING (
    auth_uid IN (SELECT "app_security"."linked_auth_uids"())
    OR "app_security"."has_staff_permission"('feedbacks', 'soft_delete')
  );
--> statement-breakpoint

-- media_folders
CREATE POLICY "public_media_folders_select" ON "public"."media_folders"
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM "public"."media_files" mf
      WHERE mf.folder_id = id AND mf.storage_bucket IN ('public-catalog', 'public-media')
    )
    OR "app_security"."has_staff_permission"('media', 'read')
  );
--> statement-breakpoint
CREATE POLICY "staff_media_write" ON "public"."media_folders"
  FOR ALL USING ("app_security"."has_staff_permission"('media', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('media', 'create') OR "app_security"."has_staff_permission"('media', 'update'));
--> statement-breakpoint

-- media_files
CREATE POLICY "public_media_files_select" ON "public"."media_files"
  FOR SELECT USING (
    storage_bucket IN ('public-catalog', 'public-media')
    OR "app_security"."has_staff_permission"('media', 'read')
  );
--> statement-breakpoint
CREATE POLICY "staff_media_write" ON "public"."media_files"
  FOR ALL USING ("app_security"."has_staff_permission"('media', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('media', 'create') OR "app_security"."has_staff_permission"('media', 'update'));
--> statement-breakpoint

-- institutional_settings
CREATE POLICY "public_institutional_settings_select" ON "public"."institutional_settings"
  FOR SELECT USING (
    setting_scope = 'public_settings'
    OR "app_security"."has_staff_permission"('settings', 'read')
  );
--> statement-breakpoint
CREATE POLICY "staff_settings_write" ON "public"."institutional_settings"
  FOR ALL USING ("app_security"."has_staff_permission"('settings', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('settings', 'create') OR "app_security"."has_staff_permission"('settings', 'update'));
--> statement-breakpoint

-- appearance_status_settings
CREATE POLICY "public_appearance_settings_select" ON "public"."appearance_status_settings"
  FOR SELECT USING (
    is_default = true
    OR ("app_security"."current_auth_email"() <> '' AND user_identity_key = 'user:' || "app_security"."current_auth_email"())
    OR "app_security"."has_staff_permission"('settings', 'read')
  );
--> statement-breakpoint
CREATE POLICY "owner_or_staff_appearance_write" ON "public"."appearance_status_settings"
  FOR ALL USING (
    ("app_security"."current_auth_email"() <> '' AND is_default = false AND user_identity_key = 'user:' || "app_security"."current_auth_email"())
    OR "app_security"."has_staff_permission"('settings', 'update')
  )
  WITH CHECK (
    ("app_security"."current_auth_email"() <> '' AND is_default = false AND user_identity_key = 'user:' || "app_security"."current_auth_email"())
    OR "app_security"."has_staff_permission"('settings', 'create')
    OR "app_security"."has_staff_permission"('settings', 'update')
  );
--> statement-breakpoint

-- measurement_units
CREATE POLICY "public_catalog_select_active" ON "public"."measurement_units"
  FOR SELECT USING (active = true OR "app_security"."has_staff_permission"('inventory', 'read'));
--> statement-breakpoint
CREATE POLICY "staff_inventory_write" ON "public"."measurement_units"
  FOR ALL USING ("app_security"."has_staff_permission"('inventory', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('inventory', 'create') OR "app_security"."has_staff_permission"('inventory', 'update'));
--> statement-breakpoint

-- unit_conversions
CREATE POLICY "public_unit_conversions_select" ON "public"."unit_conversions"
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM "public"."measurement_units" mu WHERE mu.code = from_unit AND mu.active = true)
    OR "app_security"."has_staff_permission"('inventory', 'read')
  );
--> statement-breakpoint
CREATE POLICY "staff_inventory_write" ON "public"."unit_conversions"
  FOR ALL USING ("app_security"."has_staff_permission"('inventory', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('inventory', 'create') OR "app_security"."has_staff_permission"('inventory', 'update'));
--> statement-breakpoint

-- =============================================================================
-- 5. TIER 2 — TABELAS PRIVADAS DO CLIENTE E DEPARTAMENTOS PJ (16 TABELAS)
-- =============================================================================

-- customers (isolamento estrito por id/auth_uid/department_key mesmo quando compartilham o mesmo CNPJ)
CREATE POLICY "customer_self_select" ON "public"."customers"
  FOR SELECT USING (
    "app_security"."owns_customer"(id)
    OR "app_security"."has_staff_permission"('customers', 'read')
  );
--> statement-breakpoint
CREATE POLICY "customer_self_update" ON "public"."customers"
  FOR UPDATE USING (
    "app_security"."owns_customer"(id)
    OR "app_security"."has_staff_permission"('customers', 'update')
  )
  WITH CHECK (
    "app_security"."owns_customer"(id)
    OR "app_security"."has_staff_permission"('customers', 'update')
  );
--> statement-breakpoint
CREATE POLICY "staff_customers_insert" ON "public"."customers"
  FOR INSERT WITH CHECK ("app_security"."has_staff_permission"('customers', 'create'));
--> statement-breakpoint
CREATE POLICY "staff_customers_delete" ON "public"."customers"
  FOR DELETE USING ("app_security"."has_staff_permission"('customers', 'soft_delete'));
--> statement-breakpoint

-- customer_contacts
CREATE POLICY "customer_contacts_select" ON "public"."customer_contacts"
  FOR SELECT USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'read'));
--> statement-breakpoint
CREATE POLICY "customer_contacts_insert" ON "public"."customer_contacts"
  FOR INSERT WITH CHECK ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'create'));
--> statement-breakpoint
CREATE POLICY "customer_contacts_update" ON "public"."customer_contacts"
  FOR UPDATE USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'update'))
  WITH CHECK ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'update'));
--> statement-breakpoint
CREATE POLICY "customer_contacts_delete" ON "public"."customer_contacts"
  FOR DELETE USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'soft_delete'));
--> statement-breakpoint

-- customer_addresses
CREATE POLICY "customer_addresses_select" ON "public"."customer_addresses"
  FOR SELECT USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'read'));
--> statement-breakpoint
CREATE POLICY "customer_addresses_insert" ON "public"."customer_addresses"
  FOR INSERT WITH CHECK ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'create'));
--> statement-breakpoint
CREATE POLICY "customer_addresses_update" ON "public"."customer_addresses"
  FOR UPDATE USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'update'))
  WITH CHECK ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'update'));
--> statement-breakpoint
CREATE POLICY "customer_addresses_delete" ON "public"."customer_addresses"
  FOR DELETE USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'soft_delete'));
--> statement-breakpoint

-- customer_memories
CREATE POLICY "customer_memories_select" ON "public"."customer_memories"
  FOR SELECT USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'read'));
--> statement-breakpoint
CREATE POLICY "customer_memories_insert" ON "public"."customer_memories"
  FOR INSERT WITH CHECK ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'create'));
--> statement-breakpoint
CREATE POLICY "customer_memories_update" ON "public"."customer_memories"
  FOR UPDATE USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'update'))
  WITH CHECK ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'update'));
--> statement-breakpoint
CREATE POLICY "customer_memories_delete" ON "public"."customer_memories"
  FOR DELETE USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'soft_delete'));
--> statement-breakpoint

-- carts
CREATE POLICY "carts_select" ON "public"."carts"
  FOR SELECT USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('orders', 'read'));
--> statement-breakpoint
CREATE POLICY "carts_insert" ON "public"."carts"
  FOR INSERT WITH CHECK ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('orders', 'create'));
--> statement-breakpoint
CREATE POLICY "carts_update" ON "public"."carts"
  FOR UPDATE USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('orders', 'update'))
  WITH CHECK ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('orders', 'update'));
--> statement-breakpoint
CREATE POLICY "carts_delete" ON "public"."carts"
  FOR DELETE USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('orders', 'soft_delete'));
--> statement-breakpoint

-- cart_items
CREATE POLICY "cart_items_select" ON "public"."cart_items"
  FOR SELECT USING ("app_security"."owns_cart"(cart_id) OR "app_security"."has_staff_permission"('orders', 'read'));
--> statement-breakpoint
CREATE POLICY "cart_items_insert" ON "public"."cart_items"
  FOR INSERT WITH CHECK ("app_security"."owns_cart"(cart_id) OR "app_security"."has_staff_permission"('orders', 'create'));
--> statement-breakpoint
CREATE POLICY "cart_items_update" ON "public"."cart_items"
  FOR UPDATE USING ("app_security"."owns_cart"(cart_id) OR "app_security"."has_staff_permission"('orders', 'update'))
  WITH CHECK ("app_security"."owns_cart"(cart_id) OR "app_security"."has_staff_permission"('orders', 'update'));
--> statement-breakpoint
CREATE POLICY "cart_items_delete" ON "public"."cart_items"
  FOR DELETE USING ("app_security"."owns_cart"(cart_id) OR "app_security"."has_staff_permission"('orders', 'soft_delete'));
--> statement-breakpoint

-- customer_favorites
CREATE POLICY "customer_favorites_select" ON "public"."customer_favorites"
  FOR SELECT USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'read'));
--> statement-breakpoint
CREATE POLICY "customer_favorites_insert" ON "public"."customer_favorites"
  FOR INSERT WITH CHECK ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'create'));
--> statement-breakpoint
CREATE POLICY "customer_favorites_delete" ON "public"."customer_favorites"
  FOR DELETE USING ("app_security"."owns_customer"(customer_id) OR "app_security"."has_staff_permission"('customers', 'soft_delete'));
--> statement-breakpoint

-- orders (leitura restrita ao titular + staff RBAC; escrita apenas staff/backend; trava financeira no trigger)
CREATE POLICY "orders_select" ON "public"."orders"
  FOR SELECT USING (
    "app_security"."owns_customer"(customer_id)
    OR "app_security"."has_staff_permission"('orders', 'read')
  );
--> statement-breakpoint
CREATE POLICY "orders_insert" ON "public"."orders"
  FOR INSERT WITH CHECK ("app_security"."has_staff_permission"('orders', 'create'));
--> statement-breakpoint
CREATE POLICY "orders_update" ON "public"."orders"
  FOR UPDATE USING (
    "app_security"."has_staff_permission"('orders', 'update')
    OR "app_security"."has_staff_permission"('orders', 'financial')
  )
  WITH CHECK (
    "app_security"."has_staff_permission"('orders', 'update')
    OR "app_security"."has_staff_permission"('orders', 'financial')
  );
--> statement-breakpoint
CREATE POLICY "orders_delete" ON "public"."orders"
  FOR DELETE USING ("app_security"."has_staff_permission"('orders', 'soft_delete'));
--> statement-breakpoint

-- order_versions
CREATE POLICY "order_versions_select" ON "public"."order_versions"
  FOR SELECT USING ("app_security"."owns_order"(order_id) OR "app_security"."has_staff_permission"('orders', 'read'));
--> statement-breakpoint
CREATE POLICY "order_versions_write" ON "public"."order_versions"
  FOR ALL USING ("app_security"."has_staff_permission"('orders', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('orders', 'create') OR "app_security"."has_staff_permission"('orders', 'update'));
--> statement-breakpoint

-- order_items
CREATE POLICY "order_items_select" ON "public"."order_items"
  FOR SELECT USING ("app_security"."owns_order"(order_id) OR "app_security"."has_staff_permission"('orders', 'read'));
--> statement-breakpoint
CREATE POLICY "order_items_write" ON "public"."order_items"
  FOR ALL USING ("app_security"."has_staff_permission"('orders', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('orders', 'create') OR "app_security"."has_staff_permission"('orders', 'update'));
--> statement-breakpoint

-- order_item_units
CREATE POLICY "order_item_units_select" ON "public"."order_item_units"
  FOR SELECT USING (
    "app_security"."owns_order"(order_id)
    OR "app_security"."has_staff_permission"('orders', 'read')
    OR "app_security"."has_staff_permission"('production', 'read')
  );
--> statement-breakpoint
CREATE POLICY "order_item_units_write" ON "public"."order_item_units"
  FOR ALL USING (
    "app_security"."has_staff_permission"('orders', 'update')
    OR "app_security"."has_staff_permission"('production', 'update')
  )
  WITH CHECK (
    "app_security"."has_staff_permission"('orders', 'create')
    OR "app_security"."has_staff_permission"('orders', 'update')
    OR "app_security"."has_staff_permission"('production', 'update')
  );
--> statement-breakpoint

-- order_item_personalizations
CREATE POLICY "order_item_pers_select" ON "public"."order_item_personalizations"
  FOR SELECT USING ("app_security"."owns_order"(order_id) OR "app_security"."has_staff_permission"('orders', 'read'));
--> statement-breakpoint
CREATE POLICY "order_item_pers_write" ON "public"."order_item_personalizations"
  FOR ALL USING ("app_security"."has_staff_permission"('orders', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('orders', 'create') OR "app_security"."has_staff_permission"('orders', 'update'));
--> statement-breakpoint

-- order_personalization_unit_links
CREATE POLICY "order_pers_unit_links_select" ON "public"."order_personalization_unit_links"
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM "public"."order_item_personalizations" oip
      WHERE oip.id = personalization_id AND "app_security"."owns_order"(oip.order_id)
    )
    OR "app_security"."has_staff_permission"('orders', 'read')
  );
--> statement-breakpoint
CREATE POLICY "order_pers_unit_links_write" ON "public"."order_personalization_unit_links"
  FOR ALL USING ("app_security"."has_staff_permission"('orders', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('orders', 'create') OR "app_security"."has_staff_permission"('orders', 'update'));
--> statement-breakpoint

-- personalization_files
CREATE POLICY "personalization_files_select" ON "public"."personalization_files"
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM "public"."order_item_personalizations" oip
      WHERE oip.file_id = id AND "app_security"."owns_order"(oip.order_id)
    )
    OR "app_security"."has_staff_permission"('orders', 'read')
  );
--> statement-breakpoint
CREATE POLICY "personalization_files_backend_write" ON "public"."personalization_files"
  FOR ALL USING ("app_security"."is_service_backend"())
  WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint

-- gift_lists
CREATE POLICY "gift_lists_select" ON "public"."gift_lists"
  FOR SELECT USING ("app_security"."owns_customer"(owner_customer_id) OR "app_security"."has_staff_permission"('gift_lists', 'read'));
--> statement-breakpoint
CREATE POLICY "gift_lists_insert" ON "public"."gift_lists"
  FOR INSERT WITH CHECK ("app_security"."owns_customer"(owner_customer_id) OR "app_security"."has_staff_permission"('gift_lists', 'create'));
--> statement-breakpoint
CREATE POLICY "gift_lists_update" ON "public"."gift_lists"
  FOR UPDATE USING ("app_security"."owns_customer"(owner_customer_id) OR "app_security"."has_staff_permission"('gift_lists', 'update'))
  WITH CHECK ("app_security"."owns_customer"(owner_customer_id) OR "app_security"."has_staff_permission"('gift_lists', 'update'));
--> statement-breakpoint
CREATE POLICY "gift_lists_delete" ON "public"."gift_lists"
  FOR DELETE USING ("app_security"."owns_customer"(owner_customer_id) OR "app_security"."has_staff_permission"('gift_lists', 'soft_delete'));
--> statement-breakpoint

-- gift_list_items
CREATE POLICY "gift_list_items_select" ON "public"."gift_list_items"
  FOR SELECT USING ("app_security"."owns_gift_list"(gift_list_id) OR "app_security"."has_staff_permission"('gift_lists', 'read'));
--> statement-breakpoint
CREATE POLICY "gift_list_items_insert" ON "public"."gift_list_items"
  FOR INSERT WITH CHECK ("app_security"."owns_gift_list"(gift_list_id) OR "app_security"."has_staff_permission"('gift_lists', 'create'));
--> statement-breakpoint
CREATE POLICY "gift_list_items_update" ON "public"."gift_list_items"
  FOR UPDATE USING ("app_security"."owns_gift_list"(gift_list_id) OR "app_security"."has_staff_permission"('gift_lists', 'update'))
  WITH CHECK ("app_security"."owns_gift_list"(gift_list_id) OR "app_security"."has_staff_permission"('gift_lists', 'update'));
--> statement-breakpoint
CREATE POLICY "gift_list_items_delete" ON "public"."gift_list_items"
  FOR DELETE USING ("app_security"."owns_gift_list"(gift_list_id) OR "app_security"."has_staff_permission"('gift_lists', 'soft_delete'));
--> statement-breakpoint

-- =============================================================================
-- 6. TIER 3 — TABELAS ADMINISTRATIVAS RBAC (31 TABELAS)
-- =============================================================================

-- companies (leitura equipe ativa; escrita ADMINISTRADOR/backend)
CREATE POLICY "companies_staff_read" ON "public"."companies"
  FOR SELECT USING ("app_security"."is_active_staff"());
--> statement-breakpoint
CREATE POLICY "companies_admin_write" ON "public"."companies"
  FOR ALL USING ("app_security"."is_service_backend"() OR "app_security"."current_admin_role"() = 'ADMINISTRADOR')
  WITH CHECK ("app_security"."is_service_backend"() OR "app_security"."current_admin_role"() = 'ADMINISTRADOR');
--> statement-breakpoint

-- customer_notes (internas comerciais — somente equipe customers)
CREATE POLICY "customer_notes_staff_read" ON "public"."customer_notes"
  FOR SELECT USING ("app_security"."has_staff_permission"('customers', 'read'));
--> statement-breakpoint
CREATE POLICY "customer_notes_staff_insert" ON "public"."customer_notes"
  FOR INSERT WITH CHECK ("app_security"."has_staff_permission"('customers', 'create'));
--> statement-breakpoint
CREATE POLICY "customer_notes_staff_update" ON "public"."customer_notes"
  FOR UPDATE USING ("app_security"."has_staff_permission"('customers', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('customers', 'update'));
--> statement-breakpoint
CREATE POLICY "customer_notes_staff_delete" ON "public"."customer_notes"
  FOR DELETE USING ("app_security"."has_staff_permission"('customers', 'soft_delete'));
--> statement-breakpoint

-- coupons
CREATE POLICY "coupons_staff_read" ON "public"."coupons"
  FOR SELECT USING ("app_security"."has_staff_permission"('coupons', 'read'));
--> statement-breakpoint
CREATE POLICY "coupons_staff_write" ON "public"."coupons"
  FOR ALL USING ("app_security"."has_staff_permission"('coupons', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('coupons', 'create') OR "app_security"."has_staff_permission"('coupons', 'update'));
--> statement-breakpoint

-- insumo_categories
CREATE POLICY "insumo_categories_staff_read" ON "public"."insumo_categories"
  FOR SELECT USING ("app_security"."has_staff_permission"('inventory', 'read'));
--> statement-breakpoint
CREATE POLICY "insumo_categories_staff_write" ON "public"."insumo_categories"
  FOR ALL USING ("app_security"."has_staff_permission"('inventory', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('inventory', 'create') OR "app_security"."has_staff_permission"('inventory', 'update'));
--> statement-breakpoint

-- insumo_subcategories
CREATE POLICY "insumo_subcategories_staff_read" ON "public"."insumo_subcategories"
  FOR SELECT USING ("app_security"."has_staff_permission"('inventory', 'read'));
--> statement-breakpoint
CREATE POLICY "insumo_subcategories_staff_write" ON "public"."insumo_subcategories"
  FOR ALL USING ("app_security"."has_staff_permission"('inventory', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('inventory', 'create') OR "app_security"."has_staff_permission"('inventory', 'update'));
--> statement-breakpoint

-- suppliers
CREATE POLICY "suppliers_staff_read" ON "public"."suppliers"
  FOR SELECT USING ("app_security"."has_staff_permission"('purchases', 'read') OR "app_security"."has_staff_permission"('inventory', 'read'));
--> statement-breakpoint
CREATE POLICY "suppliers_staff_write" ON "public"."suppliers"
  FOR ALL USING ("app_security"."has_staff_permission"('purchases', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('purchases', 'create') OR "app_security"."has_staff_permission"('purchases', 'update'));
--> statement-breakpoint

-- insumos
CREATE POLICY "insumos_staff_read" ON "public"."insumos"
  FOR SELECT USING ("app_security"."has_staff_permission"('inventory', 'read') OR "app_security"."has_staff_permission"('components', 'read'));
--> statement-breakpoint
CREATE POLICY "insumos_staff_insert" ON "public"."insumos"
  FOR INSERT WITH CHECK ("app_security"."has_staff_permission"('inventory', 'create') OR "app_security"."has_staff_permission"('components', 'create'));
--> statement-breakpoint
CREATE POLICY "insumos_staff_update" ON "public"."insumos"
  FOR UPDATE USING ("app_security"."has_staff_permission"('inventory', 'update') OR "app_security"."has_staff_permission"('components', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('inventory', 'update') OR "app_security"."has_staff_permission"('components', 'update'));
--> statement-breakpoint
CREATE POLICY "insumos_staff_delete" ON "public"."insumos"
  FOR DELETE USING ("app_security"."has_staff_permission"('inventory', 'soft_delete'));
--> statement-breakpoint

-- component_composition_items
CREATE POLICY "component_comp_staff_read" ON "public"."component_composition_items"
  FOR SELECT USING ("app_security"."has_staff_permission"('components', 'read') OR "app_security"."has_staff_permission"('inventory', 'read'));
--> statement-breakpoint
CREATE POLICY "component_comp_staff_write" ON "public"."component_composition_items"
  FOR ALL USING ("app_security"."has_staff_permission"('components', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('components', 'create') OR "app_security"."has_staff_permission"('components', 'update'));
--> statement-breakpoint

-- product_recipe_insumos
CREATE POLICY "product_recipe_staff_read" ON "public"."product_recipe_insumos"
  FOR SELECT USING ("app_security"."has_staff_permission"('products', 'read') OR "app_security"."has_staff_permission"('inventory', 'read'));
--> statement-breakpoint
CREATE POLICY "product_recipe_staff_write" ON "public"."product_recipe_insumos"
  FOR ALL USING ("app_security"."has_staff_permission"('products', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('products', 'create') OR "app_security"."has_staff_permission"('products', 'update'));
--> statement-breakpoint

-- purchase_orders
CREATE POLICY "purchase_orders_staff_read" ON "public"."purchase_orders"
  FOR SELECT USING ("app_security"."has_staff_permission"('purchases', 'read'));
--> statement-breakpoint
CREATE POLICY "purchase_orders_staff_write" ON "public"."purchase_orders"
  FOR ALL USING ("app_security"."has_staff_permission"('purchases', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('purchases', 'create') OR "app_security"."has_staff_permission"('purchases', 'update'));
--> statement-breakpoint

-- purchase_order_items
CREATE POLICY "purchase_order_items_staff_read" ON "public"."purchase_order_items"
  FOR SELECT USING ("app_security"."has_staff_permission"('purchases', 'read'));
--> statement-breakpoint
CREATE POLICY "purchase_order_items_staff_write" ON "public"."purchase_order_items"
  FOR ALL USING ("app_security"."has_staff_permission"('purchases', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('purchases', 'create') OR "app_security"."has_staff_permission"('purchases', 'update'));
--> statement-breakpoint

-- stock_movements
CREATE POLICY "stock_movements_staff_read" ON "public"."stock_movements"
  FOR SELECT USING ("app_security"."has_staff_permission"('inventory', 'read'));
--> statement-breakpoint
CREATE POLICY "stock_movements_staff_insert" ON "public"."stock_movements"
  FOR INSERT WITH CHECK ("app_security"."has_staff_permission"('inventory', 'create'));
--> statement-breakpoint
CREATE POLICY "stock_movements_staff_update" ON "public"."stock_movements"
  FOR UPDATE USING ("app_security"."has_staff_permission"('inventory', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('inventory', 'update'));
--> statement-breakpoint
CREATE POLICY "stock_movements_staff_delete" ON "public"."stock_movements"
  FOR DELETE USING ("app_security"."has_staff_permission"('inventory', 'soft_delete'));
--> statement-breakpoint

-- equipments
CREATE POLICY "equipments_staff_read" ON "public"."equipments"
  FOR SELECT USING ("app_security"."has_staff_permission"('inventory', 'read') OR "app_security"."has_staff_permission"('production', 'read'));
--> statement-breakpoint
CREATE POLICY "equipments_staff_write" ON "public"."equipments"
  FOR ALL USING ("app_security"."has_staff_permission"('inventory', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('inventory', 'create') OR "app_security"."has_staff_permission"('inventory', 'update'));
--> statement-breakpoint

-- equipment_maintenances
CREATE POLICY "equipment_maintenances_staff_read" ON "public"."equipment_maintenances"
  FOR SELECT USING ("app_security"."has_staff_permission"('inventory', 'read') OR "app_security"."has_staff_permission"('production', 'read'));
--> statement-breakpoint
CREATE POLICY "equipment_maintenances_staff_write" ON "public"."equipment_maintenances"
  FOR ALL USING ("app_security"."has_staff_permission"('inventory', 'update') OR "app_security"."has_staff_permission"('production', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('inventory', 'create') OR "app_security"."has_staff_permission"('production', 'update'));
--> statement-breakpoint

-- product_equipments
CREATE POLICY "product_equipments_staff_read" ON "public"."product_equipments"
  FOR SELECT USING ("app_security"."has_staff_permission"('products', 'read') OR "app_security"."has_staff_permission"('production', 'read'));
--> statement-breakpoint
CREATE POLICY "product_equipments_staff_write" ON "public"."product_equipments"
  FOR ALL USING ("app_security"."has_staff_permission"('products', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('products', 'create') OR "app_security"."has_staff_permission"('products', 'update'));
--> statement-breakpoint

-- order_equipment_usages
CREATE POLICY "order_equipment_usages_staff_read" ON "public"."order_equipment_usages"
  FOR SELECT USING ("app_security"."has_staff_permission"('production', 'read') OR "app_security"."has_staff_permission"('efficiency', 'read'));
--> statement-breakpoint
CREATE POLICY "order_equipment_usages_staff_write" ON "public"."order_equipment_usages"
  FOR ALL USING ("app_security"."has_staff_permission"('production', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('production', 'create') OR "app_security"."has_staff_permission"('production', 'update'));
--> statement-breakpoint

-- production_batches
CREATE POLICY "production_batches_staff_read" ON "public"."production_batches"
  FOR SELECT USING ("app_security"."has_staff_permission"('production', 'read'));
--> statement-breakpoint
CREATE POLICY "production_batches_staff_insert" ON "public"."production_batches"
  FOR INSERT WITH CHECK ("app_security"."has_staff_permission"('production', 'create'));
--> statement-breakpoint
CREATE POLICY "production_batches_staff_update" ON "public"."production_batches"
  FOR UPDATE USING ("app_security"."has_staff_permission"('production', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('production', 'update'));
--> statement-breakpoint
CREATE POLICY "production_batches_staff_delete" ON "public"."production_batches"
  FOR DELETE USING ("app_security"."has_staff_permission"('production', 'soft_delete'));
--> statement-breakpoint

-- production_batch_orders
CREATE POLICY "production_batch_orders_staff_read" ON "public"."production_batch_orders"
  FOR SELECT USING ("app_security"."has_staff_permission"('production', 'read'));
--> statement-breakpoint
CREATE POLICY "production_batch_orders_staff_write" ON "public"."production_batch_orders"
  FOR ALL USING ("app_security"."has_staff_permission"('production', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('production', 'create') OR "app_security"."has_staff_permission"('production', 'update'));
--> statement-breakpoint

-- order_production_stages
CREATE POLICY "order_production_stages_staff_read" ON "public"."order_production_stages"
  FOR SELECT USING ("app_security"."has_staff_permission"('production', 'read') OR "app_security"."has_staff_permission"('orders', 'read'));
--> statement-breakpoint
CREATE POLICY "order_production_stages_staff_write" ON "public"."order_production_stages"
  FOR ALL USING ("app_security"."has_staff_permission"('production', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('production', 'create') OR "app_security"."has_staff_permission"('production', 'update'));
--> statement-breakpoint

-- production_checklist_items
CREATE POLICY "production_checklist_staff_read" ON "public"."production_checklist_items"
  FOR SELECT USING ("app_security"."has_staff_permission"('production', 'read') OR "app_security"."has_staff_permission"('orders', 'read'));
--> statement-breakpoint
CREATE POLICY "production_checklist_staff_write" ON "public"."production_checklist_items"
  FOR ALL USING ("app_security"."has_staff_permission"('production', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('production', 'create') OR "app_security"."has_staff_permission"('production', 'update'));
--> statement-breakpoint

-- order_delivery_reschedules
CREATE POLICY "delivery_reschedules_staff_read" ON "public"."order_delivery_reschedules"
  FOR SELECT USING ("app_security"."has_staff_permission"('deliveries', 'read') OR "app_security"."has_staff_permission"('orders', 'read'));
--> statement-breakpoint
CREATE POLICY "delivery_reschedules_staff_write" ON "public"."order_delivery_reschedules"
  FOR ALL USING ("app_security"."has_staff_permission"('deliveries', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('deliveries', 'create') OR "app_security"."has_staff_permission"('deliveries', 'update'));
--> statement-breakpoint

-- production_losses_reworks
CREATE POLICY "losses_reworks_staff_read" ON "public"."production_losses_reworks"
  FOR SELECT USING ("app_security"."has_staff_permission"('losses_reworks', 'read'));
--> statement-breakpoint
CREATE POLICY "losses_reworks_staff_insert" ON "public"."production_losses_reworks"
  FOR INSERT WITH CHECK ("app_security"."has_staff_permission"('losses_reworks', 'create'));
--> statement-breakpoint
CREATE POLICY "losses_reworks_staff_update" ON "public"."production_losses_reworks"
  FOR UPDATE USING ("app_security"."has_staff_permission"('losses_reworks', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('losses_reworks', 'update'));
--> statement-breakpoint
CREATE POLICY "losses_reworks_staff_delete" ON "public"."production_losses_reworks"
  FOR DELETE USING ("app_security"."has_staff_permission"('losses_reworks', 'soft_delete'));
--> statement-breakpoint

-- finance_entries (restrito estritamente a FINANCEIRO e ADMINISTRADOR)
CREATE POLICY "finance_entries_staff_read" ON "public"."finance_entries"
  FOR SELECT USING ("app_security"."has_staff_permission"('finance', 'read'));
--> statement-breakpoint
CREATE POLICY "finance_entries_staff_insert" ON "public"."finance_entries"
  FOR INSERT WITH CHECK ("app_security"."has_staff_permission"('finance', 'create'));
--> statement-breakpoint
CREATE POLICY "finance_entries_staff_update" ON "public"."finance_entries"
  FOR UPDATE USING ("app_security"."has_staff_permission"('finance', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('finance', 'update'));
--> statement-breakpoint
CREATE POLICY "finance_entries_staff_delete" ON "public"."finance_entries"
  FOR DELETE USING ("app_security"."has_staff_permission"('finance', 'soft_delete'));
--> statement-breakpoint

-- order_cost_snapshots
CREATE POLICY "order_cost_snapshots_read" ON "public"."order_cost_snapshots"
  FOR SELECT USING ("app_security"."has_staff_permission"('finance', 'read') OR "app_security"."has_staff_permission"('reports', 'read'));
--> statement-breakpoint
CREATE POLICY "order_cost_snapshots_write" ON "public"."order_cost_snapshots"
  FOR ALL USING ("app_security"."has_staff_permission"('finance', 'financial'))
  WITH CHECK ("app_security"."has_staff_permission"('finance', 'financial'));
--> statement-breakpoint

-- monthly_profit_history
CREATE POLICY "monthly_profit_history_read" ON "public"."monthly_profit_history"
  FOR SELECT USING ("app_security"."has_staff_permission"('finance', 'read') OR "app_security"."has_staff_permission"('reports', 'read'));
--> statement-breakpoint
CREATE POLICY "monthly_profit_history_backend_write" ON "public"."monthly_profit_history"
  FOR ALL USING ("app_security"."is_service_backend"())
  WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint

-- admin_users (auto-leitura para sessão ativa; gestão apenas ADMINISTRADOR ou backend)
CREATE POLICY "admin_users_read" ON "public"."admin_users"
  FOR SELECT USING (
    "app_security"."has_staff_permission"('users', 'read')
    OR auth_uid IN (SELECT "app_security"."linked_auth_uids"())
    OR legacy_firebase_id IN (SELECT "app_security"."linked_auth_uids"())
    OR ("app_security"."current_auth_email"() <> '' AND LOWER(BTRIM(email)) = "app_security"."current_auth_email"() AND "app_security"."current_jwt_role"() <> 'anon')
  );
--> statement-breakpoint
CREATE POLICY "admin_users_manage" ON "public"."admin_users"
  FOR ALL USING ("app_security"."has_staff_permission"('users', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('users', 'create') OR "app_security"."has_staff_permission"('users', 'update'));
--> statement-breakpoint

-- system_notifications
CREATE POLICY "system_notifications_staff_read" ON "public"."system_notifications"
  FOR SELECT USING ("app_security"."has_staff_permission"('notifications', 'read'));
--> statement-breakpoint
CREATE POLICY "system_notifications_staff_write" ON "public"."system_notifications"
  FOR ALL USING ("app_security"."has_staff_permission"('notifications', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('notifications', 'create') OR "app_security"."has_staff_permission"('notifications', 'update'));
--> statement-breakpoint

-- trackable_links
CREATE POLICY "trackable_links_staff_read" ON "public"."trackable_links"
  FOR SELECT USING ("app_security"."has_staff_permission"('trackable_links', 'read'));
--> statement-breakpoint
CREATE POLICY "trackable_links_staff_write" ON "public"."trackable_links"
  FOR ALL USING ("app_security"."has_staff_permission"('trackable_links', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('trackable_links', 'create') OR "app_security"."has_staff_permission"('trackable_links', 'update'));
--> statement-breakpoint

-- operational_events
CREATE POLICY "operational_events_staff_read" ON "public"."operational_events"
  FOR SELECT USING ("app_security"."has_staff_permission"('audit', 'read') OR "app_security"."has_staff_permission"('orders', 'read'));
--> statement-breakpoint
CREATE POLICY "operational_events_backend_write" ON "public"."operational_events"
  FOR ALL USING ("app_security"."is_service_backend"())
  WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint

-- suggestions
CREATE POLICY "suggestions_staff_read" ON "public"."suggestions"
  FOR SELECT USING ("app_security"."has_staff_permission"('notifications', 'read'));
--> statement-breakpoint
CREATE POLICY "suggestions_controlled_insert" ON "public"."suggestions"
  FOR INSERT WITH CHECK ("app_security"."is_service_backend"() OR "app_security"."current_auth_uid"() <> '');
--> statement-breakpoint
CREATE POLICY "suggestions_staff_manage" ON "public"."suggestions"
  FOR UPDATE USING ("app_security"."has_staff_permission"('notifications', 'update'))
  WITH CHECK ("app_security"."has_staff_permission"('notifications', 'update'));
--> statement-breakpoint

-- pending_debt_review_alerts
CREATE POLICY "pending_debt_alerts_finance_read" ON "public"."pending_debt_review_alerts"
  FOR SELECT USING ("app_security"."has_staff_permission"('finance', 'read'));
--> statement-breakpoint
CREATE POLICY "pending_debt_alerts_finance_update" ON "public"."pending_debt_review_alerts"
  FOR UPDATE USING ("app_security"."has_staff_permission"('finance', 'financial'))
  WITH CHECK ("app_security"."has_staff_permission"('finance', 'financial'));
--> statement-breakpoint
CREATE POLICY "pending_debt_alerts_backend_insert" ON "public"."pending_debt_review_alerts"
  FOR INSERT WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint

-- =============================================================================
-- 7. TIER 4 — TABELAS EXCLUSIVAS DO BACKEND (14 TABELAS — SERVICE ROLE ONLY)
-- =============================================================================
CREATE POLICY "backend_service_role_only" ON "public"."legacy_firebase_mappings"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."order_payments"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."payment_settlements"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."payment_reconciliation_pending"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."legacy_identity_map"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."sku_counters"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."telegram_dedup"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."telegram_logs"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."trackable_link_events"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."trackable_link_daily_uniques"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."audit_logs"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."checkout_funnel_logs"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."customer_completion_tokens"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint
CREATE POLICY "backend_service_role_only" ON "public"."pending_ownership_challenges"
  FOR ALL USING ("app_security"."is_service_backend"()) WITH CHECK ("app_security"."is_service_backend"());
--> statement-breakpoint

-- =============================================================================
-- 8. CONFIGURAÇÃO DOS 4 BUCKETS E POLÍTICAS DE OBJETOS NO SUPABASE STORAGE
-- =============================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO "storage"."buckets" ("id", "name", "public", "file_size_limit", "allowed_mime_types")
    VALUES
      ('public-catalog', 'public-catalog', true, 10485760, ARRAY['image/png', 'image/jpeg', 'image/webp']),
      ('public-media', 'public-media', true, 10485760, ARRAY['image/png', 'image/jpeg', 'image/webp']),
      ('private-personalization', 'private-personalization', false, 26214400, ARRAY['image/png', 'image/jpeg', 'image/webp']),
      ('private-documents', 'private-documents', false, 26214400, ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])
    ON CONFLICT ("id") DO UPDATE SET
      "public" = EXCLUDED."public",
      "file_size_limit" = EXCLUDED."file_size_limit",
      "allowed_mime_types" = EXCLUDED."allowed_mime_types";
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "lapallyra_public_catalog_read" ON "storage"."objects";
    DROP POLICY IF EXISTS "lapallyra_public_media_read" ON "storage"."objects";
    DROP POLICY IF EXISTS "lapallyra_public_catalog_write" ON "storage"."objects";
    DROP POLICY IF EXISTS "lapallyra_public_media_write" ON "storage"."objects";
    DROP POLICY IF EXISTS "lapallyra_private_personalization_read" ON "storage"."objects";
    DROP POLICY IF EXISTS "lapallyra_private_personalization_write" ON "storage"."objects";
    DROP POLICY IF EXISTS "lapallyra_private_documents_read" ON "storage"."objects";
    DROP POLICY IF EXISTS "lapallyra_private_documents_write" ON "storage"."objects";

    -- Leitura pública apenas para buckets comerciais autorizados
    CREATE POLICY "lapallyra_public_catalog_read" ON "storage"."objects"
      FOR SELECT USING (bucket_id = 'public-catalog');

    CREATE POLICY "lapallyra_public_media_read" ON "storage"."objects"
      FOR SELECT USING (bucket_id = 'public-media');

    -- Escrita pública/catálogo restrita a equipe autorizada ou backend
    CREATE POLICY "lapallyra_public_catalog_write" ON "storage"."objects"
      FOR ALL USING (
        bucket_id = 'public-catalog'
        AND ("app_security"."has_staff_permission"('products', 'update') OR "app_security"."has_staff_permission"('storage', 'create'))
      )
      WITH CHECK (
        bucket_id = 'public-catalog'
        AND ("app_security"."has_staff_permission"('products', 'create') OR "app_security"."has_staff_permission"('storage', 'create'))
      );

    CREATE POLICY "lapallyra_public_media_write" ON "storage"."objects"
      FOR ALL USING (
        bucket_id = 'public-media'
        AND ("app_security"."has_staff_permission"('media', 'update') OR "app_security"."current_admin_role"() = 'ADMINISTRADOR')
      )
      WITH CHECK (
        bucket_id = 'public-media'
        AND ("app_security"."has_staff_permission"('media', 'create') OR "app_security"."current_admin_role"() = 'ADMINISTRADOR')
      );

    -- Artes de personalização: leitura/escrita apenas titular ou equipe orders/production ou backend
    CREATE POLICY "lapallyra_private_personalization_read" ON "storage"."objects"
      FOR SELECT USING (
        bucket_id = 'private-personalization'
        AND (
          "app_security"."has_staff_permission"('orders', 'read')
          OR "app_security"."has_staff_permission"('production', 'read')
          OR (
            "app_security"."current_auth_uid"() <> ''
            AND (storage.foldername(name))[1] = 'customers'
            AND (storage.foldername(name))[2] IN (SELECT "app_security"."linked_auth_uids"())
          )
        )
      );

    CREATE POLICY "lapallyra_private_personalization_write" ON "storage"."objects"
      FOR ALL USING (
        bucket_id = 'private-personalization'
        AND (
          "app_security"."is_service_backend"()
          OR "app_security"."has_staff_permission"('orders', 'update')
        )
      )
      WITH CHECK (
        bucket_id = 'private-personalization'
        AND (
          "app_security"."is_service_backend"()
          OR "app_security"."has_staff_permission"('orders', 'create')
          OR (
            "app_security"."current_auth_uid"() <> ''
            AND (storage.foldername(name))[1] = 'customers'
            AND (storage.foldername(name))[2] IN (SELECT "app_security"."linked_auth_uids"())
          )
        )
      );

    -- Documentos e comprovantes: estritamente privado (financeiro/admin/backend ou pasta do próprio titular)
    CREATE POLICY "lapallyra_private_documents_read" ON "storage"."objects"
      FOR SELECT USING (
        bucket_id = 'private-documents'
        AND (
          "app_security"."has_staff_permission"('finance', 'read')
          OR "app_security"."current_admin_role"() = 'ADMINISTRADOR'
          OR (
            "app_security"."current_auth_uid"() <> ''
            AND (storage.foldername(name))[1] = 'customers'
            AND (storage.foldername(name))[2] IN (SELECT "app_security"."linked_auth_uids"())
          )
        )
      );

    CREATE POLICY "lapallyra_private_documents_write" ON "storage"."objects"
      FOR ALL USING (
        bucket_id = 'private-documents'
        AND (
          "app_security"."is_service_backend"()
          OR "app_security"."has_staff_permission"('finance', 'financial')
          OR "app_security"."current_admin_role"() = 'ADMINISTRADOR'
        )
      )
      WITH CHECK (
        bucket_id = 'private-documents'
        AND (
          "app_security"."is_service_backend"()
          OR "app_security"."has_staff_permission"('finance', 'financial')
          OR "app_security"."current_admin_role"() = 'ADMINISTRADOR'
        )
      );
  END IF;
END $$;
