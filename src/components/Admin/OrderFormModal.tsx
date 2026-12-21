import React, { useState, useEffect, useRef } from "react";
import { Order, Product, CompanyId, OrderOperationType, OrderPayment, CheckoutAddon, Insumo } from "../../types";
import { subscribeToAddons, subscribeToInsumos } from "../../services/firebaseService";
import { OrderItemAddonsSelector } from "../OrderItemAddonsSelector";
import {
  computeOrderItemTotals,
  computeOrderSubtotalFromItems,
  getLinkedAddonsForProduct,
  normalizeSelectedAddonsForItem,
} from "../../utils/addons";
import { calculateOrderMaterialRequirements } from "../../utils/orderMaterials";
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
} from "../../utils/wholesalePricing";
import {
  formatVariationPriceHint,
  formatVariationStockBadge,
  getInitialVariationSelection,
  getOptionAvailabilityForSelection,
  normalizeProductVariations,
  parseVariationSelectionMap,
  resolveVariationSelectionContext,
} from "../../utils/productVariations";
import { ServicePersonalizationGroupsEditor } from "../ServicePersonalizationGroupsEditor";
import {
  isServiceProduct,
  normalizeServicePersonalizationGroups,
  resolveServiceItemPricing,
} from "../../utils/serviceOrders";
import { formatCurrency } from "../../lib/currencyUtils";
import { addBusinessDays } from "../../lib/dateUtils";
import { formatPhone, formatCPFOrCNPJ } from "../../utils/masks";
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
} from "lucide-react";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import { OFFICIAL_COMPANY_ID, preserveOrDefaultCompanyId } from "../../config/company";
import { asArray, asNumber, asString } from "../../utils/safeData";
import {
  PICKUP_EXTRA_FEE_NOTICE,
  PICKUP_TIME_SLOTS,
  evaluatePickupDate,
  validatePickupSelection,
  getTodayBrazilISODate,
  formatPickupDateBR,
} from "../../utils/pickupScheduling";
import {
  calculateOrderProductionLeadTime,
  formatLeadTimeBusinessLabel,
  getMinPickupDateFromLeadTime,
} from "../../utils/productionLeadTime";
import { useCepAutofill } from "../../hooks/useCepAutofill";
import { formatCep } from "../../utils/address";

export interface OrderFormModalProps {
  editingOrder: Partial<Order> | null;
  products: Product[];
  insumos?: Insumo[];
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
  const [payments, setPayments] = useState<OrderPayment[]>(() => {
    const existingPayments = asArray<OrderPayment>(editingOrder?.payments);
    if (existingPayments.length > 0) {
      return [...existingPayments];
    }
    const signalVal = asNumber(editingOrder?.signalValue, 0);
    if (signalVal > 0) {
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
  const [currentPaymentMethod, setCurrentPaymentMethod] = useState("Pix");
  const [currentPaymentAmount, setCurrentPaymentAmount] = useState<number | "">("");
  const [currentBarterDescription, setCurrentBarterDescription] = useState("");
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const [observations, setObservations] = useState(() => asString(editingOrder?.observations));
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
  const [address, setAddress] = useState(() => asString(editingOrder?.address));
  const [deliveryCep, setDeliveryCep] = useState(() =>
    editingOrder?.customerCep ? formatCep(asString(editingOrder.customerCep)) : ""
  );
  const [deliveryStreet, setDeliveryStreet] = useState("");
  const [deliveryNumber, setDeliveryNumber] = useState(() => asString(editingOrder?.customerNumber));
  const [deliveryNeighborhood, setDeliveryNeighborhood] = useState(() =>
    asString(editingOrder?.customerNeighborhood)
  );
  const [deliveryCity, setDeliveryCity] = useState(() => asString(editingOrder?.customerCity));
  const [deliveryState, setDeliveryState] = useState(() =>
    asString(editingOrder?.customerState).toUpperCase().slice(0, 2)
  );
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

  const composeAddressFromParts = (parts: {
    street?: string;
    number?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
    cep?: string;
  }) => {
    const base = [parts.street, parts.number, parts.neighborhood, parts.city]
      .map((s) => String(s || "").trim())
      .filter(Boolean)
      .join(", ");
    const uf = String(parts.state || "").trim().toUpperCase();
    const cepFmt = parts.cep ? formatCep(parts.cep) : "";
    let full = base;
    if (uf) full = full ? `${full}/${uf}` : uf;
    if (cepFmt && cepFmt.replace(/\D/g, "").length === 8) {
      full = full ? `${full} | CEP ${cepFmt}` : `CEP ${cepFmt}`;
    }
    return full;
  };

  const syncPartsToAddress = (next: {
    street: string;
    number: string;
    neighborhood: string;
    city: string;
    state: string;
    cep: string;
  }) => {
    const composed = composeAddressFromParts(next);
    if (composed) {
      setAddress(composed);
      clearError("address");
    }
  };

  const { cepLoading, cepFeedback, lookupCep, handleCepInputChange } = useCepAutofill({
    numberInputRef: deliveryNumberRef,
    onCepChange: (formatted) => setDeliveryCep(formatted),
    onAddressFound: (result, formattedCep) => {
      const nextStreet = result.address || deliveryStreet;
      const nextNeighborhood = result.neighborhood || deliveryNeighborhood;
      const nextCity = result.city || deliveryCity;
      const nextState = (result.state || deliveryState).toUpperCase().slice(0, 2);
      setDeliveryCep(formattedCep);
      setDeliveryStreet(nextStreet);
      setDeliveryNeighborhood(nextNeighborhood);
      setDeliveryCity(nextCity);
      setDeliveryState(nextState);
      syncPartsToAddress({
        street: nextStreet,
        number: deliveryNumber,
        neighborhood: nextNeighborhood,
        city: nextCity,
        state: nextState,
        cep: formattedCep,
      });
    },
  });

  const subtotal = computeOrderSubtotalFromItems(items);
  const totalWithShipping = Math.max(0, subtotal - asNumber(discount, 0) + effectiveShipping + pickupFee);

  const totalPaidSum = payments.reduce((sum, p) => sum + asNumber(p?.amount, 0), 0);
  const barterPaidSum = payments
    .filter((p) => p?.method === "barter" || asString(p?.method).toLowerCase() === "permuta")
    .reduce((sum, p) => sum + asNumber(p?.amount, 0), 0);
  const cashPaidSum = Math.max(0, totalPaidSum - barterPaidSum);
  const remainingValue = Math.max(0, totalWithShipping - totalPaidSum);

  const handleAddPayment = () => {
    setPaymentError(null);
    const amountNum =
      typeof currentPaymentAmount === "number"
        ? currentPaymentAmount
        : parseFloat(currentPaymentAmount || "0");
    if (!amountNum || isNaN(amountNum) || amountNum <= 0) {
      setPaymentError("Informe um valor de pagamento válido maior que zero.");
      return;
    }
    if (currentPaymentMethod === "barter" && !currentBarterDescription.trim()) {
      setPaymentError(
        "A descrição do que foi recebido é obrigatória para pagamentos em Permuta."
      );
      return;
    }

    const newPay: OrderPayment = {
      id: Date.now().toString(),
      date: new Date().toISOString().split("T")[0],
      amount: amountNum,
      method: currentPaymentMethod,
      description:
        currentPaymentMethod === "barter" ? currentBarterDescription.trim() : undefined,
      notes: "",
    };

    setPayments((prev) => [...prev, newPay]);
    setCurrentPaymentAmount("");
    setCurrentBarterDescription("");
  };

  const handleRemovePayment = (id: string) => {
    setPayments((prev) => prev.filter((p) => p.id !== id));
  };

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

    const customerName = ((formData.get("customerName") as string) || "").trim();
    if (!customerName) {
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
      const composed = composeAddressFromParts({
        street: deliveryStreet,
        number: deliveryNumber,
        neighborhood: deliveryNeighborhood,
        city: deliveryCity,
        state: deliveryState,
        cep: deliveryCep,
      });
      const addressVal = (address.trim() || composed).trim();
      if (!addressVal) {
        nextErrors.address = "O endereço é obrigatório para pedidos que exigem entrega.";
      } else {
        const segments = addressVal
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (segments.length < 3 || addressVal.length < 15) {
          nextErrors.address =
            "Preencha o endereço completo (Rua, Número, Bairro e Cidade separados por vírgula).";
        }
      }
    }

    const pendingAmount =
      typeof currentPaymentAmount === "number"
        ? currentPaymentAmount
        : parseFloat(currentPaymentAmount || "0");
    if (pendingAmount && pendingAmount > 0 && currentPaymentMethod === "barter" && !currentBarterDescription.trim()) {
      nextErrors.barterDescription =
        "A descrição do que foi recebido é obrigatória para o pagamento em Permuta.";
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
      const finalPayments = [...payments];
      if (pendingAmount && pendingAmount > 0) {
        finalPayments.push({
          id: Date.now().toString(),
          date: new Date().toISOString().split("T")[0],
          amount: pendingAmount,
          method: currentPaymentMethod,
          description:
            currentPaymentMethod === "barter" ? currentBarterDescription.trim() : undefined,
          notes: "",
        });
      }

      const calculatedTotalPaid = finalPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
      const isInvestment = operationType === "investment";
      const primaryMethod =
        isInvestment && finalPayments.length === 0
          ? "Investimento"
          : finalPayments.length === 1
          ? finalPayments[0].method === "barter"
            ? "Permuta"
            : finalPayments[0].method
          : finalPayments.length > 1
          ? "Múltiplos"
          : "Não informado";

      const calculatedPaymentStatus =
        isInvestment && finalPayments.length === 0
          ? "paid"
          : calculatedTotalPaid >= totalWithShipping - 0.01
          ? "paid"
          : calculatedTotalPaid > 0
          ? "partial"
          : "pending";

      const composed = composeAddressFromParts({
        street: deliveryStreet,
        number: deliveryNumber,
        neighborhood: deliveryNeighborhood,
        city: deliveryCity,
        state: deliveryState,
        cep: deliveryCep,
      });

      await onSave({
        customerName,
        operationType,
        investmentPurpose: isInvestment
          ? investmentPurpose.trim() || "Divulgação / Parceria"
          : undefined,
        contact,
        customerCpfCnpj: cpfCnpj,
        address: isPickup
          ? `Retirada no ateliê - ${formatPickupDateBR(retiradaDate)} às ${retiradaTime}`
          : (address.trim() || composed).trim(),
        customerCep: isPickup ? "" : formatCep(deliveryCep),
        customerNumber: isPickup ? "" : deliveryNumber.trim(),
        customerNeighborhood: isPickup ? "" : deliveryNeighborhood.trim(),
        customerCity: isPickup ? "" : deliveryCity.trim(),
        customerState: isPickup ? "" : deliveryState.trim().toUpperCase(),
        total: totalWithShipping,
        status: formData.get("status") as any,
        deliveryDate: isPickup ? retiradaDate : (formData.get("deliveryDate") as string),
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
        discount,
        observations,
        payments: finalPayments,
        hasSignal: editingOrder?.hasSignal ? Boolean(editingOrder.hasSignal) : false,
        signalValue: editingOrder?.hasSignal ? asNumber(editingOrder.signalValue, 0) : 0,
        paymentModality: editingOrder?.hasSignal ? (editingOrder.paymentModality || "signal") : "full",
        paymentMode: editingOrder?.hasSignal ? (editingOrder.paymentMode || "planned") : "full",
        paymentMethod: primaryMethod,
        paymentStatus: calculatedPaymentStatus,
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
          const totals = computeOrderItemTotals(item);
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
        marketplaceTax: Number(formData.get("marketplaceTax")) || 0,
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
        <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-[10px] border border-slate-200/80 bg-white/85">
          <span className="text-[12px] text-[#64748B]">Total</span>
          <span className="text-[14px] font-semibold text-[#1E293B] tabular-nums">
            {formatCurrency(totalWithShipping)}
          </span>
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

        {/* 1. Operação e Dados do Cliente */}
        <AdminFormSection
          title="Operação e dados do cliente"
          icon={<User size={16} strokeWidth={1.75} />}
          tint="rose"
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

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="md:col-span-2">
              <label htmlFor="order-edit-customer-name" className="admin-form-label">
                Nome do cliente <span className="text-rose-500">*</span>
              </label>
              <input
                id="order-edit-customer-name"
                name="customerName"
                defaultValue={editingOrder?.customerName}
                required
                aria-invalid={Boolean(fieldErrors.customerName)}
                onChange={() => clearError("customerName")}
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

        {/* 2. Entrega, Status e Prazos */}
        <AdminFormSection
          title="Entrega, status e prazos"
          icon={<Truck size={16} strokeWidth={1.75} />}
          tint="lilac"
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
                <option value="delivery">Delivery local</option>
                <option value="shipping">Envio (Correios / Transp.)</option>
              </select>
            </div>

            {deliveryType !== "retirada" && (
              <div className="md:col-span-2">
                <label htmlFor="order-edit-address" className="admin-form-label">
                  Endereço completo <span className="text-rose-500">*</span>
                </label>
                <input
                  id="order-edit-address"
                  name="address"
                  value={address}
                  required
                  aria-invalid={Boolean(fieldErrors.address)}
                  onChange={(e) => {
                    clearError("address");
                    setAddress(e.target.value);
                  }}
                  type="text"
                  placeholder="Rua, Número, Bairro, Cidade"
                  className={`admin-form-input ${
                    fieldErrors.address ? "admin-form-input-error" : ""
                  }`}
                />
                {fieldErrors.address && (
                  <p className="text-[12px] text-rose-600 mt-1">{fieldErrors.address}</p>
                )}
              </div>
            )}

            <div>
              <label htmlFor="order-edit-delivery-date" className="admin-form-label">
                Previsão de entrega
              </label>
              <input
                id="order-edit-delivery-date"
                name="deliveryDate"
                defaultValue={
                  editingOrder?.deliveryDate ||
                  (effectiveLeadTimePending ? "" : addBusinessDays(new Date(), effectiveLeadTimeDays ?? 3))
                }
                required={deliveryType !== "retirada" && !effectiveLeadTimePending}
                type="date"
                className="admin-form-input"
              />
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className={`inline-flex items-center gap-1 font-medium ${effectiveLeadTimePending ? "text-amber-700" : "text-[#0F2C59]"}`}>
                  <Clock size={12} className="shrink-0" />
                  {effectiveLeadTimeLabel}
                  {hasCustomLeadTime && " (ajustado)"}
                </span>
                <label className="inline-flex items-center gap-1.5 text-[#64748B]">
                  <span>Ajustar (dias):</span>
                  <input
                    type="number"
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
                <option value="novo pedido">Novo pedido</option>
                <option value="quote">Orçamento</option>
                {editingOrder?.status === "waiting_deposit" && (
                  <option value="waiting_deposit">Sinal (legado)</option>
                )}
                <option value="waiting_payment">Aguardando pagamento</option>
                <option value="approval">Aprovação</option>
                <option value="production">Em produção</option>
                <option value="assembly">Montagem</option>
                <option value="conferencing">Conferência</option>
                <option value="packaging">Embalagem</option>
                <option value="ready">Pronto para entregar</option>
                <option value="waiting_delivery_release">Aguardando liberação</option>
                <option value="delivery">À caminho</option>
                <option value="delivered">Entregue / Recebido</option>
                <option value="cancelled">Cancelado</option>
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
                <input
                  id="order-edit-shipping"
                  type="number"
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

          {/* Busca rápida por CEP com foco automático em Número */}
          {deliveryType !== "retirada" && (
            <div className="mt-4 p-4 rounded-[12px] border border-slate-200/80 bg-slate-50/50 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-3">
                  <label htmlFor="order-edit-cep" className="admin-form-label">
                    CEP (preenchimento automático)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="order-edit-cep"
                      type="text"
                      inputMode="numeric"
                      maxLength={9}
                      placeholder="00000-000"
                      value={deliveryCep}
                      onChange={(e) => handleCepInputChange(e.target.value)}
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
                <div className="sm:col-span-4">
                  <label htmlFor="order-edit-street" className="admin-form-label">
                    Logradouro
                  </label>
                  <input
                    id="order-edit-street"
                    type="text"
                    placeholder="Rua, Avenida..."
                    value={deliveryStreet}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDeliveryStreet(val);
                      syncPartsToAddress({
                        street: val,
                        number: deliveryNumber,
                        neighborhood: deliveryNeighborhood,
                        city: deliveryCity,
                        state: deliveryState,
                        cep: deliveryCep,
                      });
                    }}
                    className="admin-form-input"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="order-edit-number" className="admin-form-label">
                    Número
                  </label>
                  <input
                    id="order-edit-number"
                    ref={deliveryNumberRef}
                    type="text"
                    placeholder="Nº"
                    value={deliveryNumber}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDeliveryNumber(val);
                      syncPartsToAddress({
                        street: deliveryStreet,
                        number: val,
                        neighborhood: deliveryNeighborhood,
                        city: deliveryCity,
                        state: deliveryState,
                        cep: deliveryCep,
                      });
                    }}
                    className="admin-form-input"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor="order-edit-neighborhood" className="admin-form-label">
                    Bairro
                  </label>
                  <input
                    id="order-edit-neighborhood"
                    type="text"
                    placeholder="Bairro"
                    value={deliveryNeighborhood}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDeliveryNeighborhood(val);
                      syncPartsToAddress({
                        street: deliveryStreet,
                        number: deliveryNumber,
                        neighborhood: val,
                        city: deliveryCity,
                        state: deliveryState,
                        cep: deliveryCep,
                      });
                    }}
                    className="admin-form-input"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label htmlFor="order-edit-city" className="admin-form-label">
                    Cidade
                  </label>
                  <input
                    id="order-edit-city"
                    type="text"
                    placeholder="Cidade"
                    value={deliveryCity}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDeliveryCity(val);
                      syncPartsToAddress({
                        street: deliveryStreet,
                        number: deliveryNumber,
                        neighborhood: deliveryNeighborhood,
                        city: val,
                        state: deliveryState,
                        cep: deliveryCep,
                      });
                    }}
                    className="admin-form-input"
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
                      const val = e.target.value.toUpperCase().slice(0, 2);
                      setDeliveryState(val);
                      syncPartsToAddress({
                        street: deliveryStreet,
                        number: deliveryNumber,
                        neighborhood: deliveryNeighborhood,
                        city: deliveryCity,
                        state: val,
                        cep: deliveryCep,
                      });
                    }}
                    className="admin-form-input uppercase"
                  />
                </div>
              </div>
              {cepLoading && (
                <p className="text-[12px] text-[#475569] flex items-center gap-1.5">
                  <Loader2 size={13} className="animate-spin text-pink-600" /> Buscando CEP...
                </p>
              )}
              {cepFeedback && !cepLoading && (
                <p className={`text-[12px] font-medium ${cepFeedback.type === "success" ? "text-emerald-700" : "text-rose-600"}`}>
                  {cepFeedback.text}
                </p>
              )}
            </div>
          )}
        </AdminFormSection>

        {/* 3. Produtos Selecionados */}
        <AdminFormSection
          title={`Produtos selecionados (${items.length})`}
          icon={<ShoppingBag size={16} strokeWidth={1.75} />}
          tint="sky"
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
                            <input
                              type="number"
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
                            <input
                              type="number"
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

        {/* 4. Personalização do Pedido */}
        <AdminFormSection
          title="Personalização do pedido"
          icon={<Sparkles size={16} strokeWidth={1.75} />}
          tint="rose"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div>
              <label htmlFor="order-edit-cust-name" className="admin-form-label">
                Nome para personalização
              </label>
              <input
                id="order-edit-cust-name"
                type="text"
                placeholder="Nome do aniversariante, casal, etc."
                value={customizationName}
                onChange={(e) => setCustomizationName(e.target.value)}
                className="admin-form-input"
              />
            </div>

            <div>
              <label htmlFor="order-edit-cust-theme" className="admin-form-label">
                Tema
              </label>
              <input
                id="order-edit-cust-theme"
                type="text"
                placeholder="Tema do evento..."
                value={customizationTheme}
                onChange={(e) => setCustomizationTheme(e.target.value)}
                className="admin-form-input"
              />
            </div>

            <div>
              <label htmlFor="order-edit-cust-colors" className="admin-form-label">
                Cores
              </label>
              <input
                id="order-edit-cust-colors"
                type="text"
                placeholder="Ex: Rosa e dourado..."
                value={customizationColors}
                onChange={(e) => setCustomizationColors(e.target.value)}
                className="admin-form-input"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="order-edit-cust-art" className="admin-form-label">
                Texto da arte
              </label>
              <input
                id="order-edit-cust-art"
                type="text"
                placeholder="Texto que irá na arte..."
                value={customizationArtText}
                onChange={(e) => setCustomizationArtText(e.target.value)}
                className="admin-form-input"
              />
            </div>

            <div>
              <label htmlFor="order-edit-cust-event-date" className="admin-form-label">
                Data do evento
              </label>
              <input
                id="order-edit-cust-event-date"
                type="date"
                value={customizationEventDate}
                onChange={(e) => setCustomizationEventDate(e.target.value)}
                className="admin-form-input"
              />
            </div>

            <div className="md:col-span-2 lg:col-span-3">
              <label htmlFor="order-edit-cust-notes" className="admin-form-label">
                Observações da personalização
              </label>
              <textarea
                id="order-edit-cust-notes"
                rows={2}
                placeholder="Detalhes específicos da personalização..."
                value={customizationNotes}
                onChange={(e) => setCustomizationNotes(e.target.value)}
                className="admin-form-textarea"
              />
            </div>
          </div>
        </AdminFormSection>

        {/* 5. Financeiro e Pagamentos */}
        <AdminFormSection
          title="Financeiro e pagamentos"
          icon={<CreditCard size={16} strokeWidth={1.75} />}
          tint="lilac"
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end mb-4">
            <div className="md:col-span-3">
              <label htmlFor="order-edit-discount" className="admin-form-label">
                Desconto (R$)
              </label>
              <input
                id="order-edit-discount"
                type="number"
                step="0.01"
                min="0"
                value={discount || ""}
                onChange={(e) => setDiscount(parseFloat(e.target.value) || 0)}
                placeholder="0,00"
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="md:col-span-4">
              <label htmlFor="order-edit-pay-method" className="admin-form-label">
                Forma de pagamento
              </label>
              <select
                id="order-edit-pay-method"
                value={currentPaymentMethod}
                onChange={(e) => setCurrentPaymentMethod(e.target.value)}
                className="admin-form-select"
              >
                <option value="Pix">Pix</option>
                <option value="Dinheiro">Dinheiro</option>
                <option value="Cartão de Débito">Cartão de Débito</option>
                <option value="Cartão de Crédito">Cartão de Crédito</option>
                <option value="Boleto">Boleto</option>
                <option value="Transferência">Transferência</option>
                <option value="barter">Permuta</option>
                <option value="Outro">Outro</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label htmlFor="order-edit-pay-amount" className="admin-form-label">
                {currentPaymentMethod === "barter"
                  ? "Valor da permuta (R$)"
                  : "Valor pago (R$)"}
              </label>
              <input
                id="order-edit-pay-amount"
                type="number"
                step="0.01"
                min="0"
                value={currentPaymentAmount}
                onChange={(e) => {
                  setCurrentPaymentAmount(
                    e.target.value === "" ? "" : parseFloat(e.target.value) || 0
                  );
                  setPaymentError(null);
                }}
                placeholder="0,00"
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="md:col-span-2">
              <button
                type="button"
                onClick={handleAddPayment}
                className="admin-btn-secondary w-full h-[38px] rounded-[10px] text-[13px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus size={16} />
                <span>Adicionar</span>
              </button>
            </div>

            {currentPaymentMethod === "barter" && (
              <div className="md:col-span-12">
                <label htmlFor="order-edit-barter-desc" className="admin-form-label">
                  Descrição do que foi recebido na permuta <span className="text-rose-500">*</span>
                </label>
                <input
                  id="order-edit-barter-desc"
                  type="text"
                  aria-invalid={Boolean(fieldErrors.barterDescription)}
                  placeholder="Ex: Divulgação no Instagram, ensaio fotográfico, produto em troca..."
                  value={currentBarterDescription}
                  onChange={(e) => {
                    clearError("barterDescription");
                    setCurrentBarterDescription(e.target.value);
                    setPaymentError(null);
                  }}
                  className={`admin-form-input ${
                    fieldErrors.barterDescription ? "admin-form-input-error" : ""
                  }`}
                />
                {fieldErrors.barterDescription && (
                  <p className="text-[12px] text-rose-600 mt-1">
                    {fieldErrors.barterDescription}
                  </p>
                )}
              </div>
            )}

            {paymentError && (
              <div className="md:col-span-12 text-[12px] font-medium text-rose-600">
                {paymentError}
              </div>
            )}
          </div>

          {payments.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 mb-4">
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
                      {p.description && (
                        <p className="text-[12px] text-amber-900 mt-0.5 leading-snug">
                          {p.description}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemovePayment(p.id)}
                      aria-label="Remover pagamento"
                      className="text-[#64748B] hover:text-rose-600 p-1 rounded-[8px] hover:bg-rose-50 transition-colors cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })}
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
              <input
                id="order-edit-marketplace-tax"
                name="marketplaceTax"
                type="number"
                step="0.01"
                defaultValue={editingOrder?.marketplaceTax || 0}
                placeholder="Ex: 12.5"
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="order-edit-observations" className="admin-form-label">
                Observações do pedido
              </label>
              <textarea
                id="order-edit-observations"
                rows={3}
                value={observations}
                onChange={(e) => setObservations(e.target.value)}
                className="admin-form-textarea"
                placeholder="Ex: Tamanho M, cor rosa, detalhes de acabamento..."
              />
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
