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
} from "../../types";
import { addCustomer, subscribeToAddons, subscribeToInsumos } from "../../services/firebaseService";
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
import { safeFormatISO, safeToISOString, addBusinessDays } from "../../lib/dateUtils";
import { formatCurrency } from "../../lib/currencyUtils";
import { formatPhone } from "../../utils/masks";
import { OFFICIAL_COMPANY_ID } from "../../config/company";
import { calculateCustomerStatus } from "../../utils/customerStatus";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { useAuth } from "../AuthProvider";
import { useRegisterAdminFormFocus, focusFirstFormError } from "./AdminFormPageShell";
import {
  PICKUP_EXTRA_FEE_NOTICE,
  PICKUP_TIME_SLOTS,
  evaluatePickupDate,
  validatePickupSelection,
  getTodayBrazilISODate,
  formatPickupDateBR,
} from "../../utils/pickupScheduling";
import {
  addProductionBusinessDaysISO,
  calculateOrderProductionLeadTime,
  formatLeadTimeBusinessLabel,
  getMinPickupDateFromLeadTime,
} from "../../utils/productionLeadTime";
import { useCepAutofill } from "../../hooks/useCepAutofill";
import { formatCep } from "../../utils/address";

interface OrderWizardModalProps {
  products: Product[];
  insumos?: Insumo[];
  customers: Customer[];
  companyId?: CompanyId;
  onClose: () => void;
  onSave: (orderData: Partial<Order>) => Promise<any>;
  initialCustomerId?: string;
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

const PAYMENT_METHODS = [
  { value: "Pix", label: "Pix" },
  { value: "Dinheiro", label: "Dinheiro" },
  { value: "Cartão de Débito", label: "Cartão de Débito" },
  { value: "Cartão de Crédito", label: "Cartão de Crédito" },
  { value: "Boleto", label: "Boleto" },
  { value: "Transferência", label: "Transferência" },
  { value: "barter", label: "Permuta" },
  { value: "Outro", label: "Outro" },
];

export const OrderWizardModal: React.FC<OrderWizardModalProps> = ({
  products,
  insumos: propInsumos,
  customers,
  companyId,
  onClose,
  onSave,
  initialCustomerId,
  isPage = false,
}) => {
  const orchestrator = useAdminOrchestrator();
  const { isTempTestSession, adminToken } = useAuth();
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
  const [deliveryDate, setDeliveryDate] = useState(() => addBusinessDays(new Date(), 3));
  const deliveryDateTouchedRef = useRef(false);
  const [customLeadTimeDays, setCustomLeadTimeDays] = useState<string>("");

  const [description, setDescription] = useState("");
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
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [deliveryCep, setDeliveryCep] = useState("");
  const [deliveryStreet, setDeliveryStreet] = useState("");
  const [deliveryNumber, setDeliveryNumber] = useState("");
  const [deliveryNeighborhood, setDeliveryNeighborhood] = useState("");
  const [deliveryCity, setDeliveryCity] = useState("");
  const [deliveryState, setDeliveryState] = useState("");
  const deliveryNumberInputRef = useRef<HTMLInputElement>(null);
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
  const [payments, setPayments] = useState<OrderPayment[]>([]);
  const [currentPaymentMethod, setCurrentPaymentMethod] = useState("Pix");
  const [currentPaymentAmount, setCurrentPaymentAmount] = useState<number | "">("");
  const [currentBarterDescription, setCurrentBarterDescription] = useState("");
  const [paymentError, setPaymentError] = useState<string | null>(null);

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
          (c.name || "").toLowerCase().includes(q) ||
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

  const composeStructuredAddress = (parts: {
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

  const syncStructuredToDeliveryAddress = (next: {
    street: string;
    number: string;
    neighborhood: string;
    city: string;
    state: string;
    cep: string;
  }) => {
    const composed = composeStructuredAddress(next);
    if (composed) {
      setDeliveryAddress(composed);
      setFieldErrors((prev) => ({ ...prev, address: undefined }));
      setFormError(null);
    }
  };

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
      const nextStreet = result.address || deliveryStreet;
      const nextNeighborhood = result.neighborhood || deliveryNeighborhood;
      const nextCity = result.city || deliveryCity;
      const nextState = (result.state || deliveryState).toUpperCase().slice(0, 2);
      setDeliveryCep(formattedCep);
      setDeliveryStreet(nextStreet);
      setDeliveryNeighborhood(nextNeighborhood);
      setDeliveryCity(nextCity);
      setDeliveryState(nextState);
      syncStructuredToDeliveryAddress({
        street: nextStreet,
        number: deliveryNumber,
        neighborhood: nextNeighborhood,
        city: nextCity,
        state: nextState,
        cep: formattedCep,
      });
    },
  });

  const applyCustomerAddressToForm = (c?: Customer | null) => {
    if (!c) return;
    const addr = formatCustomerAddress(c);
    if (addr) {
      setDeliveryAddress(addr);
    }
    if (c.zipCode) {
      const fmt = formatCep(c.zipCode);
      setDeliveryCep(fmt);
      resetCepState(fmt);
    }
    if (c.address) setDeliveryStreet(c.address);
    if (c.number) setDeliveryNumber(c.number);
    if (c.neighborhood) setDeliveryNeighborhood(c.neighborhood);
    if (c.city) setDeliveryCity(c.city);
    if (c.state) setDeliveryState(c.state.toUpperCase().slice(0, 2));
  };

  useEffect(() => {
    if (selectedCustomer) {
      if (!customerSearch) {
        setCustomerSearch(selectedCustomer.name || "");
      }
      if (!deliveryAddress.trim()) {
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

  const handleSetItemQuantity = (id: string, nextQtyRaw: number) => {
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
        const totals = computeOrderItemTotals({
          ...i,
          quantity: newQ,
          current_price: nextUnit,
          retail_price: nextUnit,
          baseUnitPrice: nextUnit,
        });
        return {
          ...i,
          quantity: newQ,
          current_price: totals.baseUnitPrice,
          retail_price: totals.baseUnitPrice,
          baseUnitPrice: totals.baseUnitPrice,
          selectedAddons: totals.selectedAddons.length > 0 ? totals.selectedAddons : i.selectedAddons,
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
      if (import.meta.env.DEV && isTempTestSession && adminToken) {
        const res = await fetch("/api/admin/dev-test-customers", {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            ...newCustomer,
            companyId: activeCompanyId,
            status: initialStatus,
            totalSpent: 0,
            ordersCount: 0,
          }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok || !payload?.success) {
          throw new Error(payload?.error || "Erro ao cadastrar cliente.");
        }
        customerId = payload.customerId;
        createdObj =
          payload.customer ||
          ({
            id: customerId!,
            name: newCustomer.name,
            contact: newCustomer.contact,
            companyId: activeCompanyId,
            status: initialStatus,
            totalSpent: 0,
            ordersCount: 0,
          } as Customer);
      } else {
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

  const finalOrderTotal = useMemo(() => {
    return Math.max(0, subtotalItems - discount + effectiveShippingCost + pickupFee);
  }, [subtotalItems, discount, effectiveShippingCost, pickupFee]);

  const totalPaidSum = useMemo(() => {
    return payments.reduce((sum, p) => sum + (p.amount || 0), 0);
  }, [payments]);

  const barterPaidSum = useMemo(() => {
    return payments
      .filter((p) => p.method === "barter" || p.method?.toLowerCase() === "permuta")
      .reduce((sum, p) => sum + (p.amount || 0), 0);
  }, [payments]);

  const cashPaidSum = useMemo(() => {
    return Math.max(0, totalPaidSum - barterPaidSum);
  }, [totalPaidSum, barterPaidSum]);

  const remainingOrderBalance = useMemo(() => {
    return Math.max(0, finalOrderTotal - totalPaidSum);
  }, [finalOrderTotal, totalPaidSum]);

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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    setFormError(null);
    setFieldErrors({});
    setPaymentError(null);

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
      const composedFromParts = composeStructuredAddress({
        street: deliveryStreet,
        number: deliveryNumber,
        neighborhood: deliveryNeighborhood,
        city: deliveryCity,
        state: deliveryState,
        cep: deliveryCep,
      });
      const addr = (deliveryAddress.trim() || composedFromParts).trim();
      if (!addr) {
        const msg = "O endereço é obrigatório para pedidos com entrega ou envio.";
        setFieldErrors({ address: msg });
        setFormError(msg);
        addressInputRef.current?.focus();
        addressInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      const segments = addr
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (segments.length < 3 || addr.length < 15) {
        const msg =
          "Endereço incompleto. Informe Rua, Número, Bairro e Cidade (ou busque pelo CEP).";
        setFieldErrors({ address: msg });
        setFormError(msg);
        addressInputRef.current?.focus();
        addressInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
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
      const subtotal = computeOrderSubtotalFromItems(items);
      const isPickup = deliveryType === "retirada";
      const resolvedShipping = isPickup ? 0 : shippingCost;
      const resolvedPickupFee = isPickup ? pickupEvaluation.fee : 0;
      const resolvedPickupHoliday = isPickup ? pickupEvaluation.holidayName || "" : "";
      const total = Math.max(0, subtotal - discount + resolvedShipping + resolvedPickupFee);

      const finalPayments = [...payments];
      const pendingAmount =
        typeof currentPaymentAmount === "number"
          ? currentPaymentAmount
          : parseFloat(currentPaymentAmount || "0");
      if (pendingAmount && pendingAmount > 0) {
        if (currentPaymentMethod === "barter" && !currentBarterDescription.trim()) {
          setPaymentError(
            "A descrição do que foi recebido é obrigatória para o pagamento em Permuta."
          );
          setIsSaving(false);
          requestAnimationFrame(() => {
            focusFirstFormError(document.getElementById("new-order-form"), "#wizard-barter-desc, [data-barter-desc]");
          });
          return;
        }
        finalPayments.push({
          id: Date.now().toString(),
          date: new Date().toISOString().split("T")[0],
          amount: pendingAmount,
          method: currentPaymentMethod,
          description:
            currentPaymentMethod === "barter"
              ? currentBarterDescription.trim()
              : undefined,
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
          : calculatedTotalPaid >= total - 0.01
          ? "paid"
          : calculatedTotalPaid > 0
          ? "partial"
          : "pending";

      const composedFromParts = composeStructuredAddress({
        street: deliveryStreet,
        number: deliveryNumber,
        neighborhood: deliveryNeighborhood,
        city: deliveryCity,
        state: deliveryState,
        cep: deliveryCep,
      });

      const orderData: Partial<Order> = {
        companyId: activeCompanyId,
        operationType,
        investmentPurpose: isInvestment
          ? investmentPurpose.trim() || "Divulgação / Parceria"
          : undefined,
        customerName: selectedCustomer?.name || customerSearch.trim() || "",
        customerCpfCnpj: selectedCustomer?.cpfCnpj || "",
        contact: selectedCustomer?.contact || "",
        deliveryType,
        address: isPickup
          ? `Retirada no ateliê - ${formatPickupDateBR(retiradaDate)} às ${retiradaTime}`
          : (deliveryAddress.trim() || composedFromParts).trim(),
        customerCep: isPickup ? "" : formatCep(deliveryCep),
        customerNumber: isPickup ? "" : deliveryNumber.trim(),
        customerNeighborhood: isPickup ? "" : deliveryNeighborhood.trim(),
        customerCity: isPickup ? "" : deliveryCity.trim(),
        customerState: isPickup ? "" : deliveryState.trim().toUpperCase(),
        status,
        marketplace: origin,
        deliveryDate: isPickup ? retiradaDate : deliveryDate,
        retiradaDate: isPickup ? retiradaDate : "",
        retiradaTime: isPickup ? retiradaTime : "",
        estimatedProductionDays: effectiveLeadTimePending ? null : effectiveLeadTimeDays,
        productionLeadTimeLabel: effectiveLeadTimeLabel,
        productionLeadTimePending: effectiveLeadTimePending,
        productionLeadTimeCustom: hasCustomLeadTime,
        pickupFee: resolvedPickupFee,
        pickupHolidayName: resolvedPickupHoliday,
        observations:
          description + (productionDate ? `\n[Previsão Produção]: ${productionDate}` : ""),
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
        shippingCost: resolvedShipping,
        discount: discount,
        payments: finalPayments,
        hasSignal: false,
        signalValue: 0,
        paymentModality: "full",
        paymentMode: "full",
        paymentMethod: primaryMethod,
        paymentStatus: calculatedPaymentStatus,
        total: total,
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
      ? "Delivery local"
      : "Envio (Correios / Transp.)";

  const pendingPaymentNumeric =
    typeof currentPaymentAmount === "number"
      ? currentPaymentAmount
      : parseFloat(currentPaymentAmount || "0");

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

      {/* Main 70 / 30 Responsive Grid */}
      <form
        id="new-order-form"
        onSubmit={handleSave}
        noValidate
        className="grid grid-cols-1 lg:grid-cols-12 items-start gap-4 w-full"
      >
        {/* Left Main Form Column (~70%) */}
        <div className="lg:col-span-8 admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col gap-4 min-w-0">
          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-[12px] bg-rose-50/95 border border-rose-200/90 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
            >
              <AlertCircle size={16} strokeWidth={1.75} className="shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {/* ==============================================================
              01 — CLIENTE
              ============================================================== */}
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-semibold text-[#1E293B] tracking-[-0.01em] whitespace-nowrap">
                01 — Cliente
              </h2>
              <span className="text-[12px] text-[#64748B]">Campos com * são obrigatórios</span>
            </div>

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
                          setCustomerSearch(c.name);
                          applyCustomerAddressToForm(c);
                          setFormError(null);
                          setFieldErrors((prev) => ({ ...prev, customer: undefined }));
                          setIsDropdownOpen(false);
                        }}
                        className="admin-btn-compact admin-wizard-dropdown-row w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-[#1E293B] truncate">
                            {c.name}
                          </p>
                          <p className="text-[12px] text-[#64748B] truncate tabular-nums">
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
                  <div className="w-8 h-8 rounded-[10px] admin-icon-orb flex items-center justify-center shrink-0">
                    <User size={16} strokeWidth={1.65} className="text-pink-600" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] font-semibold text-[#1E293B] truncate">
                        {selectedCustomer.name}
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
          </section>

          {/* ==============================================================
              02 — PRODUTOS E PERSONALIZAÇÃO
              ============================================================== */}
          <section className="pt-5 border-t border-slate-200/75 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-semibold text-[#1E293B] tracking-[-0.01em] whitespace-nowrap">
                02 — Produtos e personalização
              </h2>
              <span className="text-[12px] font-medium text-[#64748B] tabular-nums">
                {totalItemsQuantity} {totalItemsQuantity === 1 ? "item" : "itens"}
              </span>
            </div>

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

            {/* Quick Catalog Shelf */}
            {catalogQuickProducts.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                {catalogQuickProducts.map((product) => {
                  const unitPrice = Number(
                    product.current_price ?? product.retail_price ?? product.price ?? 0
                  );
                  return (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => handleAddProduct(product)}
                      className="admin-wizard-option px-3 py-2 text-left flex items-center justify-between gap-3 cursor-pointer group"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {product.image ? (
                          <img
                            src={product.image}
                            alt={product.product_name}
                            referrerPolicy="no-referrer"
                            className="w-9 h-9 rounded-[9px] object-cover border border-slate-200/75 shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-[9px] bg-slate-50 border border-slate-200/75 flex items-center justify-center shrink-0">
                            <Package size={16} strokeWidth={1.6} className="text-[#94A3B8]" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-[#1E293B] truncate">
                            {product.product_name}
                          </p>
                          <p className="text-[12px] text-[#64748B] tabular-nums">
                            {formatCurrency(unitPrice)}
                          </p>
                        </div>
                      </div>
                      <Plus
                        size={16}
                        strokeWidth={1.75}
                        className="text-[#94A3B8] group-hover:text-pink-600 shrink-0 transition-colors"
                      />
                    </button>
                  );
                })}
              </div>
            )}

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
                            <input
                              type="number"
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

                          {/* Quantity stepper */}
                          <div className="sm:col-span-2 flex items-center justify-between sm:justify-center gap-1.5">
                            <span className="text-[12px] text-[#64748B] sm:hidden">Quantidade</span>
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                aria-label={`Diminuir quantidade de ${item.product_name}`}
                                onClick={() => handleUpdateItemQuantity(item.id, -1)}
                                className="admin-btn-compact admin-wizard-icon-btn inline-flex items-center justify-center cursor-pointer"
                              >
                                <Minus size={14} strokeWidth={1.75} />
                              </button>
                              <span className="w-7 text-center text-[13px] font-semibold text-[#1E293B] tabular-nums">
                                {item.quantity}
                              </span>
                              <button
                                type="button"
                                aria-label={`Aumentar quantidade de ${item.product_name}`}
                                onClick={() => handleUpdateItemQuantity(item.id, 1)}
                                className="admin-btn-compact admin-wizard-icon-btn inline-flex items-center justify-center cursor-pointer"
                              >
                                <Plus size={14} strokeWidth={1.75} />
                              </button>
                            </div>
                          </div>

                          {/* Subtotal + remove */}
                          <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-2">
                            <span className="text-[12px] text-[#64748B] sm:hidden">Subtotal</span>
                            <div className="flex items-center gap-2">
                              <span className="text-[13px] font-semibold text-[#1E293B] tabular-nums whitespace-nowrap">
                                {formatCurrency(rowSubtotal)}
                              </span>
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

            {/* Personalização agrupada junto aos produtos */}
            <div className="pt-4 mt-1 border-t border-slate-100 flex flex-col gap-3">
              <h3 className="text-[14px] font-semibold text-[#334155]">
                Personalização dos itens
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="wizard-custom-name"
                    className="text-[13px] font-medium text-[#334155] block mb-1.5"
                  >
                    Nome para personalização
                  </label>
                  <input
                    id="wizard-custom-name"
                    type="text"
                    placeholder="Nome do aniversariante, casal, etc."
                    className="admin-wizard-field w-full px-3.5 outline-none"
                    value={customizationName}
                    onChange={(e) => setCustomizationName(e.target.value)}
                  />
                </div>

                <div>
                  <label
                    htmlFor="wizard-custom-theme"
                    className="text-[13px] font-medium text-[#334155] block mb-1.5"
                  >
                    Tema
                  </label>
                  <input
                    id="wizard-custom-theme"
                    type="text"
                    placeholder="Tema da festa ou evento"
                    className="admin-wizard-field w-full px-3.5 outline-none"
                    value={customizationTheme}
                    onChange={(e) => setCustomizationTheme(e.target.value)}
                  />
                </div>

                <div>
                  <label
                    htmlFor="wizard-custom-colors"
                    className="text-[13px] font-medium text-[#334155] block mb-1.5"
                  >
                    Cores principais
                  </label>
                  <input
                    id="wizard-custom-colors"
                    type="text"
                    placeholder="Ex: Rosa seco, dourado e branco"
                    className="admin-wizard-field w-full px-3.5 outline-none"
                    value={customizationColors}
                    onChange={(e) => setCustomizationColors(e.target.value)}
                  />
                </div>

                <div>
                  <label
                    htmlFor="wizard-custom-event-date"
                    className="text-[13px] font-medium text-[#334155] block mb-1.5"
                  >
                    Data do evento
                  </label>
                  <input
                    id="wizard-custom-event-date"
                    type="date"
                    className="admin-wizard-field w-full px-3.5 outline-none"
                    value={customizationEventDate}
                    onChange={(e) => setCustomizationEventDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="wizard-custom-art"
                    className="text-[13px] font-medium text-[#334155] block mb-1.5"
                  >
                    Texto / frase da arte
                  </label>
                  <textarea
                    id="wizard-custom-art"
                    rows={2}
                    placeholder="Frase ou texto que irá na arte..."
                    className="admin-wizard-textarea w-full px-3.5 py-2.5 outline-none resize-y"
                    value={customizationArtText}
                    onChange={(e) => setCustomizationArtText(e.target.value)}
                  />
                </div>

                <div>
                  <label
                    htmlFor="wizard-custom-notes"
                    className="text-[13px] font-medium text-[#334155] block mb-1.5"
                  >
                    Observações da personalização
                  </label>
                  <textarea
                    id="wizard-custom-notes"
                    rows={2}
                    placeholder="Detalhes de fita, acabamento, embalagem..."
                    className="admin-wizard-textarea w-full px-3.5 py-2.5 outline-none resize-y"
                    value={customizationNotes}
                    onChange={(e) => setCustomizationNotes(e.target.value)}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* ==============================================================
              03 — PRAZOS E ENTREGA
              ============================================================== */}
          <section className="pt-5 border-t border-slate-200/75 flex flex-col gap-3">
            <h2 className="text-[16px] font-semibold text-[#1E293B] tracking-[-0.01em] whitespace-nowrap">
              03 — Prazos e entrega
            </h2>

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
                    onChange={(e) => setOrderDate(e.target.value)}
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
                  className="admin-wizard-field w-full px-3.5 outline-none"
                  value={deliveryDate}
                  onChange={(e) => {
                    deliveryDateTouchedRef.current = true;
                    setDeliveryDate(e.target.value);
                  }}
                />
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className={`inline-flex items-center gap-1 font-medium ${effectiveLeadTimePending ? "text-amber-700" : "text-[#0F2C59]"}`}>
                    <Clock size={12} className="shrink-0" />
                    {effectiveLeadTimeLabel}
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[#64748B]">
                    <span>Ajuste (dias):</span>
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
                    label: "Delivery local",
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

            {/* Conditional Delivery Address with CEP autofill + Number auto-focus */}
            {deliveryType !== "retirada" && (
              <div className="pt-1 rounded-[12px] border border-slate-200/85 bg-slate-50/55 p-3.5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-4">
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
                        onChange={(e) => handleCepInputChange(e.target.value)}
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
                      Logradouro (Rua / Av.)
                    </label>
                    <input
                      id="wizard-delivery-street"
                      type="text"
                      placeholder="Rua, Avenida..."
                      value={deliveryStreet}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDeliveryStreet(val);
                        syncStructuredToDeliveryAddress({
                          street: val,
                          number: deliveryNumber,
                          neighborhood: deliveryNeighborhood,
                          city: deliveryCity,
                          state: deliveryState,
                          cep: deliveryCep,
                        });
                      }}
                      className="admin-wizard-field w-full px-3 outline-none"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="wizard-delivery-number"
                      className="text-[13px] font-medium text-[#334155] block mb-1.5"
                    >
                      Número
                    </label>
                    <input
                      id="wizard-delivery-number"
                      ref={deliveryNumberInputRef}
                      type="text"
                      placeholder="Nº"
                      value={deliveryNumber}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDeliveryNumber(val);
                        syncStructuredToDeliveryAddress({
                          street: deliveryStreet,
                          number: val,
                          neighborhood: deliveryNeighborhood,
                          city: deliveryCity,
                          state: deliveryState,
                          cep: deliveryCep,
                        });
                      }}
                      className="admin-wizard-field w-full px-3 outline-none"
                    />
                  </div>

                  <div className="sm:col-span-5">
                    <label
                      htmlFor="wizard-delivery-neighborhood"
                      className="text-[13px] font-medium text-[#334155] block mb-1.5"
                    >
                      Bairro
                    </label>
                    <input
                      id="wizard-delivery-neighborhood"
                      type="text"
                      placeholder="Bairro"
                      value={deliveryNeighborhood}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDeliveryNeighborhood(val);
                        syncStructuredToDeliveryAddress({
                          street: deliveryStreet,
                          number: deliveryNumber,
                          neighborhood: val,
                          city: deliveryCity,
                          state: deliveryState,
                          cep: deliveryCep,
                        });
                      }}
                      className="admin-wizard-field w-full px-3 outline-none"
                    />
                  </div>

                  <div className="sm:col-span-5">
                    <label
                      htmlFor="wizard-delivery-city"
                      className="text-[13px] font-medium text-[#334155] block mb-1.5"
                    >
                      Cidade
                    </label>
                    <input
                      id="wizard-delivery-city"
                      type="text"
                      placeholder="Cidade"
                      value={deliveryCity}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDeliveryCity(val);
                        syncStructuredToDeliveryAddress({
                          street: deliveryStreet,
                          number: deliveryNumber,
                          neighborhood: deliveryNeighborhood,
                          city: val,
                          state: deliveryState,
                          cep: deliveryCep,
                        });
                      }}
                      className="admin-wizard-field w-full px-3 outline-none"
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
                        const val = e.target.value.toUpperCase().slice(0, 2);
                        setDeliveryState(val);
                        syncStructuredToDeliveryAddress({
                          street: deliveryStreet,
                          number: deliveryNumber,
                          neighborhood: deliveryNeighborhood,
                          city: deliveryCity,
                          state: val,
                          cep: deliveryCep,
                        });
                      }}
                      className="admin-wizard-field w-full px-3 uppercase outline-none"
                    />
                  </div>
                </div>

                {cepLoading && (
                  <p className="text-[12px] text-[#475569] flex items-center gap-1.5">
                    <Loader2 size={13} className="animate-spin text-pink-600" /> Buscando endereço pelo CEP...
                  </p>
                )}
                {cepFeedback && !cepLoading && (
                  <p className={`text-[12px] font-medium ${cepFeedback.type === "success" ? "text-emerald-700" : "text-rose-600"}`}>
                    {cepFeedback.text}
                  </p>
                )}

                <div>
                  <label
                    htmlFor="wizard-delivery-address"
                    className="text-[13px] font-medium text-[#334155] block mb-1.5"
                  >
                    Endereço completo <span className="text-pink-600">*</span>
                  </label>
                  <div className="relative">
                    <MapPin
                      size={16}
                      strokeWidth={1.65}
                      className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
                    />
                    <input
                      id="wizard-delivery-address"
                      ref={addressInputRef}
                      type="text"
                      placeholder="Rua, Número, Bairro, Cidade"
                      value={deliveryAddress}
                      onChange={(e) => {
                        setDeliveryAddress(e.target.value);
                        setFormError(null);
                        setFieldErrors((prev) => ({ ...prev, address: undefined }));
                      }}
                      className={`admin-wizard-field w-full pl-10 pr-4 outline-none ${
                        fieldErrors.address ? "admin-wizard-field-error" : ""
                      }`}
                    />
                  </div>
                  {fieldErrors.address ? (
                    <p className="mt-1.5 text-[12px] font-medium text-rose-600 flex items-center gap-1.5">
                      <AlertCircle size={14} strokeWidth={1.75} className="shrink-0" />
                      <span>{fieldErrors.address}</span>
                    </p>
                  ) : (
                    <p className="text-[11px] text-[#64748B] mt-1">
                      Preenchido automaticamente pelo CEP ou editável livremente.
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Order Notes / Description */}
            <div className="pt-1">
              <label
                htmlFor="wizard-description"
                className="text-[13px] font-medium text-[#334155] block mb-1.5"
              >
                Descrição e observações do pedido
              </label>
              <textarea
                id="wizard-description"
                rows={2}
                placeholder="Detalhes adicionais de entrega, produção ou atendimento..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="admin-wizard-textarea w-full px-3.5 py-2.5 outline-none resize-y"
              />
            </div>
          </section>

          {/* ==============================================================
              04 — PAGAMENTO
              ============================================================== */}
          <section className="pt-5 border-t border-slate-200/75 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[16px] font-semibold text-[#1E293B] tracking-[-0.01em] whitespace-nowrap">
                04 — Pagamento
              </h2>
              <span className="text-[12px] text-[#64748B]">
                Aceita pagamentos múltiplos (ex: Pix + Permuta)
              </span>
            </div>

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
                <input
                  id="wizard-discount"
                  type="number"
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
                    <input
                      id="wizard-shipping"
                      type="number"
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

            {/* Multiple Payments Entry */}
            <div className="pt-3 border-t border-slate-100 flex flex-col gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-5">
                  <label
                    htmlFor="wizard-payment-method"
                    className="text-[13px] font-medium text-[#334155] block mb-1.5"
                  >
                    Forma de pagamento
                  </label>
                  <div className="relative">
                    <select
                      id="wizard-payment-method"
                      value={currentPaymentMethod}
                      onChange={(e) => {
                        setCurrentPaymentMethod(e.target.value);
                        setPaymentError(null);
                      }}
                      className="admin-wizard-field w-full appearance-none pl-3.5 pr-9 outline-none cursor-pointer"
                    >
                      {PAYMENT_METHODS.map((pm) => (
                        <option key={pm.value} value={pm.value}>
                          {pm.label}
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

                <div className="sm:col-span-4">
                  <label
                    htmlFor="wizard-payment-amount"
                    className="text-[13px] font-medium text-[#334155] block mb-1.5"
                  >
                    {currentPaymentMethod === "barter"
                      ? "Valor da permuta (R$)"
                      : "Valor pago (R$)"}
                  </label>
                  <input
                    id="wizard-payment-amount"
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
                    className="admin-wizard-field w-full px-3.5 tabular-nums outline-none"
                    placeholder="0,00"
                  />
                </div>

                <div className="sm:col-span-3">
                  <button
                    type="button"
                    onClick={handleAddPayment}
                    className="admin-wizard-btn-secondary w-full inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Plus size={16} strokeWidth={1.75} className="text-pink-600" />
                    <span>Adicionar</span>
                  </button>
                </div>
              </div>

              {currentPaymentMethod === "barter" && (
                <div className="rounded-[12px] bg-amber-50/75 border border-amber-200/80 p-3 space-y-1.5">
                  <label
                    htmlFor="wizard-barter-desc"
                    className="text-[13px] font-medium text-amber-900 block"
                  >
                    Descrição do que foi recebido <span className="text-pink-600">*</span>
                  </label>
                  <input
                    id="wizard-barter-desc"
                    type="text"
                    placeholder="Ex: Divulgação no Instagram, ensaio fotográfico..."
                    value={currentBarterDescription}
                    onChange={(e) => {
                      setCurrentBarterDescription(e.target.value);
                      setPaymentError(null);
                    }}
                    className="admin-wizard-field w-full px-3.5 outline-none"
                  />
                  <p className="text-[11px] text-amber-800/90">
                    Obrigatório para pagamentos em permuta.
                  </p>
                </div>
              )}

              {paymentError && (
                <p className="text-[12px] font-medium text-rose-600 flex items-center gap-1.5">
                  <AlertCircle size={14} strokeWidth={1.75} className="shrink-0" />
                  <span>{paymentError}</span>
                </p>
              )}

              {/* Registered Payments */}
              {payments.length > 0 && (
                <div className="space-y-2 pt-1">
                  <p className="text-[12px] font-medium text-[#64748B]">
                    Pagamentos registrados ({payments.length})
                  </p>
                  <div className="divide-y divide-slate-100 rounded-[12px] border border-slate-200/80 bg-white/80 overflow-hidden">
                    {payments.map((p) => {
                      const isBarter =
                        p.method === "barter" || p.method?.toLowerCase() === "permuta";
                      return (
                        <div
                          key={p.id}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex items-center gap-2.5">
                            <CreditCard
                              size={16}
                              strokeWidth={1.65}
                              className={isBarter ? "text-amber-600 shrink-0" : "text-emerald-600 shrink-0"}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span
                                  className={`text-[12px] font-medium ${
                                    isBarter ? "text-amber-800" : "text-[#1E293B]"
                                  }`}
                                >
                                  {isBarter ? "Permuta" : p.method}
                                </span>
                                <span className="text-[13px] font-semibold text-[#1E293B] tabular-nums">
                                  {formatCurrency(p.amount)}
                                </span>
                              </div>
                              {p.description && (
                                <p className="text-[12px] text-[#64748B] truncate">
                                  {p.description}
                                </p>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemovePayment(p.id)}
                            aria-label="Remover pagamento"
                            title="Remover pagamento"
                            className="admin-btn-compact admin-orders-menu-trigger inline-flex items-center justify-center text-[#94A3B8] hover:text-rose-600 cursor-pointer shrink-0"
                          >
                            <Trash2 size={15} strokeWidth={1.65} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>

        {/* ==============================================================
            05 — RESUMO DO PEDIDO (~30% Sticky Desktop / Bottom Mobile)
            ============================================================== */}
        <aside className="lg:col-span-4 lg:sticky lg:top-4 admin-wizard-summary rounded-[12px] p-3 sm:p-4 flex flex-col gap-3.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[16px] font-semibold text-[#1E293B] tracking-[-0.01em] whitespace-nowrap">
              05 — Resumo do pedido
            </h2>
          </div>

          {/* Contextual Info Recap */}
          <div className="space-y-2 text-[13px] pb-3 border-b border-slate-200/75">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#64748B]">Cliente</span>
              <span className="font-medium text-[#1E293B] truncate text-right">
                {selectedCustomer?.name || "Não selecionado"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#64748B]">Itens</span>
              <span className="font-medium text-[#1E293B] tabular-nums">
                {totalItemsQuantity} {totalItemsQuantity === 1 ? "unidade" : "unidades"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#64748B]">Entrega</span>
              <span className="font-medium text-[#1E293B] truncate text-right">
                {deliveryModeLabel}
              </span>
            </div>
            {deliveryType === "retirada" && (retiradaDate || retiradaTime) && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[#64748B]">Retirada</span>
                <span className="font-medium text-[#1E293B] tabular-nums text-right">
                  {retiradaDate ? formatPickupDateBR(retiradaDate) : "Data pendente"}
                  {retiradaTime ? ` às ${retiradaTime}` : ""}
                </span>
              </div>
            )}
            {deliveryType !== "retirada" && deliveryDate && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[#64748B]">Previsão</span>
                <span className="font-medium text-[#1E293B] tabular-nums">
                  {safeFormatISO(deliveryDate, "dd/MM/yyyy")}
                </span>
              </div>
            )}
          </div>

          {/* Real-Time Financial Breakdown */}
          <div className="space-y-2.5 text-[13px] tabular-nums">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B]">Subtotal</span>
              <span className="font-medium text-[#1E293B]">
                {formatCurrency(subtotalItems)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B]">Desconto</span>
              <span
                className={`font-medium ${
                  discount > 0 ? "text-rose-600" : "text-[#64748B]"
                }`}
              >
                {discount > 0 ? `- ${formatCurrency(discount)}` : formatCurrency(0)}
              </span>
            </div>

            {deliveryType === "retirada" ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Taxa de retirada</span>
                <span
                  className={`font-medium ${
                    pickupFee > 0 ? "text-amber-700" : "text-emerald-700"
                  }`}
                >
                  {pickupFee > 0 ? `+ ${formatCurrency(pickupFee)}` : "Grátis"}
                </span>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Frete</span>
                <span className="font-medium text-[#1E293B]">
                  {formatCurrency(effectiveShippingCost)}
                </span>
              </div>
            )}

            <div className="pt-3 border-t border-slate-200/80 flex items-baseline justify-between gap-2">
              <span className="text-[14px] font-semibold text-[#1E293B]">
                {operationType === "investment" ? "Valor comercial ref." : "Total"}
              </span>
              <span className="text-[20px] font-semibold text-[#1E293B] tracking-[-0.02em]">
                {formatCurrency(finalOrderTotal)}
              </span>
            </div>

            <div className="pt-2 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Valor pago</span>
                <span
                  className={`font-semibold ${
                    totalPaidSum > 0 ? "text-emerald-700" : "text-[#64748B]"
                  }`}
                >
                  {formatCurrency(totalPaidSum)}
                </span>
              </div>

              {barterPaidSum > 0 && (
                <p className="text-[11px] text-amber-800 text-right leading-snug">
                  Caixa: {formatCurrency(cashPaidSum)} · Permuta: {formatCurrency(barterPaidSum)}
                </p>
              )}

              {pendingPaymentNumeric > 0 && (
                <p className="text-[11px] text-[#64748B] text-right leading-snug">
                  + {formatCurrency(pendingPaymentNumeric)} preenchido será incluído ao salvar
                </p>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">
                  {operationType === "investment" ? "Saldo de referência" : "Saldo restante"}
                </span>
                <span
                  className={`font-semibold ${
                    remainingOrderBalance > 0
                      ? "text-amber-700"
                      : finalOrderTotal > 0
                      ? "text-emerald-700"
                      : "text-[#1E293B]"
                  }`}
                >
                  {formatCurrency(remainingOrderBalance)}
                </span>
              </div>
            </div>
          </div>

          {/* Live Recursive Material Analysis, Replenishment & Real Capacity */}
          {items.length > 0 && (
            <OrderMaterialSummaryPanel
              evaluation={materialEvaluation}
              variant="sidebar"
            />
          )}

          {/* Primary & Secondary Actions */}
          <div className="pt-2 border-t border-slate-200/75 flex flex-col gap-2">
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
