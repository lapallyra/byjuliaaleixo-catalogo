CREATE TABLE "admin_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"auth_uid" text,
	"identity_map_id" uuid,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"role" text DEFAULT 'ATENDIMENTO' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_users_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "admin_users_auth_uid_unique" UNIQUE("auth_uid"),
	CONSTRAINT "admin_users_email_unique" UNIQUE("email"),
	CONSTRAINT "admin_users_role_chk" CHECK ("admin_users"."role" IN ('ADMINISTRADOR', 'ATENDIMENTO', 'PRODUCAO', 'FINANCEIRO'))
);
--> statement-breakpoint
CREATE TABLE "appearance_status_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"user_identity_key" text,
	"setting_key" text NOT NULL,
	"admin_theme" text DEFAULT 'clean' NOT NULL,
	"color_palette" jsonb NOT NULL,
	"priority_rules" jsonb NOT NULL,
	"status_configs" jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "appear_status_theme_chk" CHECK ("appearance_status_settings"."admin_theme" IN ('clean', 'dark'))
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"correlation_id" text NOT NULL,
	"company_id" text,
	"actor_uid" text NOT NULL,
	"actor_email" text NOT NULL,
	"actor_name" text,
	"actor_role" text NOT NULL,
	"module" text NOT NULL,
	"action" text NOT NULL,
	"resource_id" text NOT NULL,
	"resource_name" text NOT NULL,
	"old_data" jsonb,
	"new_data" jsonb,
	"origin" text DEFAULT 'API' NOT NULL,
	"details" jsonb,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_logs_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "checkout_funnel_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"session_id_hash" text,
	"step" text NOT NULL,
	"status" text DEFAULT 'ok' NOT NULL,
	"payload" jsonb,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checkout_funnel_logs_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "component_composition_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"parent_component_id" uuid NOT NULL,
	"child_insumo_id" uuid NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"unit" text DEFAULT 'unid' NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comp_comp_no_self_chk" CHECK ("component_composition_items"."parent_component_id" <> "component_composition_items"."child_insumo_id"),
	CONSTRAINT "comp_comp_qty_chk" CHECK ("component_composition_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "customer_completion_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"token_hash" text NOT NULL,
	"customer_id" uuid,
	"order_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_completion_tokens_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "customer_completion_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "equipment_maintenances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_record_id" text,
	"equipment_id" uuid NOT NULL,
	"maintenance_type" text DEFAULT 'preventiva' NOT NULL,
	"maintenance_date" text NOT NULL,
	"usage_at_maintenance" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"cost" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"performed_by" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "equip_maint_cost_chk" CHECK ("equipment_maintenances"."cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "equipments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"code" text NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"name" text NOT NULL,
	"brand" text DEFAULT '' NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"category_id" uuid,
	"subcategory_id" uuid,
	"legacy_category" text DEFAULT '' NOT NULL,
	"legacy_subcategory" text,
	"acquisition_value" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"residual_value" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"acquisition_date" text DEFAULT '' NOT NULL,
	"estimated_useful_life" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"usage_unit" text DEFAULT 'minutos' NOT NULL,
	"wear_rate_per_unit" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"accumulated_usage" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"maintenance_estimated_cost" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"maintenance_interval" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"maintenance_rate_per_unit" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"last_maintenance_at" text,
	"last_maintenance_usage" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"next_maintenance_at" text,
	"next_maintenance_usage" numeric(18, 6),
	"status" text DEFAULT 'disponivel' NOT NULL,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "equipments_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "equipments_usage_unit_chk" CHECK ("equipments"."usage_unit" IN ('minutos', 'horas', 'impressoes', 'cortes', 'operacoes')),
	CONSTRAINT "equipments_status_chk" CHECK ("equipments"."status" IN ('disponivel', 'em_manutencao', 'inoperante')),
	CONSTRAINT "equipments_acq_chk" CHECK ("equipments"."acquisition_value" >= 0),
	CONSTRAINT "equipments_usage_chk" CHECK ("equipments"."accumulated_usage" >= 0)
);
--> statement-breakpoint
CREATE TABLE "finance_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"order_id" uuid,
	"purchase_order_id" uuid,
	"entry_type" text NOT NULL,
	"category" text NOT NULL,
	"description" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"discount_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"paid_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"entry_date" text NOT NULL,
	"due_date" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"payment_method" text,
	"marketplace" text,
	"marketplace_tax" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"is_reconciled" boolean DEFAULT false NOT NULL,
	"idempotency_key" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_entries_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "finance_entries_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "finance_entries_type_chk" CHECK ("finance_entries"."entry_type" IN ('revenue', 'expense', 'receivable', 'discount', 'refund')),
	CONSTRAINT "finance_entries_status_chk" CHECK ("finance_entries"."status" IN ('paid', 'pending', 'partial', 'cancelled')),
	CONSTRAINT "finance_entries_amount_chk" CHECK ("finance_entries"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "insumo_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"scope" text DEFAULT 'insumo' NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insumo_categories_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "insumo_cat_scope_chk" CHECK ("insumo_categories"."scope" IN ('insumo', 'componente', 'equipamento'))
);
--> statement-breakpoint
CREATE TABLE "insumo_subcategories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"category_id" uuid NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"scope" text DEFAULT 'insumo' NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insumo_subcategories_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "insumos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"code" text NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"name" text NOT NULL,
	"classification" text DEFAULT 'insumo' NOT NULL,
	"is_manufactured" boolean DEFAULT false NOT NULL,
	"production_mode" text DEFAULT 'estoque' NOT NULL,
	"recipe_yield" numeric(18, 6) DEFAULT '1.000000' NOT NULL,
	"computed_recipe_total_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"category_id" uuid,
	"subcategory_id" uuid,
	"legacy_category" text DEFAULT '' NOT NULL,
	"legacy_subcategory" text DEFAULT '' NOT NULL,
	"supplier_id" uuid,
	"supplier_name" text,
	"brand" text,
	"unit" text DEFAULT 'unid' NOT NULL,
	"purchase_package_type" text,
	"packages_purchased" numeric(18, 6),
	"quantity_per_package" numeric(18, 6),
	"package_content_unit" text,
	"total_purchase_value" numeric(12, 2),
	"total_consumed_units_acquired" numeric(18, 6),
	"uses_yield_pricing" boolean DEFAULT false NOT NULL,
	"yield_quantity" numeric(18, 6),
	"quantity" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"reserved_quantity" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"min_quantity" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"critical_limit" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"unit_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"cost_price" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"unit_value" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"available_as_addon" boolean DEFAULT false NOT NULL,
	"addon_sale_price" numeric(12, 2),
	"location" text,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insumos_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "insumos_classification_chk" CHECK ("insumos"."classification" IN ('insumo', 'componente', 'variacao')),
	CONSTRAINT "insumos_prod_mode_chk" CHECK ("insumos"."production_mode" IN ('estoque', 'sob_encomenda')),
	CONSTRAINT "insumos_unit_cost_chk" CHECK ("insumos"."unit_cost" >= 0),
	CONSTRAINT "insumos_recipe_yield_chk" CHECK ("insumos"."recipe_yield" > 0)
);
--> statement-breakpoint
CREATE TABLE "legacy_identity_map" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"firebase_uid" text NOT NULL,
	"supabase_uid" text,
	"source_email" text NOT NULL,
	"role" text DEFAULT 'CUSTOMER' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "legacy_identity_map_firebase_uid_unique" UNIQUE("firebase_uid"),
	CONSTRAINT "legacy_identity_map_supabase_uid_unique" UNIQUE("supabase_uid")
);
--> statement-breakpoint
CREATE TABLE "measurement_units" (
	"code" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"short_label" text NOT NULL,
	"dimension" text NOT NULL,
	"base_unit_code" text NOT NULL,
	"to_base_factor" numeric(18, 6) DEFAULT '1.000000' NOT NULL,
	"is_primary" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "measurement_units_dim_chk" CHECK ("measurement_units"."dimension" IN ('length', 'volume', 'mass', 'count', 'equipment_usage')),
	CONSTRAINT "measurement_units_factor_chk" CHECK ("measurement_units"."to_base_factor" > 0)
);
--> statement-breakpoint
CREATE TABLE "monthly_profit_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"year_month" text NOT NULL,
	"total_revenue" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"total_expenses" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"total_losses" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"net_profit" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"orders_count" integer DEFAULT 0 NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monthly_profit_history_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "operational_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"event_type" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"order_id" uuid,
	"payload" jsonb,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operational_events_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "order_cost_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"estimated_insumos_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"estimated_components_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"estimated_equipment_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"estimated_labor_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"estimated_overhead_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"estimated_total_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"actual_insumos_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"actual_components_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"actual_equipment_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"actual_labor_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"losses_reworks_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"actual_total_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"gross_revenue" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"discounts_total" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"marketplace_taxes_total" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"net_revenue" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"estimated_profit" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"realized_profit" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"profit_margin_percent" numeric(8, 2) DEFAULT '0.00' NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_delivery_reschedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_entry_id" text,
	"order_id" uuid NOT NULL,
	"previous_date" text NOT NULL,
	"new_date" text NOT NULL,
	"previous_priority" text,
	"new_priority" text,
	"reason" text NOT NULL,
	"changed_by" text NOT NULL,
	"changed_by_email" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_equipment_usages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"equipment_id" uuid NOT NULL,
	"usage_unit" text DEFAULT 'minutos' NOT NULL,
	"estimated_quantity" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"actual_quantity" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"applied_quantity" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"wear_rate_snapshot" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"maintenance_rate_snapshot" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"total_cost_snapshot" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"idempotency_key" text,
	"notes" text,
	"applied_at" timestamp with time zone,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_equipment_usages_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "order_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_payment_id" text,
	"order_id" uuid NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"payment_phase" text DEFAULT 'full' NOT NULL,
	"payment_method" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"discount_applied" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"fee_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"status" text DEFAULT 'paid' NOT NULL,
	"payment_date" text NOT NULL,
	"mp_payment_id" text,
	"idempotency_key" text,
	"description" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_payments_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "order_payments_amount_chk" CHECK ("order_payments"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "order_production_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"batch_id" uuid,
	"stage" text NOT NULL,
	"label" text NOT NULL,
	"assignee_name" text,
	"responsible_user_id" text,
	"event_date" text,
	"event_time" text,
	"notes" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_reconciliation_pending" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reconciliation_key" text NOT NULL,
	"mp_payment_id" text NOT NULL,
	"order_id" uuid NOT NULL,
	"order_code" text NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"status" text DEFAULT 'pending_review' NOT NULL,
	"divergence_type" text NOT NULL,
	"amount_paid" numeric(12, 2) NOT NULL,
	"expected_amount" numeric(12, 2) NOT NULL,
	"difference" numeric(12, 2) NOT NULL,
	"currency_id" text DEFAULT 'BRL' NOT NULL,
	"collector_id" text,
	"expected_collector_id" text,
	"preference_id" text,
	"payment_method_id" text,
	"reason" text NOT NULL,
	"source_channel" text DEFAULT 'Webhook' NOT NULL,
	"resolved_by" text,
	"resolution_notes" text,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_reconciliation_pending_reconciliation_key_unique" UNIQUE("reconciliation_key"),
	CONSTRAINT "payment_reconciliation_pending_mp_payment_id_unique" UNIQUE("mp_payment_id"),
	CONSTRAINT "payment_reconcil_status_chk" CHECK ("payment_reconciliation_pending"."status" IN ('pending_review', 'resolved', 'dismissed'))
);
--> statement-breakpoint
CREATE TABLE "payment_settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"settlement_key" text NOT NULL,
	"mp_payment_id" text NOT NULL,
	"order_id" uuid NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"payment_phase" text DEFAULT 'full' NOT NULL,
	"status" text NOT NULL,
	"code" text,
	"amount" numeric(12, 2) NOT NULL,
	"expected_amount" numeric(12, 2) NOT NULL,
	"currency_id" text DEFAULT 'BRL' NOT NULL,
	"collector_id" text,
	"source_channel" text DEFAULT 'Webhook' NOT NULL,
	"settled_pending_orders" jsonb,
	"reason" text,
	"settled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_settlements_settlement_key_unique" UNIQUE("settlement_key"),
	CONSTRAINT "payment_settlements_mp_payment_id_unique" UNIQUE("mp_payment_id"),
	CONSTRAINT "payment_settlements_amount_chk" CHECK ("payment_settlements"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "pending_debt_review_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"status" text DEFAULT 'pending_review' NOT NULL,
	"checkout_order_id" uuid,
	"checkout_order_code" text,
	"checkout_customer_name" text NOT NULL,
	"checkout_customer_cpf_cnpj" text NOT NULL,
	"checkout_customer_phone" text NOT NULL,
	"matched_customer_id" uuid,
	"matched_customer_name" text NOT NULL,
	"matched_customer_phone" text,
	"matched_by" text NOT NULL,
	"reason" text NOT NULL,
	"pending_orders" jsonb NOT NULL,
	"pending_total_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"review_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pending_debt_review_alerts_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "pending_debt_alerts_st_chk" CHECK ("pending_debt_review_alerts"."status" IN ('pending_review', 'resolved', 'dismissed'))
);
--> statement-breakpoint
CREATE TABLE "pending_ownership_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"customer_id" uuid,
	"channel" text NOT NULL,
	"code_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts_count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pending_ownership_challenges_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "prizes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"weight" integer DEFAULT 1 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prizes_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "product_equipments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"equipment_id" uuid NOT NULL,
	"usage_quantity" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"usage_unit" text DEFAULT 'minutos' NOT NULL,
	"usage_mode" text DEFAULT 'per_unit' NOT NULL,
	"batch_size" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_equipments_mode_chk" CHECK ("product_equipments"."usage_mode" IN ('per_unit', 'per_batch')),
	CONSTRAINT "product_equipments_batch_chk" CHECK ("product_equipments"."batch_size" >= 1)
);
--> statement-breakpoint
CREATE TABLE "product_recipe_insumos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"insumo_id" uuid NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"unit" text DEFAULT 'unid' NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prod_recipe_qty_chk" CHECK ("product_recipe_insumos"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "production_batch_orders" (
	"batch_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prod_batch_orders_pk" PRIMARY KEY("batch_id","order_id")
);
--> statement-breakpoint
CREATE TABLE "production_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"code" text NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"status" text DEFAULT 'aberto' NOT NULL,
	"total_quantity" integer DEFAULT 0 NOT NULL,
	"estimated_production_time_min" integer,
	"consolidated_insumos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "production_batches_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "production_batches_code_unique" UNIQUE("code"),
	CONSTRAINT "prod_batches_status_chk" CHECK ("production_batches"."status" IN ('aberto', 'em_producao', 'em_separacao', 'concluido'))
);
--> statement-breakpoint
CREATE TABLE "production_checklist_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"order_id" uuid,
	"order_item_unit_id" uuid,
	"title" text NOT NULL,
	"category" text DEFAULT 'producao' NOT NULL,
	"completed" boolean DEFAULT false NOT NULL,
	"completed_by" text,
	"completed_at" timestamp with time zone,
	"reopened_by" text,
	"reopened_at" timestamp with time zone,
	"due_date" text,
	"priority" text DEFAULT 'normal' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "production_checklist_items_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "production_losses_reworks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"order_id" uuid NOT NULL,
	"order_item_id" uuid,
	"order_item_unit_id" uuid,
	"record_kind" text NOT NULL,
	"insumo_id" uuid,
	"equipment_id" uuid,
	"stock_movement_id" uuid,
	"quantity" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"unit" text DEFAULT 'unid' NOT NULL,
	"additional_minutes" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"unit_cost_snapshot" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"total_cost" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"monetary_impact" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"reason" text NOT NULL,
	"responsible_name" text NOT NULL,
	"responsible_user_id" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"idempotency_key" text NOT NULL,
	"is_accounted" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "production_losses_reworks_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "prod_losses_kind_chk" CHECK ("production_losses_reworks"."record_kind" IN ('material_loss', 'component_loss', 'additional_time', 'equipment_usage', 'rework', 'machine_damage')),
	CONSTRAINT "prod_losses_qty_chk" CHECK ("production_losses_reworks"."quantity" >= 0),
	CONSTRAINT "prod_losses_cost_chk" CHECK ("production_losses_reworks"."total_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"insumo_id" uuid,
	"name_snapshot" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"unit" text DEFAULT 'unid' NOT NULL,
	"unit_price" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"total_price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"package_type" text,
	"packages_purchased" numeric(18, 6),
	"quantity_per_package" numeric(18, 6),
	CONSTRAINT "purchase_order_items_qty_chk" CHECK ("purchase_order_items"."quantity" > 0),
	CONSTRAINT "purchase_order_items_total_chk" CHECK ("purchase_order_items"."total_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"code" text NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"supplier_id" uuid,
	"supplier_name" text NOT NULL,
	"total_value" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"notes" text,
	"order_date" timestamp with time zone DEFAULT now() NOT NULL,
	"delivery_date" timestamp with time zone,
	"received_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_orders_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "purchase_orders_status_chk" CHECK ("purchase_orders"."status" IN ('pendente', 'comprado', 'recebido', 'cancelado')),
	CONSTRAINT "purchase_orders_total_chk" CHECK ("purchase_orders"."total_value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sku_counters" (
	"prefix" text PRIMARY KEY NOT NULL,
	"last_sequence" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sku_counters_seq_chk" CHECK ("sku_counters"."last_sequence" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"legacy_collection" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"insumo_id" uuid NOT NULL,
	"order_id" uuid,
	"purchase_order_id" uuid,
	"type" text NOT NULL,
	"movement_category" text DEFAULT 'ajuste' NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"previous_quantity" numeric(18, 6) NOT NULL,
	"new_quantity" numeric(18, 6) NOT NULL,
	"unit" text DEFAULT 'unid' NOT NULL,
	"unit_cost_snapshot" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"total_cost_snapshot" numeric(18, 6) DEFAULT '0.000000' NOT NULL,
	"origin" text,
	"description" text,
	"reason" text,
	"idempotency_key" text,
	"recovered" boolean DEFAULT false NOT NULL,
	"actor_user_id" text DEFAULT 'system' NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "stock_movements_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "stock_movements_type_chk" CHECK ("stock_movements"."type" IN ('entrada', 'saida', 'ajuste')),
	CONSTRAINT "stock_movements_cat_chk" CHECK ("stock_movements"."movement_category" IN ('entrada', 'saida', 'ajuste', 'reserva', 'liberacao_reserva', 'consumo', 'recuperacao', 'perda'))
);
--> statement-breakpoint
CREATE TABLE "suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"message" text NOT NULL,
	"read" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suggestions_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"name" text NOT NULL,
	"contact_name" text,
	"phone" text DEFAULT '' NOT NULL,
	"email" text,
	"cnpj" text,
	"address" text,
	"rating" numeric(3, 2),
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "system_notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"telegram_enabled" boolean DEFAULT false NOT NULL,
	"notify_new_order" boolean DEFAULT true NOT NULL,
	"notify_payment_confirmed" boolean DEFAULT true NOT NULL,
	"notify_order_canceled" boolean DEFAULT true NOT NULL,
	"notify_order_completed" boolean DEFAULT true NOT NULL,
	"notify_low_stock" boolean DEFAULT true NOT NULL,
	"notify_new_client" boolean DEFAULT true NOT NULL,
	"last_test_ok" boolean,
	"last_test_at" timestamp with time zone,
	"last_test_error" text,
	"last_test_step" text,
	"bot_username" text,
	"chat_title" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "system_notifications_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "telegram_dedup" (
	"dedup_key" text PRIMARY KEY NOT NULL,
	"event_type" text NOT NULL,
	"order_id" uuid,
	"status" text DEFAULT 'sending' NOT NULL,
	"locked_until" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "telegram_dedup_status_chk" CHECK ("telegram_dedup"."status" IN ('sending', 'sent', 'error'))
);
--> statement-breakpoint
CREATE TABLE "telegram_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"event_type" text NOT NULL,
	"order_id" uuid,
	"dedup_key" text,
	"message" text NOT NULL,
	"status" text NOT NULL,
	"http_status" integer,
	"error_code" text,
	"error_details" text,
	"source" text,
	"telegram_message_id" integer,
	"attempt_count" integer DEFAULT 1 NOT NULL,
	"resent_at" timestamp with time zone,
	"last_resend_status" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "telegram_logs_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "trackable_link_daily_uniques" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"link_id" uuid NOT NULL,
	"visit_date" text NOT NULL,
	"visitor_daily_hash" text NOT NULL,
	"hits_count" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trackable_link_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"link_id" uuid NOT NULL,
	"code" text NOT NULL,
	"accessed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"device_type" text DEFAULT 'unknown' NOT NULL,
	"os" text DEFAULT 'Desconhecido' NOT NULL,
	"browser" text DEFAULT 'Desconhecido' NOT NULL,
	"referrer_domain" text,
	"geo" jsonb,
	"visitor_daily_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trackable_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"code" text NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"name" text NOT NULL,
	"destination_url" text NOT NULL,
	"campaign" text,
	"channel_hint" text,
	"active" boolean DEFAULT true NOT NULL,
	"total_clicks" integer DEFAULT 0 NOT NULL,
	"unique_visitors_estimate" integer DEFAULT 0 NOT NULL,
	"last_accessed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trackable_links_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "trackable_links_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "unit_conversions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"from_unit" text NOT NULL,
	"to_unit" text NOT NULL,
	"factor" numeric(18, 6) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_conversions_factor_chk" CHECK ("unit_conversions"."factor" > 0)
);
--> statement-breakpoint
ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_identity_map_id_legacy_identity_map_id_fk" FOREIGN KEY ("identity_map_id") REFERENCES "public"."legacy_identity_map"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appearance_status_settings" ADD CONSTRAINT "appearance_status_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkout_funnel_logs" ADD CONSTRAINT "checkout_funnel_logs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "component_composition_items" ADD CONSTRAINT "component_composition_items_unit_measurement_units_code_fk" FOREIGN KEY ("unit") REFERENCES "public"."measurement_units"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "component_composition_items" ADD CONSTRAINT "comp_comp_parent_fk" FOREIGN KEY ("parent_component_id") REFERENCES "public"."insumos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "component_composition_items" ADD CONSTRAINT "comp_comp_child_fk" FOREIGN KEY ("child_insumo_id") REFERENCES "public"."insumos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_completion_tokens" ADD CONSTRAINT "customer_completion_tokens_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_completion_tokens" ADD CONSTRAINT "customer_completion_tokens_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipment_maintenances" ADD CONSTRAINT "equipment_maintenances_equipment_id_equipments_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipments" ADD CONSTRAINT "equipments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipments" ADD CONSTRAINT "equipments_category_id_insumo_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."insumo_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "equipments" ADD CONSTRAINT "equipments_subcategory_id_insumo_subcategories_id_fk" FOREIGN KEY ("subcategory_id") REFERENCES "public"."insumo_subcategories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insumo_categories" ADD CONSTRAINT "insumo_categories_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insumo_subcategories" ADD CONSTRAINT "insumo_subcategories_category_id_insumo_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."insumo_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insumo_subcategories" ADD CONSTRAINT "insumo_subcategories_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insumos" ADD CONSTRAINT "insumos_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insumos" ADD CONSTRAINT "insumos_category_id_insumo_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."insumo_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insumos" ADD CONSTRAINT "insumos_subcategory_id_insumo_subcategories_id_fk" FOREIGN KEY ("subcategory_id") REFERENCES "public"."insumo_subcategories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insumos" ADD CONSTRAINT "insumos_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insumos" ADD CONSTRAINT "insumos_unit_measurement_units_code_fk" FOREIGN KEY ("unit") REFERENCES "public"."measurement_units"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insumos" ADD CONSTRAINT "insumos_package_content_unit_measurement_units_code_fk" FOREIGN KEY ("package_content_unit") REFERENCES "public"."measurement_units"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monthly_profit_history" ADD CONSTRAINT "monthly_profit_history_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational_events" ADD CONSTRAINT "operational_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational_events" ADD CONSTRAINT "operational_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_cost_snapshots" ADD CONSTRAINT "order_cost_snapshots_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_cost_snapshots" ADD CONSTRAINT "order_cost_snapshots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_delivery_reschedules" ADD CONSTRAINT "order_delivery_reschedules_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_equipment_usages" ADD CONSTRAINT "order_equipment_usages_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_equipment_usages" ADD CONSTRAINT "order_equipment_usages_equipment_id_equipments_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_payments" ADD CONSTRAINT "order_payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_payments" ADD CONSTRAINT "order_payments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_production_stages" ADD CONSTRAINT "order_production_stages_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_production_stages" ADD CONSTRAINT "order_production_stages_batch_id_production_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."production_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reconciliation_pending" ADD CONSTRAINT "payment_reconciliation_pending_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reconciliation_pending" ADD CONSTRAINT "payment_reconciliation_pending_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_settlements" ADD CONSTRAINT "payment_settlements_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_settlements" ADD CONSTRAINT "payment_settlements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_debt_review_alerts" ADD CONSTRAINT "pending_debt_review_alerts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_debt_review_alerts" ADD CONSTRAINT "pending_debt_review_alerts_checkout_order_id_orders_id_fk" FOREIGN KEY ("checkout_order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_debt_review_alerts" ADD CONSTRAINT "pending_debt_review_alerts_matched_customer_id_customers_id_fk" FOREIGN KEY ("matched_customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_ownership_challenges" ADD CONSTRAINT "pending_ownership_challenges_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_ownership_challenges" ADD CONSTRAINT "pending_ownership_challenges_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prizes" ADD CONSTRAINT "prizes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_equipments" ADD CONSTRAINT "product_equipments_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_equipments" ADD CONSTRAINT "product_equipments_equipment_id_equipments_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_recipe_insumos" ADD CONSTRAINT "product_recipe_insumos_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_recipe_insumos" ADD CONSTRAINT "product_recipe_insumos_insumo_id_insumos_id_fk" FOREIGN KEY ("insumo_id") REFERENCES "public"."insumos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_recipe_insumos" ADD CONSTRAINT "product_recipe_insumos_unit_measurement_units_code_fk" FOREIGN KEY ("unit") REFERENCES "public"."measurement_units"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_batch_orders" ADD CONSTRAINT "prod_batch_orders_batch_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."production_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_batch_orders" ADD CONSTRAINT "prod_batch_orders_order_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_batches" ADD CONSTRAINT "production_batches_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_checklist_items" ADD CONSTRAINT "production_checklist_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_checklist_items" ADD CONSTRAINT "production_checklist_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_checklist_items" ADD CONSTRAINT "prod_checklist_unit_fk" FOREIGN KEY ("order_item_unit_id") REFERENCES "public"."order_item_units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_losses_reworks" ADD CONSTRAINT "production_losses_reworks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_losses_reworks" ADD CONSTRAINT "production_losses_reworks_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_losses_reworks" ADD CONSTRAINT "production_losses_reworks_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_losses_reworks" ADD CONSTRAINT "production_losses_reworks_insumo_id_insumos_id_fk" FOREIGN KEY ("insumo_id") REFERENCES "public"."insumos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_losses_reworks" ADD CONSTRAINT "production_losses_reworks_equipment_id_equipments_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "public"."equipments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_losses_reworks" ADD CONSTRAINT "production_losses_reworks_unit_measurement_units_code_fk" FOREIGN KEY ("unit") REFERENCES "public"."measurement_units"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_losses_reworks" ADD CONSTRAINT "prod_losses_unit_fk" FOREIGN KEY ("order_item_unit_id") REFERENCES "public"."order_item_units"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_losses_reworks" ADD CONSTRAINT "prod_losses_stock_mv_fk" FOREIGN KEY ("stock_movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_insumo_id_insumos_id_fk" FOREIGN KEY ("insumo_id") REFERENCES "public"."insumos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_unit_measurement_units_code_fk" FOREIGN KEY ("unit") REFERENCES "public"."measurement_units"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_insumo_id_insumos_id_fk" FOREIGN KEY ("insumo_id") REFERENCES "public"."insumos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_unit_measurement_units_code_fk" FOREIGN KEY ("unit") REFERENCES "public"."measurement_units"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suggestions" ADD CONSTRAINT "suggestions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_notifications" ADD CONSTRAINT "system_notifications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_dedup" ADD CONSTRAINT "telegram_dedup_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telegram_logs" ADD CONSTRAINT "telegram_logs_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trackable_link_daily_uniques" ADD CONSTRAINT "trackable_link_daily_uniques_link_id_trackable_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."trackable_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trackable_link_events" ADD CONSTRAINT "trackable_link_events_link_id_trackable_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."trackable_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trackable_links" ADD CONSTRAINT "trackable_links_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_conversions" ADD CONSTRAINT "unit_conversions_from_unit_measurement_units_code_fk" FOREIGN KEY ("from_unit") REFERENCES "public"."measurement_units"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_conversions" ADD CONSTRAINT "unit_conversions_to_unit_measurement_units_code_fk" FOREIGN KEY ("to_unit") REFERENCES "public"."measurement_units"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "appear_status_comp_key_uidx" ON "appearance_status_settings" USING btree ("company_id","setting_key");--> statement-breakpoint
CREATE INDEX "audit_logs_comp_module_idx" ON "audit_logs" USING btree ("company_id","module","occurred_at");--> statement-breakpoint
CREATE INDEX "checkout_funnel_step_idx" ON "checkout_funnel_logs" USING btree ("company_id","step","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "comp_comp_items_pair_uidx" ON "component_composition_items" USING btree ("parent_component_id","child_insumo_id");--> statement-breakpoint
CREATE INDEX "cust_comp_tokens_cust_idx" ON "customer_completion_tokens" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "equip_maint_eq_idx" ON "equipment_maintenances" USING btree ("equipment_id","maintenance_date");--> statement-breakpoint
CREATE INDEX "equipments_company_code_idx" ON "equipments" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "finance_entries_comp_date_idx" ON "finance_entries" USING btree ("company_id","entry_date");--> statement-breakpoint
CREATE INDEX "finance_entries_order_idx" ON "finance_entries" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "insumo_cat_company_scope_idx" ON "insumo_categories" USING btree ("company_id","scope");--> statement-breakpoint
CREATE INDEX "insumo_subcat_cat_idx" ON "insumo_subcategories" USING btree ("category_id","normalized_name");--> statement-breakpoint
CREATE INDEX "insumos_company_code_idx" ON "insumos" USING btree ("company_id","code");--> statement-breakpoint
CREATE INDEX "insumos_class_idx" ON "insumos" USING btree ("classification","is_manufactured");--> statement-breakpoint
CREATE INDEX "legacy_identity_email_idx" ON "legacy_identity_map" USING btree ("source_email");--> statement-breakpoint
CREATE UNIQUE INDEX "monthly_profit_comp_ym_uidx" ON "monthly_profit_history" USING btree ("company_id","year_month");--> statement-breakpoint
CREATE INDEX "operational_events_comp_idx" ON "operational_events" USING btree ("company_id","occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "order_cost_snapshots_order_uidx" ON "order_cost_snapshots" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_deliv_resched_order_idx" ON "order_delivery_reschedules" USING btree ("order_id","changed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "order_eq_usages_order_eq_uidx" ON "order_equipment_usages" USING btree ("order_id","equipment_id");--> statement-breakpoint
CREATE INDEX "order_payments_order_idx" ON "order_payments" USING btree ("order_id","payment_date");--> statement-breakpoint
CREATE INDEX "order_prod_stages_order_idx" ON "order_production_stages" USING btree ("order_id","occurred_at");--> statement-breakpoint
CREATE INDEX "payment_reconcil_status_idx" ON "payment_reconciliation_pending" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "payment_settlements_order_idx" ON "payment_settlements" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "pending_debt_alerts_status_idx" ON "pending_debt_review_alerts" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "pending_own_chal_cust_idx" ON "pending_ownership_challenges" USING btree ("customer_id","status");--> statement-breakpoint
CREATE INDEX "prizes_company_active_idx" ON "prizes" USING btree ("company_id","active");--> statement-breakpoint
CREATE UNIQUE INDEX "product_equipments_pair_uidx" ON "product_equipments" USING btree ("product_id","equipment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "prod_recipe_insumo_uidx" ON "product_recipe_insumos" USING btree ("product_id","insumo_id");--> statement-breakpoint
CREATE INDEX "prod_batches_company_status_idx" ON "production_batches" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "prod_checklist_company_idx" ON "production_checklist_items" USING btree ("company_id","completed");--> statement-breakpoint
CREATE INDEX "prod_losses_order_item_unit_idx" ON "production_losses_reworks" USING btree ("order_id","order_item_id","order_item_unit_id");--> statement-breakpoint
CREATE INDEX "prod_losses_kind_idx" ON "production_losses_reworks" USING btree ("company_id","record_kind");--> statement-breakpoint
CREATE INDEX "purchase_order_items_po_idx" ON "purchase_order_items" USING btree ("purchase_order_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_company_idx" ON "purchase_orders" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "stock_movements_insumo_idx" ON "stock_movements" USING btree ("insumo_id","occurred_at");--> statement-breakpoint
CREATE INDEX "stock_movements_order_idx" ON "stock_movements" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "suggestions_company_read_idx" ON "suggestions" USING btree ("company_id","read");--> statement-breakpoint
CREATE INDEX "suppliers_company_name_idx" ON "suppliers" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "telegram_logs_created_idx" ON "telegram_logs" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "track_link_daily_uniq_uidx" ON "trackable_link_daily_uniques" USING btree ("link_id","visit_date","visitor_daily_hash");--> statement-breakpoint
CREATE INDEX "trackable_link_events_link_idx" ON "trackable_link_events" USING btree ("link_id","accessed_at");--> statement-breakpoint
CREATE INDEX "trackable_links_camp_created_idx" ON "trackable_links" USING btree ("campaign","created_at");--> statement-breakpoint
CREATE INDEX "trackable_links_active_created_idx" ON "trackable_links" USING btree ("active","created_at");--> statement-breakpoint
CREATE INDEX "trackable_links_camp_act_cr_idx" ON "trackable_links" USING btree ("campaign","active","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "unit_conversions_pair_uidx" ON "unit_conversions" USING btree ("from_unit","to_unit");