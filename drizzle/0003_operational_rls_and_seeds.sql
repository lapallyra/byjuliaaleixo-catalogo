-- Etapa 04B: RLS padrão restritivo nas 45 novas tabelas operacionais, triggers updated_at, seeds de unidades/conversões, contadores SKU e aparência/status.

-- 1. Habilitar Row Level Security (acesso restritivo por padrão; políticas completas na Etapa 05)
ALTER TABLE "measurement_units" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "unit_conversions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insumo_categories" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insumo_subcategories" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "suppliers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insumos" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "component_composition_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_recipe_insumos" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_order_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "stock_movements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "equipments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "equipment_maintenances" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_equipments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "order_equipment_usages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "production_batches" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "production_batch_orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "order_production_stages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "production_checklist_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "order_delivery_reschedules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "production_losses_reworks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "finance_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "order_payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "order_cost_snapshots" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "monthly_profit_history" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payment_settlements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payment_reconciliation_pending" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "legacy_identity_map" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "admin_users" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sku_counters" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "system_notifications" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "telegram_dedup" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "telegram_logs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "trackable_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "trackable_link_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "trackable_link_daily_uniques" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "operational_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "appearance_status_settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "prizes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "suggestions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "checkout_funnel_logs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "customer_completion_tokens" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pending_debt_review_alerts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pending_ownership_challenges" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 2. Triggers updated_at para tabelas operacionais e financeiras
DO $$
DECLARE
  tbl text;
  op_tables_with_updated_at text[] := ARRAY[
    'insumo_categories',
    'insumo_subcategories',
    'suppliers',
    'insumos',
    'purchase_orders',
    'equipments',
    'order_equipment_usages',
    'production_batches',
    'production_checklist_items',
    'production_losses_reworks',
    'finance_entries',
    'order_payments',
    'order_cost_snapshots',
    'monthly_profit_history',
    'payment_reconciliation_pending',
    'legacy_identity_map',
    'admin_users',
    'sku_counters',
    'system_notifications',
    'trackable_links',
    'appearance_status_settings',
    'prizes',
    'pending_debt_review_alerts'
  ];
BEGIN
  FOREACH tbl IN ARRAY op_tables_with_updated_at LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I;', 'trg_' || tbl || '_updated_at', tbl);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at_timestamp"();',
      'trg_' || tbl || '_updated_at',
      tbl
    );
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. Seed idempotente das unidades de medida oficiais e fatores base
INSERT INTO "measurement_units" ("code", "label", "short_label", "dimension", "base_unit_code", "to_base_factor", "is_primary")
VALUES
  ('unid', 'Unidade (unid)', 'unid', 'count', 'unid', 1.000000, true),
  ('folha', 'Folha', 'folha', 'count', 'folha', 1.000000, true),
  ('mm', 'Milímetro (mm)', 'mm', 'length', 'mm', 1.000000, true),
  ('cm', 'Centímetro (cm)', 'cm', 'length', 'mm', 10.000000, true),
  ('m', 'Metro (m)', 'm', 'length', 'mm', 1000.000000, true),
  ('mt', 'Metro (mt)', 'm', 'length', 'mm', 1000.000000, false),
  ('ml', 'Mililitro (ml)', 'ml', 'volume', 'ml', 1.000000, true),
  ('l', 'Litro (L)', 'L', 'volume', 'ml', 1000.000000, true),
  ('lt', 'Litro (lt)', 'L', 'volume', 'ml', 1000.000000, false),
  ('g', 'Grama (g)', 'g', 'mass', 'g', 1.000000, true),
  ('kg', 'Quilograma (kg)', 'kg', 'mass', 'g', 1000.000000, true),
  ('rolo', 'Rolo', 'rolo', 'count', 'rolo', 1.000000, false),
  ('pct', 'Pacote (pct)', 'pct', 'count', 'pct', 1.000000, false),
  ('cx', 'Caixa (cx)', 'cx', 'count', 'cx', 1.000000, false),
  ('frasco', 'Frasco', 'frasco', 'count', 'frasco', 1.000000, false),
  ('impressao', 'Impressão (imp.)', 'imp.', 'count', 'impressao', 1.000000, true),
  ('corte', 'Corte', 'corte', 'count', 'corte', 1.000000, true),
  ('operacao', 'Operação (op.)', 'op.', 'count', 'operacao', 1.000000, true),
  ('outro', 'Outro', 'un', 'count', 'outro', 1.000000, true),
  ('minutos', 'Minutos', 'min', 'equipment_usage', 'minutos', 1.000000, true),
  ('horas', 'Horas', 'h', 'equipment_usage', 'minutos', 60.000000, true),
  ('impressoes', 'Impressões', 'imp.', 'equipment_usage', 'impressoes', 1.000000, true),
  ('cortes', 'Cortes', 'cortes', 'equipment_usage', 'cortes', 1.000000, true),
  ('operacoes', 'Operações', 'op.', 'equipment_usage', 'operacoes', 1.000000, true)
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint

-- 4. Seed idempotente de conversões diretas entre unidades compatíveis (precisão 6 casas)
INSERT INTO "unit_conversions" ("from_unit", "to_unit", "factor")
VALUES
  ('m', 'cm', 100.000000),
  ('cm', 'm', 0.010000),
  ('m', 'mm', 1000.000000),
  ('mm', 'm', 0.001000),
  ('cm', 'mm', 10.000000),
  ('mm', 'cm', 0.100000),
  ('mt', 'cm', 100.000000),
  ('mt', 'm', 1.000000),
  ('l', 'ml', 1000.000000),
  ('ml', 'l', 0.001000),
  ('lt', 'ml', 1000.000000),
  ('lt', 'l', 1.000000),
  ('kg', 'g', 1000.000000),
  ('g', 'kg', 0.001000),
  ('horas', 'minutos', 60.000000),
  ('minutos', 'horas', 0.016667)
ON CONFLICT ("from_unit", "to_unit") DO NOTHING;
--> statement-breakpoint

-- 5. Seed idempotente dos contadores atômicos de SKU / códigos
INSERT INTO "sku_counters" ("prefix", "last_sequence")
VALUES
  ('PRD', 0),
  ('INS', 0),
  ('CMP', 0),
  ('EQP', 0),
  ('MD', 0),
  ('LOTE', 0)
ON CONFLICT ("prefix") DO NOTHING;
--> statement-breakpoint

-- 6. Seed idempotente de configurações padrão de aparência, cores institucionais, prioridades e status
INSERT INTO "appearance_status_settings" ("company_id", "setting_key", "admin_theme", "color_palette", "priority_rules", "status_configs", "is_default")
VALUES
  (
    'madrinha',
    'default',
    'clean',
    '{"royalBlue":"#0F2C59","gold":"#D4AF37","goldDark":"#A88334","cream":"#FAF8F5","white":"#FFFFFF"}'::jsonb,
    '[{"key":"baixa","label":"Baixa","weight":1},{"key":"normal","label":"Normal","weight":2},{"key":"alta","label":"Alta","weight":3},{"key":"urgente","label":"Urgente","weight":4}]'::jsonb,
    '[{"stage":"aguardando_producao","label":"Aguardando Produção"},{"stage":"em_producao","label":"Em Produção"},{"stage":"em_acabamento","label":"Em Acabamento"},{"stage":"pronto","label":"Pronto"},{"stage":"aguardando_retirada_envio","label":"Aguardando Retirada / Envio"},{"stage":"entregue","label":"Entregue"}]'::jsonb,
    true
  ),
  (
    'lapallyra',
    'default',
    'clean',
    '{"royalBlue":"#0F2C59","gold":"#D4AF37","goldDark":"#A88334","cream":"#FAF8F5","white":"#FFFFFF"}'::jsonb,
    '[{"key":"baixa","label":"Baixa","weight":1},{"key":"normal","label":"Normal","weight":2},{"key":"alta","label":"Alta","weight":3},{"key":"urgente","label":"Urgente","weight":4}]'::jsonb,
    '[{"stage":"aguardando_producao","label":"Aguardando Produção"},{"stage":"em_producao","label":"Em Produção"},{"stage":"em_acabamento","label":"Em Acabamento"},{"stage":"pronto","label":"Pronto"},{"stage":"aguardando_retirada_envio","label":"Aguardando Retirada / Envio"},{"stage":"entregue","label":"Entregue"}]'::jsonb,
    true
  )
ON CONFLICT ("company_id", "setting_key") DO NOTHING;