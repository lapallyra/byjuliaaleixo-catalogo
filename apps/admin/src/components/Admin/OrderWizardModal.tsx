import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Search,
  Plus,
  X,
  Calendar,
  Loader2,
  Save,
  User,
  Minus,
  Trash2,
  Package,
  Truck,
  ArrowLeft,
  ChevronDown,
  MapPin,
  Store,
  Send,
  Check,
  AlertCircle,
  CreditCard,
  Clock,
  Copy,
  BookmarkPlus,
} from "lucide-react";
import {
  Product,
  Customer,
  Order,
  CompanyId,
  CartItem,
  OrderOperationType,
  OrderPayment,
  CheckoutAddon,
  Insumo,
} from "@lapallyra/contracts";
import { addCustomer, subscribeToAddons, subscribeToInsumos } from "../../services/firebaseService";
import { OrderItemAddonsSelector } from "../OrderItemAddonsSelector";
import {
  buildOrderTemplateFromItems,
  computeOrderItemTotals,
  computeOrderSubtotalFromItems,
  detectOrderPersonalizationAssets,
  duplicateOrderItemDraft,
  ensureOrderItemUnits,
  getLinkedAddonsForProduct,
  instantiateItemsFromTemplate,
  normalizeSelectedAddonsForItem,
  syncSelectedAddonsFromMultiPersonalizations,
  unitHasFilledPersonalizations,
  type BuiltOrderDraftResult,
  type OrderTemplate,
} from "@lapallyra/domain-rules";
import { MultiPersonalizationMatrixEditor } from "./MultiPersonalizationMatrixEditor";
import { appAlert, appConfirm, appToast } from "../AppDialogProvider";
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
import { safeFormatISO, safeToISOString, addBusinessDays, calculateDeliveryForecastFromOrderDate } from "@lapallyra/domain-rules";
import { formatCurrency } from "@lapallyra/domain-rules";
import { formatPhone } from "@lapallyra/domain-rules";
import { OFFICIAL_COMPANY_ID } from "@lapallyra/brand-tokens";
import { computeOrderFinancials } from "@lapallyra/domain-rules";
import {
  buildOrderCustomerIdentificationSnapshot,
  calculateCustomerStatus,
  getCustomerDisplayName,
  inferCustomerPersonType,
} from "@lapallyra/domain-rules";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { useRegisterAdminFormFocus, focusFirstFormError } from "./AdminFormPageShell";
import {
  PICKUP_EXTRA_FEE_NOTICE,
  PICKUP_TIME_SLOTS,
  evaluatePickupDate,
  validatePickupSelection,
  getTodayBrazilISODate,
  formatPickupDateBR,
} from "@lapallyra/domain-rules";
import {
  addProductionBusinessDaysISO,
  calculateOrderProductionLeadTime,
  formatLeadTimeBusinessLabel,
  getMinPickupDateFromLeadTime,
} from "@lapallyra/domain-rules";
import { useCepAutofill } from "../../hooks/useCepAutofill";
import {
  composeFullAddress,
  extractCustomerStructuredAddress,
  formatCep,
} from "@lapallyra/domain-rules";
import { NumericInput } from "../ui/NumericInput";

interface OrderWizardModalProps {
  products: Product[];
  insumos?: Insumo[];
  customers: Customer[];
  companyId?: CompanyId;
  onClose: () => void;
  onSave: (orderData: Partial<Order>) => Promise<any>;
  initialCustomerId?: string;
  initialDraft?: BuiltOrderDraftResult | null;
  isPage?: boolean;
}

const INVESTMENT_EXAMPLES = [
  "Divulgação com influenciadora",
  "Presente estratégico",
  "Campanha promocional",
  "Parceria comercial",
  "Material de demonstração",
];

const DEFAULT_ORIGINS = [
  "Vitrine",
  "WhatsApp",
  "Instagram",
  "Presencial",
  "Indicação",
  "Facebook",
  "Shopee",
  "Mercado Livre",
  "Loja Física",
  "Manual",
];

export const OrderWizardModal: React.FC<OrderWizardModalProps> = ({
  products,
  insumos: propInsumos,
  customers,
  companyId,
  onClose,
  onSave,
  initialCustomerId,
  initialDraft = null,
  isPage = false,
}) => {
  const orchestrator = useAdminOrchestrator();
  const activeCompanyId: CompanyId = OFFICIAL_COMPANY_ID;

  // ETAPA 90: Always hide Admin sidebar while Novo Pedido is mounted
  useRegisterAdminFormFocus(true);

  // --- Form State (100% preserved) ---
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(
    initialCustomerId || null
  );
  const [customerSearch, setCustomerSearch] = useState("");
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const customerInputRef = useRef<HTMLInputElement>(null);
  const addressInputRef = useRef<HTMLInputElement>(null);
  const productSearchInputRef = useRef<HTMLInputElement>(null);

  const [orderDate, setOrderDate] = useState(safeFormatISO(new Date(), "yyyy-MM-dd"));
  const [operationType, setOperationType] = useState<OrderOperationType>("sale");
  const [investmentPurpose, setInvestmentPurpose] = useState("");
  const [status, setStatus] = useState<Order["status"]>("quote");
  const [origin, setOrigin] = useState("Vitrine");
  const [customOrigins, setCustomOrigins] = useState<string[]>([]);
  const [isAddingOrigin, setIsAddingOrigin] = useState(false);
  const [newOrigin, setNewOrigin] = useState("");

  const [productionDate, setProductionDate] = useState("");
  const [deliveryDate, setDeliveryDate] = useState(() => calculateDeliveryForecastFromOrderDate(safeFormatISO(new Date(), "yyyy-MM-dd")));
  const deliveryDateTouchedRef = useRef(false);
  const [customLeadTimeDays, setCustomLeadTimeDays] = useState<string>("");

  const [description, setDescription] = useState("");
  const [internalObservations, setInternalObservations] = useState("");
  const [responsible, setResponsible] = useState("");
  const [priority] = useState<Order["priority"]>("normal");

  const [customizationName, setCustomizationName] = useState("");
  const [customizationTheme, setCustomizationTheme] = useState("");
  const [customizationColors, setCustomizationColors] = useState("");
  const [customizationArtText, setCustomizationArtText] = useState("");
  const [customizationEventDate, setCustomizationEventDate] = useState("");
  const [customizationNotes, setCustomizationNotes] = useState("");

  const [items, setItems] = useState<CartItem[]>([]);
  const [allAddons, setAllAddons] = useState<CheckoutAddon[]>([]);
  const [subscribedInsumos, setSubscribedInsumos] = useState<Insumo[]>([]);
  const [draftAppliedRef] = useState(() => ({ current: false }));
  const [templates, setTemplates] = useState<OrderTemplate[]>(() => {
    try {
      const raw = localStorage.getItem("lapallyra_order_templates_v1");
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [showSaveTemplateInput, setShowSaveTemplateInput] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem("lapallyra_order_templates_v1", JSON.stringify(templates));
    } catch {
      // ignore storage quota errors
    }
  }, [templates]);

  useEffect(() => {
    if (!initialDraft || draftAppliedRef.current) return;
    draftAppliedRef.current = true;
    const d = initialDraft.draftOrder;
    if (d.customerId) setSelectedCustomerId(d.customerId);
    if (d.operationType) setOperationType(d.operationType);
    if (d.investmentPurpose) setInvestmentPurpose(d.investmentPurpose);
    setStatus("quote");
    if (d.orderDate) setOrderDate(d.orderDate);
    if (d.deliveryDate) {
      setDeliveryDate(d.deliveryDate);
      deliveryDateTouchedRef.current = false;
    }
    if (d.deliveryType) setDeliveryType(d.deliveryType);
    if (d.customerCep) setDeliveryCep(d.customerCep);
    if (d.customerStreet) setDeliveryStreet(d.customerStreet);
    if (d.customerNumber) setDeliveryNumber(d.customerNumber);
    if (d.customerComplement) setDeliveryComplement(d.customerComplement);
    if (d.customerNeighborhood) setDeliveryNeighborhood(d.customerNeighborhood);
    if (d.customerCity) setDeliveryCity(d.customerCity);
    if (d.customerState) setDeliveryState(d.customerState);
    if (d.observations) setDescription(d.observations);
    if (d.internalObservations) setInternalObservations(d.internalObservations);
    if (d.responsible) setResponsible(d.responsible);
    if (Array.isArray(d.items) && d.items.length > 0) {
      setItems(d.items);
    }
  }, [initialDraft, draftAppliedRef]);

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
  const [deliveryType, setDeliveryType] = useState<"retirada" | "delivery" | "shipping">(
    "retirada"
  );
  const [retiradaDate, setRetiradaDate] = useState("");
  const [retiradaTime, setRetiradaTime] = useState("");
  const [deliveryCep, setDeliveryCep] = useState("");
  const [deliveryStreet, setDeliveryStreet] = useState("");
  const [deliveryNumber, setDeliveryNumber] = useState("");
  const [deliveryComplement, setDeliveryComplement] = useState("");
  const [deliveryNeighborhood, setDeliveryNeighborhood] = useState("");
  const [deliveryCity, setDeliveryCity] = useState("");
  const [deliveryState, setDeliveryState] = useState("");
  const deliveryNumberInputRef = useRef<HTMLInputElement>(null);
  const deliveryStreetInputRef = useRef<HTMLInputElement>(null);
  const pickupDateInputRef = useRef<HTMLInputElement>(null);
  const pickupTimeSelectRef = useRef<HTMLSelectElement>(null);

  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    customer?: string;
    address?: string;
    investmentPurpose?: string;
    pickup?: string;
  }>({});
  const [createdCustomersFallback, setCreatedCustomersFallback] = useState<Customer[]>([]);

  const [shippingCost, setShippingCost] = useState(0);
  const [discount, setDiscount] = useState(0);

  const [productSearch, setProductSearch] = useState("");
  const [isProductDropdownOpen, setIsProductDropdownOpen] = useState(false);
  const productDropdownRef = useRef<HTMLDivElement>(null);

  const [isSaving, setIsSaving] = useState(false);

  // --- Quick Customer Add State ---
  const [isNewCustomerModalOpen, setIsNewCustomerModalOpen] = useState(false);
  const [isRegisteringCustomer, setIsRegisteringCustomer] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ name: "", contact: "" });

  const handleAddOrigin = () => {
    const trimmed = newOrigin.trim();
    if (trimmed && !customOrigins.includes(trimmed) && !DEFAULT_ORIGINS.includes(trimmed)) {
      setCustomOrigins((prev) => [...prev, trimmed]);
    }
    if (trimmed) {
      setOrigin(trimmed);
      setNewOrigin("");
      setIsAddingOrigin(false);
    }
  };

  const allCustomers = useMemo(() => {
    const map = new Map<string, Customer>();
    createdCustomersFallback.forEach((c) => {
      if (c.id) map.set(c.id, c);
    });
    customers.forEach((c) => {
      if (c.id) map.set(c.id, c);
    });
    return Array.from(map.values());
  }, [customers, createdCustomersFallback]);

  const formatCustomerAddress = (c?: Customer | null) => {
    if (!c) return "";
    return [c.address, c.number, c.neighborhood, c.city, c.state]
      .filter((part) => typeof part === "string" && part.trim().length > 0)
      .join(", ");
  };

  const originsList = useMemo(() => {
    return [...DEFAULT_ORIGINS, ...customOrigins];
  }, [customOrigins]);

  const filteredCustomers = useMemo(() => {
    if (!customerSearch.trim()) return allCustomers.slice(0, 6);
    const q = customerSearch.toLowerCase().trim();
    return allCustomers
      .filter(
        (c) =>
          getCustomerDisplayName(c).toLowerCase().includes(q) ||
          (c.name || "").toLowerCase().includes(q) ||
          (c.legalName || "").toLowerCase().includes(q) ||
          (c.tradeName || "").toLowerCase().includes(q) ||
          (c.cpfCnpj && c.cpfCnpj.toLowerCase().includes(q)) ||
          (c.contact && c.contact.toLowerCase().includes(q))
      )
      .slice(0, 10);
  }, [allCustomers, customerSearch]);

  const catalogQuickProducts = useMemo(() => {
    return products.slice(0, 6);
  }, [products]);

  const filteredProducts = useMemo(() => {
    if (!productSearch.trim()) {
      return products.slice(0, 12);
    }
    const q = productSearch.toLowerCase().trim();
    return products
      .filter(
        (p) =>
          (p.product_name || "").toLowerCase().includes(q) ||
          (p.code && p.code.toLowerCase().includes(q))
      )
      .slice(0, 15);
  }, [products, productSearch]);

  const selectedCustomer = useMemo(() => {
    return allCustomers.find((c) => c.id === selectedCustomerId) || null;
  }, [allCustomers, selectedCustomerId]);

  const {
    cepLoading,
    cepFeedback,
    lookupCep,
    handleCepInputChange,
    resetCepState,
  } = useCepAutofill({
    numberInputRef: deliveryNumberInputRef,
    onCepChange: (formatted) => setDeliveryCep(formatted),
    onAddressFound: (result, formattedCep) => {
      setDeliveryCep(formattedCep);
      setDeliveryStreet(result.address || deliveryStreet);
      setDeliveryNeighborhood(result.neighborhood || deliveryNeighborhood);
      setDeliveryCity(result.city || deliveryCity);
      setDeliveryState((result.state || deliveryState).toUpperCase().slice(0, 2));
      setFieldErrors((prev) => ({ ...prev, address: undefined }));
      setFormError(null);
    },
  });

  const applyCustomerAddressToForm = (c?: Customer | null) => {
    if (!c) return;
    const addr = extractCustomerStructuredAddress(c);
    setDeliveryCep(addr.cep);
    resetCepState(addr.cep);
    setDeliveryStreet(addr.street);
    setDeliveryNumber(addr.number);
    setDeliveryComplement(addr.complement);
    setDeliveryNeighborhood(addr.neighborhood);
    setDeliveryCity(addr.city);
    setDeliveryState(addr.state);
  };

  useEffect(() => {
    if (selectedCustomer) {
      if (!customerSearch) {
        setCustomerSearch(getCustomerDisplayName(selectedCustomer) || selectedCustomer.name || "");
      }
      if (!deliveryStreet.trim() && !deliveryCity.trim() && !deliveryCep.trim()) {
        applyCustomerAddressToForm(selectedCustomer);
      }
    }
  }, [selectedCustomer]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
      if (
        productDropdownRef.current &&
        !productDropdownRef.current.contains(event.target as Node)
      ) {
        setIsProductDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleAddProduct = (product: Product, forceNewRow = false) => {
    const minQty = getProductMinPurchaseQty(product);
    const isService = isServiceProduct(product);
    const hasVariations = normalizeProductVariations(product.variations).length > 0;
    const initSelection = hasVariations ? getInitialVariationSelection(product, minQty) : {};
    const initVarCtx = resolveVariationSelectionContext({
      product,
      quantity: minQty,
      selectedVariations: initSelection,
      enforceSelection: false,
      enforceStock: false,
    });
    const targetVarKey = initVarCtx.variationKey || "";

    setItems((prev) => {
      const existing = !forceNewRow
        ? prev.find(
            (i) =>
              (i.productId || i.id) === product.id &&
              (i.variationKey || "") === targetVarKey
          )
        : undefined;
      if (existing) {
        const nextQty = existing.quantity + 1;
        const srvPricing = isService
          ? resolveServiceItemPricing({
              product,
              quantity: nextQty,
              servicePersonalizationGroups: existing.servicePersonalizationGroups,
              selectedVariations: existing.selectedVariations,
              selectedVariationText: existing.selectedVariation,
              enforceSelection: false,
            })
          : null;
        const nextVarCtx = srvPricing
          ? srvPricing.baseContext
          : resolveVariationSelectionContext({
              product,
              quantity: nextQty,
              selectedVariations: existing.selectedVariations,
              selectedVariationText: existing.selectedVariation,
              enforceSelection: false,
              enforceStock: false,
            });
        const nextUnit = srvPricing ? srvPricing.unitPrice : nextVarCtx.unitPrice;
        const totals = computeOrderItemTotals({
          ...existing,
          quantity: nextQty,
          current_price: nextUnit,
          retail_price: nextUnit,
          baseUnitPrice: nextUnit,
        });
        return prev.map((i) =>
          i.id === existing.id
            ? {
                ...i,
                quantity: nextQty,
                current_price: totals.baseUnitPrice,
                retail_price: totals.baseUnitPrice,
                baseUnitPrice: totals.baseUnitPrice,
                addonsTotal: totals.addonsTotal,
                totalItem: totals.totalItem,
                appliedWholesaleTierLabel: nextVarCtx.wholesaleTierLabel || undefined,
              }
            : i
        );
      }
      const lineId = hasVariations || isService
        ? `${product.id}__${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        : product.id;
      const totals = computeOrderItemTotals({
        ...product,
        id: lineId,
        productId: product.id,
        quantity: minQty,
        current_price: initVarCtx.unitPrice,
        retail_price: initVarCtx.unitPrice,
        baseUnitPrice: initVarCtx.unitPrice,
        selectedAddons: [],
      });
      return [
        ...prev,
        {
          ...product,
          id: lineId,
          productId: product.id,
          quantity: minQty,
          current_price: totals.baseUnitPrice,
          retail_price: totals.baseUnitPrice,
          baseUnitPrice: totals.baseUnitPrice,
          addonsTotal: totals.addonsTotal,
          totalItem: totals.totalItem,
          selectedAddons: [],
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
      ];
    });
    setProductSearch("");
    setIsProductDropdownOpen(false);
  };

  const handleSetItemQuantity = async (id: string, nextQtyRaw: number) => {
    const target = items.find((i) => i.id === id);
    if (!target) return;
    const catalogProdTarget = products.find((p) => p.id === (target.productId || target.id)) || target;
    const minQtyTarget = getProductMinPurchaseQty(catalogProdTarget);
    const clampedTargetQty = Math.max(
      minQtyTarget,
      Math.floor(Number.isFinite(nextQtyRaw) ? nextQtyRaw : minQtyTarget)
    );
    if (
      Array.isArray(target.multiPersonalizations) &&
      target.multiPersonalizations.length > 0 &&
      Array.isArray(target.personalizationUnits) &&
      clampedTargetQty < target.personalizationUnits.length
    ) {
      const removedUnits = target.personalizationUnits.slice(clampedTargetQty);
      const hasFilled = removedUnits.some((u) =>
        unitHasFilledPersonalizations(u.id, target.multiPersonalizations)
      );
      if (hasFilled) {
        const ok = await appConfirm({
          title: "Reduzir quantidade do item?",
          message: `Ao reduzir de ${target.quantity} para ${clampedTargetQty} un., ${removedUnits.length} unidade(s) com personalizações preenchidas serão removidas. Deseja continuar?`,
          confirmLabel: "Reduzir e remover",
          cancelLabel: "Manter quantidade",
        });
        if (!ok) return;
      }
    }

    setItems((prev) =>
      prev.map((i) => {
        if (i.id !== id) return i;
        const catalogProd = products.find((p) => p.id === (i.productId || i.id)) || i;
        const isService = isServiceProduct(catalogProd, i);
        const minQty = getProductMinPurchaseQty(catalogProd);
        const newQ = Math.max(minQty, Math.floor(Number.isFinite(nextQtyRaw) ? nextQtyRaw : minQty));
        const srvPricing = isService
          ? resolveServiceItemPricing({
              product: catalogProd,
              quantity: newQ,
              servicePersonalizationGroups: i.servicePersonalizationGroups,
              selectedVariations: i.selectedVariations,
              selectedVariationText: i.selectedVariation,
              enforceSelection: false,
            })
          : null;
        const nextVarCtx = srvPricing
          ? srvPricing.baseContext
          : resolveVariationSelectionContext({
              product: catalogProd,
              quantity: newQ,
              selectedVariations: i.selectedVariations,
              selectedVariationText: i.selectedVariation,
              enforceSelection: false,
              enforceStock: false,
            });
        const nextUnit = srvPricing ? srvPricing.unitPrice : nextVarCtx.unitPrice;
        const hasMulti = Array.isArray(i.multiPersonalizations) && i.multiPersonalizations.length > 0;
        const nextUnits = hasMulti
          ? ensureOrderItemUnits(i.personalizationUnits, newQ, i)
          : i.personalizationUnits;
        const syncedAddons = hasMulti
          ? syncSelectedAddonsFromMultiPersonalizations(
              i.selectedAddons,
              i.multiPersonalizations,
              nextUnits,
              newQ
            )
          : i.selectedAddons;
        const totals = computeOrderItemTotals({
          ...i,
          quantity: newQ,
          current_price: nextUnit,
          retail_price: nextUnit,
          baseUnitPrice: nextUnit,
          selectedAddons: syncedAddons,
        });
        return {
          ...i,
          quantity: newQ,
          current_price: totals.baseUnitPrice,
          retail_price: totals.baseUnitPrice,
          baseUnitPrice: totals.baseUnitPrice,
          selectedAddons: totals.selectedAddons.length > 0 ? totals.selectedAddons : syncedAddons,
          ...(hasMulti ? { personalizationUnits: nextUnits } : {}),
          addonsTotal: totals.addonsTotal,
          totalItem: totals.totalItem,
          appliedWholesaleTierLabel: nextVarCtx.wholesaleTierLabel || undefined,
        };
      })
    );
  };

  const handleUpdateItemQuantity = (id: string, delta: number) => {
    const target = items.find((i) => i.id === id);
    if (!target) return;
    handleSetItemQuantity(id, target.quantity + delta);
  };

  const handleUpdateItemPrice = (id: string, price: number) => {
    const cleanPrice = Math.max(0, isNaN(price) ? 0 : price);
    setItems((prev) =>
      prev.map((i) => {
        if (i.id !== id) return i;
        const totals = computeOrderItemTotals({
          ...i,
          current_price: cleanPrice,
          retail_price: cleanPrice,
          baseUnitPrice: cleanPrice,
        });
        return {
          ...i,
          current_price: cleanPrice,
          retail_price: cleanPrice,
          baseUnitPrice: cleanPrice,
          addonsTotal: totals.addonsTotal,
          totalItem: totals.totalItem,
        };
      })
    );
  };

  const handleRemoveItem = (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustomer.name.trim()) return;
    setIsRegisteringCustomer(true);
    try {
      const initialStatus = calculateCustomerStatus(
        {
          name: newCustomer.name.trim(),
          contact: newCustomer.contact.trim(),
          companyId: activeCompanyId,
        },
        []
      ).status;
      let customerId: string | undefined;
      let createdObj: Customer | null = null;
      customerId = await addCustomer(
        {
          ...newCustomer,
          companyId: activeCompanyId,
          status: initialStatus,
          totalSpent: 0,
          ordersCount: 0,
        },
        { bypassCpfCheck: true }
      );
      if (customerId) {
        createdObj = {
          id: customerId,
          name: newCustomer.name,
          contact: newCustomer.contact,
          companyId: activeCompanyId,
          status: initialStatus,
          totalSpent: 0,
          ordersCount: 0,
        } as Customer;
      }
      if (customerId) {
        if (createdObj) {
          setCreatedCustomersFallback((prev) => [...prev, createdObj!]);
        }
        setSelectedCustomerId(customerId);
        setCustomerSearch(newCustomer.name);
        setFormError(null);
        setFieldErrors((prev) => ({ ...prev, customer: undefined }));
        setIsNewCustomerModalOpen(false);
        setNewCustomer({ name: "", contact: "" });
      }
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Erro ao cadastrar cliente.",
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: activeCompanyId,
        data: { success: false, title: "Erro" },
      });
    } finally {
      setIsRegisteringCustomer(false);
    }
  };

  // --- Financial Calculations (100% preserved) ---
  const totalItemsQuantity = useMemo(() => {
    return items.reduce((acc, i) => acc + i.quantity, 0);
  }, [items]);

  const subtotalItems = useMemo(() => {
    return computeOrderSubtotalFromItems(items);
  }, [items]);

  const materialEvaluation = useMemo(
    () =>
      calculateOrderMaterialRequirements(items, {
        products,
        insumos: effectiveInsumos,
        addons: allAddons,
      }),
    [items, products, effectiveInsumos, allAddons]
  );

  const todayBrazilIso = useMemo(() => getTodayBrazilISODate(), []);

  const orderLeadTime = useMemo(
    () => calculateOrderProductionLeadTime(items, products),
    [items, products]
  );

  const hasCustomLeadTime =
    customLeadTimeDays.trim() !== "" &&
    Number.isFinite(Number(customLeadTimeDays)) &&
    Number(customLeadTimeDays) >= 0;

  const effectiveLeadTimeDays = hasCustomLeadTime
    ? Math.floor(Number(customLeadTimeDays))
    : orderLeadTime.days;

  const effectiveLeadTimePending = hasCustomLeadTime ? false : orderLeadTime.isPending;

  const effectiveLeadTimeLabel = hasCustomLeadTime
    ? formatLeadTimeBusinessLabel(effectiveLeadTimeDays)
    : orderLeadTime.label;

  const minPickupDateIso = useMemo(
    () =>
      getMinPickupDateFromLeadTime(
        todayBrazilIso,
        hasCustomLeadTime ? effectiveLeadTimeDays : orderLeadTime.minSchedulingDays
      ),
    [todayBrazilIso, hasCustomLeadTime, effectiveLeadTimeDays, orderLeadTime.minSchedulingDays]
  );

  useEffect(() => {
    if (deliveryDateTouchedRef.current) return;
    if (items.length === 0) return;
    if (!effectiveLeadTimePending && effectiveLeadTimeDays !== null) {
      setDeliveryDate(addProductionBusinessDaysISO(todayBrazilIso, effectiveLeadTimeDays));
    } else if (effectiveLeadTimePending) {
      setDeliveryDate("");
    }
  }, [items.length, effectiveLeadTimePending, effectiveLeadTimeDays, todayBrazilIso]);

  const pickupEvaluation = useMemo(
    () => evaluatePickupDate(retiradaDate),
    [retiradaDate]
  );

  const pickupFee = useMemo(() => {
    return deliveryType === "retirada" ? pickupEvaluation.fee : 0;
  }, [deliveryType, pickupEvaluation.fee]);

  const effectiveShippingCost = deliveryType === "retirada" ? 0 : shippingCost;

  const orderFinancials = useMemo(
    () =>
      computeOrderFinancials(
        {
          items,
          discount,
          shippingCost: effectiveShippingCost,
          pickupFee,
          deliveryType,
          operationType,
          payments: [],
        },
        { preserveStoredTotalIfPaid: false }
      ),
    [items, discount, effectiveShippingCost, pickupFee, deliveryType, operationType]
  );

  const finalOrderTotal = orderFinancials.total;
  const totalPaidSum = 0;
  const remainingOrderBalance = orderFinancials.remainingValue;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    setFormError(null);
    setFieldErrors({});

    if (!selectedCustomerId) {
      const msg = "Selecione ou cadastre um cliente para continuar.";
      setFieldErrors({ customer: msg });
      setFormError(msg);
      customerInputRef.current?.focus();
      customerInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Por favor, selecione ou cadastre um cliente.",
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: activeCompanyId,
        data: { success: false, title: "Aviso" },
      });
      return;
    }

    if (operationType === "investment" && !investmentPurpose.trim()) {
      const msg = "Informe a finalidade do investimento.";
      setFieldErrors({ investmentPurpose: msg });
      setFormError(msg);
      requestAnimationFrame(() => {
        focusFirstFormError(document.getElementById("new-order-form"), "#wizard-investment-purpose");
      });
      return;
    }

    if (deliveryType === "retirada") {
      const pickupValidation = validatePickupSelection(retiradaDate, retiradaTime, {
        minPickupDate: minPickupDateIso,
      });
      if (!pickupValidation.valid) {
        const msg =
          pickupValidation.error ||
          "Selecione a data e o horário (entre 18h e 21h) para retirada no ateliê.";
        setFieldErrors({ pickup: msg });
        setFormError(msg);
        if (!retiradaDate) {
          pickupDateInputRef.current?.focus();
          pickupDateInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        } else {
          pickupTimeSelectRef.current?.focus();
          pickupTimeSelectRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        return;
      }
    } else {
      const missingParts: string[] = [];
      if (!deliveryStreet.trim()) missingParts.push("Logradouro");
      if (!deliveryNumber.trim()) missingParts.push("Número");
      if (!deliveryNeighborhood.trim()) missingParts.push("Bairro");
      if (!deliveryCity.trim()) missingParts.push("Cidade");
      if (missingParts.length > 0) {
        const msg = `Complete o endereço de entrega (${missingParts.join(", ")}).`;
        setFieldErrors({ address: msg });
        setFormError(msg);
        if (!deliveryStreet.trim()) {
          deliveryStreetInputRef.current?.focus();
          deliveryStreetInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        } else if (!deliveryNumber.trim()) {
          deliveryNumberInputRef.current?.focus();
          deliveryNumberInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        return;
      }
    }

    for (const item of items) {
      const catalogProd = products.find((p) => p.id === (item.productId || item.id)) || item;
      const isService = isServiceProduct(catalogProd, item);
      const hasSrvGroupAllocs =
        isService &&
        Array.isArray(item.servicePersonalizationGroups) &&
        item.servicePersonalizationGroups.some(
          (g) =>
            Array.isArray(g.allocations) &&
            g.allocations.some(
              (a) => a.selectedVariations && Object.keys(a.selectedVariations).length > 0
            )
        );
      const listCheck = validateItemPersonalizationList(
        catalogProd,
        item.quantity || 1,
        item.personalizationList
      );
      if (!listCheck.isValid && listCheck.error) {
        setFormError(`${item.product_name}: ${listCheck.error}`);
        return;
      }
      const varCheck = resolveVariationSelectionContext({
        product: catalogProd,
        quantity: item.quantity || 1,
        selectedVariations: item.selectedVariations,
        selectedVariationText: item.selectedVariation,
        enforceSelection: !hasSrvGroupAllocs,
        enforceStock: !isService,
      });
      if (!varCheck.isAvailable && varCheck.unavailableReason) {
        setFormError(`${item.product_name}: ${varCheck.unavailableReason}`);
        return;
      }
    }

    setIsSaving(true);
    try {
      const isPickup = deliveryType === "retirada";
      const resolvedShipping = isPickup ? 0 : Math.max(0, shippingCost);
      const resolvedPickupFee = isPickup ? pickupEvaluation.fee : 0;
      const resolvedPickupHoliday = isPickup ? pickupEvaluation.holidayName || "" : "";
      const isInvestment = operationType === "investment";
      const financials = computeOrderFinancials(
        {
          items,
          discount,
          shippingCost: resolvedShipping,
          pickupFee: resolvedPickupFee,
          deliveryType,
          operationType,
          payments: [],
        },
        { preserveStoredTotalIfPaid: false }
      );
      const subtotal = financials.subtotal;
      const total = financials.total;
      const primaryMethod = isInvestment ? "Investimento" : "Mercado Pago (Integral)";
      const calculatedPaymentStatus = financials.paymentStatus;

      const composedFromParts = composeFullAddress({
        street: deliveryStreet,
        number: deliveryNumber,
        complement: deliveryComplement,
        neighborhood: deliveryNeighborhood,
        city: deliveryCity,
        state: deliveryState,
        cep: deliveryCep,
      });

      const cleanCustomerObs = description.trim();
      const cleanInternalObs = internalObservations.trim();

      const orderData: Partial<Order> = {
        companyId: activeCompanyId,
        operationType,
        investmentPurpose: isInvestment
          ? investmentPurpose.trim() || "Divulgação / Parceria"
          : undefined,
        customerId: selectedCustomer?.id || undefined,
        customerName: selectedCustomer ? (getCustomerDisplayName(selectedCustomer) || selectedCustomer.name) : customerSearch.trim() || "",
        customerCpfCnpj: selectedCustomer?.cpfCnpj || "",
        contact: selectedCustomer?.contact || selectedCustomer?.phone || "",
        ...(selectedCustomer ? buildOrderCustomerIdentificationSnapshot(selectedCustomer) : {}),
        deliveryType,
        address: isPickup
          ? `Retirada no ateliê - ${formatPickupDateBR(retiradaDate)} às ${retiradaTime}`
          : composedFromParts,
        customerCep: isPickup ? "" : formatCep(deliveryCep),
        customerStreet: isPickup ? "" : deliveryStreet.trim(),
        customerNumber: isPickup ? "" : deliveryNumber.trim(),
        customerComplement: isPickup ? "" : deliveryComplement.trim(),
        customerNeighborhood: isPickup ? "" : deliveryNeighborhood.trim(),
        customerCity: isPickup ? "" : deliveryCity.trim(),
        customerState: isPickup ? "" : deliveryState.trim().toUpperCase(),
        status,
        marketplace: origin,
        deliveryDate: isPickup ? retiradaDate : deliveryDate,
        productionDate: productionDate || "",
        retiradaDate: isPickup ? retiradaDate : "",
        retiradaTime: isPickup ? retiradaTime : "",
        estimatedProductionDays: effectiveLeadTimePending ? null : effectiveLeadTimeDays,
        productionLeadTimeLabel: effectiveLeadTimeLabel,
        productionLeadTimePending: effectiveLeadTimePending,
        productionLeadTimeCustom: hasCustomLeadTime,
        pickupFee: resolvedPickupFee,
        pickupHolidayName: resolvedPickupHoliday,
        observations: cleanCustomerObs,
        customerObservations: cleanCustomerObs,
        internalObservations: cleanInternalObs,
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
        subtotal,
        productsTotal: subtotal,
        shippingCost: resolvedShipping,
        discount: financials.discount,
        payments: [],
        hasSignal: false,
        signalValue: 0,
        paymentModality: "full",
        paymentMode: "full",
        paymentMethod: primaryMethod,
        paymentStatus: calculatedPaymentStatus,
        paidAmount: 0,
        remainingValue: financials.remainingValue,
        remainingAmount: financials.remainingAmount,
        total,
        createdAt: safeToISOString(orderDate),
        isWholesale: items.some((item) => {
          const catalogProd = products.find((p) => p.id === (item.productId || item.id)) || item;
          return resolveProductUnitPriceForQty(catalogProd, item.quantity || 1).isWholesaleTierApplied || Boolean(item.appliedWholesaleTierLabel);
        }),
        isEmergency: false,
        responsible: responsible || "",
        priority: priority || "normal",
        customizationName: customizationName || "",
        customizationTheme: customizationTheme || "",
        customizationColors: customizationColors || "",
        customizationArtText: customizationArtText || "",
        customizationEventDate: customizationEventDate || "",
        customizationNotes: customizationNotes || "",
      };

      await onSave(orderData);
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Erro ao salvar o pedido.",
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: activeCompanyId,
        data: { success: false, title: "Erro" },
      });
    } finally {
      setIsSaving(false);
    }
  };

  const deliveryModeLabel =
    deliveryType === "retirada"
      ? "Retirada no ateliê"
      : deliveryType === "delivery"
      ? "Entrega local"
      : "Envio (Correios / Transp.)";

  const wizardContent = (
    <div className="w-full flex flex-col gap-4">
      {/* Compact Header */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="admin-filter-chip inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
            title="Voltar para pedidos"
          >
            <ArrowLeft size={16} strokeWidth={1.65} />
            <span className="hidden sm:inline">Voltar</span>
          </button>

          <div className="min-w-0 flex items-center gap-2.5">
            <h1 className="text-[clamp(1.125rem,2vw,1.25rem)] font-semibold not-italic text-[#1E293B] tracking-[-0.02em] leading-tight whitespace-nowrap">
              Novo pedido
            </h1>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar novo pedido"
          className="admin-btn-compact admin-orders-menu-trigger inline-flex items-center justify-center cursor-pointer shrink-0"
        >
          <X size={16} strokeWidth={1.7} />
        </button>
      </div>

      {/* Main Form / Compact Sticky Summary Responsive Grid */}
      <form
        id="new-order-form"
        onSubmit={handleSave}
        noValidate
        className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_320px] items-start gap-4 w-full"
      >
        {/* Left Main Form Column */}
        <div className="admin-glass-surface rounded-[12px] overflow-hidden flex flex-col min-w-0">
          {formError && (
            <div className="px-4 pt-4">
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-[12px] bg-rose-50/95 border border-rose-200/90 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
              >
                <AlertCircle size={16} strokeWidth={1.75} className="shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            </div>
          )}

          {/* CLIENTE */}
          <section className="flex flex-col">
            <div className="admin-royal-band px-4 sm:px-5 py-2.5 flex items-center justify-between gap-2">
              <h2 className="admin-royal-title text-[15px] font-semibold tracking-[-0.01em] whitespace-nowrap">
                Cliente
              </h2>
              <span className="admin-royal-meta text-[12px] whitespace-nowrap">
                Campos com * são obrigatórios
              </span>
            </div>
            <div className="p-4 sm:px-5 flex flex-col gap-3.5">

            {/* Highlighted Customer Search + Quick Add */}
            <div className="relative" ref={dropdownRef}>
              <label
                htmlFor="wizard-customer-search"
                className="text-[13px] font-medium text-[#334155] block mb-1.5"
              >
                Pesquisar cliente <span className="text-pink-600">*</span>
              </label>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="relative flex-1 min-w-0">
                  <Search
                    size={16}
                    strokeWidth={1.65}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
                  />
                  <input
                    id="wizard-customer-search"
                    ref={customerInputRef}
                    type="text"
                    placeholder="Buscar por nome, telefone ou CPF/CNPJ..."
                    className={`admin-wizard-field w-full pl-10 pr-4 outline-none ${
                      fieldErrors.customer ? "admin-wizard-field-error" : ""
                    }`}
                    value={customerSearch}
                    onChange={(e) => {
                      setCustomerSearch(e.target.value);
                      setSelectedCustomerId(null);
                      setIsDropdownOpen(true);
                      setFormError(null);
                      setFieldErrors((prev) => ({ ...prev, customer: undefined }));
                    }}
                    onFocus={() => setIsDropdownOpen(true)}
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (customerSearch.trim() && !selectedCustomerId) {
                      setNewCustomer((prev) => ({ ...prev, name: customerSearch.trim() }));
                    }
                    setIsNewCustomerModalOpen(true);
                  }}
                  className="admin-wizard-btn-secondary inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
                  title="Cadastrar novo cliente rapidamente"
                >
                  <Plus size={16} strokeWidth={1.75} className="text-pink-600" />
                  <span>Novo cliente</span>
                </button>
              </div>

              {fieldErrors.customer && (
                <p className="mt-1.5 text-[12px] font-medium text-rose-600 flex items-center gap-1.5">
                  <AlertCircle size={14} strokeWidth={1.75} className="shrink-0" />
                  <span>{fieldErrors.customer}</span>
                </p>
              )}

              {/* Dropdown Results */}
              {isDropdownOpen && (
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-white/98 backdrop-blur-xl rounded-[12px] shadow-xl border border-slate-200/90 overflow-hidden z-50 max-h-60 overflow-y-auto">
                  {filteredCustomers.length > 0 ? (
                    filteredCustomers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedCustomerId(c.id!);
                          setCustomerSearch(getCustomerDisplayName(c) || c.name);
                          applyCustomerAddressToForm(c);
                          setFormError(null);
                          setFieldErrors((prev) => ({ ...prev, customer: undefined }));
                          setIsDropdownOpen(false);
                        }}
                        className="admin-btn-compact admin-wizard-dropdown-row w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-[#1E293B] truncate">
                            {getCustomerDisplayName(c) || c.name}
                          </p>
                          <p className="text-[12px] text-[#64748B] truncate tabular-nums">
                            {inferCustomerPersonType(c) === "PJ" && c.tradeName && (c.legalName || c.name)
                              ? `${c.legalName || c.name} · `
                              : ""}
                            {c.contact ? formatPhone(c.contact) : c.email || "Sem contato"}
                            {c.city ? ` · ${c.city}` : ""}
                          </p>
                        </div>
                        {selectedCustomerId === c.id && (
                          <Check size={16} className="text-pink-600 shrink-0" />
                        )}
                      </button>
                    ))
                  ) : (
                    <div className="p-4 text-center">
                      <p className="text-[13px] text-[#64748B]">Nenhum cliente encontrado.</p>
                      <button
                        type="button"
                        onClick={() => {
                          setIsDropdownOpen(false);
                          setNewCustomer((prev) => ({ ...prev, name: customerSearch.trim() }));
                          setIsNewCustomerModalOpen(true);
                        }}
                        className="admin-btn-compact admin-btn-ghost mt-2 px-3 py-1.5 rounded-[8px] text-[13px] font-medium text-pink-600 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus size={14} />
                        <span>
                          Cadastrar {customerSearch.trim() ? `"${customerSearch.trim()}"` : "novo cliente"}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Compact Selected Customer Display */}
            {selectedCustomer && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] bg-slate-50/85 border border-slate-200/80 px-3.5 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-[10px] admin-icon-orb inline-flex items-center justify-center shrink-0">
                    <User size={20} strokeWidth={1.75} className="text-[#0F2C59]" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] font-semibold text-[#1E293B] truncate">
                        {getCustomerDisplayName(selectedCustomer) || selectedCustomer.name}
                      </span>
                      <span className="text-[11px] font-medium text-emerald-700 inline-flex items-center gap-1">
                        <Check size={12} strokeWidth={2} />
                        Selecionado
                      </span>
                    </div>
                    <p className="text-[12px] text-[#64748B] truncate tabular-nums">
                      {selectedCustomer.contact
                        ? formatPhone(selectedCustomer.contact)
                        : "Sem telefone"}
                      {selectedCustomer.cpfCnpj ? ` · ${selectedCustomer.cpfCnpj}` : ""}
                      {formatCustomerAddress(selectedCustomer)
                        ? ` · ${formatCustomerAddress(selectedCustomer)}`
                        : ""}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedCustomerId(null);
                    setCustomerSearch("");
                    customerInputRef.current?.focus();
                  }}
                  className="admin-btn-compact admin-btn-ghost px-2.5 py-1 rounded-[8px] text-[12px] font-medium text-[#64748B] cursor-pointer shrink-0"
                >
                  Alterar
                </button>
              </div>
            )}

            {/* Order Context Controls (Status, Origem, Responsável, Tipo de Operação) */}
            <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="wizard-status"
                  className="text-[13px] font-medium text-[#334155] block mb-1.5"
                >
                  Status inicial <span className="text-pink-600">*</span>
                </label>
                <div className="relative">
                  <select
                    id="wizard-status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as Order["status"])}
                    className="admin-wizard-field w-full appearance-none pl-3.5 pr-9 outline-none cursor-pointer"
                  >
                    <option value="quote">Orçamento</option>
                    <option value="pending">Aguardando pagamento</option>
                    <option value="waiting_payment">Aguardando pagamento (link)</option>
                    <option value="paid">Confirmado / Pago</option>
                    <option value="production">Em produção</option>
                  </select>
                  <ChevronDown
                    size={16}
                    strokeWidth={1.65}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="wizard-origin"
                  className="text-[13px] font-medium text-[#334155] block mb-1.5"
                >
                  Origem do pedido <span className="text-pink-600">*</span>
                </label>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <select
                      id="wizard-origin"
                      value={origin}
                      onChange={(e) => setOrigin(e.target.value)}
                      className="admin-wizard-field w-full appearance-none pl-3.5 pr-9 outline-none cursor-pointer"
                    >
                      {originsList.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={16}
                      strokeWidth={1.65}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsAddingOrigin((prev) => !prev)}
                    aria-label="Adicionar origem personalizada"
                    title="Adicionar origem personalizada"
                    className="admin-wizard-btn-secondary w-[42px] px-0 inline-flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Plus size={16} strokeWidth={1.7} />
                  </button>
                </div>

                {isAddingOrigin && (
                  <div className="flex items-center gap-2 mt-2">
                    <input
                      type="text"
                      placeholder="Nova origem..."
                      className="admin-wizard-field flex-1 px-3 outline-none"
                      value={newOrigin}
                      onChange={(e) => setNewOrigin(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddOrigin();
                        }
                      }}
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={handleAddOrigin}
                      className="admin-wizard-btn-secondary px-3 cursor-pointer"
                    >
                      OK
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="wizard-responsible"
                  className="text-[13px] font-medium text-[#334155] block mb-1.5"
                >
                  Responsável
                </label>
                <div className="relative">
                  <User
                    size={16}
                    strokeWidth={1.65}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
                  />
                  <input
                    id="wizard-responsible"
                    type="text"
                    placeholder="Nome do responsável"
                    className="admin-wizard-field w-full pl-10 pr-3.5 outline-none"
                    value={responsible}
                    onChange={(e) => setResponsible(e.target.value)}
                  />
                </div>
              </div>
            </div>

            {/* Tipo de Operação */}
            <div className="pt-1">
              <label className="text-[13px] font-medium text-[#334155] block mb-1.5">
                Tipo de operação <span className="text-pink-600">*</span>
              </label>
              <div className="grid grid-cols-3 gap-2.5">
                {[
                  { id: "sale", label: "Venda", desc: "Operação comercial normal" },
                  { id: "investment", label: "Investimento", desc: "Brindes, parcerias e divulgação" },
                  { id: "barter", label: "Permuta", desc: "Troca de produtos ou serviços" },
                ].map((op) => {
                  const active = operationType === op.id;
                  return (
                    <button
                      key={op.id}
                      type="button"
                      onClick={() => {
                        setOperationType(op.id as OrderOperationType);
                        setFieldErrors((prev) => ({ ...prev, investmentPurpose: undefined }));
                      }}
                      className={`admin-wizard-option px-3 py-2.5 text-left cursor-pointer ${
                        active ? "admin-wizard-option-active" : ""
                      }`}
                    >
                      <div className="text-[13px] font-medium text-[#1E293B] truncate">
                        {op.label}
                      </div>
                      <div className="text-[11px] text-[#64748B] truncate hidden sm:block mt-0.5">
                        {op.desc}
                      </div>
                    </button>
                  );
                })}
              </div>

              {operationType === "investment" && (
                <div className="mt-3 rounded-[12px] bg-violet-50/70 border border-violet-200/80 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="wizard-investment-purpose"
                      className="text-[13px] font-medium text-violet-950"
                    >
                      Finalidade do investimento <span className="text-pink-600">*</span>
                    </label>
                    <span className="text-[11px] font-medium text-violet-700">
                      Sem receita financeira em caixa
                    </span>
                  </div>
                  <input
                    id="wizard-investment-purpose"
                    type="text"
                    placeholder="Ex: Parceria com influenciadora, presente estratégico..."
                    className={`admin-wizard-field w-full px-3.5 outline-none ${
                      fieldErrors.investmentPurpose ? "admin-wizard-field-error" : ""
                    }`}
                    value={investmentPurpose}
                    onChange={(e) => {
                      setInvestmentPurpose(e.target.value);
                      setFieldErrors((prev) => ({ ...prev, investmentPurpose: undefined }));
                    }}
                    required
                  />
                  {fieldErrors.investmentPurpose && (
                    <p className="text-[12px] font-medium text-rose-600">
                      {fieldErrors.investmentPurpose}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {INVESTMENT_EXAMPLES.map((example) => (
                      <button
                        key={example}
                        type="button"
                        onClick={() => {
                          setInvestmentPurpose(example);
                          setFieldErrors((prev) => ({ ...prev, investmentPurpose: undefined }));
                        }}
                        className="admin-btn-compact admin-btn-ghost px-2.5 py-1 rounded-[8px] text-[12px] text-violet-700 hover:bg-violet-100/70 cursor-pointer"
                      >
                        + {example}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            </div>
          </section>

          {/* PRODUTOS E PERSONALIZAÇÃO */}
          <section className="flex flex-col">
            <div className="admin-royal-band px-4 sm:px-5 py-2.5 flex items-center justify-between gap-2">
              <h2 className="admin-royal-title text-[15px] font-semibold tracking-[-0.01em] whitespace-nowrap">
                Produtos e personalização
              </h2>
              <span className="admin-royal-meta-gold text-[12px] font-medium tabular-nums whitespace-nowrap">
                {totalItemsQuantity} {totalItemsQuantity === 1 ? "item" : "itens"}
              </span>
            </div>
            <div className="p-4 sm:px-5 flex flex-col gap-3.5">

            {/* Product Search & Highlighted Add Trigger */}
            <div className="relative" ref={productDropdownRef}>
              <label
                htmlFor="wizard-product-search"
                className="text-[13px] font-medium text-[#334155] block mb-1.5"
              >
                Pesquisar produto no catálogo
              </label>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="relative flex-1 min-w-0">
                  <Search
                    size={16}
                    strokeWidth={1.65}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
                  />
                  <input
                    id="wizard-product-search"
                    ref={productSearchInputRef}
                    type="text"
                    placeholder="Digite o nome ou código do produto..."
                    className="admin-wizard-field w-full pl-10 pr-4 outline-none"
                    value={productSearch}
                    onChange={(e) => {
                      setProductSearch(e.target.value);
                      setIsProductDropdownOpen(true);
                    }}
                    onFocus={() => setIsProductDropdownOpen(true)}
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setIsProductDropdownOpen(true);
                    productSearchInputRef.current?.focus();
                  }}
                  className="admin-wizard-btn-secondary inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 border-pink-200/80"
                >
                  <Plus size={16} strokeWidth={1.75} className="text-pink-600" />
                  <span>Adicionar produto</span>
                </button>
              </div>

              {isProductDropdownOpen && (
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-white/98 backdrop-blur-xl rounded-[12px] shadow-xl border border-slate-200/90 overflow-hidden z-40 max-h-64 overflow-y-auto">
                  {filteredProducts.length === 0 ? (
                    <div className="p-4 text-[13px] text-[#64748B] text-center">
                      Nenhum produto encontrado.
                    </div>
                  ) : (
                    filteredProducts.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleAddProduct(p)}
                        className="admin-btn-compact admin-wizard-dropdown-row w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {p.image ? (
                            <img
                              src={p.image}
                              alt={p.product_name}
                              referrerPolicy="no-referrer"
                              className="w-9 h-9 rounded-[9px] object-cover border border-slate-200/80 shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-[9px] bg-slate-50 border border-slate-200/80 flex items-center justify-center shrink-0">
                              <Package size={16} strokeWidth={1.6} className="text-[#94A3B8]" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-[#1E293B] truncate">
                              {p.product_name}
                            </p>
                            <p className="text-[12px] text-[#64748B] truncate">
                              {p.code || "Sem código"}
                            </p>
                          </div>
                        </div>
                        <span className="text-[13px] font-semibold text-[#1E293B] tabular-nums shrink-0">
                          {formatCurrency(
                            Number(p.current_price ?? p.retail_price ?? p.price ?? 0)
                          )}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>



            {/* Draft price comparison banner when duplicated from an existing order */}
            {initialDraft && (
              <div className="rounded-xl border border-[#D4AF37]/50 bg-[#FCF9F3] p-3 space-y-2 text-[12px] text-[#1B2537]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#0F2C59]">
                    Rascunho duplicado do pedido #
                    {initialDraft.draftOrder.duplicatedFromOrderCode ||
                      initialDraft.draftOrder.duplicatedFromOrderId ||
                      "—"}
                  </span>
                  <span className="rounded bg-[#F3ECDF] px-2 py-0.5 text-[10px] font-bold text-[#A88334]">
                    Previsão: 15 dias corridos · Sem pagamentos/estoque vinculados
                  </span>
                </div>
                {initialDraft.priceDiffs.some((p) => p.changed) ? (
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold text-amber-800">
                      Preços atualizados para o catálogo vigente — confira antes de salvar:
                    </p>
                    <ul className="space-y-0.5 text-[11px]">
                      {initialDraft.priceDiffs
                        .filter((p) => p.changed)
                        .map((diff) => (
                          <li key={diff.itemIndex} className="flex items-center justify-between gap-2">
                            <span className="truncate">{diff.productName}</span>
                            <span className="tabular-nums font-semibold">
                              {formatCurrency(diff.originalUnitPrice)} →{" "}
                              <span className="text-[#0F2C59]">
                                {formatCurrency(diff.currentUnitPrice)}
                              </span>
                            </span>
                          </li>
                        ))}
                    </ul>
                  </div>
                ) : (
                  <p className="text-[11px] text-emerald-700">
                    Todos os preços unitários estão iguais ao catálogo vigente.
                  </p>
                )}
              </div>
            )}

            {/* Reusable order templates toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#D4AF37]/30 bg-[#FAF8F5] px-2.5 py-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-bold text-[#0F2C59]">Modelos:</span>
                <select
                  value={selectedTemplateId}
                  onChange={(e) => setSelectedTemplateId(e.target.value)}
                  className="h-7 rounded-md border border-[#D4AF37]/40 bg-white px-2 text-[11px] text-[#1B2537]"
                >
                  <option value="">Selecionar modelo salvo...</option>
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name} ({tpl.items.length} item(ns))
                    </option>
                  ))}
                </select>
                {selectedTemplateId && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const tpl = templates.find((t) => t.id === selectedTemplateId);
                        if (!tpl) return;
                        const created = instantiateItemsFromTemplate(tpl, products, allAddons);
                        if (created.length === 0) {
                          appAlert("Nenhum produto ativo deste modelo foi encontrado no catálogo.");
                          return;
                        }
                        setItems((prev) => [...prev, ...created]);
                        appToast(`Modelo "${tpl.name}" aplicado com preços vigentes!`, "success");
                        setSelectedTemplateId("");
                      }}
                      className="h-7 rounded-md bg-[#0F2C59] px-2.5 font-bold text-[#FAF8F5] hover:bg-[#173B73] cursor-pointer"
                    >
                      Aplicar
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const tpl = templates.find((t) => t.id === selectedTemplateId);
                        if (!tpl) return;
                        const ok = await appConfirm({
                          title: "Excluir modelo?",
                          message: `Deseja excluir o modelo "${tpl.name}"?`,
                          confirmLabel: "Excluir",
                          destructive: true,
                        });
                        if (!ok) return;
                        setTemplates((prev) => prev.filter((t) => t.id !== tpl.id));
                        setSelectedTemplateId("");
                      }}
                      className="h-7 rounded-md border border-rose-200 px-2 text-rose-600 hover:bg-rose-50 cursor-pointer"
                      title="Excluir modelo"
                    >
                      <Trash2 size={12} />
                    </button>
                  </>
                )}
              </div>

              {items.length > 0 && (
                <div className="flex items-center gap-1.5">
                  {showSaveTemplateInput ? (
                    <>
                      <input
                        type="text"
                        value={newTemplateName}
                        onChange={(e) => setNewTemplateName(e.target.value)}
                        placeholder="Ex.: Kit 12 Agendas Escolar"
                        className="h-7 w-44 rounded-md border border-gray-200 bg-white px-2 text-[11px]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const nm = newTemplateName.trim();
                          if (!nm) {
                            appAlert("Informe um nome para o modelo.");
                            return;
                          }
                          const tpl = buildOrderTemplateFromItems(nm, items);
                          setTemplates((prev) => [tpl, ...prev]);
                          setNewTemplateName("");
                          setShowSaveTemplateInput(false);
                          appToast(`Modelo "${nm}" salvo para reutilização!`, "success");
                        }}
                        className="h-7 rounded-md bg-[#A88334] px-2.5 font-bold text-white cursor-pointer"
                      >
                        Salvar
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowSaveTemplateInput(false)}
                        className="h-7 rounded-md border border-gray-200 px-1.5 text-gray-500 cursor-pointer"
                      >
                        <X size={12} />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowSaveTemplateInput(true)}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-[#D4AF37]/50 bg-white px-2.5 font-bold text-[#0F2C59] hover:bg-[#F3ECDF] cursor-pointer"
                    >
                      <BookmarkPlus size={12} className="text-[#A88334]" />
                      Salvar como modelo
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Selected Order Items */}
            {items.length > 0 ? (
              <div className="pt-2">
                <div className="hidden sm:grid sm:grid-cols-12 gap-3 px-1 pb-2 text-[12px] font-medium text-[#64748B] border-b border-slate-100">
                  <span className="sm:col-span-5">Produto</span>
                  <span className="sm:col-span-2">Unitário</span>
                  <span className="sm:col-span-2 text-center">Qtd.</span>
                  <span className="sm:col-span-2 text-right">Subtotal</span>
                  <span className="sm:col-span-1 text-right" aria-hidden="true" />
                </div>

                <div className="divide-y divide-slate-100">
                  {items.map((item, idx) => {
                    const totals = computeOrderItemTotals(item);
                    const price = totals.baseUnitPrice;
                    const rowSubtotal = totals.totalItem;
                    const catalogProd = products.find(
                      (p) => p.id === (item.productId || item.id)
                    );
                    const currentSelected = normalizeSelectedAddonsForItem(
                      item.selectedAddons,
                      item.quantity
                    );
                    const linkedAddons = getLinkedAddonsForProduct(
                      catalogProd || item,
                      allAddons,
                      {
                        onlyActive: true,
                        includeIds: currentSelected.map((s) => s.addonId),
                      }
                    );
                    return (
                      <div key={`${item.id}-${idx}`} className="py-3 space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-3">
                          {/* Product info + proportional thumbnail */}
                          <div className="sm:col-span-5 flex items-center gap-3 min-w-0">
                            {item.image ? (
                              <img
                                src={item.image}
                                alt={item.product_name}
                                referrerPolicy="no-referrer"
                                className="w-10 h-10 rounded-[10px] object-cover border border-slate-200/80 shrink-0"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-[10px] bg-slate-50 border border-slate-200/80 flex items-center justify-center shrink-0">
                                <Package size={16} strokeWidth={1.6} className="text-[#94A3B8]" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="text-[13px] font-medium text-[#1E293B] truncate">
                                {item.product_name}
                              </p>
                              <div className="flex flex-wrap items-center gap-2">
                                {isServiceProduct(catalogProd, item) && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 border border-[#D4AF37]/60 text-[10px] font-semibold text-[#0F2C59]">
                                    Serviço · Produto do cliente
                                  </span>
                                )}
                                {item.code && (
                                  <p className="text-[11px] text-[#64748B] font-mono">
                                    #{item.code}
                                  </p>
                                )}
                                {totals.addonsTotal > 0 && (
                                  <p className="text-[11px] text-emerald-700 font-semibold">
                                    + {formatCurrency(totals.addonsTotal)} adicionais
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Unit price editable */}
                          <div className="sm:col-span-2 flex items-center justify-between sm:block gap-2">
                            <span className="text-[12px] text-[#64748B] sm:hidden">
                              Unitário (R$)
                            </span>
                            <NumericInput
                              step="0.01"
                              min="0"
                              aria-label={`Preço unitário ${item.product_name}`}
                              value={price}
                              onChange={(e) =>
                                handleUpdateItemPrice(item.id, parseFloat(e.target.value) || 0)
                              }
                              className="admin-wizard-field w-28 sm:w-full px-2.5 text-right tabular-nums outline-none"
                            />
                          </div>

                          {/* Quantity stepper + direct input & quick presets */}
                          <div className="sm:col-span-2 flex flex-col items-end sm:items-center gap-1">
                            <span className="text-[12px] text-[#64748B] sm:hidden">Quantidade</span>
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                aria-label={`Diminuir quantidade de ${item.product_name}`}
                                onClick={() => handleUpdateItemQuantity(item.id, -1)}
                                className="admin-btn-compact admin-wizard-icon-btn inline-flex items-center justify-center cursor-pointer"
                              >
                                <Minus size={14} strokeWidth={1.75} />
                              </button>
                              <input
                                type="number"
                                min={1}
                                value={item.quantity}
                                onChange={(e) => {
                                  const val = parseInt(e.target.value, 10);
                                  if (Number.isFinite(val) && val >= 1) {
                                    handleSetItemQuantity(item.id, val);
                                  }
                                }}
                                aria-label={`Quantidade de ${item.product_name}`}
                                className="w-12 h-7 rounded border border-slate-200 bg-white text-center text-[12px] font-semibold text-[#1E293B] tabular-nums focus:border-[#0F2C59] focus:outline-none"
                              />
                              <button
                                type="button"
                                aria-label={`Aumentar quantidade de ${item.product_name}`}
                                onClick={() => handleUpdateItemQuantity(item.id, 1)}
                                className="admin-btn-compact admin-wizard-icon-btn inline-flex items-center justify-center cursor-pointer"
                              >
                                <Plus size={14} strokeWidth={1.75} />
                              </button>
                            </div>
                            <div className="flex items-center gap-1 text-[9px]">
                              {[12, 24, 50].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => handleSetItemQuantity(item.id, preset)}
                                  className="rounded border border-[#D4AF37]/40 bg-[#FCF9F3] px-1.5 py-0.5 font-bold text-[#0F2C59] hover:bg-[#F3ECDF] cursor-pointer"
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Subtotal + duplicate + remove */}
                          <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-2">
                            <span className="text-[12px] text-[#64748B] sm:hidden">Subtotal</span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[13px] font-semibold text-[#1E293B] tabular-nums whitespace-nowrap">
                                {formatCurrency(rowSubtotal)}
                              </span>
                              <button
                                type="button"
                                aria-label={`Duplicar ${item.product_name}`}
                                onClick={async () => {
                                  const assets = detectOrderPersonalizationAssets([item]);
                                  let includeIndividualNames = false;
                                  let includeIndividualFiles = false;
                                  if (assets.hasIndividualNames) {
                                    includeIndividualNames = await appConfirm({
                                      title: "Reaproveitar nomes individuais?",
                                      message: `Este item possui ${assets.totalNamesCount} nome(s)/texto(s) individual(is). Deseja copiar para o item duplicado?`,
                                      confirmLabel: "Copiar nomes",
                                      cancelLabel: "Deixar em branco",
                                    });
                                  }
                                  if (assets.hasIndividualFiles) {
                                    includeIndividualFiles = await appConfirm({
                                      title: "Reaproveitar arquivos individuais?",
                                      message: "Este item possui arquivos individuais anexados. Deseja copiar para o item duplicado?",
                                      confirmLabel: "Copiar arquivos",
                                      cancelLabel: "Não copiar",
                                    });
                                  }
                                  const dup = duplicateOrderItemDraft(item, {
                                    includeIndividualNames,
                                    includeIndividualFiles,
                                    includeSharedFiles: true,
                                  });
                                  setItems((prev) => [...prev, dup]);
                                  appToast(`Item "${item.product_name}" duplicado!`, "success");
                                }}
                                className="admin-btn-compact admin-orders-menu-trigger inline-flex items-center justify-center text-[#0F2C59] hover:text-[#A88334] cursor-pointer"
                                title="Duplicar item com adicionais e configurações"
                              >
                                <Copy size={15} strokeWidth={1.65} />
                              </button>
                              <button
                                type="button"
                                aria-label={`Remover ${item.product_name}`}
                                onClick={() => handleRemoveItem(item.id)}
                                className="admin-btn-compact admin-orders-menu-trigger inline-flex items-center justify-center text-[#94A3B8] hover:text-rose-600 cursor-pointer"
                                title="Remover item"
                              >
                                <Trash2 size={16} strokeWidth={1.65} />
                              </button>
                            </div>
                          </div>
                        </div>

                        {(() => {
                          const sourceForVariations = catalogProd || item;
                          const isService = isServiceProduct(catalogProd, item);
                          const hasSrvGroupAllocs =
                            isService &&
                            Array.isArray(item.servicePersonalizationGroups) &&
                            item.servicePersonalizationGroups.some(
                              (g) =>
                                Array.isArray(g.allocations) &&
                                g.allocations.some(
                                  (a) =>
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
                            quantity: item.quantity || 1,
                            selectedVariations: selectedVarMap,
                            enforceSelection: !hasSrvGroupAllocs,
                            enforceStock: !isService,
                          });
                          return (
                            <div className="rounded-[10px] border border-slate-200/80 bg-slate-50/55 p-2.5 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[12px] font-semibold text-[#334155]">
                                  Variações do produto
                                </span>
                                {catalogProd && (
                                  <button
                                    type="button"
                                    onClick={() => handleAddProduct(catalogProd, true)}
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
                                          quantity: item.quantity || 1,
                                        });
                                        const priceHint = formatVariationPriceHint(
                                          opt,
                                          Boolean(variation.isBasePriceGroup),
                                          sourceForVariations,
                                          item.quantity || 1
                                        );
                                        const stockBadge = formatVariationStockBadge(
                                          opt,
                                          avail.stockControlled ? avail.availableStock : undefined
                                        );
                                        return (
                                          <button
                                            key={opt.id || `${variation.name}-${oIdx}`}
                                            type="button"
                                            disabled={!avail.selectable && !isSelected}
                                            onClick={() => {
                                              if (!avail.selectable) return;
                                              setFormError(null);
                                              const nextMap = { ...selectedVarMap, [variation.name]: opt.name };
                                              const nextCtx = resolveVariationSelectionContext({
                                                product: sourceForVariations,
                                                quantity: item.quantity || 1,
                                                selectedVariations: nextMap,
                                                enforceSelection: false,
                                                enforceStock: false,
                                              });
                                              const nextTotals = computeOrderItemTotals({
                                                ...item,
                                                baseUnitPrice: nextCtx.unitPrice,
                                                retail_price: nextCtx.unitPrice,
                                                current_price: nextCtx.unitPrice,
                                              });
                                              setItems((prev) =>
                                                prev.map((curr, cIdx) =>
                                                  cIdx === idx
                                                    ? {
                                                        ...curr,
                                                        selectedVariation: nextCtx.selectedVariationText || undefined,
                                                        selectedVariations: nextCtx.selectedVariations,
                                                        selectedVariationDetails: nextCtx.selectedVariationDetails,
                                                        variationKey: nextCtx.variationKey,
                                                        baseUnitPrice: nextTotals.baseUnitPrice,
                                                        retail_price: nextTotals.baseUnitPrice,
                                                        current_price: nextTotals.baseUnitPrice,
                                                        addonsTotal: nextTotals.addonsTotal,
                                                        totalItem: nextTotals.totalItem,
                                                        appliedWholesaleTierLabel: nextCtx.wholesaleTierLabel || curr.appliedWholesaleTierLabel,
                                                      }
                                                    : curr
                                                )
                                              );
                                            }}
                                            className={`px-2.5 py-1.5 rounded-[9px] border text-left transition-all ${
                                              !avail.selectable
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
                          );
                        })()}

                        {(linkedAddons.length > 0 || currentSelected.length > 0) && (
                          <OrderItemAddonsSelector
                            availableAddons={linkedAddons}
                            selectedAddons={currentSelected}
                            itemQuantity={item.quantity}
                            variant="admin"
                            title="Adicionais disponíveis deste produto"
                            onChange={(nextSelected) => {
                              setItems((prev) =>
                                prev.map((curr, i) => {
                                  if (i !== idx) return curr;
                                  const nextTotals = computeOrderItemTotals({
                                    ...curr,
                                    selectedAddons: nextSelected,
                                  });
                                  return {
                                    ...curr,
                                    baseUnitPrice: nextTotals.baseUnitPrice,
                                    retail_price: nextTotals.baseUnitPrice,
                                    current_price: nextTotals.baseUnitPrice,
                                    selectedAddons: nextTotals.selectedAddons,
                                    addonsTotal: nextTotals.addonsTotal,
                                    totalItem: nextTotals.totalItem,
                                  };
                                })
                              );
                            }}
                          />
                        )}

                        {isWholesaleEnabledForProduct(catalogProd || item) && (
                          <WholesaleTiersTable
                            product={catalogProd || item}
                            quantity={item.quantity}
                            variant="compact"
                            onSelectQuantity={(qty) => handleSetItemQuantity(item.id, qty)}
                          />
                        )}

                        {shouldShowWholesalePersonalization(catalogProd || item, item.personalizationList) && (() => {
                          const config = getWholesalePersonalizationConfig(catalogProd || item);
                          return (
                            <WholesalePersonalizationListEditor
                              items={item.personalizationList || []}
                              targetQuantity={item.quantity}
                              label={config.label}
                              charLimit={config.charLimit}
                              required={config.required}
                              variant="admin"
                              onChange={(nextList) => {
                                setFormError(null);
                                setItems((prev) =>
                                  prev.map((curr, i) =>
                                    i === idx ? { ...curr, personalizationList: nextList } : curr
                                  )
                                );
                              }}
                            />
                          );
                        })()}

                        {isServiceProduct(catalogProd, item) && (
                          <ServicePersonalizationGroupsEditor
                            productName={item.product_name}
                            productVariations={(catalogProd || item).variations}
                            contractedQuantity={item.quantity}
                            onContractedQuantityChange={(nextQty) =>
                              handleSetItemQuantity(item.id, nextQty)
                            }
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
                        )}

                        <MultiPersonalizationMatrixEditor
                          item={{
                            ...catalogProd,
                            ...item,
                            quantity: item.quantity,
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
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="py-6 px-4 text-center rounded-[12px] border border-dashed border-slate-200/90 bg-slate-50/40">
                <p className="text-[13px] font-medium text-[#475569]">
                  Nenhum produto adicionado ao pedido.
                </p>
                <p className="text-[12px] text-[#64748B] mt-0.5">
                  Use a busca ou selecione um item no catálogo acima.
                </p>
              </div>
            )}


            </div>
          </section>

          {/* PRAZOS E ENTREGA */}
          <section className="flex flex-col">
            <div className="admin-royal-band px-4 sm:px-5 py-2.5 flex items-center justify-between gap-2">
              <h2 className="admin-royal-title text-[15px] font-semibold tracking-[-0.01em] whitespace-nowrap">
                Prazos e entrega
              </h2>
            </div>
            <div className="p-4 sm:px-5 flex flex-col gap-3.5">

            {/* Grouped Dates */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="wizard-order-date"
                  className="text-[13px] font-medium text-[#334155] block mb-1.5"
                >
                  Data do pedido
                </label>
                <div className="relative">
                  <Calendar
                    size={16}
                    strokeWidth={1.65}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
                  />
                  <input
                    id="wizard-order-date"
                    type="date"
                    className="admin-wizard-field w-full pl-10 pr-3 outline-none"
                    value={orderDate}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setOrderDate(nextDate);
                      setDeliveryDate(calculateDeliveryForecastFromOrderDate(nextDate));
                    }}
                  />
                </div>
                <p className="text-[11px] text-[#64748B] mt-1">
                  Altere apenas se for retroativo.
                </p>
              </div>

              <div>
                <label
                  htmlFor="wizard-production-date"
                  className="text-[13px] font-medium text-[#334155] block mb-1.5"
                >
                  Previsão para produção
                </label>
                <input
                  id="wizard-production-date"
                  type="date"
                  className="admin-wizard-field w-full px-3.5 outline-none"
                  value={productionDate}
                  onChange={(e) => setProductionDate(e.target.value)}
                />
                <p className="text-[11px] text-[#64748B] mt-1">
                  Opcional · calendário de produção.
                </p>
              </div>

              <div>
                <label
                  htmlFor="wizard-delivery-date"
                  className="text-[13px] font-medium text-[#334155] block mb-1.5"
                >
                  Previsão de entrega
                </label>
                <input
                  id="wizard-delivery-date"
                  type="date"
                  readOnly
                  className="admin-wizard-field w-full px-3.5 outline-none bg-slate-50 text-slate-700 cursor-not-allowed"
                  value={deliveryDate}
                />
                <p className="text-[11px] text-[#64748B] mt-1">
                  Prazo de 15 dias corridos.
                </p>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className={`inline-flex items-center gap-1 font-medium ${effectiveLeadTimePending ? "text-amber-700" : "text-[#0F2C59]"}`}>
                    <Clock size={12} className="shrink-0" />
                    {effectiveLeadTimeLabel}
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[#64748B]">
                    <span>Ajuste (dias):</span>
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
            </div>

            {/* Delivery Modalities */}
            <div className="pt-2">
              <label className="text-[13px] font-medium text-[#334155] block mb-1.5">
                Modalidade de entrega <span className="text-pink-600">*</span>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {[
                  {
                    id: "retirada",
                    label: "Retirada no ateliê",
                    icon: Store,
                  },
                  {
                    id: "delivery",
                    label: "Entrega local",
                    icon: Truck,
                  },
                  {
                    id: "shipping",
                    label: "Correios / Transp.",
                    icon: Send,
                  },
                ].map((mode) => {
                  const Icon = mode.icon;
                  const active = deliveryType === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        setDeliveryType(mode.id as "retirada" | "delivery" | "shipping");
                        setFieldErrors((prev) => ({ ...prev, address: undefined, pickup: undefined }));
                        setFormError(null);
                      }}
                      className={`admin-wizard-option px-3.5 py-2.5 flex items-center gap-2 cursor-pointer ${
                        active ? "admin-wizard-option-active" : ""
                      }`}
                    >
                      <Icon size={16} strokeWidth={1.65} className="shrink-0" />
                      <span className="truncate">{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Conditional Pickup Scheduling (Retirada no ateliê) */}
            {deliveryType === "retirada" && (
              <div className="pt-1 rounded-[12px] border border-slate-200/85 bg-slate-50/65 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[#1E293B]">
                    Agendamento de retirada no ateliê
                  </span>
                  <span className="text-[12px] text-[#64748B]">
                    Horário: 18h às 21h · Seg a Sex grátis · Sáb, Dom e feriados + R$ 10,00
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="wizard-retirada-date"
                      className="text-[13px] font-medium text-[#334155] block mb-1.5"
                    >
                      Data da retirada <span className="text-pink-600">*</span>
                    </label>
                    <input
                      id="wizard-retirada-date"
                      ref={pickupDateInputRef}
                      type="date"
                      min={minPickupDateIso}
                      value={retiradaDate}
                      onChange={(e) => {
                        setRetiradaDate(e.target.value);
                        setFieldErrors((prev) => ({ ...prev, pickup: undefined }));
                        setFormError(null);
                      }}
                      className={`admin-wizard-field w-full px-3.5 outline-none tabular-nums ${
                        fieldErrors.pickup && !retiradaDate ? "admin-wizard-field-error" : ""
                      }`}
                    />
                    <p className="text-[11px] text-[#64748B] mt-1 tabular-nums">
                      Data mínima após produção: <strong className="text-[#0F2C59]">{formatPickupDateBR(minPickupDateIso)}</strong>
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="wizard-retirada-time"
                      className="text-[13px] font-medium text-[#334155] block mb-1.5"
                    >
                      Horário (18h às 21h) <span className="text-pink-600">*</span>
                    </label>
                    <div className="relative">
                      <select
                        id="wizard-retirada-time"
                        ref={pickupTimeSelectRef}
                        value={retiradaTime}
                        onChange={(e) => {
                          setRetiradaTime(e.target.value);
                          setFieldErrors((prev) => ({ ...prev, pickup: undefined }));
                          setFormError(null);
                        }}
                        className={`admin-wizard-field w-full appearance-none pl-3.5 pr-9 outline-none cursor-pointer tabular-nums ${
                          fieldErrors.pickup && !retiradaTime ? "admin-wizard-field-error" : ""
                        }`}
                      >
                        <option value="">Selecione o horário...</option>
                        {PICKUP_TIME_SLOTS.map((slot) => (
                          <option key={slot} value={slot}>
                            {slot}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        size={16}
                        strokeWidth={1.65}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none"
                      />
                    </div>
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
                  <p className="text-[12px] font-medium text-rose-600 flex items-center gap-1.5">
                    <AlertCircle size={14} strokeWidth={1.75} className="shrink-0" />
                    <span>{fieldErrors.pickup}</span>
                  </p>
                )}
              </div>
            )}

            {/* Bloco único e estruturado de endereço de entrega */}
            {deliveryType !== "retirada" && (
              <div className="pt-1 rounded-[12px] border border-slate-200/85 bg-[#FCF9F3] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[#0F2C59]">
                    Endereço de entrega
                  </span>
                  {selectedCustomer && (
                    <span className="text-[11px] text-[#64748B]">
                      Carregado do cliente · editável somente para este pedido.
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="wizard-delivery-cep"
                      className="text-[13px] font-medium text-[#334155] block mb-1.5"
                    >
                      CEP
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        id="wizard-delivery-cep"
                        type="text"
                        inputMode="numeric"
                        maxLength={9}
                        placeholder="00000-000"
                        value={deliveryCep}
                        onChange={(e) => {
                          setFieldErrors((prev) => ({ ...prev, address: undefined }));
                          setFormError(null);
                          handleCepInputChange(e.target.value);
                        }}
                        onBlur={() => {
                          const clean = deliveryCep.replace(/\D/g, "");
                          if (clean.length === 8) void lookupCep(clean);
                        }}
                        className="admin-wizard-field w-full px-3 outline-none tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => void lookupCep(deliveryCep, true)}
                        disabled={cepLoading}
                        title="Buscar endereço pelo CEP"
                        className="admin-wizard-btn-secondary px-2.5 shrink-0 inline-flex items-center justify-center cursor-pointer"
                      >
                        {cepLoading ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
                      </button>
                    </div>
                  </div>

                  <div className="sm:col-span-6">
                    <label
                      htmlFor="wizard-delivery-street"
                      className="text-[13px] font-medium text-[#334155] block mb-1.5"
                    >
                      Logradouro <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="wizard-delivery-street"
                      ref={deliveryStreetInputRef}
                      type="text"
                      placeholder="Rua, Avenida..."
                      value={deliveryStreet}
                      onChange={(e) => {
                        setDeliveryStreet(e.target.value);
                        setFieldErrors((prev) => ({ ...prev, address: undefined }));
                        setFormError(null);
                      }}
                      className={`admin-wizard-field w-full px-3 outline-none ${
                        fieldErrors.address && !deliveryStreet.trim() ? "admin-wizard-field-error" : ""
                      }`}
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label
                      htmlFor="wizard-delivery-number"
                      className="text-[13px] font-medium text-[#334155] block mb-1.5"
                    >
                      Número <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="wizard-delivery-number"
                      ref={deliveryNumberInputRef}
                      type="text"
                      placeholder="Nº"
                      value={deliveryNumber}
                      onChange={(e) => {
                        setDeliveryNumber(e.target.value);
                        setFieldErrors((prev) => ({ ...prev, address: undefined }));
                        setFormError(null);
                      }}
                      className={`admin-wizard-field w-full px-3 outline-none ${
                        fieldErrors.address && !deliveryNumber.trim() ? "admin-wizard-field-error" : ""
                      }`}
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label
                      htmlFor="wizard-delivery-complement"
                      className="text-[13px] font-medium text-[#334155] block mb-1.5"
                    >
                      Complemento
                    </label>
                    <input
                      id="wizard-delivery-complement"
                      type="text"
                      placeholder="Apto, bloco, sala..."
                      value={deliveryComplement}
                      onChange={(e) => {
                        setDeliveryComplement(e.target.value);
                        setFieldErrors((prev) => ({ ...prev, address: undefined }));
                      }}
                      className="admin-wizard-field w-full px-3 outline-none"
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <label
                      htmlFor="wizard-delivery-neighborhood"
                      className="text-[13px] font-medium text-[#334155] block mb-1.5"
                    >
                      Bairro <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="wizard-delivery-neighborhood"
                      type="text"
                      placeholder="Bairro"
                      value={deliveryNeighborhood}
                      onChange={(e) => {
                        setDeliveryNeighborhood(e.target.value);
                        setFieldErrors((prev) => ({ ...prev, address: undefined }));
                        setFormError(null);
                      }}
                      className={`admin-wizard-field w-full px-3 outline-none ${
                        fieldErrors.address && !deliveryNeighborhood.trim() ? "admin-wizard-field-error" : ""
                      }`}
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label
                      htmlFor="wizard-delivery-city"
                      className="text-[13px] font-medium text-[#334155] block mb-1.5"
                    >
                      Cidade <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="wizard-delivery-city"
                      type="text"
                      placeholder="Cidade"
                      value={deliveryCity}
                      onChange={(e) => {
                        setDeliveryCity(e.target.value);
                        setFieldErrors((prev) => ({ ...prev, address: undefined }));
                        setFormError(null);
                      }}
                      className={`admin-wizard-field w-full px-3 outline-none ${
                        fieldErrors.address && !deliveryCity.trim() ? "admin-wizard-field-error" : ""
                      }`}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="wizard-delivery-state"
                      className="text-[13px] font-medium text-[#334155] block mb-1.5"
                    >
                      UF
                    </label>
                    <input
                      id="wizard-delivery-state"
                      type="text"
                      maxLength={2}
                      placeholder="PR"
                      value={deliveryState}
                      onChange={(e) => {
                        setDeliveryState(e.target.value.toUpperCase().slice(0, 2));
                        setFieldErrors((prev) => ({ ...prev, address: undefined }));
                      }}
                      className="admin-wizard-field w-full px-3 uppercase outline-none"
                    />
                  </div>
                </div>

                {cepLoading && (
                  <p className="text-[12px] text-[#475569] flex items-center gap-1.5">
                    <Loader2 size={13} className="animate-spin text-[#0F2C59]" /> Buscando endereço pelo CEP...
                  </p>
                )}
                {cepFeedback && !cepLoading && (
                  <p className={`text-[12px] font-medium ${cepFeedback.type === "success" ? "text-emerald-700" : "text-rose-600"}`}>
                    {cepFeedback.text}
                  </p>
                )}
                {fieldErrors.address && (
                  <p className="text-[12px] font-medium text-rose-600 flex items-center gap-1.5">
                    <AlertCircle size={14} strokeWidth={1.75} className="shrink-0" />
                    <span>{fieldErrors.address}</span>
                  </p>
                )}
              </div>
            )}

            {/* Observações separadas: comerciais (cliente) vs internas (admin/produção) */}
            <div className="pt-1 grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="wizard-description"
                  className="text-[13px] font-medium text-[#334155] block mb-1.5"
                >
                  Observações comerciais <span className="text-[#64748B] font-normal text-[11px]">(visíveis ao cliente)</span>
                </label>
                <textarea
                  id="wizard-description"
                  rows={2}
                  placeholder="Condições combinadas ou recados destinados ao cliente..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="admin-wizard-textarea w-full px-3.5 py-2.5 outline-none resize-y"
                />
              </div>

              <div>
                <label
                  htmlFor="wizard-internal-notes"
                  className="text-[13px] font-medium text-[#0F2C59] block mb-1.5"
                >
                  Observações internas <span className="text-[#64748B] font-normal text-[11px]">(apenas Admin / Produção)</span>
                </label>
                <textarea
                  id="wizard-internal-notes"
                  rows={2}
                  placeholder="Notas de produção, fornecedor ou equipe interna..."
                  value={internalObservations}
                  onChange={(e) => setInternalObservations(e.target.value)}
                  className="admin-wizard-textarea w-full px-3.5 py-2.5 outline-none resize-y"
                />
              </div>
            </div>
            </div>
          </section>

          {/* PAGAMENTO */}
          <section className="flex flex-col">
            <div className="admin-royal-band px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <h2 className="admin-royal-title text-[15px] font-semibold tracking-[-0.01em] whitespace-nowrap">
                Pagamento
              </h2>
              <span className="admin-royal-meta text-[12px] whitespace-nowrap">
                Pagamento integral via Mercado Pago
              </span>
            </div>
            <div className="p-4 sm:px-5 flex flex-col gap-3.5">

            {operationType === "investment" && (
              <div className="rounded-[12px] bg-violet-50/75 border border-violet-200/80 px-3.5 py-2.5 text-[12px] text-violet-900">
                Operação de investimento: os valores são registrados como referência comercial,
                sem receita financeira em caixa.
              </div>
            )}

            {/* Discount & Shipping */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="wizard-discount"
                  className="text-[13px] font-medium text-[#334155] block mb-1.5"
                >
                  Desconto (R$)
                </label>
                <NumericInput
                  id="wizard-discount"
                  step="0.01"
                  min="0"
                  placeholder="0,00"
                  className="admin-wizard-field w-full px-3.5 tabular-nums outline-none"
                  value={discount || ""}
                  onChange={(e) => setDiscount(parseFloat(e.target.value) || 0)}
                />
              </div>

              {deliveryType !== "retirada" ? (
                <div>
                  <label
                    htmlFor="wizard-shipping"
                    className="text-[13px] font-medium text-[#334155] block mb-1.5"
                  >
                    Frete (R$)
                  </label>
                  <div className="relative">
                    <Truck
                      size={16}
                      strokeWidth={1.65}
                      className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
                    />
                    <NumericInput
                      id="wizard-shipping"
                      step="0.01"
                      min="0"
                      placeholder="0,00"
                      className="admin-wizard-field w-full pl-10 pr-3.5 tabular-nums outline-none"
                      value={shippingCost || ""}
                      onChange={(e) => setShippingCost(parseFloat(e.target.value) || 0)}
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <span className="text-[13px] font-medium text-[#334155] block mb-1.5">
                    Taxa de retirada (automática)
                  </span>
                  <div
                    className={`admin-wizard-field w-full px-3.5 flex items-center justify-between text-[13px] font-medium ${
                      pickupFee > 0 ? "text-amber-800 bg-amber-50/70" : "text-emerald-700 bg-emerald-50/60"
                    }`}
                  >
                    <span>{pickupFee > 0 ? "Fim de semana / feriado" : "Segunda a sexta"}</span>
                    <span className="tabular-nums font-semibold">
                      {pickupFee > 0 ? formatCurrency(pickupFee) : "Grátis"}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Full Payment Notice (Mercado Pago) */}
            <div className="pt-3 border-t border-slate-100">
              <div className="rounded-[12px] border border-[#D4AF37]/35 bg-[#FAF8F5] px-3.5 py-2.5 text-[12px] text-[#1B2537] leading-snug">
                <span className="font-semibold text-[#0F2C59] block">
                  Pagamento integral via Mercado Pago
                </span>
                Pedidos são criados com pagamento pendente (sem sinal ou divisão manual) e quitados integralmente pelo cliente no checkout ou link Mercado Pago.
              </div>
            </div>
            </div>
          </section>
        </div>

        {/* RESUMO DO PEDIDO (Sticky Compact Desktop / Bottom Mobile) */}
        <aside className="lg:sticky lg:top-4 admin-wizard-summary rounded-[12px] overflow-hidden flex flex-col min-w-0">
          <div className="admin-royal-band px-3.5 py-2.5 flex items-center justify-between gap-2">
            <h2 className="admin-royal-title-gold text-[15px] font-semibold tracking-[-0.01em] whitespace-nowrap">
              Resumo do pedido
            </h2>
          </div>

          <div className="p-3.5 flex flex-col gap-2.5">
            {/* Contextual Info Recap — labels kept tightly adjacent to values */}
            <dl className="grid grid-cols-[minmax(0,92px)_minmax(0,1fr)] items-baseline gap-x-2 gap-y-1.5 text-[12.5px] pb-2.5 border-b border-slate-200/75">
              <dt className="text-[#64748B]">Cliente:</dt>
              <dd className="font-medium text-[#1B2537] truncate">
                {selectedCustomer ? (getCustomerDisplayName(selectedCustomer) || selectedCustomer.name) : "Não selecionado"}
              </dd>

              <dt className="text-[#64748B]">Itens:</dt>
              <dd className="font-medium text-[#1B2537] tabular-nums">
                {totalItemsQuantity} {totalItemsQuantity === 1 ? "unidade" : "unidades"}
              </dd>

              <dt className="text-[#64748B]">Entrega:</dt>
              <dd className="font-medium text-[#1B2537] truncate">
                {deliveryModeLabel}
              </dd>

              {deliveryType === "retirada" && (retiradaDate || retiradaTime) && (
                <>
                  <dt className="text-[#64748B]">Retirada:</dt>
                  <dd className="font-medium text-[#1B2537] tabular-nums">
                    {retiradaDate ? formatPickupDateBR(retiradaDate) : "Data pendente"}
                    {retiradaTime ? ` às ${retiradaTime}` : ""}
                  </dd>
                </>
              )}

              {deliveryType !== "retirada" && deliveryDate && (
                <>
                  <dt className="text-[#64748B]">Previsão:</dt>
                  <dd className="font-medium text-[#1B2537] tabular-nums">
                    {safeFormatISO(deliveryDate, "dd/MM/yyyy")}
                  </dd>
                </>
              )}
            </dl>

            {/* Compact Financial Breakdown — labels positioned directly beside values */}
            <dl className="grid grid-cols-[minmax(0,118px)_minmax(0,1fr)] items-baseline gap-x-2 gap-y-1.5 text-[12.5px] tabular-nums">
              <dt className="text-[#64748B]">Subtotal:</dt>
              <dd className="font-medium text-[#1B2537]">
                {formatCurrency(subtotalItems)}
              </dd>

              <dt className="text-[#64748B]">Desconto:</dt>
              <dd className={`font-medium ${discount > 0 ? "text-rose-600" : "text-[#64748B]"}`}>
                {discount > 0 ? `- ${formatCurrency(discount)}` : formatCurrency(0)}
              </dd>

              {deliveryType === "retirada" ? (
                <>
                  <dt className="text-[#64748B]">Taxa retirada:</dt>
                  <dd className={`font-medium ${pickupFee > 0 ? "text-amber-700" : "text-emerald-700"}`}>
                    {pickupFee > 0 ? `+ ${formatCurrency(pickupFee)}` : "Grátis"}
                  </dd>
                </>
              ) : (
                <>
                  <dt className="text-[#64748B]">Frete:</dt>
                  <dd className="font-medium text-[#1B2537]">
                    {formatCurrency(effectiveShippingCost)}
                  </dd>
                </>
              )}
            </dl>

            <div className="rounded-[10px] bg-[#FAF8F5] border border-[#D4AF37]/40 px-3 py-2 flex items-baseline gap-2.5 tabular-nums">
              <span className="text-[13px] font-semibold text-[#0F2C59] shrink-0">
                {operationType === "investment" ? "Valor ref.:" : "Total:"}
              </span>
              <span className="text-[19px] font-semibold text-[#0F2C59] tracking-[-0.02em]">
                {formatCurrency(finalOrderTotal)}
              </span>
            </div>

            <dl className="grid grid-cols-[minmax(0,118px)_minmax(0,1fr)] items-baseline gap-x-2 gap-y-1 text-[12.5px] tabular-nums pt-1 border-t border-slate-100">
              <dt className="text-[#64748B]">Valor quitado:</dt>
              <dd className="font-semibold text-[#64748B]">
                {formatCurrency(totalPaidSum)}
              </dd>

              <dt className="text-[#64748B]">
                {operationType === "investment" ? "Saldo ref.:" : "Saldo restante:"}
              </dt>
              <dd
                className={`font-semibold ${
                  remainingOrderBalance > 0
                    ? "text-amber-700"
                    : finalOrderTotal > 0
                    ? "text-emerald-700"
                    : "text-[#1B2537]"
                }`}
              >
                {formatCurrency(remainingOrderBalance)}
              </dd>
            </dl>

            {/* Live Recursive Material Analysis, Replenishment & Real Capacity */}
            {items.length > 0 && (
              <OrderMaterialSummaryPanel
                evaluation={materialEvaluation}
                variant="sidebar"
              />
            )}

            {/* Primary & Secondary Actions */}
            <div className="pt-2.5 border-t border-slate-200/75 flex flex-col gap-2">
            <button
              form="new-order-form"
              type="submit"
              disabled={isSaving}
              className="admin-wizard-submit-rose w-full inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-55"
            >
              {isSaving ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Save size={16} strokeWidth={1.75} />
              )}
              <span>{isSaving ? "Salvando pedido..." : "Salvar pedido"}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="admin-wizard-btn-secondary w-full inline-flex items-center justify-center cursor-pointer disabled:opacity-55"
            >
              Cancelar
            </button>
            </div>
          </div>
        </aside>
      </form>

      {/* Quick Add Customer Modal */}
      {isNewCustomerModalOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/35 backdrop-blur-sm animate-in fade-in duration-150">
          <form
            onSubmit={handleCreateCustomer}
            className="admin-glass-surface w-full max-w-md rounded-[12px] p-4 shadow-2xl animate-in zoom-in-95 duration-150 flex flex-col gap-3.5"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <h3 className="text-[16px] font-semibold text-[#1E293B] whitespace-nowrap">
                Novo cliente rápido
              </h3>
              <button
                type="button"
                onClick={() => setIsNewCustomerModalOpen(false)}
                aria-label="Fechar cadastro de cliente"
                className="admin-btn-compact admin-orders-menu-trigger inline-flex items-center justify-center cursor-pointer"
              >
                <X size={16} strokeWidth={1.7} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label
                  htmlFor="wizard-quick-customer-name"
                  className="text-[13px] font-medium text-[#334155] block mb-1.5"
                >
                  Nome <span className="text-pink-600">*</span>
                </label>
                <input
                  id="wizard-quick-customer-name"
                  required
                  autoFocus
                  type="text"
                  placeholder="Nome completo do cliente"
                  value={newCustomer.name}
                  onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })}
                  className="admin-wizard-field w-full px-3.5 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="wizard-quick-customer-contact"
                  className="text-[13px] font-medium text-[#334155] block mb-1.5"
                >
                  Telefone (opcional)
                </label>
                <input
                  id="wizard-quick-customer-contact"
                  type="text"
                  placeholder="(00) 00000-0000"
                  value={newCustomer.contact}
                  onChange={(e) =>
                    setNewCustomer({ ...newCustomer, contact: e.target.value })
                  }
                  className="admin-wizard-field w-full px-3.5 outline-none"
                />
              </div>
            </div>

            <div className="pt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsNewCustomerModalOpen(false)}
                className="admin-wizard-btn-secondary px-4 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isRegisteringCustomer}
                className="admin-wizard-submit-rose px-5 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
              >
                {isRegisteringCustomer && <Loader2 size={15} className="animate-spin" />}
                <span>Salvar cliente</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );

  return (
    <div className="w-full pb-4 animate-in fade-in duration-200">{wizardContent}</div>
  );
};
