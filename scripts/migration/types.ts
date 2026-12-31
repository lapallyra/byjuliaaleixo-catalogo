import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import type * as schema from "../../apps/api/src/db/schema.js";
import type { ALL_KNOWN_ROOT_COLLECTIONS } from "../backup/collections.js";

export const MIGRATION_ENGINE_VERSION = "07a-v1" as const;

export type KnownRootCollection = (typeof ALL_KNOWN_ROOT_COLLECTIONS)[number];

export type MigrationSourceKey =
  | KnownRootCollection
  | "auth/users"
  | "storage/metadata"
  | "orders/versions"
  | "trackable_links/events"
  | "trackable_links/daily_uniques";

export type MigrationTargetMode = "synthetic" | "staging" | "production-dry-run";

export type MigrationDb =
  | NodePgDatabase<typeof schema>
  | PgliteDatabase<typeof schema>;

export type InconsistencySeverity = "warning" | "quarantined" | "error";

export type InconsistencyCategory =
  | "missing_reference"
  | "invalid_value"
  | "duplicate_conflict"
  | "incomplete_required_field"
  | "schema_normalization"
  | "orphan_subdocument"
  | "unexpected_company_id";

export interface InconsistencyRecord {
  id: string;
  severity: InconsistencySeverity;
  category: InconsistencyCategory;
  collection: string;
  firebaseDocId: string;
  firebasePath: string;
  reason: string;
  resolution: string;
  detectedAt: string;
  originalDocument: Record<string, unknown>;
}

export interface CollectionMigrationStats {
  sourceKey: MigrationSourceKey;
  targetTables: string[];
  relationPattern: "1:1" | "1:N_split" | "N:1_consolidation" | "metadata_enrichment";
  sourceRead: number;
  filteredOutBySince: number;
  imported: number;
  skippedAlreadyCompleted: number;
  quarantined: number;
  warnings: number;
  childRowsWritten: Record<string, number>;
  durationMs: number;
}

export interface MigrationCheckpoint {
  schemaVersion: 1;
  migrationVersion: string;
  runId: string;
  backupId: string;
  mode: MigrationTargetMode;
  startedAt: string;
  updatedAt: string;
  sinceUtc: string | null;
  completedSources: MigrationSourceKey[];
  inProgressSource: MigrationSourceKey | null;
  lastProcessedDocId: string | null;
  totalImported: number;
  totalQuarantined: number;
  totalWarnings: number;
  status: "running" | "interrupted" | "completed";
}

export interface MigrationOptions {
  mode: MigrationTargetMode;
  backupDir: string;
  reportDir: string;
  checkpointPath?: string;
  sinceUtc?: string | null;
  resume?: boolean;
  dryRun?: boolean;
  allowInvalidChecksumForTest?: boolean;
  /** Usado apenas em testes automatizados para simular queda no meio da migração e validar retomada. */
  simulateCrashAfterSource?: MigrationSourceKey | null;
}

export interface MigrationRunReport {
  schemaVersion: 1;
  migrationVersion: string;
  runId: string;
  mode: MigrationTargetMode;
  backupId: string;
  backupDir: string;
  backupVerified: boolean;
  startedAt: string;
  finishedAt: string;
  resumedFromCheckpoint: boolean;
  incrementalSinceUtc: string | null;
  dryRun: boolean;
  summary: {
    totalSourcesPlanned: number;
    totalSourcesCompleted: number;
    totalSourceDocumentsRead: number;
    totalDocumentsImported: number;
    totalDocumentsFilteredBySince: number;
    totalDocumentsQuarantined: number;
    totalWarnings: number;
    totalLegacyMappingsUpserted: number;
    storageMetadataReferenced: number;
  };
  collections: CollectionMigrationStats[];
  inconsistenciesCount: number;
  inconsistencyReportPath: string;
  checkpointPath: string;
}

export interface FinancialReconciliationMetric {
  metric: string;
  sourceCentavos: string;
  targetCentavos: string;
  diffCentavos: string;
  sourceFormattedBrl: string;
  targetFormattedBrl: string;
  matched: boolean;
  notes?: string;
}

export interface CollectionReconciliationEntry {
  sourceKey: MigrationSourceKey;
  targetTables: string[];
  relationPattern: "1:1" | "1:N_split" | "N:1_consolidation" | "metadata_enrichment";
  sourceEligibleCount: number;
  quarantinedCount: number;
  expectedTargetCount: number;
  actualTargetCount: number;
  legacyMappingCount: number;
  matched: boolean;
  notes?: string;
}

export interface RelationalCheckResult {
  name: string;
  passed: boolean;
  details: string;
}

export interface ReconciliationReport {
  schemaVersion: 1;
  migrationVersion: string;
  generatedAt: string;
  backupId: string;
  passed: boolean;
  summary: {
    totalCollectionsChecked: number;
    collectionsMatched: number;
    financialMetricsChecked: number;
    financialMetricsMatched: number;
    relationalChecksPassed: number;
    relationalChecksTotal: number;
    totalPgTablesPopulated: number;
    totalLegacyMappingsInPg: number;
  };
  collections: CollectionReconciliationEntry[];
  financialMetrics: FinancialReconciliationMetric[];
  inventoryAndCounters: Array<{
    metric: string;
    sourceValue: string;
    targetValue: string;
    matched: boolean;
    notes?: string;
  }>;
  relationalChecks: RelationalCheckResult[];
  tableRowCounts: Record<string, number>;
}

export interface MigrationCatalogEntry {
  sourceKey: MigrationSourceKey;
  kind: "root" | "subcollection" | "auth" | "storage";
  primaryTargetTable: string;
  targetTables: string[];
  relationPattern: "1:1" | "1:N_split" | "N:1_consolidation" | "metadata_enrichment";
  notes: string;
}

/**
 * Ordem topológica oficial de migração (Etapa 07A):
 * Cobre 100% das 51 coleções raiz + 3 subcoleções conhecidas + auth/users + storage/metadata,
 * respeitando integralmente todas as chaves estrangeiras das 88 tabelas PostgreSQL.
 */
export const FIRESTORE_MIGRATION_CATALOG: readonly MigrationCatalogEntry[] = [
  // 1. Identidade, Autenticação e Contadores
  {
    sourceKey: "auth/users",
    kind: "auth",
    primaryTargetTable: "legacy_identity_map",
    targetTables: ["legacy_identity_map"],
    relationPattern: "1:1",
    notes: "Vínculo seguro firebase_uid <-> legacy_identity_map para transição Supabase Auth",
  },
  {
    sourceKey: "admin_users",
    kind: "root",
    primaryTargetTable: "admin_users",
    targetTables: ["admin_users", "legacy_identity_map"],
    relationPattern: "1:1",
    notes: "Administradores autorizados, papéis RBAC e permissões efetivas",
  },
  {
    sourceKey: "sku_counters",
    kind: "root",
    primaryTargetTable: "sku_counters",
    targetTables: ["sku_counters"],
    relationPattern: "1:1",
    notes: "Contadores sequenciais de SKU/códigos preservando maior sequência",
  },

  // 2. Configurações Institucionais e Aparência (N:1 consolidação)
  {
    sourceKey: "public_settings",
    kind: "root",
    primaryTargetTable: "institutional_settings",
    targetTables: ["institutional_settings", "appearance_status_settings"],
    relationPattern: "N:1_consolidation",
    notes: "Consolidado em institutional_settings (setting_scope='public_settings')",
  },
  {
    sourceKey: "appConfig",
    kind: "root",
    primaryTargetTable: "institutional_settings",
    targetTables: ["institutional_settings"],
    relationPattern: "N:1_consolidation",
    notes: "Consolidado em institutional_settings (setting_scope='app_config')",
  },
  {
    sourceKey: "settings",
    kind: "root",
    primaryTargetTable: "institutional_settings",
    targetTables: ["institutional_settings", "appearance_status_settings"],
    relationPattern: "N:1_consolidation",
    notes: "Consolidado em institutional_settings (setting_scope='settings') + appearance_status_settings",
  },
  {
    sourceKey: "crmSettings",
    kind: "root",
    primaryTargetTable: "institutional_settings",
    targetTables: ["institutional_settings"],
    relationPattern: "N:1_consolidation",
    notes: "Consolidado em institutional_settings (setting_scope='crm_settings')",
  },

  // 3. Mídia e Taxonomias
  {
    sourceKey: "storage/metadata",
    kind: "storage",
    primaryTargetTable: "media_files",
    targetTables: ["media_files", "personalization_files"],
    relationPattern: "metadata_enrichment",
    notes: "Índice de metadados e SHA-256 do Storage para preservar referências e storage_path",
  },
  {
    sourceKey: "media_folders",
    kind: "root",
    primaryTargetTable: "media_folders",
    targetTables: ["media_folders"],
    relationPattern: "1:1",
    notes: "Pastas de mídia (com resolução em 2 passos para parent_folder_id)",
  },
  {
    sourceKey: "media_files",
    kind: "root",
    primaryTargetTable: "media_files",
    targetTables: ["media_files"],
    relationPattern: "1:1",
    notes: "Arquivos da central de mídia enriquecidos com metadados do Storage",
  },
  {
    sourceKey: "product_categories",
    kind: "root",
    primaryTargetTable: "product_categories",
    targetTables: ["product_categories"],
    relationPattern: "1:1",
    notes: "Categorias de catálogo",
  },
  {
    sourceKey: "product_subcategories",
    kind: "root",
    primaryTargetTable: "product_subcategories",
    targetTables: ["product_subcategories"],
    relationPattern: "1:1",
    notes: "Subcategorias vinculadas a product_categories",
  },
  {
    sourceKey: "product_types",
    kind: "root",
    primaryTargetTable: "product_types",
    targetTables: ["product_types"],
    relationPattern: "1:1",
    notes: "Tipos de produto",
  },
  {
    sourceKey: "insumo_categories",
    kind: "root",
    primaryTargetTable: "insumo_categories",
    targetTables: ["insumo_categories"],
    relationPattern: "1:1",
    notes: "Categorias de insumos",
  },
  {
    sourceKey: "insumo_subcategories",
    kind: "root",
    primaryTargetTable: "insumo_subcategories",
    targetTables: ["insumo_subcategories"],
    relationPattern: "1:1",
    notes: "Subcategorias de insumos",
  },
  {
    sourceKey: "suppliers",
    kind: "root",
    primaryTargetTable: "suppliers",
    targetTables: ["suppliers"],
    relationPattern: "1:1",
    notes: "Fornecedores de insumos e compras",
  },
  {
    sourceKey: "equipamentos",
    kind: "root",
    primaryTargetTable: "equipments",
    targetTables: ["equipments", "equipment_maintenances"],
    relationPattern: "1:N_split",
    notes: "Equipamentos + histórico de manutenções",
  },

  // 4. Estoque: Insumos e Componentes (N:1 consolidação + receitas de composição)
  {
    sourceKey: "insumos",
    kind: "root",
    primaryTargetTable: "insumos",
    targetTables: ["insumos"],
    relationPattern: "N:1_consolidation",
    notes: "Insumos base (classification='insumo', NUMERIC(18,6) para custo unitário)",
  },
  {
    sourceKey: "componentes",
    kind: "root",
    primaryTargetTable: "insumos",
    targetTables: ["insumos", "component_composition_items"],
    relationPattern: "N:1_consolidation",
    notes: "Componentes fabricados consolidados em insumos (classification='componente') + component_composition_items",
  },

  // 5. Catálogo, Adicionais, Campanhas e Promoções
  {
    sourceKey: "addons",
    kind: "root",
    primaryTargetTable: "addons",
    targetTables: ["addons"],
    relationPattern: "1:1",
    notes: "Adicionais de personalização e acabamento",
  },
  {
    sourceKey: "products",
    kind: "root",
    primaryTargetTable: "products",
    targetTables: [
      "products",
      "product_variation_groups",
      "product_variation_options",
      "product_variation_combinations",
      "product_wholesale_tiers",
      "product_available_addons",
      "product_kit_items",
      "product_recipe_insumos",
      "product_equipments",
    ],
    relationPattern: "1:N_split",
    notes: "Produtos/Kits desmembrados em 9 tabelas relacionais (2º passo para kit_items)",
  },
  {
    sourceKey: "product_collections",
    kind: "root",
    primaryTargetTable: "product_collections",
    targetTables: ["product_collections", "product_collection_items"],
    relationPattern: "1:N_split",
    notes: "Coleções de produtos + vínculos ordenados",
  },
  {
    sourceKey: "campaigns",
    kind: "root",
    primaryTargetTable: "campaigns",
    targetTables: ["campaigns", "campaign_products"],
    relationPattern: "N:1_consolidation",
    notes: "Campanhas consolidadas com product_campaigns",
  },
  {
    sourceKey: "product_campaigns",
    kind: "root",
    primaryTargetTable: "campaigns",
    targetTables: ["campaigns", "campaign_products"],
    relationPattern: "N:1_consolidation",
    notes: "Campanhas de produto consolidadas em campaigns + campaign_products",
  },
  {
    sourceKey: "promotional_campaigns",
    kind: "root",
    primaryTargetTable: "promotional_campaigns",
    targetTables: ["promotional_campaigns", "promotional_campaign_products"],
    relationPattern: "1:N_split",
    notes: "Campanhas promocionais sazonais + produtos participantes",
  },
  {
    sourceKey: "datas_comemorativas",
    kind: "root",
    primaryTargetTable: "commemorative_dates",
    targetTables: ["commemorative_dates"],
    relationPattern: "1:1",
    notes: "Calendário comemorativo com vínculo opcional a produto exclusivo",
  },
  {
    sourceKey: "coupons",
    kind: "root",
    primaryTargetTable: "coupons",
    targetTables: ["coupons"],
    relationPattern: "1:1",
    notes: "Cupons de desconto",
  },
  {
    sourceKey: "prizes",
    kind: "root",
    primaryTargetTable: "prizes",
    targetTables: ["prizes"],
    relationPattern: "1:1",
    notes: "Prêmios / roleta promocional",
  },

  // 6. Clientes, CRM e Identidade PJ (CNPJ compartilhado por departamento)
  {
    sourceKey: "customers",
    kind: "root",
    primaryTargetTable: "customers",
    targetTables: [
      "customers",
      "customer_contacts",
      "customer_addresses",
      "customer_notes",
      "customer_favorites",
      "carts",
      "cart_items",
    ],
    relationPattern: "1:N_split",
    notes: "Clientes PF/PJ com isolamento por (cpf_cnpj, department_key) + contatos, endereços, notas, favoritos e carrinho",
  },
  {
    sourceKey: "memories",
    kind: "root",
    primaryTargetTable: "customer_memories",
    targetTables: ["customer_memories"],
    relationPattern: "1:1",
    notes: "Memórias e datas comemorativas de clientes",
  },
  {
    sourceKey: "pending_ownership_challenges",
    kind: "root",
    primaryTargetTable: "pending_ownership_challenges",
    targetTables: ["pending_ownership_challenges"],
    relationPattern: "1:1",
    notes: "Desafios de titularidade pendentes",
  },

  // 7. Arquivos de Personalização e Pedidos (Core Relacional)
  {
    sourceKey: "personalization_files",
    kind: "root",
    primaryTargetTable: "personalization_files",
    targetTables: ["personalization_files"],
    relationPattern: "1:1",
    notes: "Arquivos privados de personalização (pf_*) com preservação de storage_path e sha256",
  },
  {
    sourceKey: "orders",
    kind: "root",
    primaryTargetTable: "orders",
    targetTables: [
      "orders",
      "order_items",
      "order_item_units",
      "order_item_personalizations",
      "order_personalization_unit_links",
      "order_production_stages",
      "order_delivery_reschedules",
      "order_equipment_usages",
      "order_payments",
      "order_cost_snapshots",
      "production_losses_reworks",
    ],
    relationPattern: "1:N_split",
    notes: "Pedidos desmembrados em itens, unidades, personalizações, links, etapas, reagendamentos, pagamentos, custos e perdas",
  },
  {
    sourceKey: "orders/versions",
    kind: "subcollection",
    primaryTargetTable: "order_versions",
    targetTables: ["order_versions"],
    relationPattern: "1:1",
    notes: "Subcoleção orders/*/versions -> order_versions",
  },
  {
    sourceKey: "customer_completion_tokens",
    kind: "root",
    primaryTargetTable: "customer_completion_tokens",
    targetTables: ["customer_completion_tokens"],
    relationPattern: "1:1",
    notes: "Tokens de conclusão de cadastro vinculados a cliente e pedido",
  },

  // 8. Produção, Compras, Movimentações e Financeiro
  {
    sourceKey: "productionBatches",
    kind: "root",
    primaryTargetTable: "production_batches",
    targetTables: ["production_batches", "production_batch_orders"],
    relationPattern: "1:N_split",
    notes: "Lotes de produção + pedidos vinculados",
  },
  {
    sourceKey: "checklist",
    kind: "root",
    primaryTargetTable: "production_checklist_items",
    targetTables: ["production_checklist_items"],
    relationPattern: "1:1",
    notes: "Checklist operacional diário de produção",
  },
  {
    sourceKey: "purchase_orders",
    kind: "root",
    primaryTargetTable: "purchase_orders",
    targetTables: ["purchase_orders", "purchase_order_items"],
    relationPattern: "1:N_split",
    notes: "Ordens de compra + itens de compra",
  },
  {
    sourceKey: "insumo_movements",
    kind: "root",
    primaryTargetTable: "stock_movements",
    targetTables: ["stock_movements"],
    relationPattern: "N:1_consolidation",
    notes: "Movimentações de insumos consolidadas em stock_movements (legacy_collection='insumo_movements')",
  },
  {
    sourceKey: "componente_movements",
    kind: "root",
    primaryTargetTable: "stock_movements",
    targetTables: ["stock_movements"],
    relationPattern: "N:1_consolidation",
    notes: "Movimentações de componentes consolidadas em stock_movements (legacy_collection='componente_movements')",
  },
  {
    sourceKey: "finance",
    kind: "root",
    primaryTargetTable: "finance_entries",
    targetTables: ["finance_entries"],
    relationPattern: "1:1",
    notes: "Lançamentos financeiros (receitas, despesas, recebíveis, descontos, estornos)",
  },
  {
    sourceKey: "monthly_profit_history",
    kind: "root",
    primaryTargetTable: "monthly_profit_history",
    targetTables: ["monthly_profit_history"],
    relationPattern: "1:1",
    notes: "Histórico consolidado mensal de lucro",
  },
  {
    sourceKey: "payment_settlements",
    kind: "root",
    primaryTargetTable: "payment_settlements",
    targetTables: ["payment_settlements"],
    relationPattern: "1:1",
    notes: "Liquidações idempotentes de pagamento (Mercado Pago / PIX / manual)",
  },
  {
    sourceKey: "payment_reconciliation_pending",
    kind: "root",
    primaryTargetTable: "payment_reconciliation_pending",
    targetTables: ["payment_reconciliation_pending"],
    relationPattern: "1:1",
    notes: "Pendências de conciliação de pagamento",
  },
  {
    sourceKey: "pending_debt_review_alerts",
    kind: "root",
    primaryTargetTable: "pending_debt_review_alerts",
    targetTables: ["pending_debt_review_alerts"],
    relationPattern: "1:1",
    notes: "Alertas de revisão de débito em checkout",
  },

  // 9. Listas de Presentes, Avaliações, Links Rastreáveis, Notificações e Auditoria
  {
    sourceKey: "giftLists",
    kind: "root",
    primaryTargetTable: "gift_lists",
    targetTables: ["gift_lists", "gift_list_items"],
    relationPattern: "1:N_split",
    notes: "Listas de presentes + itens",
  },
  {
    sourceKey: "reviews",
    kind: "root",
    primaryTargetTable: "reviews",
    targetTables: ["reviews"],
    relationPattern: "1:1",
    notes: "Avaliações de produtos",
  },
  {
    sourceKey: "feedbacks",
    kind: "root",
    primaryTargetTable: "feedbacks",
    targetTables: ["feedbacks"],
    relationPattern: "1:1",
    notes: "Depoimentos e feedbacks de clientes",
  },
  {
    sourceKey: "suggestions",
    kind: "root",
    primaryTargetTable: "suggestions",
    targetTables: ["suggestions"],
    relationPattern: "1:1",
    notes: "Sugestões enviadas",
  },
  {
    sourceKey: "checkout_funnel_logs",
    kind: "root",
    primaryTargetTable: "checkout_funnel_logs",
    targetTables: ["checkout_funnel_logs"],
    relationPattern: "1:1",
    notes: "Eventos do funil de checkout",
  },
  {
    sourceKey: "trackable_links",
    kind: "root",
    primaryTargetTable: "trackable_links",
    targetTables: ["trackable_links"],
    relationPattern: "1:1",
    notes: "Links rastreáveis de campanhas e canais",
  },
  {
    sourceKey: "trackable_links/events",
    kind: "subcollection",
    primaryTargetTable: "trackable_link_events",
    targetTables: ["trackable_link_events"],
    relationPattern: "1:1",
    notes: "Subcoleção trackable_links/*/events -> trackable_link_events",
  },
  {
    sourceKey: "trackable_links/daily_uniques",
    kind: "subcollection",
    primaryTargetTable: "trackable_link_daily_uniques",
    targetTables: ["trackable_link_daily_uniques"],
    relationPattern: "1:1",
    notes: "Subcoleção trackable_links/*/daily_uniques -> trackable_link_daily_uniques",
  },
  {
    sourceKey: "system_notifications",
    kind: "root",
    primaryTargetTable: "system_notifications",
    targetTables: ["system_notifications"],
    relationPattern: "1:1",
    notes: "Notificações operacionais e alertas internos",
  },
  {
    sourceKey: "telegram_dedup",
    kind: "root",
    primaryTargetTable: "telegram_dedup",
    targetTables: ["telegram_dedup"],
    relationPattern: "1:1",
    notes: "Chaves de deduplicação do bot Telegram",
  },
  {
    sourceKey: "telegram_logs",
    kind: "root",
    primaryTargetTable: "telegram_logs",
    targetTables: ["telegram_logs"],
    relationPattern: "1:1",
    notes: "Histórico de envios Telegram",
  },
  {
    sourceKey: "events",
    kind: "root",
    primaryTargetTable: "operational_events",
    targetTables: ["operational_events"],
    relationPattern: "1:1",
    notes: "Eventos operacionais de agenda/produção",
  },
  {
    sourceKey: "audit_logs",
    kind: "root",
    primaryTargetTable: "audit_logs",
    targetTables: ["audit_logs"],
    relationPattern: "1:1",
    notes: "Trilha completa de auditoria administrativa",
  },
] as const;
