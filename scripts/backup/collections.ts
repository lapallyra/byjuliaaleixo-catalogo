/**
 * Catálogo consolidado de coleções e subcoleções do Firestore (Etapas 01A e 01B).
 * Usado pelo mecanismo de backup integral para garantir cobertura total,
 * incluindo todas as coleções ausentes no BackupTab.tsx e coleções exclusivas
 * do backend (personalization_files, telegram_dedup).
 *
 * O exportador também executa descoberta dinâmica (listCollections) na raiz e em
 * cada documento para capturar qualquer coleção ou subcoleção legada adicional.
 */

export const OFFICIAL_FIREBASE_CONFIG = {
  projectId: "gen-lang-client-0841512066",
  firestoreDatabaseId: "ai-studio-c4cc2b71-da7b-4f2b-a88e-7badffe10d83",
  storageBucket: "gen-lang-client-0841512066.firebasestorage.app",
} as const;

export const HISTORICAL_COMPANY_IDS = [
  "madrinha",
  "pallyra",
  "guennita",
  "mimada",
  "tuttymimo",
] as const;

export const BACKUP_TAB_LEGACY_COLLECTIONS = [
  "customers",
  "orders",
  "products",
  "insumos",
  "insumo_movements",
  "finance",
  "settings",
  "admin_users",
  "product_collections",
  "product_campaigns",
  "datas_comemorativas",
  "giftLists",
  "prizes",
  "coupons",
] as const;

export const ALL_KNOWN_ROOT_COLLECTIONS = [
  // Identidade e Permissões
  "admin_users",

  // Catálogo, Vitrine e Taxonomia de Produtos
  "products",
  "addons",
  "prizes",
  "coupons",
  "product_collections",
  "product_campaigns",
  "campaigns",
  "promotional_campaigns",
  "datas_comemorativas",
  "product_categories",
  "product_subcategories",
  "product_types",
  "media_folders",
  "media_files",

  // Configurações
  "public_settings",
  "appConfig",
  "settings",
  "crmSettings",

  // Clientes, CRM e Verificações
  "customers",
  "customer_completion_tokens",
  "memories",
  "pending_debt_review_alerts",
  "pending_ownership_challenges",

  // Pedidos e Listas de Presentes
  "orders",
  "giftLists",

  // Produção, Estoque, Compras e Equipamentos
  "insumos",
  "insumo_movements",
  "insumo_categories",
  "insumo_subcategories",
  "componentes",
  "componente_movements",
  "purchase_orders",
  "suppliers",
  "equipamentos",
  "productionBatches",
  "sku_counters",
  "checklist",
  "events",

  // Financeiro, Pagamentos e Conciliação
  "finance",
  "monthly_profit_history",
  "payment_settlements",
  "payment_reconciliation_pending",

  // Marketing, Avaliações e Links Rastreáveis
  "suggestions",
  "checkout_funnel_logs",
  "feedbacks",
  "reviews",
  "trackable_links",

  // Arquivos Privados e Notificações (inclui coleções não declaradas em firestore.rules)
  "personalization_files",
  "system_notifications",
  "telegram_logs",
  "telegram_dedup",

  // Auditoria
  "audit_logs",
] as const;

export const KNOWN_SUBCOLLECTIONS_BY_PARENT: Record<string, readonly string[]> = {
  orders: ["versions"],
  trackable_links: ["events", "daily_uniques"],
};

export const KNOWN_STORAGE_PREFIXES = {
  public: [
    "products/",
    "kits/",
    "addons/",
    "catalogos/",
    "campaigns/",
    "collections/",
    "promotional_campaigns/",
    "datas_comemorativas/",
    "sobrenos/",
    "pix/",
    "media_center/",
  ],
  private: [
    "sales_personalization/",
    "orders/",
    "order_pdfs/",
    "orcamentos/",
    "documents/",
    "receipts/",
    "private/",
  ],
  legacy: [
    "produtos/guennita/",
    "produtos/mimada/",
    "produtos/pallyra/",
    "pix/1779211108135",
  ],
} as const;

export const CONFIG_SNAPSHOT_FILES = [
  "firestore.rules",
  "storage.rules",
  "firestore.indexes.json",
  "firebase-blueprint.json",
  "firebase.json",
  "package.json",
  "package-lock.json",
  "tsconfig.base.json",
  "tsconfig.json",
  "apps/site/vercel.json",
  "apps/site/vite.config.ts",
  "apps/admin/vercel.json",
  "apps/admin/vite.config.ts",
  "apps/api/vercel.json",
] as const;
