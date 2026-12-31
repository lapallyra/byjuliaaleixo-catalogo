export type CompanyId = 'pallyra' | 'guennita' | 'mimada' | 'tuttymimo' | 'madrinha';

export interface CrmSettings {
  id?: string;
  companyId: CompanyId;
  usePhoneId: boolean;
  requireCpf: boolean;
  alertIncomplete: boolean;
  allowEditCheckout: boolean;
}

export interface ProductCategory {
  id: string;
  name: string;
  normalizedName: string;
  active: boolean;
  order?: number;
  companyId?: CompanyId;
  createdAt?: any;
  updatedAt?: any;
}

export interface ProductSubcategory {
  id: string;
  categoryId: string;
  name: string;
  normalizedName: string;
  active: boolean;
  order?: number;
  companyId?: CompanyId;
  createdAt?: any;
  updatedAt?: any;
}

export interface ProductType {
  id: string;
  categoryId: string;
  subcategoryId: string;
  name: string;
  normalizedName: string;
  active: boolean;
  order?: number;
  companyId?: CompanyId;
  createdAt?: any;
  updatedAt?: any;
}

export interface ProductTaxonomy {
  categories: ProductCategory[];
  subcategories: ProductSubcategory[];
  types: ProductType[];
}

export type ProductSaleMode = 'varejo' | 'atacado' | 'ambos';

export interface WholesalePriceTier {
  id?: string;
  minQty: number;
  maxQty?: number | null;
  unitPrice: number;
  productionDays?: number | null; // Prazo de produção (dias úteis) da faixa; null = a confirmar
}

export interface Product {
  id: string;
  code: string;
  company: CompanyId;
  companyId?: CompanyId;
  product_name: string;
  description: string;
  saleMode?: ProductSaleMode;
  isWholesaleEnabled?: boolean;
  wholesaleTiers?: WholesalePriceTier[];
  wholesalePersonalizationEnabled?: boolean;
  wholesalePersonalizationRequired?: boolean;
  wholesalePersonalizationLabel?: string;
  wholesalePersonalizationCharLimit?: number;
  retail_price: number;
  wholesale_price: number;
  wholesale_min_qty: number;
  wholesale_max_qty?: number;
  original_price: number;
  current_price: number;
  image: string;
  image_hover?: string;
  images?: string[];
  category: string;
  subcategory: string;
  productType?: string;
  categoryId?: string;
  subcategoryId?: string;
  productTypeId?: string;
  isVisible: boolean;
  isFeatured: boolean;
  stock?: number;
  insumos?: { insumoId: string; quantity: number; unit?: string }[];
  variations?: Variation[];
  variationStockMode?: VariationStockMode;
  variationCombinations?: VariationCombinationStock[];
  estimatedCost?: number;
  activeInCatalog?: boolean;
  salesCount?: number;
  clicksCount?: number;
  isLastUnits?: boolean;
  createdAt?: any;
  giftInfo?: string;
  imageSettings?: {
    scale?: number;
    translateX?: number;
    translateY?: number;
    rotate?: number;
  };
  emotionalScore?: number;
  isKit?: boolean;
  kitType?: 'kit_pronto' | 'monte_seu_kit';
  kitItems?: { type: 'product' | 'insumo' | 'addon'; id: string; quantity: number }[];
  kitDiscountPercentage?: number;
  price?: number;
  type?: 'fabricado' | 'revenda' | 'kit' | 'digital' | 'servico';
  main_image?: string; // Legacy or alternative field used in some components
  
  // Custom properties for advanced editor tabs
  brand?: string;
  isExclusive?: boolean;
  edition_year?: number;
  collection?: string;
  collectionCoverImage?: string;
  minStock?: number;
  tags?: string[];
  displayOrder?: number;
  relatedProductId?: string;
  recommendedProductIds?: string[];
  availableAddonIds?: string[];
  seoTitle?: string;
  slug?: string;
  seoDescription?: string;
  seoKeywords?: string;
  personalizationSettings?: {
    id: string;
    type: 'text' | 'image' | 'select';
    label: string;
    placeholder?: string;
    charLimit?: number;
    isRequired: boolean;
    options?: string[];
  }[];
  productionTime?: number; // legado
  productionLeadTimeTiers?: ProductionLeadTimeTier[];
  weight?: number;
  dimensions?: {
    length: number;
    width: number;
    height: number;
  };
  manufacturingCost?: number;
  insumosCost?: number;
  componentesCost?: number;
  equipmentWearCost?: number;
  equipmentMaintenanceCost?: number;
  additionalCosts?: number;
  laborCost?: number;
  laborMinutes?: number;
  laborMode?: 'per_unit' | 'per_batch';
  laborBatchSize?: number;
  laborRatePerMinuteSnapshot?: number;
  linkedEquipments?: ProductLinkedEquipment[];
  profitMargin?: number;
  shippingNotes?: string;
  internalNotes?: string;
}

export type EquipmentUsageUnit =
  | 'minutos'
  | 'horas'
  | 'impressoes'
  | 'cortes'
  | 'operacoes';

export type EquipmentStatus = 'disponivel' | 'em_manutencao' | 'inoperante';

export interface EquipmentMaintenanceRecord {
  id: string;
  date: string;
  usageAtMaintenance: number;
  cost: number;
  notes?: string;
  performedBy?: string;
  createdAt?: any;
}

export interface Equipment {
  id: string;
  code: string;
  companyId?: CompanyId;
  name: string;
  brand: string;
  model: string;
  category: string;
  categoryId?: string;
  subcategory?: string;
  subcategoryId?: string;
  acquisitionValue: number;
  residualValue?: number;
  acquisitionDate: string;
  estimatedUsefulLife: number;
  usageUnit: EquipmentUsageUnit;
  wearRatePerUnit?: number;
  accumulatedUsage: number;
  maintenanceEstimatedCost: number;
  maintenanceInterval: number;
  lastMaintenanceAt?: string;
  lastMaintenanceUsage?: number;
  nextMaintenanceAt?: string;
  nextMaintenanceUsage?: number;
  maintenanceRatePerUnit?: number;
  maintenanceHistory?: EquipmentMaintenanceRecord[];
  status: EquipmentStatus;
  notes?: string;
  isActive?: boolean;
  createdAt?: any;
  updatedAt?: any;
}

export interface ProductLinkedEquipment {
  equipmentId: string;
  equipmentName?: string;
  equipmentCode?: string;
  usageQuantity: number;
  usageUnit?: EquipmentUsageUnit;
  usageMode?: 'per_unit' | 'per_batch';
  batchSize?: number;
}

export interface ProductionLeadTimeTier {
  id?: string;
  minQty?: number; // opcional para compatibilidade legada; usado na tabela unificada
  maxQuantity: number | null; // null = sem limite máximo (faixa final)
  days: number;
}

export type VariationPriceMode = 'none' | 'delta' | 'override';

export type VariationStockMode = 'per_option' | 'per_combination';

export interface VariationOption {
  id?: string;
  name: string;
  description?: string;
  price: number; // legacy/compatibility resolved adjustment or override value
  alterPrice?: boolean;
  priceMode?: VariationPriceMode;
  priceDelta?: number; // positive or negative adjustment in R$
  ownPrice?: number; // unit price when this option sets its own price
  stockControlled?: boolean;
  stock?: number;
  reservedStock?: number;
  active?: boolean;
  sku?: string;
  weight?: number;
  image?: string;
  stockId?: string;
}

export interface Variation {
  id: string;
  name: string; // Ex: Cor, Fonte, Desenho, Tamanho
  unit?: string; // Ex: '', 'cm', 'm', 'mm', 'unid', 'g', 'kg', 'ml', 'l'
  type: 'single' | 'multiple';
  isBasePriceGroup?: boolean;
  options: VariationOption[];
}

export interface VariationCombinationStock {
  id: string;
  key: string;
  label: string;
  selections: Record<string, string>; // groupId -> optionName
  stock: number;
  reservedStock?: number;
  active: boolean;
  sku?: string;
}

export interface SelectedVariationSnapshot {
  variationId: string;
  variationName: string;
  unit?: string;
  optionId?: string;
  optionName: string;
  description?: string;
  priceMode: VariationPriceMode;
  priceAdjustment: number;
  ownPrice?: number;
  stockControlled: boolean;
}

export type PurchasePackageType =
  | 'pacote'
  | 'caixa'
  | 'rolo'
  | 'unidade'
  | 'metro'
  | 'frasco'
  | 'folha'
  | 'litro'
  | 'kg'
  | 'outro';

export type InsumoUnit =
  | 'unid'
  | 'folha'
  | 'mt'
  | 'm'
  | 'cm'
  | 'mm'
  | 'rolo'
  | 'pct'
  | 'cx'
  | 'kg'
  | 'g'
  | 'l'
  | 'lt'
  | 'ml'
  | 'frasco'
  | 'impressao'
  | 'corte'
  | 'operacao'
  | 'outro';

export type InsumoTaxonomyScope = 'insumo' | 'componente' | 'equipamento';

export interface InsumoCategory {
  id: string;
  name: string;
  normalizedName?: string;
  scope?: InsumoTaxonomyScope;
  active: boolean;
  order?: number;
  companyId?: CompanyId;
  createdAt?: any;
  updatedAt?: any;
}

export interface InsumoSubcategory {
  id: string;
  categoryId: string;
  name: string;
  normalizedName?: string;
  scope?: InsumoTaxonomyScope;
  active: boolean;
  order?: number;
  companyId?: CompanyId;
  createdAt?: any;
  updatedAt?: any;
}

export interface InsumoTaxonomy {
  categories: InsumoCategory[];
  subcategories: InsumoSubcategory[];
}

export type ComponentProductionMode = 'estoque' | 'sob_encomenda';

export interface ComponentCompositionItem {
  insumoId: string;
  quantity: number;
  unit: InsumoUnit;
}

export interface Componente {
  id: string;
  code?: string;
  name: string;
  companyId?: CompanyId;
  category: string;
  categoryId?: string;
  subcategory?: string;
  subcategoryId?: string;
  isManufactured?: boolean;
  recipeYield?: number;
  composition?: ComponentCompositionItem[];
  productionMode?: ComponentProductionMode;
  computedRecipeTotalCost?: number;
  purchasePackageType?: PurchasePackageType;
  packagesPurchased?: number;
  quantityPerPackage?: number;
  packageContentUnit?: InsumoUnit;
  totalPurchaseValue?: number;
  totalConsumedUnitsAcquired?: number;
  supplier?: string;
  brand?: string;
  unit: InsumoUnit;
  quantity: number;
  reservedQuantity?: number;
  minQuantity: number;
  criticalLimit: number;
  unitCost: number;
  costPrice: number;
  unitValue: number;
  availableAsAddon?: boolean;
  addonSalePrice?: number;
  location?: string;
  description?: string;
  isActive: boolean;
  updatedAt: any;
  createdAt: any;
  classification?: "componente" | "variacao" | "insumo";
  investimento?: number;
  usesYieldPricing?: boolean;
  yieldQuantity?: number;
  linkedEquipmentId?: string;
  linkedEquipmentName?: string;
}

export type Insumo = Componente;

export type StockMovementCategory =
  | 'entrada'
  | 'saida'
  | 'ajuste'
  | 'reserva'
  | 'liberacao_reserva'
  | 'consumo'
  | 'recuperacao';

export interface ComponenteMovement {
  id: string;
  componenteId: string;
  insumoId?: string;
  date: any;
  type: 'entrada' | 'saida' | 'ajuste' | 'in' | 'out';
  movementCategory?: StockMovementCategory;
  quantity: number;
  previousQuantity: number;
  newQuantity: number;
  origin?: string;
  description?: string;
  reason?: string;
  orderId?: string;
  orderCode?: string;
  idempotencyKey?: string;
  recovered?: boolean;
  unit?: InsumoUnit;
  userId: string;
}

export type OrderApprovalStatus = 'pending' | 'approved' | 'adjustments_requested';

export interface OrderVersion {
  id: string;
  orderId: string;
  version: number;
  data: Partial<Order>;
  comment?: string;
  author: 'admin' | 'customer';
  createdAt: any;
}

export interface OrderPayment {
  id: string;
  date: string;
  amount: number;
  method: string;
  notes?: string;
  description?: string; // Descrição do que foi recebido (obrigatório quando method === 'barter')
}

export interface OrderTimelineEvent {
  id: string;
  date: string;
  time: string;
  description: string;
  user?: string;
  timestamp?: any;
}

export type OrderOperationType = 'sale' | 'investment' | 'barter';

export type OrderProductionStage =
  | 'aguardando_producao'
  | 'em_producao'
  | 'em_acabamento'
  | 'pronto'
  | 'aguardando_retirada_envio'
  | 'entregue'
  | 'nao_iniciado'
  | 'concluido';

export type CanonicalProductionStage =
  | 'aguardando_producao'
  | 'em_producao'
  | 'em_acabamento'
  | 'pronto'
  | 'aguardando_retirada_envio'
  | 'entregue';

export interface OrderProductionStatusEvent {
  stage: CanonicalProductionStage;
  label: string;
  date: string;
  time: string;
  timestamp: number;
  isoTimestamp: string;
  user?: string;
  notes?: string;
}

export type OrderDeliveryStatus =
  | 'pendente'
  | 'aguardando_retirada'
  | 'aguardando_envio'
  | 'em_transito'
  | 'entregue'
  | 'retirado'
  | 'cancelado';

export type OrderStockControlState =
  | 'none'
  | 'reserved'
  | 'deducted'
  | 'released'
  | 'partially_recovered'
  | 'recovered';

export interface OrderStockMaterialRecord {
  insumoId: string;
  name: string;
  code?: string;
  quantity: number;
  unit: InsumoUnit;
  unitCost: number;
  sourceType: 'insumo' | 'componente_estoque' | 'componente_sob_encomenda' | 'adicional_fisico' | 'kit_insumo';
  productNames?: string[];
  recoveredQuantity?: number;
}

export interface OrderStockControl {
  state: OrderStockControlState;
  reservedAt?: string;
  deductedAt?: string;
  releasedAt?: string;
  recoveredAt?: string;
  idempotencyKey?: string;
  reservedItems?: OrderStockMaterialRecord[];
  consumedItems?: OrderStockMaterialRecord[];
  consumedProducts?: Array<{ productId: string; quantity: number; name?: string }>;
  consumedAddons?: Array<{ addonId: string; quantity: number; name?: string }>;
  reservedVariations?: Array<{
    productId: string;
    productName?: string;
    mode: VariationStockMode;
    variationId?: string;
    variationName?: string;
    optionId?: string;
    optionName?: string;
    combinationId?: string;
    combinationKey?: string;
    combinationLabel?: string;
    quantity: number;
  }>;
  consumedVariations?: Array<{
    productId: string;
    productName?: string;
    mode: VariationStockMode;
    variationId?: string;
    variationName?: string;
    optionId?: string;
    optionName?: string;
    combinationId?: string;
    combinationKey?: string;
    combinationLabel?: string;
    quantity: number;
  }>;
  recoveredItems?: Array<{ insumoId: string; quantity: number; recoveredAt: string; user?: string; notes?: string }>;
  lastOperationBy?: string;
  lastOperationNote?: string;
}

export interface OrderDeliveryRescheduleEntry {
  id: string;
  previousDate: string;
  newDate: string;
  reason: string;
  changedAt: string;
  changedBy: string;
  changedByEmail?: string;
}

export type OrderUnitChecklistGender = 'feminino' | 'masculino' | 'unclassified';

export interface OrderUnitChecklistItem {
  id: string;
  name: string;
  gender: OrderUnitChecklistGender;
  genderConfirmed: boolean;
  itemIndex?: number;
  itemId?: string;
  productName?: string;
  groupId?: string;
  groupTitle?: string;
  allocationId?: string;
  color?: string;
  model?: string;
  variationLabel?: string;
  quantity: number;
  completed: boolean;
  locked?: boolean;
  completedAt?: string;
  completedBy?: string;
  reopenedAt?: string;
  reopenedBy?: string;
}

export interface OrderUnitChecklistHistoryEntry {
  id: string;
  unitId: string;
  unitName: string;
  action: 'complete' | 'reopen' | 'classify';
  previousCompleted?: boolean;
  nextCompleted?: boolean;
  previousGender?: OrderUnitChecklistGender;
  nextGender?: OrderUnitChecklistGender;
  timestamp: string;
  actorName: string;
  actorEmail?: string;
}

export interface Order {
  id: string;
  code: string; // MS12345
  companyId: CompanyId;
  operationType?: OrderOperationType;
  investmentPurpose?: string;
  customerName: string;
  customerCpfCnpj: string;
  contact: string;
  customerEmail?: string;
  customerCep?: string;
  customerStreet?: string;
  customerNumber?: string;
  customerComplement?: string;
  customerNeighborhood?: string;
  customerCity?: string;
  customerState?: string;
  address?: string;
  customerAddress?: string;
  responsible?: string;
  priority?: 'baixa' | 'normal' | 'alta' | 'urgente';
  customizationName?: string;
  customizationTheme?: string;
  customizationColors?: string;
  customizationArtText?: string;
  customizationEventDate?: string;
  customizationNotes?: string;
  payments?: OrderPayment[];
  timeline?: OrderTimelineEvent[];
  updatedBy?: string;
  items: CartItem[];
  subtotal?: number;
  total: number;
  discount?: number;
  paymentMethod?: string;
  status: 'novo pedido' | 'approved' | 'adjustments_requested' | 'quote' | 'approval' | 'waiting_deposit' | 'waiting_production' | 'production' | 'conferencing' | 'assembly' | 'ready' | 'waiting_delivery_release' | 'packaging' | 'delivery' | 'delivered' | 'cancelled' | 'pending' | 'waiting_payment' | 'planned_payment' | 'paid' | 'waiting_remaining' | 'planned_active' | 'fully_paid' | 'finalized';
  createdAt: any; 
  deliveryDate: string;
  estimatedDelivery?: string;
  originalDeliveryDate?: string;
  isDeliveryRescheduled?: boolean;
  deliveryRescheduledCount?: number;
  lastRescheduledAt?: string;
  lastRescheduledBy?: string;
  lastRescheduleReason?: string;
  deliveryRescheduleHistory?: OrderDeliveryRescheduleEntry[];
  retiradaDate?: string;
  retiradaTime?: string;
  pickupFee?: number;
  pickupHolidayName?: string;
  productionDate?: string;
  estimatedProductionDays?: number | null;
  productionLeadTimeLabel?: string;
  productionLeadTimePending?: boolean;
  productionStartDate?: string;
  estimatedCompletionDate?: string;
  productionLeadTimeCustom?: boolean;
  deliveryType?: 'retirada' | 'delivery' | 'shipping';
  shippingCost?: number;
  isEmergency: boolean;
  paymentStatus?: 'pending' | 'paid' | 'cancelled' | 'partial' | 'refunded';
  paymentMode?: 'full' | 'planned';
  paymentModality?: 'signal' | 'full';
  payment_method?: 'full' | 'planned';
  productsTotal?: number;
  paidAmount?: number;
  fullPaymentConditionAccepted?: boolean;
  mpPreferenceId?: string;
  mpInitPoint?: string;
  mpPreferenceAmount?: number;
  mpPreferencePhase?: string;
  mpPreferenceCreatedAt?: string;
  mpLastPaymentStatus?: string;
  mpLastPaymentDetail?: string;
  mpPaymentId?: string;
  mpExternalReference?: string;
  mpPreferenceInvalidatedAt?: string;
  mpPixPaymentId?: string;
  mpPixQrCode?: string;
  mpPixAmount?: number;
  mpPixExpiresAt?: string;
  mpPixStatus?: string;
  mpPixCreatedAt?: string;
  mpCollectorId?: string;
  mpPreviousPixPaymentIds?: string[];
  idempotencyKey?: string;
  trackingToken?: string;
  trackingLinkCreatedAt?: string;
  remainingPaymentSlug?: string;
  remainingPaymentUrl?: string;
  updatedAt?: any;
  plannedMethod?: 'credit_card' | 'digital_booklet';
  remainingAmount?: number;
  remainingInstallments?: number;
  remainingInstallmentValue?: number;
  remainingFee?: number;
  remainingValue?: number;
  isWholesale: boolean;
  observations: string;
  customerObservations?: string;
  internalObservations?: string;
  photos?: string[];
  hasSignal?: boolean;
  signalValue?: number;
  payAmount?: number;
  source?: 'catalog' | 'admin';
  giftInfo?: string;
  giftName?: string;
  giftTheme?: string;
  giftColors?: string;
  roulettePrize?: string;
  roulettePlayed?: boolean;
  insumosDeducted?: boolean;
  stockControl?: OrderStockControl;
  productionStage?: OrderProductionStage;
  productionStatusUpdatedAt?: string;
  productionStatusHistory?: OrderProductionStatusEvent[];
  producedUnits?: number;
  totalUnits?: number;
  unitProductionProgress?: Array<{
    itemId?: string;
    productName?: string;
    producedQty: number;
    totalQty: number;
    updatedAt?: string;
    updatedBy?: string;
  }>;
  productionUnitChecklist?: OrderUnitChecklistItem[];
  productionChecklistHistory?: OrderUnitChecklistHistoryEntry[];
  productionChecklistUpdatedAt?: string;
  deliveryStatus?: OrderDeliveryStatus;
  marketplace?: string;
  marketplaceTax?: number;
  couponCode?: string;
  discountAmount?: number;
  deliveryChecklist?: {
    productsChecked: boolean;
    quantityCorrect: boolean;
    packagingApplied: boolean;
    personalizationChecked: boolean;
    internalNoteValidated: boolean;
  };
  deliveryRating?: {
    quality: number;
    time: number;
    margin: number;
    notes?: string;
  };
  history?: {
    status: Order['status'];
    timestamp: any;
    updatedBy?: string;
    notes?: string;
  }[];
  approvalStatus?: OrderApprovalStatus;
  currentVersion?: number;
  reviewToken?: string;
  reviewLinkCreatedAt?: string;
  customerConfirmedAt?: string;
  customerConfirmedBy?: string;
  changeHistory?: OrderChangeLogEntry[];
  trackingCode?: string;
  shippingLabelUrl?: string;
  productionPriority?: 'normal' | 'alta' | 'urgente';
  assignee?: string;
  atelier?: string;
  batchId?: string;
  customerId?: string;
  // Documentary customer identification snapshot (preserves historical PJ/PF identification on print documents)
  customerPersonType?: 'PF' | 'PJ';
  customerLegalName?: string;
  customerTradeName?: string;
  customerResponsibleName?: string;
  customerResponsibleContact?: string;
  // Pending balances consolidation & settlement fields (server-authoritative)
  pendingBalanceAmount?: number;
  pendingBalanceOrders?: PendingOrderBalanceItem[];
  consolidatedTotal?: number;
  pendingBalanceCustomerId?: string;
  pendingBalanceCustomerName?: string;
  pendingBalanceOwnershipConfirmed?: boolean;
  pendingBalanceSettlementStatus?: 'none' | 'pending' | 'settled' | 'partial_conflict';
  pendingBalanceSettledAt?: string;
  pendingBalanceSettledPaymentId?: string;
  settledPendingOrders?: SettledPendingOrderRecord[];
  settledByOrderId?: string;
  settledByOrderCode?: string;
  settledByMpPaymentId?: string;
  settledAt?: string;
  possibleLegacyMatchAlert?: LegacyMatchOrderFlag | null;
  equipmentUsageControl?: OrderEquipmentUsageControl;
}

export interface OrderEquipmentUsageItem {
  equipmentId: string;
  equipmentName: string;
  equipmentCode?: string;
  usageUnit: EquipmentUsageUnit;
  estimatedQuantity: number;
  actualQuantity: number;
  notes?: string;
}

export interface OrderEquipmentUsageControl {
  estimatedUsages: OrderEquipmentUsageItem[];
  actualUsages: OrderEquipmentUsageItem[];
  appliedUsagesSnapshot?: Record<string, number>;
  appliedToEquipment?: boolean;
  lastUpdatedAt?: string;
  lastUpdatedBy?: string;
  idempotencyKey?: string;
}

export interface OrderChangeLogEntry {
  id: string;
  timestamp: string;
  actor: 'admin' | 'customer';
  actorName?: string;
  field: string;
  fieldLabel: string;
  previousValue: string;
  newValue: string;
  financialDelta?: {
    previousTotal: number;
    newTotal: number;
    difference: number;
  };
  version?: number;
}

export interface PendingOrderBalanceItem {
  orderId: string;
  code: string;
  createdAt?: string;
  status?: string;
  paymentStatus?: string;
  originalTotal: number;
  paidAmount: number;
  remainingAmount: number;
}

export interface SettledPendingOrderRecord {
  orderId: string;
  code: string;
  settledAmount: number;
  previousPaidAmount: number;
  newPaidAmount: number;
  originalTotal: number;
  alreadySettledConcurrently?: boolean;
}

export interface LegacyMatchOrderFlag {
  alertId?: string;
  matchedCustomerId?: string;
  matchedCustomerName: string;
  matchedCustomerPhone?: string;
  matchedBy: 'phone' | 'name' | 'phone_and_name' | 'shared_cnpj_ambiguous';
  pendingOrdersCount: number;
  pendingTotalAmount: number;
  pendingOrderCodes: string[];
  flaggedAt: string;
}

export interface PendingDebtReviewAlert {
  id: string;
  companyId?: CompanyId;
  status: 'pending_review' | 'resolved' | 'dismissed';
  checkoutOrderId?: string;
  checkoutOrderCode?: string;
  checkoutCustomerName: string;
  checkoutCustomerCpfCnpj: string;
  checkoutCustomerPhone: string;
  matchedCustomerId?: string;
  matchedCustomerName: string;
  matchedCustomerPhone?: string;
  matchedBy: 'phone' | 'name' | 'phone_and_name' | 'shared_cnpj_ambiguous';
  reason: string;
  pendingOrders: PendingOrderBalanceItem[];
  pendingTotalAmount: number;
  createdAt: any;
  updatedAt?: any;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNotes?: string;
}

export interface ProductionBatch {
  id: string;
  code: string; // LOTE-0001
  companyId: CompanyId;
  orderIds: string[];
  productIds: string[];
  productNames: string[];
  totalQuantity: number;
  status: 'aberto' | 'em_producao' | 'em_separacao' | 'concluido';
  createdAt: any;
  updatedAt: any;
  startedAt?: any;
  finishedAt?: any;
  estimatedProductionTime?: number; // in minutes
  notes?: string;
  consolidatedInsumos?: { insumoId: string; quantity: number; name: string; unit: string }[];
  history?: {
    status: ProductionBatch['status'];
    timestamp: any;
    updatedBy?: string;
    notes?: string;
  }[];
}

export interface CustomerAddress {
  id: string;
  alias?: string;
  zipCode: string;
  street: string;
  number: string;
  complement?: string;
  neighborhood: string;
  city: string;
  state: string;
  isMain: boolean;
}

export interface CustomerContact {
  id: string;
  name?: string;
  phone: string;
  email?: string;
  type: 'Principal' | 'Financeiro' | 'Entrega' | 'Outro';
  isMain: boolean;
}

export interface CustomerTag {
  id: string;
  name: string;
  color: string;
  active: boolean;
}





export interface CustomerInteraction {
  id: string;
  date: string;
  userId: string;
  userName: string;
  actionType: 'contato' | 'mensagem' | 'observacao' | 'campanha';
  description: string;
}

export interface CustomerNote {
  id: string;
  date: string;
  userId: string;
  userName: string;
  note: string;
  type: 'internal' | 'commercial';
}

export interface Customer {
  id: string;
  code: string; // 5 digits
  name: string;
  personType?: 'PF' | 'PJ';
  legalName?: string;
  tradeName?: string;
  responsibleName?: string;
  contact?: string; // Legacy field
  phone?: string;
  email?: string; // Legacy field
  cpfCnpj?: string;
  birthDate?: string;
  address?: string; // Legacy field
  number?: string; // Legacy field
  complement?: string; // Legacy field
  neighborhood?: string; // Legacy field
  city?: string; // Legacy field
  state?: string; // Legacy field
  zipCode?: string; // Legacy field
  contacts?: CustomerContact[]; // New field
  addresses?: CustomerAddress[]; // New field
  tags?: CustomerTag[];
  internalNotes?: CustomerNote[];
  commercialNotes?: CustomerNote[];
  interactions?: CustomerInteraction[];
  totalSpent: number;
  ordersCount: number;
  pendingBalance?: number;
  createdAt: any;
  companyId?: CompanyId;
  status?: 'Ativo' | 'Inativo' | 'Cadastro incompleto' | 'Cadastro Incompleto';
  notes?: string; // Legacy field
  avatarUrl?: string;
  lastPurchaseDate?: string;
  favoriteProductIds?: string[];
}

export interface Memory {
  id?: string;
  customerId: string;
  customerEmail?: string;
  customerName?: string;
  personName: string;
  date: string; // ISO Date (YYYY-MM-DD)
  eventType: 'Aniversário' | 'Casamento' | 'Maternidade' | 'Outro';
  notes?: string;
  giftPreferences?: string;
  themeOrColors?: string;
  createdAt: any; // Firestore Timestamp
}

export interface FinanceEntry {
  id: string;
  type: 'revenue' | 'expense';
  category: string;
  description: string;
  value: number;
  date: string;
  status: 'paid' | 'pending';
  companyId: CompanyId;
  orderId?: string;
  paymentMethod?: string;
  marketplace?: string;
  marketplaceTax?: number;
}

export interface SystemNotificationConfig {
  id?: string;
  telegram_enabled: boolean;
  notify_new_order?: boolean;
  notify_payment_confirmed?: boolean;
  notify_order_canceled?: boolean;
  notify_order_completed?: boolean;
  notify_low_stock?: boolean;
  notify_new_client?: boolean;
  last_test_ok?: boolean;
  last_test_at?: string | null;
  last_test_error?: string | null;
  last_test_step?: string | null;
  bot_username?: string | null;
  chat_title?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface SiteSettings {
  id: string;
  companyId: CompanyId;
  logoUrl?: string;
  pixQrCode?: string;
  pixType?: 'cpf' | 'cnpj' | 'email' | 'phone' | 'random';
  pixKey?: string;
  pixBeneficiary?: string;
  facebookPixelId?: string;
  waMainMessage?: string;
  waCatalogMessage?: string;
  templateReceipt?: string;
  templateQuote?: string;
  templateCoupon?: string;

  // Additional fields for branding and config
  store_logo?: string;
  store_isotipo?: string;
  store_logo_desktop_height?: number;
  store_logo_mobile_height?: number;
  store_logo_scale?: number;
  store_logo_rotate?: number;
  store_logo_x?: number;
  store_logo_y?: number;
  store_name?: string;
  store_legal_name?: string;
  store_slogan?: string;
  store_cnpj?: string;
  store_contact?: string;
  store_address?: string;
  store_city?: string;
  store_state?: string;
  pickup_available_days?: number[];
  pickup_available_hours?: string[];
  store_qrcode?: string;
  store_pix_key?: string;
  store_pix_name?: string;
  facebook_pixel?: string;
  whatsapp_main_message?: string;
  whatsapp_product_message?: string;
  receipt_footer?: string;
  quote_footer?: string;
  receipt_message?: string;
  coupon_message?: string;
  monthly_goal?: number;
  roulette_prizes?: { id: string; name: string; active: boolean; weight: number }[];
  customDates?: { name: string; day: number; month: number }[];
  theme_primary_color?: string;
  theme_accent_color?: string;
  theme_text_color?: string;
  checkout_banner?: string;
  surprise_card_back_image?: string | null;
  instagram?: string;
  about_me_photo?: string;
  about_me_title?: string;
  about_me_bio?: string;
  about_me_purpose?: string;
  store_description?: string;
  about_us?: string;
  
  // Mercado Pago Pix Automatic (credentials kept exclusively in server env vars)
  pix_automatico_active?: boolean;

  // Static PIX QR Code for 58x210mm thermal non-fiscal receipt ONLY
  pix_thermal_qr_url?: string;
  pix_thermal_qr_storage_path?: string;
  pix_thermal_qr_enabled?: boolean;
  pix_thermal_qr_merchant_name?: string;
  pix_thermal_qr_merchant_city?: string;
  pix_thermal_qr_txid?: string;
  pix_thermal_qr_payload_hash?: string;
  pix_thermal_qr_verified_at?: string;
  pix_thermal_qr_verified_by?: string;
  pix_thermal_qr_updated_at?: string;
  pix_thermal_qr_updated_by?: string;
  
  shipping_rules?: {
    id: string;
    region: string;
    cep_start: string;
    cep_end: string;
    price: number;
    active: boolean;
  }[];

  global_fixed_costs?: number;
  global_labor_cost_per_hour?: number;
  global_labor_cost_per_minute?: number;
  global_tax_rate?: number;
  fixed_costs_list?: { id: string; name: string; value: number; category?: string }[];
  taxes_list?: { id: string; name: string; value: number; type?: string; category?: string }[];
  labor_list?: { id: string; name: string; value: number; category?: string }[];
  labor_minute_list?: { id: string; name: string; value: number; category?: string }[];
  test_mode?: boolean;
  sound_notifications_active?: boolean;
  urgency_price?: number;
  urgency_description?: string;
}

export interface ServiceVariationAllocation {
  id: string;
  selectedVariations?: Record<string, string>;
  variationLabel?: string;
  quantity: number;
  names?: string[];
}

export type ServiceGroupMode = 'coletiva' | 'individual';

export interface ServicePersonalizationGroup {
  id: string;
  title: string;
  mode: ServiceGroupMode;
  collectiveText?: string;
  notes?: string;
  quantity: number;
  names?: string[];
  allocations: ServiceVariationAllocation[];
}

export type PersonalizationApplicationMode = 'all_units' | 'selected_units' | 'individual';
export type PersonalizationChargeMode = 'included' | 'per_unit' | 'per_item';
export type PersonalizationFieldType = 'text' | 'image' | 'select' | 'notes';

export interface OrderItemUnitEntry {
  id: string;
  unitIndex: number; // 1..quantity
  unitCode?: string;
  label?: string;
  variationLabel?: string;
  selectedVariations?: Record<string, string>;
  color?: string;
  model?: string;
  notes?: string;
}

export interface OrderItemPersonalizationEntryValue {
  text?: string;
  fileUrl?: string;
  fileRef?: string;
  fileName?: string;
  hasAlpha?: boolean;
  enabled?: boolean;
  notes?: string;
}

export interface OrderItemPersonalizationDef {
  id: string;
  kind: 'personalization' | 'addon';
  fieldKey: string;
  label: string;
  fieldType: PersonalizationFieldType;
  applicationMode: PersonalizationApplicationMode;
  isIncludedInProduct: boolean;
  chargeMode: PersonalizationChargeMode;
  unitPrice: number;
  required?: boolean;
  groupTitle?: string;
  options?: string[];
  sharedTextValue?: string;
  sharedFileUrl?: string;
  sharedFileRef?: string;
  sharedFileName?: string;
  sharedHasAlpha?: boolean;
  selectedUnitIds?: string[];
  unitValues?: Record<string, OrderItemPersonalizationEntryValue>;
  sourceAddonId?: string;
  sourceType?: AddonSourceType;
  sourceInsumoId?: string;
  sourceCode?: string;
  unit?: InsumoUnit;
  displayOrder?: number;
}

export interface CartItem extends Product {
  quantity: number;
  productId?: string;
  observations?: string;
  selectedVariation?: string;
  selectedVariations?: Record<string, string>;
  selectedVariationDetails?: SelectedVariationSnapshot[];
  variationKey?: string;
  selectedAddons?: SelectedOrderAddon[] | any[];
  baseUnitPrice?: number;
  addonsTotal?: number;
  totalItem?: number;
  personalizationValues?: Record<string, string>;
  personalizationList?: string[];
  personalizationUnits?: OrderItemUnitEntry[];
  multiPersonalizations?: OrderItemPersonalizationDef[];
  appliedWholesaleTierLabel?: string;
  isCustomerSuppliedService?: boolean;
  customerSuppliedProductName?: string;
  customerSuppliedProductDescription?: string;
  servicePersonalizationGroups?: ServicePersonalizationGroup[];
  customization?: {
    name?: string;
    text?: string;
    notes?: string;
  };
  // Production tracking
  productionStatus?: OrderProductionStage;
  productionStartedAt?: any;
  productionFinishedAt?: any;
  atelier?: string;
}

export interface AppConfig {
  company_1_name: string;
  company_1_slogan: string;
  company_1_logo?: string;
  company_2_name: string;
  company_2_slogan: string;
  company_2_logo?: string;
  company_3_name: string;
  company_3_slogan: string;
  company_3_logo?: string;
  company_4_name: string;
  company_4_slogan: string;
  company_4_logo?: string;
  company_5_name?: string;
  company_5_slogan?: string;
  company_5_logo?: string;
  whatsapp_number: string;
  background_color: string;
  text_color: string;
  checkout_banner?: string;
  store_cnpj: string;
  store_qrcode: string;
  discord_webhook: string;
  email_para_pedidos: string;
  
  site_title?: string;
  site_subtitle?: string;
  site_name?: string;

  global_fixed_costs?: number;
  global_labor_cost_per_hour?: number;
  global_labor_cost_per_minute?: number;
  global_tax_rate?: number;
  fixed_costs_list?: { id: string; name: string; value: number; category?: string }[];
  taxes_list?: { id: string; name: string; value: number; type?: string; category?: string }[];
  labor_list?: { id: string; name: string; value: number; category?: string }[];
  labor_minute_list?: { id: string; name: string; value: number; category?: string }[];
}

export interface SaleNotification {
  id: string;
  customerName: string;
  productName: string;
  timeAgo: string;
  cityState?: string;
  companyId: CompanyId;
}

export interface CheckoutData {
  name: string;
  birthDate: string;
  cpfCnpj: string;
  contact: string;
  deliveryType: 'retirada' | 'delivery' | 'shipping';
  address: string;
  city: string;
  state: string;
  zipCode: string;
  paymentMethod: 'pix' | 'credit_card' | 'pix_parcelado' | 'cash' | 'mercadopago' | 'planned';
  paymentMode?: 'full' | 'planned';
  plannedMethod?: 'credit_card' | 'digital_booklet';
  installments?: number;
  needsChange?: 'SIM' | 'NÃO';
  changeAmount?: string;
  observations: string;
  isEmergency?: boolean;
  wonPrize?: string;
  roulettePrize?: string;
  roulettePlayed?: boolean;
  selectedAddons?: string[];
  addonMessage?: string;
}

export type AddonSourceType = 'stock' | 'service';
export type AddonChargeMode = 'per_unit' | 'per_item';

export interface SelectedOrderAddon {
  addonId: string;
  name: string;
  description?: string;
  unitPrice: number;
  quantity: number;
  chargeMode: AddonChargeMode;
  sourceType: AddonSourceType;
  sourceInsumoId?: string;
  sourceCode?: string;
  unit?: InsumoUnit;
  totalPrice: number;
  applicationMode?: PersonalizationApplicationMode;
  appliedUnitIds?: string[];
  appliedUnitCount?: number;
}

export interface CheckoutAddon {
  id: string;
  name: string;
  description?: string;
  price: number;
  image: string;
  active: boolean;
  companyId: CompanyId;
  sourceType?: AddonSourceType;
  sourceInsumoId?: string;
  sourceCode?: string;
  unit?: InsumoUnit;
  chargeMode?: AddonChargeMode;
  stock?: number;
}

export interface Suggestion {
  id: string;
  companyId: string;
  message: string;
  createdAt: any;
  read: boolean;
}

export type CategoryId = 'comercial' | 'profissional' | 'religiosa' | 'sazonal' | 'marketing' | 'social' | 'evento' | 'emocional' | 'feminina' | 'masculina' | 'infantil' | 'escolar' | 'empresarial' | 'casamento' | 'maternidade';

export interface CommemorativeDate {
  id: string;
  name: string;
  description: string;
  category: CategoryId;
  day: number;
  month: number;
  year_fixed: boolean; 
  recurrent: boolean;
  active: boolean;
  theme_color: string;
  icon: string;
  banner?: string;
  hashtags: string[];
  marketing_phrase: string;
  priority: number;
  exclusive_product_id?: string;
  edition_year?: number;
  mobile_id?: 'carnaval' | 'pascoa' | 'corpus_christi' | 'mothers_day' | 'fathers_day' | 'black_friday';
  is_national?: boolean;
  scope?: 'nacional' | 'mundial' | 'regional';
  createdAt: any;
  updatedAt: any;
}

export interface ProductAsset {
  id: string;
  name: string;
  type: 'front_art' | 'back_art' | 'cut_file' | 'mask' | 'template' | 'pdf_print' | 'auxiliary' | 'font' | 'assembly_instruction';
  url: string;
  thumbnailUrl?: string;
  uploadedAt: string;
  lastModifiedAt: string;
  observations?: string;
}

export interface CustomField {
  id: string;
  name: string;
  label: string;
  type: 'text' | 'image' | 'date';
  value: string;
  font: string;
  fontSize: number;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  scale: number;
  isBold?: boolean;
  isItalic?: boolean;
  isUnderline?: boolean;
  textAlign?: 'left' | 'center' | 'right';
  limitCharacters?: number;
  uppercase?: boolean;
}

export interface ProductLayer {
  id: string;
  name: string;
  isVisible: boolean;
  isLocked: boolean;
  index: number;
}

export interface ProductModel extends Product {
  assets: ProductAsset[];
  fields: CustomField[];
  layers: ProductLayer[];
  canvasWidth: number;
  canvasHeight: number;
}

export interface Coupon {
  id: string;
  companyId: CompanyId;
  name: string;
  code: string;
  description?: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  minOrderValue?: number;
  startDate?: string;
  endDate?: string;
  maxUses?: number;
  usesCount: number;
  limitPerClient?: number;
  status: 'active' | 'inactive' | 'archived';
  scope: 'all' | 'products' | 'categories' | 'collections';
  appliedProducts?: string[];
  appliedCategories?: string[];
  appliedCollections?: string[];
  excludedProducts?: string[];
  createdAt: any;
}

export interface Supplier {
  id: string;
  name: string;
  contactName?: string;
  phone: string;
  email?: string;
  cnpj?: string;
  address?: string;
  rating?: number;
  tags?: string[];
  companyId?: CompanyId;
  createdAt: any;
}

export interface PurchaseItem {
  insumoId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  unit: string;
}

export interface PurchaseOrder {
  id: string;
  code: string;
  companyId?: CompanyId | 'shared' | 'all';
  supplierId: string;
  supplierName: string;
  items: PurchaseItem[];
  totalValue: number;
  status: 'pendente' | 'comprado' | 'recebido' | 'cancelado';
  notes?: string;
  orderDate: any;
  deliveryDate?: any;
  createdAt: any;
  updatedAt: any;
}

export interface PromotionalCampaign {
  id: string;
  slug: string;
  name: string;
  description: string;
  marketing_phrase?: string;
  active: boolean;
  startDate?: string;
  endDate?: string;
  banner?: string;
  bannerMobile?: string;
  theme_color?: string;
  products: string[]; // Product IDs
  exclusive_product_id?: string;
  edition_year?: number;
  priority: number;
  createdAt: any;
  updatedAt: any;
}

export interface Campaign {
  id: string;
  internalName?: string;
  title: string;
  subtitle?: string;
  description?: string;
  type: 'banner' | 'carousel' | 'product_highlight' | 'seasonal_campaign';
  active: boolean;
  startDate?: string;
  endDate?: string;
  priority: number;
  companyId: CompanyId | 'all';
  items: string[]; // array of productId or banner data (as JSON string or ID)
  targetPages: ('home' | 'catalog' | 'product')[];
  highlightProductId?: string;
  imageUrl?: string;
  mobileImageUrl?: string;
  colorTheme?: string;
  linkUrl?: string;
  createdAt: any;
  updatedAt?: any;
}

export type AuditModule = 
  | 'Clientes' 
  | 'Produtos' 
  | 'Pedidos' 
  | 'Vendas'
  | 'Produção' 
  | 'Estoque' 
  | 'Compras' 
  | 'Financeiro' 
  | 'Entregas' 
  | 'Configurações' 
  | 'Usuários';

export type AuditActionType = 
  | 'Criação' 
  | 'Alteração' 
  | 'Atualização'
  | 'Exclusão'
  | 'Exclusão Lógica' 
  | 'Mudança de Status' 
  | 'Registro de Pagamento' 
  | 'Entrada de Estoque' 
  | 'Saída de Estoque'
  | 'Cancelamento' 
  | 'Aprovação' 
  | 'Alerta'
  | 'Alteração de Preço' 
  | 'Alteração de Ficha Técnica' 
  | 'Alteração de Prazo'
  | 'Exportação'
  | 'Restauração';

export interface AuditLog {
  id?: string;
  correlationId: string;
  timestamp: any;
  date: string;
  time: string;
  user: {
    uid: string;
    email: string;
    name?: string;
    role: 'Administrador' | 'Gerente' | 'Funcionário';
  };
  module: AuditModule;
  action: AuditActionType;
  resourceId: string;
  resourceName: string;
  oldData?: any;
  newData?: any;
  origin: 'Web' | 'Sistema' | 'API' | 'Automação';
  companyId?: CompanyId;
  details?: any;
}



export type UserRole = 'ADMINISTRADOR' | 'ATENDIMENTO' | 'PRODUCAO' | 'FINANCEIRO';

export interface AdminUser {
  id?: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  lastLogin?: any; // Firestore timestamp
  createdAt: any;
}

export type TrackableLinkChannelHint =
  | 'general'
  | 'nfc'
  | 'qrcode'
  | 'instagram'
  | 'whatsapp'
  | 'print';

export type TrackableDeviceType = 'mobile' | 'tablet' | 'desktop' | 'bot' | 'unknown';

export interface TrackableLinkGeo {
  country?: string;
  region?: string;
  city?: string;
}

export interface TrackableLink {
  code: string;
  name: string;
  destinationUrl: string;
  campaign: string | null;
  channelHint: TrackableLinkChannelHint | null;
  active: boolean;
  totalClicks: number;
  uniqueVisitorsEstimate: number;
  lastAccessedAt: any | null;
  createdAt: any;
  updatedAt: any;
}

export interface TrackableLinkEvent {
  id?: string;
  code: string;
  accessedAt: any;
  deviceType: TrackableDeviceType;
  os: string;
  browser: string;
  referrerDomain: string | null;
  geo: TrackableLinkGeo | null;
  visitorDailyHash?: string;
}

export interface CreateTrackableLinkDTO {
  name: string;
  destinationUrl: string;
  campaign?: string | null;
  channelHint?: TrackableLinkChannelHint | null;
  active?: boolean;
  customCode?: string;
}

export interface UpdateTrackableLinkDTO {
  name?: string;
  destinationUrl?: string;
  campaign?: string | null;
  channelHint?: TrackableLinkChannelHint | null;
  active?: boolean;
}

export interface ListTrackableLinksQueryDTO {
  campaign?: string;
  active?: boolean;
  limit?: number;
  cursor?: string;
}

export interface TrackableLinkListResponseDTO {
  links: TrackableLink[];
  nextCursor: string | null;
}

export interface TrackableLinkMetricsDTO {
  link: TrackableLink;
  recentEvents: TrackableLinkEvent[];
  breakdown: {
    byDevice: Record<string, number>;
    byBrowser: Record<string, number>;
    byOs: Record<string, number>;
    byReferrer: Record<string, number>;
    byCountry: Record<string, number>;
  };
}

