-- Etapa 04A: RLS padrão restritivo em todas as 43 tabelas, FK hierárquica de mídia, triggers updated_at e seed histórico de empresas.

-- 1. Habilitar Row Level Security (acesso restritivo por padrão; políticas completas na Etapa 05)
ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "legacy_firebase_mappings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "customer_contacts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "customer_addresses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "customer_notes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "customer_memories" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_categories" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_subcategories" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_types" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_variation_groups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_variation_options" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_variation_combinations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_wholesale_tiers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "addons" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_available_addons" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_kit_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "personalization_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "order_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "order_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "order_item_units" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "order_item_personalizations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "order_personalization_unit_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "carts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "cart_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "customer_favorites" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "reviews" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "feedbacks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "gift_lists" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "gift_list_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_collections" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_collection_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "campaigns" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "campaign_products" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "promotional_campaigns" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "promotional_campaign_products" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "commemorative_dates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "coupons" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "media_folders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "media_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "institutional_settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 2. Auto-relacionamento hierárquico de pastas da Central de Mídia
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'media_folders_parent_folder_fk'
  ) THEN
    ALTER TABLE "media_folders"
      ADD CONSTRAINT "media_folders_parent_folder_fk"
      FOREIGN KEY ("parent_folder_id")
      REFERENCES "media_folders"("id")
      ON DELETE SET NULL;
  END IF;
END $$;
--> statement-breakpoint

-- 3. Função e triggers de atualização automática de updated_at (TIMESTAMPTZ)
CREATE OR REPLACE FUNCTION "public"."set_updated_at_timestamp"()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

DO $$
DECLARE
  tbl text;
  tables_with_updated_at text[] := ARRAY[
    'companies',
    'customers',
    'customer_memories',
    'product_categories',
    'product_subcategories',
    'product_types',
    'products',
    'addons',
    'personalization_files',
    'orders',
    'order_items',
    'order_item_units',
    'order_item_personalizations',
    'carts',
    'cart_items',
    'reviews',
    'feedbacks',
    'gift_lists',
    'gift_list_items',
    'product_collections',
    'campaigns',
    'promotional_campaigns',
    'commemorative_dates',
    'coupons',
    'media_folders',
    'media_files',
    'institutional_settings'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables_with_updated_at LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I;', 'trg_' || tbl || '_updated_at', tbl);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at_timestamp"();',
      'trg_' || tbl || '_updated_at',
      tbl
    );
  END LOOP;
END $$;
--> statement-breakpoint

-- 4. Seed idempotente das marcas e empresas históricas preservando o prefixo MD
INSERT INTO "companies" ("id", "display_name", "short_name", "order_prefix", "is_primary", "is_historical", "active")
VALUES
  ('madrinha', 'Madrinha dos Personalizados', 'Madrinha', 'MD', true, true, true),
  ('lapallyra', 'LA PALLYRA', 'LA PALLYRA', 'MD', false, false, true),
  ('pallyra', 'Pallyra', 'Pallyra', 'MD', false, true, true),
  ('guennita', 'Guennita', 'Guennita', 'MD', false, true, true),
  ('mimada', 'Mimada', 'Mimada', 'MD', false, true, true),
  ('tuttymimo', 'Tutty Mimo', 'Tutty Mimo', 'MD', false, true, true)
ON CONFLICT ("id") DO NOTHING;