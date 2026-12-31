import { sql, relations } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// -----------------------------------------------------------------------------
// Helpers de Fuso Horário (America/Sao_Paulo) & Tipos Monetários
// -----------------------------------------------------------------------------
export const SAO_PAULO_TIMEZONE = "America/Sao_Paulo";

const tzTimestamp = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date" });

const money = (name: string) =>
  numeric(name, { precision: 12, scale: 2 });

const qtyDecimal = (name: string) =>
  numeric(name, { precision: 12, scale: 3 });

// Precisão interna mínima de 6 casas decimais para custos, taxas, conversões e quantidades fracionadas
const costDecimal = (name: string) =>
  numeric(name, { precision: 18, scale: 6 });

// =============================================================================
// 1. EMPRESAS, IDENTIFICAÇÃO HISTÓRICA E MAPEAMENTO RASTREÁVEL DO FIREBASE
// =============================================================================

export const companies = pgTable("companies", {
  id: text("id").primaryKey(), // 'madrinha' | 'pallyra' | 'guennita' | 'mimada' | 'tuttymimo' | 'lapallyra'
  displayName: text("display_name").notNull(),
  shortName: text("short_name").notNull(),
  orderPrefix: text("order_prefix").notNull().default("MD"),
  isPrimary: boolean("is_primary").notNull().default(false),
  isHistorical: boolean("is_historical").notNull().default(true),
  active: boolean("active").notNull().default(true),
  createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
});

export const legacyFirebaseMappings = pgTable(
  "legacy_firebase_mappings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    firebaseCollection: text("firebase_collection").notNull(),
    firebaseDocId: text("firebase_doc_id").notNull(),
    postgresTable: text("postgres_table").notNull(),
    postgresRecordId: text("postgres_record_id").notNull(),
    companyId: text("company_id").references(() => companies.id, {
      onDelete: "restrict",
    }),
    legacyCode: text("legacy_code"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    migratedAt: tzTimestamp("migrated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("legacy_firebase_col_doc_uidx").on(
      table.firebaseCollection,
      table.firebaseDocId
    ),
    index("legacy_firebase_pg_idx").on(
      table.postgresTable,
      table.postgresRecordId
    ),
  ]
);

// =============================================================================
// 2. CLIENTES PF/PJ, DEPARTAMENTOS, CONTATOS, ENDEREÇOS, NOTAS E MEMÓRIAS
// =============================================================================

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    code: text("code").notNull(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    authUid: text("auth_uid"),
    personType: text("person_type").notNull().default("PF"), // 'PF' | 'PJ'
    name: text("name").notNull(),
    legalName: text("legal_name"),
    tradeName: text("trade_name"),
    // Nunca aplicar UNIQUE global em cpf_cnpj: múltiplos departamentos PJ compartilham o mesmo CNPJ.
    cpfCnpj: text("cpf_cnpj"),
    department: text("department"),
    departmentKey: text("department_key"), // Normalizado em minúsculas/trim para isolamento único por CNPJ
    parentCnpj: text("parent_cnpj"),
    responsibleName: text("responsible_name"),
    contactLegacy: text("contact_legacy"),
    phone: text("phone"),
    email: text("email"),
    birthDate: text("birth_date"),
    status: text("status").notNull().default("Ativo"),
    avatarUrl: text("avatar_url"),
    totalSpent: money("total_spent").notNull().default("0.00"),
    ordersCount: integer("orders_count").notNull().default(0),
    pendingBalance: money("pending_balance").notNull().default("0.00"),
    lastPurchaseAt: tzTimestamp("last_purchase_at"),
    notes: text("notes"),
    legacyAddressSnapshot: jsonb("legacy_address_snapshot").$type<Record<string, unknown>>(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("customers_company_name_idx").on(table.companyId, table.name),
    index("customers_cpf_cnpj_idx").on(table.cpfCnpj),
    index("customers_auth_uid_idx").on(table.authUid),
    index("customers_email_idx").on(table.email),
    // Garante isolamento entre departamentos PJ que compartilham o mesmo CNPJ
    uniqueIndex("customers_pj_cnpj_dept_uidx")
      .on(table.cpfCnpj, table.departmentKey)
      .where(
        sql`${table.personType} = 'PJ' AND ${table.cpfCnpj} IS NOT NULL AND ${table.departmentKey} IS NOT NULL`
      ),
    check("customers_person_type_chk", sql`${table.personType} IN ('PF', 'PJ')`),
    check("customers_total_spent_chk", sql`${table.totalSpent} >= 0`),
    check("customers_orders_count_chk", sql`${table.ordersCount} >= 0`),
    check("customers_pending_balance_chk", sql`${table.pendingBalance} >= 0`),
  ]
);

export const customerContacts = pgTable(
  "customer_contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    legacyContactId: text("legacy_contact_id"),
    name: text("name"),
    phone: text("phone").notNull(),
    email: text("email"),
    contactType: text("contact_type").notNull().default("Principal"),
    isMain: boolean("is_main").notNull().default(false),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("customer_contacts_customer_idx").on(table.customerId)]
);

export const customerAddresses = pgTable(
  "customer_addresses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    legacyAddressId: text("legacy_address_id"),
    alias: text("alias"),
    zipCode: text("zip_code").notNull(),
    street: text("street").notNull(),
    number: text("number").notNull(),
    complement: text("complement"),
    neighborhood: text("neighborhood").notNull(),
    city: text("city").notNull(),
    state: text("state").notNull(),
    isMain: boolean("is_main").notNull().default(false),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("customer_addresses_customer_idx").on(table.customerId)]
);

export const customerNotes = pgTable(
  "customer_notes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    legacyNoteId: text("legacy_note_id"),
    noteKind: text("note_kind").notNull().default("internal"), // 'internal' | 'commercial' | 'interaction'
    actionType: text("action_type"),
    authorUserId: text("author_user_id"),
    authorName: text("author_name"),
    content: text("content").notNull(),
    recordedAt: tzTimestamp("recorded_at").notNull().defaultNow(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("customer_notes_customer_idx").on(table.customerId)]
);

export const customerMemories = pgTable(
  "customer_memories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    customerEmailSnapshot: text("customer_email_snapshot"),
    customerNameSnapshot: text("customer_name_snapshot"),
    personName: text("person_name").notNull(),
    eventDate: text("event_date").notNull(),
    eventType: text("event_type").notNull(),
    notes: text("notes"),
    giftPreferences: text("gift_preferences"),
    themeOrColors: text("theme_or_colors"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [index("customer_memories_customer_idx").on(table.customerId)]
);

// =============================================================================
// 3. PRODUTOS, TAXONOMIA, VARIAÇÕES, ADICIONAIS, KITS E FAIXAS DE QUANTIDADE
// =============================================================================

export const productCategories = pgTable(
  "product_categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    active: boolean("active").notNull().default(true),
    displayOrder: integer("display_order").notNull().default(0),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("product_categories_company_idx").on(table.companyId, table.normalizedName),
  ]
);

export const productSubcategories = pgTable(
  "product_subcategories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => productCategories.id, { onDelete: "restrict" }),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    active: boolean("active").notNull().default(true),
    displayOrder: integer("display_order").notNull().default(0),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("product_subcategories_cat_idx").on(table.categoryId, table.normalizedName),
  ]
);

export const productTypes = pgTable(
  "product_types",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => productCategories.id, { onDelete: "restrict" }),
    subcategoryId: uuid("subcategory_id")
      .notNull()
      .references(() => productSubcategories.id, { onDelete: "restrict" }),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    active: boolean("active").notNull().default(true),
    displayOrder: integer("display_order").notNull().default(0),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("product_types_subcat_idx").on(table.subcategoryId, table.normalizedName),
  ]
);

export const products = pgTable(
  "products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    code: text("code").notNull(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    productName: text("product_name").notNull(),
    slug: text("slug"),
    description: text("description").notNull().default(""),
    productTypeKind: text("product_type_kind").notNull().default("fabricado"),
    saleMode: text("sale_mode").notNull().default("varejo"), // 'varejo' | 'atacado' | 'ambos'
    isWholesaleEnabled: boolean("is_wholesale_enabled").notNull().default(false),
    wholesalePersonalizationEnabled: boolean("wholesale_personalization_enabled").notNull().default(false),
    wholesalePersonalizationRequired: boolean("wholesale_personalization_required").notNull().default(false),
    wholesalePersonalizationLabel: text("wholesale_personalization_label"),
    wholesalePersonalizationCharLimit: integer("wholesale_personalization_char_limit"),
    retailPrice: money("retail_price").notNull().default("0.00"),
    wholesalePrice: money("wholesale_price").notNull().default("0.00"),
    wholesaleMinQty: integer("wholesale_min_qty").notNull().default(1),
    wholesaleMaxQty: integer("wholesale_max_qty"),
    originalPrice: money("original_price").notNull().default("0.00"),
    currentPrice: money("current_price").notNull().default("0.00"),
    estimatedCost: money("estimated_cost").notNull().default("0.00"),
    manufacturingCost: money("manufacturing_cost").notNull().default("0.00"),
    profitMargin: numeric("profit_margin", { precision: 7, scale: 2 }).notNull().default("0.00"),
    categoryId: uuid("category_id").references(() => productCategories.id, {
      onDelete: "set null",
    }),
    subcategoryId: uuid("subcategory_id").references(() => productSubcategories.id, {
      onDelete: "set null",
    }),
    productTypeId: uuid("product_type_id").references(() => productTypes.id, {
      onDelete: "set null",
    }),
    legacyCategory: text("legacy_category").notNull().default(""),
    legacySubcategory: text("legacy_subcategory").notNull().default(""),
    legacyProductType: text("legacy_product_type"),
    mainImage: text("main_image").notNull().default(""),
    hoverImage: text("hover_image"),
    galleryImages: jsonb("gallery_images").$type<string[]>().notNull().default([]),
    imageSettings: jsonb("image_settings").$type<Record<string, unknown>>(),
    isVisible: boolean("is_visible").notNull().default(true),
    isFeatured: boolean("is_featured").notNull().default(false),
    activeInCatalog: boolean("active_in_catalog").notNull().default(true),
    isExclusive: boolean("is_exclusive").notNull().default(false),
    isLastUnits: boolean("is_last_units").notNull().default(false),
    isKit: boolean("is_kit").notNull().default(false),
    kitType: text("kit_type"), // 'kit_pronto' | 'monte_seu_kit' | null
    kitDiscountPercentage: numeric("kit_discount_percentage", { precision: 5, scale: 2 }),
    stock: integer("stock").notNull().default(0),
    minStock: integer("min_stock").notNull().default(0),
    variationStockMode: text("variation_stock_mode").notNull().default("per_option"),
    productionTimeDays: integer("production_time_days").notNull().default(0),
    productionLeadTimeTiers: jsonb("production_lead_time_tiers").$type<Array<Record<string, unknown>>>(),
    weightGrams: numeric("weight_grams", { precision: 10, scale: 2 }),
    dimensionsCm: jsonb("dimensions_cm").$type<Record<string, number>>(),
    personalizationSchema: jsonb("personalization_schema").$type<Array<Record<string, unknown>>>().notNull().default([]),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
    seoKeywords: text("seo_keywords"),
    displayOrder: integer("display_order").notNull().default(0),
    salesCount: integer("sales_count").notNull().default(0),
    clicksCount: integer("clicks_count").notNull().default(0),
    legacyRawSnapshot: jsonb("legacy_raw_snapshot").$type<Record<string, unknown>>(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("products_company_category_idx").on(table.companyId, table.categoryId),
    index("products_code_idx").on(table.code),
    index("products_slug_idx").on(table.slug),
    check("products_retail_price_chk", sql`${table.retailPrice} >= 0`),
    check("products_wholesale_price_chk", sql`${table.wholesalePrice} >= 0`),
    check("products_sale_mode_chk", sql`${table.saleMode} IN ('varejo', 'atacado', 'ambos')`),
  ]
);

export const productVariationGroups = pgTable(
  "product_variation_groups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    legacyVariationId: text("legacy_variation_id"),
    name: text("name").notNull(),
    unit: text("unit"),
    selectionType: text("selection_type").notNull().default("single"), // 'single' | 'multiple'
    isBasePriceGroup: boolean("is_base_price_group").notNull().default(false),
    displayOrder: integer("display_order").notNull().default(0),
  },
  (table) => [index("product_var_groups_product_idx").on(table.productId)]
);

export const productVariationOptions = pgTable(
  "product_variation_options",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id").notNull(),
    productId: uuid("product_id").notNull(),
    legacyOptionId: text("legacy_option_id"),
    name: text("name").notNull(),
    description: text("description"),
    priceMode: text("price_mode").notNull().default("none"), // 'none' | 'delta' | 'override'
    priceDelta: money("price_delta").notNull().default("0.00"),
    ownPrice: money("own_price"),
    legacyPrice: money("legacy_price").notNull().default("0.00"),
    stockControlled: boolean("stock_controlled").notNull().default(false),
    stock: integer("stock").notNull().default(0),
    reservedStock: integer("reserved_stock").notNull().default(0),
    active: boolean("active").notNull().default(true),
    sku: text("sku"),
    weightGrams: numeric("weight_grams", { precision: 10, scale: 2 }),
    imageUrl: text("image_url"),
    stockId: text("stock_id"),
    displayOrder: integer("display_order").notNull().default(0),
  },
  (table) => [
    index("product_var_options_group_idx").on(table.groupId, table.productId),
    foreignKey({
      name: "prod_var_opt_group_fk",
      columns: [table.groupId],
      foreignColumns: [productVariationGroups.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "prod_var_opt_prod_fk",
      columns: [table.productId],
      foreignColumns: [products.id],
    }).onDelete("cascade"),
  ]
);

export const productVariationCombinations = pgTable(
  "product_variation_combinations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    legacyCombinationId: text("legacy_combination_id"),
    combinationKey: text("combination_key").notNull(),
    label: text("label").notNull(),
    selections: jsonb("selections").$type<Record<string, string>>().notNull(),
    stock: integer("stock").notNull().default(0),
    reservedStock: integer("reserved_stock").notNull().default(0),
    active: boolean("active").notNull().default(true),
    sku: text("sku"),
  },
  (table) => [
    uniqueIndex("product_var_comb_key_uidx").on(table.productId, table.combinationKey),
  ]
);

export const productWholesaleTiers = pgTable(
  "product_wholesale_tiers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    legacyTierId: text("legacy_tier_id"),
    minQty: integer("min_qty").notNull(),
    maxQty: integer("max_qty"),
    unitPrice: money("unit_price").notNull(),
    productionDays: integer("production_days"),
  },
  (table) => [
    index("product_wholesale_tiers_prod_idx").on(table.productId, table.minQty),
    check("product_wholesale_min_qty_chk", sql`${table.minQty} >= 1`),
    check("product_wholesale_price_chk", sql`${table.unitPrice} >= 0`),
  ]
);

export const addons = pgTable(
  "addons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description"),
    price: money("price").notNull().default("0.00"),
    imageUrl: text("image_url").notNull().default(""),
    active: boolean("active").notNull().default(true),
    sourceType: text("source_type").notNull().default("service"), // 'stock' | 'service'
    sourceInsumoLegacyId: text("source_insumo_legacy_id"),
    sourceCode: text("source_code"),
    unit: text("unit"),
    chargeMode: text("charge_mode").notNull().default("per_unit"), // 'per_unit' | 'per_item'
    stock: integer("stock"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("addons_company_active_idx").on(table.companyId, table.active),
    check("addons_price_chk", sql`${table.price} >= 0`),
  ]
);

export const productAvailableAddons = pgTable(
  "product_available_addons",
  {
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    addonId: uuid("addon_id")
      .notNull()
      .references(() => addons.id, { onDelete: "cascade" }),
    displayOrder: integer("display_order").notNull().default(0),
  },
  (table) => [
    primaryKey({ name: "prod_avail_addons_pk", columns: [table.productId, table.addonId] }),
  ]
);

export const productKitItems = pgTable(
  "product_kit_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kitProductId: uuid("kit_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    componentKind: text("component_kind").notNull(), // 'product' | 'insumo' | 'addon'
    targetProductId: uuid("target_product_id").references(() => products.id, {
      onDelete: "restrict",
    }),
    targetAddonId: uuid("target_addon_id").references(() => addons.id, {
      onDelete: "restrict",
    }),
    targetLegacyId: text("target_legacy_id").notNull(),
    quantity: qtyDecimal("quantity").notNull().default("1.000"),
    isOptional: boolean("is_optional").notNull().default(false),
    displayOrder: integer("display_order").notNull().default(0),
  },
  (table) => [
    index("product_kit_items_kit_idx").on(table.kitProductId),
    check("product_kit_items_kind_chk", sql`${table.componentKind} IN ('product', 'insumo', 'addon')`),
    check("product_kit_items_qty_chk", sql`${table.quantity} > 0`),
  ]
);

// =============================================================================
// 4. ARQUIVOS PRIVADOS, PEDIDOS, ITENS, VERSÕES, UNIDADES E PERSONALIZAÇÕES
// =============================================================================

export const personalizationFiles = pgTable(
  "personalization_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fileId: text("file_id").notNull().unique(), // pf_<32 hex>
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    storageBucket: text("storage_bucket").notNull(),
    storagePath: text("storage_path").notNull(),
    contentType: text("content_type").notNull(),
    ext: text("ext").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    preservesAlpha: boolean("preserves_alpha").notNull().default(true),
    sessionIdHash: text("session_id_hash").notNull(),
    status: text("status").notNull().default("pending"), // 'pending' | 'attached'
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
    expiresAt: tzTimestamp("expires_at"),
  },
  (table) => [index("personalization_files_status_idx").on(table.status)]
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    orderCode: text("order_code").notNull().unique(), // ex: MD12345
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    operationType: text("operation_type").notNull().default("sale"), // 'sale' | 'investment' | 'barter'
    source: text("source").notNull().default("catalog"), // 'catalog' | 'admin'
    status: text("status").notNull().default("novo pedido"),
    paymentStatus: text("payment_status").notNull().default("pending"),
    paymentMode: text("payment_mode"),
    paymentModality: text("payment_modality"),
    paymentMethod: text("payment_method"),
    deliveryType: text("delivery_type").notNull().default("retirada"),
    deliveryStatus: text("delivery_status"),
    approvalStatus: text("approval_status").default("pending"),
    productionStage: text("production_stage"),
    currentVersion: integer("current_version").notNull().default(1),
    priority: text("priority").notNull().default("normal"),
    isWholesale: boolean("is_wholesale").notNull().default(false),
    isEmergency: boolean("is_emergency").notNull().default(false),
    subtotal: money("subtotal").notNull().default("0.00"),
    discount: money("discount").notNull().default("0.00"),
    shippingCost: money("shipping_cost").notNull().default("0.00"),
    pickupFee: money("pickup_fee").notNull().default("0.00"),
    marketplaceTax: money("marketplace_tax").notNull().default("0.00"),
    total: money("total").notNull().default("0.00"),
    paidAmount: money("paid_amount").notNull().default("0.00"),
    remainingAmount: money("remaining_amount").notNull().default("0.00"),
    pendingBalanceAmount: money("pending_balance_amount").notNull().default("0.00"),
    consolidatedTotal: money("consolidated_total").notNull().default("0.00"),
    deliveryDate: text("delivery_date").notNull().default(""),
    estimatedDelivery: text("estimated_delivery"),
    originalDeliveryDate: text("original_delivery_date"),
    isDeliveryRescheduled: boolean("is_delivery_rescheduled").notNull().default(false),
    deliveryRescheduledCount: integer("delivery_rescheduled_count").notNull().default(0),
    retiradaDate: text("retirada_date"),
    retiradaTime: text("retirada_time"),
    productionDate: text("production_date"),
    estimatedProductionDays: integer("estimated_production_days"),
    // Snapshot histórico imutável do cliente PF/PJ no momento do pedido
    customerSnapshot: jsonb("customer_snapshot").$type<Record<string, unknown>>().notNull(),
    observations: text("observations").notNull().default(""),
    customerObservations: text("customer_observations"),
    internalObservations: text("internal_observations"),
    couponCode: text("coupon_code"),
    roulettePrize: text("roulette_prize"),
    idempotencyKeyHash: text("idempotency_key_hash").unique(),
    reviewToken: text("review_token"),
    trackingToken: text("tracking_token"),
    remainingPaymentSlug: text("remaining_payment_slug"),
    mpPreferenceId: text("mp_preference_id"),
    mpPaymentId: text("mp_payment_id"),
    mpCollectorId: text("mp_collector_id"),
    mpPixPaymentId: text("mp_pix_payment_id"),
    legacyDataSnapshot: jsonb("legacy_data_snapshot").$type<Record<string, unknown>>(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("orders_company_created_idx").on(table.companyId, table.createdAt),
    index("orders_company_status_created_idx").on(table.companyId, table.status, table.createdAt),
    index("orders_customer_idx").on(table.customerId),
    index("orders_remaining_slug_idx").on(table.remainingPaymentSlug),
    check("orders_total_chk", sql`${table.total} >= 0`),
    check("orders_paid_amount_chk", sql`${table.paidAmount} >= 0`),
  ]
);

export const orderVersions = pgTable(
  "order_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    legacyFirebaseId: text("legacy_firebase_id"),
    versionNumber: integer("version_number").notNull(),
    author: text("author").notNull().default("admin"), // 'admin' | 'customer'
    comment: text("comment"),
    snapshotData: jsonb("snapshot_data").$type<Record<string, unknown>>().notNull(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("order_versions_order_num_uidx").on(table.orderId, table.versionNumber),
  ]
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    legacyProductId: text("legacy_product_id"),
    lineIndex: integer("line_index").notNull().default(0),
    // Snapshot histórico de produto e preço no ato da venda
    productCodeSnapshot: text("product_code_snapshot").notNull().default(""),
    productNameSnapshot: text("product_name_snapshot").notNull(),
    productTypeSnapshot: text("product_type_snapshot"),
    productSnapshot: jsonb("product_snapshot").$type<Record<string, unknown>>().notNull(),
    quantity: integer("quantity").notNull(),
    baseUnitPrice: money("base_unit_price").notNull().default("0.00"),
    addonsTotal: money("addons_total").notNull().default("0.00"),
    totalItem: money("total_item").notNull().default("0.00"),
    appliedWholesaleTierLabel: text("applied_wholesale_tier_label"),
    variationKey: text("variation_key"),
    selectedVariationsSnapshot: jsonb("selected_variations_snapshot").$type<Array<Record<string, unknown>>>(),
    selectedAddonsSnapshot: jsonb("selected_addons_snapshot").$type<Array<Record<string, unknown>>>(),
    isCustomerSuppliedService: boolean("is_customer_supplied_service").notNull().default(false),
    customerSuppliedProductName: text("customer_supplied_product_name"),
    observations: text("observations"),
    productionStatus: text("production_status"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("order_items_order_idx").on(table.orderId, table.lineIndex),
    check("order_items_qty_chk", sql`${table.quantity} >= 1`),
    check("order_items_total_chk", sql`${table.totalItem} >= 0`),
  ]
);

export const orderItemUnits = pgTable(
  "order_item_units",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "cascade" }),
    unitIndex: integer("unit_index").notNull(), // 1..quantity
    unitCode: text("unit_code"),
    label: text("label").notNull(),
    gender: text("gender").notNull().default("unclassified"), // 'feminino' | 'masculino' | 'unclassified'
    genderConfirmed: boolean("gender_confirmed").notNull().default(false),
    variationLabel: text("variation_label"),
    selectedVariationsSnapshot: jsonb("selected_variations_snapshot").$type<Record<string, string>>(),
    checklistCompleted: boolean("checklist_completed").notNull().default(false),
    checklistLocked: boolean("checklist_locked").notNull().default(false),
    completedAt: tzTimestamp("completed_at"),
    completedBy: text("completed_by"),
    productionStage: text("production_stage"),
    notes: text("notes"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("order_item_units_item_idx_uidx").on(table.orderItemId, table.unitIndex),
    index("order_item_units_order_idx").on(table.orderId),
    check("order_item_units_index_chk", sql`${table.unitIndex} >= 1`),
    check("order_item_units_gender_chk", sql`${table.gender} IN ('feminino', 'masculino', 'unclassified')`),
  ]
);

// Múltiplas personalizações suportando escopo 'individual', 'collective' e 'selected_units'
export const orderItemPersonalizations = pgTable(
  "order_item_personalizations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "cascade" }),
    applicationScope: text("application_scope").notNull().default("collective"), // 'individual' | 'collective' | 'selected_units'
    groupTitle: text("group_title"),
    fieldKey: text("field_key").notNull(),
    fieldType: text("field_type").notNull().default("text"), // 'text' | 'image' | 'select' | 'date' | 'notes'
    label: text("label").notNull(),
    textValue: text("text_value"),
    fileId: uuid("file_id").references(() => personalizationFiles.id, {
      onDelete: "restrict",
    }),
    fileUrlSnapshot: text("file_url_snapshot"),
    notes: text("notes"),
    displayOrder: integer("display_order").notNull().default(0),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("order_item_pers_item_idx").on(table.orderItemId, table.displayOrder),
    index("order_item_pers_order_idx").on(table.orderId),
    check(
      "order_item_pers_scope_chk",
      sql`${table.applicationScope} IN ('individual', 'collective', 'selected_units')`
    ),
  ]
);

export const orderPersonalizationUnitLinks = pgTable(
  "order_personalization_unit_links",
  {
    personalizationId: uuid("personalization_id").notNull(),
    orderItemUnitId: uuid("order_item_unit_id").notNull(),
    customValueOverride: text("custom_value_override"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "order_pers_unit_links_pk",
      columns: [table.personalizationId, table.orderItemUnitId],
    }),
    foreignKey({
      name: "order_pers_unit_links_pers_fk",
      columns: [table.personalizationId],
      foreignColumns: [orderItemPersonalizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "order_pers_unit_links_unit_fk",
      columns: [table.orderItemUnitId],
      foreignColumns: [orderItemUnits.id],
    }).onDelete("cascade"),
    index("order_pers_unit_links_unit_idx").on(table.orderItemUnitId),
  ]
);

// =============================================================================
// 5. CARRINHO, FAVORITOS, AVALIAÇÕES E LISTAS DE PRESENTES
// =============================================================================

export const carts = pgTable(
  "carts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "cascade",
    }),
    sessionKey: text("session_key"),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("active"), // 'active' | 'converted' | 'abandoned'
    couponCode: text("coupon_code"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("carts_customer_idx").on(table.customerId),
    index("carts_session_idx").on(table.sessionKey),
  ]
);

export const cartItems = pgTable(
  "cart_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull().default(1),
    selectedVariations: jsonb("selected_variations").$type<Record<string, unknown>>(),
    selectedAddons: jsonb("selected_addons").$type<Array<Record<string, unknown>>>(),
    personalizations: jsonb("personalizations").$type<Record<string, unknown>>(),
    unitPriceSnapshot: money("unit_price_snapshot").notNull().default("0.00"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("cart_items_cart_idx").on(table.cartId),
    check("cart_items_qty_chk", sql`${table.quantity} >= 1`),
  ]
);

export const customerFavorites = pgTable(
  "customer_favorites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("customer_favorites_unique_uidx").on(table.customerId, table.productId),
  ]
);

export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    authUid: text("auth_uid").notNull(),
    userName: text("user_name").notNull(),
    rating: integer("rating").notNull(),
    comment: text("comment").notNull().default(""),
    adminReply: text("admin_reply"),
    isPublic: boolean("is_public").notNull().default(true),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("reviews_product_idx").on(table.productId),
    check("reviews_rating_chk", sql`${table.rating} >= 1 AND ${table.rating} <= 5`),
  ]
);

export const feedbacks = pgTable(
  "feedbacks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    customerName: text("customer_name").notNull(),
    text: text("text").notNull(),
    stars: integer("stars").notNull(),
    status: text("status").notNull().default("approved"), // 'pending' | 'approved' | 'rejected'
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("feedbacks_company_status_idx").on(table.companyId, table.status),
    check("feedbacks_stars_chk", sql`${table.stars} >= 1 AND ${table.stars} <= 5`),
  ]
);

export const giftLists = pgTable(
  "gift_lists",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    code: text("code").notNull().unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    ownerCustomerId: uuid("owner_customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    listName: text("list_name").notNull(),
    hostName: text("host_name").notNull(),
    eventType: text("event_type").notNull(),
    eventDate: text("event_date"),
    message: text("message"),
    bannerUrl: text("banner_url"),
    status: text("status").notNull().default("active"),
    expiresAt: tzTimestamp("expires_at"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [index("gift_lists_company_status_idx").on(table.companyId, table.status)]
);

export const giftListItems = pgTable(
  "gift_list_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    giftListId: uuid("gift_list_id")
      .notNull()
      .references(() => giftLists.id, { onDelete: "cascade" }),
    legacyItemId: text("legacy_item_id"),
    productId: uuid("product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    productNameSnapshot: text("product_name_snapshot").notNull(),
    priceSnapshot: money("price_snapshot").notNull().default("0.00"),
    quantity: integer("quantity").notNull().default(1),
    imageUrl: text("image_url"),
    status: text("status").notNull().default("disponivel"),
    reservedBy: text("reserved_by"),
    giftedBy: text("gifted_by"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("gift_list_items_list_idx").on(table.giftListId),
    check("gift_list_items_qty_chk", sql`${table.quantity} >= 1`),
  ]
);

// =============================================================================
// 6. CAMPANHAS, COLEÇÕES, DATAS COMEMORATIVAS, CUPONS, MÍDIAS E CONFIGURAÇÕES
// =============================================================================

export const productCollections = pgTable(
  "product_collections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    coverImage: text("cover_image"),
    bannerImage: text("banner_image"),
    active: boolean("active").notNull().default(true),
    displayOrder: integer("display_order").notNull().default(0),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [index("product_collections_company_idx").on(table.companyId, table.active)]
);

export const productCollectionItems = pgTable(
  "product_collection_items",
  {
    collectionId: uuid("collection_id").notNull(),
    productId: uuid("product_id").notNull(),
    displayOrder: integer("display_order").notNull().default(0),
  },
  (table) => [
    primaryKey({ name: "prod_coll_items_pk", columns: [table.collectionId, table.productId] }),
    foreignKey({
      name: "prod_coll_items_coll_fk",
      columns: [table.collectionId],
      foreignColumns: [productCollections.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "prod_coll_items_prod_fk",
      columns: [table.productId],
      foreignColumns: [products.id],
    }).onDelete("cascade"),
  ]
);

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    internalName: text("internal_name"),
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    description: text("description"),
    campaignType: text("campaign_type").notNull().default("banner"),
    active: boolean("active").notNull().default(true),
    startDate: text("start_date"),
    endDate: text("end_date"),
    priority: integer("priority").notNull().default(0),
    targetPages: jsonb("target_pages").$type<string[]>().notNull().default([]),
    highlightProductId: uuid("highlight_product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    imageUrl: text("image_url"),
    mobileImageUrl: text("mobile_image_url"),
    colorTheme: text("color_theme"),
    linkUrl: text("link_url"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [index("campaigns_company_active_idx").on(table.companyId, table.active)]
);

export const campaignProducts = pgTable(
  "campaign_products",
  {
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    displayOrder: integer("display_order").notNull().default(0),
  },
  (table) => [primaryKey({ name: "campaign_products_pk", columns: [table.campaignId, table.productId] })]
);

export const promotionalCampaigns = pgTable(
  "promotional_campaigns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    marketingPhrase: text("marketing_phrase"),
    active: boolean("active").notNull().default(true),
    startDate: text("start_date"),
    endDate: text("end_date"),
    bannerUrl: text("banner_url"),
    bannerMobileUrl: text("banner_mobile_url"),
    themeColor: text("theme_color"),
    exclusiveProductId: uuid("exclusive_product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    editionYear: integer("edition_year"),
    priority: integer("priority").notNull().default(0),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  }
);

export const promotionalCampaignProducts = pgTable(
  "promotional_campaign_products",
  {
    promotionalCampaignId: uuid("promotional_campaign_id").notNull(),
    productId: uuid("product_id").notNull(),
    displayOrder: integer("display_order").notNull().default(0),
  },
  (table) => [
    primaryKey({
      name: "promo_camp_products_pk",
      columns: [table.promotionalCampaignId, table.productId],
    }),
    foreignKey({
      name: "promo_camp_prod_camp_fk",
      columns: [table.promotionalCampaignId],
      foreignColumns: [promotionalCampaigns.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "promo_camp_prod_prod_fk",
      columns: [table.productId],
      foreignColumns: [products.id],
    }).onDelete("cascade"),
  ]
);

export const commemorativeDates = pgTable(
  "commemorative_dates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    category: text("category").notNull(),
    day: integer("day").notNull(),
    month: integer("month").notNull(),
    yearFixed: boolean("year_fixed").notNull().default(false),
    recurrent: boolean("recurrent").notNull().default(true),
    active: boolean("active").notNull().default(true),
    themeColor: text("theme_color").notNull().default("#0F2C59"),
    icon: text("icon").notNull().default(""),
    bannerUrl: text("banner_url"),
    hashtags: jsonb("hashtags").$type<string[]>().notNull().default([]),
    marketingPhrase: text("marketing_phrase").notNull().default(""),
    priority: integer("priority").notNull().default(0),
    exclusiveProductId: uuid("exclusive_product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    editionYear: integer("edition_year"),
    isNational: boolean("is_national").notNull().default(true),
    scope: text("scope").notNull().default("nacional"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check("commemorative_day_chk", sql`${table.day} >= 0 AND ${table.day} <= 31`),
    check("commemorative_month_chk", sql`${table.month} >= 0 AND ${table.month} <= 12`),
  ]
);

export const coupons = pgTable(
  "coupons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    code: text("code").notNull().unique(),
    description: text("description"),
    discountType: text("discount_type").notNull(), // 'percentage' | 'fixed'
    discountValue: money("discount_value").notNull(),
    minOrderValue: money("min_order_value"),
    startDate: text("start_date"),
    endDate: text("end_date"),
    maxUses: integer("max_uses"),
    usesCount: integer("uses_count").notNull().default(0),
    limitPerClient: integer("limit_per_client"),
    status: text("status").notNull().default("active"), // 'active' | 'inactive' | 'archived'
    scope: text("scope").notNull().default("all"), // 'all' | 'products' | 'categories' | 'collections'
    scopeConfig: jsonb("scope_config").$type<Record<string, unknown>>(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check("coupons_discount_type_chk", sql`${table.discountType} IN ('percentage', 'fixed')`),
    check("coupons_discount_val_chk", sql`${table.discountValue} >= 0`),
  ]
);

export const mediaFolders = pgTable(
  "media_folders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    parentFolderId: uuid("parent_folder_id"),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  }
);

export const mediaFiles = pgTable(
  "media_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    folderId: uuid("folder_id").references(() => mediaFolders.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    storageBucket: text("storage_bucket"),
    storagePath: text("storage_path"),
    format: text("format").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    dimensions: text("dimensions"),
    origin: text("origin").notNull().default("Central de Mídia"),
    preservesAlpha: boolean("preserves_alpha").notNull().default(true),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [index("media_files_folder_idx").on(table.folderId)]
);

export const institutionalSettings = pgTable(
  "institutional_settings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    settingScope: text("setting_scope").notNull(), // 'public_settings' | 'app_config' | 'system_settings' | 'crm_settings' | 'appearance_status'
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    storeName: text("store_name").notNull().default("Madrinha dos Personalizados"),
    storeLegalName: text("store_legal_name"),
    storeSlogan: text("store_slogan"),
    storeCnpj: text("store_cnpj"),
    orderPrefix: text("order_prefix").notNull().default("MD"),
    officialPalette: jsonb("official_palette").$type<Record<string, string>>().notNull(),
    settingsPayload: jsonb("settings_payload").$type<Record<string, unknown>>().notNull(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("institutional_settings_scope_company_uidx").on(
      table.settingScope,
      table.companyId
    ),
  ]
);

// =============================================================================
// 7. ESTOQUE, UNIDADES DE MEDIDA, COMPRAS, FORNECEDORES, EQUIPAMENTOS E PRODUÇÃO
// =============================================================================

export const measurementUnits = pgTable(
  "measurement_units",
  {
    code: text("code").primaryKey(),
    label: text("label").notNull(),
    shortLabel: text("short_label").notNull(),
    dimension: text("dimension").notNull(), // 'length' | 'volume' | 'mass' | 'count' | 'equipment_usage'
    baseUnitCode: text("base_unit_code").notNull(),
    toBaseFactor: costDecimal("to_base_factor").notNull().default("1.000000"),
    isPrimary: boolean("is_primary").notNull().default(true),
    active: boolean("active").notNull().default(true),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    check(
      "measurement_units_dim_chk",
      sql`${table.dimension} IN ('length', 'volume', 'mass', 'count', 'equipment_usage')`
    ),
    check("measurement_units_factor_chk", sql`${table.toBaseFactor} > 0`),
  ]
);

export const unitConversions = pgTable(
  "unit_conversions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fromUnit: text("from_unit")
      .notNull()
      .references(() => measurementUnits.code, { onDelete: "restrict" }),
    toUnit: text("to_unit")
      .notNull()
      .references(() => measurementUnits.code, { onDelete: "restrict" }),
    factor: costDecimal("factor").notNull(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("unit_conversions_pair_uidx").on(table.fromUnit, table.toUnit),
    check("unit_conversions_factor_chk", sql`${table.factor} > 0`),
  ]
);

export const insumoCategories = pgTable(
  "insumo_categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    scope: text("scope").notNull().default("insumo"), // 'insumo' | 'componente' | 'equipamento'
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    active: boolean("active").notNull().default(true),
    displayOrder: integer("display_order").notNull().default(0),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("insumo_cat_company_scope_idx").on(table.companyId, table.scope),
    check("insumo_cat_scope_chk", sql`${table.scope} IN ('insumo', 'componente', 'equipamento')`),
  ]
);

export const insumoSubcategories = pgTable(
  "insumo_subcategories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => insumoCategories.id, { onDelete: "restrict" }),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    scope: text("scope").notNull().default("insumo"),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    active: boolean("active").notNull().default(true),
    displayOrder: integer("display_order").notNull().default(0),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [index("insumo_subcat_cat_idx").on(table.categoryId, table.normalizedName)]
);

export const suppliers = pgTable(
  "suppliers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    contactName: text("contact_name"),
    phone: text("phone").notNull().default(""),
    email: text("email"),
    cnpj: text("cnpj"),
    address: text("address"),
    rating: numeric("rating", { precision: 3, scale: 2 }),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    active: boolean("active").notNull().default(true),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [index("suppliers_company_name_idx").on(table.companyId, table.name)]
);

export const insumos = pgTable(
  "insumos",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    code: text("code").notNull(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    classification: text("classification").notNull().default("insumo"), // 'insumo' | 'componente' | 'variacao'
    isManufactured: boolean("is_manufactured").notNull().default(false),
    productionMode: text("production_mode").notNull().default("estoque"), // 'estoque' | 'sob_encomenda'
    recipeYield: costDecimal("recipe_yield").notNull().default("1.000000"),
    computedRecipeTotalCost: costDecimal("computed_recipe_total_cost").notNull().default("0.000000"),
    categoryId: uuid("category_id").references(() => insumoCategories.id, {
      onDelete: "set null",
    }),
    subcategoryId: uuid("subcategory_id").references(() => insumoSubcategories.id, {
      onDelete: "set null",
    }),
    legacyCategory: text("legacy_category").notNull().default(""),
    legacySubcategory: text("legacy_subcategory").notNull().default(""),
    supplierId: uuid("supplier_id").references(() => suppliers.id, {
      onDelete: "set null",
    }),
    supplierName: text("supplier_name"),
    brand: text("brand"),
    unit: text("unit")
      .notNull()
      .default("unid")
      .references(() => measurementUnits.code, { onDelete: "restrict" }),
    purchasePackageType: text("purchase_package_type"),
    packagesPurchased: costDecimal("packages_purchased"),
    quantityPerPackage: costDecimal("quantity_per_package"),
    packageContentUnit: text("package_content_unit").references(() => measurementUnits.code, {
      onDelete: "restrict",
    }),
    totalPurchaseValue: money("total_purchase_value"),
    totalConsumedUnitsAcquired: costDecimal("total_consumed_units_acquired"),
    usesYieldPricing: boolean("uses_yield_pricing").notNull().default(false),
    yieldQuantity: costDecimal("yield_quantity"),
    quantity: costDecimal("quantity").notNull().default("0.000000"),
    reservedQuantity: costDecimal("reserved_quantity").notNull().default("0.000000"),
    minQuantity: costDecimal("min_quantity").notNull().default("0.000000"),
    criticalLimit: costDecimal("critical_limit").notNull().default("0.000000"),
    unitCost: costDecimal("unit_cost").notNull().default("0.000000"),
    costPrice: costDecimal("cost_price").notNull().default("0.000000"),
    unitValue: costDecimal("unit_value").notNull().default("0.000000"),
    availableAsAddon: boolean("available_as_addon").notNull().default(false),
    addonSalePrice: money("addon_sale_price"),
    location: text("location"),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("insumos_company_code_idx").on(table.companyId, table.code),
    index("insumos_class_idx").on(table.classification, table.isManufactured),
    check(
      "insumos_classification_chk",
      sql`${table.classification} IN ('insumo', 'componente', 'variacao')`
    ),
    check(
      "insumos_prod_mode_chk",
      sql`${table.productionMode} IN ('estoque', 'sob_encomenda')`
    ),
    check("insumos_unit_cost_chk", sql`${table.unitCost} >= 0`),
    check("insumos_recipe_yield_chk", sql`${table.recipeYield} > 0`),
  ]
);

export const componentCompositionItems = pgTable(
  "component_composition_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    parentComponentId: uuid("parent_component_id").notNull(),
    childInsumoId: uuid("child_insumo_id").notNull(),
    quantity: costDecimal("quantity").notNull(),
    unit: text("unit")
      .notNull()
      .default("unid")
      .references(() => measurementUnits.code, { onDelete: "restrict" }),
    displayOrder: integer("display_order").notNull().default(0),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("comp_comp_items_pair_uidx").on(table.parentComponentId, table.childInsumoId),
    foreignKey({
      name: "comp_comp_parent_fk",
      columns: [table.parentComponentId],
      foreignColumns: [insumos.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "comp_comp_child_fk",
      columns: [table.childInsumoId],
      foreignColumns: [insumos.id],
    }).onDelete("restrict"),
    check("comp_comp_no_self_chk", sql`${table.parentComponentId} <> ${table.childInsumoId}`),
    check("comp_comp_qty_chk", sql`${table.quantity} > 0`),
  ]
);

export const productRecipeInsumos = pgTable(
  "product_recipe_insumos",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    insumoId: uuid("insumo_id")
      .notNull()
      .references(() => insumos.id, { onDelete: "restrict" }),
    quantity: costDecimal("quantity").notNull(),
    unit: text("unit")
      .notNull()
      .default("unid")
      .references(() => measurementUnits.code, { onDelete: "restrict" }),
    displayOrder: integer("display_order").notNull().default(0),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("prod_recipe_insumo_uidx").on(table.productId, table.insumoId),
    check("prod_recipe_qty_chk", sql`${table.quantity} > 0`),
  ]
);

export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    code: text("code").notNull(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    supplierId: uuid("supplier_id").references(() => suppliers.id, {
      onDelete: "set null",
    }),
    supplierName: text("supplier_name").notNull(),
    totalValue: money("total_value").notNull().default("0.00"),
    status: text("status").notNull().default("pendente"), // 'pendente' | 'comprado' | 'recebido' | 'cancelado'
    notes: text("notes"),
    orderDate: tzTimestamp("order_date").notNull().defaultNow(),
    deliveryDate: tzTimestamp("delivery_date"),
    receivedAt: tzTimestamp("received_at"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("purchase_orders_company_idx").on(table.companyId, table.status),
    check(
      "purchase_orders_status_chk",
      sql`${table.status} IN ('pendente', 'comprado', 'recebido', 'cancelado')`
    ),
    check("purchase_orders_total_chk", sql`${table.totalValue} >= 0`),
  ]
);

export const purchaseOrderItems = pgTable(
  "purchase_order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "cascade" }),
    insumoId: uuid("insumo_id").references(() => insumos.id, {
      onDelete: "set null",
    }),
    nameSnapshot: text("name_snapshot").notNull(),
    quantity: costDecimal("quantity").notNull(),
    unit: text("unit")
      .notNull()
      .default("unid")
      .references(() => measurementUnits.code, { onDelete: "restrict" }),
    unitPrice: costDecimal("unit_price").notNull().default("0.000000"),
    totalPrice: money("total_price").notNull().default("0.00"),
    packageType: text("package_type"),
    packagesPurchased: costDecimal("packages_purchased"),
    quantityPerPackage: costDecimal("quantity_per_package"),
  },
  (table) => [
    index("purchase_order_items_po_idx").on(table.purchaseOrderId),
    check("purchase_order_items_qty_chk", sql`${table.quantity} > 0`),
    check("purchase_order_items_total_chk", sql`${table.totalPrice} >= 0`),
  ]
);

export const stockMovements = pgTable(
  "stock_movements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    legacyCollection: text("legacy_collection"), // 'insumo_movements' | 'componente_movements'
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    insumoId: uuid("insumo_id")
      .notNull()
      .references(() => insumos.id, { onDelete: "restrict" }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    purchaseOrderId: uuid("purchase_order_id").references(() => purchaseOrders.id, {
      onDelete: "set null",
    }),
    type: text("type").notNull(), // 'entrada' | 'saida' | 'ajuste'
    movementCategory: text("movement_category").notNull().default("ajuste"), // 'entrada' | 'saida' | 'ajuste' | 'reserva' | 'liberacao_reserva' | 'consumo' | 'recuperacao' | 'perda'
    quantity: costDecimal("quantity").notNull(),
    previousQuantity: costDecimal("previous_quantity").notNull(),
    newQuantity: costDecimal("new_quantity").notNull(),
    unit: text("unit")
      .notNull()
      .default("unid")
      .references(() => measurementUnits.code, { onDelete: "restrict" }),
    unitCostSnapshot: costDecimal("unit_cost_snapshot").notNull().default("0.000000"),
    totalCostSnapshot: costDecimal("total_cost_snapshot").notNull().default("0.000000"),
    origin: text("origin"),
    description: text("description"),
    reason: text("reason"),
    idempotencyKey: text("idempotency_key").unique(),
    recovered: boolean("recovered").notNull().default(false),
    actorUserId: text("actor_user_id").notNull().default("system"),
    occurredAt: tzTimestamp("occurred_at").notNull().defaultNow(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("stock_movements_insumo_idx").on(table.insumoId, table.occurredAt),
    index("stock_movements_order_idx").on(table.orderId),
    check("stock_movements_type_chk", sql`${table.type} IN ('entrada', 'saida', 'ajuste')`),
    check(
      "stock_movements_cat_chk",
      sql`${table.movementCategory} IN ('entrada', 'saida', 'ajuste', 'reserva', 'liberacao_reserva', 'consumo', 'recuperacao', 'perda')`
    ),
  ]
);

export const equipments = pgTable(
  "equipments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    code: text("code").notNull(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    brand: text("brand").notNull().default(""),
    model: text("model").notNull().default(""),
    categoryId: uuid("category_id").references(() => insumoCategories.id, {
      onDelete: "set null",
    }),
    subcategoryId: uuid("subcategory_id").references(() => insumoSubcategories.id, {
      onDelete: "set null",
    }),
    legacyCategory: text("legacy_category").notNull().default(""),
    legacySubcategory: text("legacy_subcategory"),
    acquisitionValue: money("acquisition_value").notNull().default("0.00"),
    residualValue: money("residual_value").notNull().default("0.00"),
    acquisitionDate: text("acquisition_date").notNull().default(""),
    estimatedUsefulLife: costDecimal("estimated_useful_life").notNull().default("0.000000"),
    usageUnit: text("usage_unit").notNull().default("minutos"), // 'minutos' | 'horas' | 'impressoes' | 'cortes' | 'operacoes'
    wearRatePerUnit: costDecimal("wear_rate_per_unit").notNull().default("0.000000"),
    accumulatedUsage: costDecimal("accumulated_usage").notNull().default("0.000000"),
    maintenanceEstimatedCost: money("maintenance_estimated_cost").notNull().default("0.00"),
    maintenanceInterval: costDecimal("maintenance_interval").notNull().default("0.000000"),
    maintenanceRatePerUnit: costDecimal("maintenance_rate_per_unit").notNull().default("0.000000"),
    lastMaintenanceAt: text("last_maintenance_at"),
    lastMaintenanceUsage: costDecimal("last_maintenance_usage").notNull().default("0.000000"),
    nextMaintenanceAt: text("next_maintenance_at"),
    nextMaintenanceUsage: costDecimal("next_maintenance_usage"),
    status: text("status").notNull().default("disponivel"), // 'disponivel' | 'em_manutencao' | 'inoperante'
    notes: text("notes"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("equipments_company_code_idx").on(table.companyId, table.code),
    check(
      "equipments_usage_unit_chk",
      sql`${table.usageUnit} IN ('minutos', 'horas', 'impressoes', 'cortes', 'operacoes')`
    ),
    check(
      "equipments_status_chk",
      sql`${table.status} IN ('disponivel', 'em_manutencao', 'inoperante')`
    ),
    check("equipments_acq_chk", sql`${table.acquisitionValue} >= 0`),
    check("equipments_usage_chk", sql`${table.accumulatedUsage} >= 0`),
  ]
);

export const equipmentMaintenances = pgTable(
  "equipment_maintenances",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyRecordId: text("legacy_record_id"),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipments.id, { onDelete: "cascade" }),
    maintenanceType: text("maintenance_type").notNull().default("preventiva"), // 'preventiva' | 'corretiva' | 'emergencial'
    maintenanceDate: text("maintenance_date").notNull(),
    usageAtMaintenance: costDecimal("usage_at_maintenance").notNull().default("0.000000"),
    cost: money("cost").notNull().default("0.00"),
    performedBy: text("performed_by"),
    notes: text("notes"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("equip_maint_eq_idx").on(table.equipmentId, table.maintenanceDate),
    check("equip_maint_cost_chk", sql`${table.cost} >= 0`),
  ]
);

export const productEquipments = pgTable(
  "product_equipments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipments.id, { onDelete: "restrict" }),
    usageQuantity: costDecimal("usage_quantity").notNull().default("0.000000"),
    usageUnit: text("usage_unit").notNull().default("minutos"),
    usageMode: text("usage_mode").notNull().default("per_unit"), // 'per_unit' | 'per_batch'
    batchSize: integer("batch_size").notNull().default(1),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("product_equipments_pair_uidx").on(table.productId, table.equipmentId),
    check("product_equipments_mode_chk", sql`${table.usageMode} IN ('per_unit', 'per_batch')`),
    check("product_equipments_batch_chk", sql`${table.batchSize} >= 1`),
  ]
);

export const orderEquipmentUsages = pgTable(
  "order_equipment_usages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    equipmentId: uuid("equipment_id")
      .notNull()
      .references(() => equipments.id, { onDelete: "restrict" }),
    usageUnit: text("usage_unit").notNull().default("minutos"),
    estimatedQuantity: costDecimal("estimated_quantity").notNull().default("0.000000"),
    actualQuantity: costDecimal("actual_quantity").notNull().default("0.000000"),
    appliedQuantity: costDecimal("applied_quantity").notNull().default("0.000000"),
    wearRateSnapshot: costDecimal("wear_rate_snapshot").notNull().default("0.000000"),
    maintenanceRateSnapshot: costDecimal("maintenance_rate_snapshot").notNull().default("0.000000"),
    totalCostSnapshot: costDecimal("total_cost_snapshot").notNull().default("0.000000"),
    idempotencyKey: text("idempotency_key").unique(),
    notes: text("notes"),
    appliedAt: tzTimestamp("applied_at"),
    updatedBy: text("updated_by"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("order_eq_usages_order_eq_uidx").on(table.orderId, table.equipmentId),
  ]
);

export const productionBatches = pgTable(
  "production_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    code: text("code").notNull().unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("aberto"), // 'aberto' | 'em_producao' | 'em_separacao' | 'concluido'
    totalQuantity: integer("total_quantity").notNull().default(0),
    estimatedProductionTimeMin: integer("estimated_production_time_min"),
    consolidatedInsumos: jsonb("consolidated_insumos").$type<Array<Record<string, unknown>>>().notNull().default([]),
    history: jsonb("history").$type<Array<Record<string, unknown>>>().notNull().default([]),
    notes: text("notes"),
    startedAt: tzTimestamp("started_at"),
    finishedAt: tzTimestamp("finished_at"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("prod_batches_company_status_idx").on(table.companyId, table.status),
    check(
      "prod_batches_status_chk",
      sql`${table.status} IN ('aberto', 'em_producao', 'em_separacao', 'concluido')`
    ),
  ]
);

export const productionBatchOrders = pgTable(
  "production_batch_orders",
  {
    batchId: uuid("batch_id").notNull(),
    orderId: uuid("order_id").notNull(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "prod_batch_orders_pk", columns: [table.batchId, table.orderId] }),
    foreignKey({
      name: "prod_batch_orders_batch_fk",
      columns: [table.batchId],
      foreignColumns: [productionBatches.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "prod_batch_orders_order_fk",
      columns: [table.orderId],
      foreignColumns: [orders.id],
    }).onDelete("cascade"),
  ]
);

export const orderProductionStages = pgTable(
  "order_production_stages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    batchId: uuid("batch_id").references(() => productionBatches.id, {
      onDelete: "set null",
    }),
    stage: text("stage").notNull(),
    label: text("label").notNull(),
    assigneeName: text("assignee_name"),
    responsibleUserId: text("responsible_user_id"),
    eventDate: text("event_date"),
    eventTime: text("event_time"),
    notes: text("notes"),
    occurredAt: tzTimestamp("occurred_at").notNull().defaultNow(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("order_prod_stages_order_idx").on(table.orderId, table.occurredAt)]
);

export const productionChecklistItems = pgTable(
  "production_checklist_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "cascade" }),
    orderItemUnitId: uuid("order_item_unit_id"),
    title: text("title").notNull(),
    category: text("category").notNull().default("producao"),
    completed: boolean("completed").notNull().default(false),
    completedBy: text("completed_by"),
    completedAt: tzTimestamp("completed_at"),
    reopenedBy: text("reopened_by"),
    reopenedAt: tzTimestamp("reopened_at"),
    dueDate: text("due_date"),
    priority: text("priority").notNull().default("normal"),
    notes: text("notes"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("prod_checklist_company_idx").on(table.companyId, table.completed),
    foreignKey({
      name: "prod_checklist_unit_fk",
      columns: [table.orderItemUnitId],
      foreignColumns: [orderItemUnits.id],
    }).onDelete("cascade"),
  ]
);

export const orderDeliveryReschedules = pgTable(
  "order_delivery_reschedules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyEntryId: text("legacy_entry_id"),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    previousDate: text("previous_date").notNull(),
    newDate: text("new_date").notNull(),
    previousPriority: text("previous_priority"),
    newPriority: text("new_priority"),
    reason: text("reason").notNull(),
    changedBy: text("changed_by").notNull(),
    changedByEmail: text("changed_by_email"),
    changedAt: tzTimestamp("changed_at").notNull().defaultNow(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("order_deliv_resched_order_idx").on(table.orderId, table.changedAt)]
);

// =============================================================================
// 8. PERDAS E RETRABALHOS (GRANULAR POR PEDIDO, ITEM E UNIDADE + IDEMPOTÊNCIA)
// =============================================================================

export const productionLossesReworks = pgTable(
  "production_losses_reworks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    orderItemId: uuid("order_item_id").references(() => orderItems.id, {
      onDelete: "set null",
    }),
    orderItemUnitId: uuid("order_item_unit_id"),
    recordKind: text("record_kind").notNull(), // 'material_loss' | 'component_loss' | 'additional_time' | 'equipment_usage' | 'rework' | 'machine_damage'
    insumoId: uuid("insumo_id").references(() => insumos.id, { onDelete: "restrict" }),
    equipmentId: uuid("equipment_id").references(() => equipments.id, {
      onDelete: "restrict",
    }),
    stockMovementId: uuid("stock_movement_id"),
    quantity: costDecimal("quantity").notNull().default("0.000000"),
    unit: text("unit")
      .notNull()
      .default("unid")
      .references(() => measurementUnits.code, { onDelete: "restrict" }),
    additionalMinutes: costDecimal("additional_minutes").notNull().default("0.000000"),
    unitCostSnapshot: costDecimal("unit_cost_snapshot").notNull().default("0.000000"),
    totalCost: costDecimal("total_cost").notNull().default("0.000000"),
    monetaryImpact: money("monetary_impact").notNull().default("0.00"),
    reason: text("reason").notNull(),
    responsibleName: text("responsible_name").notNull(),
    responsibleUserId: text("responsible_user_id"),
    occurredAt: tzTimestamp("occurred_at").notNull().defaultNow(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    isAccounted: boolean("is_accounted").notNull().default(true),
    notes: text("notes"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("prod_losses_order_item_unit_idx").on(
      table.orderId,
      table.orderItemId,
      table.orderItemUnitId
    ),
    index("prod_losses_kind_idx").on(table.companyId, table.recordKind),
    foreignKey({
      name: "prod_losses_unit_fk",
      columns: [table.orderItemUnitId],
      foreignColumns: [orderItemUnits.id],
    }).onDelete("set null"),
    foreignKey({
      name: "prod_losses_stock_mv_fk",
      columns: [table.stockMovementId],
      foreignColumns: [stockMovements.id],
    }).onDelete("restrict"),
    check(
      "prod_losses_kind_chk",
      sql`${table.recordKind} IN ('material_loss', 'component_loss', 'additional_time', 'equipment_usage', 'rework', 'machine_damage')`
    ),
    check("prod_losses_qty_chk", sql`${table.quantity} >= 0`),
    check("prod_losses_cost_chk", sql`${table.totalCost} >= 0`),
  ]
);

// =============================================================================
// 9. FINANCEIRO, CUSTOS PREVISTOS VS REALIZADOS E CONCILIAÇÃO MERCADO PAGO
// =============================================================================

export const financeEntries = pgTable(
  "finance_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    purchaseOrderId: uuid("purchase_order_id").references(() => purchaseOrders.id, {
      onDelete: "set null",
    }),
    entryType: text("entry_type").notNull(), // 'revenue' | 'expense' | 'receivable' | 'discount' | 'refund'
    category: text("category").notNull(),
    description: text("description").notNull(),
    amount: money("amount").notNull(),
    discountAmount: money("discount_amount").notNull().default("0.00"),
    paidAmount: money("paid_amount").notNull().default("0.00"),
    entryDate: text("entry_date").notNull(), // YYYY-MM-DD
    dueDate: text("due_date"),
    status: text("status").notNull().default("pending"), // 'paid' | 'pending' | 'partial' | 'cancelled'
    paymentMethod: text("payment_method"),
    marketplace: text("marketplace"),
    marketplaceTax: money("marketplace_tax").notNull().default("0.00"),
    isReconciled: boolean("is_reconciled").notNull().default(false),
    idempotencyKey: text("idempotency_key").unique(),
    notes: text("notes"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("finance_entries_comp_date_idx").on(table.companyId, table.entryDate),
    index("finance_entries_order_idx").on(table.orderId),
    check(
      "finance_entries_type_chk",
      sql`${table.entryType} IN ('revenue', 'expense', 'receivable', 'discount', 'refund')`
    ),
    check(
      "finance_entries_status_chk",
      sql`${table.status} IN ('paid', 'pending', 'partial', 'cancelled')`
    ),
    check("finance_entries_amount_chk", sql`${table.amount} >= 0`),
  ]
);

export const orderPayments = pgTable(
  "order_payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyPaymentId: text("legacy_payment_id"),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    paymentPhase: text("payment_phase").notNull().default("full"), // 'signal' | 'partial' | 'remaining' | 'full' | 'refund'
    paymentMethod: text("payment_method").notNull(),
    amount: money("amount").notNull(),
    discountApplied: money("discount_applied").notNull().default("0.00"),
    feeAmount: money("fee_amount").notNull().default("0.00"),
    status: text("status").notNull().default("paid"), // 'pending' | 'paid' | 'cancelled' | 'refunded'
    paymentDate: text("payment_date").notNull(),
    mpPaymentId: text("mp_payment_id"),
    idempotencyKey: text("idempotency_key").unique(),
    description: text("description"),
    notes: text("notes"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("order_payments_order_idx").on(table.orderId, table.paymentDate),
    check("order_payments_amount_chk", sql`${table.amount} >= 0`),
  ]
);

export const orderCostSnapshots = pgTable(
  "order_cost_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    // Custos internos com 6 casas decimais
    estimatedInsumosCost: costDecimal("estimated_insumos_cost").notNull().default("0.000000"),
    estimatedComponentsCost: costDecimal("estimated_components_cost").notNull().default("0.000000"),
    estimatedEquipmentCost: costDecimal("estimated_equipment_cost").notNull().default("0.000000"),
    estimatedLaborCost: costDecimal("estimated_labor_cost").notNull().default("0.000000"),
    estimatedOverheadCost: costDecimal("estimated_overhead_cost").notNull().default("0.000000"),
    estimatedTotalCost: costDecimal("estimated_total_cost").notNull().default("0.000000"),
    actualInsumosCost: costDecimal("actual_insumos_cost").notNull().default("0.000000"),
    actualComponentsCost: costDecimal("actual_components_cost").notNull().default("0.000000"),
    actualEquipmentCost: costDecimal("actual_equipment_cost").notNull().default("0.000000"),
    actualLaborCost: costDecimal("actual_labor_cost").notNull().default("0.000000"),
    lossesReworksCost: costDecimal("losses_reworks_cost").notNull().default("0.000000"),
    actualTotalCost: costDecimal("actual_total_cost").notNull().default("0.000000"),
    // Valores monetários finais com 2 casas decimais
    grossRevenue: money("gross_revenue").notNull().default("0.00"),
    discountsTotal: money("discounts_total").notNull().default("0.00"),
    marketplaceTaxesTotal: money("marketplace_taxes_total").notNull().default("0.00"),
    netRevenue: money("net_revenue").notNull().default("0.00"),
    estimatedProfit: money("estimated_profit").notNull().default("0.00"),
    realizedProfit: money("realized_profit").notNull().default("0.00"),
    profitMarginPercent: numeric("profit_margin_percent", { precision: 8, scale: 2 })
      .notNull()
      .default("0.00"),
    calculatedAt: tzTimestamp("calculated_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [uniqueIndex("order_cost_snapshots_order_uidx").on(table.orderId)]
);

export const monthlyProfitHistory = pgTable(
  "monthly_profit_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    yearMonth: text("year_month").notNull(), // YYYY-MM
    totalRevenue: money("total_revenue").notNull().default("0.00"),
    totalExpenses: money("total_expenses").notNull().default("0.00"),
    totalLosses: money("total_losses").notNull().default("0.00"),
    netProfit: money("net_profit").notNull().default("0.00"),
    ordersCount: integer("orders_count").notNull().default(0),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    closedAt: tzTimestamp("closed_at"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("monthly_profit_comp_ym_uidx").on(table.companyId, table.yearMonth),
  ]
);

export const paymentSettlements = pgTable(
  "payment_settlements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    settlementKey: text("settlement_key").notNull().unique(), // mp_${paymentId}
    mpPaymentId: text("mp_payment_id").notNull().unique(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    paymentPhase: text("payment_phase").notNull().default("full"), // 'signal' | 'full' | 'remaining'
    status: text("status").notNull(), // 'settled' | 'divergent_pending_review'
    code: text("code"),
    amount: money("amount").notNull(),
    expectedAmount: money("expected_amount").notNull(),
    currencyId: text("currency_id").notNull().default("BRL"),
    collectorId: text("collector_id"),
    sourceChannel: text("source_channel").notNull().default("Webhook"),
    settledPendingOrders: jsonb("settled_pending_orders").$type<Array<Record<string, unknown>>>(),
    reason: text("reason"),
    settledAt: tzTimestamp("settled_at").notNull().defaultNow(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("payment_settlements_order_idx").on(table.orderId),
    check("payment_settlements_amount_chk", sql`${table.amount} >= 0`),
  ]
);

export const paymentReconciliationPending = pgTable(
  "payment_reconciliation_pending",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    reconciliationKey: text("reconciliation_key").notNull().unique(), // mp_${paymentId}
    mpPaymentId: text("mp_payment_id").notNull().unique(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    orderCode: text("order_code").notNull(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("pending_review"), // 'pending_review' | 'resolved' | 'dismissed'
    divergenceType: text("divergence_type").notNull(),
    amountPaid: money("amount_paid").notNull(),
    expectedAmount: money("expected_amount").notNull(),
    difference: money("difference").notNull(),
    currencyId: text("currency_id").notNull().default("BRL"),
    collectorId: text("collector_id"),
    expectedCollectorId: text("expected_collector_id"),
    preferenceId: text("preference_id"),
    paymentMethodId: text("payment_method_id"),
    reason: text("reason").notNull(),
    sourceChannel: text("source_channel").notNull().default("Webhook"),
    resolvedBy: text("resolved_by"),
    resolutionNotes: text("resolution_notes"),
    resolvedAt: tzTimestamp("resolved_at"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("payment_reconcil_status_idx").on(table.companyId, table.status),
    check(
      "payment_reconcil_status_chk",
      sql`${table.status} IN ('pending_review', 'resolved', 'dismissed')`
    ),
  ]
);

// =============================================================================
// 10. INTEGRAÇÕES, LINKS RASTREÁVEIS, AUDITORIA, IDENTIDADE LEGADA E APARÊNCIA
// =============================================================================

export const legacyIdentityMap = pgTable(
  "legacy_identity_map",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    firebaseUid: text("firebase_uid").notNull().unique(),
    supabaseUid: text("supabase_uid").unique(),
    sourceEmail: text("source_email").notNull(),
    role: text("role").notNull().default("CUSTOMER"),
    isActive: boolean("is_active").notNull().default(true),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [index("legacy_identity_email_idx").on(table.sourceEmail)]
);

export const adminUsers = pgTable(
  "admin_users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    authUid: text("auth_uid").unique(),
    identityMapId: uuid("identity_map_id").references(() => legacyIdentityMap.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    role: text("role").notNull().default("ATENDIMENTO"), // 'ADMINISTRADOR' | 'ATENDIMENTO' | 'PRODUCAO' | 'FINANCEIRO'
    active: boolean("active").notNull().default(true),
    lastLoginAt: tzTimestamp("last_login_at"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check(
      "admin_users_role_chk",
      sql`${table.role} IN ('ADMINISTRADOR', 'ATENDIMENTO', 'PRODUCAO', 'FINANCEIRO')`
    ),
  ]
);

export const skuCounters = pgTable(
  "sku_counters",
  {
    prefix: text("prefix").primaryKey(),
    lastSequence: integer("last_sequence").notNull().default(0),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [check("sku_counters_seq_chk", sql`${table.lastSequence} >= 0`)]
);

export const systemNotifications = pgTable("system_notifications", {
  id: uuid("id").defaultRandom().primaryKey(),
  legacyFirebaseId: text("legacy_firebase_id").unique(),
  companyId: text("company_id")
    .notNull()
    .default("madrinha")
    .references(() => companies.id, { onDelete: "restrict" }),
  telegramEnabled: boolean("telegram_enabled").notNull().default(false),
  notifyNewOrder: boolean("notify_new_order").notNull().default(true),
  notifyPaymentConfirmed: boolean("notify_payment_confirmed").notNull().default(true),
  notifyOrderCanceled: boolean("notify_order_canceled").notNull().default(true),
  notifyOrderCompleted: boolean("notify_order_completed").notNull().default(true),
  notifyLowStock: boolean("notify_low_stock").notNull().default(true),
  notifyNewClient: boolean("notify_new_client").notNull().default(true),
  lastTestOk: boolean("last_test_ok"),
  lastTestAt: tzTimestamp("last_test_at"),
  lastTestError: text("last_test_error"),
  lastTestStep: text("last_test_step"),
  botUsername: text("bot_username"),
  chatTitle: text("chat_title"),
  createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
});

export const telegramDedup = pgTable(
  "telegram_dedup",
  {
    dedupKey: text("dedup_key").primaryKey(),
    eventType: text("event_type").notNull(),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    status: text("status").notNull().default("sending"), // 'sending' | 'sent' | 'error'
    lockedUntil: tzTimestamp("locked_until"),
    sentAt: tzTimestamp("sent_at"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    check("telegram_dedup_status_chk", sql`${table.status} IN ('sending', 'sent', 'error')`),
  ]
);

export const telegramLogs = pgTable(
  "telegram_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    eventType: text("event_type").notNull(),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    dedupKey: text("dedup_key"),
    message: text("message").notNull(),
    status: text("status").notNull(), // 'success' | 'error' | 'skipped'
    httpStatus: integer("http_status"),
    errorCode: text("error_code"),
    errorDetails: text("error_details"),
    source: text("source"),
    telegramMessageId: integer("telegram_message_id"),
    attemptCount: integer("attempt_count").notNull().default(1),
    resentAt: tzTimestamp("resent_at"),
    lastResendStatus: text("last_resend_status"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("telegram_logs_created_idx").on(table.createdAt)]
);

export const trackableLinks = pgTable(
  "trackable_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    code: text("code").notNull().unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    destinationUrl: text("destination_url").notNull(),
    campaign: text("campaign"),
    channelHint: text("channel_hint"),
    active: boolean("active").notNull().default(true),
    totalClicks: integer("total_clicks").notNull().default(0),
    uniqueVisitorsEstimate: integer("unique_visitors_estimate").notNull().default(0),
    lastAccessedAt: tzTimestamp("last_accessed_at"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("trackable_links_camp_created_idx").on(table.campaign, table.createdAt),
    index("trackable_links_active_created_idx").on(table.active, table.createdAt),
    index("trackable_links_camp_act_cr_idx").on(table.campaign, table.active, table.createdAt),
  ]
);

export const trackableLinkEvents = pgTable(
  "trackable_link_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    linkId: uuid("link_id")
      .notNull()
      .references(() => trackableLinks.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    accessedAt: tzTimestamp("accessed_at").notNull().defaultNow(),
    deviceType: text("device_type").notNull().default("unknown"),
    os: text("os").notNull().default("Desconhecido"),
    browser: text("browser").notNull().default("Desconhecido"),
    referrerDomain: text("referrer_domain"),
    geo: jsonb("geo").$type<Record<string, unknown>>(),
    visitorDailyHash: text("visitor_daily_hash"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("trackable_link_events_link_idx").on(table.linkId, table.accessedAt)]
);

export const trackableLinkDailyUniques = pgTable(
  "trackable_link_daily_uniques",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    linkId: uuid("link_id")
      .notNull()
      .references(() => trackableLinks.id, { onDelete: "cascade" }),
    visitDate: text("visit_date").notNull(), // YYYY-MM-DD
    visitorDailyHash: text("visitor_daily_hash").notNull(),
    hitsCount: integer("hits_count").notNull().default(1),
    firstSeenAt: tzTimestamp("first_seen_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("track_link_daily_uniq_uidx").on(
      table.linkId,
      table.visitDate,
      table.visitorDailyHash
    ),
  ]
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    correlationId: text("correlation_id").notNull(),
    companyId: text("company_id").references(() => companies.id, { onDelete: "restrict" }),
    actorUid: text("actor_uid").notNull(),
    actorEmail: text("actor_email").notNull(),
    actorName: text("actor_name"),
    actorRole: text("actor_role").notNull(),
    module: text("module").notNull(),
    action: text("action").notNull(),
    resourceId: text("resource_id").notNull(),
    resourceName: text("resource_name").notNull(),
    oldData: jsonb("old_data").$type<Record<string, unknown> | null>(),
    newData: jsonb("new_data").$type<Record<string, unknown> | null>(),
    origin: text("origin").notNull().default("API"),
    details: jsonb("details").$type<Record<string, unknown> | null>(),
    occurredAt: tzTimestamp("occurred_at").notNull().defaultNow(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("audit_logs_comp_module_idx").on(table.companyId, table.module, table.occurredAt)]
);

export const operationalEvents = pgTable(
  "operational_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    eventType: text("event_type").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    occurredAt: tzTimestamp("occurred_at").notNull().defaultNow(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("operational_events_comp_idx").on(table.companyId, table.occurredAt)]
);

export const appearanceStatusSettings = pgTable(
  "appearance_status_settings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    userIdentityKey: text("user_identity_key"),
    settingKey: text("setting_key").notNull(), // ex: 'default' | 'user:<email>'
    adminTheme: text("admin_theme").notNull().default("clean"), // 'clean' | 'dark'
    colorPalette: jsonb("color_palette").$type<Record<string, string>>().notNull(),
    priorityRules: jsonb("priority_rules").$type<Array<Record<string, unknown>>>().notNull(),
    statusConfigs: jsonb("status_configs").$type<Array<Record<string, unknown>>>().notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("appear_status_comp_key_uidx").on(table.companyId, table.settingKey),
    check("appear_status_theme_chk", sql`${table.adminTheme} IN ('clean', 'dark')`),
  ]
);

export const prizes = pgTable(
  "prizes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description"),
    weight: integer("weight").notNull().default(1),
    active: boolean("active").notNull().default(true),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [index("prizes_company_active_idx").on(table.companyId, table.active)]
);

export const suggestions = pgTable(
  "suggestions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    message: text("message").notNull(),
    read: boolean("read").notNull().default(false),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("suggestions_company_read_idx").on(table.companyId, table.read)]
);

export const checkoutFunnelLogs = pgTable(
  "checkout_funnel_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    sessionIdHash: text("session_id_hash"),
    step: text("step").notNull(),
    status: text("status").notNull().default("ok"),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    occurredAt: tzTimestamp("occurred_at").notNull().defaultNow(),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("checkout_funnel_step_idx").on(table.companyId, table.step, table.occurredAt)]
);

export const customerCompletionTokens = pgTable(
  "customer_completion_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    tokenHash: text("token_hash").notNull().unique(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    status: text("status").notNull().default("active"), // 'active' | 'used' | 'expired'
    expiresAt: tzTimestamp("expires_at").notNull(),
    usedAt: tzTimestamp("used_at"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("cust_comp_tokens_cust_idx").on(table.customerId)]
);

export const pendingDebtReviewAlerts = pgTable(
  "pending_debt_review_alerts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("pending_review"), // 'pending_review' | 'resolved' | 'dismissed'
    checkoutOrderId: uuid("checkout_order_id").references(() => orders.id, {
      onDelete: "set null",
    }),
    checkoutOrderCode: text("checkout_order_code"),
    checkoutCustomerName: text("checkout_customer_name").notNull(),
    checkoutCustomerCpfCnpj: text("checkout_customer_cpf_cnpj").notNull(),
    checkoutCustomerPhone: text("checkout_customer_phone").notNull(),
    matchedCustomerId: uuid("matched_customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    matchedCustomerName: text("matched_customer_name").notNull(),
    matchedCustomerPhone: text("matched_customer_phone"),
    matchedBy: text("matched_by").notNull(),
    reason: text("reason").notNull(),
    pendingOrders: jsonb("pending_orders").$type<Array<Record<string, unknown>>>().notNull(),
    pendingTotalAmount: money("pending_total_amount").notNull().default("0.00"),
    reviewedBy: text("reviewed_by"),
    reviewedAt: tzTimestamp("reviewed_at"),
    reviewNotes: text("review_notes"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
    updatedAt: tzTimestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("pending_debt_alerts_status_idx").on(table.companyId, table.status),
    check(
      "pending_debt_alerts_st_chk",
      sql`${table.status} IN ('pending_review', 'resolved', 'dismissed')`
    ),
  ]
);

export const pendingOwnershipChallenges = pgTable(
  "pending_ownership_challenges",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legacyFirebaseId: text("legacy_firebase_id").unique(),
    companyId: text("company_id")
      .notNull()
      .default("madrinha")
      .references(() => companies.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(), // 'email' | 'whatsapp'
    codeHash: text("code_hash").notNull(),
    status: text("status").notNull().default("pending"), // 'pending' | 'verified' | 'expired' | 'failed'
    attemptsCount: integer("attempts_count").notNull().default(0),
    expiresAt: tzTimestamp("expires_at").notNull(),
    verifiedAt: tzTimestamp("verified_at"),
    createdAt: tzTimestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("pending_own_chal_cust_idx").on(table.customerId, table.status)]
);

// =============================================================================
// RELATIONS (Drizzle ORM)
// =============================================================================

export const customersRelations = relations(customers, ({ many, one }) => ({
  company: one(companies, { fields: [customers.companyId], references: [companies.id] }),
  contacts: many(customerContacts),
  addresses: many(customerAddresses),
  notesList: many(customerNotes),
  memories: many(customerMemories),
  orders: many(orders),
  favorites: many(customerFavorites),
  carts: many(carts),
}));

export const productsRelations = relations(products, ({ many, one }) => ({
  company: one(companies, { fields: [products.companyId], references: [companies.id] }),
  category: one(productCategories, { fields: [products.categoryId], references: [productCategories.id] }),
  subcategory: one(productSubcategories, { fields: [products.subcategoryId], references: [productSubcategories.id] }),
  productType: one(productTypes, { fields: [products.productTypeId], references: [productTypes.id] }),
  variationGroups: many(productVariationGroups),
  variationCombinations: many(productVariationCombinations),
  wholesaleTiers: many(productWholesaleTiers),
  availableAddons: many(productAvailableAddons),
  kitItems: many(productKitItems),
  recipeInsumos: many(productRecipeInsumos),
  linkedEquipments: many(productEquipments),
  reviews: many(reviews),
}));

export const ordersRelations = relations(orders, ({ many, one }) => ({
  company: one(companies, { fields: [orders.companyId], references: [companies.id] }),
  customer: one(customers, { fields: [orders.customerId], references: [customers.id] }),
  versions: many(orderVersions),
  items: many(orderItems),
  units: many(orderItemUnits),
  personalizations: many(orderItemPersonalizations),
  lossesReworks: many(productionLossesReworks),
  payments: many(orderPayments),
  costSnapshot: one(orderCostSnapshots, {
    fields: [orders.id],
    references: [orderCostSnapshots.orderId],
  }),
  equipmentUsages: many(orderEquipmentUsages),
  productionStages: many(orderProductionStages),
  deliveryReschedules: many(orderDeliveryReschedules),
  stockMovements: many(stockMovements),
  financeEntries: many(financeEntries),
  paymentSettlements: many(paymentSettlements),
}));

export const orderItemsRelations = relations(orderItems, ({ many, one }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
  product: one(products, { fields: [orderItems.productId], references: [products.id] }),
  units: many(orderItemUnits),
  personalizations: many(orderItemPersonalizations),
  lossesReworks: many(productionLossesReworks),
}));

export const orderItemUnitsRelations = relations(orderItemUnits, ({ many, one }) => ({
  order: one(orders, { fields: [orderItemUnits.orderId], references: [orders.id] }),
  orderItem: one(orderItems, { fields: [orderItemUnits.orderItemId], references: [orderItems.id] }),
  personalizationLinks: many(orderPersonalizationUnitLinks),
  lossesReworks: many(productionLossesReworks),
}));

export const orderItemPersonalizationsRelations = relations(
  orderItemPersonalizations,
  ({ many, one }) => ({
    order: one(orders, { fields: [orderItemPersonalizations.orderId], references: [orders.id] }),
    orderItem: one(orderItems, {
      fields: [orderItemPersonalizations.orderItemId],
      references: [orderItems.id],
    }),
    file: one(personalizationFiles, {
      fields: [orderItemPersonalizations.fileId],
      references: [personalizationFiles.id],
    }),
    unitLinks: many(orderPersonalizationUnitLinks),
  })
);

export const insumosRelations = relations(insumos, ({ many, one }) => ({
  company: one(companies, { fields: [insumos.companyId], references: [companies.id] }),
  supplier: one(suppliers, { fields: [insumos.supplierId], references: [suppliers.id] }),
  category: one(insumoCategories, {
    fields: [insumos.categoryId],
    references: [insumoCategories.id],
  }),
  subcategory: one(insumoSubcategories, {
    fields: [insumos.subcategoryId],
    references: [insumoSubcategories.id],
  }),
  movements: many(stockMovements),
  lossesReworks: many(productionLossesReworks),
}));

export const equipmentsRelations = relations(equipments, ({ many, one }) => ({
  company: one(companies, { fields: [equipments.companyId], references: [companies.id] }),
  maintenances: many(equipmentMaintenances),
  orderUsages: many(orderEquipmentUsages),
  lossesReworks: many(productionLossesReworks),
}));

export const productionBatchesRelations = relations(productionBatches, ({ many, one }) => ({
  company: one(companies, { fields: [productionBatches.companyId], references: [companies.id] }),
  batchOrders: many(productionBatchOrders),
  stageEvents: many(orderProductionStages),
}));

export const trackableLinksRelations = relations(trackableLinks, ({ many, one }) => ({
  company: one(companies, { fields: [trackableLinks.companyId], references: [companies.id] }),
  events: many(trackableLinkEvents),
  dailyUniques: many(trackableLinkDailyUniques),
}));

