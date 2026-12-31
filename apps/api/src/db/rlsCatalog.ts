import type { AdminModule } from "@lapallyra/contracts";

export type RlsTier =
  | "PUBLIC"
  | "CUSTOMER_PRIVATE"
  | "STAFF_RBAC"
  | "BACKEND_EXCLUSIVE";

export interface TableRlsSpec {
  table: string;
  tier: RlsTier;
  rbacModule?: AdminModule;
  policies: string[];
  description: string;
  financialLockTrigger?: string;
}

export interface StorageBucketSpec {
  id:
    | "public-catalog"
    | "public-media"
    | "private-personalization"
    | "private-documents";
  publicRead: boolean;
  maxSizeBytes: number;
  directSignedUploadMaxBytes: number;
  allowedMimeTypes: readonly ("image/png" | "image/jpeg" | "image/webp" | "application/pdf")[];
  preservesPngAlpha: boolean;
  allowedPathPrefixes: readonly string[];
  writeRoles: readonly ("ADMINISTRADOR" | "ATENDIMENTO" | "PRODUCAO" | "FINANCEIRO" | "CUSTOMER_OWNER" | "BACKEND")[];
  readAuthorization: string;
}

export const PURPOSE_SIZE_LIMITS_BYTES = {
  pixThermalPngMaxBytes: 2 * 1024 * 1024, // 2 MB PNG PIX térmico
  personalizationProxyMaxBytes: 5 * 1024 * 1024, // 5 MB personalizações via proxy
  personalizationSignedMaxBytes: 5 * 1024 * 1024, // 5 MB personalizações via Signed Upload
  publicCatalogMaxBytes: 20 * 1024 * 1024, // 20 MB catálogo público (mídias gerais)
  publicMediaMaxBytes: 20 * 1024 * 1024, // 20 MB mídias / PDFs institucionais públicos
  adminMediaProxyMaxBytes: 20 * 1024 * 1024, // 20 MB mídias gerais admin
  privateDocumentsMaxBytes: 20 * 1024 * 1024, // 20 MB documentos privados / mídias autorizadas
} as const;

export type StorageBucketId = StorageBucketSpec["id"];

export const SUPABASE_STORAGE_BUCKETS: Record<StorageBucketId, StorageBucketSpec> = {
  "public-catalog": {
    id: "public-catalog",
    publicRead: true,
    maxSizeBytes: PURPOSE_SIZE_LIMITS_BYTES.publicCatalogMaxBytes, // 20 MB
    directSignedUploadMaxBytes: PURPOSE_SIZE_LIMITS_BYTES.publicCatalogMaxBytes,
    allowedMimeTypes: ["image/png", "image/jpeg", "image/webp"],
    preservesPngAlpha: true,
    allowedPathPrefixes: ["products/", "variations/", "kits/", "addons/", "collections/"],
    writeRoles: ["ADMINISTRADOR", "PRODUCAO", "BACKEND"],
    readAuthorization: "Leitura pública comercial apenas para mídias ativas do catálogo.",
  },
  "public-media": {
    id: "public-media",
    publicRead: true,
    maxSizeBytes: PURPOSE_SIZE_LIMITS_BYTES.publicMediaMaxBytes, // 20 MB
    directSignedUploadMaxBytes: PURPOSE_SIZE_LIMITS_BYTES.publicMediaMaxBytes,
    allowedMimeTypes: ["image/png", "image/jpeg", "image/webp", "application/pdf"],
    preservesPngAlpha: true,
    allowedPathPrefixes: [
      "banners/",
      "campaigns/",
      "branding/",
      "media-center/",
      "commemorative/",
      "reviews/",
      "institutional/",
    ],
    writeRoles: ["ADMINISTRADOR", "BACKEND"],
    readAuthorization:
      "Leitura pública autorizada para campanhas, banners, identidade visual e PDFs institucionais públicos (apenas em institutional/).",
  },
  "private-personalization": {
    id: "private-personalization",
    publicRead: false,
    maxSizeBytes: PURPOSE_SIZE_LIMITS_BYTES.personalizationProxyMaxBytes, // 5 MB (padronizado em todos os métodos)
    directSignedUploadMaxBytes: PURPOSE_SIZE_LIMITS_BYTES.personalizationSignedMaxBytes, // 5 MB via Signed Upload direto para o bucket
    allowedMimeTypes: ["image/png", "image/jpeg", "image/webp"],
    preservesPngAlpha: true,
    allowedPathPrefixes: ["orders/", "sessions/", "art-approvals/", "customers/"],
    writeRoles: ["ADMINISTRADOR", "ATENDIMENTO", "PRODUCAO", "CUSTOMER_OWNER", "BACKEND"],
    readAuthorization:
      "Bucket privado: acesso somente via Signed URL temporária após validar titularidade do cliente/sessão ou equipe (orders/production).",
  },
  "private-documents": {
    id: "private-documents",
    publicRead: false,
    maxSizeBytes: PURPOSE_SIZE_LIMITS_BYTES.privateDocumentsMaxBytes, // 20 MB via Signed Upload direto
    directSignedUploadMaxBytes: PURPOSE_SIZE_LIMITS_BYTES.privateDocumentsMaxBytes,
    allowedMimeTypes: ["application/pdf", "image/png", "image/jpeg", "image/webp"],
    preservesPngAlpha: true,
    allowedPathPrefixes: ["receipts/", "fiscal/", "pix/", "b2b/", "backups/", "orders/"],
    writeRoles: ["ADMINISTRADOR", "FINANCEIRO", "ATENDIMENTO", "CUSTOMER_OWNER", "BACKEND"],
    readAuthorization:
      "Bucket estritamente privado: comprovantes, PDFs fiscais e documentos acessíveis apenas ao titular autenticado ou financeiro/admin via Signed URL temporária.",
  },
};

export const ALL_88_TABLES_RLS_CATALOG: readonly TableRlsSpec[] = [
  // =========================================================================
  // 1. PÚBLICAS (27 tabelas — catálogo ativo e informações comerciais públicas)
  // =========================================================================
  {
    table: "product_categories",
    tier: "PUBLIC",
    rbacModule: "products",
    policies: ["public_catalog_select_active", "staff_products_write"],
    description: "Categorias ativas visíveis ao público; escrita via RBAC products.",
  },
  {
    table: "product_subcategories",
    tier: "PUBLIC",
    rbacModule: "products",
    policies: ["public_catalog_select_active", "staff_products_write"],
    description: "Subcategorias ativas visíveis ao público; escrita via RBAC products.",
  },
  {
    table: "product_types",
    tier: "PUBLIC",
    rbacModule: "products",
    policies: ["public_catalog_select_active", "staff_products_write"],
    description: "Tipos de produto ativos visíveis ao público; escrita via RBAC products.",
  },
  {
    table: "products",
    tier: "PUBLIC",
    rbacModule: "products",
    policies: ["public_products_select_visible", "staff_products_write"],
    description: "Produtos ativos e visíveis no catálogo ao público; rascunhos/ocultos apenas para staff.",
  },
  {
    table: "product_variation_groups",
    tier: "PUBLIC",
    rbacModule: "products",
    policies: ["public_child_visible_product_select", "staff_products_write"],
    description: "Grupos de variação visíveis quando vinculados a produto público ativo.",
  },
  {
    table: "product_variation_options",
    tier: "PUBLIC",
    rbacModule: "products",
    policies: ["public_variation_options_select", "staff_products_write"],
    description: "Opções de variação ativas de produto público ativo.",
  },
  {
    table: "product_variation_combinations",
    tier: "PUBLIC",
    rbacModule: "products",
    policies: ["public_variation_combinations_select", "staff_products_write"],
    description: "Combinações ativas de variação de produto público ativo.",
  },
  {
    table: "product_wholesale_tiers",
    tier: "PUBLIC",
    rbacModule: "products",
    policies: ["public_child_visible_product_select", "staff_products_write"],
    description: "Faixas de quantidade/atacado de produtos públicos ativos.",
  },
  {
    table: "addons",
    tier: "PUBLIC",
    rbacModule: "addons",
    policies: ["public_catalog_select_active", "staff_addons_write"],
    description: "Adicionais ativos visíveis ao público; escrita via RBAC addons.",
  },
  {
    table: "product_available_addons",
    tier: "PUBLIC",
    rbacModule: "products",
    policies: ["public_available_addons_select", "staff_products_write"],
    description: "Vínculos de adicionais ativos em produtos visíveis.",
  },
  {
    table: "product_kit_items",
    tier: "PUBLIC",
    rbacModule: "kits",
    policies: ["public_kit_items_select", "staff_kits_write"],
    description: "Itens componentes de kits visíveis ao público.",
  },
  {
    table: "product_collections",
    tier: "PUBLIC",
    rbacModule: "collections",
    policies: ["public_catalog_select_active", "staff_collections_write"],
    description: "Coleções ativas públicas.",
  },
  {
    table: "product_collection_items",
    tier: "PUBLIC",
    rbacModule: "collections",
    policies: ["public_collection_items_select", "staff_collections_write"],
    description: "Produtos vinculados a coleções ativas.",
  },
  {
    table: "campaigns",
    tier: "PUBLIC",
    rbacModule: "campaigns",
    policies: ["public_catalog_select_active", "staff_campaigns_write"],
    description: "Campanhas ativas visíveis ao público.",
  },
  {
    table: "campaign_products",
    tier: "PUBLIC",
    rbacModule: "campaigns",
    policies: ["public_campaign_products_select", "staff_campaigns_write"],
    description: "Produtos de campanhas ativas.",
  },
  {
    table: "promotional_campaigns",
    tier: "PUBLIC",
    rbacModule: "promotional_campaigns",
    policies: ["public_catalog_select_active", "staff_promo_campaigns_write"],
    description: "Campanhas promocionais ativas.",
  },
  {
    table: "promotional_campaign_products",
    tier: "PUBLIC",
    rbacModule: "promotional_campaigns",
    policies: ["public_promo_campaign_products_select", "staff_promo_campaigns_write"],
    description: "Produtos de campanhas promocionais ativas.",
  },
  {
    table: "commemorative_dates",
    tier: "PUBLIC",
    rbacModule: "commemorative_dates",
    policies: ["public_catalog_select_active", "staff_commemorative_dates_write"],
    description: "Datas comemorativas ativas.",
  },
  {
    table: "prizes",
    tier: "PUBLIC",
    rbacModule: "prizes",
    policies: ["public_catalog_select_active", "staff_prizes_write"],
    description: "Prêmios ativos visíveis ao público.",
  },
  {
    table: "feedbacks",
    tier: "PUBLIC",
    rbacModule: "feedbacks",
    policies: ["public_feedbacks_select_approved", "staff_feedbacks_write"],
    description: "Depoimentos aprovados públicos; moderação via RBAC feedbacks.",
  },
  {
    table: "reviews",
    tier: "PUBLIC",
    rbacModule: "feedbacks",
    policies: ["public_reviews_select", "owner_or_staff_reviews_write"],
    description: "Avaliações públicas visíveis; autor só edita seu comentário sem alterar admin_reply.",
    financialLockTrigger: "trg_protect_review_server_fields",
  },
  {
    table: "media_folders",
    tier: "PUBLIC",
    rbacModule: "media",
    policies: ["public_media_folders_select", "staff_media_write"],
    description: "Pastas que contêm mídias públicas visíveis; gestão via RBAC media.",
  },
  {
    table: "media_files",
    tier: "PUBLIC",
    rbacModule: "media",
    policies: ["public_media_files_select", "staff_media_write"],
    description: "Apenas mídias em public-catalog/public-media legíveis publicamente.",
  },
  {
    table: "institutional_settings",
    tier: "PUBLIC",
    rbacModule: "settings",
    policies: ["public_institutional_settings_select", "staff_settings_write"],
    description: "Somente setting_scope='public_settings' visível publicamente.",
  },
  {
    table: "appearance_status_settings",
    tier: "PUBLIC",
    rbacModule: "settings",
    policies: ["public_appearance_settings_select", "owner_or_staff_appearance_write"],
    description: "Configurações visuais padrão públicas ou tema pessoal do usuário autenticado.",
  },
  {
    table: "measurement_units",
    tier: "PUBLIC",
    rbacModule: "inventory",
    policies: ["public_catalog_select_active", "staff_inventory_write"],
    description: "Unidades de medida ativas.",
  },
  {
    table: "unit_conversions",
    tier: "PUBLIC",
    rbacModule: "inventory",
    policies: ["public_unit_conversions_select", "staff_inventory_write"],
    description: "Conversões métricas públicas de unidades.",
  },

  // =========================================================================
  // 2. PRIVADAS DO CLIENTE (16 tabelas — titularidade estrita + isolamento PJ)
  // =========================================================================
  {
    table: "customers",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "customers",
    policies: ["customer_self_select_update", "staff_customers_rbac"],
    description:
      "Isolado por id/auth_uid/department_key mesmo com mesmo CNPJ; campos financeiros bloqueados via trigger.",
    financialLockTrigger: "trg_protect_customer_server_fields",
  },
  {
    table: "customer_contacts",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "customers",
    policies: ["customer_owned_rw", "staff_customers_rbac"],
    description: "Contatos do próprio cliente ou departamento PJ.",
  },
  {
    table: "customer_addresses",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "customers",
    policies: ["customer_owned_rw", "staff_customers_rbac"],
    description: "Endereços do próprio cliente ou departamento PJ.",
  },
  {
    table: "customer_memories",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "customers",
    policies: ["customer_owned_rw", "staff_customers_rbac"],
    description: "Datas e preferências comemorativas do cliente titular.",
  },
  {
    table: "carts",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "orders",
    policies: ["customer_owned_rw", "staff_orders_rbac"],
    description: "Carrinhos vinculados à titularidade do cliente.",
  },
  {
    table: "cart_items",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "orders",
    policies: ["customer_cart_items_rw", "staff_orders_rbac"],
    description: "Itens de carrinho protegidos via posse do carrinho pai.",
  },
  {
    table: "customer_favorites",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "customers",
    policies: ["customer_owned_rw", "staff_customers_rbac"],
    description: "Lista de favoritos privada do cliente titular.",
  },
  {
    table: "orders",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "orders",
    policies: ["customer_orders_read_only", "staff_orders_rbac"],
    description:
      "Cliente lê somente próprios pedidos; escrita apenas backend/staff autorizado com trava financeira.",
    financialLockTrigger: "trg_protect_order_financial_fields",
  },
  {
    table: "order_versions",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "orders",
    policies: ["customer_order_children_read_only", "staff_orders_rbac"],
    description: "Histórico de versões visível apenas ao titular do pedido e staff autorizado.",
  },
  {
    table: "order_items",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "orders",
    policies: ["customer_order_children_read_only", "staff_orders_rbac"],
    description: "Itens do pedido legíveis pelo titular; escrita backend/staff.",
  },
  {
    table: "order_item_units",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "production",
    policies: ["customer_order_children_read_only", "staff_orders_production_rbac"],
    description: "Unidades individuais legíveis pelo titular; atualização de checklist pela produção.",
  },
  {
    table: "order_item_personalizations",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "orders",
    policies: ["customer_order_children_read_only", "staff_orders_rbac"],
    description: "Personalizações legíveis pelo titular do pedido.",
  },
  {
    table: "order_personalization_unit_links",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "orders",
    policies: ["customer_pers_links_read_only", "staff_orders_rbac"],
    description: "Vínculos unidade↔personalização protegidos pela titularidade do pedido.",
  },
  {
    table: "personalization_files",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "orders",
    policies: ["customer_pers_files_read_only", "staff_orders_read", "backend_exclusive_write"],
    description: "Arquivos privados vinculados a pedidos do titular; escrita exclusiva do backend.",
  },
  {
    table: "gift_lists",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "gift_lists",
    policies: ["customer_gift_lists_rw", "staff_gift_lists_rbac"],
    description: "Listas de presentes administráveis apenas pelo cliente dono ou staff autorizado.",
  },
  {
    table: "gift_list_items",
    tier: "CUSTOMER_PRIVATE",
    rbacModule: "gift_lists",
    policies: ["customer_gift_list_items_rw", "staff_gift_lists_rbac"],
    description: "Itens das listas de presentes protegidos via titularidade da lista.",
  },

  // =========================================================================
  // 3. ADMINISTRATIVAS RBAC (31 tabelas — equipe ativa conforme matriz Etapa 05A)
  // =========================================================================
  {
    table: "companies",
    tier: "STAFF_RBAC",
    rbacModule: "settings",
    policies: ["staff_any_read", "admin_or_backend_write"],
    description: "Empresas e marcas históricas visíveis apenas para equipe ativa; anon bloqueado.",
  },
  {
    table: "customer_notes",
    tier: "STAFF_RBAC",
    rbacModule: "customers",
    policies: ["staff_customers_rbac"],
    description: "Anotações comerciais internas — ocultas de clientes.",
  },
  {
    table: "coupons",
    tier: "STAFF_RBAC",
    rbacModule: "coupons",
    policies: ["staff_coupons_rbac"],
    description: "Cupons gerenciados por staff; aplicação pública ocorre via validação backend.",
  },
  {
    table: "insumo_categories",
    tier: "STAFF_RBAC",
    rbacModule: "inventory",
    policies: ["staff_inventory_rbac"],
    description: "Categorias de insumos restritas a estoque/produção.",
  },
  {
    table: "insumo_subcategories",
    tier: "STAFF_RBAC",
    rbacModule: "inventory",
    policies: ["staff_inventory_rbac"],
    description: "Subcategorias de insumos restritas a estoque/produção.",
  },
  {
    table: "suppliers",
    tier: "STAFF_RBAC",
    rbacModule: "purchases",
    policies: ["staff_purchases_inventory_rbac"],
    description: "Fornecedores restritos a compras/estoque.",
  },
  {
    table: "insumos",
    tier: "STAFF_RBAC",
    rbacModule: "inventory",
    policies: ["staff_inventory_components_rbac"],
    description: "Insumos e componentes restritos a estoque/componentes.",
  },
  {
    table: "component_composition_items",
    tier: "STAFF_RBAC",
    rbacModule: "components",
    policies: ["staff_components_inventory_rbac"],
    description: "Composição de insumos fabricados restrita a componentes/estoque.",
  },
  {
    table: "product_recipe_insumos",
    tier: "STAFF_RBAC",
    rbacModule: "products",
    policies: ["staff_products_inventory_rbac"],
    description: "Ficha técnica BOM protegida para equipe de produto/estoque.",
  },
  {
    table: "purchase_orders",
    tier: "STAFF_RBAC",
    rbacModule: "purchases",
    policies: ["staff_purchases_rbac"],
    description: "Ordens de compra restritas a compras/admin.",
  },
  {
    table: "purchase_order_items",
    tier: "STAFF_RBAC",
    rbacModule: "purchases",
    policies: ["staff_purchases_rbac"],
    description: "Itens de ordens de compra restritos a compras/admin.",
  },
  {
    table: "stock_movements",
    tier: "STAFF_RBAC",
    rbacModule: "inventory",
    policies: ["staff_inventory_rbac"],
    description: "Movimentações de estoque restritas a estoque/produção.",
  },
  {
    table: "equipments",
    tier: "STAFF_RBAC",
    rbacModule: "inventory",
    policies: ["staff_inventory_production_rbac"],
    description: "Equipamentos restritos a estoque/produção.",
  },
  {
    table: "equipment_maintenances",
    tier: "STAFF_RBAC",
    rbacModule: "inventory",
    policies: ["staff_inventory_production_rbac"],
    description: "Histórico de manutenções de equipamentos.",
  },
  {
    table: "product_equipments",
    tier: "STAFF_RBAC",
    rbacModule: "products",
    policies: ["staff_products_production_rbac"],
    description: "Vínculo produto↔equipamento protegido para equipe.",
  },
  {
    table: "order_equipment_usages",
    tier: "STAFF_RBAC",
    rbacModule: "production",
    policies: ["staff_production_efficiency_rbac"],
    description: "Consumo e depreciação de equipamentos por pedido.",
  },
  {
    table: "production_batches",
    tier: "STAFF_RBAC",
    rbacModule: "production",
    policies: ["staff_production_rbac"],
    description: "Lotes de produção restritos à equipe produtiva.",
  },
  {
    table: "production_batch_orders",
    tier: "STAFF_RBAC",
    rbacModule: "production",
    policies: ["staff_production_rbac"],
    description: "Vínculo lote↔pedido restrito à equipe produtiva.",
  },
  {
    table: "order_production_stages",
    tier: "STAFF_RBAC",
    rbacModule: "production",
    policies: ["staff_production_orders_rbac"],
    description: "Etapas de produção por pedido restritas à operação.",
  },
  {
    table: "production_checklist_items",
    tier: "STAFF_RBAC",
    rbacModule: "production",
    policies: ["staff_production_orders_rbac"],
    description: "Checklist técnico de produção por pedido.",
  },
  {
    table: "order_delivery_reschedules",
    tier: "STAFF_RBAC",
    rbacModule: "deliveries",
    policies: ["staff_deliveries_rbac"],
    description: "Histórico de reagendamentos de entrega.",
  },
  {
    table: "production_losses_reworks",
    tier: "STAFF_RBAC",
    rbacModule: "losses_reworks",
    policies: ["staff_losses_reworks_rbac"],
    description: "Perdas e retrabalhos auditáveis por produção/financeiro/admin.",
  },
  {
    table: "finance_entries",
    tier: "STAFF_RBAC",
    rbacModule: "finance",
    policies: ["staff_finance_rbac"],
    description: "Receitas e despesas restritas exclusivamente a FINANCEIRO e ADMINISTRADOR.",
  },
  {
    table: "order_cost_snapshots",
    tier: "STAFF_RBAC",
    rbacModule: "finance",
    policies: ["staff_finance_reports_read", "backend_or_finance_write"],
    description: "Snapshots de custo unitário restritos a FINANCEIRO/ADMINISTRADOR/backend.",
  },
  {
    table: "monthly_profit_history",
    tier: "STAFF_RBAC",
    rbacModule: "finance",
    policies: ["staff_finance_reports_read", "backend_exclusive_write"],
    description: "Fechamento mensal legível por FINANCEIRO/ADMINISTRADOR; escrita exclusiva backend.",
  },
  {
    table: "admin_users",
    tier: "STAFF_RBAC",
    rbacModule: "users",
    policies: ["staff_self_or_admin_read", "admin_users_manage_rbac"],
    description: "Auto-leitura permitida; gestão e alteração de papéis apenas ADMINISTRADOR/backend.",
    financialLockTrigger: "trg_protect_admin_users_escalation",
  },
  {
    table: "system_notifications",
    tier: "STAFF_RBAC",
    rbacModule: "notifications",
    policies: ["staff_notifications_rbac"],
    description: "Alertas internos e notificações operacionais.",
  },
  {
    table: "trackable_links",
    tier: "STAFF_RBAC",
    rbacModule: "trackable_links",
    policies: ["staff_trackable_links_rbac"],
    description: "Links rastreáveis protegidos via RBAC trackable_links.",
  },
  {
    table: "operational_events",
    tier: "STAFF_RBAC",
    rbacModule: "audit",
    policies: ["staff_audit_orders_read", "backend_exclusive_write"],
    description: "Eventos operacionais legíveis por audit/orders; registro append-only via backend.",
  },
  {
    table: "suggestions",
    tier: "STAFF_RBAC",
    rbacModule: "notifications",
    policies: ["staff_notifications_rbac", "authenticated_or_backend_insert"],
    description: "Caixa de sugestões: envio controlado, triagem exclusiva para equipe.",
  },
  {
    table: "pending_debt_review_alerts",
    tier: "STAFF_RBAC",
    rbacModule: "finance",
    policies: ["staff_finance_alerts_rbac"],
    description: "Alertas de saldo pendente legado para revisão exclusiva do FINANCEIRO/ADMIN.",
  },

  // =========================================================================
  // 4. EXCLUSIVAS DO BACKEND (14 tabelas — service_role / backend somente)
  // =========================================================================
  {
    table: "legacy_firebase_mappings",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Mapeamento histórico interno de migração; proibido acesso direto via cliente.",
  },
  {
    table: "order_payments",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Ledger de pagamentos Mercado Pago / PIX; manipulação exclusiva do servidor.",
  },
  {
    table: "payment_settlements",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Idempotência financeira e liquidações de pagamentos.",
  },
  {
    table: "payment_reconciliation_pending",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Fila crítica de divergências e conciliação de pagamentos.",
  },
  {
    table: "legacy_identity_map",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Vínculo sensível Firebase UID ↔ Supabase UID.",
  },
  {
    table: "sku_counters",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Contadores atômicos sequenciais MD/PRD/INS/CMP/EQP/LOTE.",
  },
  {
    table: "telegram_dedup",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Deduplicação idempotente de alertas Telegram.",
  },
  {
    table: "telegram_logs",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Logs internos de despacho Telegram.",
  },
  {
    table: "trackable_link_events",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Eventos granulares de cliques (contém hashes/IPs; exclusivo servidor).",
  },
  {
    table: "trackable_link_daily_uniques",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Deduplicação diária de visitantes únicos.",
  },
  {
    table: "audit_logs",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Trilha sensível de auditoria administrativa e acessos.",
  },
  {
    table: "checkout_funnel_logs",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Telemetria e erros do funil de checkout.",
  },
  {
    table: "customer_completion_tokens",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Tokens hash de links temporários de complementação cadastral.",
  },
  {
    table: "pending_ownership_challenges",
    tier: "BACKEND_EXCLUSIVE",
    policies: ["backend_service_role_only"],
    description: "Desafios OTP e hashes de verificação de titularidade/recuperação.",
  },
] as const;

export const RLS_CATALOG_BY_TABLE = Object.fromEntries(
  ALL_88_TABLES_RLS_CATALOG.map((item) => [item.table, item])
) as Record<string, TableRlsSpec>;
