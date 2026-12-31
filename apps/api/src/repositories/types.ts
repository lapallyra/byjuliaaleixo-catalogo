export type DataSourceMode = "firebase" | "postgres";

export interface LegacyMappingInput {
  firebaseCollection: string;
  firebaseDocId: string;
  postgresTable: string;
  postgresRecordId: string;
  companyId?: string | null;
  legacyCode?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface LegacyMappingRecord {
  id: string;
  firebaseCollection: string;
  firebaseDocId: string;
  postgresTable: string;
  postgresRecordId: string;
  companyId: string | null;
  legacyCode: string | null;
  metadata: Record<string, unknown> | null;
  migratedAt: Date;
}

export interface CompanyRecord {
  id: string;
  displayName: string;
  shortName: string;
  orderPrefix: string;
  isPrimary: boolean;
  isHistorical: boolean;
  active: boolean;
}

export interface CustomerContactInput {
  legacyContactId?: string | null;
  name?: string | null;
  phone: string;
  email?: string | null;
  contactType?: string;
  isMain?: boolean;
}

export interface CustomerAddressInput {
  legacyAddressId?: string | null;
  alias?: string | null;
  zipCode: string;
  street: string;
  number: string;
  complement?: string | null;
  neighborhood: string;
  city: string;
  state: string;
  isMain?: boolean;
}

export interface CustomerUpsertInput {
  legacyFirebaseId?: string | null;
  code: string;
  companyId?: string;
  authUid?: string | null;
  personType: "PF" | "PJ";
  name: string;
  legalName?: string | null;
  tradeName?: string | null;
  cpfCnpj?: string | null;
  department?: string | null;
  parentCnpj?: string | null;
  responsibleName?: string | null;
  phone?: string | null;
  email?: string | null;
  birthDate?: string | null;
  status?: string;
  notes?: string | null;
  contacts?: CustomerContactInput[];
  addresses?: CustomerAddressInput[];
}

export interface PjDepartmentInput {
  legacyFirebaseId?: string | null;
  code: string;
  companyId?: string;
  cpfCnpj: string;
  department: string;
  name: string;
  legalName?: string | null;
  tradeName?: string | null;
  responsibleName?: string | null;
  phone?: string | null;
  email?: string | null;
  status?: string;
  contacts?: CustomerContactInput[];
  addresses?: CustomerAddressInput[];
}

export interface CustomerRecordWithRelations {
  id: string;
  legacyFirebaseId: string | null;
  code: string;
  companyId: string;
  personType: string;
  name: string;
  legalName: string | null;
  tradeName: string | null;
  cpfCnpj: string | null;
  department: string | null;
  departmentKey: string | null;
  responsibleName: string | null;
  phone: string | null;
  email: string | null;
  status: string;
  totalSpent: string;
  ordersCount: number;
  pendingBalance: string;
  contacts: Array<{
    id: string;
    name: string | null;
    phone: string;
    email: string | null;
    contactType: string;
    isMain: boolean;
  }>;
  addresses: Array<{
    id: string;
    alias: string | null;
    zipCode: string;
    street: string;
    number: string;
    neighborhood: string;
    city: string;
    state: string;
    isMain: boolean;
  }>;
}

export interface ProductVariationOptionInput {
  legacyOptionId?: string | null;
  name: string;
  description?: string | null;
  priceMode?: "none" | "delta" | "override";
  priceDelta?: string | number;
  ownPrice?: string | number | null;
  stockControlled?: boolean;
  stock?: number;
  sku?: string | null;
  displayOrder?: number;
}

export interface ProductVariationGroupInput {
  legacyVariationId?: string | null;
  name: string;
  unit?: string | null;
  selectionType?: "single" | "multiple";
  isBasePriceGroup?: boolean;
  displayOrder?: number;
  options: ProductVariationOptionInput[];
}

export interface ProductWholesaleTierInput {
  legacyTierId?: string | null;
  minQty: number;
  maxQty?: number | null;
  unitPrice: string | number;
  productionDays?: number | null;
}

export interface ProductKitItemInput {
  componentKind: "product" | "insumo" | "addon";
  targetProductId?: string | null;
  targetAddonId?: string | null;
  targetLegacyId: string;
  quantity: string | number;
  isOptional?: boolean;
  displayOrder?: number;
}

export interface ProductUpsertGraphInput {
  legacyFirebaseId?: string | null;
  code: string;
  companyId?: string;
  productName: string;
  slug?: string | null;
  description?: string;
  productTypeKind?: string;
  saleMode?: "varejo" | "atacado" | "ambos";
  isWholesaleEnabled?: boolean;
  retailPrice: string | number;
  wholesalePrice?: string | number;
  wholesaleMinQty?: number;
  currentPrice: string | number;
  originalPrice?: string | number;
  categoryId?: string | null;
  subcategoryId?: string | null;
  productTypeId?: string | null;
  legacyCategory?: string;
  legacySubcategory?: string;
  legacyProductType?: string | null;
  isKit?: boolean;
  kitType?: "kit_pronto" | "monte_seu_kit" | null;
  stock?: number;
  variationGroups?: ProductVariationGroupInput[];
  wholesaleTiers?: ProductWholesaleTierInput[];
  addonIds?: string[];
  kitItems?: ProductKitItemInput[];
}

export interface ProductRecordWithDetails {
  id: string;
  legacyFirebaseId: string | null;
  code: string;
  companyId: string;
  productName: string;
  saleMode: string;
  retailPrice: string;
  wholesalePrice: string;
  currentPrice: string;
  isKit: boolean;
  kitType: string | null;
  variationGroups: Array<{
    id: string;
    name: string;
    selectionType: string;
    options: Array<{
      id: string;
      name: string;
      priceMode: string;
      priceDelta: string;
      ownPrice: string | null;
      stock: number;
    }>;
  }>;
  wholesaleTiers: Array<{
    id: string;
    minQty: number;
    maxQty: number | null;
    unitPrice: string;
    productionDays: number | null;
  }>;
  addonIds: string[];
  kitItems: Array<{
    id: string;
    componentKind: string;
    targetProductId: string | null;
    targetAddonId: string | null;
    targetLegacyId: string;
    quantity: string;
  }>;
}

export interface OrderPersonalizationInput {
  applicationScope: "individual" | "collective" | "selected_units";
  groupTitle?: string | null;
  fieldKey: string;
  fieldType?: "text" | "image" | "select" | "date" | "notes";
  label: string;
  textValue?: string | null;
  fileId?: string | null;
  fileUrlSnapshot?: string | null;
  notes?: string | null;
  displayOrder?: number;
  targetUnitIndices?: number[];
  unitOverrides?: Record<number, string>;
}

export interface OrderItemUnitOverrideInput {
  unitIndex: number;
  unitCode?: string | null;
  label?: string;
  gender?: "feminino" | "masculino" | "unclassified";
  genderConfirmed?: boolean;
  variationLabel?: string | null;
  notes?: string | null;
}

export interface OrderItemCreateInput {
  productId?: string | null;
  legacyProductId?: string | null;
  lineIndex?: number;
  productCodeSnapshot?: string;
  productNameSnapshot: string;
  productTypeSnapshot?: string | null;
  productSnapshot: Record<string, unknown>;
  quantity: number;
  baseUnitPrice: string | number;
  addonsTotal?: string | number;
  totalItem: string | number;
  appliedWholesaleTierLabel?: string | null;
  variationKey?: string | null;
  selectedVariationsSnapshot?: Array<Record<string, unknown>>;
  selectedAddonsSnapshot?: Array<Record<string, unknown>>;
  observations?: string | null;
  units?: OrderItemUnitOverrideInput[];
  personalizations?: OrderPersonalizationInput[];
}

export interface OrderCreateInput {
  legacyFirebaseId?: string | null;
  orderCode: string;
  companyId?: string;
  customerId: string;
  operationType?: "sale" | "investment" | "barter";
  source?: "catalog" | "admin";
  status?: string;
  paymentStatus?: string;
  paymentMethod?: string | null;
  deliveryType?: string;
  subtotal: string | number;
  discount?: string | number;
  shippingCost?: string | number;
  total: string | number;
  paidAmount?: string | number;
  remainingAmount?: string | number;
  deliveryDate?: string;
  customerSnapshot: Record<string, unknown>;
  observations?: string;
  idempotencyKeyHash?: string | null;
  items: OrderItemCreateInput[];
}

export interface OrderRecordWithDetails {
  order: {
    id: string;
    legacyFirebaseId: string | null;
    orderCode: string;
    companyId: string;
    customerId: string;
    status: string;
    subtotal: string;
    discount: string;
    shippingCost: string;
    total: string;
    paidAmount: string;
    remainingAmount: string;
    currentVersion: number;
    customerSnapshot: Record<string, unknown>;
    createdAt: Date;
  };
  versions: Array<{
    id: string;
    versionNumber: number;
    author: string;
    comment: string | null;
  }>;
  items: Array<{
    id: string;
    productId: string | null;
    productNameSnapshot: string;
    productSnapshot: Record<string, unknown>;
    quantity: number;
    baseUnitPrice: string;
    addonsTotal: string;
    totalItem: string;
  }>;
  units: Array<{
    id: string;
    orderItemId: string;
    unitIndex: number;
    unitCode: string | null;
    label: string;
    gender: string;
    checklistCompleted: boolean;
  }>;
  personalizations: Array<{
    id: string;
    orderItemId: string;
    applicationScope: string;
    fieldKey: string;
    fieldType: string;
    label: string;
    textValue: string | null;
    fileId: string | null;
    linkedUnits: Array<{
      orderItemUnitId: string;
      unitIndex: number;
      customValueOverride: string | null;
    }>;
  }>;
}

export interface UnitConversionResult {
  fromUnit: string;
  toUnit: string;
  factor: string;
  inputQuantity: string;
  convertedQuantity: string;
}

export interface InsumoUpsertInput {
  legacyFirebaseId?: string | null;
  code: string;
  companyId?: string;
  name: string;
  classification?: "insumo" | "componente" | "variacao";
  isManufactured?: boolean;
  productionMode?: "estoque" | "sob_encomenda";
  recipeYield?: string | number;
  unit?: string;
  quantity?: string | number;
  minQuantity?: string | number;
  criticalLimit?: string | number;
  unitCost?: string | number;
  supplierId?: string | null;
  supplierName?: string | null;
  brand?: string | null;
  description?: string | null;
}

export interface InsumoRecord {
  id: string;
  legacyFirebaseId: string | null;
  code: string;
  companyId: string;
  name: string;
  classification: string;
  isManufactured: boolean;
  unit: string;
  quantity: string;
  unitCost: string;
  computedRecipeTotalCost: string;
}

export interface ComponentCompositionItemInput {
  childInsumoId: string;
  quantity: string | number;
  unit: string;
  displayOrder?: number;
}

export interface StockMovementCreateInput {
  legacyFirebaseId?: string | null;
  legacyCollection?: "insumo_movements" | "componente_movements" | null;
  companyId?: string;
  insumoId: string;
  orderId?: string | null;
  purchaseOrderId?: string | null;
  type: "entrada" | "saida" | "ajuste";
  movementCategory?:
    | "entrada"
    | "saida"
    | "ajuste"
    | "reserva"
    | "liberacao_reserva"
    | "consumo"
    | "recuperacao"
    | "perda";
  quantity: string | number;
  unit?: string;
  unitCostSnapshot?: string | number;
  origin?: string | null;
  description?: string | null;
  reason?: string | null;
  idempotencyKey?: string | null;
  actorUserId?: string;
}

export interface StockMovementRecord {
  id: string;
  insumoId: string;
  orderId: string | null;
  type: string;
  movementCategory: string;
  quantity: string;
  previousQuantity: string;
  newQuantity: string;
  unit: string;
  unitCostSnapshot: string;
  totalCostSnapshot: string;
  idempotencyKey: string | null;
  occurredAt: Date;
}

export interface EquipmentUpsertInput {
  legacyFirebaseId?: string | null;
  code: string;
  companyId?: string;
  name: string;
  brand?: string;
  model?: string;
  acquisitionValue: string | number;
  residualValue?: string | number;
  estimatedUsefulLife: string | number;
  usageUnit?: "minutos" | "horas" | "impressoes" | "cortes" | "operacoes";
  maintenanceEstimatedCost?: string | number;
  maintenanceInterval?: string | number;
  status?: "disponivel" | "em_manutencao" | "inoperante";
  notes?: string | null;
}

export interface EquipmentRecord {
  id: string;
  code: string;
  companyId: string;
  name: string;
  usageUnit: string;
  wearRatePerUnit: string;
  maintenanceRatePerUnit: string;
  accumulatedUsage: string;
  status: string;
}

export interface PurchaseOrderReceiveInput {
  legacyFirebaseId?: string | null;
  code: string;
  companyId?: string;
  supplierId?: string | null;
  supplierName: string;
  notes?: string | null;
  items: Array<{
    insumoId: string;
    nameSnapshot: string;
    quantity: string | number;
    unit: string;
    unitPrice: string | number;
    totalPrice: string | number;
  }>;
}

export type ProductionLossKind =
  | "material_loss"
  | "component_loss"
  | "additional_time"
  | "equipment_usage"
  | "rework"
  | "machine_damage";

export interface ProductionLossCreateInput {
  companyId?: string;
  orderId: string;
  orderItemId?: string | null;
  orderItemUnitId?: string | null;
  recordKind: ProductionLossKind;
  insumoId?: string | null;
  equipmentId?: string | null;
  quantity?: string | number;
  unit?: string;
  additionalMinutes?: string | number;
  unitCostSnapshot?: string | number;
  totalCost?: string | number;
  reason: string;
  responsibleName: string;
  responsibleUserId?: string | null;
  idempotencyKey: string;
  notes?: string | null;
}

export interface ProductionLossRecord {
  id: string;
  companyId: string;
  orderId: string;
  orderItemId: string | null;
  orderItemUnitId: string | null;
  recordKind: string;
  insumoId: string | null;
  equipmentId: string | null;
  stockMovementId: string | null;
  quantity: string;
  unit: string;
  additionalMinutes: string;
  unitCostSnapshot: string;
  totalCost: string;
  monetaryImpact: string;
  reason: string;
  responsibleName: string;
  idempotencyKey: string;
  isAccounted: boolean;
  occurredAt: Date;
}

export interface OrderPaymentCreateInput {
  legacyPaymentId?: string | null;
  orderId: string;
  companyId?: string;
  paymentPhase?: "signal" | "partial" | "remaining" | "full" | "refund";
  paymentMethod: string;
  amount: string | number;
  discountApplied?: string | number;
  feeAmount?: string | number;
  status?: "pending" | "paid" | "cancelled" | "refunded";
  paymentDate: string;
  mpPaymentId?: string | null;
  idempotencyKey?: string | null;
  description?: string | null;
  createFinanceEntry?: boolean;
}

export interface OrderPaymentRecord {
  id: string;
  orderId: string;
  companyId: string;
  paymentPhase: string;
  paymentMethod: string;
  amount: string;
  discountApplied: string;
  feeAmount: string;
  status: string;
  paymentDate: string;
  mpPaymentId: string | null;
  idempotencyKey: string | null;
}

export interface OrderCostSnapshotUpsertInput {
  orderId: string;
  companyId?: string;
  estimatedInsumosCost?: string | number;
  estimatedComponentsCost?: string | number;
  estimatedEquipmentCost?: string | number;
  estimatedLaborCost?: string | number;
  estimatedOverheadCost?: string | number;
  actualInsumosCost?: string | number;
  actualComponentsCost?: string | number;
  actualEquipmentCost?: string | number;
  actualLaborCost?: string | number;
  grossRevenue: string | number;
  discountsTotal?: string | number;
  marketplaceTaxesTotal?: string | number;
}

export interface OrderCostSnapshotRecord {
  id: string;
  orderId: string;
  companyId: string;
  estimatedInsumosCost: string;
  estimatedComponentsCost: string;
  estimatedEquipmentCost: string;
  estimatedLaborCost: string;
  estimatedOverheadCost: string;
  estimatedTotalCost: string;
  actualInsumosCost: string;
  actualComponentsCost: string;
  actualEquipmentCost: string;
  actualLaborCost: string;
  lossesReworksCost: string;
  actualTotalCost: string;
  grossRevenue: string;
  discountsTotal: string;
  marketplaceTaxesTotal: string;
  netRevenue: string;
  estimatedProfit: string;
  realizedProfit: string;
  profitMarginPercent: string;
}

export interface MercadoPagoSettlementInput {
  mpPaymentId: string;
  orderId: string;
  orderCode: string;
  companyId?: string;
  paymentPhase?: "signal" | "full" | "remaining";
  amountPaid: string | number;
  expectedAmount: string | number;
  currencyId?: string;
  collectorId?: string | null;
  expectedCollectorId?: string | null;
  preferenceId?: string | null;
  paymentMethodId?: string | null;
  sourceChannel?: string;
  paymentDate: string;
}

export interface MercadoPagoSettlementResult {
  settlementId: string;
  settlementKey: string;
  status: "settled" | "divergent_pending_review";
  alreadyProcessed: boolean;
  reconciliationPendingId: string | null;
  orderPaymentId: string | null;
}

export interface TrackableLinkHitInput {
  linkId: string;
  visitDate: string; // YYYY-MM-DD
  visitorDailyHash: string;
  deviceType?: string;
  os?: string;
  browser?: string;
  referrerDomain?: string | null;
}

export interface AuditLogInput {
  correlationId: string;
  companyId?: string | null;
  actorUid: string;
  actorEmail: string;
  actorName?: string | null;
  actorRole: string;
  module: string;
  action: string;
  resourceId: string;
  resourceName: string;
  oldData?: Record<string, unknown> | null;
  newData?: Record<string, unknown> | null;
  origin?: string;
  details?: Record<string, unknown> | null;
}

export interface AppearanceSettingsInput {
  companyId?: string;
  userIdentityKey?: string | null;
  settingKey: string;
  adminTheme: "clean" | "dark";
  colorPalette?: Record<string, string>;
  priorityRules?: Array<Record<string, unknown>>;
  statusConfigs?: Array<Record<string, unknown>>;
  isDefault?: boolean;
}

export interface AppearanceSettingsRecord {
  id: string;
  companyId: string;
  settingKey: string;
  adminTheme: string;
  colorPalette: Record<string, string>;
  priorityRules: Array<Record<string, unknown>>;
  statusConfigs: Array<Record<string, unknown>>;
}

export interface ICompanyRepository {
  listAll(): Promise<CompanyRecord[]>;
  findById(id: string): Promise<CompanyRecord | null>;
}

export interface ILegacyMappingRepository {
  registerMapping(input: LegacyMappingInput): Promise<LegacyMappingRecord>;
  findByFirebaseId(
    firebaseCollection: string,
    firebaseDocId: string
  ): Promise<LegacyMappingRecord | null>;
}

export interface ICustomerRepository {
  upsertFromLegacy(input: CustomerUpsertInput): Promise<CustomerRecordWithRelations>;
  createPjDepartment(input: PjDepartmentInput): Promise<CustomerRecordWithRelations>;
  findByCnpj(cpfCnpj: string): Promise<CustomerRecordWithRelations[]>;
  findByIdWithRelations(id: string): Promise<CustomerRecordWithRelations | null>;
}

export interface IProductRepository {
  upsertProductGraph(input: ProductUpsertGraphInput): Promise<ProductRecordWithDetails>;
  findByIdWithDetails(id: string): Promise<ProductRecordWithDetails | null>;
}

export interface IOrderRepository {
  createOrderWithUnitsAndPersonalizations(
    input: OrderCreateInput
  ): Promise<OrderRecordWithDetails>;
  findOrderDetails(orderId: string): Promise<OrderRecordWithDetails | null>;
}

export interface IInventoryRepository {
  convertQuantity(
    quantity: string | number,
    fromUnit: string,
    toUnit: string
  ): Promise<UnitConversionResult>;
  upsertInsumo(input: InsumoUpsertInput): Promise<InsumoRecord>;
  setComponentComposition(
    parentComponentId: string,
    items: ComponentCompositionItemInput[]
  ): Promise<{ computedRecipeTotalCost: string; unitCost: string }>;
  recordStockMovement(
    input: StockMovementCreateInput
  ): Promise<{ movement: StockMovementRecord; alreadyExisted: boolean }>;
  upsertEquipment(input: EquipmentUpsertInput): Promise<EquipmentRecord>;
  recordPurchaseOrderAndReceive(
    input: PurchaseOrderReceiveInput
  ): Promise<{ purchaseOrderId: string; movementsCreated: number }>;
}

export interface IProductionLossRepository {
  recordLossOrRework(input: ProductionLossCreateInput): Promise<{
    record: ProductionLossRecord;
    alreadyAccounted: boolean;
    stockMovementId: string | null;
  }>;
  listLossesByOrder(orderId: string): Promise<ProductionLossRecord[]>;
}

export interface IFinanceRepository {
  recordOrderPayment(
    input: OrderPaymentCreateInput
  ): Promise<{ payment: OrderPaymentRecord; alreadyExisted: boolean }>;
  upsertOrderCostSnapshot(input: OrderCostSnapshotUpsertInput): Promise<OrderCostSnapshotRecord>;
  applyIdempotentMercadoPagoSettlement(
    input: MercadoPagoSettlementInput
  ): Promise<MercadoPagoSettlementResult>;
}

export interface IIntegrationRepository {
  acquireTelegramDedup(input: {
    dedupKey: string;
    eventType: string;
    orderId?: string | null;
    lockSeconds?: number;
  }): Promise<{ acquired: boolean; status: string }>;
  markTelegramDedupSent(
    dedupKey: string,
    logInput?: {
      eventType: string;
      orderId?: string | null;
      message: string;
      telegramMessageId?: number | null;
      source?: string;
    }
  ): Promise<void>;
  nextSkuCode(
    prefix: string,
    padLength?: number
  ): Promise<{ prefix: string; sequence: number; formattedCode: string }>;
  recordTrackableLinkHit(input: TrackableLinkHitInput): Promise<{
    totalClicks: number;
    uniqueVisitorsEstimate: number;
    countedAsUnique: boolean;
  }>;
  appendAuditLog(input: AuditLogInput): Promise<{ id: string }>;
  upsertAppearanceStatusSettings(
    input: AppearanceSettingsInput
  ): Promise<AppearanceSettingsRecord>;
}

export interface AdminUserIdentityRecord {
  id: string;
  legacyFirebaseId: string | null;
  authUid: string | null;
  identityMapId: string | null;
  name: string;
  email: string;
  role: "ADMINISTRADOR" | "ATENDIMENTO" | "PRODUCAO" | "FINANCEIRO";
  active: boolean;
  lastLoginAt: Date | null;
  source: "database" | "superadmin_fallback";
}

export interface LegacyIdentityLinkInput {
  firebaseUid: string;
  firebaseEmail: string;
  supabaseUid: string;
  supabaseEmail: string;
  emailVerifiedOnBoth: boolean;
  role?: string;
  metadata?: Record<string, unknown>;
}

export interface LegacyIdentityLinkRecord {
  id: string;
  firebaseUid: string;
  supabaseUid: string | null;
  sourceEmail: string;
  role: string;
  isActive: boolean;
  legacyVaultScopeHash: string;
  metadata: Record<string, unknown>;
}

export interface CustomerIdentityResolution {
  customerIds: string[];
  primaryCustomerId: string | null;
  linkedAuthUids: string[];
  email: string | null;
  identityMapId: string | null;
  legacyVaultScopeHash: string | null;
}

export interface IAuthRepository {
  resolveAdminUserByIdentity(input: {
    email?: string | null;
    authUid?: string | null;
    firebaseUid?: string | null;
    supabaseUid?: string | null;
    touchLastLogin?: boolean;
  }): Promise<AdminUserIdentityRecord | null>;
  linkFirebaseToSupabaseIdentity(
    input: LegacyIdentityLinkInput
  ): Promise<LegacyIdentityLinkRecord>;
  resolveCustomerIdentity(input: {
    authUid?: string | null;
    email?: string | null;
  }): Promise<CustomerIdentityResolution>;
}

export interface IRepositoryRegistry {
  mode: DataSourceMode;
  companies: ICompanyRepository;
  legacyMappings: ILegacyMappingRepository;
  customers: ICustomerRepository;
  products: IProductRepository;
  orders: IOrderRepository;
  inventory: IInventoryRepository;
  productionLosses: IProductionLossRepository;
  finance: IFinanceRepository;
  integrations: IIntegrationRepository;
  auth: IAuthRepository;
}
