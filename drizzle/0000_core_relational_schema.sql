CREATE TABLE "addons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"image_url" text DEFAULT '' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"source_type" text DEFAULT 'service' NOT NULL,
	"source_insumo_legacy_id" text,
	"source_code" text,
	"unit" text,
	"charge_mode" text DEFAULT 'per_unit' NOT NULL,
	"stock" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "addons_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "addons_price_chk" CHECK ("addons"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "campaign_products" (
	"campaign_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "campaign_products_pk" PRIMARY KEY("campaign_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"internal_name" text,
	"title" text NOT NULL,
	"subtitle" text,
	"description" text,
	"campaign_type" text DEFAULT 'banner' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"start_date" text,
	"end_date" text,
	"priority" integer DEFAULT 0 NOT NULL,
	"target_pages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"highlight_product_id" uuid,
	"image_url" text,
	"mobile_image_url" text,
	"color_theme" text,
	"link_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaigns_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "cart_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cart_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"selected_variations" jsonb,
	"selected_addons" jsonb,
	"personalizations" jsonb,
	"unit_price_snapshot" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cart_items_qty_chk" CHECK ("cart_items"."quantity" >= 1)
);
--> statement-breakpoint
CREATE TABLE "carts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid,
	"session_key" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"coupon_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commemorative_dates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"category" text NOT NULL,
	"day" integer NOT NULL,
	"month" integer NOT NULL,
	"year_fixed" boolean DEFAULT false NOT NULL,
	"recurrent" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"theme_color" text DEFAULT '#0F2C59' NOT NULL,
	"icon" text DEFAULT '' NOT NULL,
	"banner_url" text,
	"hashtags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"marketing_phrase" text DEFAULT '' NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"exclusive_product_id" uuid,
	"edition_year" integer,
	"is_national" boolean DEFAULT true NOT NULL,
	"scope" text DEFAULT 'nacional' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commemorative_dates_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "commemorative_day_chk" CHECK ("commemorative_dates"."day" >= 0 AND "commemorative_dates"."day" <= 31),
	CONSTRAINT "commemorative_month_chk" CHECK ("commemorative_dates"."month" >= 0 AND "commemorative_dates"."month" <= 12)
);
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"short_name" text NOT NULL,
	"order_prefix" text DEFAULT 'MD' NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"is_historical" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coupons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"description" text,
	"discount_type" text NOT NULL,
	"discount_value" numeric(12, 2) NOT NULL,
	"min_order_value" numeric(12, 2),
	"start_date" text,
	"end_date" text,
	"max_uses" integer,
	"uses_count" integer DEFAULT 0 NOT NULL,
	"limit_per_client" integer,
	"status" text DEFAULT 'active' NOT NULL,
	"scope" text DEFAULT 'all' NOT NULL,
	"scope_config" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coupons_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "coupons_code_unique" UNIQUE("code"),
	CONSTRAINT "coupons_discount_type_chk" CHECK ("coupons"."discount_type" IN ('percentage', 'fixed')),
	CONSTRAINT "coupons_discount_val_chk" CHECK ("coupons"."discount_value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "customer_addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"legacy_address_id" text,
	"alias" text,
	"zip_code" text NOT NULL,
	"street" text NOT NULL,
	"number" text NOT NULL,
	"complement" text,
	"neighborhood" text NOT NULL,
	"city" text NOT NULL,
	"state" text NOT NULL,
	"is_main" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"legacy_contact_id" text,
	"name" text,
	"phone" text NOT NULL,
	"email" text,
	"contact_type" text DEFAULT 'Principal' NOT NULL,
	"is_main" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_favorites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"customer_id" uuid NOT NULL,
	"customer_email_snapshot" text,
	"customer_name_snapshot" text,
	"person_name" text NOT NULL,
	"event_date" text NOT NULL,
	"event_type" text NOT NULL,
	"notes" text,
	"gift_preferences" text,
	"theme_or_colors" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_memories_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "customer_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"legacy_note_id" text,
	"note_kind" text DEFAULT 'internal' NOT NULL,
	"action_type" text,
	"author_user_id" text,
	"author_name" text,
	"content" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"code" text NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"auth_uid" text,
	"person_type" text DEFAULT 'PF' NOT NULL,
	"name" text NOT NULL,
	"legal_name" text,
	"trade_name" text,
	"cpf_cnpj" text,
	"department" text,
	"department_key" text,
	"parent_cnpj" text,
	"responsible_name" text,
	"contact_legacy" text,
	"phone" text,
	"email" text,
	"birth_date" text,
	"status" text DEFAULT 'Ativo' NOT NULL,
	"avatar_url" text,
	"total_spent" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"orders_count" integer DEFAULT 0 NOT NULL,
	"pending_balance" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"last_purchase_at" timestamp with time zone,
	"notes" text,
	"legacy_address_snapshot" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "customers_person_type_chk" CHECK ("customers"."person_type" IN ('PF', 'PJ')),
	CONSTRAINT "customers_total_spent_chk" CHECK ("customers"."total_spent" >= 0),
	CONSTRAINT "customers_orders_count_chk" CHECK ("customers"."orders_count" >= 0),
	CONSTRAINT "customers_pending_balance_chk" CHECK ("customers"."pending_balance" >= 0)
);
--> statement-breakpoint
CREATE TABLE "feedbacks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"customer_name" text NOT NULL,
	"text" text NOT NULL,
	"stars" integer NOT NULL,
	"status" text DEFAULT 'approved' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedbacks_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "feedbacks_stars_chk" CHECK ("feedbacks"."stars" >= 1 AND "feedbacks"."stars" <= 5)
);
--> statement-breakpoint
CREATE TABLE "gift_list_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gift_list_id" uuid NOT NULL,
	"legacy_item_id" text,
	"product_id" uuid,
	"product_name_snapshot" text NOT NULL,
	"price_snapshot" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"image_url" text,
	"status" text DEFAULT 'disponivel' NOT NULL,
	"reserved_by" text,
	"gifted_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gift_list_items_qty_chk" CHECK ("gift_list_items"."quantity" >= 1)
);
--> statement-breakpoint
CREATE TABLE "gift_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"code" text NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"owner_customer_id" uuid,
	"list_name" text NOT NULL,
	"host_name" text NOT NULL,
	"event_type" text NOT NULL,
	"event_date" text,
	"message" text,
	"banner_url" text,
	"status" text DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gift_lists_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "gift_lists_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "institutional_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"setting_scope" text NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"store_name" text DEFAULT 'Madrinha dos Personalizados' NOT NULL,
	"store_legal_name" text,
	"store_slogan" text,
	"store_cnpj" text,
	"order_prefix" text DEFAULT 'MD' NOT NULL,
	"official_palette" jsonb NOT NULL,
	"settings_payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "institutional_settings_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "legacy_firebase_mappings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"firebase_collection" text NOT NULL,
	"firebase_doc_id" text NOT NULL,
	"postgres_table" text NOT NULL,
	"postgres_record_id" text NOT NULL,
	"company_id" text,
	"legacy_code" text,
	"metadata" jsonb,
	"migrated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"folder_id" uuid,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"storage_bucket" text,
	"storage_path" text,
	"format" text NOT NULL,
	"size_bytes" integer DEFAULT 0 NOT NULL,
	"dimensions" text,
	"origin" text DEFAULT 'Central de Mídia' NOT NULL,
	"preserves_alpha" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_files_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "media_folders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"parent_folder_id" uuid,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_folders_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "order_item_personalizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"order_item_id" uuid NOT NULL,
	"application_scope" text DEFAULT 'collective' NOT NULL,
	"group_title" text,
	"field_key" text NOT NULL,
	"field_type" text DEFAULT 'text' NOT NULL,
	"label" text NOT NULL,
	"text_value" text,
	"file_id" uuid,
	"file_url_snapshot" text,
	"notes" text,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_item_pers_scope_chk" CHECK ("order_item_personalizations"."application_scope" IN ('individual', 'collective', 'selected_units'))
);
--> statement-breakpoint
CREATE TABLE "order_item_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"order_item_id" uuid NOT NULL,
	"unit_index" integer NOT NULL,
	"unit_code" text,
	"label" text NOT NULL,
	"gender" text DEFAULT 'unclassified' NOT NULL,
	"gender_confirmed" boolean DEFAULT false NOT NULL,
	"variation_label" text,
	"selected_variations_snapshot" jsonb,
	"checklist_completed" boolean DEFAULT false NOT NULL,
	"checklist_locked" boolean DEFAULT false NOT NULL,
	"completed_at" timestamp with time zone,
	"completed_by" text,
	"production_stage" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_item_units_index_chk" CHECK ("order_item_units"."unit_index" >= 1),
	CONSTRAINT "order_item_units_gender_chk" CHECK ("order_item_units"."gender" IN ('feminino', 'masculino', 'unclassified'))
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"product_id" uuid,
	"legacy_product_id" text,
	"line_index" integer DEFAULT 0 NOT NULL,
	"product_code_snapshot" text DEFAULT '' NOT NULL,
	"product_name_snapshot" text NOT NULL,
	"product_type_snapshot" text,
	"product_snapshot" jsonb NOT NULL,
	"quantity" integer NOT NULL,
	"base_unit_price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"addons_total" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"total_item" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"applied_wholesale_tier_label" text,
	"variation_key" text,
	"selected_variations_snapshot" jsonb,
	"selected_addons_snapshot" jsonb,
	"is_customer_supplied_service" boolean DEFAULT false NOT NULL,
	"customer_supplied_product_name" text,
	"observations" text,
	"production_status" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_items_qty_chk" CHECK ("order_items"."quantity" >= 1),
	CONSTRAINT "order_items_total_chk" CHECK ("order_items"."total_item" >= 0)
);
--> statement-breakpoint
CREATE TABLE "order_personalization_unit_links" (
	"personalization_id" uuid NOT NULL,
	"order_item_unit_id" uuid NOT NULL,
	"custom_value_override" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_pers_unit_links_pk" PRIMARY KEY("personalization_id","order_item_unit_id")
);
--> statement-breakpoint
CREATE TABLE "order_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"legacy_firebase_id" text,
	"version_number" integer NOT NULL,
	"author" text DEFAULT 'admin' NOT NULL,
	"comment" text,
	"snapshot_data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"order_code" text NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"customer_id" uuid NOT NULL,
	"operation_type" text DEFAULT 'sale' NOT NULL,
	"source" text DEFAULT 'catalog' NOT NULL,
	"status" text DEFAULT 'novo pedido' NOT NULL,
	"payment_status" text DEFAULT 'pending' NOT NULL,
	"payment_mode" text,
	"payment_modality" text,
	"payment_method" text,
	"delivery_type" text DEFAULT 'retirada' NOT NULL,
	"delivery_status" text,
	"approval_status" text DEFAULT 'pending',
	"production_stage" text,
	"current_version" integer DEFAULT 1 NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"is_wholesale" boolean DEFAULT false NOT NULL,
	"is_emergency" boolean DEFAULT false NOT NULL,
	"subtotal" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"discount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"shipping_cost" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"pickup_fee" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"marketplace_tax" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"total" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"paid_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"remaining_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"pending_balance_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"consolidated_total" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"delivery_date" text DEFAULT '' NOT NULL,
	"estimated_delivery" text,
	"original_delivery_date" text,
	"is_delivery_rescheduled" boolean DEFAULT false NOT NULL,
	"delivery_rescheduled_count" integer DEFAULT 0 NOT NULL,
	"retirada_date" text,
	"retirada_time" text,
	"production_date" text,
	"estimated_production_days" integer,
	"customer_snapshot" jsonb NOT NULL,
	"observations" text DEFAULT '' NOT NULL,
	"customer_observations" text,
	"internal_observations" text,
	"coupon_code" text,
	"roulette_prize" text,
	"idempotency_key_hash" text,
	"review_token" text,
	"tracking_token" text,
	"remaining_payment_slug" text,
	"mp_preference_id" text,
	"mp_payment_id" text,
	"mp_collector_id" text,
	"mp_pix_payment_id" text,
	"legacy_data_snapshot" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "orders_order_code_unique" UNIQUE("order_code"),
	CONSTRAINT "orders_idempotency_key_hash_unique" UNIQUE("idempotency_key_hash"),
	CONSTRAINT "orders_total_chk" CHECK ("orders"."total" >= 0),
	CONSTRAINT "orders_paid_amount_chk" CHECK ("orders"."paid_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "personalization_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_id" text NOT NULL,
	"legacy_firebase_id" text,
	"storage_bucket" text NOT NULL,
	"storage_path" text NOT NULL,
	"content_type" text NOT NULL,
	"ext" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"preserves_alpha" boolean DEFAULT true NOT NULL,
	"session_id_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "personalization_files_file_id_unique" UNIQUE("file_id"),
	CONSTRAINT "personalization_files_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "product_available_addons" (
	"product_id" uuid NOT NULL,
	"addon_id" uuid NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "prod_avail_addons_pk" PRIMARY KEY("product_id","addon_id")
);
--> statement-breakpoint
CREATE TABLE "product_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_categories_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "product_collection_items" (
	"collection_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "prod_coll_items_pk" PRIMARY KEY("collection_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "product_collections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"cover_image" text,
	"banner_image" text,
	"active" boolean DEFAULT true NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_collections_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "product_kit_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kit_product_id" uuid NOT NULL,
	"component_kind" text NOT NULL,
	"target_product_id" uuid,
	"target_addon_id" uuid,
	"target_legacy_id" text NOT NULL,
	"quantity" numeric(12, 3) DEFAULT '1.000' NOT NULL,
	"is_optional" boolean DEFAULT false NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "product_kit_items_kind_chk" CHECK ("product_kit_items"."component_kind" IN ('product', 'insumo', 'addon')),
	CONSTRAINT "product_kit_items_qty_chk" CHECK ("product_kit_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "product_subcategories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"category_id" uuid NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_subcategories_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "product_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"category_id" uuid NOT NULL,
	"subcategory_id" uuid NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_types_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id")
);
--> statement-breakpoint
CREATE TABLE "product_variation_combinations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"legacy_combination_id" text,
	"combination_key" text NOT NULL,
	"label" text NOT NULL,
	"selections" jsonb NOT NULL,
	"stock" integer DEFAULT 0 NOT NULL,
	"reserved_stock" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sku" text
);
--> statement-breakpoint
CREATE TABLE "product_variation_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"legacy_variation_id" text,
	"name" text NOT NULL,
	"unit" text,
	"selection_type" text DEFAULT 'single' NOT NULL,
	"is_base_price_group" boolean DEFAULT false NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_variation_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"legacy_option_id" text,
	"name" text NOT NULL,
	"description" text,
	"price_mode" text DEFAULT 'none' NOT NULL,
	"price_delta" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"own_price" numeric(12, 2),
	"legacy_price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"stock_controlled" boolean DEFAULT false NOT NULL,
	"stock" integer DEFAULT 0 NOT NULL,
	"reserved_stock" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sku" text,
	"weight_grams" numeric(10, 2),
	"image_url" text,
	"stock_id" text,
	"display_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_wholesale_tiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"legacy_tier_id" text,
	"min_qty" integer NOT NULL,
	"max_qty" integer,
	"unit_price" numeric(12, 2) NOT NULL,
	"production_days" integer,
	CONSTRAINT "product_wholesale_min_qty_chk" CHECK ("product_wholesale_tiers"."min_qty" >= 1),
	CONSTRAINT "product_wholesale_price_chk" CHECK ("product_wholesale_tiers"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"code" text NOT NULL,
	"company_id" text DEFAULT 'madrinha' NOT NULL,
	"product_name" text NOT NULL,
	"slug" text,
	"description" text DEFAULT '' NOT NULL,
	"product_type_kind" text DEFAULT 'fabricado' NOT NULL,
	"sale_mode" text DEFAULT 'varejo' NOT NULL,
	"is_wholesale_enabled" boolean DEFAULT false NOT NULL,
	"wholesale_personalization_enabled" boolean DEFAULT false NOT NULL,
	"wholesale_personalization_required" boolean DEFAULT false NOT NULL,
	"wholesale_personalization_label" text,
	"wholesale_personalization_char_limit" integer,
	"retail_price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"wholesale_price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"wholesale_min_qty" integer DEFAULT 1 NOT NULL,
	"wholesale_max_qty" integer,
	"original_price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"current_price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"estimated_cost" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"manufacturing_cost" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"profit_margin" numeric(7, 2) DEFAULT '0.00' NOT NULL,
	"category_id" uuid,
	"subcategory_id" uuid,
	"product_type_id" uuid,
	"legacy_category" text DEFAULT '' NOT NULL,
	"legacy_subcategory" text DEFAULT '' NOT NULL,
	"legacy_product_type" text,
	"main_image" text DEFAULT '' NOT NULL,
	"hover_image" text,
	"gallery_images" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"image_settings" jsonb,
	"is_visible" boolean DEFAULT true NOT NULL,
	"is_featured" boolean DEFAULT false NOT NULL,
	"active_in_catalog" boolean DEFAULT true NOT NULL,
	"is_exclusive" boolean DEFAULT false NOT NULL,
	"is_last_units" boolean DEFAULT false NOT NULL,
	"is_kit" boolean DEFAULT false NOT NULL,
	"kit_type" text,
	"kit_discount_percentage" numeric(5, 2),
	"stock" integer DEFAULT 0 NOT NULL,
	"min_stock" integer DEFAULT 0 NOT NULL,
	"variation_stock_mode" text DEFAULT 'per_option' NOT NULL,
	"production_time_days" integer DEFAULT 0 NOT NULL,
	"production_lead_time_tiers" jsonb,
	"weight_grams" numeric(10, 2),
	"dimensions_cm" jsonb,
	"personalization_schema" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"seo_title" text,
	"seo_description" text,
	"seo_keywords" text,
	"display_order" integer DEFAULT 0 NOT NULL,
	"sales_count" integer DEFAULT 0 NOT NULL,
	"clicks_count" integer DEFAULT 0 NOT NULL,
	"legacy_raw_snapshot" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "products_retail_price_chk" CHECK ("products"."retail_price" >= 0),
	CONSTRAINT "products_wholesale_price_chk" CHECK ("products"."wholesale_price" >= 0),
	CONSTRAINT "products_sale_mode_chk" CHECK ("products"."sale_mode" IN ('varejo', 'atacado', 'ambos'))
);
--> statement-breakpoint
CREATE TABLE "promotional_campaign_products" (
	"promotional_campaign_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "promo_camp_products_pk" PRIMARY KEY("promotional_campaign_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "promotional_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"marketing_phrase" text,
	"active" boolean DEFAULT true NOT NULL,
	"start_date" text,
	"end_date" text,
	"banner_url" text,
	"banner_mobile_url" text,
	"theme_color" text,
	"exclusive_product_id" uuid,
	"edition_year" integer,
	"priority" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotional_campaigns_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "promotional_campaigns_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legacy_firebase_id" text,
	"product_id" uuid NOT NULL,
	"customer_id" uuid,
	"auth_uid" text NOT NULL,
	"user_name" text NOT NULL,
	"rating" integer NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"admin_reply" text,
	"is_public" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_legacy_firebase_id_unique" UNIQUE("legacy_firebase_id"),
	CONSTRAINT "reviews_rating_chk" CHECK ("reviews"."rating" >= 1 AND "reviews"."rating" <= 5)
);
--> statement-breakpoint
ALTER TABLE "addons" ADD CONSTRAINT "addons_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_products" ADD CONSTRAINT "campaign_products_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_products" ADD CONSTRAINT "campaign_products_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_highlight_product_id_products_id_fk" FOREIGN KEY ("highlight_product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commemorative_dates" ADD CONSTRAINT "commemorative_dates_exclusive_product_id_products_id_fk" FOREIGN KEY ("exclusive_product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_contacts" ADD CONSTRAINT "customer_contacts_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_favorites" ADD CONSTRAINT "customer_favorites_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_favorites" ADD CONSTRAINT "customer_favorites_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_memories" ADD CONSTRAINT "customer_memories_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_notes" ADD CONSTRAINT "customer_notes_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedbacks" ADD CONSTRAINT "feedbacks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_list_items" ADD CONSTRAINT "gift_list_items_gift_list_id_gift_lists_id_fk" FOREIGN KEY ("gift_list_id") REFERENCES "public"."gift_lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_list_items" ADD CONSTRAINT "gift_list_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_lists" ADD CONSTRAINT "gift_lists_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_lists" ADD CONSTRAINT "gift_lists_owner_customer_id_customers_id_fk" FOREIGN KEY ("owner_customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institutional_settings" ADD CONSTRAINT "institutional_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legacy_firebase_mappings" ADD CONSTRAINT "legacy_firebase_mappings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_folder_id_media_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."media_folders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_folders" ADD CONSTRAINT "media_folders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_item_personalizations" ADD CONSTRAINT "order_item_personalizations_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_item_personalizations" ADD CONSTRAINT "order_item_personalizations_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_item_personalizations" ADD CONSTRAINT "order_item_personalizations_file_id_personalization_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."personalization_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_item_units" ADD CONSTRAINT "order_item_units_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_item_units" ADD CONSTRAINT "order_item_units_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_personalization_unit_links" ADD CONSTRAINT "order_pers_unit_links_pers_fk" FOREIGN KEY ("personalization_id") REFERENCES "public"."order_item_personalizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_personalization_unit_links" ADD CONSTRAINT "order_pers_unit_links_unit_fk" FOREIGN KEY ("order_item_unit_id") REFERENCES "public"."order_item_units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_versions" ADD CONSTRAINT "order_versions_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_available_addons" ADD CONSTRAINT "product_available_addons_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_available_addons" ADD CONSTRAINT "product_available_addons_addon_id_addons_id_fk" FOREIGN KEY ("addon_id") REFERENCES "public"."addons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_collection_items" ADD CONSTRAINT "prod_coll_items_coll_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."product_collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_collection_items" ADD CONSTRAINT "prod_coll_items_prod_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_collections" ADD CONSTRAINT "product_collections_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_kit_items" ADD CONSTRAINT "product_kit_items_kit_product_id_products_id_fk" FOREIGN KEY ("kit_product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_kit_items" ADD CONSTRAINT "product_kit_items_target_product_id_products_id_fk" FOREIGN KEY ("target_product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_kit_items" ADD CONSTRAINT "product_kit_items_target_addon_id_addons_id_fk" FOREIGN KEY ("target_addon_id") REFERENCES "public"."addons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_subcategories" ADD CONSTRAINT "product_subcategories_category_id_product_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."product_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_subcategories" ADD CONSTRAINT "product_subcategories_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_types" ADD CONSTRAINT "product_types_category_id_product_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."product_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_types" ADD CONSTRAINT "product_types_subcategory_id_product_subcategories_id_fk" FOREIGN KEY ("subcategory_id") REFERENCES "public"."product_subcategories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_types" ADD CONSTRAINT "product_types_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variation_combinations" ADD CONSTRAINT "product_variation_combinations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variation_groups" ADD CONSTRAINT "product_variation_groups_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variation_options" ADD CONSTRAINT "prod_var_opt_group_fk" FOREIGN KEY ("group_id") REFERENCES "public"."product_variation_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variation_options" ADD CONSTRAINT "prod_var_opt_prod_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_wholesale_tiers" ADD CONSTRAINT "product_wholesale_tiers_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_product_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."product_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_subcategory_id_product_subcategories_id_fk" FOREIGN KEY ("subcategory_id") REFERENCES "public"."product_subcategories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_product_type_id_product_types_id_fk" FOREIGN KEY ("product_type_id") REFERENCES "public"."product_types"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotional_campaign_products" ADD CONSTRAINT "promo_camp_prod_camp_fk" FOREIGN KEY ("promotional_campaign_id") REFERENCES "public"."promotional_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotional_campaign_products" ADD CONSTRAINT "promo_camp_prod_prod_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotional_campaigns" ADD CONSTRAINT "promotional_campaigns_exclusive_product_id_products_id_fk" FOREIGN KEY ("exclusive_product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "addons_company_active_idx" ON "addons" USING btree ("company_id","active");--> statement-breakpoint
CREATE INDEX "campaigns_company_active_idx" ON "campaigns" USING btree ("company_id","active");--> statement-breakpoint
CREATE INDEX "cart_items_cart_idx" ON "cart_items" USING btree ("cart_id");--> statement-breakpoint
CREATE INDEX "carts_customer_idx" ON "carts" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "carts_session_idx" ON "carts" USING btree ("session_key");--> statement-breakpoint
CREATE INDEX "customer_addresses_customer_idx" ON "customer_addresses" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_contacts_customer_idx" ON "customer_contacts" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_favorites_unique_uidx" ON "customer_favorites" USING btree ("customer_id","product_id");--> statement-breakpoint
CREATE INDEX "customer_memories_customer_idx" ON "customer_memories" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_notes_customer_idx" ON "customer_notes" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customers_company_name_idx" ON "customers" USING btree ("company_id","name");--> statement-breakpoint
CREATE INDEX "customers_cpf_cnpj_idx" ON "customers" USING btree ("cpf_cnpj");--> statement-breakpoint
CREATE INDEX "customers_auth_uid_idx" ON "customers" USING btree ("auth_uid");--> statement-breakpoint
CREATE INDEX "customers_email_idx" ON "customers" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_pj_cnpj_dept_uidx" ON "customers" USING btree ("cpf_cnpj","department_key") WHERE "customers"."person_type" = 'PJ' AND "customers"."cpf_cnpj" IS NOT NULL AND "customers"."department_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "feedbacks_company_status_idx" ON "feedbacks" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "gift_list_items_list_idx" ON "gift_list_items" USING btree ("gift_list_id");--> statement-breakpoint
CREATE INDEX "gift_lists_company_status_idx" ON "gift_lists" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "institutional_settings_scope_company_uidx" ON "institutional_settings" USING btree ("setting_scope","company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "legacy_firebase_col_doc_uidx" ON "legacy_firebase_mappings" USING btree ("firebase_collection","firebase_doc_id");--> statement-breakpoint
CREATE INDEX "legacy_firebase_pg_idx" ON "legacy_firebase_mappings" USING btree ("postgres_table","postgres_record_id");--> statement-breakpoint
CREATE INDEX "media_files_folder_idx" ON "media_files" USING btree ("folder_id");--> statement-breakpoint
CREATE INDEX "order_item_pers_item_idx" ON "order_item_personalizations" USING btree ("order_item_id","display_order");--> statement-breakpoint
CREATE INDEX "order_item_pers_order_idx" ON "order_item_personalizations" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "order_item_units_item_idx_uidx" ON "order_item_units" USING btree ("order_item_id","unit_index");--> statement-breakpoint
CREATE INDEX "order_item_units_order_idx" ON "order_item_units" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_items_order_idx" ON "order_items" USING btree ("order_id","line_index");--> statement-breakpoint
CREATE INDEX "order_pers_unit_links_unit_idx" ON "order_personalization_unit_links" USING btree ("order_item_unit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "order_versions_order_num_uidx" ON "order_versions" USING btree ("order_id","version_number");--> statement-breakpoint
CREATE INDEX "orders_company_created_idx" ON "orders" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "orders_company_status_created_idx" ON "orders" USING btree ("company_id","status","created_at");--> statement-breakpoint
CREATE INDEX "orders_customer_idx" ON "orders" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "orders_remaining_slug_idx" ON "orders" USING btree ("remaining_payment_slug");--> statement-breakpoint
CREATE INDEX "personalization_files_status_idx" ON "personalization_files" USING btree ("status");--> statement-breakpoint
CREATE INDEX "product_categories_company_idx" ON "product_categories" USING btree ("company_id","normalized_name");--> statement-breakpoint
CREATE INDEX "product_collections_company_idx" ON "product_collections" USING btree ("company_id","active");--> statement-breakpoint
CREATE INDEX "product_kit_items_kit_idx" ON "product_kit_items" USING btree ("kit_product_id");--> statement-breakpoint
CREATE INDEX "product_subcategories_cat_idx" ON "product_subcategories" USING btree ("category_id","normalized_name");--> statement-breakpoint
CREATE INDEX "product_types_subcat_idx" ON "product_types" USING btree ("subcategory_id","normalized_name");--> statement-breakpoint
CREATE UNIQUE INDEX "product_var_comb_key_uidx" ON "product_variation_combinations" USING btree ("product_id","combination_key");--> statement-breakpoint
CREATE INDEX "product_var_groups_product_idx" ON "product_variation_groups" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "product_var_options_group_idx" ON "product_variation_options" USING btree ("group_id","product_id");--> statement-breakpoint
CREATE INDEX "product_wholesale_tiers_prod_idx" ON "product_wholesale_tiers" USING btree ("product_id","min_qty");--> statement-breakpoint
CREATE INDEX "products_company_category_idx" ON "products" USING btree ("company_id","category_id");--> statement-breakpoint
CREATE INDEX "products_code_idx" ON "products" USING btree ("code");--> statement-breakpoint
CREATE INDEX "products_slug_idx" ON "products" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "reviews_product_idx" ON "reviews" USING btree ("product_id");