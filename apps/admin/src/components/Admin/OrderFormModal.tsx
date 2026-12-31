import React, { useState, useEffect, useRef } from "react";
import { Order, Product, CompanyId, OrderOperationType, OrderPayment, CheckoutAddon, Insumo, Customer } from "@lapallyra/contracts";
import { subscribeToAddons, subscribeToInsumos } from "../../services/firebaseService";
import { OrderItemAddonsSelector } from "../OrderItemAddonsSelector";
import {
  computeOrderItemTotals,
  computeOrderSubtotalFromItems,
  ensureOrderItemUnits,
  getLinkedAddonsForProduct,
  normalizeSelectedAddonsForItem,
  syncSelectedAddonsFromMultiPersonalizations,
} from "@lapallyra/domain-rules";
import { MultiPersonalizationMatrixEditor } from "./MultiPersonalizationMatrixEditor";
import { calculateOrderMaterialRequirements } from "@lapallyra/domain-rules";
import { OrderMaterialSummaryPanel } from "./OrderMaterialSummaryPanel";
import { WholesaleTiersTable } from "../WholesaleTiersTable";
import { WholesalePersonalizationListEditor } from "../WholesalePersonalizationListEditor";
import {
  getProductMinPurchaseQty,
  getWholesalePersonalizationConfig,
  isWholesaleEnabledForProduct,
  normalizePersonalizationList,
  resolveProductUnitPriceForQty,
  shouldShowWholesalePersonalization,
  validateItemPersonalizationList,
} from "@lapallyra/domain-rules";
import {
  formatVariationPriceHint,
  formatVariationStockBadge,
  getInitialVariationSelection,
  getOptionAvailabilityForSelection,
  normalizeProductVariations,
  parseVariationSelectionMap,
  resolveVariationSelectionContext,
} from "@lapallyra/domain-rules";
import { ServicePersonalizationGroupsEditor } from "../ServicePersonalizationGroupsEditor";
import {
  isServiceProduct,
  normalizeServicePersonalizationGroups,
  resolveServiceItemPricing,
} from "@lapallyra/domain-rules";
import { formatCurrency } from "@lapallyra/domain-rules";
import { addBusinessDays, formatOrderDateBR, calculateDeliveryForecastFromOrderDate } from "@lapallyra/domain-rules";
import { resolveOrderStatusLabelPT } from "@lapallyra/domain-rules";
import { formatPhone, formatCPFOrCNPJ } from "@lapallyra/domain-rules";
import {
  buildOrderCustomerIdentificationSnapshot,
  getCustomerDisplayName,
  inferCustomerPersonType,
  onlyDigits,
} from "@lapallyra/domain-rules";
import {
  CheckCircle,
  Trash2,
  Plus,
  ShoppingBag,
  User,
  Truck,
  Sparkles,
  CreditCard,
  Globe,
  Save,
  Search,
  Loader2,
  AlertCircle,
  Clock,
  Calendar,
} from "lucide-react";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import { OFFICIAL_COMPANY_ID, preserveOrDefaultCompanyId } from "@lapallyra/brand-tokens";
import { asArray, asNumber, asString } from "@lapallyra/domain-rules";
import {
  CLEARED_MP_PREFERENCE_FIELDS,
  computeOrderFinancials,
  shouldInvalidatePendingMpPreference,
} from "@lapallyra/domain-rules";
import {
  PICKUP_EXTRA_FEE_NOTICE,
  PICKUP_TIME_SLOTS,
  evaluatePickupDate,
  validatePickupSelection,
  getTodayBrazilISODate,
  formatPickupDateBR,
} from "@lapallyra/domain-rules";
import {
  calculateOrderProductionLeadTime,
  formatLeadTimeBusinessLabel,
  getMinPickupDateFromLeadTime,
} from "@lapallyra/domain-rules";
import { useCepAutofill } from "../../hooks/useCepAutofill";
import {
  composeFullAddress,
  extractCustomerStructuredAddress,
  extractOrderStructuredAddress,
  formatCep,
  isPickupAddressString,
} from "@lapallyra/domain-rules";
import {
  extractEmbeddedProductionDate,
  resolveInternalOrderObservations,
  resolvePublicOrderObservations,
} from "@lapallyra/domain-rules";
import { NumericInput } from "../ui/NumericInput";
import { parsePtBrNumber } from "@lapallyra/domain-rules";

export interface OrderFormModalProps {
  editingOrder: Partial<Order> | null;
  products: Product[];
  insumos?: Insumo[];
  customers?: Customer[];
  companyId: string;
  onClose: () => void;
  onSave: (data: Partial<Order>) => void;
  /** Kept for backwards compatibility; forms always open full-page per Etapa 90 */
  isPage?: boolean;
}

export const OrderFormModal: React.FC<OrderFormModalProps> = ({
  editingOrder,
  products,
  insumos: propInsumos,
  customers: propCustomers = [],
  onClose,
  onSave,
}) => {
  const orchestrator = useAdminOrchestrator();
  const formRef = useRef<HTMLFormElement>(null);
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const isSavingRef = useRef(false);

  const [items, setItems] = useState<any[]>(() => asArray(editingOrder?.items));
  const [allAddons, setAllAddons] = useState<CheckoutAddon[]>([]);
  const [subscribedInsumos, setSubscribedInsumos] = useState<Insumo[]>([]);

  useEffect(() => {
    const unsub = subscribeToAddons((data) => {
      setAllAddons((data || []) as CheckoutAddon[]);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (propInsumos) return;
    const unsub = subscribeToInsumos((data) => {
      setSubscribedInsumos((data || []) as Insumo[]);
    });
    return () => unsub();
  }, [propInsumos]);

  const effectiveInsumos = propInsumos ?? subscribedInsumos;
  const [shipping, setShipping] = useState(() => asNumber(editingOrder?.shippingCost, 0));
  const [discount, setDiscount] = useState(() => asNumber(editingOrder?.discount, 0));
  const [payments] = useState<OrderPayment[]>(() => {
    const existingPayments = asArray<OrderPayment>(editingOrder?.payments);
    if (existingPayments.length > 0) {
      return [...existingPayments];
    }
    const signalVal = asNumber(editingOrder?.signalValue, 0);
    if (editingOrder?.hasSignal && signalVal > 0) {
      return [
        {
          id: "initial-signal",
          date: new Date().toISOString().split("T")[0],
          amount: signalVal,
          method: asString(editingOrder?.paymentMethod) || "Pix",
          notes: "Pagamento anterior (legado)",
        },
      ];
    }
    return [];
  });

  const initialStructuredAddress = React.useMemo(
    () => extractOrderStructuredAddress(editingOrder),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editingOrder?.id]
  );

  const [customerId, setCustomerId] = useState(() => asString(editingOrder?.customerId));
  const [customerName, setCustomerName] = useState(() => asString(editingOrder?.customerName));
  const [customerSearch, setCustomerSearch] = useState("");
  const [isCustomerDropdownOpen, setIsCustomerDropdownOpen] = useState(false);
  const customerDropdownRef = useRef<HTMLDivElement>(null);

  const [observations, setObservations] = useState(() =>
    resolvePublicOrderObservations(editingOrder)
  );
  const [internalObservations, setInternalObservations] = useState(() =>
    resolveInternalOrderObservations(editingOrder)
  );
  const [productionDate, setProductionDate] = useState(
    () =>
      asString(editingOrder?.productionDate) ||
      extractEmbeddedProductionDate(editingOrder?.observations)
  );
  const [deliveryDateValue, setDeliveryDateValue] = useState(() =>
    asString(editingOrder?.deliveryDate)
  );
  const [operationType, setOperationType] = useState<OrderOperationType>(
    (editingOrder?.operationType as OrderOperationType) || "sale"
  );
  const [investmentPurpose, setInvestmentPurpose] = useState(() =>
    asString(editingOrder?.investmentPurpose)
  );
  const resolvedCompanyId: CompanyId = editingOrder?.companyId
    ? preserveOrDefaultCompanyId(editingOrder.companyId)
    : OFFICIAL_COMPANY_ID;
  const [cpfCnpj, setCpfCnpj] = useState(() => asString(editingOrder?.customerCpfCnpj));
  const [contact, setContact] = useState(() => asString(editingOrder?.contact));
  const [deliveryType, setDeliveryType] = useState(() => {
    const dt = asString(editingOrder?.deliveryType);
    if (dt === "pickup") return "retirada";
    return dt || "retirada";
  });
  const [retiradaDate, setRetiradaDate] = useState(() => asString(editingOrder?.retiradaDate));
  const [retiradaTime, setRetiradaTime] = useState(() => asString(editingOrder?.retiradaTime));
  const legacyRawAddress = React.useMemo(() => {
    const raw = asString(editingOrder?.address);
    return raw && !isPickupAddressString(raw) ? raw : "";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingOrder?.id]);
  const [deliveryCep, setDeliveryCep] = useState(() => initialStructuredAddress.cep);
  const [deliveryStreet, setDeliveryStreet] = useState(() => initialStructuredAddress.street);
  const [deliveryNumber, setDeliveryNumber] = useState(() => initialStructuredAddress.number);
  const [deliveryComplement, setDeliveryComplement] = useState(
    () => initialStructuredAddress.complement
  );
  const [deliveryNeighborhood, setDeliveryNeighborhood] = useState(
    () => initialStructuredAddress.neighborhood
  );
  const [deliveryCity, setDeliveryCity] = useState(() => initialStructuredAddress.city);
  const [deliveryState, setDeliveryState] = useState(() => initialStructuredAddress.state);
  const deliveryNumberRef = useRef<HTMLInputElement>(null);

  const [isWholesale, setIsWholesale] = useState(Boolean(editingOrder?.isWholesale));
  const [responsible, setResponsible] = useState(() => asString(editingOrder?.responsible));
  const [priority] = useState<Order["priority"]>(editingOrder?.priority || "normal");

  const [customizationName, setCustomizationName] = useState(() =>
    asString(editingOrder?.customizationName)
  );
  const [customizationTheme, setCustomizationTheme] = useState(() =>
    asString(editingOrder?.customizationTheme)
  );
  const [customizationColors, setCustomizationColors] = useState(() =>
    asString(editingOrder?.customizationColors)
  );
  const [customizationArtText, setCustomizationArtText] = useState(() =>
    asString(editingOrder?.customizationArtText)
  );
  const [customizationEventDate, setCustomizationEventDate] = useState(() =>
    asString(editingOrder?.customizationEventDate)
  );
  const [customizationNotes, setCustomizationNotes] = useState(() =>
    asString(editingOrder?.customizationNotes)
  );

  const [customLeadTimeDays, setCustomLeadTimeDays] = useState<string>(() => {
    if (
      editingOrder?.productionLeadTimeCustom &&
      typeof editingOrder.estimatedProductionDays === "number" &&
      Number.isFinite(editingOrder.estimatedProductionDays)
    ) {
      return String(Math.max(0, Math.floor(editingOrder.estimatedProductionDays)));
    }
    return "";
  });

  const todayBrazilIso = getTodayBrazilISODate();
  const orderLeadTime = React.useMemo(
    () => calculateOrderProductionLeadTime(items, products),
    [items, products]
  );

  const materialEvaluation = React.useMemo(
    () =>
      calculateOrderMaterialRequirements(items, {
        products,
        insumos: effectiveInsumos,
        addons: allAddons,
        excludeOwnReservedItems: editingOrder?.stockControl?.reservedItems,
      }),
    [items, products, effectiveInsumos, allAddons, editingOrder?.stockControl?.reservedItems]
  );
  const hasCustomLeadTime =
    customLeadTimeDays.trim() !== "" &&
    Number.isFinite(Number(customLeadTimeDays)) &&
    Number(customLeadTimeDays) >= 0;
  const effectiveLeadTimeDays = hasCustomLeadTime
    ? Math.floor(Number(customLeadTimeDays))
    : editingOrder?.id &&
        typeof editingOrder.estimatedProductionDays === "number" &&
        !items.length
      ? editingOrder.estimatedProductionDays
      : orderLeadTime.days;
  const effectiveLeadTimePending = hasCustomLeadTime ? false : orderLeadTime.isPending;
  const effectiveLeadTimeLabel = hasCustomLeadTime
    ? formatLeadTimeBusinessLabel(effectiveLeadTimeDays)
    : orderLeadTime.label;
  const minPickupDateIso = getMinPickupDateFromLeadTime(
    todayBrazilIso,
    hasCustomLeadTime ? effectiveLeadTimeDays : orderLeadTime.minSchedulingDays
  );

  const isPickup = deliveryType === "retirada";
  const pickupEvaluation = evaluatePickupDate(retiradaDate);
  const pickupFee = isPickup ? pickupEvaluation.fee : 0;
  const effectiveShipping = isPickup ? 0 : asNumber(shipping, 0);

  const currentComposedAddress = React.useMemo(
    () =>
      composeFullAddress({
        cep: deliveryCep,
        street: deliveryStreet,
        number: deliveryNumber,
        complement: deliveryComplement,
        neighborhood: deliveryNeighborhood,
        city: deliveryCity,
        state: deliveryState,
      }),
    [
      deliveryCep,
      deliveryStreet,
      deliveryNumber,
      deliveryComplement,
      deliveryNeighborhood,
      deliveryCity,
      deliveryState,
    ]
  );

  const filteredRegisteredCustomers = React.useMemo(() => {
    const list = asArray<Customer>(propCustomers);
    if (!customerSearch.trim()) return list.slice(0, 6);
    const q = customerSearch.toLowerCase().trim();
    return list
      .filter((c) => {
        const displayName = getCustomerDisplayName(c).toLowerCase();
        const name = String(c.name || "").toLowerCase();
        const legalName = String(c.legalName || "").toLowerCase();
        const tradeName = String(c.tradeName || "").toLowerCase();
        const doc = String(c.cpfCnpj || "").toLowerCase();
        const phone = String(c.phone || c.contact || "").toLowerCase();
        return (
          displayName.includes(q) ||
          name.includes(q) ||
          legalName.includes(q) ||
          tradeName.includes(q) ||
          doc.includes(q) ||
          phone.includes(q)
        );
      })
      .slice(0, 8);
  }, [propCustomers, customerSearch]);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (
        customerDropdownRef.current &&
        !customerDropdownRef.current.contains(event.target as Node)
      ) {
        setIsCustomerDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const { cepLoading, cepFeedback, lookupCep, handleCepInputChange, resetCepState } = useCepAutofill({
    numberInputRef: deliveryNumberRef,
    onCepChange: (formatted) => setDeliveryCep(formatted),
    onAddressFound: (result, formattedCep) => {
      setDeliveryCep(formattedCep);
      setDeliveryStreet(result.address || deliveryStreet);
      setDeliveryNeighborhood(result.neighborhood || deliveryNeighborhood);
      setDeliveryCity(result.city || deliveryCity);
      setDeliveryState((result.state || deliveryState).toUpperCase().slice(0, 2));
      clearError("address");
    },
  });

  const handleSelectRegisteredCustomer = (c: Customer) => {
    setCustomerId(c.id || "");
    const resolvedName = asString(getCustomerDisplayName(c) || c.name || c.legalName);
    if (resolvedName) setCustomerName(resolvedName);
    const resolvedPhone = asString(c.phone || c.contact);
    if (resolvedPhone) setContact(formatPhone(resolvedPhone));
    if (c.cpfCnpj) setCpfCnpj(formatCPFOrCNPJ(c.cpfCnpj));
    const addr = extractCustomerStructuredAddress(c);
    setDeliveryCep(addr.cep);
    resetCepState(addr.cep);
    setDeliveryStreet(addr.street);
    setDeliveryNumber(addr.number);
    setDeliveryComplement(addr.complement);
    setDeliveryNeighborhood(addr.neighborhood);
    setDeliveryCity(addr.city);
    setDeliveryState(addr.state);
    clearError("customerName");
    clearError("contact");
    clearError("address");
    setCustomerSearch("");
    setIsCustomerDropdownOpen(false);
  };

  const orderFinancials = computeOrderFinancials(
    {
      ...editingOrder,
      items,
      discount,
      shippingCost: effectiveShipping,
      pickupFee,
      deliveryType,
      operationType,
      payments,
    },
    { preserveStoredTotalIfPaid: false }
  );
  const subtotal = orderFinancials.subtotal;
  const totalWithShipping = orderFinancials.total;
  const totalPaidSum = orderFinancials.paidAmount;
  const barterPaidSum = payments
    .filter((p) => p?.method === "barter" || asString(p?.method).toLowerCase() === "permuta")
    .reduce((sum, p) => sum + asNumber(p?.amount, 0), 0);
  const cashPaidSum = Math.max(0, totalPaidSum - barterPaidSum);
  const remainingValue = orderFinancials.remainingValue;

  const handleAddCatalogProduct = (p: Product, forceNewRow = false) => {
    const minQty = getProductMinPurchaseQty(p);
    const isService = isServiceProduct(p);
    const hasVariations = normalizeProductVariations(p.variations).length > 0;
    const initSel = hasVariations ? getInitialVariationSelection(p, minQty) : {};
    const initVarCtx = resolveVariationSelectionContext({
      product: p,
      quantity: minQty,
      selectedVariations: initSel,
      enforceSelection: false,
      enforceStock: false,
    });
    const targetVarKey = initVarCtx.variationKey || "";

    const existingIdx = !forceNewRow
      ? items.findIndex(
          (i) => (i.productId || i.id) === p.id && (i.variationKey || "") === targetVarKey
        )
      : -1;

    if (existingIdx !== -1) {
      const newItems = [...items];
      const existingItem = newItems[existingIdx];
      const nextQty = (existingItem.quantity || 1) + 1;
      const srvPricing = isService
        ? resolveServiceItemPricing({
            product: p,
            quantity: nextQty,
            servicePersonalizationGroups: existingItem.servicePersonalizationGroups,
            selectedVariations: existingItem.selectedVariations,
            selectedVariationText: existingItem.selectedVariation,
            enforceSelection: false,
          })
        : null;
      const nextCtx = srvPricing
        ? srvPricing.baseContext
        : resolveVariationSelectionContext({
            product: p,
            quantity: nextQty,
            selectedVariations: existingItem.selectedVariations,
            selectedVariationText: existingItem.selectedVariation,
            enforceSelection: false,
            enforceStock: false,
          });
      const nextUnit = srvPricing ? srvPricing.unitPrice : nextCtx.unitPrice;
      const nextTotals = computeOrderItemTotals({
        ...existingItem,
        quantity: nextQty,
        baseUnitPrice: nextUnit,
        retail_price: nextUnit,
        current_price: nextUnit,
      });
      newItems[existingIdx] = {
        ...existingItem,
        quantity: nextQty,
        baseUnitPrice: nextTotals.baseUnitPrice,
        retail_price: nextTotals.baseUnitPrice,
        current_price: nextTotals.baseUnitPrice,
        addonsTotal: nextTotals.addonsTotal,
        totalItem: nextTotals.totalItem,
        appliedWholesaleTierLabel: nextCtx.wholesaleTierLabel || undefined,
      };
      setItems(newItems);
      return;
    }

    const lineId = hasVariations || isService
      ? `${p.id}__${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      : p.id;
    const nextTotals = computeOrderItemTotals({
      ...p,
      id: lineId,
      productId: p.id,
      quantity: minQty,
      baseUnitPrice: initVarCtx.unitPrice,
      retail_price: initVarCtx.unitPrice,
      current_price: initVarCtx.unitPrice,
    });
    setItems([
      ...items,
      {
        ...p,
        id: lineId,
        productId: p.id,
        quantity: minQty,
        baseUnitPrice: nextTotals.baseUnitPrice,
        retail_price: nextTotals.baseUnitPrice,
        current_price: nextTotals.baseUnitPrice,
        addonsTotal: nextTotals.addonsTotal,
        totalItem: nextTotals.totalItem,
        selectedVariation: initVarCtx.selectedVariationText || undefined,
        selectedVariations:
          Object.keys(initVarCtx.selectedVariations).length > 0
            ? initVarCtx.selectedVariations
            : undefined,
        selectedVariationDetails:
          initVarCtx.selectedVariationDetails.length > 0
            ? initVarCtx.selectedVariationDetails
            : undefined,
        variationKey: initVarCtx.variationKey || undefined,
        appliedWholesaleTierLabel: initVarCtx.wholesaleTierLabel || undefined,
        ...(isService
          ? {
              type: "servico" as const,
              isCustomerSuppliedService: true,
              customerSuppliedProductName: "",
              customerSuppliedProductDescription: "",
              servicePersonalizationGroups: [],
            }
          : {}),
      },
    ]);
  };

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [onClose]);

  const clearError = (key: string) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading || isSavingRef.current) return;

    setFormError(null);
    const formData = new FormData(e.currentTarget);
    const nextErrors: Record<string, string> = {};

    const resolvedCustomerName = customerName.trim();
    if (!resolvedCustomerName) {
      nextErrors.customerName = "Informe o nome do cliente.";
    }
    if (!contact.trim()) {
      nextErrors.contact = "Informe o contato do cliente.";
    }
    if (operationType === "investment" && !investmentPurpose.trim()) {
      nextErrors.investmentPurpose = "Informe a finalidade do investimento.";
    }

    if (deliveryType === "retirada") {
      const allowSameHistoricalDate = Boolean(
        editingOrder?.id && retiradaDate && retiradaDate === editingOrder?.retiradaDate
      );
      const pickupValidation = validatePickupSelection(retiradaDate, retiradaTime, {
        allowPastDate: allowSameHistoricalDate,
        minPickupDate: allowSameHistoricalDate ? undefined : minPickupDateIso,
      });
      if (!pickupValidation.valid) {
        nextErrors.pickup =
          pickupValidation.error ||
          "Selecione data e horário (entre 18h e 21h) para retirada no ateliê.";
      }
    } else {
      const missingParts: string[] = [];
      if (!deliveryStreet.trim()) missingParts.push("Logradouro");
      if (!deliveryNumber.trim()) missingParts.push("Número");
      if (!deliveryNeighborhood.trim()) missingParts.push("Bairro");
      if (!deliveryCity.trim()) missingParts.push("Cidade");
      if (missingParts.length > 0 && !legacyRawAddress) {
        nextErrors.address = `Complete o endereço de entrega (${missingParts.join(", ")}).`;
      } else if (!currentComposedAddress && !legacyRawAddress) {
        nextErrors.address = "O endereço é obrigatório para pedidos que exigem entrega.";
      }
    }

    for (const item of items) {
      const catalogProd = products.find((p) => p.id === (item.productId || item.id)) || item;
      const isService = isServiceProduct(catalogProd, item);
      const hasSrvGroupAllocs =
        isService &&
        Array.isArray(item.servicePersonalizationGroups) &&
        item.servicePersonalizationGroups.some(
          (g: any) =>
            Array.isArray(g.allocations) &&
            g.allocations.some(
              (a: any) => a.selectedVariations && Object.keys(a.selectedVariations).length > 0
            )
        );
      const listCheck = validateItemPersonalizationList(
        catalogProd,
        item.quantity || 1,
        item.personalizationList
      );
      if (!listCheck.isValid && listCheck.error) {
        nextErrors.items = `${item.product_name}: ${listCheck.error}`;
        break;
      }
      const varCheck = resolveVariationSelectionContext({
        product: catalogProd,
        quantity: item.quantity || 1,
        selectedVariations: item.selectedVariations,
        selectedVariationText: item.selectedVariation,
        enforceSelection: !hasSrvGroupAllocs,
        enforceStock: !editingOrder?.id && !isService,
      });
      if (!varCheck.isAvailable && varCheck.unavailableReason) {
        nextErrors.items = `${item.product_name}: ${varCheck.unavailableReason}`;
        break;
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setFormError(Object.values(nextErrors)[0]);
      requestAnimationFrame(() => {
        focusFirstFormError(formRef.current);
      });
      return;
    }

    setFieldErrors({});
    isSavingRef.current = true;
    setLoading(true);
    try {
      const isInvestment = operationType === "investment";
      const preservedPayments = [...payments];
      const isLegacyPartial =
        Boolean(editingOrder?.hasSignal) && editingOrder?.paymentStatus === "partial";
      const primaryMethod = isInvestment
        ? "Investimento"
        : preservedPayments.length > 0
          ? asString(editingOrder?.paymentMethod) || preservedPayments[0].method
          : "Mercado Pago (Integral)";

      const finalFullAddress = currentComposedAddress || legacyRawAddress;
      const cleanCustomerObservations = observations.trim();
      const cleanInternalObservations = internalObservations.trim();
      const invalidateMp = shouldInvalidatePendingMpPreference(editingOrder, totalWithShipping);

      const resolvedCustomerId = customerId || editingOrder?.customerId || undefined;
      const matchedPropCustomer = resolvedCustomerId
        ? propCustomers.find((c) => c.id === resolvedCustomerId)
        : undefined;
      const formDocDigits = onlyDigits(cpfCnpj);
      const custDocDigits = onlyDigits(matchedPropCustomer?.cpfCnpj);
      const existingHasSnapshot = Boolean(
        editingOrder?.customerPersonType ||
          editingOrder?.customerLegalName ||
          editingOrder?.customerTradeName ||
          editingOrder?.customerResponsibleName ||
          editingOrder?.customerResponsibleContact
      );
      const customerSnapshot =
        editingOrder &&
        resolvedCustomerId === editingOrder.customerId &&
        existingHasSnapshot &&
        (!formDocDigits || formDocDigits === onlyDigits(editingOrder.customerCpfCnpj))
          ? {
              ...(editingOrder.customerPersonType
                ? { customerPersonType: editingOrder.customerPersonType }
                : {}),
              ...(editingOrder.customerLegalName
                ? { customerLegalName: editingOrder.customerLegalName }
                : {}),
              ...(editingOrder.customerTradeName
                ? { customerTradeName: editingOrder.customerTradeName }
                : {}),
              ...(editingOrder.customerResponsibleName
                ? { customerResponsibleName: editingOrder.customerResponsibleName }
                : {}),
              ...(editingOrder.customerResponsibleContact
                ? { customerResponsibleContact: editingOrder.customerResponsibleContact }
                : {}),
            }
          : matchedPropCustomer &&
              (!formDocDigits || !custDocDigits || formDocDigits === custDocDigits)
            ? buildOrderCustomerIdentificationSnapshot(matchedPropCustomer)
            : {};

      await onSave({
        customerId: resolvedCustomerId,
        customerName: resolvedCustomerName,
        operationType,
        investmentPurpose: isInvestment
          ? investmentPurpose.trim() || "Divulgação / Parceria"
          : undefined,
        contact,
        customerCpfCnpj: cpfCnpj,
        ...customerSnapshot,
        address: isPickup
          ? `Retirada no ateliê - ${formatPickupDateBR(retiradaDate)} às ${retiradaTime}`
          : finalFullAddress,
        customerCep: isPickup ? "" : formatCep(deliveryCep),
        customerStreet: isPickup ? "" : deliveryStreet.trim(),
        customerNumber: isPickup ? "" : deliveryNumber.trim(),
        customerComplement: isPickup ? "" : deliveryComplement.trim(),
        customerNeighborhood: isPickup ? "" : deliveryNeighborhood.trim(),
        customerCity: isPickup ? "" : deliveryCity.trim(),
        customerState: isPickup ? "" : deliveryState.trim().toUpperCase(),
        subtotal,
        productsTotal: subtotal,
        total: totalWithShipping,
        paidAmount: orderFinancials.paidAmount,
        remainingValue: orderFinancials.remainingValue,
        remainingAmount: orderFinancials.remainingAmount,
        status: formData.get("status") as any,
        deliveryDate: isPickup ? retiradaDate : deliveryDateValue,
        productionDate: productionDate || "",
        retiradaDate: isPickup ? retiradaDate : "",
        retiradaTime: isPickup ? retiradaTime : "",
        estimatedProductionDays: effectiveLeadTimePending ? null : effectiveLeadTimeDays,
        productionLeadTimeLabel: effectiveLeadTimeLabel,
        productionLeadTimePending: effectiveLeadTimePending,
        productionLeadTimeCustom: hasCustomLeadTime,
        pickupFee: isPickup ? pickupFee : 0,
        pickupHolidayName: isPickup ? (pickupEvaluation.holidayName || "") : "",
        deliveryType: deliveryType as any,
        shippingCost: effectiveShipping,
        discount: orderFinancials.discount,
        observations: cleanCustomerObservations,
        customerObservations: cleanCustomerObservations,
        internalObservations: cleanInternalObservations,
        payments: preservedPayments,
        hasSignal: isLegacyPartial ? Boolean(editingOrder?.hasSignal) : false,
        signalValue: isLegacyPartial ? asNumber(editingOrder?.signalValue, 0) : 0,
        paymentModality: isLegacyPartial ? (editingOrder?.paymentModality || "signal") : "full",
        paymentMode: isLegacyPartial ? (editingOrder?.paymentMode || "planned") : "full",
        paymentMethod: primaryMethod,
        paymentStatus: orderFinancials.paymentStatus,
        ...(invalidateMp
          ? {
              ...CLEARED_MP_PREFERENCE_FIELDS,
              mpPreferenceInvalidatedAt: new Date().toISOString(),
            }
          : {}),
        items: items.map((item) => {
          const catalogProd = products.find((p) => p.id === (item.productId || item.id)) || item;
          const isService = isServiceProduct(catalogProd, item);
          const varCtx = resolveVariationSelectionContext({
            product: catalogProd,
            quantity: item.quantity || 1,
            selectedVariations: item.selectedVariations,
            selectedVariationText: item.selectedVariation,
            enforceSelection: false,
            enforceStock: false,
          });
          const hasMulti =
            Array.isArray(item.multiPersonalizations) && item.multiPersonalizations.length > 0;
          const syncedUnits = hasMulti
            ? ensureOrderItemUnits(item.personalizationUnits, item.quantity || 1, item)
            : undefined;
          const syncedAddonsForSave = hasMulti
            ? syncSelectedAddonsFromMultiPersonalizations(
                item.selectedAddons,
                item.multiPersonalizations,
                syncedUnits,
                item.quantity || 1
              )
            : item.selectedAddons;
          const totals = computeOrderItemTotals({
            ...item,
            selectedAddons: syncedAddonsForSave,
          });
          return {
            ...item,
            productId: item.productId || catalogProd.id || item.id,
            type: isService ? "servico" : item.type || catalogProd.type,
            isCustomerSuppliedService: isService,
            ...(isService
              ? {
                  customerSuppliedProductName: String(item.customerSuppliedProductName || "").trim(),
                  customerSuppliedProductDescription: String(
                    item.customerSuppliedProductDescription || ""
                  ).trim(),
                  servicePersonalizationGroups: normalizeServicePersonalizationGroups(
                    item.servicePersonalizationGroups
                  ),
                }
              : {}),
            ...(hasMulti
              ? {
                  personalizationUnits: syncedUnits,
                  multiPersonalizations: item.multiPersonalizations,
                }
              : {}),
            baseUnitPrice: totals.baseUnitPrice,
            retail_price: totals.baseUnitPrice,
            current_price: totals.baseUnitPrice,
            addonsTotal: totals.addonsTotal,
            totalItem: totals.totalItem,
            selectedAddons: totals.selectedAddons.length > 0 ? totals.selectedAddons : [],
            selectedVariation: varCtx.selectedVariationText || item.selectedVariation || "",
            selectedVariations:
              Object.keys(varCtx.selectedVariations).length > 0
                ? varCtx.selectedVariations
                : item.selectedVariations || {},
            selectedVariationDetails:
              varCtx.selectedVariationDetails.length > 0
                ? varCtx.selectedVariationDetails
                : item.selectedVariationDetails || [],
            variationKey: varCtx.variationKey || item.variationKey || "",
            personalizationList: normalizePersonalizationList(item.personalizationList),
            appliedWholesaleTierLabel: item.appliedWholesaleTierLabel || varCtx.wholesaleTierLabel || "",
          };
        }),
        isWholesale: isWholesale || items.some((item) => {
          const catalogProd = products.find((p) => p.id === (item.productId || item.id)) || item;
          return resolveProductUnitPriceForQty(catalogProd, item.quantity || 1).isWholesaleTierApplied || Boolean(item.appliedWholesaleTierLabel);
        }),
        isEmergency: formData.get("isEmergency") === "on",
        companyId: resolvedCompanyId,
        marketplace: (formData.get("marketplace") as string) || "",
        marketplaceTax: parsePtBrNumber(formData.get("marketplaceTax")) ?? 0,
        responsible,
        priority,
        customizationName,
        customizationTheme,
        customizationColors,
        customizationArtText,
        customizationEventDate,
        customizationNotes,
      });
      onClose();
    } catch (err) {
      console.error("Erro ao salvar pedido:", err);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Erro ao salvar pedido.",
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: resolvedCompanyId,
        data: { success: false, title: "Erro" },
      });
    } finally {
      isSavingRef.current = false;
      setLoading(false);
    }
  };

  return (
    <AdminFormPageShell
      title={editingOrder?.id ? "Editar pedido" : "Novo pedido"}
      backLabel="Voltar"
      onBack={onClose}
      icon={<ShoppingBag size={18} strokeWidth={1.75} />}
      headerRight={
        <div className="hidden sm:flex items-center gap-2.5">
          {(() => {
            const orderCreatedLabel = formatOrderDateBR(editingOrder?.createdAt);
            const orderDueLabel = formatOrderDateBR(
              isPickup ? retiradaDate : deliveryDateValue
            );
            return (
              <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-[10px] border border-slate-200/80 bg-[#FAF8F5] text-[12px] text-[#1B2537] tabular-nums">
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <Calendar size={13} className="text-[#0F2C59]" />
                  <strong>Pedido:</strong> {orderCreatedLabel || "Não informado"}
                </span>
                {orderDueLabel && (
                  <span className="inline-flex items-center gap-1 whitespace-nowrap border-l border-slate-300/80 pl-2.5">
                    <Clock size={13} className="text-[#A88334]" />
                    <strong>Prazo:</strong> {orderDueLabel}
                  </span>
                )}
              </div>
            );
          })()}
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-[10px] border border-slate-200/80 bg-white/85">
            <span className="text-[12px] text-[#64748B]">Total</span>
            <span className="text-[14px] font-semibold text-[#0F2C59] tabular-nums">
              {formatCurrency(totalWithShipping)}
            </span>
          </div>
        </div>
      }
    >
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        className="w-full flex flex-col"
      >
        {formError && (
          <div className="mx-2 sm:mx-3 mt-3 px-4 py-3 rounded-[12px] bg-rose-50 border border-rose-200/80 text-rose-700 text-[13px] font-medium">
            {formError}
          </div>
        )}

        {/* Operação e Dados do Cliente */}
        <AdminFormSection
          title="Operação e dados do cliente"
          icon={<User size={16} strokeWidth={1.75} />}
          headerVariant="royal"
        >
          <div className="mb-4">
            <span className="admin-form-label">Tipo de operação</span>
            <div className="grid grid-cols-3 gap-2.5">
              {[
                { id: "sale", label: "Venda" },
                { id: "investment", label: "Investimento" },
                { id: "barter", label: "Permuta" },
              ].map((op) => (
                <button
                  key={op.id}
                  type="button"
                  onClick={() => {
                    setOperationType(op.id as OrderOperationType);
                    clearError("investmentPurpose");
                  }}
                  className={`h-[38px] px-3 rounded-[10px] text-[13px] font-medium border transition-all cursor-pointer ${
                    operationType === op.id
                      ? "admin-wizard-option-active"
                      : "bg-white border-slate-200/85 text-[#475569] hover:border-pink-200"
                  }`}
                >
                  {op.label}
                </button>
              ))}
            </div>

            {operationType === "investment" && (
              <div className="mt-3 p-3 rounded-[12px] bg-violet-50/65 border border-violet-200/75 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="order-edit-investment" className="admin-form-label !mb-0 text-violet-950">
                    Finalidade do investimento <span className="text-rose-500">*</span>
                  </label>
                  <span className="text-[11px] font-medium text-violet-700">
                    Não gera receita financeira em caixa
                  </span>
                </div>
                <input
                  id="order-edit-investment"
                  type="text"
                  aria-invalid={Boolean(fieldErrors.investmentPurpose)}
                  value={investmentPurpose}
                  onChange={(e) => {
                    clearError("investmentPurpose");
                    setInvestmentPurpose(e.target.value);
                  }}
                  placeholder="Ex: Divulgação com influenciadora, presente estratégico..."
                  className={`admin-form-input ${
                    fieldErrors.investmentPurpose ? "admin-form-input-error" : ""
                  }`}
                />
                {fieldErrors.investmentPurpose && (
                  <p className="text-[12px] text-rose-600">{fieldErrors.investmentPurpose}</p>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {[
                    "Divulgação com influenciadora",
                    "Presente estratégico",
                    "Campanha promocional",
                    "Parceria comercial",
                    "Material de demonstração",
                  ].map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => {
                        clearError("investmentPurpose");
                        setInvestmentPurpose(example);
                      }}
                      className="px-2.5 py-1 rounded-[8px] bg-white border border-violet-200/80 text-[12px] text-violet-800 hover:bg-violet-100/70 transition-colors cursor-pointer"
                    >
                      + {example}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {propCustomers.length > 0 && (
            <div ref={customerDropdownRef} className="relative mb-3.5">
              <label htmlFor="order-edit-customer-lookup" className="admin-form-label">
                Carregar cliente cadastrado <span className="text-slate-400 font-normal">(opcional — preenche contato e endereço)</span>
              </label>
              <div className="relative">
                <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none" />
                <input
                  id="order-edit-customer-lookup"
                  type="text"
                  value={customerSearch}
                  onFocus={() => setIsCustomerDropdownOpen(true)}
                  onChange={(e) => {
                    setCustomerSearch(e.target.value);
                    setIsCustomerDropdownOpen(true);
                  }}
                  placeholder="Buscar por nome, CPF/CNPJ ou WhatsApp..."
                  className="admin-form-input pl-10"
                />
              </div>
              {isCustomerDropdownOpen && (
                <div className="absolute left-0 right-0 top-full mt-1 z-40 rounded-[12px] border border-slate-200 bg-white shadow-lg max-h-56 overflow-y-auto">
                  {filteredRegisteredCustomers.length === 0 ? (
                    <p className="px-3.5 py-2.5 text-[12px] text-[#64748B]">
                      Nenhum cliente encontrado.
                    </p>
                  ) : (
                    filteredRegisteredCustomers.map((c) => {
                      const label = asString(getCustomerDisplayName(c) || c.name || c.legalName);
                      const isPJ = inferCustomerPersonType(c) === "PJ";
                      const secondaryParts = [
                        isPJ && c.tradeName && (c.legalName || c.name) ? asString(c.legalName || c.name) : "",
                        c.cpfCnpj ? formatCPFOrCNPJ(c.cpfCnpj) : "",
                      ].filter(Boolean);
                      const phone = asString(c.phone || c.contact);
                      const addr = extractCustomerStructuredAddress(c);
                      const addrShort = [addr.street, addr.number, addr.city].filter(Boolean).join(", ");
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => handleSelectRegisteredCustomer(c)}
                          className="w-full text-left px-3.5 py-2.5 hover:bg-[#FAF8F5] border-b border-slate-100 last:border-b-0 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-semibold text-[#0F2C59] truncate">
                              {label}
                            </span>
                            {phone && (
                              <span className="text-[11px] text-[#64748B] tabular-nums shrink-0">
                                {formatPhone(phone)}
                              </span>
                            )}
                          </div>
                          {(secondaryParts.length > 0 || addrShort) && (
                            <p className="text-[11px] text-[#64748B] truncate mt-0.5 tabular-nums">
                              {[...secondaryParts, addrShort].filter(Boolean).join(" · ")}
                            </p>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="md:col-span-2">
              <label htmlFor="order-edit-customer-name" className="admin-form-label">
                Nome do cliente <span className="text-rose-500">*</span>
              </label>
              <input
                id="order-edit-customer-name"
                name="customerName"
                value={customerName}
                required
                aria-invalid={Boolean(fieldErrors.customerName)}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  clearError("customerName");
                }}
                type="text"
                className={`admin-form-input ${
                  fieldErrors.customerName ? "admin-form-input-error" : ""
                }`}
              />
              {fieldErrors.customerName && (
                <p className="text-[12px] text-rose-600 mt-1">{fieldErrors.customerName}</p>
              )}
            </div>

            <div>
              <label htmlFor="order-edit-cpf" className="admin-form-label">
                CPF / CNPJ <span className="text-slate-400 font-normal">(opcional)</span>
              </label>
              <input
                id="order-edit-cpf"
                value={cpfCnpj}
                onChange={(e) => {
                  clearError("cpfCnpj");
                  setCpfCnpj(formatCPFOrCNPJ(e.target.value));
                }}
                placeholder="000.000.000-00"
                aria-invalid={Boolean(fieldErrors.cpfCnpj)}
                type="text"
                className={`admin-form-input ${
                  fieldErrors.cpfCnpj ? "admin-form-input-error" : ""
                }`}
              />
              {fieldErrors.cpfCnpj && (
                <p className="text-[12px] text-rose-600 mt-1">{fieldErrors.cpfCnpj}</p>
              )}
            </div>

            <div>
              <label htmlFor="order-edit-contact" className="admin-form-label">
                WhatsApp / Telefone <span className="text-rose-500">*</span>
              </label>
              <input
                id="order-edit-contact"
                value={contact}
                onChange={(e) => {
                  clearError("contact");
                  setContact(formatPhone(e.target.value));
                }}
                required
                aria-invalid={Boolean(fieldErrors.contact)}
                type="text"
                placeholder="(44) 9 9999-9999"
                className={`admin-form-input ${
                  fieldErrors.contact ? "admin-form-input-error" : ""
                }`}
              />
              {fieldErrors.contact && (
                <p className="text-[12px] text-rose-600 mt-1">{fieldErrors.contact}</p>
              )}
            </div>
          </div>
        </AdminFormSection>

        {/* Entrega, Status e Prazos */}
        <AdminFormSection
          title="Entrega, status e prazos"
          icon={<Truck size={16} strokeWidth={1.75} />}
          headerVariant="royal"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div>
              <label htmlFor="order-edit-delivery-type" className="admin-form-label">
                Tipo de entrega
              </label>
              <select
                id="order-edit-delivery-type"
                value={deliveryType}
                onChange={(e) => {
                  clearError("address");
                  clearError("pickup");
                  setDeliveryType(e.target.value as any);
                }}
                className="admin-form-select"
              >
                <option value="retirada">Retirada no ateliê</option>
                <option value="delivery">Entrega local</option>
                <option value="shipping">Envio (Correios / Transp.)</option>
              </select>
            </div>

            <div>
              <label htmlFor="order-edit-delivery-date" className="admin-form-label">
                Previsão de entrega
              </label>
              <input
                id="order-edit-delivery-date"
                name="deliveryDate"
                readOnly
                value={
                  deliveryDateValue ||
                  calculateDeliveryForecastFromOrderDate(
                    editingOrder?.createdAt
                      ? String(editingOrder.createdAt).split("T")[0]
                      : getTodayBrazilISODate()
                  )
                }
                type="date"
                className="admin-form-input tabular-nums bg-slate-50 text-slate-700 cursor-not-allowed"
              />
              <p className="text-[11px] text-[#64748B] mt-1">
                Prazo de 15 dias corridos.
              </p>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className={`inline-flex items-center gap-1 font-medium ${effectiveLeadTimePending ? "text-amber-700" : "text-[#0F2C59]"}`}>
                  <Clock size={12} className="shrink-0" />
                  {effectiveLeadTimeLabel}
                  {hasCustomLeadTime && " (ajustado)"}
                </span>
                <label className="inline-flex items-center gap-1.5 text-[#64748B]">
                  <span>Ajustar (dias):</span>
                  <NumericInput
                    min={0}
                    step={1}
                    placeholder={orderLeadTime.days !== null ? String(orderLeadTime.days) : "--"}
                    value={customLeadTimeDays}
                    onChange={(e) => setCustomLeadTimeDays(e.target.value)}
                    className="w-16 h-6 px-2 rounded-md border border-slate-200 bg-white text-[11px] font-semibold text-[#1B2537] tabular-nums outline-none focus:border-[#0F2C59]"
                  />
                </label>
              </div>
            </div>

            <div>
              <label htmlFor="order-edit-status" className="admin-form-label">
                Status do pedido
              </label>
              <select
                id="order-edit-status"
                name="status"
                defaultValue={editingOrder?.status || "novo pedido"}
                className="admin-form-select"
              >
                <option value="novo pedido">{resolveOrderStatusLabelPT("novo pedido")}</option>
                <option value="quote">{resolveOrderStatusLabelPT("quote")}</option>
                {editingOrder?.status === "waiting_deposit" && (
                  <option value="waiting_deposit">{resolveOrderStatusLabelPT("waiting_deposit")} (legado)</option>
                )}
                <option value="waiting_payment">{resolveOrderStatusLabelPT("waiting_payment")}</option>
                <option value="approval">{resolveOrderStatusLabelPT("approval")}</option>
                <option value="waiting_production">{resolveOrderStatusLabelPT("waiting_production")}</option>
                <option value="production">{resolveOrderStatusLabelPT("production")}</option>
                <option value="assembly">{resolveOrderStatusLabelPT("assembly")}</option>
                <option value="conferencing">{resolveOrderStatusLabelPT("conferencing")}</option>
                <option value="packaging">{resolveOrderStatusLabelPT("packaging")}</option>
                <option value="ready">{resolveOrderStatusLabelPT("ready")}</option>
                <option value="waiting_delivery_release">{resolveOrderStatusLabelPT("waiting_delivery_release")}</option>
                <option value="delivery">{resolveOrderStatusLabelPT("delivery")}</option>
                <option value="delivered">{resolveOrderStatusLabelPT("delivered")}</option>
                <option value="cancelled">{resolveOrderStatusLabelPT("cancelled")}</option>
              </select>
            </div>

            <div>
              <label htmlFor="order-edit-responsible" className="admin-form-label">
                Responsável
              </label>
              <input
                id="order-edit-responsible"
                type="text"
                placeholder="Nome do responsável..."
                value={responsible}
                onChange={(e) => setResponsible(e.target.value)}
                className="admin-form-input"
              />
            </div>

            {deliveryType !== "retirada" && (
              <div>
                <label htmlFor="order-edit-shipping" className="admin-form-label">
                  Custo do frete (R$)
                </label>
                <NumericInput
                  id="order-edit-shipping"
                  step="0.01"
                  min="0"
                  value={shipping}
                  onChange={(e) => setShipping(Number(e.target.value) || 0)}
                  className="admin-form-input tabular-nums"
                />
              </div>
            )}

            <div className="flex items-end">
              <button
                type="button"
                onClick={() => setIsWholesale(!isWholesale)}
                className={`w-full h-[42px] px-3.5 rounded-[12px] border flex items-center justify-between gap-2 text-[13px] font-medium cursor-pointer transition-colors ${
                  isWholesale
                    ? "bg-amber-50/80 border-amber-300 text-amber-900"
                    : "bg-white border-slate-200/85 text-[#475569] hover:border-pink-200"
                }`}
              >
                <span>Pedido de atacado</span>
                <CheckCircle
                  size={16}
                  className={isWholesale ? "text-amber-600" : "text-slate-300"}
                />
              </button>
            </div>
          </div>

          {/* Agendamento obrigatório para Retirada no ateliê */}
          {deliveryType === "retirada" && (
            <div className="mt-4 p-4 rounded-[12px] border border-slate-200/85 bg-slate-50/65 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[#1E293B]">
                  Agendamento de retirada no ateliê
                </span>
                <span className="text-[12px] text-[#64748B]">
                  18h às 21h · Seg a Sex grátis · Sáb, Dom e feriados + R$ 10,00
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="order-edit-retirada-date" className="admin-form-label">
                    Data da retirada <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="order-edit-retirada-date"
                    type="date"
                    min={
                      editingOrder?.id && editingOrder?.retiradaDate && editingOrder.retiradaDate === retiradaDate
                        ? undefined
                        : minPickupDateIso
                    }
                    value={retiradaDate}
                    aria-invalid={Boolean(fieldErrors.pickup && !retiradaDate)}
                    onChange={(e) => {
                      clearError("pickup");
                      setRetiradaDate(e.target.value);
                    }}
                    className={`admin-form-input tabular-nums ${
                      fieldErrors.pickup && !retiradaDate ? "admin-form-input-error" : ""
                    }`}
                  />
                  <p className="text-[11px] text-[#64748B] mt-1 tabular-nums">
                    Mínimo após produção: <strong className="text-[#0F2C59]">{formatPickupDateBR(minPickupDateIso)}</strong>
                  </p>
                </div>
                <div>
                  <label htmlFor="order-edit-retirada-time" className="admin-form-label">
                    Horário (18h às 21h) <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="order-edit-retirada-time"
                    value={retiradaTime}
                    aria-invalid={Boolean(fieldErrors.pickup && !retiradaTime)}
                    onChange={(e) => {
                      clearError("pickup");
                      setRetiradaTime(e.target.value);
                    }}
                    className={`admin-form-select tabular-nums ${
                      fieldErrors.pickup && !retiradaTime ? "admin-form-input-error" : ""
                    }`}
                  >
                    <option value="">Selecione o horário...</option>
                    {PICKUP_TIME_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {retiradaDate && pickupEvaluation.isValidDate && pickupEvaluation.hasExtraFee && (
                <div
                  role="status"
                  className="rounded-[10px] bg-amber-50 border border-amber-300/90 px-3.5 py-2.5 text-[12px] font-medium text-amber-950 flex items-start gap-2"
                >
                  <AlertCircle size={15} className="text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p>{PICKUP_EXTRA_FEE_NOTICE}</p>
                    {pickupEvaluation.holidayName && (
                      <p className="text-[11px] text-amber-800 mt-0.5">
                        Feriado identificado: {pickupEvaluation.holidayName}.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {retiradaDate && pickupEvaluation.isValidDate && !pickupEvaluation.hasExtraFee && (
                <p className="text-[12px] font-medium text-emerald-700">
                  Retirada gratuita em dia útil ({formatPickupDateBR(retiradaDate)}).
                </p>
              )}

              {fieldErrors.pickup && (
                <p className="text-[12px] font-medium text-rose-600">{fieldErrors.pickup}</p>
              )}
            </div>
          )}

          {/* Bloco único e estruturado de endereço de entrega */}
          {deliveryType !== "retirada" && (
            <div className="mt-4 p-3.5 rounded-[12px] border border-slate-200/80 bg-[#FCF9F3] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[#0F2C59]">
                  Endereço de entrega
                </span>
                {propCustomers.length > 0 && customerId && (
                  <span className="text-[11px] text-[#64748B]">
                    Editável somente para este pedido sem alterar o cadastro do cliente.
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-3">
                  <label htmlFor="order-edit-cep" className="admin-form-label">
                    CEP
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="order-edit-cep"
                      type="text"
                      inputMode="numeric"
                      maxLength={9}
                      placeholder="00000-000"
                      value={deliveryCep}
                      onChange={(e) => {
                        clearError("address");
                        handleCepInputChange(e.target.value);
                      }}
                      onBlur={() => {
                        const clean = deliveryCep.replace(/\D/g, "");
                        if (clean.length === 8) void lookupCep(clean);
                      }}
                      className="admin-form-input tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => void lookupCep(deliveryCep, true)}
                      disabled={cepLoading}
                      title="Buscar endereço pelo CEP"
                      className="admin-btn-secondary h-[38px] px-3 rounded-[10px] inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {cepLoading ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
                    </button>
                  </div>
                </div>
                <div className="sm:col-span-6">
                  <label htmlFor="order-edit-street" className="admin-form-label">
                    Logradouro <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="order-edit-street"
                    type="text"
                    placeholder="Rua, Avenida..."
                    value={deliveryStreet}
                    aria-invalid={Boolean(fieldErrors.address && !deliveryStreet.trim())}
                    onChange={(e) => {
                      clearError("address");
                      setDeliveryStreet(e.target.value);
                    }}
                    className={`admin-form-input ${
                      fieldErrors.address && !deliveryStreet.trim() ? "admin-form-input-error" : ""
                    }`}
                  />
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="order-edit-number" className="admin-form-label">
                    Número <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="order-edit-number"
                    ref={deliveryNumberRef}
                    type="text"
                    placeholder="Nº"
                    value={deliveryNumber}
                    aria-invalid={Boolean(fieldErrors.address && !deliveryNumber.trim())}
                    onChange={(e) => {
                      clearError("address");
                      setDeliveryNumber(e.target.value);
                    }}
                    className={`admin-form-input ${
                      fieldErrors.address && !deliveryNumber.trim() ? "admin-form-input-error" : ""
                    }`}
                  />
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="order-edit-complement" className="admin-form-label">
                    Complemento
                  </label>
                  <input
                    id="order-edit-complement"
                    type="text"
                    placeholder="Apto, bloco, sala..."
                    value={deliveryComplement}
                    onChange={(e) => {
                      clearError("address");
                      setDeliveryComplement(e.target.value);
                    }}
                    className="admin-form-input"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label htmlFor="order-edit-neighborhood" className="admin-form-label">
                    Bairro <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="order-edit-neighborhood"
                    type="text"
                    placeholder="Bairro"
                    value={deliveryNeighborhood}
                    aria-invalid={Boolean(fieldErrors.address && !deliveryNeighborhood.trim())}
                    onChange={(e) => {
                      clearError("address");
                      setDeliveryNeighborhood(e.target.value);
                    }}
                    className={`admin-form-input ${
                      fieldErrors.address && !deliveryNeighborhood.trim() ? "admin-form-input-error" : ""
                    }`}
                  />
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="order-edit-city" className="admin-form-label">
                    Cidade <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="order-edit-city"
                    type="text"
                    placeholder="Cidade"
                    value={deliveryCity}
                    aria-invalid={Boolean(fieldErrors.address && !deliveryCity.trim())}
                    onChange={(e) => {
                      clearError("address");
                      setDeliveryCity(e.target.value);
                    }}
                    className={`admin-form-input ${
                      fieldErrors.address && !deliveryCity.trim() ? "admin-form-input-error" : ""
                    }`}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="order-edit-state" className="admin-form-label">
                    UF
                  </label>
                  <input
                    id="order-edit-state"
                    type="text"
                    maxLength={2}
                    placeholder="PR"
                    value={deliveryState}
                    onChange={(e) => {
                      clearError("address");
                      setDeliveryState(e.target.value.toUpperCase().slice(0, 2));
                    }}
                    className="admin-form-input uppercase"
                  />
                </div>
              </div>

              {cepLoading && (
                <p className="text-[12px] text-[#475569] flex items-center gap-1.5">
                  <Loader2 size={13} className="animate-spin text-[#0F2C59]" /> Buscando CEP...
                </p>
              )}
              {cepFeedback && !cepLoading && (
                <p className={`text-[12px] font-medium ${cepFeedback.type === "success" ? "text-emerald-700" : "text-rose-600"}`}>
                  {cepFeedback.text}
                </p>
              )}
              {fieldErrors.address && (
                <p className="text-[12px] font-medium text-rose-600">{fieldErrors.address}</p>
              )}
              {!fieldErrors.address && !currentComposedAddress && legacyRawAddress && (
                <p className="text-[11px] text-[#64748B]">
                  Endereço legado preservado: <strong className="text-[#1B2537]">{legacyRawAddress}</strong>
                </p>
              )}
            </div>
          )}
        </AdminFormSection>

        {/* Produtos Selecionados */}
        <AdminFormSection
          title="Produtos selecionados"
          icon={<ShoppingBag size={16} strokeWidth={1.75} />}
          headerVariant="royal"
          rightSlot={`${items.length} ${items.length === 1 ? "item" : "itens"}`}
        >
          <div className="mb-3.5">
            <label htmlFor="order-edit-add-product" className="admin-form-label">
              Adicionar produto do catálogo
            </label>
            <select
              id="order-edit-add-product"
              onChange={(e) => {
                const p = products.find((prod) => prod.id === e.target.value);
                if (p) {
                  handleAddCatalogProduct(p);
                }
                e.target.value = "";
              }}
              className="admin-form-select"
            >
              <option value="">+ Selecione um produto para adicionar...</option>
              {products.map((p, pIdx) => (
                <option key={`prod-opt-${p.id}-${pIdx}`} value={p.id}>
                  {p.product_name} — {formatCurrency(p.retail_price)}
                </option>
              ))}
            </select>
          </div>

          {items.length > 0 ? (
            <div className="w-full overflow-x-auto rounded-[12px] border border-slate-200/80 bg-white">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/70">
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B]">
                      Produto
                    </th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-36">
                      Unitário (R$)
                    </th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-28">
                      Qtd
                    </th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-32 text-right">
                      Subtotal
                    </th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-14 text-right">
                      Ação
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((item, idx) => {
                    const totals = computeOrderItemTotals(item);
                    const unitPrice = totals.baseUnitPrice;
                    const catalogProd = products.find(
                      (p) => p.id === (item.productId || item.id)
                    );
                    const currentSelected = normalizeSelectedAddonsForItem(
                      item.selectedAddons,
                      totals.itemQty
                    );
                    const linkedAddons = getLinkedAddonsForProduct(
                      catalogProd || item,
                      allAddons,
                      {
                        onlyActive: true,
                        includeIds: currentSelected.map((s) => s.addonId),
                      }
                    );
                    const hasAddonRow = linkedAddons.length > 0 || currentSelected.length > 0;
                    return (
                      <React.Fragment key={`edit-cart-item-${item.id || "new"}-${idx}`}>
                        <tr>
                          <td className="px-3.5 py-2.5 text-[14px] font-medium text-[#1E293B]">
                            <div>{item.product_name}</div>
                            {isServiceProduct(catalogProd, item) && (
                              <span className="inline-flex items-center mt-0.5 px-1.5 py-0.5 rounded bg-amber-50 border border-[#D4AF37]/60 text-[10px] font-semibold text-[#0F2C59]">
                                Serviço · Produto do cliente
                              </span>
                            )}
                            {totals.addonsTotal > 0 && (
                              <span className="block text-[11px] text-emerald-700 font-semibold">
                                + {formatCurrency(totals.addonsTotal)} em adicionais
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <NumericInput
                              step="0.01"
                              min="0"
                              value={unitPrice}
                              onChange={(e) => {
                                const val = Math.max(0, parseFloat(e.target.value) || 0);
                                const newItems = [...items];
                                const nextTotals = computeOrderItemTotals({
                                  ...newItems[idx],
                                  baseUnitPrice: val,
                                  retail_price: val,
                                  current_price: val,
                                });
                                newItems[idx] = {
                                  ...newItems[idx],
                                  baseUnitPrice: val,
                                  retail_price: val,
                                  current_price: val,
                                  addonsTotal: nextTotals.addonsTotal,
                                  totalItem: nextTotals.totalItem,
                                };
                                setItems(newItems);
                              }}
                              className="admin-form-input tabular-nums"
                            />
                          </td>
                          <td className="px-3.5 py-2.5">
                            <NumericInput
                              min={getProductMinPurchaseQty(catalogProd || item)}
                              value={item.quantity}
                              onChange={(e) => {
                                const srcProd = catalogProd || item;
                                const isService = isServiceProduct(catalogProd, item);
                                const minQty = getProductMinPurchaseQty(srcProd);
                                const nextQty = Math.max(minQty, Number(e.target.value) || minQty);
                                const srvPricing = isService
                                  ? resolveServiceItemPricing({
                                      product: srcProd,
                                      quantity: nextQty,
                                      servicePersonalizationGroups: item.servicePersonalizationGroups,
                                      selectedVariations: item.selectedVariations,
                                      selectedVariationText: item.selectedVariation,
                                      enforceSelection: false,
                                    })
                                  : null;
                                const nextVarCtx = srvPricing
                                  ? srvPricing.baseContext
                                  : resolveVariationSelectionContext({
                                      product: srcProd,
                                      quantity: nextQty,
                                      selectedVariations: item.selectedVariations,
                                      selectedVariationText: item.selectedVariation,
                                      enforceSelection: false,
                                      enforceStock: false,
                                    });
                                const nextUnit = srvPricing ? srvPricing.unitPrice : nextVarCtx.unitPrice;
                                const newItems = [...items];
                                const nextTotals = computeOrderItemTotals({
                                  ...newItems[idx],
                                  quantity: nextQty,
                                  baseUnitPrice: nextUnit,
                                  retail_price: nextUnit,
                                  current_price: nextUnit,
                                });
                                newItems[idx] = {
                                  ...newItems[idx],
                                  quantity: nextQty,
                                  baseUnitPrice: nextTotals.baseUnitPrice,
                                  retail_price: nextTotals.baseUnitPrice,
                                  current_price: nextTotals.baseUnitPrice,
                                  selectedAddons:
                                    nextTotals.selectedAddons.length > 0
                                      ? nextTotals.selectedAddons
                                      : newItems[idx].selectedAddons,
                                  addonsTotal: nextTotals.addonsTotal,
                                  totalItem: nextTotals.totalItem,
                                  appliedWholesaleTierLabel: nextVarCtx.wholesaleTierLabel || undefined,
                                };
                                setItems(newItems);
                              }}
                              className="admin-form-input text-center tabular-nums"
                            />
                          </td>
                          <td className="px-3.5 py-2.5 text-right text-[14px] font-semibold text-[#1E293B] tabular-nums">
                            {formatCurrency(totals.totalItem)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => setItems(items.filter((_, i) => i !== idx))}
                              aria-label="Remover produto"
                              className="w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#64748B] hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                            >
                              <Trash2 size={16} />
                            </button>
                          </td>
                        </tr>
                        {(() => {
                          const sourceForVariations = catalogProd || item;
                          const isService = isServiceProduct(catalogProd, item);
                          const hasSrvGroupAllocs =
                            isService &&
                            Array.isArray(item.servicePersonalizationGroups) &&
                            item.servicePersonalizationGroups.some(
                              (g: any) =>
                                Array.isArray(g.allocations) &&
                                g.allocations.some(
                                  (a: any) =>
                                    a.selectedVariations &&
                                    Object.keys(a.selectedVariations).length > 0
                                )
                            );
                          const itemVariations = normalizeProductVariations(sourceForVariations.variations);
                          if (itemVariations.length === 0) return null;
                          const selectedVarMap = parseVariationSelectionMap(
                            sourceForVariations,
                            item.selectedVariation,
                            item.selectedVariations
                          );
                          const rowVarCtx = resolveVariationSelectionContext({
                            product: sourceForVariations,
                            quantity: totals.itemQty,
                            selectedVariations: selectedVarMap,
                            enforceSelection: !hasSrvGroupAllocs,
                            enforceStock: !editingOrder?.id && !isService,
                          });
                          return (
                            <tr>
                              <td colSpan={5} className="px-3.5 pb-3 pt-1 bg-slate-50/40">
                                <div className="rounded-[10px] border border-slate-200/80 bg-white/90 p-2.5 space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[12px] font-semibold text-[#334155]">
                                      Variações do item
                                    </span>
                                    {catalogProd && (
                                      <button
                                        type="button"
                                        onClick={() => handleAddCatalogProduct(catalogProd, true)}
                                        className="text-[11px] font-semibold text-pink-700 hover:text-pink-800 inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <Plus size={12} /> Duplicar p/ outra variação
                                      </button>
                                    )}
                                  </div>
                                  <div className="space-y-2">
                                    {itemVariations.map((variation, vIdx) => (
                                      <div key={variation.id || `${variation.name}-${vIdx}`} className="space-y-1">
                                        <div className="text-[11px] font-medium text-[#64748B]">
                                          {variation.name}
                                          {variation.unit && variation.unit !== "nenhuma" ? ` (${variation.unit})` : ""}
                                          {selectedVarMap[variation.name] && (
                                            <span className="ml-1.5 font-semibold text-[#1E293B]">
                                              : {selectedVarMap[variation.name]}
                                            </span>
                                          )}
                                        </div>
                                        <div className="flex flex-wrap gap-1.5">
                                          {variation.options.map((opt, oIdx) => {
                                            const isSelected = selectedVarMap[variation.name] === opt.name;
                                            const avail = getOptionAvailabilityForSelection({
                                              product: sourceForVariations,
                                              groupIdOrName: variation.id,
                                              optionNameOrId: opt.name,
                                              currentSelections: selectedVarMap,
                                              quantity: totals.itemQty,
                                            });
                                            const priceHint = formatVariationPriceHint(
                                              opt,
                                              Boolean(variation.isBasePriceGroup),
                                              sourceForVariations,
                                              totals.itemQty
                                            );
                                            const stockBadge = formatVariationStockBadge(
                                              opt,
                                              avail.stockControlled ? avail.availableStock : undefined
                                            );
                                            const canClick = editingOrder?.id
                                              ? avail.selectable || avail.active
                                              : avail.selectable;
                                            return (
                                              <button
                                                key={opt.id || `${variation.name}-${oIdx}`}
                                                type="button"
                                                disabled={!canClick && !isSelected}
                                                onClick={() => {
                                                  if (!canClick) return;
                                                  setFormError(null);
                                                  const nextMap = { ...selectedVarMap, [variation.name]: opt.name };
                                                  const nextCtx = resolveVariationSelectionContext({
                                                    product: sourceForVariations,
                                                    quantity: totals.itemQty,
                                                    selectedVariations: nextMap,
                                                    enforceSelection: false,
                                                    enforceStock: false,
                                                  });
                                                  const newItems = [...items];
                                                  const nextTotals = computeOrderItemTotals({
                                                    ...newItems[idx],
                                                    baseUnitPrice: nextCtx.unitPrice,
                                                    retail_price: nextCtx.unitPrice,
                                                    current_price: nextCtx.unitPrice,
                                                  });
                                                  newItems[idx] = {
                                                    ...newItems[idx],
                                                    selectedVariation: nextCtx.selectedVariationText || undefined,
                                                    selectedVariations: nextCtx.selectedVariations,
                                                    selectedVariationDetails: nextCtx.selectedVariationDetails,
                                                    variationKey: nextCtx.variationKey,
                                                    baseUnitPrice: nextTotals.baseUnitPrice,
                                                    retail_price: nextTotals.baseUnitPrice,
                                                    current_price: nextTotals.baseUnitPrice,
                                                    addonsTotal: nextTotals.addonsTotal,
                                                    totalItem: nextTotals.totalItem,
                                                    appliedWholesaleTierLabel:
                                                      nextCtx.wholesaleTierLabel || newItems[idx].appliedWholesaleTierLabel,
                                                  };
                                                  setItems(newItems);
                                                }}
                                                className={`px-2.5 py-1.5 rounded-[9px] border text-left transition-all ${
                                                  !canClick && !isSelected
                                                    ? "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-75"
                                                    : isSelected
                                                    ? "bg-pink-600 text-white border-pink-600 shadow-xs cursor-pointer"
                                                    : "bg-white text-[#1E293B] border-slate-200 hover:border-pink-300 cursor-pointer"
                                                }`}
                                              >
                                                <div className="text-[12px] font-medium flex items-center gap-1">
                                                  <span>{opt.name}</span>
                                                  {priceHint && (
                                                    <span className={isSelected ? "text-pink-100" : "text-pink-700"}>
                                                      ({priceHint})
                                                    </span>
                                                  )}
                                                </div>
                                                {(opt.description || stockBadge) && (
                                                  <div
                                                    className={`text-[10px] flex flex-wrap gap-x-1.5 ${
                                                      isSelected
                                                        ? "text-pink-100"
                                                        : stockBadge?.isOut
                                                        ? "text-rose-600"
                                                        : "text-[#64748B]"
                                                    }`}
                                                  >
                                                    {opt.description && <span>{opt.description}</span>}
                                                    {stockBadge && <span>{stockBadge.text}</span>}
                                                  </div>
                                                )}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                  {!rowVarCtx.isAvailable && rowVarCtx.unavailableReason && (
                                    <p className="text-[11px] font-medium text-rose-600">
                                      {rowVarCtx.unavailableReason}
                                    </p>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })()}
                        {hasAddonRow && (
                          <tr>
                            <td colSpan={5} className="px-3.5 pb-3 pt-1 bg-slate-50/40">
                              <OrderItemAddonsSelector
                                availableAddons={linkedAddons}
                                selectedAddons={currentSelected}
                                itemQuantity={totals.itemQty}
                                variant="admin"
                                title="Adicionais deste item"
                                onChange={(nextSelected) => {
                                  const newItems = [...items];
                                  const nextTotals = computeOrderItemTotals({
                                    ...newItems[idx],
                                    selectedAddons: nextSelected,
                                  });
                                  newItems[idx] = {
                                    ...newItems[idx],
                                    baseUnitPrice: nextTotals.baseUnitPrice,
                                    retail_price: nextTotals.baseUnitPrice,
                                    current_price: nextTotals.baseUnitPrice,
                                    selectedAddons: nextTotals.selectedAddons,
                                    addonsTotal: nextTotals.addonsTotal,
                                    totalItem: nextTotals.totalItem,
                                  };
                                  setItems(newItems);
                                }}
                              />
                            </td>
                          </tr>
                        )}
                        {(isWholesaleEnabledForProduct(catalogProd || item) || shouldShowWholesalePersonalization(catalogProd || item, item.personalizationList)) && (
                          <tr>
                            <td colSpan={5} className="px-3.5 pb-3 pt-1 bg-slate-50/40 space-y-2.5">
                              {isWholesaleEnabledForProduct(catalogProd || item) && (
                                <WholesaleTiersTable
                                  product={catalogProd || item}
                                  quantity={totals.itemQty}
                                  variant="compact"
                                  onSelectQuantity={(qty) => {
                                    const srcProd = catalogProd || item;
                                    const isService = isServiceProduct(catalogProd, item);
                                    const srvPricing = isService
                                      ? resolveServiceItemPricing({
                                          product: srcProd,
                                          quantity: qty,
                                          servicePersonalizationGroups: item.servicePersonalizationGroups,
                                          selectedVariations: item.selectedVariations,
                                          selectedVariationText: item.selectedVariation,
                                          enforceSelection: false,
                                        })
                                      : null;
                                    const nextVarCtx = srvPricing
                                      ? srvPricing.baseContext
                                      : resolveVariationSelectionContext({
                                          product: srcProd,
                                          quantity: qty,
                                          selectedVariations: item.selectedVariations,
                                          selectedVariationText: item.selectedVariation,
                                          enforceSelection: false,
                                          enforceStock: false,
                                        });
                                    const nextUnit = srvPricing ? srvPricing.unitPrice : nextVarCtx.unitPrice;
                                    const newItems = [...items];
                                    const nextTotals = computeOrderItemTotals({
                                      ...newItems[idx],
                                      quantity: qty,
                                      baseUnitPrice: nextUnit,
                                      retail_price: nextUnit,
                                      current_price: nextUnit,
                                    });
                                    newItems[idx] = {
                                      ...newItems[idx],
                                      quantity: qty,
                                      baseUnitPrice: nextTotals.baseUnitPrice,
                                      retail_price: nextTotals.baseUnitPrice,
                                      current_price: nextTotals.baseUnitPrice,
                                      addonsTotal: nextTotals.addonsTotal,
                                      totalItem: nextTotals.totalItem,
                                      appliedWholesaleTierLabel: nextVarCtx.wholesaleTierLabel || undefined,
                                    };
                                    setItems(newItems);
                                  }}
                                />
                              )}
                              {shouldShowWholesalePersonalization(catalogProd || item, item.personalizationList) && (() => {
                                const config = getWholesalePersonalizationConfig(catalogProd || item);
                                return (
                                  <WholesalePersonalizationListEditor
                                    items={item.personalizationList || []}
                                    targetQuantity={totals.itemQty}
                                    label={config.label}
                                    charLimit={config.charLimit}
                                    required={config.required}
                                    variant="admin"
                                    onChange={(nextList) => {
                                      setFormError(null);
                                      const newItems = [...items];
                                      newItems[idx] = {
                                        ...newItems[idx],
                                        personalizationList: nextList,
                                      };
                                      setItems(newItems);
                                    }}
                                  />
                                );
                              })()}
                            </td>
                          </tr>
                        )}
                        {isServiceProduct(catalogProd, item) && (
                          <tr>
                            <td colSpan={5} className="px-3.5 pb-3 pt-1 bg-slate-50/40">
                              <ServicePersonalizationGroupsEditor
                                productName={item.product_name}
                                productVariations={(catalogProd || item).variations}
                                contractedQuantity={totals.itemQty}
                                onContractedQuantityChange={(nextQty) => {
                                  const srcProd = catalogProd || item;
                                  const minQty = getProductMinPurchaseQty(srcProd);
                                  const clamped = Math.max(minQty, Math.floor(nextQty || minQty));
                                  const srvPricing = resolveServiceItemPricing({
                                    product: srcProd,
                                    quantity: clamped,
                                    servicePersonalizationGroups: item.servicePersonalizationGroups,
                                    selectedVariations: item.selectedVariations,
                                    selectedVariationText: item.selectedVariation,
                                    enforceSelection: false,
                                  });
                                  const nextTotals = computeOrderItemTotals({
                                    ...item,
                                    quantity: clamped,
                                    baseUnitPrice: srvPricing.unitPrice,
                                    retail_price: srvPricing.unitPrice,
                                    current_price: srvPricing.unitPrice,
                                  });
                                  setItems((prev) =>
                                    prev.map((curr, i) =>
                                      i === idx
                                        ? {
                                            ...curr,
                                            quantity: clamped,
                                            baseUnitPrice: nextTotals.baseUnitPrice,
                                            retail_price: nextTotals.baseUnitPrice,
                                            current_price: nextTotals.baseUnitPrice,
                                            addonsTotal: nextTotals.addonsTotal,
                                            totalItem: nextTotals.totalItem,
                                            appliedWholesaleTierLabel:
                                              srvPricing.baseContext.wholesaleTierLabel ||
                                              curr.appliedWholesaleTierLabel,
                                          }
                                        : curr
                                    )
                                  );
                                }}
                                customerSuppliedProductName={item.customerSuppliedProductName || ""}
                                customerSuppliedProductDescription={
                                  item.customerSuppliedProductDescription || ""
                                }
                                onCustomerSuppliedChange={(patch) => {
                                  setFormError(null);
                                  setItems((prev) =>
                                    prev.map((curr, i) => (i === idx ? { ...curr, ...patch } : curr))
                                  );
                                }}
                                groups={item.servicePersonalizationGroups || []}
                                onGroupsChange={(nextGroups) => {
                                  setFormError(null);
                                  setItems((prev) =>
                                    prev.map((curr, i) => {
                                      if (i !== idx) return curr;
                                      const srcProd =
                                        products.find((p) => p.id === (curr.productId || curr.id)) ||
                                        curr;
                                      const srvPricing = resolveServiceItemPricing({
                                        product: srcProd,
                                        quantity: curr.quantity || 1,
                                        servicePersonalizationGroups: nextGroups,
                                        selectedVariations: curr.selectedVariations,
                                        selectedVariationText: curr.selectedVariation,
                                        enforceSelection: false,
                                      });
                                      const nextTotals = computeOrderItemTotals({
                                        ...curr,
                                        baseUnitPrice: srvPricing.unitPrice,
                                        retail_price: srvPricing.unitPrice,
                                        current_price: srvPricing.unitPrice,
                                      });
                                      return {
                                        ...curr,
                                        type: "servico",
                                        isCustomerSuppliedService: true,
                                        servicePersonalizationGroups: nextGroups,
                                        baseUnitPrice: nextTotals.baseUnitPrice,
                                        retail_price: nextTotals.baseUnitPrice,
                                        current_price: nextTotals.baseUnitPrice,
                                        addonsTotal: nextTotals.addonsTotal,
                                        totalItem: nextTotals.totalItem,
                                        appliedWholesaleTierLabel:
                                          srvPricing.baseContext.wholesaleTierLabel ||
                                          curr.appliedWholesaleTierLabel,
                                      };
                                    })
                                  );
                                }}
                                variant="admin"
                              />
                            </td>
                          </tr>
                        )}
                        <tr>
                          <td colSpan={5} className="px-3.5 pb-3 pt-1 bg-[#FAF8F5]/60">
                            <MultiPersonalizationMatrixEditor
                              item={{
                                ...catalogProd,
                                ...item,
                                quantity: totals.itemQty,
                              }}
                              availableAddons={linkedAddons}
                              onChange={({ personalizationUnits, multiPersonalizations, nextQuantity }) => {
                                setFormError(null);
                                setItems((prev) =>
                                  prev.map((curr, i) => {
                                    if (i !== idx) return curr;
                                    const targetQty =
                                      typeof nextQuantity === "number" && nextQuantity >= 1
                                        ? nextQuantity
                                        : curr.quantity;
                                    const syncedAddons = syncSelectedAddonsFromMultiPersonalizations(
                                      curr.selectedAddons,
                                      multiPersonalizations,
                                      personalizationUnits,
                                      targetQty
                                    );
                                    const nextTotals = computeOrderItemTotals({
                                      ...curr,
                                      quantity: targetQty,
                                      selectedAddons: syncedAddons,
                                    });
                                    return {
                                      ...curr,
                                      quantity: targetQty,
                                      personalizationUnits,
                                      multiPersonalizations,
                                      selectedAddons: nextTotals.selectedAddons,
                                      baseUnitPrice: nextTotals.baseUnitPrice,
                                      retail_price: nextTotals.baseUnitPrice,
                                      current_price: nextTotals.baseUnitPrice,
                                      addonsTotal: nextTotals.addonsTotal,
                                      totalItem: nextTotals.totalItem,
                                    };
                                  })
                                );
                              }}
                            />
                          </td>
                        </tr>
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="py-6 px-4 rounded-[12px] border border-dashed border-slate-200/90 bg-slate-50/40 text-center text-[13px] text-[#64748B]">
              Nenhum produto selecionado neste pedido.
            </div>
          )}

          {items.length > 0 && (
            <div className="pt-3">
              <OrderMaterialSummaryPanel
                evaluation={materialEvaluation}
                variant="compact"
              />
            </div>
          )}
        </AdminFormSection>



        {/* Financeiro */}
        <AdminFormSection
          title="Financeiro"
          icon={<CreditCard size={16} strokeWidth={1.75} />}
          headerVariant="royal"
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end mb-4">
            <div className="md:col-span-4">
              <label htmlFor="order-edit-discount" className="admin-form-label">
                Desconto (R$)
              </label>
              <NumericInput
                id="order-edit-discount"
                step="0.01"
                min="0"
                value={discount || ""}
                onChange={(e) => setDiscount(Math.max(0, parseFloat(e.target.value) || 0))}
                placeholder="0,00"
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="md:col-span-8">
              <div className="rounded-[12px] border border-[#D4AF37]/35 bg-[#FAF8F5] px-3.5 py-2.5 text-[12px] text-[#1B2537] leading-snug">
                <span className="font-semibold text-[#0F2C59] block">
                  Pagamento integral via Mercado Pago
                </span>
                Alterações de desconto, produtos, quantidades ou frete podem ser salvas livremente sem registrar pagamento. Pedidos não pagos permanecem pendentes.
              </div>
            </div>
          </div>

          {payments.length > 0 && (
            <div className="mb-4 space-y-2">
              <p className="text-[12px] font-medium text-[#64748B]">
                Pagamentos históricos registrados (somente leitura)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {payments.map((p, pIdx) => {
                  const isBarter =
                    p?.method === "barter" || asString(p?.method).toLowerCase() === "permuta";
                  return (
                    <div
                      key={p?.id || `pay-${pIdx}`}
                      className={`flex items-start justify-between p-3 rounded-[12px] border ${
                        isBarter
                          ? "bg-amber-50/75 border-amber-200 text-amber-950"
                          : "bg-white border-slate-200/80 text-[#1E293B]"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[12px] font-medium text-[#64748B]">
                            {isBarter ? "Permuta" : p.method}
                          </span>
                          <span className="text-[14px] font-semibold tabular-nums">
                            {formatCurrency(p.amount)}
                          </span>
                        </div>
                        {(p.description || p.notes) && (
                          <p className="text-[12px] text-[#64748B] mt-0.5 leading-snug">
                            {p.description || p.notes}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Discreet financial summary strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 p-3 rounded-[12px] border border-slate-200/80 bg-slate-50/55">
            <div>
              <span className="text-[11px] font-medium text-[#64748B] block">Subtotal</span>
              <span className="text-[15px] font-semibold text-[#1E293B] tabular-nums">
                {formatCurrency(subtotal)}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-medium text-[#64748B] block">Desconto</span>
              <span className="text-[15px] font-semibold text-rose-600 tabular-nums">
                -{formatCurrency(discount)}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-medium text-[#64748B] block">
                {isPickup ? "Taxa retirada" : "Frete"}
              </span>
              <span className={`text-[15px] font-semibold tabular-nums ${isPickup && pickupFee > 0 ? "text-amber-700" : "text-[#1E293B]"}`}>
                {isPickup
                  ? pickupFee > 0
                    ? formatCurrency(pickupFee)
                    : "Grátis"
                  : formatCurrency(effectiveShipping)}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-medium text-[#64748B] block">Quitado</span>
              <span className="text-[15px] font-semibold text-emerald-600 tabular-nums">
                {formatCurrency(totalPaidSum)}
              </span>
              {barterPaidSum > 0 && (
                <span className="block text-[10px] text-amber-700 leading-tight">
                  Caixa: {formatCurrency(cashPaidSum)} · Permuta: {formatCurrency(barterPaidSum)}
                </span>
              )}
            </div>
            <div>
              <span className="text-[11px] font-medium text-[#64748B] block">
                {operationType === "investment" ? "Saldo ref." : "Restante"}
              </span>
              <span className="text-[15px] font-semibold text-[#1E293B] tabular-nums">
                {formatCurrency(remainingValue)}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-medium text-[#DB2777] block">
                {operationType === "investment" ? "Valor ref." : "Total final"}
              </span>
              <span className="text-[16px] font-semibold text-[#1E293B] tabular-nums">
                {formatCurrency(totalWithShipping)}
              </span>
            </div>
          </div>
        </AdminFormSection>

        {/* 6. Origem, Marketplace e Observações */}
        <AdminFormSection
          title="Canal de venda e observações"
          icon={<Globe size={16} strokeWidth={1.75} />}
          tint="neutral"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="order-edit-marketplace" className="admin-form-label">
                Plataforma / canal de venda
              </label>
              <select
                id="order-edit-marketplace"
                name="marketplace"
                defaultValue={editingOrder?.marketplace || ""}
                className="admin-form-select"
              >
                <option value="">Nenhum (Venda direta)</option>
                <option value="shopee">Shopee</option>
                <option value="mercado_livre">Mercado Livre</option>
                <option value="elo7">Elo7</option>
                <option value="shein">Shein</option>
                <option value="site_proprio">Site próprio</option>
                <option value="whatsapp">WhatsApp / Instagram</option>
                <option value="outro">Outro canal</option>
              </select>
            </div>

            <div>
              <label htmlFor="order-edit-marketplace-tax" className="admin-form-label">
                Taxa do marketplace (%)
              </label>
              <NumericInput
                id="order-edit-marketplace-tax"
                name="marketplaceTax"
                step="0.01"
                defaultValue={editingOrder?.marketplaceTax ?? ""}
                placeholder="Ex: 12,5"
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="order-edit-observations" className="admin-form-label">
                Observações comerciais <span className="text-slate-400 font-normal">(visíveis ao cliente no orçamento, comprovante e link)</span>
              </label>
              <textarea
                id="order-edit-observations"
                rows={2}
                value={observations}
                onChange={(e) => setObservations(e.target.value)}
                className="admin-form-textarea"
                placeholder="Ex: Condições combinadas, recados ou orientações destinadas ao cliente..."
              />
            </div>

            <div className="md:col-span-2 pt-3 border-t border-slate-200/80 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-[#0F2C59] uppercase tracking-wide">
                  Informações internas (uso exclusivo do Admin e Produção)
                </span>
                <span className="text-[11px] text-[#64748B]">
                  Não aparecem em documentos públicos do cliente.
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
                <div className="md:col-span-4">
                  <label htmlFor="order-edit-production-date" className="admin-form-label">
                    Previsão de produção
                  </label>
                  <input
                    id="order-edit-production-date"
                    type="date"
                    value={productionDate}
                    onChange={(e) => setProductionDate(e.target.value)}
                    className="admin-form-input tabular-nums"
                  />
                </div>
                <div className="md:col-span-8">
                  <label htmlFor="order-edit-internal-observations" className="admin-form-label">
                    Observações administrativas / internas
                  </label>
                  <textarea
                    id="order-edit-internal-observations"
                    rows={2}
                    value={internalObservations}
                    onChange={(e) => setInternalObservations(e.target.value)}
                    className="admin-form-textarea"
                    placeholder="Notas de produção, fornecedor, lote, acabamento interno ou recados da equipe..."
                  />
                </div>
              </div>
            </div>
          </div>
        </AdminFormSection>

        <AdminFormActions
          onCancel={onClose}
          cancelLabel="Cancelar"
          submitLabel="Salvar pedido"
          savingLabel="Salvando..."
          isSaving={loading}
          submitIcon={<Save size={16} />}
        />
      </form>
    </AdminFormPageShell>
  );
};
