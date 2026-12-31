import { buildApiUrl } from "@lapallyra/api-client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Store,
  Truck,
  User,
} from "lucide-react";
import {
  orderReviewService,
  OrderReviewApiError,
  type PublicOrderReviewData,
  type PublicOrderReviewItem,
} from "../../services/orderReviewService";
import { formatCPFOrCNPJ, formatPhone } from "@lapallyra/domain-rules";
import { fetchAddressByCep, formatCep } from "@lapallyra/domain-rules";
import { resolvePublicOrderObservations } from "@lapallyra/domain-rules";
import { validateCpfOrCnpj } from "@lapallyra/domain-rules";
import {
  getProductMinPurchaseQty,
} from "@lapallyra/domain-rules";
import {
  formatVariationPriceHint,
  formatVariationStockBadge,
  getOptionAvailabilityForSelection,
  normalizeProductVariations,
  parseVariationSelectionMap,
  resolveVariationSelectionContext,
} from "@lapallyra/domain-rules";
import {
  buildSelectedAddonSnapshot,
  getAddonChargeModeLabel,
  roundCurrency,
} from "@lapallyra/domain-rules";
import {
  calculateOrderProductionLeadTime,
  getMinPickupDateFromLeadTime,
} from "@lapallyra/domain-rules";
import {
  evaluatePickupDate,
  formatPickupDateBR,
  getTodayBrazilISODate,
  PICKUP_TIME_SLOTS,
} from "@lapallyra/domain-rules";
import { buildWhatsappUrl, OFFICIAL_WHATSAPP_CONTACT } from "@lapallyra/domain-rules";
import { openExternalUrl } from "../../lib/openExternal";
import { formatCurrency } from "@lapallyra/domain-rules";
import type { CheckoutAddon, SelectedOrderAddon, ServicePersonalizationGroup } from "@lapallyra/contracts";
import { ServiceHighlightCard } from "../ServiceHighlightCard";
import { ServicePersonalizationGroupsEditor } from "../ServicePersonalizationGroupsEditor";
import {
  isServiceProduct,
  normalizeServicePersonalizationGroups,
  resolveServiceItemPricing,
} from "@lapallyra/domain-rules";

const BRAZILIAN_UFS = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA",
  "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN",
  "RS", "RO", "RR", "SC", "SP", "SE", "TO",
] as const;

export const OrderReviewPage: React.FC = () => {
  const { code } = useParams<{ code: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = (searchParams.get("t") || "").trim();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorStatus, setLoadErrorStatus] = useState<number | null>(null);
  const [loadErrorRetryable, setLoadErrorRetryable] = useState<boolean>(true);
  const [data, setData] = useState<PublicOrderReviewData | null>(null);
  const activeLoadRef = useRef<AbortController | null>(null);

  // Editable form state
  const [customerName, setCustomerName] = useState("");
  const [customerCpfCnpj, setCustomerCpfCnpj] = useState("");
  const [contact, setContact] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [deliveryType, setDeliveryType] = useState<"delivery" | "retirada" | "shipping">("delivery");
  const [customerCep, setCustomerCep] = useState("");
  const [address, setAddress] = useState("");
  const [customerNumber, setCustomerNumber] = useState("");
  const [customerComplement, setCustomerComplement] = useState("");
  const [customerNeighborhood, setCustomerNeighborhood] = useState("");
  const [customerCity, setCustomerCity] = useState("");
  const [customerState, setCustomerState] = useState("");
  const [retiradaDate, setRetiradaDate] = useState("");
  const [retiradaTime, setRetiradaTime] = useState("");
  const [observations, setObservations] = useState("");
  const [customizationName, setCustomizationName] = useState("");
  const [customizationTheme, setCustomizationTheme] = useState("");
  const [customizationColors, setCustomizationColors] = useState("");
  const [customizationArtText, setCustomizationArtText] = useState("");
  const [customizationEventDate, setCustomizationEventDate] = useState("");
  const [customizationNotes, setCustomizationNotes] = useState("");
  const [items, setItems] = useState<PublicOrderReviewItem[]>([]);

  // Auxiliary UI states
  const [occupiedSlots, setOccupiedSlots] = useState<string[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [loadingCep, setLoadingCep] = useState(false);
  const [cepNotice, setCepNotice] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [isStartingPayment, setIsStartingPayment] = useState(false);

  const lastQueriedCepRef = useRef("");
  const numberInputRef = useRef<HTMLInputElement>(null);
  const cpfInputRef = useRef<HTMLInputElement>(null);

  const hydrateFromPayload = useCallback((payload: PublicOrderReviewData) => {
    setData(payload);
    const o = payload.order;
    setCustomerName(o.customerName || "");
    setCustomerCpfCnpj(o.customerCpfCnpj ? formatCPFOrCNPJ(o.customerCpfCnpj) : "");
    setContact(o.contact ? formatPhone(o.contact) : "");
    setCustomerEmail(o.customerEmail || "");
    setDeliveryType(
      o.deliveryType === "retirada"
        ? "retirada"
        : o.deliveryType === "shipping"
          ? "shipping"
          : "delivery"
    );
    setCustomerCep(o.customerCep ? formatCep(o.customerCep) : "");
    setAddress(o.address || "");
    setCustomerNumber(o.customerNumber || "");
    setCustomerComplement(o.customerComplement || "");
    setCustomerNeighborhood(o.customerNeighborhood || "");
    setCustomerCity(o.customerCity || "");
    setCustomerState((o.customerState || "").toUpperCase());
    setRetiradaDate(o.retiradaDate || "");
    setRetiradaTime(o.retiradaTime || "");
    setObservations(resolvePublicOrderObservations(o));
    setCustomizationName(o.customizationName || "");
    setCustomizationTheme(o.customizationTheme || "");
    setCustomizationColors(o.customizationColors || "");
    setCustomizationArtText(o.customizationArtText || "");
    setCustomizationEventDate(o.customizationEventDate || "");
    setCustomizationNotes(o.customizationNotes || "");
    setItems(Array.isArray(o.items) ? o.items : []);
  }, []);

  const loadReview = useCallback(() => {
    activeLoadRef.current?.abort();
    const cleanCode = String(code || "").trim();
    if (!cleanCode || !token) {
      setLoadErrorStatus(404);
      setLoadErrorRetryable(false);
      setLoadError("Link de conferência inválido ou incompleto. Solicite um novo link pelo WhatsApp.");
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    activeLoadRef.current = controller;

    setLoading(true);
    setLoadError(null);
    setLoadErrorStatus(null);
    orderReviewService
      .fetchPublicReview(cleanCode, token, { signal: controller.signal })
      .then(async (payload) => {
        if (controller.signal.aborted || activeLoadRef.current !== controller) return;

        const currentParams = new URLSearchParams(window.location.search);
        const paymentParam =
          currentParams.get("payment_status") ||
          currentParams.get("status") ||
          currentParams.get("collection_status");
        const mpPaymentId =
          currentParams.get("payment_id") ||
          currentParams.get("collection_id") ||
          undefined;

        if (paymentParam || mpPaymentId) {
          try {
            const verifyRes = await fetch(buildApiUrl("/api/payment/verify-return"), {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Review-Token": token,
              },
              body: JSON.stringify({
                orderId: payload.order.id,
                reviewToken: token,
                paymentId: mpPaymentId,
                paymentStatus: paymentParam,
              }),
            });
            const verifyJson = await verifyRes.json().catch(() => null);
            if (verifyRes.ok && verifyJson?.order?.paymentStatus === "paid") {
              const refreshed = await orderReviewService.fetchPublicReview(cleanCode, token, {
                signal: controller.signal,
              });
              if (controller.signal.aborted || activeLoadRef.current !== controller) return;
              hydrateFromPayload(refreshed);
              setActionSuccess("Pagamento confirmado! Seu pedido já foi liberado para produção.");
            } else {
              hydrateFromPayload(payload);
            }
          } catch {
            hydrateFromPayload(payload);
          } finally {
            navigate(`${window.location.pathname}?t=${encodeURIComponent(token)}`, {
              replace: true,
            });
          }
          return;
        }

        hydrateFromPayload(payload);
      })
      .catch((err: any) => {
        if (controller.signal.aborted || err?.name === "AbortError" || activeLoadRef.current !== controller) {
          return;
        }
        if (err instanceof OrderReviewApiError) {
          setLoadError(err.message);
          setLoadErrorStatus(err.status);
          setLoadErrorRetryable(err.retryable);
        } else {
          setLoadError("Não foi possível carregar os dados do pedido agora.");
          setLoadErrorStatus(0);
          setLoadErrorRetryable(true);
        }
      })
      .finally(() => {
        if (activeLoadRef.current === controller) setLoading(false);
      });
  }, [code, token, hydrateFromPayload, navigate]);

  useEffect(() => {
    loadReview();
    return () => {
      activeLoadRef.current?.abort();
    };
  }, [loadReview]);

  // Fetch occupied pickup slots whenever date changes
  useEffect(() => {
    if (deliveryType !== "retirada" || !retiradaDate) {
      setOccupiedSlots([]);
      return;
    }
    let active = true;
    setLoadingSlots(true);
    fetch(buildApiUrl(`/api/data/pickup-slots?date=${encodeURIComponent(retiradaDate)}`))
      .then((r) => r.json())
      .then((json) => {
        if (!active) return;
        const list = Array.isArray(json?.occupiedSlots) ? json.occupiedSlots : [];
        // Keep current order's already-booked slot available to itself
        const ownSlot =
          data?.order.deliveryType === "retirada" && data?.order.retiradaDate === retiradaDate
            ? data.order.retiradaTime
            : "";
        setOccupiedSlots(list.filter((s: string) => s !== ownSlot));
      })
      .catch(() => {
        if (active) setOccupiedSlots([]);
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });

    return () => {
      active = false;
    };
  }, [deliveryType, retiradaDate, data?.order.deliveryType, data?.order.retiradaDate, data?.order.retiradaTime]);

  const isFinanciallyLocked = Boolean(data?.order.isFinanciallyLocked);
  const isConfirmed = data?.order.approvalStatus === "approved";

  // Live recalculated preview (mirrors server rules; server remains authoritative on save/confirm)
  const liveCalc = useMemo(() => {
    const catalog = data?.catalogProducts || {};
    const addonsMap = new Map<string, CheckoutAddon>();
    (data?.availableAddons || []).forEach((a) =>
      addonsMap.set(a.id, {
        id: a.id,
        name: a.name,
        description: a.description,
        price: a.price,
        image: "",
        companyId: "madrinha",
        chargeMode: a.chargeMode,
        active: true,
      })
    );

    let subtotal = 0;
    let addonsGrandTotal = 0;

    const computedItems = items.map((item) => {
      const pid = String(item.productId || item.id || "");
      const prod = catalog[pid];
      const qty = Math.max(1, Number(item.quantity || 1));

      const isService = isServiceProduct(item, prod);
      let baseUnitPrice = Number(item.baseUnitPrice ?? item.current_price ?? 0);
      let tierLabel = item.appliedWholesaleTierLabel || "";
      let selectedVariation = item.selectedVariation || "";
      let selectedVariations = item.selectedVariations || {};
      let selectedVariationDetails = item.selectedVariationDetails || [];
      let variationKey = item.variationKey || "";
      let computedServiceSubtotal: number | null = null;

      if (prod && !isFinanciallyLocked) {
        if (isService) {
          const srv = resolveServiceItemPricing({
            product: prod,
            quantity: qty,
            servicePersonalizationGroups: item.servicePersonalizationGroups,
            selectedVariations: item.selectedVariations,
            selectedVariationText: item.selectedVariation,
            enforceSelection: false,
          });
          baseUnitPrice = srv.unitPrice;
          computedServiceSubtotal = srv.totalServicePrice;
          tierLabel = srv.baseContext.wholesaleTierLabel || "";
          if (srv.baseContext.selectedVariationText) {
            selectedVariation = srv.baseContext.selectedVariationText;
            selectedVariations = srv.baseContext.selectedVariations;
            selectedVariationDetails = srv.baseContext.selectedVariationDetails;
            variationKey = srv.baseContext.variationKey;
          }
        } else {
          const varCtx = resolveVariationSelectionContext({
            product: prod,
            quantity: qty,
            selectedVariations: item.selectedVariations,
            selectedVariationText: item.selectedVariation,
            enforceSelection: false,
            enforceStock: false,
          });
          baseUnitPrice = varCtx.unitPrice;
          tierLabel = varCtx.wholesaleTierLabel || "";
          if (varCtx.selectedVariationText) {
            selectedVariation = varCtx.selectedVariationText;
            selectedVariations = varCtx.selectedVariations;
            selectedVariationDetails = varCtx.selectedVariationDetails;
            variationKey = varCtx.variationKey;
          }
        }
      }

      const recomputedAddons: SelectedOrderAddon[] = (Array.isArray(item.selectedAddons) ? item.selectedAddons : []).map(
        (a) => {
          const catalogAddon = addonsMap.get(String(a.addonId || (a as any).id || ""));
          if (catalogAddon && !isFinanciallyLocked) {
            return buildSelectedAddonSnapshot(catalogAddon, Math.max(1, Number(a.quantity || 1)), qty);
          }
          const unitPrice = Number(a.unitPrice ?? (a as any).price ?? 0);
          const chargeMode = a.chargeMode === "per_item" ? "per_item" : "per_unit";
          const addonQty = Math.max(1, Number(a.quantity || 1));
          return {
            addonId: a.addonId || String((a as any).id || ""),
            name: a.name,
            unitPrice,
            chargeMode,
            sourceType: a.sourceType === "stock" ? "stock" : "service",
            quantity: addonQty,
            totalPrice:
              chargeMode === "per_item"
                ? roundCurrency(unitPrice * addonQty)
                : roundCurrency(unitPrice * addonQty * qty),
          };
        }
      );

      const addonsTotal = roundCurrency(
        recomputedAddons.reduce((sum, a) => sum + Number(a.totalPrice || 0), 0)
      );
      const totalItem = isFinanciallyLocked
        ? Number(item.totalItem || 0)
        : roundCurrency((computedServiceSubtotal ?? baseUnitPrice * qty) + addonsTotal);

      subtotal = roundCurrency(subtotal + totalItem);
      addonsGrandTotal = roundCurrency(addonsGrandTotal + addonsTotal);

      return {
        ...item,
        quantity: qty,
        baseUnitPrice,
        current_price: baseUnitPrice,
        appliedWholesaleTierLabel: tierLabel,
        selectedVariation,
        selectedVariations,
        selectedVariationDetails,
        variationKey,
        selectedAddons: recomputedAddons,
        addonsTotal,
        totalItem,
        _leadSource: prod
          ? {
              ...prod,
              quantity: qty,
            }
          : {
              id: pid,
              product_name: item.product_name,
              quantity: qty,
            },
      };
    });

    const leadTime = calculateOrderProductionLeadTime(computedItems.map((i) => i._leadSource));
    const minPickupDate = getMinPickupDateFromLeadTime(
      getTodayBrazilISODate(),
      leadTime.minSchedulingDays
    );

    const pickupEval =
      deliveryType === "retirada" && retiradaDate
        ? evaluatePickupDate(retiradaDate)
        : { fee: 0, holidayName: "", isHoliday: false, isSunday: false };

    let shippingCost = Number(data?.order.shippingCost || 0);
    let pickupFee = Number(data?.order.pickupFee || 0);
    if (!isFinanciallyLocked) {
      if (deliveryType === "retirada") {
        shippingCost = 0;
        pickupFee = pickupEval.fee || 0;
      } else {
        pickupFee = 0;
        const switchedToDelivery = data?.order.deliveryType === "retirada" && deliveryType === "delivery";
        if (switchedToDelivery) {
          shippingCost = Number(data?.store.deliveryFee || 0);
        }
      }
    }

    const discount = Number(data?.order.discount || 0);
    const total = isFinanciallyLocked
      ? Number(data?.order.total || 0)
      : Math.max(0, roundCurrency(subtotal + shippingCost + pickupFee - discount));
    const paidAmount = Number(data?.order.paidAmount || 0);
    const remainingCurrentOrder = Math.max(0, roundCurrency(total - paidAmount));
    const pendingBalanceAmount = isFinanciallyLocked
      ? 0
      : Number(data?.order.pendingBalanceAmount || 0);
    const consolidatedToPay = roundCurrency(remainingCurrentOrder + pendingBalanceAmount);

    return {
      items: computedItems,
      subtotal,
      addonsGrandTotal,
      shippingCost,
      pickupFee,
      pickupHolidayName: pickupEval.holidayName || data?.order.pickupHolidayName || "",
      discount,
      total,
      paidAmount,
      remainingCurrentOrder,
      pendingBalanceAmount,
      consolidatedToPay,
      leadTime,
      minPickupDate,
    };
  }, [items, data, deliveryType, retiradaDate, isFinanciallyLocked]);

  const clearError = (key: string) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleLookupCep = async (raw: string) => {
    const digits = raw.replace(/\D/g, "");
    if (digits.length !== 8 || digits === lastQueriedCepRef.current) return;
    lastQueriedCepRef.current = digits;
    setLoadingCep(true);
    setCepNotice(null);
    try {
      const res = await fetchAddressByCep(digits);
      if (res) {
        setCustomerCep(res.zipCode || formatCep(digits));
        if (res.address) setAddress(res.address);
        if (res.neighborhood) setCustomerNeighborhood(res.neighborhood);
        if (res.city) setCustomerCity(res.city);
        if (res.state) setCustomerState(res.state.toUpperCase());
        clearError("address");
        clearError("customerCity");
        requestAnimationFrame(() => numberInputRef.current?.focus());
      } else {
        setCepNotice("CEP não localizado automaticamente. Preencha o endereço manualmente.");
      }
    } catch {
      setCepNotice("Não foi possível consultar o CEP agora.");
    } finally {
      setLoadingCep(false);
    }
  };

  const handleItemQtyChange = (index: number, delta: number) => {
    if (isFinanciallyLocked) return;
    setActionError(null);
    setActionSuccess(null);
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== index) return it;
        const pid = String(it.productId || it.id || "");
        const prod = data?.catalogProducts?.[pid];
        const minQty = prod ? getProductMinPurchaseQty(prod) : 1;
        const nextQty = Math.max(minQty, Math.min(9999, Number(it.quantity || 1) + delta));
        return { ...it, quantity: nextQty };
      })
    );
  };

  const handleItemQtyDirect = (index: number, rawValue: string) => {
    if (isFinanciallyLocked) return;
    const parsed = parseInt(rawValue.replace(/\D/g, ""), 10);
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== index) return it;
        const pid = String(it.productId || it.id || "");
        const prod = data?.catalogProducts?.[pid];
        const minQty = prod ? getProductMinPurchaseQty(prod) : 1;
        const nextQty = Number.isFinite(parsed) ? Math.max(minQty, Math.min(9999, parsed)) : minQty;
        return { ...it, quantity: nextQty };
      })
    );
  };

  const handleToggleAddon = (itemIndex: number, addon: { id: string; name: string; price: number; chargeMode: CheckoutAddon["chargeMode"] }) => {
    if (isFinanciallyLocked) return;
    setActionError(null);
    setActionSuccess(null);
    setItems((prev) =>
      prev.map((it, idx) => {
        if (idx !== itemIndex) return it;
        const current = Array.isArray(it.selectedAddons) ? it.selectedAddons : [];
        const exists = current.some((a) => String(a.addonId || (a as any).id) === addon.id);
        const nextAddons = exists
          ? current.filter((a) => String(a.addonId || (a as any).id) !== addon.id)
          : [
              ...current,
              buildSelectedAddonSnapshot(
                {
                  id: addon.id,
                  name: addon.name,
                  price: addon.price,
                  image: "",
                  companyId: "madrinha",
                  chargeMode: addon.chargeMode,
                  active: true,
                },
                1,
                it.quantity || 1
              ),
            ];
        return { ...it, selectedAddons: nextAddons };
      })
    );
  };

  const handleItemObservationChange = (itemIndex: number, value: string) => {
    setItems((prev) =>
      prev.map((it, idx) => (idx === itemIndex ? { ...it, observations: value } : it))
    );
  };

  const handleItemPersValueChange = (itemIndex: number, label: string, value: string) => {
    setItems((prev) =>
      prev.map((it, idx) =>
        idx === itemIndex
          ? {
              ...it,
              personalizationValues: {
                ...(it.personalizationValues || {}),
                [label]: value,
              },
            }
          : it
      )
    );
  };

  const handleSelectItemVariation = (
    itemIndex: number,
    groupName: string,
    optionName: string
  ) => {
    if (isFinanciallyLocked) return;
    setActionError(null);
    setActionSuccess(null);
    setItems((prev) =>
      prev.map((it, idx) => {
        if (idx !== itemIndex) return it;
        const pid = String(it.productId || it.id || "");
        const prod = data?.catalogProducts?.[pid];
        if (!prod) return it;
        const currentMap = parseVariationSelectionMap(
          prod,
          it.selectedVariation,
          it.selectedVariations
        );
        const nextMap = { ...currentMap, [groupName]: optionName };
        const ctx = resolveVariationSelectionContext({
          product: prod,
          quantity: Number(it.quantity || 1),
          selectedVariations: nextMap,
          enforceSelection: false,
          enforceStock: false,
        });
        return {
          ...it,
          selectedVariation: ctx.selectedVariationText || "",
          selectedVariations: ctx.selectedVariations,
          selectedVariationDetails: ctx.selectedVariationDetails,
          variationKey: ctx.variationKey,
        };
      })
    );
  };

  const handleItemPersListChange = (itemIndex: number, lineText: string) => {
    const lines = lineText.split("\n").map((s) => s.trim()).filter(Boolean);
    setItems((prev) =>
      prev.map((it, idx) => (idx === itemIndex ? { ...it, personalizationList: lines } : it))
    );
  };

  const handleItemServiceChange = (
    itemIndex: number,
    patch: {
      customerSuppliedProductName?: string;
      customerSuppliedProductDescription?: string;
      servicePersonalizationGroups?: ServicePersonalizationGroup[];
    }
  ) => {
    setActionError(null);
    setActionSuccess(null);
    setItems((prev) =>
      prev.map((it, idx) =>
        idx === itemIndex
          ? {
              ...it,
              isCustomerSuppliedService: true,
              ...patch,
            }
          : it
      )
    );
  };

  const buildSubmissionBody = () => ({
    customerName: customerName.trim(),
    customerCpfCnpj: customerCpfCnpj.trim(),
    contact: contact.trim(),
    customerEmail: customerEmail.trim(),
    deliveryType,
    customerCep: customerCep.trim(),
    address: address.trim(),
    customerNumber: customerNumber.trim(),
    customerComplement: customerComplement.trim(),
    customerNeighborhood: customerNeighborhood.trim(),
    customerCity: customerCity.trim(),
    customerState: customerState.trim().toUpperCase(),
    retiradaDate: retiradaDate.trim(),
    retiradaTime: retiradaTime.trim(),
    observations: observations.trim(),
    customizationName: customizationName.trim(),
    customizationTheme: customizationTheme.trim(),
    customizationColors: customizationColors.trim(),
    customizationArtText: customizationArtText.trim(),
    customizationEventDate: customizationEventDate.trim(),
    customizationNotes: customizationNotes.trim(),
    items: items.map((it) => {
      const pid = String(it.productId || it.id || "");
      const catalogProd = data?.catalogProducts?.[pid];
      const isSrv = isServiceProduct(it, catalogProd);
      const normalizedGroups = isSrv
        ? normalizeServicePersonalizationGroups(it.servicePersonalizationGroups)
        : [];
      return {
        id: it.id,
        productId: it.productId,
        type: catalogProd?.type || it.type,
        quantity: it.quantity,
        selectedVariation: it.selectedVariation || "",
        selectedVariations: it.selectedVariations || {},
        selectedVariationDetails: it.selectedVariationDetails || [],
        variationKey: it.variationKey || "",
        selectedAddons: (it.selectedAddons || []).map((a) => ({
          addonId: a.addonId || (a as any).id,
          id: a.addonId || (a as any).id,
        })),
        personalizationList: it.personalizationList || [],
        personalizationValues: it.personalizationValues || {},
        observations: it.observations || "",
        ...(isSrv
          ? {
              isCustomerSuppliedService: true,
              customerSuppliedProductName: (it.customerSuppliedProductName || "").trim(),
              customerSuppliedProductDescription: (it.customerSuppliedProductDescription || "").trim(),
              servicePersonalizationGroups: normalizedGroups,
            }
          : {}),
      };
    }),
  });

  const validateBeforeConfirm = (): Record<string, string> => {
    const errs: Record<string, string> = {};
    if (customerName.trim().length < 2) {
      errs.customerName = "Informe seu nome completo.";
    }
    if (contact.replace(/\D/g, "").length < 10) {
      errs.contact = "Informe um WhatsApp válido com DDD.";
    }
    const docCheck = validateCpfOrCnpj(customerCpfCnpj);
    if (!docCheck.valid) {
      errs.customerCpfCnpj =
        docCheck.error || "CPF ou CNPJ válido é obrigatório para confirmar o pedido.";
    }
    if (deliveryType === "retirada") {
      if (!retiradaDate || !retiradaTime) {
        errs.pickup = "Selecione a data e o horário para retirada no ateliê.";
      }
    } else {
      if (address.trim().length < 4) {
        errs.address = "Informe a rua ou endereço para entrega.";
      }
      if (customerCity.trim().length < 2) {
        errs.customerCity = "Informe a cidade para entrega.";
      }
    }
    if (!isFinanciallyLocked && data?.catalogProducts) {
      for (const it of items) {
        const pid = String(it.productId || it.id || "");
        const prod = data.catalogProducts[pid];
        if (!prod) continue;
        const isSrv = isServiceProduct(it, prod);
        const hasSrvGroupAllocs =
          isSrv &&
          Array.isArray(it.servicePersonalizationGroups) &&
          it.servicePersonalizationGroups.some((g) =>
            g.allocations?.some(
              (a) =>
                Number(a.quantity || 0) > 0 &&
                a.selectedVariations &&
                Object.keys(a.selectedVariations).length > 0
            )
          );
        const varCtx = resolveVariationSelectionContext({
          product: prod,
          quantity: Number(it.quantity || 1),
          selectedVariations: it.selectedVariations,
          selectedVariationText: it.selectedVariation,
          enforceSelection: !hasSrvGroupAllocs,
          enforceStock: false,
        });
        if (!varCtx.isAvailable && varCtx.unavailableReason) {
          errs.items = `${it.product_name}: ${varCtx.unavailableReason}`;
          break;
        }
      }
    }
    return errs;
  };

  const handleSaveChanges = async () => {
    if (!code || !token || isSaving || isConfirming) return;
    setActionError(null);
    setActionSuccess(null);
    setFieldErrors({});
    setIsSaving(true);
    try {
      const updated = await orderReviewService.savePublicReviewChanges(
        code,
        token,
        buildSubmissionBody()
      );
      hydrateFromPayload(updated);
      setActionSuccess(updated.message || "Alterações salvas e valores atualizados com sucesso!");
    } catch (err: unknown) {
      if (err instanceof OrderReviewApiError) {
        setActionError(err.message);
        if (err.fieldErrors) setFieldErrors(err.fieldErrors);
      } else {
        setActionError("Não foi possível salvar as alterações agora.");
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmOrder = async () => {
    if (!code || !token || isSaving || isConfirming) return;
    setActionError(null);
    setActionSuccess(null);
    const localErrors = validateBeforeConfirm();
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      setActionError(Object.values(localErrors)[0]);
      if (localErrors.customerCpfCnpj) {
        cpfInputRef.current?.focus();
        cpfInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }

    setFieldErrors({});
    setIsConfirming(true);
    try {
      const confirmed = await orderReviewService.confirmPublicReview(
        code,
        token,
        buildSubmissionBody()
      );
      hydrateFromPayload(confirmed);
      setActionSuccess(confirmed.message || "Pedido confirmado com sucesso!");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err: unknown) {
      if (err instanceof OrderReviewApiError) {
        setActionError(err.message);
        if (err.fieldErrors) setFieldErrors(err.fieldErrors);
      } else {
        setActionError("Não foi possível confirmar o pedido agora. Tente novamente.");
      }
    } finally {
      setIsConfirming(false);
    }
  };

  const handleProceedToPayment = async () => {
    if (!data?.order.id || isStartingPayment) return;
    setActionError(null);
    setIsStartingPayment(true);
    try {
      const { initPoint } = await orderReviewService.createFullMercadoPagoPreference(
        data.order.id,
        token
      );
      window.location.href = initPoint;
    } catch (err: unknown) {
      if (err instanceof OrderReviewApiError) {
        setActionError(err.message);
      } else {
        setActionError("Não foi possível abrir o Mercado Pago agora. Tente novamente.");
      }
      setIsStartingPayment(false);
    }
  };

  const handleOpenSupportWhatsapp = () => {
    const supportPhone = data?.store.storeWhatsapp || OFFICIAL_WHATSAPP_CONTACT;
    const msg = `Olá! Preciso de ajuda com a conferência do pedido #${data?.order.code || code || ""}.`;
    const url = buildWhatsappUrl(supportPhone, msg, { fallbackToOfficial: true });
    if (url) openExternalUrl(url);
  };

  if (loading) {
    return (
      <div className="min-h-screen w-full bg-[#FAF8F5] text-[#1B2537] flex items-center justify-center px-3 py-10">
        <div className="bg-white/90 backdrop-blur-md border border-[#D4AF37]/30 rounded-2xl p-6 text-center space-y-3 shadow-sm max-w-md w-full">
          <Loader2 className="w-8 h-8 animate-spin text-[#0F2C59] mx-auto" />
          <p className="text-sm font-medium text-[#0F2C59]">Carregando resumo do pedido...</p>
        </div>
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div className="min-h-screen w-full bg-[#FAF8F5] text-[#1B2537] flex items-center justify-center px-3 py-10">
        <div className="bg-white/95 backdrop-blur-md border border-[#D4AF37]/30 rounded-2xl p-6 text-center space-y-4 shadow-sm max-w-lg w-full">
          <div className="w-12 h-12 rounded-2xl bg-[#FAF8F5] border border-[#D4AF37]/40 text-[#A88334] flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h1 className="text-[clamp(1.05rem,3vw,1.35rem)] font-semibold text-[#0F2C59] whitespace-nowrap">
            {loadErrorStatus === 404 ? "Link de conferência indisponível" : "Não foi possível carregar agora"}
          </h1>
          <p className="text-sm text-[#1B2537]/80 leading-relaxed">
            {loadError || "Não encontramos este pedido. Solicite o link atualizado à nossa equipe."}
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5">
            {String(code || "").trim() && token && (loadErrorRetryable || loadErrorStatus !== 404) && (
              <button
                type="button"
                onClick={loadReview}
                className="w-full h-11 px-4 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Tentar novamente</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenSupportWhatsapp}
              className="w-full h-11 px-4 rounded-xl bg-[#FAF8F5] hover:bg-[#F3ECDF] text-[#0F2C59] border border-[#D4AF37]/35 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <MessageCircle className="w-4 h-4" />
              <span>Falar no WhatsApp</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const inputCls = (errKey?: string) =>
    `w-full h-[42px] px-3 rounded-xl bg-white border text-sm text-[#1B2537] outline-none transition-colors ${
      errKey && fieldErrors[errKey]
        ? "border-[#A88334] focus:border-[#0F2C59]"
        : "border-[#D4AF37]/30 focus:border-[#0F2C59]"
    }`;

  return (
    <div className="min-h-screen w-full bg-[#FAF8F5] text-[#1B2537] pb-12">
      {/* Top Institutional Header */}
      <header className="w-full bg-white/90 backdrop-blur-md border-b border-[#D4AF37]/25 sticky top-0 z-30">
        <div className="w-full px-2 sm:px-3 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {data.store.storeLogo ? (
              <img
                src={data.store.storeLogo}
                alt={data.store.storeName}
                className="w-9 h-9 rounded-xl object-contain bg-[#FAF8F5] border border-[#D4AF37]/25 p-1 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-[#0F2C59] text-[#D4AF37] flex items-center justify-center font-bold text-sm shrink-0">
                MP
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-[clamp(0.95rem,2.2vw,1.2rem)] font-semibold text-[#0F2C59] leading-tight whitespace-nowrap truncate">
                Conferência do Pedido #{data.order.code}
              </h1>
              <p className="text-xs text-[#A88334] truncate">
                {data.store.storeName} · Versão {data.order.currentVersion}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isConfirmed ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold whitespace-nowrap">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Confirmado</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#F3ECDF] border border-[#D4AF37]/40 text-[#0F2C59] text-xs font-semibold whitespace-nowrap">
                <Clock className="w-3.5 h-3.5 text-[#A88334]" />
                <span>Aguardando conferência</span>
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="w-full px-2 sm:px-3 pt-4 space-y-4">
        {/* Post-Confirmation Banner (Payment or Production) */}
        {isConfirmed && (
          <section className="w-full rounded-2xl bg-white/95 border-2 border-[#D4AF37]/50 p-4 shadow-sm space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-[clamp(0.95rem,2.2vw,1.15rem)] font-semibold text-[#0F2C59] whitespace-nowrap">
                    {data.order.requiresPayment
                      ? "Pedido confirmado! Falta apenas o pagamento"
                      : "Pedido confirmado e liberado para produção"}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#1B2537]/80 mt-0.5">
                    {data.order.requiresPayment
                      ? `Realize o pagamento integral de ${formatCurrency(liveCalc.consolidatedToPay)} pelo Mercado Pago para iniciar a produção.`
                      : "Seu pagamento já está confirmado. Você pode acompanhar cada etapa pelo link exclusivo."}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {data.order.requiresPayment && (
                  <button
                    type="button"
                    onClick={handleProceedToPayment}
                    disabled={isStartingPayment}
                    className="h-[42px] px-5 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    {isStartingPayment ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CreditCard className="w-4 h-4 text-[#D4AF37]" />
                    )}
                    <span>
                      {isStartingPayment
                        ? "Abrindo Mercado Pago..."
                        : `Pagar ${formatCurrency(liveCalc.consolidatedToPay)}`}
                    </span>
                  </button>
                )}

                {data.order.trackingPath && (
                  <Link
                    to={data.order.trackingPath}
                    className="h-[42px] px-4 rounded-xl bg-[#F3ECDF] hover:bg-[#EAE0CC] border border-[#D4AF37]/40 text-[#0F2C59] text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-4 h-4 text-[#A88334]" />
                    <span>Acompanhar pedido</span>
                  </Link>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Paid-Order Financial Lock Notice */}
        {isFinanciallyLocked && (
          <div className="w-full rounded-xl bg-[#FCF9F3] border border-[#D4AF37]/45 px-3.5 py-2.5 flex items-start gap-2.5 text-xs sm:text-sm text-[#1B2537]">
            <Lock className="w-4 h-4 text-[#A88334] shrink-0 mt-0.5" />
            <div>
              <strong className="text-[#0F2C59]">Pedido com pagamento confirmado:</strong>{" "}
              alterações de itens, quantidades, adicionais ou modalidade que alterem valores não estão disponíveis sem aprovação administrativa. Você ainda pode conferir seus dados cadastrais e observações de personalização.
            </div>
          </div>
        )}

        {/* Alerts */}
        {actionError && (
          <div
            role="alert"
            className="w-full rounded-xl bg-[#FAF8F5] border border-[#A88334]/50 px-3.5 py-2.5 flex items-start gap-2.5 text-sm text-[#0F2C59]"
          >
            <AlertCircle className="w-4 h-4 text-[#A88334] shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
        )}

        {actionSuccess && (
          <div className="w-full rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 flex items-start gap-2.5 text-sm text-emerald-800">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>{actionSuccess}</span>
          </div>
        )}

        {/* Main 2-column responsive workspace */}
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Editable Column */}
          <div className="lg:col-span-8 space-y-4 min-w-0">
            {/* 1. DADOS CADASTRAIS */}
            <section className="w-full bg-white/90 backdrop-blur-md border border-[#D4AF37]/25 rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-2 border-b border-[#D4AF37]/20 pb-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <User className="w-4 h-4 text-[#A88334] shrink-0" />
                  <h2 className="text-[clamp(0.95rem,2vw,1.1rem)] font-semibold text-[#0F2C59] whitespace-nowrap">
                    1. Dados cadastrais
                  </h2>
                </div>
                <span className="text-xs text-[#A88334] whitespace-nowrap">CPF/CNPJ obrigatório</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-[#1B2537] block">
                    Nome completo <span className="text-[#A88334]">*</span>
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => {
                      setCustomerName(e.target.value);
                      clearError("customerName");
                    }}
                    className={inputCls("customerName")}
                    placeholder="Seu nome completo"
                  />
                  {fieldErrors.customerName && (
                    <p className="text-xs text-[#A88334]">{fieldErrors.customerName}</p>
                  )}
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-[#1B2537] block">
                    CPF ou CNPJ <span className="text-[#A88334]">*</span>
                  </label>
                  <input
                    ref={cpfInputRef}
                    type="text"
                    inputMode="numeric"
                    value={customerCpfCnpj}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 14);
                      setCustomerCpfCnpj(formatCPFOrCNPJ(digits));
                      clearError("customerCpfCnpj");
                    }}
                    className={inputCls("customerCpfCnpj")}
                    placeholder="000.000.000-00"
                  />
                  {fieldErrors.customerCpfCnpj ? (
                    <p className="text-xs text-[#A88334]">{fieldErrors.customerCpfCnpj}</p>
                  ) : !validateCpfOrCnpj(customerCpfCnpj).valid ? (
                    <p className="text-xs text-[#A88334]">
                      Obrigatório informar um CPF ou CNPJ válido para confirmar o pedido.
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-[#1B2537] block">
                    WhatsApp / Telefone <span className="text-[#A88334]">*</span>
                  </label>
                  <input
                    type="tel"
                    inputMode="tel"
                    value={contact}
                    onChange={(e) => {
                      setContact(formatPhone(e.target.value));
                      clearError("contact");
                    }}
                    className={inputCls("contact")}
                    placeholder="(00) 00000-0000"
                  />
                  {fieldErrors.contact && (
                    <p className="text-xs text-[#A88334]">{fieldErrors.contact}</p>
                  )}
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-[#1B2537] block">E-mail</label>
                  <input
                    type="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    className={inputCls()}
                    placeholder="seuemail@exemplo.com"
                  />
                </div>
              </div>
            </section>

            {/* 2. PRODUTOS, QUANTIDADES, PERSONALIZAÇÕES E ADICIONAIS */}
            <section className="w-full bg-white/90 backdrop-blur-md border border-[#D4AF37]/25 rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-2 border-b border-[#D4AF37]/20 pb-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <Package className="w-4 h-4 text-[#A88334] shrink-0" />
                  <h2 className="text-[clamp(0.95rem,2vw,1.1rem)] font-semibold text-[#0F2C59] whitespace-nowrap">
                    2. Produtos, personalizações e adicionais
                  </h2>
                </div>
                <span className="text-xs text-[#1B2537]/65 whitespace-nowrap">
                  {items.length} {items.length === 1 ? "item" : "itens"}
                </span>
              </div>

              <div className="space-y-3">
                {liveCalc.items.map((item, idx) => {
                  const pid = String(item.productId || item.id || "");
                  const catalogProd = data.catalogProducts?.[pid];
                  const minQty = catalogProd ? getProductMinPurchaseQty(catalogProd) : 1;
                  const linkedAddonIds = new Set<string>(
                    Array.isArray(catalogProd?.availableAddonIds) ? catalogProd.availableAddonIds : []
                  );
                  const productAddons = (data.availableAddons || []).filter(
                    (a) =>
                      linkedAddonIds.has(a.id) ||
                      (item.selectedAddons || []).some((sel) => String(sel.addonId) === a.id)
                  );
                  const persSettings = Array.isArray(catalogProd?.personalizationSettings)
                    ? catalogProd.personalizationSettings
                    : [];

                  return (
                    <div
                      key={`${pid}_${idx}`}
                      className="rounded-xl bg-[#FAF8F5] border border-[#D4AF37]/25 p-3 space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {item.image ? (
                            <img
                              src={item.image}
                              alt={item.product_name}
                              className="w-14 h-14 rounded-xl object-cover border border-[#D4AF37]/25 bg-white shrink-0"
                            />
                          ) : (
                            <div className="w-14 h-14 rounded-xl bg-[#F3ECDF] border border-[#D4AF37]/25 flex items-center justify-center shrink-0">
                              <Package className="w-5 h-5 text-[#A88334]" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#0F2C59] leading-snug">
                              {item.product_name}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#1B2537]/75 mt-0.5">
                              <span className="tabular-nums">
                                Unit.: <strong className="text-[#0F2C59]">{formatCurrency(item.baseUnitPrice)}</strong>
                              </span>
                              {item.appliedWholesaleTierLabel && (
                                <span className="px-1.5 py-0.5 rounded bg-[#F3ECDF] text-[#A88334] font-medium">
                                  {item.appliedWholesaleTierLabel}
                                </span>
                              )}
                              {Array.isArray(item.selectedVariationDetails) && item.selectedVariationDetails.length > 0 ? (
                                <span>
                                  ·{" "}
                                  {item.selectedVariationDetails
                                    .map((d) => `${d.variationName}: ${d.optionName}`)
                                    .join(" · ")}
                                </span>
                              ) : item.selectedVariation ? (
                                <span>· Variação: {item.selectedVariation}</span>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        {/* Quantity control & item subtotal */}
                        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                          <div className="flex items-center gap-1 bg-white border border-[#D4AF37]/30 rounded-xl p-1">
                            <button
                              type="button"
                              disabled={isFinanciallyLocked || item.quantity <= minQty}
                              onClick={() => handleItemQtyChange(idx, -1)}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#0F2C59] hover:bg-[#F3ECDF] disabled:opacity-40 cursor-pointer"
                              aria-label="Diminuir quantidade"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <input
                              type="text"
                              inputMode="numeric"
                              disabled={isFinanciallyLocked}
                              value={String(item.quantity)}
                              onChange={(e) => handleItemQtyDirect(idx, e.target.value)}
                              className="w-11 text-center text-sm font-semibold text-[#0F2C59] bg-transparent outline-none tabular-nums disabled:opacity-65"
                              aria-label="Quantidade"
                            />
                            <button
                              type="button"
                              disabled={isFinanciallyLocked}
                              onClick={() => handleItemQtyChange(idx, 1)}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#0F2C59] hover:bg-[#F3ECDF] disabled:opacity-40 cursor-pointer"
                              aria-label="Aumentar quantidade"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="text-right min-w-[88px]">
                            <span className="text-[11px] text-[#1B2537]/60 block">Subtotal</span>
                            <span className="text-sm font-semibold text-[#0F2C59] tabular-nums">
                              {formatCurrency(item.totalItem)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Variações do produto */}
                      {(() => {
                        const prodVariations = catalogProd
                          ? normalizeProductVariations(catalogProd.variations)
                          : [];
                        if (prodVariations.length === 0) return null;
                        const currentVarMap = parseVariationSelectionMap(
                          catalogProd,
                          item.selectedVariation,
                          item.selectedVariations
                        );
                        return (
                          <div className="pt-2 border-t border-[#D4AF37]/15 space-y-2">
                            {prodVariations.map((variation, vIdx) => (
                              <div key={variation.id || `${variation.name}-${vIdx}`} className="space-y-1.5">
                                <span className="text-xs font-medium text-[#0F2C59] block">
                                  {variation.name}
                                  {variation.unit && variation.unit !== "nenhuma" ? ` (${variation.unit})` : ""}
                                  {currentVarMap[variation.name] && (
                                    <span className="ml-1.5 font-normal text-[#A88334]">
                                      · {currentVarMap[variation.name]}
                                    </span>
                                  )}
                                </span>
                                <div className="flex flex-wrap gap-1.5">
                                  {variation.options.map((opt, oIdx) => {
                                    const isSelected = currentVarMap[variation.name] === opt.name;
                                    const avail = getOptionAvailabilityForSelection({
                                      product: catalogProd,
                                      groupIdOrName: variation.id,
                                      optionNameOrId: opt.name,
                                      currentSelections: currentVarMap,
                                      quantity: item.quantity || 1,
                                    });
                                    const priceHint = formatVariationPriceHint(
                                      opt,
                                      Boolean(variation.isBasePriceGroup),
                                      catalogProd,
                                      item.quantity || 1
                                    );
                                    const stockBadge = formatVariationStockBadge(
                                      opt,
                                      avail.stockControlled ? avail.availableStock : undefined
                                    );
                                    const disabled = isFinanciallyLocked || (!avail.selectable && !isSelected);
                                    return (
                                      <button
                                        key={opt.id || `${variation.name}-${oIdx}`}
                                        type="button"
                                        disabled={disabled}
                                        onClick={() => handleSelectItemVariation(idx, variation.name, opt.name)}
                                        className={`px-3 py-1.5 rounded-xl border text-left transition-all ${
                                          disabled
                                            ? "opacity-60 cursor-not-allowed bg-white/70 border-slate-200 text-slate-400"
                                            : isSelected
                                              ? "bg-[#0F2C59] text-white border-[#0F2C59] shadow-xs cursor-pointer"
                                              : "bg-white text-[#1B2537] border-[#D4AF37]/30 hover:border-[#0F2C59]/60 cursor-pointer"
                                        }`}
                                      >
                                        <div className="text-xs font-medium flex items-center gap-1">
                                          <span>{opt.name}</span>
                                          {priceHint && (
                                            <span className={isSelected ? "text-[#D4AF37]" : "text-[#A88334]"}>
                                              ({priceHint})
                                            </span>
                                          )}
                                        </div>
                                        {(opt.description || stockBadge) && (
                                          <div
                                            className={`text-[10px] flex flex-wrap gap-x-1.5 ${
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
                            ))}
                          </div>
                        );
                      })()}

                      {/* Produto fornecido e grupos de personalização (Serviço) */}
                      {isServiceProduct(item, catalogProd) && (
                        <div className="pt-2 border-t border-[#D4AF37]/15 space-y-2.5">
                          <ServiceHighlightCard compact />
                          <ServicePersonalizationGroupsEditor
                            productName={item.product_name}
                            productVariations={catalogProd?.variations}
                            contractedQuantity={item.quantity || 1}
                            onContractedQuantityChange={
                              !isFinanciallyLocked
                                ? (nextQty) => handleItemQtyDirect(idx, String(nextQty))
                                : undefined
                            }
                            customerSuppliedProductName={item.customerSuppliedProductName || ""}
                            customerSuppliedProductDescription={
                              item.customerSuppliedProductDescription || ""
                            }
                            onCustomerSuppliedChange={(patch) => handleItemServiceChange(idx, patch)}
                            groups={item.servicePersonalizationGroups || []}
                            onGroupsChange={(nextGroups) =>
                              handleItemServiceChange(idx, {
                                servicePersonalizationGroups: nextGroups,
                              })
                            }
                            variant="review"
                            lockQuantities={isFinanciallyLocked}
                          />
                        </div>
                      )}

                      {/* Adicionais vinculados */}
                      {productAddons.length > 0 && (
                        <div className="pt-2 border-t border-[#D4AF37]/15 space-y-1.5">
                          <span className="text-xs font-medium text-[#0F2C59] flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-[#A88334]" />
                            Adicionais disponíveis
                          </span>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {productAddons.map((addon) => {
                              const checked = (item.selectedAddons || []).some(
                                (sel) => String(sel.addonId) === addon.id
                              );
                              return (
                                <label
                                  key={addon.id}
                                  className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs transition-colors ${
                                    isFinanciallyLocked
                                      ? "opacity-65 cursor-not-allowed bg-white/70 border-slate-200"
                                      : checked
                                        ? "bg-[#FCF9F3] border-[#0F2C59] cursor-pointer"
                                        : "bg-white border-[#D4AF37]/25 hover:border-[#0F2C59]/50 cursor-pointer"
                                  }`}
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    <input
                                      type="checkbox"
                                      disabled={isFinanciallyLocked}
                                      checked={checked}
                                      onChange={() => handleToggleAddon(idx, addon)}
                                      className="w-4 h-4 rounded accent-[#0F2C59]"
                                    />
                                    <span className="truncate font-medium text-[#1B2537]">
                                      {addon.name}
                                    </span>
                                  </span>
                                  <span className="text-[#A88334] font-semibold whitespace-nowrap tabular-nums">
                                    + {formatCurrency(addon.price)}{" "}
                                    <span className="font-normal text-[11px] text-[#1B2537]/60">
                                      ({getAddonChargeModeLabel(addon.chargeMode)})
                                    </span>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Personalizações do item */}
                      <div className="pt-2 border-t border-[#D4AF37]/15 space-y-2">
                        {persSettings.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {persSettings
                              .filter((s: any) => s?.type !== "image")
                              .map((s: any) => (
                                <div key={s.id || s.label} className="space-y-1">
                                  <label className="text-xs font-medium text-[#1B2537] block">
                                    {s.label}
                                  </label>
                                  <input
                                    type="text"
                                    value={item.personalizationValues?.[s.label] || ""}
                                    onChange={(e) =>
                                      handleItemPersValueChange(idx, s.label, e.target.value)
                                    }
                                    placeholder={s.placeholder || `Informe ${s.label.toLowerCase()}`}
                                    maxLength={s.charLimit || 200}
                                    className="w-full h-[38px] px-3 rounded-xl bg-white border border-[#D4AF37]/30 focus:border-[#0F2C59] text-xs text-[#1B2537] outline-none"
                                  />
                                </div>
                              ))}
                          </div>
                        )}

                        {((item.personalizationList && item.personalizationList.length > 0) ||
                          catalogProd?.wholesalePersonalizationEnabled) && (
                          <div className="space-y-1">
                            <label className="text-xs font-medium text-[#1B2537] block">
                              Lista de nomes / textos de personalização (1 por linha)
                            </label>
                            <textarea
                              rows={3}
                              value={(item.personalizationList || []).join("\n")}
                              onChange={(e) => handleItemPersListChange(idx, e.target.value)}
                              placeholder="Digite cada nome ou texto em uma linha..."
                              className="w-full p-2.5 rounded-xl bg-white border border-[#D4AF37]/30 focus:border-[#0F2C59] text-xs text-[#1B2537] outline-none"
                            />
                          </div>
                        )}

                        <div className="space-y-1">
                          <label className="text-xs font-medium text-[#1B2537] block">
                            Observação / detalhe de personalização deste item
                          </label>
                          <input
                            type="text"
                            value={item.observations || ""}
                            onChange={(e) => handleItemObservationChange(idx, e.target.value)}
                            placeholder="Ex.: cor da fita, nome gravado, fonte desejada..."
                            className="w-full h-[38px] px-3 rounded-xl bg-white border border-[#D4AF37]/30 focus:border-[#0F2C59] text-xs text-[#1B2537] outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Personalização geral & observações do pedido */}
              <div className="pt-2 border-t border-[#D4AF37]/20 space-y-2.5">
                <p className="text-xs font-semibold text-[#0F2C59]">
                  Detalhes gerais de personalização e observações
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-xs text-[#1B2537]/80 block">Nome / Homenageado</label>
                    <input
                      type="text"
                      value={customizationName}
                      onChange={(e) => setCustomizationName(e.target.value)}
                      className={inputCls()}
                      placeholder="Ex.: Maria Clara"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-[#1B2537]/80 block">Tema</label>
                    <input
                      type="text"
                      value={customizationTheme}
                      onChange={(e) => setCustomizationTheme(e.target.value)}
                      className={inputCls()}
                      placeholder="Ex.: Floral dourado"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-[#1B2537]/80 block">Cores</label>
                    <input
                      type="text"
                      value={customizationColors}
                      onChange={(e) => setCustomizationColors(e.target.value)}
                      className={inputCls()}
                      placeholder="Ex.: Azul royal e dourado"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-xs text-[#1B2537]/80 block">Texto da arte</label>
                    <input
                      type="text"
                      value={customizationArtText}
                      onChange={(e) => setCustomizationArtText(e.target.value)}
                      className={inputCls()}
                      placeholder="Frase ou texto principal da arte"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-[#1B2537]/80 block">Data do evento</label>
                    <input
                      type="date"
                      value={customizationEventDate}
                      onChange={(e) => setCustomizationEventDate(e.target.value)}
                      className={inputCls()}
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-[#1B2537]/80 block">Observações gerais do pedido</label>
                  <textarea
                    rows={2}
                    value={observations}
                    onChange={(e) => setObservations(e.target.value)}
                    placeholder="Alguma observação importante sobre seu pedido?"
                    className="w-full p-3 rounded-xl bg-white border border-[#D4AF37]/30 focus:border-[#0F2C59] text-sm text-[#1B2537] outline-none"
                  />
                </div>
              </div>
            </section>

            {/* 3. ENTREGA OU RETIRADA E ENDEREÇO */}
            <section className="w-full bg-white/90 backdrop-blur-md border border-[#D4AF37]/25 rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-2 border-b border-[#D4AF37]/20 pb-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="w-4 h-4 text-[#A88334] shrink-0" />
                  <h2 className="text-[clamp(0.95rem,2vw,1.1rem)] font-semibold text-[#0F2C59] whitespace-nowrap">
                    3. Entrega ou retirada
                  </h2>
                </div>
                {isFinanciallyLocked && (
                  <span className="text-xs text-[#A88334] whitespace-nowrap">Modalidade bloqueada</span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={isFinanciallyLocked}
                  onClick={() => {
                    setDeliveryType("delivery");
                    clearError("pickup");
                  }}
                  className={`h-[44px] px-3 rounded-xl border text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors ${
                    deliveryType !== "retirada"
                      ? "bg-[#0F2C59] text-white border-[#0F2C59]"
                      : "bg-white text-[#1B2537] border-[#D4AF37]/30 hover:border-[#0F2C59]"
                  } ${isFinanciallyLocked ? "opacity-65 cursor-not-allowed" : "cursor-pointer"}`}
                >
                  <Truck className="w-4 h-4" />
                  <span>Entrega</span>
                </button>
                <button
                  type="button"
                  disabled={isFinanciallyLocked}
                  onClick={() => {
                    setDeliveryType("retirada");
                    clearError("address");
                    clearError("customerCity");
                  }}
                  className={`h-[44px] px-3 rounded-xl border text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors ${
                    deliveryType === "retirada"
                      ? "bg-[#0F2C59] text-white border-[#0F2C59]"
                      : "bg-white text-[#1B2537] border-[#D4AF37]/30 hover:border-[#0F2C59]"
                  } ${isFinanciallyLocked ? "opacity-65 cursor-not-allowed" : "cursor-pointer"}`}
                >
                  <Store className="w-4 h-4" />
                  <span>Retirada no ateliê</span>
                </button>
              </div>

              {deliveryType === "retirada" ? (
                <div className="rounded-xl bg-[#FAF8F5] border border-[#D4AF37]/25 p-3 space-y-3">
                  {data.store.storeAddress && (
                    <p className="text-xs text-[#1B2537]/80">
                      <strong className="text-[#0F2C59]">Local de retirada:</strong> {data.store.storeAddress}
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-[#1B2537] block">
                        Data de retirada <span className="text-[#A88334]">*</span>
                      </label>
                      <input
                        type="date"
                        min={liveCalc.minPickupDate}
                        value={retiradaDate}
                        onChange={(e) => {
                          setRetiradaDate(e.target.value);
                          clearError("pickup");
                        }}
                        className={inputCls("pickup")}
                      />
                      <p className="text-[11px] text-[#1B2537]/65">
                        Disponível a partir de {formatPickupDateBR(liveCalc.minPickupDate)} conforme prazo de produção.
                      </p>
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-[#1B2537] block">
                        Horário (18h às 21h) <span className="text-[#A88334]">*</span>
                      </label>
                      <select
                        value={retiradaTime}
                        onChange={(e) => {
                          setRetiradaTime(e.target.value);
                          clearError("pickup");
                        }}
                        disabled={loadingSlots}
                        className={inputCls("pickup")}
                      >
                        <option value="">Selecione um horário...</option>
                        {PICKUP_TIME_SLOTS.map((slot) => {
                          const isTaken = occupiedSlots.includes(slot);
                          return (
                            <option key={slot} value={slot} disabled={isTaken}>
                              {slot} {isTaken ? "(Indisponível)" : ""}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>
                  {liveCalc.pickupFee > 0 && (
                    <p className="text-xs text-[#A88334] font-medium">
                      Taxa de retirada em domingo/feriado{liveCalc.pickupHolidayName ? ` (${liveCalc.pickupHolidayName})` : ""}:{" "}
                      {formatCurrency(liveCalc.pickupFee)}
                    </p>
                  )}
                  {fieldErrors.pickup && (
                    <p className="text-xs text-[#A88334]">{fieldErrors.pickup}</p>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5">
                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-xs font-medium text-[#1B2537] block">CEP</label>
                    <div className="relative">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={customerCep}
                        onChange={(e) => {
                          const fmt = formatCep(e.target.value);
                          setCustomerCep(fmt);
                          if (fmt.replace(/\D/g, "").length === 8) {
                            void handleLookupCep(fmt);
                          }
                        }}
                        placeholder="00000-000"
                        className={inputCls()}
                      />
                      {loadingCep && (
                        <Loader2 className="w-4 h-4 animate-spin text-[#0F2C59] absolute right-3 top-1/2 -translate-y-1/2" />
                      )}
                    </div>
                    {cepNotice && <p className="text-[11px] text-[#A88334]">{cepNotice}</p>}
                  </div>

                  <div className="sm:col-span-4 space-y-1">
                    <label className="text-xs font-medium text-[#1B2537] block">
                      Rua / Endereço <span className="text-[#A88334]">*</span>
                    </label>
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => {
                        setAddress(e.target.value);
                        clearError("address");
                      }}
                      placeholder="Nome da rua, avenida..."
                      className={inputCls("address")}
                    />
                    {fieldErrors.address && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.address}</p>
                    )}
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-xs font-medium text-[#1B2537] block">Número</label>
                    <input
                      ref={numberInputRef}
                      type="text"
                      value={customerNumber}
                      onChange={(e) => setCustomerNumber(e.target.value)}
                      placeholder="Nº"
                      className={inputCls()}
                    />
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-xs font-medium text-[#1B2537] block">Complemento</label>
                    <input
                      type="text"
                      value={customerComplement}
                      onChange={(e) => setCustomerComplement(e.target.value)}
                      placeholder="Apto, bloco..."
                      className={inputCls()}
                    />
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-xs font-medium text-[#1B2537] block">Bairro</label>
                    <input
                      type="text"
                      value={customerNeighborhood}
                      onChange={(e) => setCustomerNeighborhood(e.target.value)}
                      placeholder="Bairro"
                      className={inputCls()}
                    />
                  </div>

                  <div className="sm:col-span-4 space-y-1">
                    <label className="text-xs font-medium text-[#1B2537] block">
                      Cidade <span className="text-[#A88334]">*</span>
                    </label>
                    <input
                      type="text"
                      value={customerCity}
                      onChange={(e) => {
                        setCustomerCity(e.target.value);
                        clearError("customerCity");
                      }}
                      placeholder="Cidade"
                      className={inputCls("customerCity")}
                    />
                    {fieldErrors.customerCity && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.customerCity}</p>
                    )}
                  </div>

                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-xs font-medium text-[#1B2537] block">UF</label>
                    <select
                      value={customerState}
                      onChange={(e) => setCustomerState(e.target.value)}
                      className={inputCls("customerState")}
                    >
                      <option value="">UF</option>
                      {BRAZILIAN_UFS.map((uf) => (
                        <option key={uf} value={uf}>
                          {uf}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* Right Summary & Confirmation Column */}
          <aside className="lg:col-span-4 space-y-4 lg:sticky lg:top-20">
            <section className="w-full bg-white/95 backdrop-blur-md border border-[#D4AF37]/30 rounded-2xl p-4 space-y-3.5 shadow-sm">
              <div className="flex items-center justify-between gap-2 border-b border-[#D4AF37]/20 pb-2.5">
                <h2 className="text-[clamp(0.95rem,2vw,1.1rem)] font-semibold text-[#0F2C59] whitespace-nowrap">
                  Resumo e prazo
                </h2>
                <span className="text-xs font-mono font-semibold text-[#A88334]">
                  #{data.order.code}
                </span>
              </div>

              {/* Prazo de produção */}
              <div className="rounded-xl bg-[#FAF8F5] border border-[#D4AF37]/25 p-3 flex items-start gap-2.5">
                <Calendar className="w-4 h-4 text-[#A88334] shrink-0 mt-0.5" />
                <div className="text-xs space-y-0.5">
                  <span className="text-[#1B2537]/70 block">Prazo de produção estimado</span>
                  <strong className="text-sm text-[#0F2C59] block">
                    {liveCalc.leadTime.label || data.order.productionLeadTimeLabel}
                  </strong>
                  <span className="text-[11px] text-[#1B2537]/60 block">
                    A contagem inicia após a confirmação do pagamento.
                  </span>
                </div>
              </div>

              {/* Valores */}
              <div className="space-y-2 text-sm">
                <div className="flex items-center justify-between text-[#1B2537]/80">
                  <span>Produtos e adicionais</span>
                  <span className="tabular-nums font-medium">{formatCurrency(liveCalc.subtotal)}</span>
                </div>
                {deliveryType === "retirada" ? (
                  <div className="flex items-center justify-between text-[#1B2537]/80">
                    <span>Retirada no ateliê</span>
                    <span className="tabular-nums font-medium">
                      {liveCalc.pickupFee > 0 ? formatCurrency(liveCalc.pickupFee) : "Grátis"}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center justify-between text-[#1B2537]/80">
                    <span>Entrega / Frete</span>
                    <span className="tabular-nums font-medium">
                      {liveCalc.shippingCost > 0 ? formatCurrency(liveCalc.shippingCost) : "A combinar"}
                    </span>
                  </div>
                )}
                {liveCalc.discount > 0 && (
                  <div className="flex items-center justify-between text-emerald-700">
                    <span>Desconto</span>
                    <span className="tabular-nums font-medium">
                      - {formatCurrency(liveCalc.discount)}
                    </span>
                  </div>
                )}
                <div className="pt-2 border-t border-[#D4AF37]/20 flex items-center justify-between font-semibold text-[#0F2C59]">
                  <span>Valor desta compra</span>
                  <span className="tabular-nums text-base">{formatCurrency(liveCalc.total)}</span>
                </div>
                {liveCalc.paidAmount > 0 && (
                  <div className="flex items-center justify-between text-emerald-700 text-xs font-medium">
                    <span>Já pago</span>
                    <span className="tabular-nums">- {formatCurrency(liveCalc.paidAmount)}</span>
                  </div>
                )}
              </div>

              {/* Pendência financeira confirmada (Neon Red Border Card) */}
              {!isFinanciallyLocked && liveCalc.pendingBalanceAmount > 0 && (
                <div
                  className="rounded-xl bg-[#FAF8F5] p-3 space-y-1.5 border-2 border-[#D4AF37] shadow-[0_0_14px_rgba(212,175,55,0.28)]"
                  role="alert"
                >
                  <div className="flex items-start gap-2 text-[#0F2C59]">
                    <AlertTriangle className="w-4 h-4 text-[#A88334] shrink-0 mt-0.5" />
                    <p className="text-xs font-semibold leading-snug">
                      Esse valor consta em aberto e será somado nessa compra atual.
                    </p>
                  </div>
                  <div className="flex items-center justify-between text-xs text-[#0F2C59] pt-1">
                    <span>Valor pendente anterior</span>
                    <strong className="tabular-nums">
                      {formatCurrency(liveCalc.pendingBalanceAmount)}
                    </strong>
                  </div>
                  {data.order.pendingBalanceOrders.length > 0 && (
                    <p className="text-[11px] text-[#A88334]">
                      Pedidos em aberto:{" "}
                      {data.order.pendingBalanceOrders.map((p) => `#${p.code}`).join(", ")}
                    </p>
                  )}
                </div>
              )}

              {/* Total final a pagar */}
              {!isFinanciallyLocked && (
                <div className="rounded-xl bg-[#0F2C59] text-white p-3.5 flex items-center justify-between">
                  <span className="text-xs font-medium text-white/85">Total a pagar</span>
                  <span className="text-lg font-bold tabular-nums text-[#D4AF37]">
                    {formatCurrency(liveCalc.consolidatedToPay)}
                  </span>
                </div>
              )}

              {/* Action buttons */}
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={handleConfirmOrder}
                  disabled={isConfirming || isSaving}
                  className="w-full h-[44px] px-4 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
                >
                  {isConfirming ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4 text-[#D4AF37]" />
                  )}
                  <span>
                    {isConfirming
                      ? "Confirmando pedido..."
                      : isConfirmed
                        ? "Atualizar e reconfirmar pedido"
                        : "Confirmar pedido"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleSaveChanges}
                  disabled={isSaving || isConfirming}
                  className="w-full h-[40px] px-4 rounded-xl bg-white hover:bg-[#FAF8F5] border border-[#D4AF37]/40 text-[#0F2C59] text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  {isSaving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4 text-[#A88334]" />
                  )}
                  <span>{isSaving ? "Salvando..." : "Salvar alterações"}</span>
                </button>

                {isConfirmed && data.order.requiresPayment && (
                  <button
                    type="button"
                    onClick={handleProceedToPayment}
                    disabled={isStartingPayment}
                    className="w-full h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {isStartingPayment ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CreditCard className="w-4 h-4" />
                    )}
                    <span>
                      {isStartingPayment
                        ? "Abrindo Mercado Pago..."
                        : "Pagar agora pelo Mercado Pago"}
                    </span>
                  </button>
                )}
              </div>

              <div className="pt-2 border-t border-[#D4AF37]/15 flex items-center justify-between gap-2 text-[11px] text-[#1B2537]/65">
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#A88334]" />
                  Link individual seguro
                </span>
                <button
                  type="button"
                  onClick={handleOpenSupportWhatsapp}
                  className="text-[#0F2C59] hover:underline font-medium cursor-pointer"
                >
                  Precisa de ajuda?
                </button>
              </div>
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
};
