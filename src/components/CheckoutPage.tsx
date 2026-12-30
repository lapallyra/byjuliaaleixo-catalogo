import React, { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { 
  ChevronLeft, 
  Plus, 
  Trash2, 
  Search, 
  Package, 
  UserPlus, 
  Users, 
  ArrowRight,
  Link as LinkIcon,
  Save,
  CheckCircle2,
  AlertCircle,
  Truck,
  CreditCard,
  FileText,
  Copy,
  Clock,
  Lock,
  Upload,
  X,
  MessageCircle,
  Check,
  Loader2,
  MapPin,
  Gift,
  Calendar,
  ShieldAlert,
  ShieldCheck,
  Mail,
  KeyRound,
  RefreshCw,
  LogIn,
  QrCode
} from "lucide-react";
import { GoogleAuthProvider, signInWithPopup } from "firebase/auth";
import { auth } from "../lib/firebase";
import type { CustomerPendingLookupVerificationHints } from "../utils/pendingBalances";
import { OrderPixPaymentPanel } from "./OrderPixPaymentPanel";
import { motion, AnimatePresence } from "motion/react";
import { 
  getCheckoutOrderAuthorized, 
  getSiteSettings, 
  getGlobalSettings,
  subscribeToCustomers, 
  getProducts,
  addCustomer,
  syncCustomerFromCheckout,
  getAddons
} from "../services/firebaseService";
import {
  clearPendingIdempotencyKey,
  getOrCreatePendingIdempotencyKey,
  resolveCheckoutTokenForOrder,
  saveCheckoutToken,
} from "../utils/checkoutTokenStorage";
import {
  OrderAccessRecoveryCard,
  type RecoveredOrderAccessResult,
} from "./OrderAccessRecoveryCard";
import { OrderItemAddonsSelector } from "./OrderItemAddonsSelector";
import {
  MAX_PERSONALIZATION_IMAGE_BYTES,
  deletePersonalizationImage,
  formatPersonalizationSummaryValue,
  getOrCreatePersonalizationSessionId,
  isPrivatePersonalizationRef,
  uploadPersonalizationImage,
} from "../utils/personalizationFiles";
import { PersonalizationImagePreview } from "./shared/PersonalizationImagePreview";
import { getAdminAuthHeaders } from "../utils/adminAuthHeader";
import {
  computeOrderItemTotals,
  computeOrderSubtotalFromItems,
  getAddonChargeModeLabel,
  getLinkedAddonsForProduct,
  normalizeSelectedAddonsForItem,
} from "../utils/addons";
import { WholesaleTiersTable } from "./WholesaleTiersTable";
import { WholesalePersonalizationListEditor } from "./WholesalePersonalizationListEditor";
import {
  getProductMinPurchaseQty,
  getWholesalePersonalizationConfig,
  isWholesaleEnabledForProduct,
  normalizePersonalizationList,
  resolveProductUnitPriceForQty,
  shouldShowWholesalePersonalization,
  validateItemPersonalizationList,
} from "../utils/wholesalePricing";
import {
  formatVariationPriceHint,
  formatVariationStockBadge,
  getActiveProductVariations,
  getOptionAvailabilityForSelection,
  getVariationDisplayName,
  normalizeProductVariations,
  parseVariationSelectionMap,
  resolveVariationSelectionContext,
} from "../utils/productVariations";
import { ServiceHighlightCard } from "./ServiceHighlightCard";
import { ServicePersonalizationGroupsEditor } from "./ServicePersonalizationGroupsEditor";
import {
  formatServicePersonalizationLines,
  isServiceProduct,
  normalizeServicePersonalizationGroups,
  resolveServiceItemPricing,
  summarizeServiceGroupQuantities,
} from "../utils/serviceOrders";
import { playSuccessSound } from "../utils/audio";
import { 
  Order, 
  Customer, 
  Product, 
  CartItem, 
  CompanyId, 
  AppConfig,
  Variation,
  CheckoutAddon,
  PendingOrderBalanceItem
} from "../types";
import { useAuth } from "./AuthProvider";
import { LoadingScreen } from "./LoadingScreen";
import { buildWhatsappUrl } from "../lib/whatsapp";
import { formatCurrency } from "../lib/currencyUtils";
import { resolveOrderStatusLabelPT } from "../utils/orderDocumentUtils";
import { CheckoutProgressBar } from "./Checkout/CheckoutProgressBar";
import { PrizeRouletteModal } from "./PrizeRouletteModal";
import { getPublicAtelierImage } from "../utils/atelierImage";
import { validateCPF, validateCNPJ } from "../utils/validation";
import { fetchAddressByCep, formatCep } from "../utils/address";
import { resolvePublicOrderObservations } from "../utils/orderNotes";
import { OFFICIAL_COMPANY_ID, preserveOrDefaultCompanyId } from "../config/company";
import {
  DEFAULT_STORE_CITY,
  DEFAULT_STORE_STATE,
  LOCAL_DELIVERY_FEE,
  DEFAULT_PICKUP_DAYS,
  DEFAULT_PICKUP_HOURS,
  SURPRISE_CARD_MIN_TOTAL,
  isCityAllowedForDelivery,
  isLegacySignalOrder,
  resolveOrderPaidAmount,
  resolveOrderRemainingAmount,
  isOrderEligibleForSurpriseCards,
  getActiveSurpriseCardPrizes,
  PrizeOption,
} from "../utils/orderRules";
import {
  PICKUP_EXTRA_FEE_NOTICE,
  PICKUP_TIME_SLOTS,
  evaluatePickupDate,
  validatePickupSelection,
  getTodayBrazilISODate,
  formatPickupDateBR,
} from "../utils/pickupScheduling";
import {
  addProductionBusinessDaysISO,
  calculateOrderProductionLeadTime,
  getMinPickupDateFromLeadTime,
} from "../utils/productionLeadTime";
import { NumericInput } from "./ui/NumericInput";


interface CheckoutPageProps {
  config: AppConfig;
}

const formatPhoneInput = (value: string): string => {
  const digits = value.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
};

const formatCpfCnpjInput = (value: string): string => {
  const digits = value.replace(/\D/g, "").slice(0, 14);
  if (digits.length <= 11) {
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
    if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  if (digits.length <= 12) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
};

const extractPriceFromOption = (optionStr?: string): number => {
  if (!optionStr) return 0;
  const match = optionStr.match(/\[?\+?R\$\s*([\d.,]+)\]?/i);
  if (match && match[1]) {
    const val = parseFloat(match[1].replace(/\./g, "").replace(",", "."));
    return isNaN(val) ? 0 : val;
  }
  return 0;
};

const cleanOptionLabel = (optionStr: string): string => {
  return optionStr.replace(/\s*\[?\+?R\$\s*[\d.,]+\]?/gi, "").trim();
};

export const CheckoutPage: React.FC<CheckoutPageProps> = ({ config }) => {
  const { id: urlId, code: urlCode } = useParams();
  const navigate = useNavigate();
  const { isAdmin, firebaseUser } = useAuth();
  
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [checkoutAuthRequired, setCheckoutAuthRequired] = useState<{
    orderRef: string;
    message?: string;
  } | null>(null);
  const [checkoutReloadNonce, setCheckoutReloadNonce] = useState(0);
  const [isAdjusting, setIsAdjusting] = useState(false);
  const [adjustmentComment, setAdjustmentComment] = useState("");
  const [order, setOrder] = useState<Partial<Order> | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [step1Error, setStep1Error] = useState<string | null>(null);
  const [step1ValidationAttempted, setStep1ValidationAttempted] = useState(false);
  const [uploadingCheckoutFieldKey, setUploadingCheckoutFieldKey] = useState<string | null>(null);
  const [uploadingCheckoutProgress, setUploadingCheckoutProgress] = useState(0);
  const [step2Error, setStep2Error] = useState<string | null>(null);
  const [cepLoading, setCepLoading] = useState(false);
  const [cepFeedback, setCepFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const lastFetchedCepRef = React.useRef<string>("");
  const numberInputRef = React.useRef<HTMLInputElement | null>(null);
  const activeOrderIdRef = React.useRef<string>("");
  const activeCheckoutTokenRef = React.useRef<string>("");
  const step2ErrorRef = React.useRef<HTMLDivElement | null>(null);
  const idempotencyKeyRef = React.useRef<string>(getOrCreatePendingIdempotencyKey());
  
  const [allCustomers, setAllCustomers] = useState<Customer[]>([]);
  const [allProducts, setAllProducts] = useState<Product[]>([]);
  const [allAddons, setAllAddons] = useState<CheckoutAddon[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>("");
  const [isCreatingCustomer, setIsCreatingCustomer] = useState(false);
  const [newCustomerData, setNewCustomerData] = useState({ name: "", contact: "" });
  
  const [customerForm, setCustomerForm] = useState({
    personType: "PF" as "PF" | "PJ",
    nome: "",
    contato: "",
    cpfCnpj: "",
    email: "",
    cep: "",
    endereco: "",
    numero: "",
    complemento: "",
    bairro: "",
    cidade: "",
    estado: "",
    observacoes: "",
    entrega: "delivery"
  });

  const [brandTheme, setBrandTheme] = useState({
    primary: "#D48C8C",
    secondary: "#F0E6D2",
    logo: ""
  });

  // Step 1 Form Data
  const [items, setItems] = useState<CartItem[]>([]);
  const [discount, setDiscount] = useState(0);
  const [freight, setFreight] = useState(LOCAL_DELIVERY_FEE);
  const [observations, setObservations] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");

  // Delivery / Pickup & Surprise Cards configs
  const [configuredCity, setConfiguredCity] = useState(DEFAULT_STORE_CITY);
  const [configuredState, setConfiguredState] = useState(DEFAULT_STORE_STATE);
  const [localDeliveryFee, setLocalDeliveryFee] = useState(LOCAL_DELIVERY_FEE);
  const [pickupDays, setPickupDays] = useState<number[]>(DEFAULT_PICKUP_DAYS);
  const [pickupHours, setPickupHours] = useState<string[]>(DEFAULT_PICKUP_HOURS);
  const [occupiedPickupSlots, setOccupiedPickupSlots] = useState<string[]>([]);
  const [retiradaDate, setRetiradaDate] = useState("");
  const [retiradaTime, setRetiradaTime] = useState("");
  const [prizesPool, setPrizesPool] = useState<PrizeOption[]>([]);
  const [isSurpriseModalOpen, setIsSurpriseModalOpen] = useState(false);

  // Payment states and objects (100% full-payment policy for all new orders)
  const [paymentModality, setPaymentModality] = useState<"signal" | "full">("full");
  const [fullPaymentConditionAccepted, setFullPaymentConditionAccepted] = useState(true);
  const [isPaying, setIsPaying] = useState(false);
  const [showPixCheckoutPanel, setShowPixCheckoutPanel] = useState(false);
  const [isPaid, setIsPaid] = useState(false);
  const [paymentRedirectStatus, setPaymentRedirectStatus] = useState<"success" | "pending" | "failure" | null>(null);
  const [paymentMismatchError, setPaymentMismatchError] = useState<string | null>(null);
  const [payingError, setPayingError] = useState<string | null>(null);
  const [siteSettings, setSiteSettings] = useState<any>(null);
  const [globalSettings, setGlobalSettings] = useState<any>(null);
  const [summaryCopied, setSummaryCopied] = useState(false);

  // Pending balance identification & reinforced ownership confirmation states (in-memory only)
  const [pendingLookupStatus, setPendingLookupStatus] = useState<
    | "idle"
    | "confirmed_with_pending"
    | "confirmed_clear"
    | "ownership_verification_required"
    | "awaiting_cpf_confirmation"
    | "ambiguous_department_review"
    | "no_match"
  >("idle");
  const [pendingOrders, setPendingOrders] = useState<PendingOrderBalanceItem[]>([]);
  const [pendingTotalAmount, setPendingTotalAmount] = useState<number>(0);
  const [pendingMaskedName, setPendingMaskedName] = useState<string>("");
  const [pendingLookupLoading, setPendingLookupLoading] = useState<boolean>(false);
  const [pendingLookupMessage, setPendingLookupMessage] = useState<string>("");
  const [pendingVerificationHints, setPendingVerificationHints] =
    useState<CustomerPendingLookupVerificationHints | null>(null);
  const [ownershipVerificationToken, setOwnershipVerificationToken] = useState<string>("");
  const ownershipTokenCpfRef = React.useRef<string>("");
  const [ownershipVerifyError, setOwnershipVerifyError] = useState<string | null>(null);
  const [ownershipVerifyInfo, setOwnershipVerifyInfo] = useState<string | null>(null);
  const [challengeState, setChallengeState] = useState<{
    challengeId: string;
    pollSecret: string;
    channel: "whatsapp" | "email";
    maskedDestination: string;
    deliveryMode: string;
    message: string;
    expiresAtMs: number;
  } | null>(null);
  const [challengeCodeInput, setChallengeCodeInput] = useState<string>("");
  const [challengeSendingChannel, setChallengeSendingChannel] = useState<"whatsapp" | "email" | null>(null);
  const [challengeVerifying, setChallengeVerifying] = useState<boolean>(false);
  const [challengePolling, setChallengePolling] = useState<boolean>(false);
  const [challengeResendSeconds, setChallengeResendSeconds] = useState<number>(0);
  const [googleSignInLoading, setGoogleSignInLoading] = useState<boolean>(false);
  const [pendingBalanceSyncNotice, setPendingBalanceSyncNotice] = useState<string | null>(null);
  const lastLookupSignatureRef = React.useRef<string>("");

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [step]);

  // Keep session cart synced when editing options/quantities before order creation
  useEffect(() => {
    if (loading || order?.id || items.length === 0) return;
    try {
      const rawCart = sessionStorage.getItem("pending_checkout_cart");
      const parsed = rawCart ? JSON.parse(rawCart) : {};
      const nextPayload = Array.isArray(parsed)
        ? items
        : {
            ...(parsed && typeof parsed === "object" ? parsed : {}),
            items,
          };
      sessionStorage.setItem("pending_checkout_cart", JSON.stringify(nextPayload));
    } catch {
      // ignore storage errors
    }
  }, [items, loading, order?.id]);

  useEffect(() => {
    const queryParams = new URLSearchParams(window.location.search);
    const paymentParam =
      queryParams.get('payment_status') ||
      queryParams.get('status') ||
      queryParams.get('collection_status');
    const isNewCheckout = urlId === "new" || queryParams.get('mode') === 'new' || (!urlId && !urlCode);
    const rawOrderParam = urlCode || urlId || "";
    const resolvedUrlOrStoredToken =
      !isNewCheckout && rawOrderParam
        ? resolveCheckoutTokenForOrder(rawOrderParam, window.location.search)
        : "";
    if (resolvedUrlOrStoredToken) {
      activeCheckoutTokenRef.current = resolvedUrlOrStoredToken;
    }

    if (
      !isNewCheckout &&
      rawOrderParam &&
      activeOrderIdRef.current &&
      (rawOrderParam === activeOrderIdRef.current || rawOrderParam.toUpperCase() === activeOrderIdRef.current.toUpperCase()) &&
      !paymentParam
    ) {
      return;
    }

    const parseAddressFields = (fetched: any) => {
      const addrStr = typeof fetched.address === "string" ? fetched.address : "";
      const cepMatch = addrStr.match(/CEP\s*([\d.-]+)/i);
      const cityStateMatch = addrStr.match(/-\s*([^/-]+?)\s*\/\s*([A-Za-z]{2})(?:\s*\||$)/);
      const beforeParens = addrStr.split("(")[0].split(" - ")[0];
      const commaParts = beforeParens.split(",");
      const parsedStreet = commaParts[0]?.trim() || "";
      const parsedNumber = commaParts.slice(1).join(",").trim() || "";
      const compMatch = addrStr.match(/\(([^)]+)\)/);
      const bairroMatch = addrStr.match(/(?:\)\s*|,\s*[^-]+?)\s*-\s*([^-|]+?)\s*-\s*[^/-]+\/[A-Za-z]{2}/);

      const isPickup = fetched.deliveryType === "retirada" || fetched.deliveryType === "pickup";

      return {
        cep: isPickup ? "" : (fetched.customerCep || (cepMatch?.[1] ? formatCep(cepMatch[1]) : "")),
        endereco: isPickup ? "" : (parsedStreet && parsedStreet !== "Retirada no Madrinha" ? parsedStreet : ""),
        numero: isPickup ? "" : (fetched.customerNumber || parsedNumber || ""),
        complemento: isPickup ? "" : (fetched.customerComplement || compMatch?.[1]?.trim() || ""),
        bairro: isPickup ? "" : (fetched.customerNeighborhood || bairroMatch?.[1]?.trim() || ""),
        cidade: isPickup ? "" : (fetched.customerCity || cityStateMatch?.[1]?.trim() || ""),
        estado: isPickup ? "" : (fetched.customerState || cityStateMatch?.[2]?.trim().toUpperCase() || ""),
      };
    };

    const fetchData = async () => {
      setLoading(true);
      try {
        const [products, addons] = await Promise.all([
          getProducts(),
          getAddons().catch(() => [])
        ]);
        setAllProducts(products);
        setAllAddons(addons as CheckoutAddon[]);

        let unsubCustomers;
        if (isAdmin && firebaseUser) {
          unsubCustomers = subscribeToCustomers((customers) => {
            setAllCustomers(customers);
          });
        }

        let currentOrder: Partial<Order> | null = null;

        if (isNewCheckout) {
          activeOrderIdRef.current = "";
          activeCheckoutTokenRef.current = "";
          idempotencyKeyRef.current = getOrCreatePendingIdempotencyKey();
          setCheckoutAuthRequired(null);
          let loadedItems: CartItem[] = [];
          let loadedCompanyId: CompanyId = OFFICIAL_COMPANY_ID;
          let loadedDiscount = 0;
          let loadedCouponCode = "";
          
          try {
            const rawCart = sessionStorage.getItem('pending_checkout_cart');
            if (rawCart) {
              const parsed = JSON.parse(rawCart);
              if (Array.isArray(parsed) && parsed.length > 0) {
                loadedItems = parsed;
              } else if (parsed && typeof parsed === 'object') {
                if (Array.isArray(parsed.items) && parsed.items.length > 0) {
                  loadedItems = parsed.items;
                }
                if (parsed.coupon || parsed.couponCode || parsed.cupom) {
                  loadedCouponCode = parsed.coupon || parsed.couponCode || parsed.cupom || "";
                }
                if (typeof parsed.discount === 'number' && parsed.discount > 0) {
                  loadedDiscount = parsed.discount;
                }
              }
            }
          } catch (e) {
            console.error("Error reading pending_checkout_cart from sessionStorage:", e);
          }

          if (loadedDiscount > 0) {
            setDiscount(loadedDiscount);
          }

          const calculatedSubtotal = loadedItems.reduce((acc, item) => acc + (item.retail_price || item.current_price || 0) * (item.quantity || 1), 0);

          currentOrder = {
            id: "",
            code: "",
            status: "pending",
            items: loadedItems,
            productsTotal: calculatedSubtotal,
            total: Math.max(0, calculatedSubtotal - loadedDiscount + LOCAL_DELIVERY_FEE),
            companyId: loadedCompanyId,
            isEmergency: false,
            observations: loadedCouponCode ? `Cupom aplicado: ${loadedCouponCode}` : ""
          };
          setItems(loadedItems);
          setFreight(LOCAL_DELIVERY_FEE);
          setStep(1);
        } else {
          if (rawOrderParam) {
            const lookupResult = await getCheckoutOrderAuthorized(rawOrderParam, {
              checkoutToken: resolvedUrlOrStoredToken,
            });
            if (lookupResult.status === "auth_required") {
              setCheckoutAuthRequired({
                orderRef: rawOrderParam,
                message: lookupResult.message,
              });
              return;
            }
            if (lookupResult.status === "found") {
              setCheckoutAuthRequired(null);
              let fetched = lookupResult.order;
              // Handle redirect from Mercado Pago via real server verification
              const paymentStatusFromUrl = paymentParam;
              const mpPaymentIdParam = queryParams.get('payment_id') || queryParams.get('collection_id') || undefined;
              const hasPaymentRedirect =
                paymentStatusFromUrl === 'approved' ||
                paymentStatusFromUrl === 'success' ||
                paymentStatusFromUrl === 'pending' ||
                paymentStatusFromUrl === 'in_process' ||
                paymentStatusFromUrl === 'rejected' ||
                paymentStatusFromUrl === 'cancelled' ||
                paymentStatusFromUrl === 'failed' ||
                paymentStatusFromUrl === 'failure';

              let verifiedMpStatus = "";
              let verifyMismatchMsg = "";

              if (hasPaymentRedirect) {
                try {
                  const authHeaders = await getOptionalCustomerAuthHeaders();
                  const tokenForVerify =
                    activeCheckoutTokenRef.current ||
                    resolveCheckoutTokenForOrder(fetched.id || rawOrderParam, window.location.search);
                  const verifyRes = await fetch('/api/payment/verify-return', {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      ...authHeaders,
                      ...(tokenForVerify ? { 'X-Checkout-Token': tokenForVerify } : {}),
                    },
                    body: JSON.stringify({
                      orderId: fetched.id || rawOrderParam,
                      paymentId: mpPaymentIdParam,
                      ...(tokenForVerify ? { checkoutToken: tokenForVerify } : {}),
                    }),
                  });
                  const verifyData = await verifyRes.json().catch(() => null);
                  if (verifyRes.ok && verifyData) {
                    if (verifyData.order) {
                      fetched = verifyData.order;
                    }
                    verifiedMpStatus = String(verifyData.mpStatus || "").toLowerCase();
                    if (verifyData.amountMismatch || verifyData.error) {
                      verifyMismatchMsg = verifyData.error || "O valor confirmado divergiu do total do pedido.";
                    }
                  }
                } catch (verifyErr) {
                  console.warn("Aviso ao verificar pagamento no retorno:", verifyErr);
                }
              }

              currentOrder = fetched;
              activeOrderIdRef.current = fetched.id || rawOrderParam;
              if (resolvedUrlOrStoredToken) {
                saveCheckoutToken(
                  { orderId: fetched.id, code: fetched.code },
                  resolvedUrlOrStoredToken
                );
              }
              setItems(fetched.items || []);
              setFreight(
                fetched.deliveryType === "retirada" || (fetched.deliveryType as any) === "pickup"
                  ? 0
                  : typeof fetched.shippingCost === "number"
                    ? fetched.shippingCost
                    : LOCAL_DELIVERY_FEE
              );
              setDiscount(fetched.discount || 0);
              setObservations(fetched.observations || "");
              setDeliveryDate(fetched.deliveryDate || "");
              setRetiradaDate(fetched.retiradaDate || "");
              setRetiradaTime(fetched.retiradaTime || "");
              const restoredModality: "signal" | "full" =
                isLegacySignalOrder(fetched) && fetched.paymentStatus === "partial"
                  ? "signal"
                  : "full";
              setPaymentModality(restoredModality);
              setFullPaymentConditionAccepted(true);

              const parsedAddress = parseAddressFields(fetched);
              if (parsedAddress.cep) {
                lastFetchedCepRef.current = parsedAddress.cep.replace(/\D/g, "");
              }

              const restoredDocDigits = String(fetched.customerCpfCnpj || "").replace(/\D/g, "");
              setCustomerForm(prev => ({
                ...prev,
                personType: restoredDocDigits.length === 14 ? "PJ" : "PF",
                nome: fetched.customerName || "",
                contato: fetched.contact || "",
                cpfCnpj: fetched.customerCpfCnpj || "",
                email: fetched.customerEmail || "",
                cep: parsedAddress.cep,
                endereco: parsedAddress.endereco,
                numero: parsedAddress.numero,
                complemento: parsedAddress.complemento,
                bairro: parsedAddress.bairro,
                cidade: parsedAddress.cidade,
                estado: parsedAddress.estado,
                entrega: (fetched.deliveryType === "retirada" || (fetched.deliveryType as any) === "pickup") ? "pickup" : "delivery"
              }));

              if (
                fetched.paymentStatus !== "paid" &&
                fetched.pendingBalanceSettlementStatus !== "settled" &&
                Array.isArray(fetched.pendingBalanceOrders) &&
                fetched.pendingBalanceOrders.length > 0 &&
                Number(fetched.pendingBalanceAmount || 0) > 0
              ) {
                setPendingOrders(fetched.pendingBalanceOrders);
                setPendingTotalAmount(Number(fetched.pendingBalanceAmount));
                setPendingLookupStatus("confirmed_with_pending");
              } else {
                setPendingOrders([]);
                setPendingTotalAmount(0);
              }

              const isLegacyPartialPaid =
                isLegacySignalOrder(fetched) && fetched.paymentStatus === "partial";
              const paymentApproved =
                fetched.paymentStatus === "paid" ||
                isLegacyPartialPaid ||
                fetched.status === "paid" ||
                fetched.status === "waiting_production" ||
                fetched.status === "production" ||
                fetched.status === "delivery" ||
                fetched.status === "delivered";

              const serverReportedRejected =
                verifiedMpStatus === "rejected" ||
                verifiedMpStatus === "cancelled" ||
                verifiedMpStatus === "charged_back" ||
                String((fetched as any).mpLastPaymentStatus || "").toLowerCase() === "rejected" ||
                String((fetched as any).mpLastPaymentStatus || "").toLowerCase() === "cancelled";

              if (verifyMismatchMsg) {
                setPaymentMismatchError(verifyMismatchMsg);
              }

              if (paymentApproved) {
                setIsPaid(true);
                setPaymentRedirectStatus("success");
                if (paymentStatusFromUrl === "approved" || paymentStatusFromUrl === "success") {
                  playSuccessSound();
                  try {
                    localStorage.setItem(
                      'pending_own_purchase_notification',
                      JSON.stringify({
                        id: fetched.id || Math.random().toString(36).substring(2, 9),
                        customerName: fetched.customerName || 'Cliente',
                        productName: fetched.items?.[0]?.product_name || 'um produto especial',
                        timeAgo: 'agora mesmo',
                        companyId: preserveOrDefaultCompanyId(fetched.companyId),
                      })
                    );
                  } catch {
                    // ignore storage error
                  }
                }
              } else if (
                verifyMismatchMsg ||
                serverReportedRejected ||
                (!verifiedMpStatus &&
                  (paymentStatusFromUrl === 'rejected' ||
                    paymentStatusFromUrl === 'cancelled' ||
                    paymentStatusFromUrl === 'failed' ||
                    paymentStatusFromUrl === 'failure'))
              ) {
                setIsPaid(false);
                setPaymentRedirectStatus('failure');
              } else if (
                verifiedMpStatus === 'pending' ||
                verifiedMpStatus === 'in_process' ||
                paymentStatusFromUrl === 'pending' ||
                paymentStatusFromUrl === 'in_process' ||
                paymentStatusFromUrl === 'approved' ||
                paymentStatusFromUrl === 'success'
              ) {
                setIsPaid(false);
                setPaymentRedirectStatus('pending');
              }

              if (hasPaymentRedirect) {
                const preservedToken =
                  activeCheckoutTokenRef.current ||
                  resolveCheckoutTokenForOrder(fetched.id || rawOrderParam, window.location.search);
                navigate(
                  preservedToken
                    ? `${window.location.pathname}?t=${encodeURIComponent(preservedToken)}`
                    : window.location.pathname,
                  { replace: true }
                );
              }

              const isPickupOrder = fetched.deliveryType === "retirada" || (fetched.deliveryType as any) === "pickup";
              const hasCompletedCustomerAndDelivery = Boolean(
                fetched.customerName?.trim() &&
                fetched.contact?.trim() &&
                fetched.customerCpfCnpj?.trim() &&
                (isPickupOrder
                  ? (fetched.retiradaDate && fetched.retiradaTime)
                  : (fetched.address && (fetched.source === "admin" || fetched.customerCity)))
              );
              const isAdminPendingArt =
                (fetched.source === "admin" || (fetched.source as any) === "quote" || (fetched.source as any) === "internal") &&
                fetched.approvalStatus !== "approved";

              if (hasPaymentRedirect || paymentApproved) {
                setStep(4);
              } else if (
                (fetched.status === "waiting_payment" || fetched.status === "waiting_deposit") &&
                hasCompletedCustomerAndDelivery &&
                !isAdminPendingArt
              ) {
                setStep(3);
              } else {
                setStep(1);
              }
            } else {
              navigate("/");
            }
          }
        }

        if (currentOrder) {
          setOrder(currentOrder);
          const companyKey = preserveOrDefaultCompanyId(currentOrder.companyId);
          const [primarySettings, gSettings, slotData, prizesRes] = await Promise.all([
            getSiteSettings(OFFICIAL_COMPANY_ID),
            getGlobalSettings(),
            fetch(`/api/data/pickup-slots?companyId=${encodeURIComponent(companyKey)}`).then(r => r.json()).catch(() => null),
            fetch(`/api/data/prizes?companyId=${encodeURIComponent(companyKey)}`).then(r => r.json()).catch(() => null),
          ]);
          const settings = primarySettings || (companyKey !== OFFICIAL_COMPANY_ID ? await getSiteSettings(companyKey) : null);
          const loadedPrizes =
            prizesRes?.success && Array.isArray(prizesRes.prizes)
              ? getActiveSurpriseCardPrizes(prizesRes.prizes, companyKey)
              : [];
          setPrizesPool(loadedPrizes);
          if (isOrderEligibleForSurpriseCards(currentOrder) && loadedPrizes.length > 0) {
            setIsSurpriseModalOpen(true);
          }
          if (settings) {
            setSiteSettings(settings);
            setBrandTheme({
              primary: settings.theme_primary_color || brandTheme.primary,
              secondary: settings.theme_accent_color || brandTheme.secondary,
              logo: getPublicAtelierImage(settings) || ""
            });
          }
          if (gSettings) {
            setGlobalSettings(gSettings);
          }
          if (slotData?.success) {
            if (slotData.storeCity) setConfiguredCity(slotData.storeCity);
            if (slotData.storeState) setConfiguredState(slotData.storeState);
            if (typeof slotData.deliveryFee === "number") {
              setLocalDeliveryFee(slotData.deliveryFee);
              if (isNewCheckout) {
                setFreight(slotData.deliveryFee);
              }
            }
            if (Array.isArray(slotData.pickupDays) && slotData.pickupDays.length > 0) {
              setPickupDays(slotData.pickupDays);
            }
            if (Array.isArray(slotData.pickupHours) && slotData.pickupHours.length > 0) {
              setPickupHours(slotData.pickupHours);
            }
            if (Array.isArray(slotData.slots)) {
              setOccupiedPickupSlots(slotData.slots);
            }
          }
        }
        
        return () => unsubCustomers && unsubCustomers();
      } catch (error) {
        console.error("Error fetching data:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [urlId, urlCode, isAdmin, firebaseUser, checkoutReloadNonce]);

  const getOptionalCustomerAuthHeaders = React.useCallback(async (): Promise<Record<string, string>> => {
    if (isAdmin) {
      const adminHeaders = await getAdminAuthHeaders().catch(() => ({}));
      if (
        adminHeaders &&
        typeof adminHeaders === "object" &&
        !Array.isArray(adminHeaders) &&
        !(adminHeaders instanceof Headers)
      ) {
        const record = adminHeaders as Record<string, string>;
        if (Object.keys(record).length > 0) {
          return record;
        }
      }
    }
    const activeFirebaseUser = auth.currentUser || firebaseUser;
    if (activeFirebaseUser && typeof activeFirebaseUser.getIdToken === "function") {
      try {
        const idToken = await activeFirebaseUser.getIdToken();
        if (idToken && idToken !== "temp-dev-test-token") {
          return { Authorization: `Bearer ${idToken}` };
        }
      } catch {
        // Ignore token fetch errors for unauthenticated/guest buyers
      }
    }
    return {};
  }, [isAdmin, firebaseUser]);

  const persistOrderUpdate = async (
    orderId: string,
    updateData: Partial<Order>,
    ownershipTokenOverride?: string
  ): Promise<any> => {
    let saved = false;
    let serverOrder: any = null;
    let serverErrorMsg = "";
    const effectiveOwnershipToken = (ownershipTokenOverride ?? ownershipVerificationToken).trim();
    const effectiveCheckoutToken =
      activeCheckoutTokenRef.current ||
      resolveCheckoutTokenForOrder(orderId, window.location.search);
    try {
      const authHeaders = await getOptionalCustomerAuthHeaders();
      const response = await fetch('/api/checkout/update-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Personalization-Session': getOrCreatePersonalizationSessionId(),
          ...(effectiveCheckoutToken ? { 'X-Checkout-Token': effectiveCheckoutToken } : {}),
          ...authHeaders,
        },
        body: JSON.stringify({
          orderId,
          updateData,
          ...(effectiveCheckoutToken ? { checkoutToken: effectiveCheckoutToken } : {}),
          ...(effectiveOwnershipToken ? { ownershipVerificationToken: effectiveOwnershipToken } : {}),
        })
      });
      const result = await response.json().catch(() => null);
      if (response.ok && result?.success) {
        saved = true;
        serverOrder = result.order || null;
      } else {
        if (response.status === 403 && result?.code === "OWNERSHIP_VERIFICATION_REQUIRED") {
          setPendingLookupStatus("ownership_verification_required");
          setOwnershipVerificationToken("");
        }
        serverErrorMsg = result?.error || result?.message || "Não foi possível salvar as alterações do pedido.";
      }
    } catch (err: any) {
      serverErrorMsg =
        err?.name === "TypeError" || /fetch|network|failed to fetch/i.test(String(err?.message || ""))
          ? "Falha de conexão com o servidor. Suas alterações foram mantidas na tela — tente novamente com segurança."
          : err?.message || "Erro de conexão ao salvar o pedido.";
    }

    if (!saved) {
      throw new Error(serverErrorMsg || "Não foi possível confirmar o salvamento do pedido.");
    }
    return serverOrder;
  };

  const handleProcessedPayment = async (forceNewPreference = false) => {
    if (!order?.id || isPaying) return;

    setIsPaying(true);
    setPayingError(null);
    setPaymentMismatchError(null);
    setPendingBalanceSyncNotice(null);
    setPaymentModality("full");
    try {
      const authHeaders = await getOptionalCustomerAuthHeaders();
      const effectiveCheckoutToken =
        activeCheckoutTokenRef.current ||
        resolveCheckoutTokenForOrder(order.id, window.location.search);
      const response = await fetch('/api/payment/create-preference', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(effectiveCheckoutToken ? { 'X-Checkout-Token': effectiveCheckoutToken } : {}),
          ...authHeaders,
        },
        body: JSON.stringify({
          orderId: order.id,
          paymentPhase: 'initial',
          paymentModality: 'full',
          ...(effectiveCheckoutToken ? { checkoutToken: effectiveCheckoutToken } : {}),
          ...(ownershipVerificationToken ? { ownershipVerificationToken } : {}),
          forceNewPreference:
            forceNewPreference ||
            paymentRedirectStatus === 'failure' ||
            String((order as any)?.mpLastPaymentStatus || '').toLowerCase() === 'rejected' ||
            String((order as any)?.mpLastPaymentStatus || '').toLowerCase() === 'cancelled',
        })
      });

      const data = await response.json().catch(() => null);

      if (!response.ok || !data?.success) {
        if (response.status === 403 && data?.code === "OWNERSHIP_VERIFICATION_REQUIRED") {
          setOwnershipVerificationToken("");
          setPendingLookupStatus("ownership_verification_required");
          setStep(2);
          setStep2Error(
            data?.error ||
              "Confirme sua titularidade (pela conta autenticada vinculada ou código/link enviado ao contato cadastrado) antes de prosseguir para o pagamento."
          );
          setIsPaying(false);
          return;
        }
        throw new Error(data?.error || data?.message || "Falha ao gerar link Mercado Pago.");
      }

      if (typeof data?.pendingBalanceAmount === "number") {
        const nextOrders = Array.isArray(data.pendingBalanceOrders) ? data.pendingBalanceOrders : [];
        const nextPendingAmt = Number(data.pendingBalanceAmount || 0);
        const nextConsolidated = Number(data.consolidatedTotal ?? (total + nextPendingAmt));
        setPendingOrders(nextOrders);
        setPendingTotalAmount(nextPendingAmt);
        setPendingLookupStatus(nextPendingAmt > 0 ? "confirmed_with_pending" : "confirmed_clear");
        setOrder((prev) =>
          prev
            ? {
                ...prev,
                pendingBalanceAmount: nextPendingAmt,
                pendingBalanceOrders: nextOrders,
                consolidatedTotal: nextConsolidated,
              }
            : prev
        );

        if (data.balancesUpdated) {
          setPendingBalanceSyncNotice(
            nextPendingAmt > 0
              ? `Os valores pendentes foram atualizados em tempo real para ${formatCurrency(nextPendingAmt)} (novo total: ${formatCurrency(nextConsolidated)}). Confira o resumo abaixo e clique novamente em Realizar pagamento.`
              : `Suas pendências anteriores foram quitadas e o total foi atualizado para ${formatCurrency(nextConsolidated)}. Confira o resumo abaixo e clique novamente em Realizar pagamento.`
          );
          setIsPaying(false);
          return;
        }
      }

      const initPoint = data?.initPoint;
      if (typeof initPoint === 'string' && initPoint.startsWith('http')) {
        window.location.href = initPoint;
        return;
      }

      throw new Error("Link de pagamento (initPoint) indisponível.");
    } catch (err: any) {
      console.error(err);
      setPayingError(err.message || "Erro desconhecido no processamento.");
      setIsPaying(false);
    }
  };

  const handleSurpriseCardResult = async (_prizeNamePlaceholder?: string): Promise<string> => {
    if (!order?.id) {
      throw new Error("Pedido não localizado para sortear o brinde.");
    }
    const checkoutToken =
      activeCheckoutTokenRef.current ||
      resolveCheckoutTokenForOrder(order.id || order.code, window.location.search);
    const authHeaders = await getOptionalCustomerAuthHeaders();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...authHeaders,
      ...(checkoutToken ? { 'X-Checkout-Token': checkoutToken } : {}),
    };

    const response = await fetch('/api/checkout/play-roulette', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        orderId: order.id,
        ...(checkoutToken ? { checkoutToken } : {}),
      }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.success || !result?.roulettePrize) {
      throw new Error(result?.error || "Não foi possível sortear o Card Surpresa no servidor.");
    }
    const prizeName = String(result.roulettePrize);
    setOrder(prev => (prev ? { ...prev, roulettePrize: prizeName, roulettePlayed: true, giftInfo: prizeName, giftName: prizeName } : prev));
    return prizeName;
  };

  const resolveProductForItem = (item: CartItem): Product | undefined => {
    return allProducts.find((prod) =>
      prod.id === item.productId ||
      prod.id === item.id ||
      (item.code && prod.code === item.code) ||
      (typeof item.id === "string" && item.id.startsWith(`${prod.id}_`))
    );
  };

  const computeUpdatedItemPrice = (
    item: CartItem,
    prod: Product | undefined,
    nextVariationStr?: string,
    nextPersonalizationValues?: Record<string, string>,
    overrideQty?: number,
    nextSelectedVariationsMap?: Record<string, string>,
    overrideServiceGroups?: any[]
  ): number => {
    if (!prod) {
      return Number(item.current_price || item.retail_price || 0);
    }

    const qty = Number(overrideQty ?? item.quantity ?? 1);
    const serviceGroups = overrideServiceGroups ?? item.servicePersonalizationGroups;
    let price = 0;

    if (isServiceProduct(item, prod)) {
      const srv = resolveServiceItemPricing({
        product: prod,
        quantity: qty,
        servicePersonalizationGroups: serviceGroups,
        selectedVariations: nextSelectedVariationsMap ?? item.selectedVariations,
        selectedVariationText: nextVariationStr,
        enforceSelection: false,
      });
      price = srv.unitPrice;
    } else {
      const resolved = resolveVariationSelectionContext({
        product: prod,
        quantity: qty,
        selectedVariations: nextSelectedVariationsMap ?? item.selectedVariations,
        selectedVariationText: nextVariationStr,
        enforceSelection: false,
        enforceStock: false,
      });
      price = resolved.unitPrice;
    }

    if (nextPersonalizationValues) {
      Object.values(nextPersonalizationValues).forEach((val) => {
        price += extractPriceFromOption(val);
      });
    }

    return Math.max(0, Number(price.toFixed(2)));
  };

  const handleCepLookup = async (rawCep: string, showEmptyOrLengthError = false) => {
    const cleanCep = rawCep.replace(/\D/g, "");
    if (cleanCep.length !== 8) {
      if (showEmptyOrLengthError && cleanCep.length > 0) {
        setCepFeedback({ type: "error", text: "Digite um CEP válido com 8 dígitos." });
      }
      return;
    }

    lastFetchedCepRef.current = cleanCep;
    setCepLoading(true);
    setCepFeedback(null);

    try {
      const result = await fetchAddressByCep(cleanCep);
      if (result) {
        setCustomerForm((prev) => ({
          ...prev,
          cep: formatCep(cleanCep),
          endereco: result.address || prev.endereco,
          bairro: result.neighborhood || prev.bairro,
          cidade: result.city || prev.cidade,
          estado: (result.state || prev.estado).toUpperCase().slice(0, 2),
        }));

        if (order?.source !== "admin" && customerForm.entrega !== "pickup") {
          setFreight(localDeliveryFee);
        }

        setCepFeedback({
          type: "success",
          text: result.address
            ? "Endereço preenchido automaticamente pelo CEP."
            : "CEP localizado! Complete o nome da rua/avenida e o número.",
        });
        setStep2Error(null);
        requestAnimationFrame(() => {
          const input = numberInputRef.current;
          if (input) {
            input.focus();
            try {
              input.select();
            } catch {
              // ignore
            }
          }
        });
      } else {
        setCepFeedback({
          type: "error",
          text: "CEP não encontrado. Verifique os números ou preencha o endereço manualmente.",
        });
      }
    } catch (err) {
      console.error("Erro ao consultar CEP:", err);
      setCepFeedback({
        type: "error",
        text: "Não foi possível consultar o CEP agora. Preencha o endereço manualmente.",
      });
    } finally {
      setCepLoading(false);
    }
  };

  const isPickupSelected = customerForm.entrega === "pickup";
  const pickupEvaluation = React.useMemo(
    () => evaluatePickupDate(retiradaDate),
    [retiradaDate]
  );
  const pickupFee = isPickupSelected ? pickupEvaluation.fee : 0;
  const availablePickupHours = React.useMemo(() => {
    const valid = pickupHours.filter((h) => PICKUP_TIME_SLOTS.includes(h));
    return valid.length > 0 ? valid : PICKUP_TIME_SLOTS;
  }, [pickupHours]);

  const subtotal = computeOrderSubtotalFromItems(items);
  const totalAddonsAmount = React.useMemo(
    () =>
      items.reduce(
        (sum, item) => sum + computeOrderItemTotals(item).addonsTotal,
        0
      ),
    [items]
  );
  const productsOnlySubtotal = Math.max(0, Number((subtotal - totalAddonsAmount).toFixed(2)));
  const effectiveFreight = isPickupSelected ? 0 : (order?.source === "admin" ? freight : localDeliveryFee);
  const total = Math.max(0, subtotal - discount + effectiveFreight + pickupFee);

  const isOrderAlreadyPaid = order?.paymentStatus === "paid";
  const effectivePendingOrders: PendingOrderBalanceItem[] = React.useMemo(() => {
    if (isOrderAlreadyPaid || order?.pendingBalanceSettlementStatus === "settled") return [];
    if (pendingLookupStatus === "confirmed_with_pending") return pendingOrders;
    if (pendingLookupStatus === "idle" && Array.isArray(order?.pendingBalanceOrders)) {
      return order.pendingBalanceOrders;
    }
    return [];
  }, [isOrderAlreadyPaid, order?.pendingBalanceSettlementStatus, order?.pendingBalanceOrders, pendingLookupStatus, pendingOrders]);

  const effectivePendingAmount = React.useMemo(() => {
    if (isOrderAlreadyPaid || order?.pendingBalanceSettlementStatus === "settled") return 0;
    if (pendingLookupStatus === "confirmed_with_pending") {
      return Number(pendingTotalAmount.toFixed(2));
    }
    if (pendingLookupStatus === "idle") {
      return Number(Number(order?.pendingBalanceAmount || 0).toFixed(2));
    }
    return 0;
  }, [isOrderAlreadyPaid, order?.pendingBalanceSettlementStatus, order?.pendingBalanceAmount, pendingLookupStatus, pendingTotalAmount]);

  const effectiveConsolidatedTotal = Number((total + effectivePendingAmount).toFixed(2));

  const settledPendingOrdersList = React.useMemo(
    () => (Array.isArray(order?.settledPendingOrders) ? order.settledPendingOrders : []),
    [order?.settledPendingOrders]
  );
  const settledPendingTotalAmount = React.useMemo(
    () => Number(settledPendingOrdersList.reduce((acc, item) => acc + Number(item.settledAmount || 0), 0).toFixed(2)),
    [settledPendingOrdersList]
  );

  // Invalidate any in-memory ownership token or challenge whenever the CPF/CNPJ changes
  useEffect(() => {
    const currentCpfDigits = customerForm.cpfCnpj.replace(/\D/g, "");
    if (ownershipTokenCpfRef.current && ownershipTokenCpfRef.current !== currentCpfDigits) {
      ownershipTokenCpfRef.current = "";
      setOwnershipVerificationToken("");
      setChallengeState(null);
      setChallengeCodeInput("");
      setOwnershipVerifyError(null);
      setOwnershipVerifyInfo(null);
    }
  }, [customerForm.cpfCnpj]);

  // Cooldown countdown for resending verification code/link
  useEffect(() => {
    if (challengeResendSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setChallengeResendSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [challengeResendSeconds]);

  const runPendingBalanceLookup = React.useCallback(
    async (overrideToken?: string, force = false) => {
      if (isOrderAlreadyPaid || order?.pendingBalanceSettlementStatus === "settled") return;

      const cpfDigits = customerForm.cpfCnpj.replace(/\D/g, "");
      const phoneDigits = customerForm.contato.replace(/\D/g, "");
      const nameTrim = customerForm.nome.trim();
      const validCpfOrCnpj =
        (cpfDigits.length === 11 && validateCPF(cpfDigits)) ||
        (cpfDigits.length === 14 && validateCNPJ(cpfDigits));

      const hasEnoughInput = validCpfOrCnpj || phoneDigits.length >= 10 || nameTrim.length >= 4;
      if (!hasEnoughInput) {
        lastLookupSignatureRef.current = "";
        setPendingLookupStatus("idle");
        setPendingOrders([]);
        setPendingTotalAmount(0);
        setPendingMaskedName("");
        setPendingLookupMessage("");
        setPendingVerificationHints(null);
        return;
      }

      const effectiveToken = (overrideToken ?? ownershipVerificationToken).trim();
      const authIdentityKey = firebaseUser?.uid || firebaseUser?.email || "";
      const signature = [
        validCpfOrCnpj ? cpfDigits : "",
        phoneDigits,
        nameTrim.toLowerCase(),
        order?.id || "",
        effectiveToken ? effectiveToken.slice(0, 24) : "",
        authIdentityKey,
      ].join("|");

      if (!force && signature === lastLookupSignatureRef.current) {
        return;
      }
      lastLookupSignatureRef.current = signature;

      setPendingLookupLoading(true);
      try {
        const authHeaders = await getOptionalCustomerAuthHeaders();
        const res = await fetch("/api/checkout/check-pending-balances", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders,
          },
          body: JSON.stringify({
            cpfCnpj: validCpfOrCnpj ? customerForm.cpfCnpj.trim() : "",
            name: nameTrim,
            contact: customerForm.contato.trim(),
            currentOrderId: order?.id || "",
            currentOrderCode: order?.code || "",
            ...(effectiveToken ? { ownershipVerificationToken: effectiveToken } : {}),
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.success) {
          return;
        }

        const nextStatus = (data.status || "no_match") as typeof pendingLookupStatus;
        setPendingLookupStatus(nextStatus);
        setPendingMaskedName(typeof data.maskedCustomerName === "string" ? data.maskedCustomerName : "");
        setPendingLookupMessage(typeof data.message === "string" ? data.message : "");
        setPendingVerificationHints(data.verificationHints || null);

        if (typeof data.ownershipVerificationToken === "string" && data.ownershipVerificationToken) {
          ownershipTokenCpfRef.current = cpfDigits;
          setOwnershipVerificationToken(data.ownershipVerificationToken);
        }

        if (data.ownershipConfirmed && Array.isArray(data.pendingOrders) && Number(data.pendingTotalAmount || 0) > 0) {
          setPendingOrders(data.pendingOrders);
          setPendingTotalAmount(Number(data.pendingTotalAmount));
          setOwnershipVerifyError(null);
          setChallengeState(null);
          setChallengeCodeInput("");
        } else {
          setPendingOrders([]);
          setPendingTotalAmount(0);
          if (nextStatus !== "ownership_verification_required") {
            setOwnershipVerifyError(null);
            setChallengeState(null);
          }
        }
      } catch (err) {
        console.warn("Aviso ao consultar pendências do cliente:", err);
      } finally {
        setPendingLookupLoading(false);
      }
    },
    [
      isOrderAlreadyPaid,
      order?.pendingBalanceSettlementStatus,
      order?.id,
      order?.code,
      customerForm.cpfCnpj,
      customerForm.contato,
      customerForm.nome,
      ownershipVerificationToken,
      firebaseUser?.uid,
      firebaseUser?.email,
      getOptionalCustomerAuthHeaders,
    ]
  );

  const handleGoogleOwnershipSignIn = async () => {
    if (googleSignInLoading) return;
    setGoogleSignInLoading(true);
    setOwnershipVerifyError(null);
    setOwnershipVerifyInfo(null);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const cred = await signInWithPopup(auth, provider);
      const signedEmail = cred.user?.email || "";
      if (cred.user) {
        await cred.user.getIdToken(true);
      }
      setOwnershipVerifyInfo(
        signedEmail
          ? `Conta conectada (${signedEmail}). Validando vínculo com o cadastro...`
          : "Conta conectada. Validando vínculo com o cadastro..."
      );
      await runPendingBalanceLookup(undefined, true);
    } catch (err: any) {
      const code = String(err?.code || "");
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        setOwnershipVerifyError("Login cancelado. Você pode tentar novamente ou usar o código/link enviado ao seu contato cadastrado.");
      } else {
        setOwnershipVerifyError("Não foi possível concluir o login Google agora. Utilize o código ou link enviado ao seu contato cadastrado.");
      }
    } finally {
      setGoogleSignInLoading(false);
    }
  };

  const handleRequestOwnershipChallenge = async (channel: "whatsapp" | "email") => {
    if (challengeSendingChannel || challengeResendSeconds > 0) return;
    setChallengeSendingChannel(channel);
    setOwnershipVerifyError(null);
    setOwnershipVerifyInfo(null);
    try {
      const res = await fetch("/api/checkout/pending-ownership/request-challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cpfCnpj: customerForm.cpfCnpj.trim(),
          name: customerForm.nome.trim(),
          contact: customerForm.contato.trim(),
          channel,
          currentOrderId: order?.id || "",
          currentOrderCode: order?.code || "",
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        if (typeof data?.retryAfterSec === "number" && data.retryAfterSec > 0) {
          setChallengeResendSeconds(data.retryAfterSec);
        }
        setOwnershipVerifyError(
          data?.error || "Não foi possível enviar a verificação para o contato cadastrado."
        );
        return;
      }

      if (data.noPendingBalances) {
        await runPendingBalanceLookup(undefined, true);
        return;
      }

      const cpfDigits = customerForm.cpfCnpj.replace(/\D/g, "");
      ownershipTokenCpfRef.current = cpfDigits;
      setChallengeState({
        challengeId: String(data.challengeId || ""),
        pollSecret: String(data.pollSecret || ""),
        channel: data.channel === "email" ? "email" : "whatsapp",
        maskedDestination: String(data.maskedDestination || ""),
        deliveryMode: String(data.deliveryMode || ""),
        message: String(data.message || ""),
        expiresAtMs: Date.now() + Number(data.expiresInSeconds || 900) * 1000,
      });
      setChallengeCodeInput("");
      setChallengeResendSeconds(Number(data.resendCooldownSeconds || 45));
      setOwnershipVerifyInfo(
        data.message ||
          `Enviamos um código de 6 dígitos e um link de confirmação para ${data.maskedDestination || "seu contato cadastrado"}.`
      );
    } catch {
      setOwnershipVerifyError("Erro de conexão ao solicitar o código de verificação.");
    } finally {
      setChallengeSendingChannel(null);
    }
  };

  const handleVerifyOwnershipCode = async () => {
    if (!challengeState?.challengeId || challengeVerifying) return;
    const cleanCode = challengeCodeInput.replace(/\D/g, "").slice(0, 6);
    if (cleanCode.length !== 6) {
      setOwnershipVerifyError("Digite os 6 dígitos do código recebido.");
      return;
    }

    setChallengeVerifying(true);
    setOwnershipVerifyError(null);
    try {
      const res = await fetch("/api/checkout/pending-ownership/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId: challengeState.challengeId,
          code: cleanCode,
          cpfCnpj: customerForm.cpfCnpj.trim(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data?.ownershipVerificationToken) {
        setOwnershipVerifyError(data?.error || "Código inválido ou expirado.");
        return;
      }

      const cpfDigits = customerForm.cpfCnpj.replace(/\D/g, "");
      ownershipTokenCpfRef.current = cpfDigits;
      const token = String(data.ownershipVerificationToken);
      setOwnershipVerificationToken(token);
      setChallengeState(null);
      setChallengeCodeInput("");
      setOwnershipVerifyInfo("Titularidade confirmada com sucesso!");
      await runPendingBalanceLookup(token, true);
    } catch {
      setOwnershipVerifyError("Erro de conexão ao validar o código.");
    } finally {
      setChallengeVerifying(false);
    }
  };

  const pollOwnershipChallengeOnce = React.useCallback(
    async (silent = true) => {
      if (!challengeState?.challengeId || !challengeState?.pollSecret) return;
      if (Date.now() > challengeState.expiresAtMs) {
        setChallengeState(null);
        if (!silent) {
          setOwnershipVerifyError("O link de confirmação expirou. Solicite um novo código ou link.");
        }
        return;
      }

      if (!silent) {
        setChallengePolling(true);
        setOwnershipVerifyError(null);
      }
      try {
        const res = await fetch("/api/checkout/pending-ownership/poll", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            challengeId: challengeState.challengeId,
            pollSecret: challengeState.pollSecret,
            cpfCnpj: customerForm.cpfCnpj.trim(),
          }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success && data?.verified && data?.ownershipVerificationToken) {
          const cpfDigits = customerForm.cpfCnpj.replace(/\D/g, "");
          ownershipTokenCpfRef.current = cpfDigits;
          const token = String(data.ownershipVerificationToken);
          setOwnershipVerificationToken(token);
          setChallengeState(null);
          setChallengeCodeInput("");
          setOwnershipVerifyInfo("Titularidade confirmada pelo link com sucesso!");
          await runPendingBalanceLookup(token, true);
        } else if (!silent) {
          setOwnershipVerifyInfo(
            "Ainda aguardando o clique no link de confirmação. Assim que abrir o link recebido, sua titularidade será liberada."
          );
        }
      } catch {
        if (!silent) {
          setOwnershipVerifyError("Não foi possível consultar o status agora. Tente novamente.");
        }
      } finally {
        if (!silent) {
          setChallengePolling(false);
        }
      }
    },
    [challengeState, customerForm.cpfCnpj, runPendingBalanceLookup]
  );

  // Automatic 4-second polling while awaiting one-click link verification
  useEffect(() => {
    if (
      pendingLookupStatus !== "ownership_verification_required" ||
      !challengeState?.challengeId ||
      !challengeState?.pollSecret
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void pollOwnershipChallengeOnce(true);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [pendingLookupStatus, challengeState, pollOwnershipChallengeOnce]);

  useEffect(() => {
    if (loading || isOrderAlreadyPaid || (step !== 2 && step !== 3)) return;
    const timer = window.setTimeout(() => {
      runPendingBalanceLookup(undefined, false);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [
    loading,
    isOrderAlreadyPaid,
    step,
    customerForm.cpfCnpj,
    customerForm.contato,
    customerForm.nome,
    firebaseUser?.uid,
    firebaseUser?.email,
    runPendingBalanceLookup,
  ]);

  const todayBrazilIso = React.useMemo(() => getTodayBrazilISODate(), []);

  const orderLeadTime = React.useMemo(
    () => calculateOrderProductionLeadTime(items, allProducts),
    [items, allProducts]
  );

  const minPickupDateIso = React.useMemo(
    () => getMinPickupDateFromLeadTime(todayBrazilIso, orderLeadTime.minSchedulingDays),
    [todayBrazilIso, orderLeadTime.minSchedulingDays]
  );

  const availablePickupDates = React.useMemo(() => {
    const list: { iso: string; label: string; weekdayLabel: string; hasExtraFee: boolean; holidayName?: string }[] = [];
    const weekdayNames = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
    const base = new Date(`${minPickupDateIso}T12:00:00`);
    for (let i = 0; i <= 14 && list.length < 10; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      const iso = `${yyyy}-${mm}-${dd}`;
      const evalInfo = evaluatePickupDate(iso);
      list.push({
        iso,
        label: `${dd}/${mm}`,
        weekdayLabel: weekdayNames[d.getDay()],
        hasExtraFee: evalInfo.hasExtraFee,
        holidayName: evalInfo.holidayName,
      });
    }
    return list;
  }, [minPickupDateIso, pickupDays]);

  const atelierWhatsappSource = siteSettings?.store_contact || config?.whatsapp_number;

  const buildWhatsappOrderSummary = () => {
    const orderCode = order?.code ? `#${order.code}` : "Novo Pedido";
    const lines: string[] = [
      `Olá! Segue o resumo do meu pedido ${orderCode} na Madrinha:`,
      "",
      `*Cliente:* ${customerForm.nome || order?.customerName || "Não informado"}`,
      `*WhatsApp:* ${customerForm.contato || order?.contact || "Não informado"}`,
    ];

    if (customerForm.cpfCnpj) {
      lines.push(`*CPF/CNPJ:* ${customerForm.cpfCnpj}`);
    }

    const entregaLabel = isPickupSelected
      ? `Retirada no ateliê${retiradaDate && retiradaTime ? ` (${formatPickupDateBR(retiradaDate)} às ${retiradaTime})` : ""}`
      : `Entrega Local (${configuredCity}/${configuredState})`;
    lines.push(`*Modalidade:* ${entregaLabel}`);

    if (!isPickupSelected && (customerForm.endereco || order?.address)) {
      const fullAddr = customerForm.endereco
        ? `${customerForm.endereco}, ${customerForm.numero || "s/n"}${customerForm.complemento ? ` (${customerForm.complemento})` : ""}${customerForm.bairro ? ` - ${customerForm.bairro}` : ""} - ${customerForm.cidade || ""}${customerForm.estado ? `/${customerForm.estado}` : ""}${customerForm.cep ? ` | CEP ${customerForm.cep}` : ""}`
        : order?.address;
      lines.push(`*Endereço:* ${fullAddr}`);
    }

    lines.push("", "*Itens do Pedido:*");
    items.forEach((item, index) => {
      const unitPrice = item.current_price || item.retail_price || 0;
      lines.push(`${index + 1}. ${item.quantity}x ${item.product_name} — ${formatCurrency(unitPrice * item.quantity)}`);
      if (item.selectedVariation) {
        lines.push(`   • Opções: ${item.selectedVariation}`);
      }
      if (item.personalizationValues && Object.keys(item.personalizationValues).length > 0) {
        const prod = resolveProductForItem(item);
        Object.entries(item.personalizationValues).forEach(([key, val]) => {
          if (!val) return;
          const field = (prod?.personalizationSettings || item.personalizationSettings)?.find((s) => s.id === key);
          const label = field?.label || key;
          const formattedVal = formatPersonalizationSummaryValue(String(val), field?.type);
          lines.push(`   • ${label}: ${formattedVal}`);
        });
      }
      if (item.observations) {
        lines.push(`   • Detalhes: ${item.observations}`);
      }
      if (isServiceProduct(item, resolveProductForItem(item))) {
        formatServicePersonalizationLines(item).forEach((srvLine) => {
          lines.push(`   • ${srvLine}`);
        });
      }
    });

    const paidVal = resolveOrderPaidAmount(order);
    const remainingVal = resolveOrderRemainingAmount(order);

    lines.push("");
    lines.push(`*Subtotal Produtos:* ${formatCurrency(subtotal)}`);
    if (discount > 0) lines.push(`*Desconto:* - ${formatCurrency(discount)}`);
    if (isPickupSelected) {
      lines.push(
        `*Taxa de Retirada:* ${
          pickupFee > 0
            ? `${formatCurrency(pickupFee)} (fim de semana/feriado${pickupEvaluation.holidayName ? ` · ${pickupEvaluation.holidayName}` : ""})`
            : "Retirada Grátis (Segunda a Sexta)"
        }`
      );
    } else {
      lines.push(`*Entrega Local:* ${formatCurrency(effectiveFreight)}`);
    }
    lines.push(`*Valor da compra atual:* ${formatCurrency(total)}`);
    if (effectivePendingAmount > 0 && effectivePendingOrders.length > 0) {
      const codes = effectivePendingOrders.map((p) => `#${p.code} (${formatCurrency(p.remainingAmount)})`).join(", ");
      lines.push(`*Valor pendente de compras anteriores:* + ${formatCurrency(effectivePendingAmount)} [${codes}]`);
      lines.push(`*Valor total a pagar:* ${formatCurrency(effectiveConsolidatedTotal)}`);
    } else if (settledPendingOrdersList.length > 0 && settledPendingTotalAmount > 0) {
      const codes = settledPendingOrdersList.map((p) => `#${p.code} (${formatCurrency(p.settledAmount)})`).join(", ");
      lines.push(`*Pendências anteriores quitadas:* + ${formatCurrency(settledPendingTotalAmount)} [${codes}]`);
      lines.push(`*Total pago consolidado:* ${formatCurrency(total + settledPendingTotalAmount)}`);
    } else {
      lines.push(`*Total:* ${formatCurrency(total)}`);
    }

    const statusLabel =
      order?.paymentStatus === "paid"
        ? "Pagamento integral confirmado"
        : isLegacySignalOrder(order) && order?.paymentStatus === "partial"
          ? `Pago anteriormente (${formatCurrency(paidVal)}) · Saldo restante: ${formatCurrency(remainingVal)}`
          : paymentRedirectStatus === "pending"
            ? "Pagamento em análise"
            : paymentRedirectStatus === "failure"
              ? "Pagamento não aprovado"
              : "Aguardando pagamento";
    lines.push(`*Pagamento:* ${statusLabel}`);

    if (order?.roulettePrize || order?.giftInfo) {
      lines.push(`*Brinde Cards Surpresa:* ${order.roulettePrize || order.giftInfo}`);
    }

    if (customerForm.observacoes || observations) {
      lines.push("", `*Observações:* ${[observations, customerForm.observacoes].filter(Boolean).join(" | ")}`);
    }

    return lines.join("\n");
  };

  const getAtelierWhatsappUrl = () => {
    return buildWhatsappUrl(atelierWhatsappSource, buildWhatsappOrderSummary());
  };

  const handleAddItem = (product: Product) => {
    const minQty = getProductMinPurchaseQty(product);
    setItems(prev => {
      const existing = prev.find(i => i.id === product.id);
      if (existing) {
        const nextQty = existing.quantity + 1;
        const resolved = resolveProductUnitPriceForQty(product, nextQty);
        const nextBase = computeUpdatedItemPrice(existing, product, existing.selectedVariation, existing.personalizationValues, nextQty);
        const totals = computeOrderItemTotals({ ...existing, quantity: nextQty, baseUnitPrice: nextBase, retail_price: nextBase, current_price: nextBase });
        return prev.map(i => i.id === product.id ? {
          ...i,
          quantity: nextQty,
          baseUnitPrice: totals.baseUnitPrice,
          retail_price: totals.baseUnitPrice,
          current_price: totals.baseUnitPrice,
          addonsTotal: totals.addonsTotal,
          totalItem: totals.totalItem,
          appliedWholesaleTierLabel: resolved.tierLabel || undefined,
        } : i);
      }
      const resolved = resolveProductUnitPriceForQty(product, minQty);
      return [...prev, {
        ...product as CartItem,
        quantity: minQty,
        productId: product.id,
        baseUnitPrice: resolved.unitPrice,
        retail_price: resolved.unitPrice,
        current_price: resolved.unitPrice,
        appliedWholesaleTierLabel: resolved.tierLabel || undefined,
      }];
    });
  };

  const handleUpdateQty = (id: string, qty: number) => {
    setStep1Error(null);
    setItems(prev => prev.map(i => {
      if (i.id === id || i.productId === id) {
        const prod = resolveProductForItem(i);
        const isService = isServiceProduct(i, prod);
        const minQty = getProductMinPurchaseQty(prod || i);
        const safeQty = Math.max(minQty, Math.floor(Number.isFinite(qty) ? qty : minQty));
        const varContext = prod
          ? resolveVariationSelectionContext({
              product: prod,
              quantity: safeQty,
              selectedVariations: i.selectedVariations,
              selectedVariationText: i.selectedVariation,
              enforceSelection: false,
              enforceStock: !isService,
            })
          : null;
        const resolved = resolveProductUnitPriceForQty(prod || i, safeQty);
        const nextUnitPrice = prod
          ? computeUpdatedItemPrice(
              i,
              prod,
              i.selectedVariation,
              i.personalizationValues,
              safeQty,
              i.selectedVariations,
              i.servicePersonalizationGroups
            )
          : resolved.unitPrice;
        if (varContext && !varContext.isAvailable && varContext.unavailableReason) {
          setStep1Error(varContext.unavailableReason);
        }
        const totals = computeOrderItemTotals({
          ...i,
          quantity: safeQty,
          baseUnitPrice: nextUnitPrice,
          retail_price: nextUnitPrice,
          current_price: nextUnitPrice,
        });
        return {
          ...i,
          quantity: safeQty,
          baseUnitPrice: totals.baseUnitPrice,
          retail_price: totals.baseUnitPrice,
          current_price: totals.baseUnitPrice,
          selectedAddons: totals.selectedAddons.length > 0 ? totals.selectedAddons : i.selectedAddons,
          addonsTotal: totals.addonsTotal,
          totalItem: totals.totalItem,
          appliedWholesaleTierLabel: resolved.tierLabel || undefined,
        };
      }
      return i;
    }));
  };

  const handleRemoveItem = (id: string) => {
    setItems(prev => prev.filter(i => (i.id !== id && i.productId !== id)));
  };

  const handleSaveStep1 = async (generateLink = false) => {
    if (!isAdmin) return;
    if (!selectedCustomerId && !isCreatingCustomer) {
      setStep1Error("Selecione ou crie um cliente antes de continuar.");
      return;
    }

    setStep1Error(null);
    setSaving(true);
    try {
      let customerId = selectedCustomerId;
      let customer = allCustomers.find(c => c.id === customerId);

      if (isCreatingCustomer) {
        const newId = await addCustomer({
          name: newCustomerData.name,
          contact: newCustomerData.contact,
          companyId: OFFICIAL_COMPANY_ID,
          cpfCnpj: "",
          birthDate: "",
          address: "",
          number: "",
          neighborhood: "",
          city: "",
          state: "",
          zipCode: "",
          totalSpent: 0,
          ordersCount: 0
        });
        if (newId) customerId = newId;
      }

      const orderData: Partial<Order> = {
        ...order,
        items,
        total,
        shippingCost: effectiveFreight,
        observations,
        deliveryDate,
        customerName: customer?.name || newCustomerData.name,
        contact: customer?.contact || newCustomerData.contact,
        customerCpfCnpj: customer?.cpfCnpj || "",
        customerId: customerId || undefined,
        status: generateLink ? "waiting_payment" : "quote",
        source: "admin",
        idempotencyKey: idempotencyKeyRef.current,
      };

      let orderId = order?.id;
      if (order?.id) {
        await persistOrderUpdate(order.id, orderData);
        setOrder({ ...order, ...orderData });
      } else {
        let createdTrackingToken = "";
        let createdCheckoutToken = "";
        const adminHeaders = isAdmin ? await getAdminAuthHeaders() : {};
        const response = await fetch('/api/checkout/create-order', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Personalization-Session': getOrCreatePersonalizationSessionId(),
            ...adminHeaders,
          },
          body: JSON.stringify(orderData)
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.success || !result?.orderId) {
          throw new Error(result?.error || result?.message || "Não foi possível registrar o pedido. Tente novamente.");
        }

        orderId = result.orderId;
        createdTrackingToken = result.trackingToken || result.order?.trackingToken || "";
        createdCheckoutToken = result.checkoutToken || "";

        if (!orderId) {
          throw new Error("Não foi possível registrar o pedido. Tente novamente.");
        }

        if (createdCheckoutToken) {
          saveCheckoutToken(
            { orderId, code: result.code || orderId },
            createdCheckoutToken
          );
          activeCheckoutTokenRef.current = createdCheckoutToken;
        }

        activeOrderIdRef.current = orderId;
        setOrder({
          ...orderData,
          id: orderId,
          code: result.code || orderId,
          ...(createdTrackingToken ? { trackingToken: createdTrackingToken } : {}),
        });
        navigate(
          createdCheckoutToken
            ? `/checkout/${orderId}?t=${encodeURIComponent(createdCheckoutToken)}`
            : `/checkout/${orderId}`,
          { replace: true }
        );
      }
      
      if (generateLink) {
        setStep(2);
      }
    } catch (error: any) {
      console.error("Save error:", error);
      setStep1Error(error?.message || "Erro ao salvar orçamento. Tente novamente.");
    } finally {
      setSaving(false);
    }
  };

  const failStep2Validation = (msg: string) => {
    setStep2Error(msg);
    requestAnimationFrame(() => {
      step2ErrorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  const handleSaveStep2 = async () => {
    if (saving) return;
    setStep2Error(null);

    if (!customerForm.nome.trim() || customerForm.nome.trim().length < 2) {
      failStep2Validation(
        customerForm.personType === "PJ"
          ? "Informe a razão social para continuar."
          : "Informe seu nome completo para continuar."
      );
      return;
    }

    const phoneDigits = customerForm.contato.replace(/\D/g, "");
    if (phoneDigits.length < 10) {
      failStep2Validation("Informe um WhatsApp válido com DDD (ex: (11) 99999-9999).");
      return;
    }

    const docDigits = customerForm.cpfCnpj.replace(/[^\d]/g, "");
    const isPJ = customerForm.personType === "PJ";
    if (docDigits.length === 0) {
      failStep2Validation(
        isPJ
          ? "CNPJ é obrigatório para prosseguir como Pessoa Jurídica."
          : "CPF é obrigatório para prosseguir como Pessoa Física."
      );
      return;
    }
    if (isPJ) {
      if (docDigits.length !== 14) {
        failStep2Validation("Para Pessoa Jurídica, informe um CNPJ completo com 14 dígitos.");
        return;
      }
      if (!validateCNPJ(docDigits)) {
        failStep2Validation("CNPJ inválido. Confira os 14 dígitos informados.");
        return;
      }
    } else {
      if (docDigits.length !== 11) {
        failStep2Validation("Para Pessoa Física, informe um CPF completo com 11 dígitos.");
        return;
      }
      if (!validateCPF(docDigits)) {
        failStep2Validation("CPF inválido. Confira os 11 dígitos informados.");
        return;
      }
    }

    if (pendingLookupStatus === "ownership_verification_required") {
      failStep2Validation(
        "Confirme a titularidade do CPF/CNPJ entrando com a conta vinculada ao seu cadastro ou validando o código/link enviado ao seu contato previamente cadastrado."
      );
      return;
    }

    const isPickup = customerForm.entrega === "pickup";

    if (isPickup) {
      const allowSameHistoricalDate = Boolean(order?.id && retiradaDate && retiradaDate === order?.retiradaDate);
      const pickupValidation = validatePickupSelection(retiradaDate, retiradaTime, {
        allowPastDate: allowSameHistoricalDate,
        minPickupDate: allowSameHistoricalDate || order?.source === "admin" ? undefined : minPickupDateIso,
      });
      if (!pickupValidation.valid) {
        failStep2Validation(pickupValidation.error || "Selecione uma data e um horário entre 18h e 21h para retirada no ateliê.");
        return;
      }
      const slotKey = `${retiradaDate}_${retiradaTime}`;
      const isSameAsOwnOrder = order?.retiradaDate === retiradaDate && order?.retiradaTime === retiradaTime;
      if (!isSameAsOwnOrder && occupiedPickupSlots.includes(slotKey)) {
        failStep2Validation("Este horário já está reservado. Escolha outro horário disponível.");
        return;
      }
    } else {
      const cepDigits = customerForm.cep.replace(/\D/g, "");
      if (cepDigits.length !== 8) {
        failStep2Validation("Informe um CEP válido com 8 dígitos ou selecione Retirada no ateliê.");
        return;
      }
      if (!customerForm.endereco.trim() || !customerForm.numero.trim() || !customerForm.cidade.trim() || !customerForm.estado.trim()) {
        failStep2Validation("Preencha Rua/Endereço, Número, Cidade e Estado para entrega.");
        return;
      }
      if (order?.source !== "admin" && !isCityAllowedForDelivery(customerForm.cidade, configuredCity)) {
        failStep2Validation(`Entrega disponível somente em ${configuredCity}/${configuredState}. Para outras cidades, selecione Retirada no ateliê.`);
        return;
      }
    }

    const formattedAddress = isPickup
      ? `Retirada no ateliê - ${formatPickupDateBR(retiradaDate)} às ${retiradaTime}`
      : `${customerForm.endereco.trim()}, ${customerForm.numero.trim()}${customerForm.complemento ? ` (${customerForm.complemento.trim()})` : ""}${customerForm.bairro ? ` - ${customerForm.bairro.trim()}` : ""} - ${customerForm.cidade.trim()}/${customerForm.estado.trim().toUpperCase()} | CEP ${formatCep(customerForm.cep)}`;

    const effectiveCompanyId: CompanyId = order?.id
      ? preserveOrDefaultCompanyId(order.companyId)
      : OFFICIAL_COMPANY_ID;
    const combinedObservations = `${observations || ""}${customerForm.observacoes ? `\nOBS CLIENTE: ${customerForm.observacoes}` : ""}`.trim();
    const resolvedShippingCost = isPickup ? 0 : (order?.source === "admin" ? freight : localDeliveryFee);
    const resolvedPickupFee = isPickup ? pickupEvaluation.fee : 0;
    const resolvedPickupHolidayName = isPickup ? (pickupEvaluation.holidayName || "") : "";
    const computedDeliveryDate = !orderLeadTime.isPending && orderLeadTime.days !== null
      ? addProductionBusinessDaysISO(todayBrazilIso, orderLeadTime.days)
      : "";
    const resolvedDeliveryDate = isPickup
      ? retiradaDate
      : (order?.source === "admin" && deliveryDate ? deliveryDate : computedDeliveryDate);

    const structuredAddressFields = {
      customerCep: isPickup ? "" : formatCep(customerForm.cep),
      customerNumber: isPickup ? "" : customerForm.numero.trim(),
      customerNeighborhood: isPickup ? "" : customerForm.bairro.trim(),
      customerCity: isPickup ? configuredCity : customerForm.cidade.trim(),
      customerState: isPickup ? configuredState : customerForm.estado.trim().toUpperCase(),
      customerComplement: isPickup ? "" : customerForm.complemento.trim(),
    };

    setSaving(true);
    try {
      if (order?.id) {
        const updatedData: Partial<Order> & Record<string, any> = {
          customerName: customerForm.nome.trim(),
          contact: customerForm.contato.trim(),
          customerCpfCnpj: customerForm.cpfCnpj.trim(),
          customerEmail: customerForm.email.trim(),
          deliveryType: isPickup ? "retirada" : "delivery",
          shippingCost: resolvedShippingCost,
          pickupFee: resolvedPickupFee,
          pickupHolidayName: resolvedPickupHolidayName,
          discount: discount || 0,
          productsTotal: subtotal,
          total,
          address: formattedAddress,
          observations: combinedObservations,
          deliveryDate: resolvedDeliveryDate,
          retiradaDate: isPickup ? retiradaDate : "",
          retiradaTime: isPickup ? retiradaTime : "",
          estimatedProductionDays: orderLeadTime.days,
          productionLeadTimeLabel: orderLeadTime.label,
          productionLeadTimePending: orderLeadTime.isPending,
          items,
          status: "waiting_payment",
          ...structuredAddressFields,
        };

        const savedOrder = await persistOrderUpdate(order.id, updatedData, ownershipVerificationToken);

        if (savedOrder) {
          const srvPendingAmt = Number(savedOrder.pendingBalanceAmount || 0);
          const srvPendingList = Array.isArray(savedOrder.pendingBalanceOrders) ? savedOrder.pendingBalanceOrders : [];
          setPendingTotalAmount(srvPendingAmt);
          setPendingOrders(srvPendingList);
          setPendingLookupStatus(srvPendingAmt > 0 ? "confirmed_with_pending" : "confirmed_clear");
        }

        try {
          await syncCustomerFromCheckout(effectiveCompanyId, {
            name: customerForm.nome.trim(),
            personType: customerForm.personType,
            ...(customerForm.personType === "PJ" ? { legalName: customerForm.nome.trim() } : {}),
            contact: customerForm.contato.trim(),
            cpfCnpj: customerForm.cpfCnpj.trim(),
            email: customerForm.email.trim(),
            address: customerForm.endereco.trim(),
            city: customerForm.cidade.trim(),
            state: customerForm.estado.trim().toUpperCase(),
            zipCode: formatCep(customerForm.cep),
            number: customerForm.numero.trim(),
            neighborhood: customerForm.bairro.trim() || customerForm.complemento.trim()
          });
        } catch (syncErr) {
          console.warn("Customer sync warning:", syncErr);
        }

        activeOrderIdRef.current = order.id;
        setDeliveryDate(resolvedDeliveryDate);
        setOrder(prev => ({ ...prev, ...updatedData, ...(savedOrder || {}) }));
        setStep(3);
      } else {
        const newOrderPayload = {
          companyId: effectiveCompanyId,
          customerName: customerForm.nome.trim(),
          customerCpfCnpj: customerForm.cpfCnpj.trim(),
          contact: customerForm.contato.trim(),
          customerEmail: customerForm.email.trim(),
          items: items.map(item => {
            const prod = resolveProductForItem(item);
            const resolved = resolveProductUnitPriceForQty(prod || item, item.quantity || 1);
            const totals = computeOrderItemTotals(item);
            const normalizedList = normalizePersonalizationList(item.personalizationList);
            const isSrv = isServiceProduct(item, prod);
            const normalizedSrvGroups = isSrv
              ? normalizeServicePersonalizationGroups(item.servicePersonalizationGroups)
              : [];
            return {
              ...item,
              productId: item.productId || (typeof item.id === "string" ? item.id.split("_")[0] : item.id),
              product_name: item.product_name,
              type: prod?.type || item.type,
              ...(isSrv
                ? {
                    isCustomerSuppliedService: true,
                    customerSuppliedProductName: item.customerSuppliedProductName?.trim() || undefined,
                    customerSuppliedProductDescription:
                      item.customerSuppliedProductDescription?.trim() || undefined,
                    servicePersonalizationGroups:
                      normalizedSrvGroups.length > 0 ? normalizedSrvGroups : [],
                  }
                : {}),
              retail_price: totals.baseUnitPrice,
              current_price: totals.baseUnitPrice,
              baseUnitPrice: totals.baseUnitPrice,
              addonsTotal: totals.addonsTotal,
              totalItem: totals.totalItem,
              selectedAddons: totals.selectedAddons.length > 0 ? totals.selectedAddons : [],
              personalizationList: normalizedList,
              appliedWholesaleTierLabel: item.appliedWholesaleTierLabel || resolved.tierLabel || "",
              quantity: totals.itemQty,
              insumos: item.insumos || []
            };
          }),
          deliveryType: (isPickup ? "retirada" : "delivery") as "retirada" | "delivery",
          shippingCost: resolvedShippingCost,
          pickupFee: resolvedPickupFee,
          pickupHolidayName: resolvedPickupHolidayName,
          discount: discount || 0,
          address: formattedAddress,
          ...structuredAddressFields,
          isEmergency: order?.isEmergency || false,
          isWholesale: items.some(item => {
            const prod = resolveProductForItem(item);
            return resolveProductUnitPriceForQty(prod || item, item.quantity || 1).isWholesaleTierApplied || Boolean(item.appliedWholesaleTierLabel);
          }),
          deliveryDate: resolvedDeliveryDate,
          retiradaDate: isPickup ? retiradaDate : "",
          retiradaTime: isPickup ? retiradaTime : "",
          estimatedProductionDays: orderLeadTime.days,
          productionLeadTimeLabel: orderLeadTime.label,
          productionLeadTimePending: orderLeadTime.isPending,
          observations: combinedObservations,
          source: "catalog",
          idempotencyKey: idempotencyKeyRef.current,
          ...(ownershipVerificationToken ? { ownershipVerificationToken } : {}),
        };

        let createdOrderId = "";
        let createdCode = "";
        let createdTotal = total;
        let createdOrderFromServer: any = null;

        let createdTrackingToken = "";
        let createdCheckoutToken = "";
        const authHeaders = await getOptionalCustomerAuthHeaders();
        let response: Response;
        try {
          response = await fetch('/api/checkout/create-order', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Personalization-Session': getOrCreatePersonalizationSessionId(),
              ...authHeaders,
            },
            body: JSON.stringify(newOrderPayload)
          });
        } catch {
          throw new Error(
            "Falha de conexão ao registrar seu pedido. Você pode tentar novamente com segurança — não será criado pedido duplicado."
          );
        }
        const result = await response.json().catch(() => null);
        if (response.ok && result?.success && result?.orderId) {
          createdOrderId = result.orderId;
          createdCode = result.code || createdOrderId;
          createdTrackingToken = result.trackingToken || result.order?.trackingToken || "";
          createdCheckoutToken = result.checkoutToken || "";
          createdTotal = typeof result.total === "number" ? result.total : total;
          createdOrderFromServer = result.order || null;
          const srvPendingAmt = Number(result.pendingBalanceAmount ?? result.order?.pendingBalanceAmount ?? 0);
          const srvPendingList = Array.isArray(result.pendingBalanceOrders)
            ? result.pendingBalanceOrders
            : Array.isArray(result.order?.pendingBalanceOrders)
              ? result.order.pendingBalanceOrders
              : [];
          setPendingTotalAmount(srvPendingAmt);
          setPendingOrders(srvPendingList);
          setPendingLookupStatus(srvPendingAmt > 0 ? "confirmed_with_pending" : "confirmed_clear");
        } else {
          if (response.status === 403 && result?.code === "OWNERSHIP_VERIFICATION_REQUIRED") {
            setOwnershipVerificationToken("");
            setPendingLookupStatus("ownership_verification_required");
          }
          throw new Error(
            result?.error || result?.message || "Não foi possível registrar seu pedido. Tente novamente."
          );
        }

        if (!createdOrderId) {
          throw new Error("Não foi possível registrar seu pedido. Tente novamente.");
        }

        if (createdCheckoutToken) {
          saveCheckoutToken(
            { orderId: createdOrderId, code: createdCode },
            createdCheckoutToken
          );
          activeCheckoutTokenRef.current = createdCheckoutToken;
        }

        const createdOrderState: Partial<Order> & Record<string, any> = {
          ...order,
          ...(createdOrderFromServer || {}),
          id: createdOrderId,
          code: createdCode,
          ...(createdTrackingToken ? { trackingToken: createdTrackingToken } : {}),
          companyId: effectiveCompanyId,
          customerName: customerForm.nome.trim(),
          contact: customerForm.contato.trim(),
          customerCpfCnpj: customerForm.cpfCnpj.trim(),
          customerEmail: customerForm.email.trim(),
          address: formattedAddress,
          ...structuredAddressFields,
          deliveryType: isPickup ? "retirada" : "delivery",
          shippingCost: resolvedShippingCost,
          pickupFee: resolvedPickupFee,
          pickupHolidayName: resolvedPickupHolidayName,
          discount: discount || 0,
          productsTotal: subtotal,
          total: createdTotal,
          status: "waiting_payment",
          items,
          observations: combinedObservations,
          deliveryDate: resolvedDeliveryDate,
          retiradaDate: isPickup ? retiradaDate : "",
          retiradaTime: isPickup ? retiradaTime : "",
        };

        activeOrderIdRef.current = createdOrderId;
        setDeliveryDate(resolvedDeliveryDate);
        setOrder(createdOrderState);

        try {
          await syncCustomerFromCheckout(effectiveCompanyId, {
            name: customerForm.nome.trim(),
            personType: customerForm.personType,
            ...(customerForm.personType === "PJ" ? { legalName: customerForm.nome.trim() } : {}),
            contact: customerForm.contato.trim(),
            cpfCnpj: customerForm.cpfCnpj.trim(),
            email: customerForm.email.trim(),
            address: customerForm.endereco.trim(),
            city: customerForm.cidade.trim(),
            state: customerForm.estado.trim().toUpperCase(),
            zipCode: formatCep(customerForm.cep),
            number: customerForm.numero.trim(),
            neighborhood: customerForm.bairro.trim() || customerForm.complemento.trim()
          });
        } catch (syncErr) {
          console.warn("Erro ao sincronizar cliente:", syncErr);
        }

        try {
          sessionStorage.removeItem('pending_checkout_cart');
        } catch {}
        clearPendingIdempotencyKey();

        navigate(
          createdCheckoutToken
            ? `/checkout/${createdOrderId}?t=${encodeURIComponent(createdCheckoutToken)}`
            : `/checkout/${createdOrderId}`,
          { replace: true }
        );
        setStep(3);
      }
    } catch (error: any) {
      console.error("Save step 2 error:", error);
      failStep2Validation(error?.message || "Não foi possível salvar os dados do pedido. Tente novamente.");
    } finally {
      setSaving(false);
    }
  };

  const renderProductList = (readonly = false) => (
    <section className="bg-white rounded-3xl p-5 sm:p-7 border border-[#D4AF37]/25 shadow-sm">
      <h2 className="whitespace-nowrap text-[clamp(0.9rem,2vw,1.05rem)] font-bold text-[#0F2C59] mb-6 flex items-center gap-2.5">
        <Package size={16} className="text-[#A88334]" /> Produtos do Pedido
      </h2>

      <div className="space-y-4 mb-8">
        <div className="grid grid-cols-4 px-6 text-[9px] font-black text-slate-400 uppercase tracking-widest">
          <div className="col-span-2">Produto</div>
          <div className="text-center">Quantidade</div>
          <div className="text-right">Valor Unit.</div>
        </div>

        <AnimatePresence mode="popLayout">
          {items.map((item) => (
            <motion.div 
              layout
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, scale: 0.9 }}
              key={item.id} 
              className="group flex flex-col md:grid md:grid-cols-4 items-center gap-4 p-4 bg-slate-50/50 rounded-[1.5rem] border border-lilac/5 hover:border-lilac/20 transition-all"
            >
              <div className="col-span-2 flex items-center gap-4 w-full">
                <div className="w-12 h-12 rounded-xl bg-white border border-lilac/10 overflow-hidden shrink-0">
                  <img src={item.image} alt={item.product_name} className="w-full h-full object-cover" />
                </div>
                <div>
                  <p className="text-sm font-black text-slate-900 uppercase tracking-tight line-clamp-1">{item.product_name}</p>
                  <p className="text-[10px] font-bold text-lilac">#{item.code}</p>
                </div>
              </div>
              
              <div className="flex items-center justify-center gap-3 w-full md:w-auto">
                {!readonly && (
                  <button 
                    onClick={() => handleUpdateQty(item.id, item.quantity - 1)}
                    className="w-8 h-8 rounded-lg bg-white border border-lilac/10 flex items-center justify-center text-slate-400 hover:text-lilac transition-colors"
                  >-</button>
                )}
                <span className="text-sm font-black w-8 text-center">{item.quantity}</span>
                {!readonly && (
                  <button 
                    onClick={() => handleUpdateQty(item.id, item.quantity + 1)}
                    className="w-8 h-8 rounded-lg bg-white border border-lilac/10 flex items-center justify-center text-slate-400 hover:text-lilac transition-colors"
                  >+</button>
                )}
              </div>

              <div className="flex items-center justify-between md:justify-end gap-6 w-full md:w-auto">
                <p className="text-sm font-bold text-[#0F2C59] tabular-nums">{formatCurrency(item.current_price || item.retail_price || 0)}</p>
                {!readonly && (
                  <button 
                    onClick={() => handleRemoveItem(item.id)}
                    className="p-2 text-[#A88334]/70 hover:text-[#0F2C59] transition-colors opacity-0 group-hover:opacity-100"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>

        {items.length === 0 && (
          <div className="py-12 flex flex-col items-center justify-center gap-4 border-2 border-dashed border-lilac/10 rounded-[2rem] bg-slate-50/50">
            <div className="p-4 rounded-full bg-white shadow-sm">
              <AlertCircle className="text-lilac/40" size={32} />
            </div>
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest italic">Nenhum produto adicionado</p>
          </div>
        )}
      </div>

      {!readonly && (
        <div className="relative group">
          <Search className="absolute left-6 top-1/2 -translate-y-1/2 text-slate-300 group-hover:text-lilac transition-colors" size={18} />
          <input 
            type="text" 
            placeholder="Adicionar produto por nome ou código..."
            className="w-full pl-16 pr-6 py-5 bg-[#FAF9F6] border border-lilac/10 rounded-2xl text-sm font-bold focus:border-lilac outline-none transition-all"
          />
          <div className="mt-4 grid grid-cols-2 lg:grid-cols-3 gap-4 max-h-60 overflow-y-auto pr-2 custom-scrollbar">
            {allProducts.slice(0, 6).map(p => (
              <button
                key={p.id}
                onClick={() => handleAddItem(p)}
                className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-transparent hover:border-lilac/20 hover:bg-white transition-all text-left"
              >
                <img src={p.image} className="w-10 h-10 rounded-lg object-cover" />
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase text-slate-900 truncate">{p.product_name}</p>
                  <p className="text-[9px] font-bold text-lilac">{formatCurrency(p.current_price)}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );

  const renderFinancialSummary = (readonly = false) => (
    <section className="bg-white rounded-3xl p-5 sm:p-7 border border-[#D4AF37]/25 shadow-sm xl:sticky xl:top-6">
      <h2 className="whitespace-nowrap text-[clamp(0.9rem,2vw,1.05rem)] font-bold text-[#0F2C59] mb-6 flex items-center gap-2.5">
        <FileText size={16} className="text-[#A88334]" /> Resumo da Compra
      </h2>

      <div className="space-y-6">
        {!readonly ? (
          <div className="space-y-4 pb-8 border-b border-gray-50">
            <div className="space-y-2">
              <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Desconto (R$)</label>
              <NumericInput 
                value={discount === 0 ? "" : discount}
                onChange={(e) => setDiscount(Number(e.target.value))}
                className="w-full bg-[#FAF9F6] border border-lilac/10 rounded-2xl px-6 py-4 text-sm font-bold focus:border-lilac outline-none"
              />
            </div>
            <div className="space-y-2">
              <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Frete (R$)</label>
              <NumericInput 
                value={freight === 0 ? "" : freight}
                onChange={(e) => setFreight(Number(e.target.value))}
                className="w-full bg-[#FAF9F6] border border-lilac/10 rounded-2xl px-6 py-4 text-sm font-bold focus:border-lilac outline-none"
              />
            </div>
            <div className="space-y-2">
              <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Previsão de Entrega</label>
              <input 
                type="date"
                value={deliveryDate}
                onChange={(e) => setDeliveryDate(e.target.value)}
                className="w-full bg-[#FAF9F6] border border-lilac/10 rounded-2xl px-6 py-4 text-sm font-bold focus:border-lilac outline-none"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-3 pb-6 border-b border-gray-50">
             <div className="flex justify-between text-[9px] font-black text-slate-400 uppercase tracking-widest">
              <span>Status</span>
              <span className="text-lilac uppercase">{resolveOrderStatusLabelPT(order?.status)}</span>
            </div>
            <div className="flex justify-between text-[9px] font-black text-slate-400 uppercase tracking-widest">
              <span>{isPickupSelected ? "Retirada Agendada" : "Entrega Prevista"}</span>
              <span className="text-slate-700 tabular-nums">
                {isPickupSelected
                  ? (retiradaDate && retiradaTime ? `${formatPickupDateBR(retiradaDate)} às ${retiradaTime}` : "A definir")
                  : (deliveryDate ? formatPickupDateBR(deliveryDate) : (orderLeadTime.isPending ? "A confirmar" : "Após pagamento"))}
              </span>
            </div>
            <div className="flex justify-between items-center gap-2 text-[9px] font-black text-slate-400 uppercase tracking-widest">
              <span>Prazo de Produção</span>
              <span className={`tabular-nums text-right ${orderLeadTime.isPending ? "text-amber-700" : "text-[#0F2C59]"}`}>
                {orderLeadTime.label}
              </span>
            </div>
          </div>
        )}

        <div className="space-y-4 pt-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">Subtotal</label>
              <div className="text-[14px] font-black text-slate-900">
                {formatCurrency(subtotal)}
              </div>
            </div>
            {discount > 0 && (
              <div className="space-y-1">
                <label className="text-[10px] font-black text-[#A88334] uppercase tracking-widest leading-none">Desconto</label>
                <div className="text-[14px] font-black text-[#0F2C59]">
                  - {formatCurrency(discount)}
                </div>
              </div>
            )}
            {effectiveFreight > 0 && (
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">Frete</label>
                <div className="text-[14px] font-black text-slate-900">
                  + {formatCurrency(effectiveFreight)}
                </div>
              </div>
            )}
            {isPickupSelected && (
              <div className="space-y-1">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">
                  {pickupFee > 0 ? "Taxa de Retirada" : "Retirada"}
                </label>
                <div className={`text-[14px] font-black ${pickupFee > 0 ? "text-amber-700" : "text-emerald-700"}`}>
                  {pickupFee > 0 ? `+ ${formatCurrency(pickupFee)}` : "Grátis"}
                </div>
              </div>
            )}
          </div>
          
          <div className="pt-6 border-t border-lilac/10 space-y-2.5">
            {effectivePendingAmount > 0 ? (
              <>
                <div className="flex items-center justify-between text-xs text-[#1B2537]/80">
                  <span className="font-semibold">Valor da compra atual</span>
                  <span className="font-bold text-[#0F2C59] tabular-nums">
                    {formatCurrency(total)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-[#D90429] bg-[#FFF5F6] border border-[#FF1E38]/60 rounded-xl px-3 py-2">
                  <span className="font-bold">Valor pendente anterior</span>
                  <span className="font-black tabular-nums">
                    + {formatCurrency(effectivePendingAmount)}
                  </span>
                </div>
                <div className="pt-1">
                  <label className="text-[10px] font-black text-[#0F2C59] uppercase tracking-widest leading-none">
                    Valor Total a Pagar
                  </label>
                  <div className="text-3xl font-black text-[#0F2C59] tracking-tighter mt-1 tabular-nums">
                    {formatCurrency(effectiveConsolidatedTotal)}
                  </div>
                </div>
              </>
            ) : (
              <>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">
                  Valor Total a Pagar
                </label>
                <div className="text-3xl font-black text-slate-900 tracking-tighter mt-1 tabular-nums">
                  {formatCurrency(total)}
                </div>
              </>
            )}
            {isLegacySignalOrder(order) && order?.paymentStatus === "partial" && resolveOrderRemainingAmount(order) > 0 && (
              <div className="mt-4 p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#D4AF37]/25 space-y-1.5 text-xs">
                <div className="flex justify-between font-bold text-[#0F2C59]">
                  <span>Pago anteriormente (pedido legado)</span>
                  <span className="tabular-nums">{formatCurrency(resolveOrderPaidAmount(order))}</span>
                </div>
                <div className="flex justify-between text-[#1B2537]/75">
                  <span>Saldo restante</span>
                  <span className="tabular-nums">{formatCurrency(resolveOrderRemainingAmount(order))}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {step === 1 && isAdmin && urlId === "new" && (
          <div className="flex flex-col gap-3 pt-6">
            <button 
              onClick={() => handleSaveStep1(false)}
              disabled={saving}
              className="w-full py-4 rounded-xl bg-white border border-[#D4AF37]/40 text-[#0F2C59] font-bold text-xs uppercase tracking-wider hover:bg-[#FAF8F5] transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <Save size={16} /> {saving ? "Salvando..." : "Salvar Rascunho"}
            </button>
            <button 
              onClick={() => handleSaveStep1(true)}
              disabled={saving}
              className="w-full py-4 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] text-white font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-3 shadow-md cursor-pointer"
            >
              <LinkIcon size={16} /> {saving ? "Processando..." : "Gerar Link de Pagamento"}
            </button>
          </div>
        )}
      </div>
    </section>
  );

  if (loading) {
    return <LoadingScreen />;
  }

  if (checkoutAuthRequired) {
    return (
      <OrderAccessRecoveryCard
        scope="checkout"
        initialOrderRef={checkoutAuthRequired.orderRef}
        subtitle={checkoutAuthRequired.message}
        onBack={() => navigate("/")}
        onRecovered={(recovered: RecoveredOrderAccessResult) => {
          if (recovered.checkoutToken) {
            saveCheckoutToken(
              { orderId: recovered.orderId, code: recovered.code },
              recovered.checkoutToken
            );
            activeCheckoutTokenRef.current = recovered.checkoutToken;
          }
          const targetPath =
            recovered.checkoutPath ||
            (recovered.checkoutToken
              ? `/checkout/${encodeURIComponent(recovered.orderId || checkoutAuthRequired.orderRef)}?t=${encodeURIComponent(recovered.checkoutToken)}`
              : `/checkout/${encodeURIComponent(recovered.orderId || checkoutAuthRequired.orderRef)}`);
          setCheckoutAuthRequired(null);
          activeOrderIdRef.current = "";
          navigate(targetPath, { replace: true });
          setCheckoutReloadNonce((n) => n + 1);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#1B2537] pb-16">
      <header className="bg-white border-b border-[#D4AF37]/20">
        <div className="w-full px-2 sm:px-3 h-14 sm:h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigate(-1)}
              aria-label="Voltar"
              className="min-w-[40px] min-h-[40px] rounded-xl hover:bg-[#F3ECDF] text-[#0F2C59] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              <ChevronLeft size={20} />
            </button>
            <div className="flex items-center gap-2.5 min-w-0">
              {brandTheme.logo ? (
                <img src={brandTheme.logo} alt="Logo da Madrinha" className="h-9 w-9 object-contain rounded-lg shrink-0" />
              ) : (
                <div className="h-9 w-9 rounded-lg bg-[#F3ECDF] border border-[#D4AF37]/30 flex items-center justify-center text-[#0F2C59] shrink-0">
                  <Package size={18} />
                </div>
              )}
              <h1 className="whitespace-nowrap truncate text-[clamp(0.95rem,2.2vw,1.25rem)] font-bold text-[#0F2C59] tracking-tight">
                Checkout {order?.code ? `#${order.code}` : "do Pedido"}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F2C59]/80 whitespace-nowrap shrink-0">
            <Lock size={14} className="text-[#A88334]" />
            <span className="hidden sm:inline">Finalização Segura</span>
            <span className="sm:hidden">Seguro</span>
          </div>
        </div>
      </header>

      <CheckoutProgressBar
        currentStep={step}
        onSelectStep={(targetStep) => {
          if (targetStep < step) {
            setStep(targetStep);
          }
        }}
        isCompletedOrder={isPaid || paymentRedirectStatus === "success"}
      />

      <main className="w-full px-2 sm:px-3 py-4 sm:py-6">
        {step === 1 && (
          urlId === "new" && isAdmin ? (
            // Original Admin new order creation panel
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              <div className="xl:col-span-2 space-y-6">
                <section className="bg-white rounded-3xl p-5 sm:p-8 border border-[#D4AF37]/20 shadow-sm">
                  <div className="flex items-center justify-between mb-8">
                    <h2 className="text-xs font-black text-slate-900 uppercase tracking-[0.2em] flex items-center gap-3">
                      <Users size={16} className="text-lilac" /> 1. Cliente
                    </h2>
                    <button 
                      onClick={() => setIsCreatingCustomer(!isCreatingCustomer)}
                      className={`text-[9px] font-black uppercase tracking-widest px-4 py-2 rounded-xl transition-all ${
                        isCreatingCustomer ? "bg-[#FAF8F5] text-[#A88334] border border-[#D4AF37]/30" : "bg-[#FAF8F5] text-[#0F2C59] hover:bg-[#D4AF37]/15"
                      }`}
                    >
                      {isCreatingCustomer ? "Cancelar" : "+ Novo Cliente"}
                    </button>
                  </div>

                  {isCreatingCustomer ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Nome Completo</label>
                        <input 
                          type="text" 
                          placeholder="Nome do cliente"
                          className="w-full bg-[#FAF9F6] border border-lilac/10 rounded-2xl px-6 py-4 text-sm font-bold focus:border-lilac outline-none transition-all"
                          value={newCustomerData.name}
                          onChange={(e) => setNewCustomerData({ ...newCustomerData, name: e.target.value })}
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">WhatsApp</label>
                        <input 
                          type="text" 
                          placeholder="(00) 0 0000-0000"
                          className="w-full bg-[#FAF9F6] border border-lilac/10 rounded-2xl px-6 py-4 text-sm font-bold focus:border-lilac outline-none transition-all"
                          value={newCustomerData.contact}
                          onChange={(e) => setNewCustomerData({ ...newCustomerData, contact: e.target.value })}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="relative">
                      <Search className="absolute left-6 top-1/2 -translate-y-1/2 text-slate-300" size={18} />
                      <select
                        className="w-full pl-16 pr-6 py-5 bg-[#FAF9F6] border border-lilac/10 rounded-[1.5rem] text-sm font-bold appearance-none focus:border-lilac outline-none transition-all cursor-pointer"
                        value={selectedCustomerId}
                        onChange={(e) => setSelectedCustomerId(e.target.value)}
                      >
                        <option value="">Buscar cliente na lista...</option>
                        {allCustomers.map(c => (
                          <option key={c.id} value={c.id}>{c.name} - {c.contact}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </section>
                {renderProductList(false)}
              </div>
              <div className="space-y-8">
                {renderFinancialSummary(false)}
              </div>
            </div>
          ) : (
            // Existing order or storefront checkout: Resumo da Compra / Personalização & Opções do Produto
            (() => {
              // Requirement 3: Admin created order has "Approved / Adjustments" flow
              if (order?.source === "admin" || (order?.source as any) === "quote" || (order?.source as any) === "internal") {
                return (
                  <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 sm:gap-6">
                    <div className="xl:col-span-2 bg-white rounded-3xl border border-[#D4AF37]/25 p-5 sm:p-8 space-y-6 shadow-sm">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D4AF37]/20 pb-5">
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-widest text-[#A88334] mb-1">
                            Etapa 1 · Resumo da Compra e Personalização
                          </p>
                          <h2 className="whitespace-nowrap text-[clamp(1rem,2.4vw,1.4rem)] font-bold text-[#0F2C59] tracking-tight">
                            Aprovação de Arte e Personalização
                          </h2>
                        </div>
                      <div className={`px-4 py-2 rounded-full text-[10px] font-black uppercase tracking-widest ${
                        order?.approvalStatus === 'approved' 
                          ? 'bg-emerald-50 text-emerald-600' 
                          : order?.approvalStatus === 'adjustments_requested'
                            ? 'bg-amber-50 text-amber-600'
                            : 'bg-blue-50 text-blue-600'
                      }`}>
                        {order?.approvalStatus === 'approved' 
                          ? 'Aprovada' 
                          : order?.approvalStatus === 'adjustments_requested'
                            ? 'Ajustes Solicitados'
                            : 'Pendente de Aprovação'}
                      </div>
                    </div>

                    <div className="space-y-6">
                      <h3 className="text-xs font-black text-slate-900 uppercase tracking-widest">Resumo dos Itens Personalizados:</h3>
                      <div className="space-y-4">
                        {items.map((item, idx) => {
                          const prod = resolveProductForItem(item);
                          return (
                          <div key={item.id || idx} className="p-5 bg-[#FAF8F5] border border-[#D4AF37]/20 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                            <div className="flex items-center gap-4">
                              <img src={item.image} alt={item.product_name} className="w-12 h-12 rounded-xl object-cover border border-[#D4AF37]/20" />
                              <div>
                                <p className="text-sm font-black text-[#0F2C59] uppercase">{item.product_name}</p>
                                <p className="text-[10px] font-bold text-[#A88334]">Qtd: {item.quantity}</p>
                                {item.selectedVariation && (
                                  <p className="text-[11px] font-semibold text-[#1B2537]/80 mt-0.5">{item.selectedVariation}</p>
                                )}
                                {isServiceProduct(item, prod) && (
                                  <div className="mt-1.5 space-y-1">
                                    <ServiceHighlightCard compact />
                                    {formatServicePersonalizationLines(item).map((srvLine, sIdx) => (
                                      <p key={sIdx} className="text-[11px] text-[#1B2537]/85">
                                        {srvLine}
                                      </p>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="space-y-1">
                              {item.personalizationValues && Object.keys(item.personalizationValues).length > 0 ? (
                                Object.entries(item.personalizationValues).map(([key, val]) => {
                                  const field = (prod?.personalizationSettings || item.personalizationSettings)?.find(s => s.id === key);
                                  const label = field?.label || key;
                                  
                                  const imgParts = val.split(',').map((u) => u.trim()).filter(Boolean);
                                  if (field?.type === 'image' || imgParts.some(isPrivatePersonalizationRef)) {
                                    if (imgParts.length === 0) return null;
                                    return (
                                      <div key={key} className="text-xs text-slate-700 font-medium flex items-center gap-1.5 mt-1">
                                        <span className="font-bold uppercase text-[9px] text-slate-400 mr-1">{label}:</span>
                                        <div className="flex gap-1">
                                          {imgParts.map((url, uIdx) => (
                                            <PersonalizationImagePreview
                                              key={uIdx}
                                              refValue={url}
                                              alt="Ref"
                                              isAdmin={isAdmin}
                                              asLink
                                              linkClassName="w-6 h-6 rounded border border-black/10 overflow-hidden block hover:scale-105 transition-transform"
                                              className="w-full h-full object-cover"
                                            />
                                          ))}
                                        </div>
                                      </div>
                                    );
                                  }

                                  return (
                                    <p key={key} className="text-xs text-slate-700 font-medium">
                                      <span className="font-bold uppercase text-[9px] text-slate-400 mr-1">{label}:</span> {val}
                                    </p>
                                  );
                                })
                              ) : !item.selectedVariation && !(item.personalizationList && item.personalizationList.length > 0) ? (
                                <p className="text-xs italic text-slate-400">Personalização descrita em observações gerais.</p>
                              ) : null}
                              {item.appliedWholesaleTierLabel && (
                                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                                  Faixa aplicada: {item.appliedWholesaleTierLabel}
                                </p>
                              )}
                              {item.personalizationList && item.personalizationList.length > 0 && (
                                <div className="pt-1.5 mt-1.5 border-t border-slate-200/70 space-y-1">
                                  <span className="font-bold uppercase text-[9px] text-[#0F2C59] block">
                                    Personalizações individuais ({item.personalizationList.length} / {item.quantity || 1}):
                                  </span>
                                  <ol className="text-xs text-slate-700 font-medium space-y-0.5 pl-4 list-decimal">
                                    {item.personalizationList.map((entry, pIdx) => (
                                      <li key={pIdx}>{entry}</li>
                                    ))}
                                  </ol>
                                </div>
                              )}
                              {(() => {
                                const itemTotals = computeOrderItemTotals(item);
                                if (itemTotals.selectedAddons.length === 0) return null;
                                return (
                                  <div className="pt-1.5 mt-1.5 border-t border-slate-200/70 space-y-0.5">
                                    <span className="font-bold uppercase text-[9px] text-[#0F2C59] block">Adicionais selecionados:</span>
                                    {itemTotals.selectedAddons.map((addon) => (
                                      <p key={addon.addonId} className="text-xs text-slate-700 font-medium flex items-center justify-between gap-2">
                                        <span>
                                          + {addon.quantity > 1 ? `${addon.quantity}x ` : ""}{addon.name} ({getAddonChargeModeLabel(addon.chargeMode, true)})
                                        </span>
                                        <span className="font-bold text-[#0F2C59] shrink-0">
                                          {formatCurrency(addon.totalPrice)}
                                        </span>
                                      </p>
                                    ))}
                                  </div>
                                );
                              })()}
                            </div>
                          </div>
                        )})}
                      </div>
                    </div>

                    {resolvePublicOrderObservations(order) && (
                      <div className="p-6 bg-slate-50 border border-slate-100 rounded-2xl">
                        <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2">Instruções de Arte Adicionais:</h4>
                        <p className="text-xs font-semibold text-slate-700 whitespace-pre-wrap">{resolvePublicOrderObservations(order)}</p>
                      </div>
                    )}

                    <div className="pt-6 border-t border-[#D4AF37]/20 space-y-4">
                      {step1Error && (
                        <div
                          role="alert"
                          className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#A88334]/50 text-[#0F2C59] text-xs font-semibold flex items-center gap-2.5"
                        >
                          <AlertCircle size={16} className="text-[#A88334] shrink-0" />
                          <span>{step1Error}</span>
                        </div>
                      )}
                      {order?.approvalStatus !== 'approved' ? (
                        <>
                          <div className="flex flex-col sm:flex-row gap-4">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={async () => {
                                if (!order?.id || saving) return;
                                setStep1Error(null);
                                setSaving(true);
                                try {
                                  await persistOrderUpdate(order.id, { approvalStatus: 'approved' });
                                  setOrder(prev => prev ? { ...prev, approvalStatus: 'approved' } : null);
                                  setStep(2);
                                } catch (err: any) {
                                  setStep1Error(err?.message || "Não foi possível registrar a aprovação da arte. Tente novamente.");
                                } finally {
                                  setSaving(false);
                                }
                              }}
                              className="flex-1 py-5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 transition-all shadow-md cursor-pointer"
                            >
                              <CheckCircle2 size={16} /> Aprovar Arte e Continuar
                            </button>
                            <button
                              type="button"
                              onClick={() => setIsAdjusting(true)}
                              className="flex-1 py-5 bg-[#FFFFFF] border border-[#D4AF37]/40 text-[#0F2C59] hover:bg-[#FAF8F5] rounded-2xl text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 transition-all shadow-sm cursor-pointer"
                            >
                              <AlertCircle size={16} className="text-[#A88334]" /> Solicitar Ajustes de Arte
                            </button>
                          </div>

                          {isAdjusting && (
                            <div className="bg-[#FAF8F5] border border-[#D4AF37]/35 p-6 rounded-3xl space-y-4 animate-in slide-in-from-top-4 duration-300">
                              <label className="text-[9px] font-black text-[#A88334] uppercase tracking-widest block">Descreva os Ajustes Desejados:</label>
                              <textarea
                                value={adjustmentComment}
                                onChange={(e) => setAdjustmentComment(e.target.value)}
                                rows={4}
                                className="w-full bg-[#FFFFFF] border border-[#D4AF37]/30 rounded-2xl p-4 text-xs font-semibold outline-none focus:border-[#0F2C59]"
                                placeholder="Por favor, detalhe o que deseja mudar na arte..."
                              />
                              <div className="flex gap-4">
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={async () => {
                                    if (!order?.id || !adjustmentComment.trim() || saving) return;
                                    setStep1Error(null);
                                    setSaving(true);
                                    try {
                                      const nextVersion = (order.currentVersion || 1) + 1;
                                      const authHeaders = await getOptionalCustomerAuthHeaders();
                                      const effectiveCheckoutToken =
                                        activeCheckoutTokenRef.current ||
                                        resolveCheckoutTokenForOrder(order.id, window.location.search);
                                      const verRes = await fetch(`/api/orders/${order.id}/version`, {
                                        method: 'POST',
                                        headers: {
                                          'Content-Type': 'application/json',
                                          ...authHeaders,
                                          ...(effectiveCheckoutToken ? { 'X-Checkout-Token': effectiveCheckoutToken } : {}),
                                        },
                                        body: JSON.stringify({
                                          ...(effectiveCheckoutToken ? { checkoutToken: effectiveCheckoutToken } : {}),
                                          versionData: {
                                            orderId: order.id,
                                            version: nextVersion,
                                            data: order,
                                            comment: adjustmentComment,
                                            author: 'customer'
                                          }
                                        })
                                      });
                                      if (!verRes.ok) {
                                        throw new Error("Não foi possível registrar a solicitação de ajuste.");
                                      }
                                      await persistOrderUpdate(order.id, {
                                        approvalStatus: 'adjustments_requested',
                                        currentVersion: nextVersion,
                                      });
                                      setOrder(prev => prev ? { ...prev, approvalStatus: 'adjustments_requested', currentVersion: nextVersion } : null);
                                      setIsAdjusting(false);
                                      setAdjustmentComment('');
                                    } catch (e: any) {
                                      console.error(e);
                                      setStep1Error(e?.message || "Erro ao enviar solicitação de ajuste.");
                                    } finally {
                                      setSaving(false);
                                    }
                                  }}
                                  className="px-6 py-3 bg-[#0F2C59] text-[#FFFFFF] rounded-xl text-xs font-bold hover:bg-[#0F2C59]/90 disabled:opacity-50 transition-colors cursor-pointer border border-[#D4AF37]/30"
                                >
                                  Enviar Solicitação
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setIsAdjusting(false)}
                                  className="px-6 py-3 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-200 transition-colors cursor-pointer"
                                >
                                  Cancelar
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="space-y-4">
                          <div className="p-4 bg-emerald-50 border border-emerald-100 text-emerald-800 rounded-2xl flex items-center gap-3 text-xs font-semibold">
                            <CheckCircle2 size={18} className="text-emerald-500 shrink-0" />
                            <span>Arte aprovada com sucesso! Você pode avançar com o preenchimento dos dados.</span>
                          </div>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => setStep(2)}
                              className="px-8 py-4 bg-[#0F2C59] hover:bg-[#163B75] text-white font-bold text-xs uppercase tracking-wider rounded-xl flex items-center gap-2 transition-all shadow-md cursor-pointer"
                            >
                              <span>Avançar para Dados e Frete</span> <ArrowRight size={15} />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    </div>
                    <div className="space-y-5">
                      {renderFinancialSummary(true)}
                      {renderProductList(true)}
                    </div>
                  </div>
                );
              }

              // Standard catalog order: Sempre exibe opções de variação, campos de personalização e detalhes por item
              return (
                <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 sm:gap-6">
                  <div className="xl:col-span-2 bg-white rounded-3xl border border-[#D4AF37]/25 p-5 sm:p-8 space-y-6 shadow-sm">
                    <div className="border-b border-[#D4AF37]/20 pb-5">
                      <p className="text-[11px] font-bold uppercase tracking-widest text-[#A88334] mb-1">
                        Etapa 1 · Resumo da Compra e Personalização
                      </p>
                      <h2 className="whitespace-nowrap text-[clamp(1rem,2.4vw,1.4rem)] font-bold text-[#0F2C59] tracking-tight">
                        Opções e Personalização do Pedido
                      </h2>
                      <p className="text-xs text-[#1B2537]/70 mt-1 font-medium">
                        Escolha ou revise as variações, opções de personalização e detalhes de cada produto abaixo:
                      </p>
                    </div>

                    {items.length === 0 ? (
                      <div className="py-12 px-6 text-center space-y-4 bg-[#FAF8F5] rounded-2xl border border-dashed border-[#D4AF37]/30">
                        <Package size={32} className="mx-auto text-[#A88334]" />
                        <p className="text-sm font-bold text-[#0F2C59]">Seu carrinho está vazio no momento.</p>
                        <button
                          type="button"
                          onClick={() => navigate("/")}
                          className="px-6 py-3 rounded-xl bg-[#0F2C59] text-white text-xs font-bold uppercase tracking-wider cursor-pointer"
                        >
                          Voltar para a Loja
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-6">
                        {items.map((item, idx) => {
                          const prod = resolveProductForItem(item);
                          const isService = isServiceProduct(item, prod);
                          const sourceForVariations = prod || item;
                          const itemVariations = normalizeProductVariations(
                            (prod?.variations && prod.variations.length > 0
                              ? prod.variations
                              : (item as any).variations) || []
                          );
                          const activeItemVariations = getActiveProductVariations(itemVariations);
                          const itemPersonalizations =
                            (prod?.personalizationSettings && prod.personalizationSettings.length > 0
                              ? prod.personalizationSettings
                              : item.personalizationSettings) || [];
                          const selectedVarMap = parseVariationSelectionMap(
                            sourceForVariations,
                            item.selectedVariation,
                            item.selectedVariations
                          );
                          const hasGroupVarAllocations =
                            isService &&
                            Array.isArray(item.servicePersonalizationGroups) &&
                            item.servicePersonalizationGroups.some((g) =>
                              g.allocations?.some(
                                (a) =>
                                  Number(a.quantity || 0) > 0 &&
                                  a.selectedVariations &&
                                  Object.keys(a.selectedVariations).length > 0
                              )
                            );
                          const currentVarResolution = resolveVariationSelectionContext({
                            product: sourceForVariations,
                            quantity: item.quantity || 1,
                            selectedVariations: selectedVarMap,
                            selectedVariationText: item.selectedVariation,
                            enforceSelection: activeItemVariations.length > 0 && !hasGroupVarAllocations,
                            enforceStock: !isService,
                          });

                          return (
                            <div
                              key={item.id || idx}
                              className="p-4 sm:p-6 bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl space-y-5"
                            >
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#D4AF37]/15">
                                <div className="flex items-center gap-3.5 min-w-0">
                                  <img
                                    src={item.image}
                                    alt={item.product_name}
                                    className="w-14 h-14 rounded-xl object-cover border border-[#D4AF37]/25 bg-white shrink-0"
                                  />
                                  <div className="min-w-0">
                                    <h4 className="text-sm font-bold text-[#0F2C59] uppercase tracking-tight truncate">
                                      {item.product_name}
                                    </h4>
                                    <p className="text-[11px] font-semibold text-[#A88334]">
                                      {(() => {
                                        const itemTotals = computeOrderItemTotals(item);
                                        return (
                                          <>
                                            Qtd: {itemTotals.itemQty} · {formatCurrency(itemTotals.baseUnitPrice)} un.
                                            {itemTotals.addonsTotal > 0 && (
                                              <> · + {formatCurrency(itemTotals.addonsTotal)} adicionais</>
                                            )}
                                            {" "}· Total: {formatCurrency(itemTotals.totalItem)}
                                          </>
                                        );
                                      })()}
                                    </p>
                                  </div>
                                </div>

                                {!order?.id && (() => {
                                  const minQty = getProductMinPurchaseQty(prod || item);
                                  return (
                                    <div className="flex items-center gap-2 self-end sm:self-center">
                                      <button
                                        type="button"
                                        disabled={item.quantity <= minQty}
                                        onClick={() => handleUpdateQty(item.id, item.quantity - 1)}
                                        className="w-8 h-8 rounded-lg bg-white border border-[#D4AF37]/30 flex items-center justify-center text-[#0F2C59] font-bold hover:bg-[#F3ECDF] disabled:opacity-35 transition-colors cursor-pointer"
                                      >
                                        -
                                      </button>
                                      <span className="text-xs font-bold w-7 text-center tabular-nums">{item.quantity}</span>
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateQty(item.id, item.quantity + 1)}
                                        className="w-8 h-8 rounded-lg bg-white border border-[#D4AF37]/30 flex items-center justify-center text-[#0F2C59] font-bold hover:bg-[#F3ECDF] transition-colors cursor-pointer"
                                      >
                                        +
                                      </button>
                                    </div>
                                  );
                                })()}
                              </div>

                              {isService && <ServiceHighlightCard compact />}

                              {/* Tabela compacta de faixas de preço por quantidade */}
                              {isWholesaleEnabledForProduct(prod || item) && (
                                <WholesaleTiersTable
                                  product={prod || item}
                                  quantity={item.quantity || 1}
                                  variant="compact"
                                  onSelectQuantity={
                                    !order?.id ? (qty) => handleUpdateQty(item.id, qty) : undefined
                                  }
                                />
                              )}

                              {/* Variações do Produto (somente grupos com opções ativas) */}
                              {(activeItemVariations.length > 0 ||
                                (!currentVarResolution.isAvailable && currentVarResolution.unavailableReason)) && (
                                <div className="space-y-4">
                                  {activeItemVariations.map((variation, vIdx) => {
                                    const activeOptions = variation.options;
                                    return (
                                      <div key={variation.id || `var-${vIdx}`} className="space-y-2">
                                        <label className="text-[10px] font-bold text-[#0F2C59] uppercase tracking-wider block">
                                          {getVariationDisplayName(variation)}
                                        </label>
                                        <div className="flex flex-wrap gap-2">
                                          {activeOptions.map((opt, oIdx) => {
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
                                                  setStep1Error(null);
                                                  const nextMap = { ...selectedVarMap, [variation.name]: opt.name };
                                                  const nextCtx = resolveVariationSelectionContext({
                                                    product: sourceForVariations,
                                                    quantity: item.quantity || 1,
                                                    selectedVariations: nextMap,
                                                    enforceSelection: false,
                                                    enforceStock: true,
                                                  });
                                                  const personalizationExtra = Object.values(
                                                    item.personalizationValues || {}
                                                  ).reduce((s, v) => s + extractPriceFromOption(v), 0);
                                                  const nextPrice = Math.max(
                                                    0,
                                                    Number((nextCtx.unitPrice + personalizationExtra).toFixed(2))
                                                  );
                                                  const totals = computeOrderItemTotals({
                                                    ...item,
                                                    baseUnitPrice: nextPrice,
                                                    retail_price: nextPrice,
                                                    current_price: nextPrice,
                                                  });
                                                  setItems((prev) =>
                                                    prev.map((curr, i) =>
                                                      i === idx
                                                        ? {
                                                            ...curr,
                                                            selectedVariation: nextCtx.selectedVariationText,
                                                            selectedVariations: nextCtx.selectedVariations,
                                                            selectedVariationDetails: nextCtx.selectedVariationDetails,
                                                            variationKey: nextCtx.variationKey,
                                                            baseUnitPrice: totals.baseUnitPrice,
                                                            current_price: totals.baseUnitPrice,
                                                            retail_price: totals.baseUnitPrice,
                                                            totalItem: totals.totalItem,
                                                          }
                                                        : curr
                                                    )
                                                  );
                                                }}
                                                className={`px-3 py-2 rounded-xl border text-left transition-all ${
                                                  !avail.selectable
                                                    ? "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-75"
                                                    : isSelected
                                                    ? "bg-[#0F2C59] text-white border-[#0F2C59] shadow-sm cursor-pointer"
                                                    : "bg-white text-[#1B2537] border-[#D4AF37]/30 hover:border-[#0F2C59]/50 cursor-pointer"
                                                }`}
                                              >
                                                <div className="text-xs font-bold flex items-center gap-1.5">
                                                  <span>{cleanOptionLabel(opt.name)}</span>
                                                  {priceHint && (
                                                    <span className={isSelected ? "text-[#D4AF37]" : "text-[#0F2C59]"}>
                                                      ({priceHint})
                                                    </span>
                                                  )}
                                                </div>
                                                {(opt.description || stockBadge) && (
                                                  <div
                                                    className={`text-[10px] mt-0.5 flex flex-wrap gap-x-2 ${
                                                      isSelected
                                                        ? "text-white/80"
                                                        : stockBadge?.isOut
                                                        ? "text-[#A88334]"
                                                        : "text-[#1B2537]/65"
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
                                    );
                                  })}
                                  {!currentVarResolution.isAvailable && currentVarResolution.unavailableReason && (
                                    <p className="text-xs font-semibold text-[#A88334]">
                                      {currentVarResolution.unavailableReason}
                                    </p>
                                  )}
                                </div>
                              )}

                              {/* Caso o item já tenha variação salva sem metadata de variations */}
                              {itemVariations.length === 0 && item.selectedVariation && (
                                <div className="p-3 bg-white rounded-xl border border-[#D4AF37]/20 text-xs">
                                  <span className="font-bold text-[#A88334] uppercase text-[10px] mr-1.5">Opção Selecionada:</span>
                                  <span className="font-semibold text-[#1B2537]">{item.selectedVariation}</span>
                                </div>
                              )}

                              {/* Produto fornecido e grupos de personalização do serviço */}
                              {isService && (
                                <ServicePersonalizationGroupsEditor
                                  productName={item.product_name}
                                  productVariations={itemVariations}
                                  contractedQuantity={item.quantity || 1}
                                  onContractedQuantityChange={
                                    !order?.id ? (nextQty) => handleUpdateQty(item.id, nextQty) : undefined
                                  }
                                  customerSuppliedProductName={item.customerSuppliedProductName || ""}
                                  customerSuppliedProductDescription={
                                    item.customerSuppliedProductDescription || ""
                                  }
                                  onCustomerSuppliedChange={(patch) => {
                                    setStep1Error(null);
                                    setItems((prev) =>
                                      prev.map((curr, i) =>
                                        i === idx ? { ...curr, ...patch } : curr
                                      )
                                    );
                                  }}
                                  groups={item.servicePersonalizationGroups || []}
                                  onGroupsChange={(nextGroups) => {
                                    setStep1Error(null);
                                    setItems((prev) =>
                                      prev.map((curr, i) => {
                                        if (i !== idx) return curr;
                                        const nextUnit = computeUpdatedItemPrice(
                                          curr,
                                          prod || sourceForVariations,
                                          curr.selectedVariation,
                                          curr.personalizationValues,
                                          curr.quantity || 1,
                                          curr.selectedVariations,
                                          nextGroups
                                        );
                                        const totals = computeOrderItemTotals({
                                          ...curr,
                                          servicePersonalizationGroups: nextGroups,
                                          baseUnitPrice: nextUnit,
                                          retail_price: nextUnit,
                                          current_price: nextUnit,
                                        });
                                        return {
                                          ...curr,
                                          isCustomerSuppliedService: true,
                                          servicePersonalizationGroups: nextGroups,
                                          baseUnitPrice: totals.baseUnitPrice,
                                          retail_price: totals.baseUnitPrice,
                                          current_price: totals.baseUnitPrice,
                                          addonsTotal: totals.addonsTotal,
                                          totalItem: totals.totalItem,
                                        };
                                      })
                                    );
                                  }}
                                  variant="storefront"
                                  readOnly={Boolean(order?.id)}
                                  showValidationFeedback={step1ValidationAttempted}
                                />
                              )}

                              {/* Campos de Personalização do Produto */}
                              {itemPersonalizations.length > 0 && (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                  {itemPersonalizations.map((field) => (
                                    <div key={field.id} className="space-y-2">
                                      <label className="text-[10px] font-bold text-[#0F2C59] uppercase tracking-wider block">
                                        {field.label} {field.isRequired && <span className="text-[#A88334]">*</span>}
                                      </label>
                                      {field.type === "select" && field.options && field.options.length > 0 ? (
                                        <div className="space-y-2">
                                          <div className="flex flex-wrap gap-2">
                                            {field.options.map((opt, oIdx) => {
                                              const isSelected = item.personalizationValues?.[field.id] === opt;
                                              return (
                                                <button
                                                  key={oIdx}
                                                  type="button"
                                                  onClick={() => {
                                                    setStep1Error(null);
                                                    const nextValues = {
                                                      ...(item.personalizationValues || {}),
                                                      [field.id]: opt,
                                                    };
                                                    const nextPrice = computeUpdatedItemPrice(
                                                      item,
                                                      prod,
                                                      item.selectedVariation,
                                                      nextValues
                                                    );
                                                    const totals = computeOrderItemTotals({
                                                      ...item,
                                                      baseUnitPrice: nextPrice,
                                                      retail_price: nextPrice,
                                                      current_price: nextPrice,
                                                    });
                                                    setItems((prev) =>
                                                      prev.map((curr, i) =>
                                                        i === idx
                                                          ? {
                                                              ...curr,
                                                              personalizationValues: nextValues,
                                                              baseUnitPrice: totals.baseUnitPrice,
                                                              current_price: totals.baseUnitPrice,
                                                              retail_price: totals.baseUnitPrice,
                                                              addonsTotal: totals.addonsTotal,
                                                              totalItem: totals.totalItem,
                                                            }
                                                          : curr
                                                      )
                                                    );
                                                  }}
                                                  className={`px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                                                    isSelected
                                                      ? "bg-[#0F2C59] text-white border-[#0F2C59] shadow-sm"
                                                      : "bg-white text-[#1B2537] border-[#D4AF37]/30 hover:border-[#0F2C59]/50"
                                                  }`}
                                                >
                                                  {cleanOptionLabel(opt)}
                                                </button>
                                              );
                                            })}
                                          </div>
                                        </div>
                                      ) : field.type === "image" ? (
                                        <div className="space-y-2.5 bg-white p-3.5 rounded-xl border border-[#D4AF37]/25 text-left">
                                          <p className="text-[11px] text-[#1B2537]/60">
                                            Envie até 2 imagens para referência da arte (PNG, JPG ou WEBP, máx. 5 MB).
                                          </p>
                                          {(item.personalizationValues?.[field.id] || "")
                                            .split(",")
                                            .filter(Boolean).length > 0 && (
                                            <div className="flex flex-wrap gap-2">
                                              {(item.personalizationValues?.[field.id] || "")
                                                .split(",")
                                                .filter(Boolean)
                                                .map((imgUrl, imgIdx) => (
                                                  <div
                                                    key={imgIdx}
                                                    className="relative w-14 h-14 rounded-xl overflow-hidden border border-[#D4AF37]/30 bg-white shadow-xs"
                                                  >
                                                    <PersonalizationImagePreview
                                                      refValue={imgUrl.trim()}
                                                      alt={`Referência ${imgIdx + 1}`}
                                                      isAdmin={isAdmin}
                                                      className="w-full h-full object-cover"
                                                    />
                                                    <button
                                                      type="button"
                                                      aria-label="Remover imagem"
                                                      onClick={() => {
                                                        const currentUrls = (item.personalizationValues?.[field.id] || "")
                                                          .split(",")
                                                          .filter(Boolean);
                                                        const removedUrl = currentUrls[imgIdx];
                                                        if (removedUrl) {
                                                          void deletePersonalizationImage(removedUrl);
                                                        }
                                                        const updatedUrls = currentUrls.filter((_, i) => i !== imgIdx);
                                                        setItems((prev) =>
                                                          prev.map((curr, i) =>
                                                            i === idx
                                                              ? {
                                                                  ...curr,
                                                                  personalizationValues: {
                                                                    ...(curr.personalizationValues || {}),
                                                                    [field.id]: updatedUrls.join(","),
                                                                  },
                                                                }
                                                              : curr
                                                          )
                                                        );
                                                      }}
                                                      className="absolute top-1 right-1 p-1 bg-[#0F2C59] hover:bg-[#A88334] text-[#FFFFFF] rounded-lg shadow-sm flex items-center justify-center transition-colors cursor-pointer"
                                                    >
                                                      <X size={10} />
                                                    </button>
                                                  </div>
                                                ))}
                                            </div>
                                          )}

                                          {(item.personalizationValues?.[field.id] || "").split(",").filter(Boolean).length < 2 && (() => {
                                            const fieldUploadKey = `${item.id}-${field.id}-${idx}`;
                                            const isUploadingThis = uploadingCheckoutFieldKey === fieldUploadKey;
                                            return (
                                              <div className="relative">
                                                <input
                                                  type="file"
                                                  accept="image/png,image/jpeg,image/webp"
                                                  id={`checkout-upload-${fieldUploadKey}`}
                                                  className="hidden"
                                                  disabled={uploadingCheckoutFieldKey !== null}
                                                  onChange={async (e) => {
                                                    const file = e.target.files?.[0];
                                                    e.target.value = "";
                                                    if (!file) return;
                                                    const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
                                                    if (!allowedTypes.includes(file.type)) {
                                                      setStep1Error("Formato de imagem não suportado. Use PNG, JPG ou WEBP.");
                                                      return;
                                                    }
                                                    if (file.size > MAX_PERSONALIZATION_IMAGE_BYTES) {
                                                      setStep1Error("A imagem excede o limite máximo de 5 MB.");
                                                      return;
                                                    }
                                                    try {
                                                      setStep1Error(null);
                                                      setUploadingCheckoutFieldKey(fieldUploadKey);
                                                      setUploadingCheckoutProgress(0);
                                                      const { compressImage } = await import("../services/firebaseStorageService");
                                                      const compressedFile = await compressImage(file);
                                                      const uploaded = await uploadPersonalizationImage(
                                                        compressedFile,
                                                        (progress) => setUploadingCheckoutProgress(Math.round(progress))
                                                      );
                                                      const currentUrls = (item.personalizationValues?.[field.id] || "")
                                                        .split(",")
                                                        .filter(Boolean);
                                                      const updatedUrls = [...currentUrls, uploaded.ref];
                                                      setItems((prev) =>
                                                        prev.map((curr, i) =>
                                                          i === idx
                                                            ? {
                                                                ...curr,
                                                                personalizationValues: {
                                                                  ...(curr.personalizationValues || {}),
                                                                  [field.id]: updatedUrls.join(","),
                                                                },
                                                              }
                                                            : curr
                                                        )
                                                      );
                                                    } catch (err: any) {
                                                      console.error(err);
                                                      setStep1Error(
                                                        err?.message || "Não foi possível enviar a imagem de referência. Tente novamente."
                                                      );
                                                    } finally {
                                                      setUploadingCheckoutFieldKey(null);
                                                      setUploadingCheckoutProgress(0);
                                                    }
                                                  }}
                                                />
                                                {isUploadingThis ? (
                                                  <div className="inline-flex items-center gap-2 px-4 py-2 border border-dashed border-[#D4AF37]/40 rounded-xl text-xs font-semibold text-[#0F2C59] bg-[#FAF8F5]">
                                                    <Loader2 size={13} className="animate-spin" />
                                                    <span>Enviando... {uploadingCheckoutProgress}%</span>
                                                  </div>
                                                ) : (
                                                  <label
                                                    htmlFor={`checkout-upload-${fieldUploadKey}`}
                                                    className="inline-flex items-center gap-2 px-4 py-2 border border-[#D4AF37]/40 rounded-xl text-xs font-bold text-[#0F2C59] hover:bg-[#FAF8F5] cursor-pointer transition-colors"
                                                  >
                                                    <Upload size={13} className="text-[#A88334]" />
                                                    <span>Adicionar Imagem</span>
                                                  </label>
                                                )}
                                              </div>
                                            );
                                          })()}
                                        </div>
                                      ) : (
                                        <div>
                                          <input
                                            type="text"
                                            maxLength={field.charLimit || undefined}
                                            className="w-full bg-white border border-[#D4AF37]/30 rounded-xl px-4 py-3 text-sm font-semibold text-[#1B2537] outline-none focus:border-[#0F2C59] transition-all"
                                            placeholder={field.placeholder || `Digite ${field.label.toLowerCase()}...`}
                                            value={item.personalizationValues?.[field.id] || ""}
                                            onChange={(e) => {
                                              setStep1Error(null);
                                              const val = e.target.value;
                                              setItems((prev) =>
                                                prev.map((curr, i) =>
                                                  i === idx
                                                    ? {
                                                        ...curr,
                                                        personalizationValues: {
                                                          ...(curr.personalizationValues || {}),
                                                          [field.id]: val,
                                                        },
                                                      }
                                                    : curr
                                                )
                                              );
                                            }}
                                          />
                                          {field.charLimit && (
                                            <p className="text-[10px] text-right text-[#1B2537]/50 mt-1 tabular-nums">
                                              {(item.personalizationValues?.[field.id] || "").length}/{field.charLimit}
                                            </p>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* Adicionais vinculados exclusivamente a este produto */}
                              {(() => {
                                const currentSelected = normalizeSelectedAddonsForItem(item.selectedAddons, item.quantity || 1);
                                const linkedAddons = getLinkedAddonsForProduct(prod || item, allAddons, {
                                  onlyActive: true,
                                  includeIds: currentSelected.map((s) => s.addonId),
                                });
                                if (linkedAddons.length === 0 && currentSelected.length === 0) return null;
                                return (
                                  <OrderItemAddonsSelector
                                    availableAddons={linkedAddons}
                                    selectedAddons={currentSelected}
                                    itemQuantity={item.quantity || 1}
                                    variant="storefront"
                                    readOnly={Boolean(order?.id)}
                                    onChange={(nextSelected) => {
                                      setStep1Error(null);
                                      setItems((prev) =>
                                        prev.map((curr, i) => {
                                          if (i !== idx) return curr;
                                          const totals = computeOrderItemTotals({
                                            ...curr,
                                            selectedAddons: nextSelected,
                                          });
                                          return {
                                            ...curr,
                                            baseUnitPrice: totals.baseUnitPrice,
                                            retail_price: totals.baseUnitPrice,
                                            current_price: totals.baseUnitPrice,
                                            selectedAddons: totals.selectedAddons,
                                            addonsTotal: totals.addonsTotal,
                                            totalItem: totals.totalItem,
                                          };
                                        })
                                      );
                                    }}
                                  />
                                );
                              })()}

                              {/* Lista de personalização individual para itens de atacado */}
                              {shouldShowWholesalePersonalization(prod || item, item.personalizationList) && (() => {
                                const config = getWholesalePersonalizationConfig(prod || item);
                                return (
                                  <WholesalePersonalizationListEditor
                                    items={item.personalizationList || []}
                                    targetQuantity={item.quantity || 1}
                                    label={config.label}
                                    charLimit={config.charLimit}
                                    required={config.required}
                                    readOnly={Boolean(order?.id)}
                                    variant="storefront"
                                    onChange={(nextList) => {
                                      setStep1Error(null);
                                      setItems((prev) =>
                                        prev.map((curr, i) =>
                                          i === idx ? { ...curr, personalizationList: nextList } : curr
                                        )
                                      );
                                    }}
                                  />
                                );
                              })()}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {step1Error && (
                      <div
                        role="alert"
                        className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#A88334]/50 text-[#0F2C59] text-xs font-semibold flex items-center gap-2.5"
                      >
                        <AlertCircle size={16} className="text-[#A88334] shrink-0" />
                        <span>{step1Error}</span>
                      </div>
                    )}

                    <div className="pt-4 border-t border-[#D4AF37]/20 flex justify-end">
                      <button
                        type="button"
                        disabled={items.length === 0 || saving}
                        onClick={async () => {
                          if (saving) return;
                          setStep1Error(null);
                          setStep1ValidationAttempted(true);
                          for (const item of items) {
                            const prod = resolveProductForItem(item);
                            const settings =
                              (prod?.personalizationSettings && prod.personalizationSettings.length > 0
                                ? prod.personalizationSettings
                                : item.personalizationSettings) || [];

                            for (const field of settings) {
                              if (field.isRequired && !item.personalizationValues?.[field.id]?.trim()) {
                                setStep1Error(
                                  `O campo obrigatório "${field.label}" precisa ser preenchido no produto "${item.product_name}".`
                                );
                                return;
                              }
                            }

                            const minQty = getProductMinPurchaseQty(prod || item);
                            if ((item.quantity || 1) < minQty) {
                              setStep1Error(
                                `A quantidade mínima de compra para "${item.product_name}" é ${minQty} unidade(s).`
                              );
                              return;
                            }

                            const listValidation = validateItemPersonalizationList(
                              prod || item,
                              item.quantity || 1,
                              item.personalizationList
                            );
                            if (!listValidation.isValid && listValidation.error) {
                              setStep1Error(`${item.product_name}: ${listValidation.error}`);
                              return;
                            }

                            const sourceForVar = prod || item;
                            const isSrvItem = isServiceProduct(item, prod);

                            if (
                              isSrvItem &&
                              Array.isArray(item.servicePersonalizationGroups) &&
                              item.servicePersonalizationGroups.length > 0
                            ) {
                              const srvDiv = summarizeServiceGroupQuantities(
                                item.servicePersonalizationGroups,
                                item.quantity || 1
                              );
                              if (srvDiv.hasDivergence) {
                                setStep1Error(`${item.product_name}: ${srvDiv.message}`);
                                return;
                              }
                              if (srvDiv.totalAllocated === 0) {
                                setStep1Error(
                                  `${item.product_name}: Informe a quantidade distribuída nos grupos criados (total contratado: ${item.quantity || 1} unid.).`
                                );
                                return;
                              }
                            }

                            const hasSrvGroupAllocs =
                              isSrvItem &&
                              Array.isArray(item.servicePersonalizationGroups) &&
                              item.servicePersonalizationGroups.some((g) =>
                                g.allocations?.some(
                                  (a) =>
                                    Number(a.quantity || 0) > 0 &&
                                    a.selectedVariations &&
                                    Object.keys(a.selectedVariations).length > 0
                                )
                              );
                            const activeVars = getActiveProductVariations(sourceForVar.variations);
                            const varCheck = resolveVariationSelectionContext({
                              product: sourceForVar,
                              quantity: item.quantity || 1,
                              selectedVariations: item.selectedVariations,
                              selectedVariationText: item.selectedVariation,
                              enforceSelection: activeVars.length > 0 && !hasSrvGroupAllocs,
                              enforceStock: !order?.id && !isSrvItem,
                            });
                            if (!varCheck.isAvailable) {
                              setStep1Error(
                                `${item.product_name}: ${
                                  varCheck.unavailableReason || "Selecione uma variação disponível."
                                }`
                              );
                              return;
                            }
                          }

                          if (order?.id) {
                            setSaving(true);
                            try {
                              const step1Update: Partial<Order> = {
                                items,
                                total,
                                shippingCost: effectiveFreight,
                                observations,
                              };
                              await persistOrderUpdate(order.id, step1Update);
                              setOrder((prev) => (prev ? { ...prev, ...step1Update } : prev));
                              setStep(2);
                            } catch (err: any) {
                              setStep1Error(err?.message || "Não foi possível salvar a personalização. Tente novamente.");
                            } finally {
                              setSaving(false);
                            }
                          } else {
                            setStep(2);
                          }
                        }}
                        className="px-8 py-4 bg-[#0F2C59] hover:bg-[#163B75] disabled:opacity-50 text-white rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition-all shadow-md cursor-pointer"
                      >
                        <span>{saving ? "Salvando..." : "Avançar para Dados e Frete"}</span> <ArrowRight size={15} />
                      </button>
                    </div>
                  </div>
                  <div className="space-y-5">
                    {renderFinancialSummary(true)}
                    {renderProductList(true)}
                  </div>
                </div>
              );
            })()
          )
        )}

        {step === 2 && (
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 sm:gap-6">
            <div className="xl:col-span-2 space-y-6">
              <div className="flex justify-start w-full">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-xs font-bold text-[#0F2C59] hover:text-[#A88334] flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <ChevronLeft size={15} /> Voltar para Resumo e Personalização
                </button>
              </div>
              <section className="bg-white rounded-3xl p-5 sm:p-8 border border-[#D4AF37]/25 shadow-sm">
                <h2 className="whitespace-nowrap text-[clamp(1.05rem,2.4vw,1.35rem)] font-bold text-[#0F2C59] tracking-tight mb-6 flex items-center gap-3">
                   <UserPlus className="text-[#A88334] shrink-0" size={22} /> Dados Cadastrais e Frete
                </h2>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-8">
                  <div className="space-y-5">
                    <div className="space-y-1.5">
                      <span className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1 block">
                        Tipo de Pessoa <span className="text-[#A88334]">*</span>
                      </span>
                      <div
                        role="radiogroup"
                        aria-label="Tipo de pessoa"
                        className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#F3ECDF]/75 border border-[#D4AF37]/25"
                      >
                        <button
                          type="button"
                          role="radio"
                          aria-checked={customerForm.personType === "PF"}
                          onClick={() => {
                            setStep2Error(null);
                            const digits = customerForm.cpfCnpj.replace(/\D/g, "");
                            setCustomerForm({
                              ...customerForm,
                              personType: "PF",
                              cpfCnpj: digits.length <= 11 ? formatCpfCnpjInput(digits) : "",
                            });
                          }}
                          className={`min-h-[40px] rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap px-2 ${
                            customerForm.personType === "PF"
                              ? "bg-[#0F2C59] text-white"
                              : "text-[#1B2537]/80 hover:text-[#0F2C59]"
                          }`}
                        >
                          <span className="sm:hidden">PF · Física</span>
                          <span className="hidden sm:inline">Pessoa Física (PF)</span>
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={customerForm.personType === "PJ"}
                          onClick={() => {
                            setStep2Error(null);
                            const digits = customerForm.cpfCnpj.replace(/\D/g, "");
                            setCustomerForm({
                              ...customerForm,
                              personType: "PJ",
                              cpfCnpj: formatCpfCnpjInput(digits),
                            });
                          }}
                          className={`min-h-[40px] rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap px-2 ${
                            customerForm.personType === "PJ"
                              ? "bg-[#0F2C59] text-white"
                              : "text-[#1B2537]/80 hover:text-[#0F2C59]"
                          }`}
                        >
                          <span className="sm:hidden">PJ · Jurídica</span>
                          <span className="hidden sm:inline">Pessoa Jurídica (PJ)</span>
                        </button>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1">
                        {customerForm.personType === "PJ" ? "Razão Social" : "Nome Completo"} <span className="text-[#A88334]">*</span>
                      </label>
                      <input 
                        type="text"
                        placeholder={customerForm.personType === "PJ" ? "Razão social da empresa" : "Seu nome completo"}
                        className="w-full bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl px-5 py-3.5 text-sm font-semibold text-[#1B2537] outline-none focus:border-[#0F2C59] transition-colors"
                        value={customerForm.nome}
                        onChange={(e) => {
                          setStep2Error(null);
                          setCustomerForm({ ...customerForm, nome: e.target.value });
                        }}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1">
                        WhatsApp <span className="text-[#A88334]">*</span>
                      </label>
                      <input 
                        type="tel"
                        placeholder="(00) 00000-0000"
                        className="w-full bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl px-5 py-3.5 text-sm font-semibold text-[#1B2537] outline-none focus:border-[#0F2C59] transition-colors"
                        value={customerForm.contato}
                        onChange={(e) => {
                          setStep2Error(null);
                          setCustomerForm({ ...customerForm, contato: formatPhoneInput(e.target.value) });
                        }}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1">
                        {customerForm.personType === "PJ" ? "CNPJ" : "CPF"} <span className="text-[#A88334]">*</span>
                      </label>
                      <input 
                        type="text"
                        inputMode="numeric"
                        maxLength={customerForm.personType === "PJ" ? 18 : 14}
                        placeholder={customerForm.personType === "PJ" ? "00.000.000/0000-00" : "000.000.000-00"}
                        className="w-full bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl px-5 py-3.5 text-sm font-semibold text-[#1B2537] outline-none focus:border-[#0F2C59] transition-colors tabular-nums"
                        value={customerForm.cpfCnpj}
                        onChange={(e) => {
                          setStep2Error(null);
                          setOwnershipVerificationToken("");
                          setChallengeState(null);
                          setChallengeCodeInput("");
                          setOwnershipVerifyError(null);
                          setOwnershipVerifyInfo(null);
                          const maxDigits = customerForm.personType === "PJ" ? 14 : 11;
                          const digits = e.target.value.replace(/\D/g, "").slice(0, maxDigits);
                          setCustomerForm({ ...customerForm, cpfCnpj: formatCpfCnpjInput(digits) });
                        }}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1">Email</label>
                      <input 
                        type="email"
                        placeholder="seu@email.com (opcional)"
                        className="w-full bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl px-5 py-3.5 text-sm font-semibold text-[#1B2537] outline-none focus:border-[#0F2C59] transition-colors"
                        value={customerForm.email}
                        onChange={(e) => {
                          setStep2Error(null);
                          setCustomerForm({ ...customerForm, email: e.target.value });
                        }}
                      />
                    </div>
                  </div>

                  <div className="space-y-5">
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-3 gap-3">
                        <div className="col-span-2 space-y-1.5">
                          <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1 flex items-center gap-1.5">
                            <MapPin size={12} className="text-[#A88334]" /> CEP {customerForm.entrega !== "pickup" && <span className="text-[#A88334]">*</span>}
                          </label>
                          <div className="flex gap-2">
                            <input 
                              type="text"
                              inputMode="numeric"
                              maxLength={9}
                              placeholder="00000-000"
                              className="w-full bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl px-4 py-3.5 text-sm font-semibold text-[#1B2537] outline-none focus:border-[#0F2C59] transition-colors tabular-nums"
                              value={customerForm.cep}
                              onChange={(e) => {
                                setStep2Error(null);
                                const formatted = formatCep(e.target.value);
                                setCustomerForm(prev => ({ ...prev, cep: formatted }));
                                const clean = formatted.replace(/\D/g, "");
                                if (clean.length === 8 && clean !== lastFetchedCepRef.current) {
                                  handleCepLookup(clean);
                                } else if (clean.length < 8) {
                                  setCepFeedback(null);
                                  lastFetchedCepRef.current = "";
                                }
                              }}
                              onBlur={() => {
                                const clean = customerForm.cep.replace(/\D/g, "");
                                if (clean.length === 8 && clean !== lastFetchedCepRef.current) {
                                  handleCepLookup(clean);
                                }
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => handleCepLookup(customerForm.cep, true)}
                              disabled={cepLoading}
                              title="Buscar endereço pelo CEP"
                              className="px-3.5 rounded-2xl bg-[#F3ECDF] hover:bg-[#EAE0CC] border border-[#D4AF37]/30 text-[#0F2C59] text-xs font-bold flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-60"
                            >
                              {cepLoading ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
                            </button>
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1">
                            UF {customerForm.entrega !== "pickup" && <span className="text-[#A88334]">*</span>}
                          </label>
                          <input 
                            type="text"
                            maxLength={2}
                            placeholder="SP"
                            className="w-full bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl px-4 py-3.5 text-sm font-semibold uppercase text-[#1B2537] outline-none focus:border-[#0F2C59] transition-colors"
                            value={customerForm.estado}
                            onChange={(e) => {
                              setStep2Error(null);
                              setCustomerForm({ ...customerForm, estado: e.target.value.toUpperCase().slice(0, 2) });
                            }}
                          />
                        </div>
                      </div>
                      {cepLoading && (
                        <p className="text-[11px] font-semibold text-[#0F2C59] flex items-center gap-1.5 ml-1">
                          <Loader2 size={12} className="animate-spin text-[#A88334]" /> Buscando endereço pelo CEP...
                        </p>
                      )}
                      {cepFeedback && !cepLoading && (
                        <p
                          className={`text-[11px] font-semibold ml-1 ${
                            cepFeedback.type === "success" ? "text-emerald-700" : "text-[#A88334]"
                          }`}
                        >
                          {cepFeedback.text}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1">
                        Endereço (Rua / Avenida) {customerForm.entrega !== "pickup" && <span className="text-[#A88334]">*</span>}
                      </label>
                      <input 
                        type="text"
                        placeholder="Rua, Avenida, Praça..."
                        className="w-full bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl px-5 py-3.5 text-sm font-semibold text-[#1B2537] outline-none focus:border-[#0F2C59] transition-colors"
                        value={customerForm.endereco}
                        onChange={(e) => {
                          setStep2Error(null);
                          setCustomerForm({ ...customerForm, endereco: e.target.value });
                        }}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1">
                          Número {customerForm.entrega !== "pickup" && <span className="text-[#A88334]">*</span>}
                        </label>
                        <input 
                          ref={numberInputRef}
                          type="text"
                          placeholder="Ex: 123"
                          className="w-full bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl px-4 py-3.5 text-sm font-semibold text-[#1B2537] outline-none focus:border-[#0F2C59] transition-colors"
                          value={customerForm.numero}
                          onChange={(e) => {
                            setStep2Error(null);
                            setCustomerForm({ ...customerForm, numero: e.target.value });
                          }}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1">Bairro</label>
                        <input 
                          type="text"
                          placeholder="Bairro"
                          className="w-full bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl px-4 py-3.5 text-sm font-semibold text-[#1B2537] outline-none focus:border-[#0F2C59] transition-colors"
                          value={customerForm.bairro}
                          onChange={(e) => {
                            setStep2Error(null);
                            setCustomerForm({ ...customerForm, bairro: e.target.value });
                          }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1">
                          Cidade {customerForm.entrega !== "pickup" && <span className="text-[#A88334]">*</span>}
                        </label>
                        <input 
                          type="text"
                          placeholder="Cidade"
                          className="w-full bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl px-4 py-3.5 text-sm font-semibold text-[#1B2537] outline-none focus:border-[#0F2C59] transition-colors"
                          value={customerForm.cidade}
                          onChange={(e) => {
                            setStep2Error(null);
                            setCustomerForm({ ...customerForm, cidade: e.target.value });
                          }}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1">Complemento</label>
                        <input 
                          type="text"
                          placeholder="Apto, bloco..."
                          className="w-full bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl px-4 py-3.5 text-sm font-semibold text-[#1B2537] outline-none focus:border-[#0F2C59] transition-colors"
                          value={customerForm.complemento}
                          onChange={(e) => {
                            setStep2Error(null);
                            setCustomerForm({ ...customerForm, complemento: e.target.value });
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Identificação automática de pendências financeiras e validação de titularidade */}
                {pendingLookupLoading && (
                  <div className="mt-5 p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#D4AF37]/30 flex items-center gap-2.5 text-xs font-semibold text-[#0F2C59]">
                    <Loader2 size={15} className="animate-spin text-[#A88334] shrink-0" />
                    <span>Verificando histórico cadastral...</span>
                  </div>
                )}

                {!pendingLookupLoading && pendingLookupStatus === "awaiting_cpf_confirmation" && (
                  <div className="mt-5 p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#D4AF37]/40 flex items-start gap-2.5 text-xs text-[#1B2537]">
                    <ShieldCheck size={16} className="text-[#A88334] shrink-0 mt-0.5" />
                    <span>
                      {pendingLookupMessage ||
                        "Encontramos um cadastro com nome ou WhatsApp semelhante. Informe seu CPF/CNPJ para validar sua titularidade com segurança."}
                    </span>
                  </div>
                )}

                {!pendingLookupLoading && pendingLookupStatus === "ambiguous_department_review" && (
                  <div className="mt-5 p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#0F2C59]/25 flex items-start gap-2.5 text-xs text-[#1B2537]">
                    <ShieldCheck size={16} className="text-[#0F2C59] shrink-0 mt-0.5" />
                    <span>
                      {pendingLookupMessage ||
                        "Este CNPJ possui mais de uma secretaria ou departamento cadastrado. Seu pedido seguirá normalmente para conferência administrativa do vínculo — nenhuma pendência de outra unidade será cobrada automaticamente."}
                    </span>
                  </div>
                )}

                {!pendingLookupLoading && pendingLookupStatus === "ownership_verification_required" && (
                  <div
                    role="alert"
                    className="mt-5 p-4 sm:p-5 rounded-2xl bg-amber-50/90 border-2 border-amber-400 space-y-4"
                  >
                    <div className="flex items-start gap-2.5">
                      <ShieldAlert size={19} className="text-amber-700 shrink-0 mt-0.5" />
                      <div className="space-y-1 text-xs text-amber-950">
                        <p className="font-bold text-sm text-[#0F2C59]">
                          Confirmação de titularidade necessária
                        </p>
                        <p className="leading-relaxed">
                          Identificamos pendências financeiras vinculadas ao CPF/CNPJ informado
                          {pendingMaskedName ? (
                            <>
                              {" "}
                              (cadastro <strong>{pendingMaskedName}</strong>)
                            </>
                          ) : null}
                          . Para sua segurança, confirme sua titularidade antes de exibirmos os valores em aberto ou seguirmos para o pagamento.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {/* Opção 1: Sessão autenticada vinculada ao cadastro */}
                      <div className="rounded-xl bg-white border border-amber-300/80 p-3.5 space-y-2.5">
                        <div className="flex items-center gap-2 text-xs font-bold text-[#0F2C59]">
                          <LogIn size={15} className="text-[#A88334] shrink-0" />
                          <span>1. Entrar na conta vinculada</span>
                        </div>
                        <p className="text-[11px] text-[#1B2537]/80 leading-relaxed">
                          {pendingVerificationHints?.hasRegisteredEmail ? (
                            <>
                              Use a conta Google do e-mail cadastrado{" "}
                              <strong className="text-[#0F2C59]">{pendingVerificationHints.maskedEmail}</strong> para liberar automaticamente.
                            </>
                          ) : (
                            <>
                              Se você já possui uma conta vinculada ao seu cadastro, entre com o Google para confirmar automaticamente.
                            </>
                          )}
                        </p>
                        {firebaseUser?.email && (
                          <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5">
                            Sessão atual ({firebaseUser.email}) não corresponde ao cadastro deste CPF/CNPJ.
                          </p>
                        )}
                        <button
                          type="button"
                          disabled={googleSignInLoading || pendingLookupLoading}
                          onClick={handleGoogleOwnershipSignIn}
                          className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer"
                        >
                          {googleSignInLoading ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <ShieldCheck size={14} />
                          )}
                          {firebaseUser?.email ? "Trocar conta Google" : "Entrar com minha conta Google"}
                        </button>
                      </div>

                      {/* Opção 2: Código de 6 dígitos ou link enviado ao contato previamente cadastrado */}
                      <div className="rounded-xl bg-white border border-amber-300/80 p-3.5 space-y-2.5">
                        <div className="flex items-center gap-2 text-xs font-bold text-[#0F2C59]">
                          <KeyRound size={15} className="text-[#A88334] shrink-0" />
                          <span>2. Código ou link no contato cadastrado</span>
                        </div>
                        <p className="text-[11px] text-[#1B2537]/80 leading-relaxed">
                          Enviamos um código de 6 dígitos e um link de confirmação exclusivamente para o contato já registrado no seu cadastro:
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {pendingVerificationHints?.hasRegisteredPhone && (
                            <button
                              type="button"
                              disabled={Boolean(challengeSendingChannel) || challengeResendSeconds > 0}
                              onClick={() => handleRequestOwnershipChallenge("whatsapp")}
                              className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-[11px] font-bold transition-colors cursor-pointer"
                            >
                              {challengeSendingChannel === "whatsapp" ? (
                                <Loader2 size={13} className="animate-spin" />
                              ) : (
                                <MessageCircle size={13} />
                              )}
                              <span>
                                WhatsApp {pendingVerificationHints.maskedPhone}
                              </span>
                            </button>
                          )}
                          {pendingVerificationHints?.hasRegisteredEmail && (
                            <button
                              type="button"
                              disabled={Boolean(challengeSendingChannel) || challengeResendSeconds > 0}
                              onClick={() => handleRequestOwnershipChallenge("email")}
                              className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#FAF8F5] hover:bg-[#F3ECDF] border border-[#D4AF37]/50 disabled:opacity-50 text-[#0F2C59] text-[11px] font-bold transition-colors cursor-pointer"
                            >
                              {challengeSendingChannel === "email" ? (
                                <Loader2 size={13} className="animate-spin" />
                              ) : (
                                <Mail size={13} className="text-[#A88334]" />
                              )}
                              <span>
                                E-mail {pendingVerificationHints.maskedEmail}
                              </span>
                            </button>
                          )}
                        </div>
                        {!pendingVerificationHints?.hasRegisteredPhone &&
                          !pendingVerificationHints?.hasRegisteredEmail && (
                            <p className="text-[11px] text-[#A88334] font-semibold">
                              Nenhum contato verificado foi encontrado no cadastro anterior. Fale com o ateliê pelo WhatsApp para atualizar seu cadastro.
                            </p>
                          )}
                        {challengeResendSeconds > 0 && (
                          <p className="text-[11px] text-[#1B2537]/65 tabular-nums">
                            Novo envio disponível em {challengeResendSeconds}s.
                          </p>
                        )}
                      </div>
                    </div>

                    {challengeState && (
                      <div className="rounded-xl bg-white border border-[#D4AF37]/40 p-3.5 space-y-3">
                        <div className="space-y-1">
                          <p className="text-xs font-bold text-[#0F2C59]">
                            Confirmação enviada para {challengeState.maskedDestination}
                          </p>
                          <p className="text-[11px] text-[#1B2537]/80 leading-relaxed">
                            {challengeState.message ||
                              "Informe o código de 6 dígitos recebido abaixo ou clique no link de confirmação enviado para o seu contato cadastrado."}
                          </p>
                        </div>

                        <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            placeholder="Código de 6 dígitos"
                            value={challengeCodeInput}
                            onChange={(e) => {
                              setOwnershipVerifyError(null);
                              setChallengeCodeInput(e.target.value.replace(/\D/g, "").slice(0, 6));
                            }}
                            className="sm:max-w-[210px] bg-[#FAF8F5] border border-[#D4AF37]/40 rounded-xl px-4 py-2.5 text-sm font-bold text-[#1B2537] tracking-[0.25em] text-center outline-none focus:border-[#0F2C59] tabular-nums"
                          />
                          <button
                            type="button"
                            disabled={challengeCodeInput.replace(/\D/g, "").length !== 6 || challengeVerifying}
                            onClick={handleVerifyOwnershipCode}
                            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
                          >
                            {challengeVerifying && <Loader2 size={14} className="animate-spin" />}
                            Validar código
                          </button>
                          <button
                            type="button"
                            disabled={challengePolling}
                            onClick={() => pollOwnershipChallengeOnce(false)}
                            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] hover:bg-[#F3ECDF] border border-[#D4AF37]/40 text-[#0F2C59] text-xs font-bold transition-colors cursor-pointer"
                          >
                            <RefreshCw size={13} className={challengePolling ? "animate-spin" : ""} />
                            Já cliquei no link
                          </button>
                        </div>
                      </div>
                    )}

                    {ownershipVerifyInfo && !ownershipVerifyError && (
                      <p className="text-xs font-semibold text-emerald-800">{ownershipVerifyInfo}</p>
                    )}

                    {ownershipVerifyError && (
                      <p className="text-xs font-semibold text-[#A88334]">{ownershipVerifyError}</p>
                    )}
                  </div>
                )}

                {!pendingLookupLoading &&
                  pendingLookupStatus === "confirmed_with_pending" &&
                  effectivePendingAmount > 0 &&
                  effectivePendingOrders.length > 0 && (
                    <div
                      role="alert"
                      className="mt-5 rounded-2xl border-2 border-[#FF1E38] bg-[#FFF5F6] shadow-[0_0_18px_rgba(255,30,56,0.28)] p-4 sm:p-5 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <AlertCircle size={19} className="text-[#FF1E38] shrink-0 mt-0.5" />
                          <div className="space-y-1">
                            <p className="text-xs font-extrabold uppercase tracking-wider text-[#B8001F]">
                              Pendência Financeira Identificada
                            </p>
                            <p className="text-xs sm:text-sm font-bold text-[#7A0014] leading-snug">
                              Esse valor consta em aberto e será somado nessa compra atual.
                            </p>
                          </div>
                        </div>
                        <span className="text-base sm:text-lg font-black text-[#D90429] tabular-nums shrink-0">
                          {formatCurrency(effectivePendingAmount)}
                        </span>
                      </div>

                      <div className="bg-white/95 rounded-xl border border-[#FF1E38]/30 divide-y divide-[#FF1E38]/15 px-3.5">
                        {effectivePendingOrders.map((pend) => (
                          <div
                            key={pend.orderId}
                            className="py-2.5 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-[#1B2537] tabular-nums">
                                Pedido #{pend.code}
                              </p>
                              {pend.paidAmount > 0 ? (
                                <p className="text-[11px] text-[#1B2537]/70 tabular-nums">
                                  Total {formatCurrency(pend.originalTotal)} · Já pago{" "}
                                  {formatCurrency(pend.paidAmount)}
                                </p>
                              ) : (
                                <p className="text-[11px] text-[#1B2537]/70">
                                  Saldo total em aberto
                                </p>
                              )}
                            </div>
                            <span className="font-black text-[#D90429] tabular-nums shrink-0">
                              {formatCurrency(pend.remainingAmount)}
                            </span>
                          </div>
                        ))}
                      </div>

                      <p className="text-[11px] text-[#7A0014]/85 leading-relaxed">
                        Na próxima etapa você poderá conferir separadamente o valor desta compra, o saldo pendente anterior e o valor total consolidado antes de pagar.
                      </p>
                    </div>
                  )}

                <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <button
                    type="button"
                    onClick={() => {
                      setStep2Error(null);
                      setCustomerForm({ ...customerForm, entrega: "delivery" });
                      if (order?.source !== "admin") {
                        setFreight(localDeliveryFee);
                      }
                    }}
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer ${
                      customerForm.entrega !== "pickup"
                        ? "bg-[#FAF8F5] border-[#0F2C59] ring-1 ring-[#0F2C59]/20"
                        : "bg-white border-[#D4AF37]/25 hover:bg-[#FAF8F5]"
                    }`}
                  >
                    <p className="text-xs font-bold text-[#0F2C59] flex items-center gap-2">
                      <Truck size={15} className="text-[#A88334]" /> Entrega — {formatCurrency(localDeliveryFee)}
                    </p>
                    <p className="text-[11px] text-[#1B2537]/70 mt-1 tabular-nums">
                      Somente para {configuredCity}/{configuredState}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStep2Error(null);
                      setCustomerForm({ ...customerForm, entrega: "pickup" });
                    }}
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer ${
                      customerForm.entrega === "pickup"
                        ? "bg-[#FAF8F5] border-[#0F2C59] ring-1 ring-[#0F2C59]/20"
                        : "bg-white border-[#D4AF37]/25 hover:bg-[#FAF8F5]"
                    }`}
                  >
                    <p className="text-xs font-bold text-[#0F2C59] flex items-center gap-2">
                      <Package size={15} className="text-[#A88334]" /> Retirada no ateliê
                    </p>
                    <p className="text-[11px] text-[#1B2537]/70 mt-1">
                      Seg a Sex grátis · Sáb, Dom e feriados R$ 10,00 · 18h às 21h
                    </p>
                  </button>
                </div>

                {customerForm.entrega === "pickup" && (
                  <div className="mt-5 p-4 sm:p-5 rounded-2xl bg-[#FAF8F5] border border-[#D4AF37]/30 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-bold text-[#0F2C59] flex items-center gap-2">
                        <Calendar size={15} className="text-[#A88334]" /> Agendamento de Retirada no Ateliê
                      </p>
                      <span className="text-[10px] font-bold text-[#A88334] uppercase tracking-wider">
                        {configuredCity}/{configuredState} · 18h às 21h
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider block">
                        Selecione a Data no Calendário <span className="text-[#A88334]">*</span>
                      </label>
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                        <input
                          type="date"
                          required
                          value={retiradaDate}
                          min={order?.id && order?.retiradaDate && order.retiradaDate === retiradaDate ? undefined : minPickupDateIso}
                          onChange={(e) => {
                            setStep2Error(null);
                            setRetiradaDate(e.target.value);
                          }}
                          className="bg-white border border-[#D4AF37]/40 rounded-xl px-4 py-2.5 text-sm font-semibold text-[#1B2537] outline-none focus:border-[#0F2C59] tabular-nums"
                        />
                        <span className="text-[11px] text-[#1B2537]/70">
                          Segunda a sexta: gratuito · Sábado, domingo ou feriado: + R$ 10,00
                        </span>
                      </div>
                      <p className="text-[11px] text-[#0F2C59]/80 flex items-center gap-1.5">
                        <Clock size={12} className="text-[#A88334] shrink-0" />
                        {orderLeadTime.isPending ? (
                          <span>
                            <strong>Prazo de produção a confirmar</strong> (contagem inicia após confirmação do pagamento).
                            {orderLeadTime.minSchedulingDays > 0 && ` Data mínima para retirada: ${formatPickupDateBR(minPickupDateIso)}.`}
                          </span>
                        ) : (
                          <span>
                            Prazo de produção: <strong>{orderLeadTime.label}</strong> após confirmação do pagamento. Retirada liberada a partir de <strong>{formatPickupDateBR(minPickupDateIso)}</strong>.
                          </span>
                        )}
                      </p>

                      <div className="flex flex-wrap gap-2 pt-1">
                        {availablePickupDates.map((d) => {
                          const isSelected = retiradaDate === d.iso;
                          return (
                            <button
                              key={d.iso}
                              type="button"
                              onClick={() => {
                                setStep2Error(null);
                                setRetiradaDate(d.iso);
                              }}
                              title={d.holidayName ? `Feriado: ${d.holidayName} (+ R$ 10,00)` : d.hasExtraFee ? "Fim de semana (+ R$ 10,00)" : "Retirada gratuita"}
                              className={`px-3 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer tabular-nums flex items-center gap-1.5 ${
                                isSelected
                                  ? "bg-[#0F2C59] text-white border-[#0F2C59]"
                                  : d.hasExtraFee
                                    ? "bg-amber-50/70 text-[#1B2537] border-amber-300/80 hover:border-[#0F2C59]/50"
                                    : "bg-white text-[#1B2537] border-[#D4AF37]/30 hover:border-[#0F2C59]/50"
                              }`}
                            >
                              <span>{d.weekdayLabel} · {d.label}</span>
                              {d.hasExtraFee && (
                                <span className={`text-[10px] font-bold whitespace-nowrap ${isSelected ? "text-amber-200" : "text-amber-700"}`}>
                                  +R$ 10,00
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {retiradaDate && pickupEvaluation.isValidDate && pickupEvaluation.hasExtraFee && (
                      <div
                        role="status"
                        className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold flex items-start gap-2.5"
                      >
                        <AlertCircle size={16} className="text-amber-700 shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <p>{PICKUP_EXTRA_FEE_NOTICE}</p>
                          {pickupEvaluation.holidayName && (
                            <p className="text-[11px] font-medium text-amber-800">
                              Feriado considerado ({configuredCity}/{configuredState}): {pickupEvaluation.holidayName}.
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {retiradaDate && pickupEvaluation.isValidDate && !pickupEvaluation.hasExtraFee && (
                      <div className="p-3 rounded-xl bg-emerald-50/80 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                        <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                        <span>Retirada gratuita em dia útil ({formatPickupDateBR(retiradaDate)}).</span>
                      </div>
                    )}

                    <div className="space-y-2">
                      <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider block">
                        Selecione o Horário (18h às 21h) <span className="text-[#A88334]">*</span>
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {availablePickupHours.map((hour) => {
                          const slotKey = retiradaDate ? `${retiradaDate}_${hour}` : "";
                          const isOwnSlot = order?.retiradaDate === retiradaDate && order?.retiradaTime === hour;
                          const isTaken = Boolean(retiradaDate && occupiedPickupSlots.includes(slotKey) && !isOwnSlot);
                          const isSelected = retiradaTime === hour;
                          return (
                            <button
                              key={hour}
                              type="button"
                              disabled={!retiradaDate || isTaken}
                              onClick={() => {
                                setStep2Error(null);
                                setRetiradaTime(hour);
                              }}
                              className={`px-3.5 py-2 rounded-xl border text-xs font-bold transition-all tabular-nums ${
                                isTaken
                                  ? "bg-slate-100 text-slate-400 border-slate-200 line-through cursor-not-allowed"
                                  : isSelected
                                    ? "bg-[#0F2C59] text-white border-[#0F2C59] cursor-pointer"
                                    : "bg-white text-[#1B2537] border-[#D4AF37]/30 hover:border-[#0F2C59]/50 cursor-pointer disabled:opacity-50"
                              }`}
                            >
                              {hour}{isTaken ? " (Ocupado)" : ""}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                <div className="mt-6 space-y-4">
                   <div className="space-y-2">
                      <label className="text-[10px] font-bold text-[#0F2C59]/80 uppercase tracking-wider ml-1">Observações do Pedido</label>
                      <textarea 
                        rows={3}
                        className="w-full bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl px-5 py-3.5 text-sm font-medium outline-none focus:border-[#0F2C59] resize-none"
                        value={customerForm.observacoes}
                        onChange={(e) => setCustomerForm({...customerForm, observacoes: e.target.value})}
                        placeholder="Ex: Cor da fita, detalhes extras, horário preferencial..."
                      />
                    </div>
                </div>

                {step2Error && (
                  <div
                    ref={step2ErrorRef}
                    role="alert"
                    className="mt-6 p-4 rounded-2xl bg-[#FAF8F5] border border-[#A88334]/50 text-[#0F2C59] text-xs font-semibold flex items-center gap-2.5"
                  >
                    <AlertCircle size={16} className="text-[#A88334] shrink-0" />
                    <span>{step2Error}</span>
                  </div>
                )}

                <div className="mt-8 flex justify-end">
                  <button
                    type="button"
                    onClick={handleSaveStep2}
                    disabled={saving}
                    className="px-10 py-4 bg-[#0F2C59] hover:bg-[#163B75] disabled:opacity-60 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-3 shadow-md cursor-pointer"
                  >
                    {saving ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        <span>Salvando Pedido...</span>
                      </>
                    ) : (
                      <>
                        <span>Continuar para Pagamento</span>
                        <ArrowRight size={16} />
                      </>
                    )}
                  </button>
                </div>
              </section>
            </div>
            <div className="space-y-6">
              {renderFinancialSummary(true)}
              {renderProductList(true)}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 sm:gap-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
            <div className="xl:col-span-2 space-y-5">
              <div className="flex justify-start w-full">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="text-xs font-bold text-[#0F2C59] hover:text-[#A88334] flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <ChevronLeft size={15} /> Voltar para Dados e Frete
                </button>
              </div>

              <section className="bg-white rounded-3xl p-5 sm:p-8 border border-[#D4AF37]/25 shadow-sm text-left flex flex-col justify-start space-y-6">
                <div className="text-center space-y-2">
                  <div className="inline-flex p-4 rounded-full bg-[#F3ECDF] text-[#0F2C59] mx-auto border border-[#D4AF37]/30">
                    <CreditCard size={28} />
                  </div>
                  <p className="text-[11px] font-bold uppercase tracking-widest text-[#A88334]">
                    Etapa 3 · Pagamento via Mercado Pago
                  </p>
                  <h2 className="whitespace-nowrap text-[clamp(1.05rem,2.5vw,1.5rem)] font-bold text-[#0F2C59] tracking-tight">
                    Resumo e Pagamento Integral
                  </h2>
                  <p className="text-[#1B2537]/75 text-xs leading-relaxed max-w-xl mx-auto">
                    O pagamento corresponde a 100% do valor final do pedido. Assim que aprovado pelo Mercado Pago, seu pedido é liberado imediatamente para produção.
                  </p>
                </div>

                {payingError && (
                  <div className="p-3 bg-red-50 text-red-700 border border-red-200 rounded-xl text-center text-xs font-medium">
                    {payingError}
                  </div>
                )}

                {pendingBalanceSyncNotice && (
                  <div
                    role="status"
                    className="p-3.5 bg-amber-50 text-amber-950 border border-amber-300 rounded-xl text-xs font-semibold flex items-start gap-2.5"
                  >
                    <AlertCircle size={16} className="text-amber-700 shrink-0 mt-0.5" />
                    <span>{pendingBalanceSyncNotice}</span>
                  </div>
                )}

                {effectivePendingAmount > 0 && effectivePendingOrders.length > 0 && (
                  <div
                    role="alert"
                    className="rounded-2xl border-2 border-[#FF1E38] bg-[#FFF5F6] shadow-[0_0_20px_rgba(255,30,56,0.3)] p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <AlertCircle size={20} className="text-[#FF1E38] shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <p className="text-xs font-extrabold uppercase tracking-wider text-[#B8001F]">
                            Saldo Pendente de Compras Anteriores
                          </p>
                          <p className="text-xs sm:text-sm font-bold text-[#7A0014] leading-snug">
                            Esse valor consta em aberto e será somado nessa compra atual.
                          </p>
                        </div>
                      </div>
                      <span className="text-base sm:text-xl font-black text-[#D90429] tabular-nums shrink-0">
                        + {formatCurrency(effectivePendingAmount)}
                      </span>
                    </div>

                    <div className="bg-white rounded-xl border border-[#FF1E38]/30 divide-y divide-[#FF1E38]/15 px-3.5">
                      {effectivePendingOrders.map((pend) => (
                        <div
                          key={pend.orderId}
                          className="py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-[#1B2537] tabular-nums">
                              Pedido #{pend.code}
                            </p>
                            {pend.paidAmount > 0 ? (
                              <p className="text-[11px] text-[#1B2537]/70 tabular-nums">
                                Valor original {formatCurrency(pend.originalTotal)} · Já pago{" "}
                                {formatCurrency(pend.paidAmount)}
                              </p>
                            ) : (
                              <p className="text-[11px] text-[#1B2537]/70">
                                Saldo restante em aberto
                              </p>
                            )}
                          </div>
                          <span className="font-black text-[#D90429] tabular-nums shrink-0">
                            {formatCurrency(pend.remainingAmount)}
                          </span>
                        </div>
                      ))}
                    </div>

                    <p className="text-[11px] text-[#7A0014]/85 leading-relaxed">
                      Após a aprovação oficial do Mercado Pago, o pedido atual será liberado e todos os pedidos anteriores listados acima serão quitados automaticamente.
                    </p>
                  </div>
                )}

                <div className="rounded-2xl border border-[#D4AF37]/35 bg-[#FAF8F5] p-5 sm:p-6 space-y-4">
                  {/* Produtos e quantidades */}
                  <div className="space-y-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#A88334]">
                      Produtos e Quantidades
                    </p>
                    <div className="divide-y divide-[#D4AF37]/15 bg-white rounded-xl border border-[#D4AF37]/20 px-4">
                      {items.map((item, idx) => {
                        const itemTotals = computeOrderItemTotals(item);
                        return (
                          <div key={item.id || idx} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <p className="font-bold text-[#1B2537]">
                                <span className="tabular-nums">{item.quantity}x</span> {item.product_name}
                              </p>
                              {item.selectedVariation && (
                                <p className="text-[11px] text-[#0F2C59]/80">{item.selectedVariation}</p>
                              )}
                              {Array.isArray(item.selectedAddons) && item.selectedAddons.length > 0 && (
                                <p className="text-[11px] text-[#A88334] mt-0.5">
                                  Adicionais: {item.selectedAddons.map((a) => `${a.quantity}x ${a.name}`).join(", ")}
                                </p>
                              )}
                            </div>
                            <span className="font-bold text-[#0F2C59] tabular-nums shrink-0">
                              {formatCurrency(itemTotals.baseUnitPrice * itemTotals.itemQty)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Detalhamento financeiro */}
                  <div className="bg-white rounded-xl border border-[#D4AF37]/20 p-4 space-y-2.5 text-xs">
                    <div className="flex justify-between text-[#1B2537]/80">
                      <span>Subtotal dos produtos</span>
                      <span className="font-bold text-[#1B2537] tabular-nums">
                        {formatCurrency(productsOnlySubtotal)}
                      </span>
                    </div>

                    {totalAddonsAmount > 0 && (
                      <div className="flex justify-between text-[#1B2537]/80">
                        <span>Adicionais selecionados</span>
                        <span className="font-bold text-[#1B2537] tabular-nums">
                          + {formatCurrency(totalAddonsAmount)}
                        </span>
                      </div>
                    )}

                    {discount > 0 && (
                      <div className="flex justify-between text-emerald-700 font-semibold">
                        <span>Descontos</span>
                        <span className="tabular-nums">
                          - {formatCurrency(discount)}
                        </span>
                      </div>
                    )}

                    {isPickupSelected ? (
                      <div className="flex justify-between text-[#1B2537]/80">
                        <span>
                          {pickupFee > 0
                            ? `Taxa de retirada${pickupEvaluation.holidayName ? ` (${pickupEvaluation.holidayName})` : " (fim de semana/feriado)"}`
                            : "Retirada no ateliê (Seg a Sex)"}
                        </span>
                        <span className={`font-bold tabular-nums ${pickupFee > 0 ? "text-amber-700" : "text-emerald-700"}`}>
                          {pickupFee > 0 ? `+ ${formatCurrency(pickupFee)}` : "Grátis"}
                        </span>
                      </div>
                    ) : (
                      <div className="flex justify-between text-[#1B2537]/80">
                        <span>Frete / Entrega local</span>
                        <span className="font-bold text-[#1B2537] tabular-nums">
                          {effectiveFreight > 0 ? `+ ${formatCurrency(effectiveFreight)}` : "Grátis"}
                        </span>
                      </div>
                    )}

                    <div className="border-t border-[#D4AF37]/20 pt-2.5 flex items-center justify-between">
                      <span className="font-bold text-[#1B2537]">Valor da compra atual</span>
                      <span className="font-bold text-[#0F2C59] tabular-nums">
                        {formatCurrency(total)}
                      </span>
                    </div>

                    {effectivePendingAmount > 0 && (
                      <div className="flex items-center justify-between text-[#D90429] font-bold bg-[#FFF5F6] border border-[#FF1E38]/40 rounded-lg px-3 py-2">
                        <span>Valor pendente de compras anteriores</span>
                        <span className="tabular-nums">
                          + {formatCurrency(effectivePendingAmount)}
                        </span>
                      </div>
                    )}

                    <div className="border-t border-[#D4AF37]/25 pt-3 flex items-center justify-between">
                      <span className="text-sm font-bold text-[#0F2C59]">Valor total a pagar</span>
                      <span className="text-xl font-black text-[#0F2C59] tabular-nums">
                        {formatCurrency(effectiveConsolidatedTotal)}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleProcessedPayment(false)}
                    disabled={isPaying}
                    className="w-full min-h-[52px] py-3.5 px-6 bg-[#0F2C59] hover:bg-[#163B75] disabled:opacity-50 text-white font-bold text-xs sm:text-sm uppercase tracking-wider rounded-xl transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Lock size={16} />
                    <span>
                      {isPaying
                        ? "Conectando ao Mercado Pago..."
                        : `Realizar pagamento (${formatCurrency(effectiveConsolidatedTotal)})`}
                    </span>
                  </button>

                  {order?.id && !isPaid && (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowPixCheckoutPanel((prev) => !prev)}
                        className="w-full min-h-[48px] py-3 px-6 bg-[#FAF8F5] hover:bg-[#F3ECDF] border border-[#D4AF37]/50 text-[#0F2C59] font-bold text-xs sm:text-sm uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <QrCode size={16} className="text-[#A88334]" />
                        <span>
                          {showPixCheckoutPanel
                            ? "Ocultar QR Code PIX"
                            : `Pagar com PIX — QR Code (${formatCurrency(effectiveConsolidatedTotal)})`}
                        </span>
                      </button>

                      {showPixCheckoutPanel && (
                        <OrderPixPaymentPanel
                          orderId={order.id}
                          orderCode={order.code}
                          checkoutToken={
                            activeCheckoutTokenRef.current ||
                            resolveCheckoutTokenForOrder(order.id, window.location.search)
                          }
                          autoPoll
                          compact
                          onPaymentApproved={() => {
                            setIsPaid(true);
                            setPaymentRedirectStatus("success");
                            setShowPixCheckoutPanel(false);
                          }}
                        />
                      )}
                    </>
                  )}

                  <p className="text-[11px] text-center text-[#1B2537]/65 leading-relaxed">
                    Ambiente seguro Mercado Pago (Pix ou cartão). O valor cobrado é revalidado automaticamente pelo nosso servidor antes do pagamento.
                  </p>
                </div>
              </section>

              {/* Revisão rápida dos dados nesta etapa */}
              <section className="bg-white rounded-3xl p-5 sm:p-8 border border-[#D4AF37]/20 shadow-sm text-left space-y-5">
                <h3 className="whitespace-nowrap text-[clamp(0.95rem,2vw,1.1rem)] font-bold text-[#0F2C59] pb-3 border-b border-[#D4AF37]/20 flex items-center gap-2.5">
                  <FileText size={16} className="text-[#A88334]" /> Conferência dos Dados Informados
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-bold text-[#A88334] uppercase tracking-wider">Cliente</p>
                    <p className="font-bold text-[#1B2537]">{customerForm.nome || "Não informado"}</p>
                    <p className="text-[#1B2537]/75">{customerForm.contato || "Sem contato"}</p>
                    {customerForm.cpfCnpj && <p className="text-[#1B2537]/75 font-mono">{customerForm.cpfCnpj}</p>}
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-bold text-[#A88334] uppercase tracking-wider">Entrega / Retirada</p>
                    <p className="font-bold text-[#1B2537]">
                      {isPickupSelected
                        ? `Retirada no ateliê${retiradaDate && retiradaTime ? ` (${formatPickupDateBR(retiradaDate)} às ${retiradaTime})` : ""}${pickupFee > 0 ? ` · + ${formatCurrency(pickupFee)}` : " · Grátis"}`
                        : `Entrega Local — ${formatCurrency(effectiveFreight)}`}
                    </p>
                    {customerForm.entrega !== "pickup" && (
                      <p className="text-[#1B2537]/75">
                        {customerForm.endereco || "Endereço não informado"}
                        {customerForm.numero ? `, ${customerForm.numero}` : ""}
                        {customerForm.bairro ? ` — ${customerForm.bairro}` : ""}
                        {customerForm.cidade ? ` — ${customerForm.cidade}` : ""}
                        {customerForm.estado ? `/${customerForm.estado}` : ""}
                        {customerForm.cep ? ` · CEP ${customerForm.cep}` : ""}
                      </p>
                    )}
                    <p className={`text-[11px] font-medium pt-0.5 flex items-center gap-1.5 ${orderLeadTime.isPending ? "text-amber-700" : "text-[#0F2C59]"}`}>
                      <Clock size={12} className="shrink-0 text-[#A88334]" />
                      <span>
                        {orderLeadTime.isPending
                          ? "Prazo de produção a confirmar (início após confirmação do pagamento)"
                          : `Prazo de produção: ${orderLeadTime.label} (início após confirmação do pagamento)`}
                      </span>
                    </p>
                  </div>
                </div>
              </section>
            </div>

            <div className="space-y-6">
              {renderFinancialSummary(true)}
              {renderProductList(true)}
            </div>
          </div>
        )}

        {step === 4 && (
          paymentRedirectStatus === "failure" && order?.paymentStatus !== "paid" ? (
            <div className="max-w-3xl mx-auto bg-white rounded-3xl border border-red-200 p-6 sm:p-10 text-center space-y-6 shadow-sm animate-in fade-in duration-300">
              <div className="w-16 h-16 bg-red-50 rounded-full flex items-center justify-center text-red-600 mx-auto">
                <AlertCircle size={36} />
              </div>
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-widest text-red-600">
                  Pagamento Não Aprovado
                </p>
                <h2 className="whitespace-nowrap text-[clamp(1.05rem,2.6vw,1.5rem)] font-bold text-[#0F2C59] tracking-tight">
                  Não foi possível concluir o pagamento
                </h2>
                <p className="text-xs sm:text-sm text-[#1B2537]/75 max-w-md mx-auto leading-relaxed">
                  {paymentMismatchError
                    ? paymentMismatchError
                    : <>A transação para o pedido <strong>#{order?.code || ""}</strong> não foi autorizada. Você pode tentar novamente usando o mesmo pedido, sem criar duplicidade.</>}
                </p>
              </div>
              <div className="pt-2 flex flex-col sm:flex-row gap-3 justify-center">
                <button
                  type="button"
                  onClick={() => {
                    setPaymentRedirectStatus(null);
                    setPaymentMismatchError(null);
                    setIsPaid(false);
                    setStep(3);
                  }}
                  className="bg-[#0F2C59] hover:bg-[#163B75] text-white font-bold text-xs uppercase tracking-wider py-3.5 px-7 rounded-xl transition-all shadow-sm cursor-pointer"
                >
                  Tentar pagamento novamente
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/")}
                  className="bg-[#F3ECDF] hover:bg-[#EAE0CC] text-[#0F2C59] font-bold text-xs uppercase tracking-wider py-3.5 px-7 rounded-xl transition-all cursor-pointer"
                >
                  Voltar ao Catálogo
                </button>
              </div>
            </div>
          ) : (
            <div className="max-w-4xl mx-auto bg-white rounded-3xl border border-[#D4AF37]/30 p-5 sm:p-10 space-y-7 shadow-sm animate-in fade-in duration-300">
              <div className="text-center space-y-3">
                <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto ${
                  order?.paymentStatus === "paid" || (isLegacySignalOrder(order) && order?.paymentStatus === "partial")
                    ? "bg-[#F3ECDF] text-[#0F2C59] border border-[#D4AF37]/40"
                    : "bg-amber-50 text-amber-600 border border-amber-200"
                }`}>
                  {order?.paymentStatus === "paid" || (isLegacySignalOrder(order) && order?.paymentStatus === "partial")
                    ? <CheckCircle2 size={34} className="text-emerald-600" />
                    : <Clock size={34} />}
                </div>
                <p className="text-[11px] font-bold uppercase tracking-widest text-[#A88334]">
                  Etapa 4 · Finalização do Pedido
                </p>
                <h2 className="whitespace-nowrap text-[clamp(1.05rem,2.6vw,1.5rem)] font-bold text-[#0F2C59] tracking-tight">
                  {order?.paymentStatus === "paid"
                    ? "Pagamento Confirmado! Pedido Liberado"
                    : isLegacySignalOrder(order) && order?.paymentStatus === "partial"
                      ? "Pedido Legado em Andamento"
                      : "Aguardando Confirmação do Pagamento"}
                </h2>
                <p className="text-xs sm:text-sm text-[#1B2537]/75 max-w-xl mx-auto leading-relaxed">
                  {order?.paymentStatus === "paid"
                    ? <>Seu pagamento integral do pedido <strong>#{order?.code || "NOVO"}</strong> foi confirmado e ele já está liberado para produção. Envie o resumo para o WhatsApp oficial da Madrinha.</>
                    : <>Seu pedido <strong>#{order?.code || "NOVO"}</strong> está aguardando a confirmação oficial do Mercado Pago. Assim que aprovado, será liberado automaticamente para produção.</>}
                </p>
              </div>

              {/* Bloco de Cards Surpresa para compras acima de R$ 500 com pagamento confirmado */}
              {total > SURPRISE_CARD_MIN_TOTAL &&
                (order?.paymentStatus === "paid" || (isLegacySignalOrder(order) && order?.paymentStatus === "partial")) &&
                (order?.roulettePrize || prizesPool.length > 0) && (
                <div className="bg-[#F3ECDF] border border-[#D4AF37]/40 rounded-2xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 text-left">
                    <div className="w-12 h-12 rounded-2xl bg-white border border-[#D4AF37]/30 flex items-center justify-center text-[#A88334] shrink-0">
                      <Gift size={24} />
                    </div>
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-[#0F2C59]">
                        {order?.roulettePrize ? "Brinde Exclusivo Revelado" : "Você liberou os Cards Surpresa!"}
                      </p>
                      <p className="text-xs text-[#1B2537]/80 mt-0.5">
                        {order?.roulettePrize
                          ? `Parabéns! Seu brinde "${order.roulettePrize}" já está vinculado ao pedido.`
                          : prizesPool.length === 1
                            ? "Compras acima de R$ 500,00 ganham 1 card surpresa exclusivo."
                            : `Compras acima de R$ 500,00 ganham 1 escolha entre ${prizesPool.length} cards surpresa.`}
                      </p>
                    </div>
                  </div>
                  {!order?.roulettePrize && !order?.roulettePlayed && prizesPool.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setIsSurpriseModalOpen(true)}
                      className="px-6 py-3 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] text-white text-xs font-bold uppercase tracking-wider shrink-0 transition-all shadow-sm cursor-pointer"
                    >
                      Escolher Card Surpresa
                    </button>
                  )}
                </div>
              )}

              {/* Confirmação de quitação automática de pendências anteriores */}
              {order?.paymentStatus === "paid" && settledPendingOrdersList.length > 0 && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 sm:p-5 space-y-2.5 text-left">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-2">
                      <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                      Pendências anteriores quitadas automaticamente
                    </p>
                    <span className="text-sm font-black text-emerald-800 tabular-nums">
                      {formatCurrency(settledPendingTotalAmount)}
                    </span>
                  </div>
                  <div className="bg-white rounded-xl border border-emerald-200/70 divide-y divide-emerald-100 px-3.5">
                    {settledPendingOrdersList.map((item) => (
                      <div key={item.orderId} className="py-2 flex items-center justify-between text-xs">
                        <span className="font-bold text-[#1B2537] tabular-nums">Pedido #{item.code}</span>
                        <span className="font-bold text-emerald-700 tabular-nums">
                          {formatCurrency(Number(item.settledAmount || 0))} · Quitado
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Resumo Completo do Pedido */}
              <div className="bg-[#FAF8F5] border border-[#D4AF37]/25 p-4 sm:p-6 rounded-2xl space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pb-4 border-b border-[#D4AF37]/20 text-xs">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-[#A88334]">Pedido</p>
                    <p className="font-bold text-[#0F2C59] mt-0.5 tabular-nums">#{order?.code || "NOVO"}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-[#A88334]">Cliente</p>
                    <p className="font-bold text-[#1B2537] mt-0.5">{customerForm.nome || order?.customerName || "Cliente"}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-[#A88334]">Entrega / Retirada</p>
                    <p className="font-bold text-[#1B2537] mt-0.5 tabular-nums">
                      {isPickupSelected
                        ? `Retirada ${retiradaDate ? `${formatPickupDateBR(retiradaDate)} às ${retiradaTime}` : "Agendada"}${pickupFee > 0 ? ` (+ ${formatCurrency(pickupFee)})` : ""}`
                        : `Entrega ${formatCurrency(effectiveFreight)}`}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-[#A88334]">Total / Pago</p>
                    <p className="font-bold text-[#0F2C59] text-sm mt-0.5 tabular-nums">
                      {formatCurrency(order?.paymentStatus === "paid" && settledPendingTotalAmount > 0
                        ? total + settledPendingTotalAmount
                        : effectiveConsolidatedTotal
                      )}
                    </p>
                    {settledPendingTotalAmount > 0 && order?.paymentStatus === "paid" && (
                      <p className="text-[11px] font-semibold text-emerald-700 mt-0.5 tabular-nums">
                        Compra atual {formatCurrency(total)} + Pendências {formatCurrency(settledPendingTotalAmount)}
                      </p>
                    )}
                    {effectivePendingAmount > 0 && order?.paymentStatus !== "paid" && (
                      <p className="text-[11px] font-semibold text-[#D90429] mt-0.5 tabular-nums">
                        Compra atual {formatCurrency(total)} + Pendências {formatCurrency(effectivePendingAmount)}
                      </p>
                    )}
                    {resolveOrderPaidAmount(order) > 0 && resolveOrderRemainingAmount(order) > 0 && (
                      <p className="text-[11px] font-semibold text-[#A88334] mt-0.5 tabular-nums">
                        Pago: {formatCurrency(resolveOrderPaidAmount(order))} · Restante: {formatCurrency(resolveOrderRemainingAmount(order))}
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-[10px] font-bold uppercase text-[#A88334]">Itens e Personalizações</p>
                  <div className="divide-y divide-[#D4AF37]/15">
                    {items.map((item, idx) => {
                      const prod = resolveProductForItem(item);
                      return (
                      <div key={item.id || idx} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-bold text-[#1B2537]">
                            <span className="tabular-nums">{item.quantity}x</span> {item.product_name}
                          </p>
                          {item.selectedVariation && (
                            <p className="text-[11px] text-[#0F2C59]/80 mt-0.5">{item.selectedVariation}</p>
                          )}
                          {item.personalizationValues && Object.keys(item.personalizationValues).length > 0 && (
                            <p className="text-[11px] text-[#1B2537]/70 mt-0.5">
                              {Object.entries(item.personalizationValues)
                                .filter(([, val]) => Boolean(val))
                                .map(([key, val]) => {
                                  const field = (prod?.personalizationSettings || item.personalizationSettings)?.find((s) => s.id === key);
                                  return `${field?.label || key}: ${formatPersonalizationSummaryValue(String(val), field?.type)}`;
                                })
                                .join(" · ")}
                            </p>
                          )}
                          {item.observations && (
                            <p className="text-[11px] text-[#1B2537]/70 mt-0.5 italic">{item.observations}</p>
                          )}
                          {isServiceProduct(item, prod) && (
                            <div className="mt-1 space-y-0.5">
                              {formatServicePersonalizationLines(item).map((srvLine, sIdx) => (
                                <p key={sIdx} className="text-[11px] text-[#0F2C59]/85">
                                  {srvLine}
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                        <span className="font-bold text-[#0F2C59] tabular-nums shrink-0">
                          {formatCurrency((item.current_price || item.retail_price || 0) * item.quantity)}
                        </span>
                      </div>
                    )})}
                  </div>
                </div>
              </div>

              {/* Ações principais: WhatsApp da Madrinha + Copiar Resumo + Acompanhar */}
              <div className="flex flex-col sm:flex-row flex-wrap gap-3 justify-center pt-1">
                <a
                  href={getAtelierWhatsappUrl()}
                  target="_blank"
                  rel="noreferrer"
                  className="min-h-[48px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs uppercase tracking-wider py-3.5 px-7 rounded-xl transition-all shadow-md flex items-center justify-center gap-2.5"
                >
                  <MessageCircle size={18} />
                  <span>Enviar Resumo para o WhatsApp da Madrinha</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(buildWhatsappOrderSummary());
                    setSummaryCopied(true);
                    setTimeout(() => setSummaryCopied(false), 2500);
                  }}
                  className="min-h-[48px] bg-white border border-[#D4AF37]/40 hover:bg-[#FAF8F5] text-[#0F2C59] font-bold text-xs uppercase tracking-wider py-3.5 px-6 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  {summaryCopied ? <Check size={16} className="text-emerald-600" /> : <Copy size={16} />}
                  <span>{summaryCopied ? "Resumo Copiado!" : "Copiar Resumo"}</span>
                </button>
                {order?.code && (
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        order.trackingToken
                          ? `/acompanhar/${encodeURIComponent(order.code)}?t=${encodeURIComponent(order.trackingToken)}`
                          : `/rastreamento?code=${encodeURIComponent(order.code)}`
                      )
                    }
                    className="min-h-[48px] bg-[#0F2C59] hover:bg-[#163B75] text-white font-bold text-xs uppercase tracking-wider py-3.5 px-6 rounded-xl transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>Acompanhar Pedido</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => navigate("/")}
                  className="min-h-[48px] bg-[#F3ECDF] hover:bg-[#EAE0CC] text-[#1B2537] font-bold text-xs uppercase tracking-wider py-3.5 px-6 rounded-xl transition-all cursor-pointer"
                >
                  Voltar ao Catálogo
                </button>
              </div>
            </div>
          )
        )}
      </main>

      <PrizeRouletteModal
        isOpen={isSurpriseModalOpen}
        onClose={() => setIsSurpriseModalOpen(false)}
        onResult={handleSurpriseCardResult}
        prizes={prizesPool}
        companyId={preserveOrDefaultCompanyId(order?.companyId)}
        cardBackImage={siteSettings?.surprise_card_back_image}
        theme={{
          primaryColor: "#0F2C59",
          accentColor: "#D4AF37",
          bg: "bg-[#FAF8F5]",
        }}
      />
    </div>
  );
};
