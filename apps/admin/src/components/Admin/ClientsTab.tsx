import React, { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { AdminDrawer } from "./ui/AdminDrawer";
import {
  Users,
  Search,
  UserPlus,
  Edit2,
  Trash2,
  Phone,
  Hash,
  Plus,
  X,
  Cake,
  TrendingUp,
  MapPin,
  Mail,
  Printer,
  ChevronRight,
  Copy,
  Check,
  ShoppingBag,
  DollarSign,
  Activity,
  UserCheck,
  UserX,
  Bookmark,
  Filter,
  FileSpreadsheet,
  Eye,
  MoreHorizontal,
  MessageSquare,
  Clipboard,
  Percent,
  RefreshCw,
  Sparkles,
  History,
  Archive,
  Zap,
  Star,
  Clock,
  Link2,
  Loader2,
  Send,
} from "lucide-react";
import { CSVHandler } from "./CSVHandler";
import { useAuth } from "../AuthProvider";
import { customerCompletionService } from "../../services/customerCompletionService";
import { Customer, CompanyId, Order, CustomerContact, CustomerAddress, CustomerTag, CustomerNote } from "@lapallyra/contracts";
import { OFFICIAL_COMPANY_ID, preserveOrDefaultCompanyId } from "@lapallyra/brand-tokens";
import { openExternalUrl } from "../../lib/openExternal";
import { buildWhatsappUrl } from "@lapallyra/domain-rules";
import {
  deleteCustomer,
  updateCustomer,
  addCustomer,
  
} from "../../services/firebaseService";
import { exportGenericReportPDF } from "../../utils/pdfGenerator";
import { calculateCustomerMetrics } from "@lapallyra/domain-rules";
import {
  buildCustomerStatusMap,
  calculateCustomerStatus,
  evaluateDocumentDuplicate,
  getCustomerDisplayName,
  inferCustomerPersonType,
  onlyDigits,
  validateAdminCustomerInput,
  CustomerAutomaticStatus,
} from "@lapallyra/domain-rules";
import { formatCNPJ, formatCPF, formatPhone, formatCPFOrCNPJ } from "@lapallyra/domain-rules";
import { HorizontalScroll } from "../shared/HorizontalScroll";
import { motion, AnimatePresence } from "motion/react";
import { fetchAddressByCep } from "@lapallyra/domain-rules";
import {
  AddressesSection,
  ContactsSection,
  CustomerIdentityFields,
  formatBirthDateDisplay,
  normalizeBirthDateForDateInput,
} from "./CustomerFormSections";
import { TagsSection } from "./TagsSection";
import { NotesSection } from "./NotesSection";
import { InteractionsSection } from "./InteractionsSection";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import { CustomerInteraction } from "@lapallyra/contracts";
import { asArray, asDateMs, asNumber, asString } from "@lapallyra/domain-rules";
import { formatCurrency } from "@lapallyra/domain-rules";
import { formatOrderDateBR, safeFormat } from "@lapallyra/domain-rules";
import { resolveOrderStatusLabelPT } from "@lapallyra/domain-rules";

const getStatusIndicatorMeta = (status: CustomerAutomaticStatus) => {
  switch (status) {
    case "Ativo":
      return {
        label: "Ativo",
        dotClass: "bg-emerald-500",
        textClass: "text-emerald-700",
        subtleBgClass: "bg-emerald-50/70 border-emerald-200/70",
      };
    case "Cadastro incompleto":
      return {
        label: "Cadastro incompleto",
        dotClass: "bg-amber-400",
        textClass: "text-amber-700",
        subtleBgClass: "bg-amber-50/80 border-amber-200/80",
      };
    default:
      return {
        label: "Inativo",
        dotClass: "bg-slate-400",
        textClass: "text-slate-600",
        subtleBgClass: "bg-slate-50/90 border-slate-200/80",
      };
  }
};

const translateStatus = (status: string): string => {
  return resolveOrderStatusLabelPT(status);
};
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";

import { normalizePhone, isOrderFromCustomer } from "@lapallyra/domain-rules";

interface ClientsTabProps {
  orders?: Order[];
  companyId?: CompanyId;
  customers: Customer[];
  onNewOrder?: (customerId: string) => void;
  onNavigateNewCustomer?: () => void;
}

export const ClientsTab: React.FC<ClientsTabProps> = React.memo(({
  orders: salesData = [],
  companyId,
  customers,
  onNewOrder,
  onNavigateNewCustomer,
}) => {
  // Search & Filter state
  const [searchTerm, setSearchTerm] = useState("");
  const [isFetchingAddress, setIsFetchingAddress] = useState(false);
  const [quickFilter, setQuickFilter] = useState<
    | "Todos"
    | "Ativos"
    | "Inativos"
    | "Incompletos"
    | "PF"
    | "PJ"
    | "ComPedidos"
    | "SemPedidos"
    | "Recorrentes"
    | "Aniversariantes"
    | "VIP"
    | "Novos"
    | "MaiorLTV"
    | "MaiorFreq"
    | "Oportunidade"
    | "AltoValor"
    | "SemCompra"
    | "Prioritarios"
  >("Todos");
  const [selectedTagFilter, setSelectedTagFilter] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<"name_asc" | "name_desc" | "newest" | "oldest" | "revenue" | "orders">("newest");

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState<10 | 20 | 50 | 100>(20);

  // Modals & Detail panels
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDetailDrawerOpen, setIsDetailDrawerOpen] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const orchestrator = useAdminOrchestrator();
  const { adminToken } = useAuth();
  const activeCustomer = useMemo(() => customers.find(c => c.id === selectedCustomer?.id) || selectedCustomer, [customers, selectedCustomer]);
  const [customerToDelete, setCustomerToDelete] = useState<string | null>(null);
  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);
  const [dropdownPosition, setDropdownPosition] = useState<{ top: number; left: number } | null>(null);

  // Clipboard & completion link states
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedCompletionLinkId, setCopiedCompletionLinkId] = useState<string | null>(null);
  const [generatingLinkAction, setGeneratingLinkAction] = useState<{
    customerId: string;
    mode: "copy" | "whatsapp";
  } | null>(null);

  const copyTextToClipboard = async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fallback below
    }
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  };

  const handleCopyCompletionLink = async (customer: Customer) => {
    if (generatingLinkAction) return;
    setGeneratingLinkAction({ customerId: customer.id, mode: "copy" });
    try {
      const result = await customerCompletionService.createLink(customer.id, adminToken);
      const copied = await copyTextToClipboard(result.url);
      setCopiedCompletionLinkId(customer.id);
      setTimeout(() => {
        setCopiedCompletionLinkId((prev) => (prev === customer.id ? null : prev));
      }, 2800);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: copied
          ? `Link de cadastro copiado para ${customer.name} (válido por 7 dias).`
          : `Link gerado: ${result.url}`,
        priority: "HIGH",
        customerName: customer.name,
        productName: "",
        companyId,
        data: { success: true, title: "Link de cadastro" },
      });
    } catch (error: any) {
      console.error("Erro ao gerar link de cadastro:", error);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: error?.message || "Não foi possível gerar o link de cadastro.",
        priority: "HIGH",
        customerName: customer.name,
        productName: "",
        companyId,
        data: { success: false, title: "Erro ao gerar link" },
      });
    } finally {
      setGeneratingLinkAction(null);
    }
  };

  const handleSendCompletionLinkWhatsapp = async (customer: Customer) => {
    if (generatingLinkAction) return;
    setGeneratingLinkAction({ customerId: customer.id, mode: "whatsapp" });
    try {
      const result = await customerCompletionService.createLink(customer.id, adminToken);
      const targetPhone = customer.contact || customer.phone || result.customerContact;
      const waUrl = buildWhatsappUrl(targetPhone, result.whatsappMessage, {
        fallbackToOfficial: false,
      });

      if (waUrl) {
        openExternalUrl(waUrl);
        orchestrator.dispatchEvent({
          type: "FEEDBACK",
          message: `WhatsApp aberto com link exclusivo de cadastro para ${customer.name}.`,
          priority: "HIGH",
          customerName: customer.name,
          productName: "",
          companyId,
          data: { success: true, title: "Enviar pelo WhatsApp" },
        });
      } else {
        await copyTextToClipboard(result.whatsappMessage);
        orchestrator.dispatchEvent({
          type: "FEEDBACK",
          message: "Cliente sem WhatsApp válido. A mensagem com o link foi copiada para a área de transferência.",
          priority: "HIGH",
          customerName: customer.name,
          productName: "",
          companyId,
          data: { success: true, title: "Mensagem copiada" },
        });
      }
    } catch (error: any) {
      console.error("Erro ao enviar link de cadastro via WhatsApp:", error);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: error?.message || "Não foi possível gerar o link de cadastro.",
        priority: "HIGH",
        customerName: customer.name,
        productName: "",
        companyId,
        data: { success: false, title: "Erro ao gerar link" },
      });
    } finally {
      setGeneratingLinkAction(null);
    }
  };

  // Bulk operation states
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);

  // Active drawer tab
  const [drawerTab, setDrawerTab] = useState<"details" | "intelligence" | "orders" | "products" | "timeline" | "notes">("details");

  // CRM internal note state inside drawer
  const [noteText, setNoteText] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);

  // Local sales database subscription for detailed history
  const sales = salesData;
  const loadingSales = false;

  // Form states (no manual status field — status is 100% automatic)
  const [loading, setLoading] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [formData, setFormData] = useState({
    personType: "PF" as "PF" | "PJ",
    name: "",
    legalName: "",
    tradeName: "",
    responsibleName: "",
    contact: "",
    email: "",
    cpfCnpj: "",
    birthDate: "",
    address: "",
    number: "",
    neighborhood: "",
    city: "",
    state: "",
    zipCode: "",
    notes: "",
    contacts: [] as CustomerContact[],
    addresses: [] as CustomerAddress[],
    tags: [] as CustomerTag[],
    internalNotes: [] as CustomerNote[],
    commercialNotes: [] as CustomerNote[],
  });

  const documentDuplicateEval = useMemo(
    () =>
      evaluateDocumentDuplicate(customers, formData.cpfCnpj, {
        excludeCustomerId: activeCustomer?.id || null,
        personType: formData.personType,
        tradeName: formData.tradeName,
      }),
    [customers, formData.cpfCnpj, formData.personType, formData.tradeName, activeCustomer?.id]
  );
  const duplicateCustomerInForm = documentDuplicateEval.blockingDuplicate;

  // Sync internal notes text when selected customer changes
  useEffect(() => {
    if (activeCustomer) {
      setNoteText(activeCustomer.notes || "");
    }
  }, [activeCustomer]);

  // Centralized automatic status calculation (O(N+M), zero extra Firestore queries)
  const customerStatusMap = useMemo(
    () => buildCustomerStatusMap(customers, sales),
    [customers, sales]
  );

  // KPI Calculations powered by automatic status
  const clientKPIs = useMemo(() => {
    const total = customers.length;
    let active = 0;
    let inactive = 0;
    let incomplete = 0;
    let recurrent = 0;

    customers.forEach((c) => {
      const info = customerStatusMap.get(c.id);
      if (info?.status === "Ativo") active++;
      else if (info?.status === "Cadastro incompleto") incomplete++;
      else inactive++;
      if (info?.isRecurrent) recurrent++;
    });

    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const newCustomers = customers.filter((c) => {
      const created = c.createdAt?.toDate ? c.createdAt.toDate() : new Date(c.createdAt || 0);
      return created >= thirtyDaysAgo;
    }).length;

    const accumulatedRevenue = customers.reduce((acc, c) => {
      const info = customerStatusMap.get(c.id);
      return acc + (info?.confirmedTotalSpent || c.totalSpent || 0);
    }, 0);
    const avgTicket = total > 0 ? accumulatedRevenue / total : 0;

    return { total, active, inactive, incomplete, newCustomers, recurrent, accumulatedRevenue, avgTicket };
  }, [customers, customerStatusMap]);

  // Bulk selection handlers
  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedIds(filteredCustomers.map((c) => c.id));
    } else {
      setSelectedIds([]);
    }
  };

  const handleSelectOne = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedIds((prev) => [...prev, id]);
    } else {
      setSelectedIds((prev) => prev.filter((item) => item !== id));
    }
  };

  const handleBulkDelete = async () => {
    setLoading(true);
    try {
      for (const id of selectedIds) {
        await deleteCustomer(id);
      }
      setSelectedIds([]);
      setIsBulkDeleteModalOpen(false);
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: 'Clientes excluídos com sucesso!',
        priority: 'HIGH',
        customerName: '',
        productName: '',
        companyId,
        data: { success: true, title: 'Sucesso' }
      });
    } catch (e) {
      console.error("Erro na exclusão em massa:", e);
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: 'Houve um erro ao excluir um ou mais clientes.',
        priority: 'HIGH',
        customerName: '',
        productName: '',
        companyId,
        data: { success: false, title: 'Erro' }
      });
    } finally {
      setLoading(false);
    }
  };

  const editNumberInputRef = useRef<HTMLInputElement>(null);

  // Pre-process customer fields for search to avoid repeating replace, trim, and toLowerCase inside loops
  const birthdayCustomers = useMemo(() => {
    return asArray<Customer>(customers).filter((c) => {
      if (!c || typeof c.birthDate !== "string" || !c.birthDate) return false;
      try {
        const parts = c.birthDate.split("/");
        if (parts.length < 2) return false;
        const [day, month] = parts;
        const currentYear = new Date().getFullYear();
        const birthDate = new Date(
          currentYear,
          parseInt(month, 10) - 1,
          parseInt(day, 10)
        );
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const nextWeek = new Date();
        nextWeek.setDate(today.getDate() + 7);
        nextWeek.setHours(23, 59, 59, 999);
        return birthDate >= today && birthDate <= nextWeek;
      } catch {
        return false;
      }
    });
  }, [customers]);

  // Global customer metrics map reusing centralized customerStatusMap (O(N+M))
  const customerMetricsMap = useMemo(() => {
    const map = new Map<string, {
      activeOrders: number;
      lastPurchaseDate: Date | null;
      isRecurrent: boolean;
      topProducts: string[];
      metrics: ReturnType<typeof calculateCustomerMetrics>;
    }>();

    customers.forEach((c) => {
      const statusInfo = customerStatusMap.get(c.id);
      const cSales = statusInfo?.matchedOrders || [];

      const productsMap: { [name: string]: number } = {};
      cSales.forEach((o) => {
        o.items?.forEach((item) => {
          const pName = item.product_name || "Produto";
          productsMap[pName] = (productsMap[pName] || 0) + (item.quantity || 1);
        });
      });

      const topProducts = Object.entries(productsMap)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map((entry) => entry[0]);

      const metrics = calculateCustomerMetrics(c, cSales);

      map.set(c.id, {
        activeOrders: statusInfo?.activeOrdersCount || 0,
        lastPurchaseDate: statusInfo?.lastConfirmedPurchaseDate || null,
        isRecurrent: Boolean(statusInfo?.isRecurrent),
        topProducts,
        metrics,
      });
    });

    return map;
  }, [customers, customerStatusMap]);

  const preprocessedCustomers = useMemo(() => {
    return asArray<Customer>(customers).map((c) => {
      return {
        customer: c,
        personType: inferCustomerPersonType(c),
        normName: asString(c?.name).toLowerCase().trim(),
        normLegalName: asString(c?.legalName).toLowerCase().trim(),
        normTradeName: asString(c?.tradeName).toLowerCase().trim(),
        normResponsibleName: asString(c?.responsibleName).toLowerCase().trim(),
        normEmail: asString(c?.email).toLowerCase().trim(),
        normCity: asString(c?.city).toLowerCase().trim(),
        normCode: asString(c?.code).toLowerCase().trim(),
        cleanContact: asString(c?.contact || c?.phone).replace(/\D/g, ""),
        cleanCpfCnpj: asString(c?.cpfCnpj || (c as any)?.cpf).replace(/\D/g, ""),
      };
    });
  }, [customers]);

  // Advanced Filter & Sort Logic
  const filteredCustomers = useMemo(() => {
    const normSearch = searchTerm.toLowerCase().trim();
    const cleanSearch = searchTerm.replace(/\D/g, "");

    return preprocessedCustomers
      .filter(({ customer: c, personType, normName, normLegalName, normTradeName, normResponsibleName, normEmail, normCity, normCode, cleanContact, cleanCpfCnpj }) => {
        const matchesSearch =
          !normSearch ||
          normName.includes(normSearch) ||
          normLegalName.includes(normSearch) ||
          normTradeName.includes(normSearch) ||
          normResponsibleName.includes(normSearch) ||
          normEmail.includes(normSearch) ||
          normCity.includes(normSearch) ||
          normCode.includes(normSearch) ||
          (cleanSearch && cleanContact.includes(cleanSearch)) ||
          (cleanSearch && cleanCpfCnpj.includes(cleanSearch));

        if (!matchesSearch) return false;

        const statusInfo = customerStatusMap.get(c.id);
        const metricsData = customerMetricsMap.get(c.id)?.metrics;

        // Primary automatic status filters
        if (quickFilter === "Ativos" && statusInfo?.status !== "Ativo") return false;
        if (quickFilter === "Inativos" && statusInfo?.status !== "Inativo") return false;
        if (quickFilter === "Incompletos" && statusInfo?.status !== "Cadastro incompleto") return false;

        // Secondary CRM filters
        if (quickFilter === "PF" && personType !== "PF") return false;
        if (quickFilter === "PJ" && personType !== "PJ") return false;
        if (quickFilter === "ComPedidos" && (statusInfo?.confirmedOrdersCount || 0) === 0) return false;
        if (quickFilter === "SemPedidos" && (statusInfo?.confirmedOrdersCount || 0) > 0) return false;
        if (quickFilter === "Recorrentes" && metricsData?.segment !== "Recorrente") return false;
        if (quickFilter === "Novos" && metricsData?.segment !== "Novo") return false;
        if (quickFilter === "VIP" && metricsData?.segment !== "VIP") return false;
        if (quickFilter === "MaiorLTV" && (!metricsData || metricsData.ltv < 1000)) return false;
        if (quickFilter === "MaiorFreq" && (!metricsData || metricsData.frequency === 0 || metricsData.frequency > 30)) return false;

        if (selectedTagFilter && !asArray<CustomerTag>(c.tags).some((t) => t && t.name === selectedTagFilter && t.active)) return false;

        if (quickFilter === "Aniversariantes") {
          if (typeof c.birthDate !== "string" || !c.birthDate) return false;
          const [, month] = c.birthDate.split("/");
          if (parseInt(month, 10) !== new Date().getMonth() + 1) return false;
        }
        if (quickFilter === "Oportunidade" && statusInfo?.status !== "Inativo") return false;
        if (quickFilter === "AltoValor" && (!metricsData || metricsData.ltv < 5000)) return false;
        if (quickFilter === "SemCompra" && statusInfo?.status !== "Inativo") return false;
        if (quickFilter === "Prioritarios" && metricsData?.segment !== "VIP" && metricsData?.segment !== "Recorrente") return false;

        return true;
      })
      .map(({ customer }) => customer)
      .sort((a, b) => {
        if (sortBy === "name_asc") return asString(a?.name).localeCompare(asString(b?.name));
        if (sortBy === "name_desc") return asString(b?.name).localeCompare(asString(a?.name));
        if (sortBy === "orders") {
          const ordersA = customerStatusMap.get(a.id)?.confirmedOrdersCount || 0;
          const ordersB = customerStatusMap.get(b.id)?.confirmedOrdersCount || 0;
          return ordersB - ordersA;
        }
        if (sortBy === "revenue") {
          const revA = customerStatusMap.get(a.id)?.confirmedTotalSpent || asNumber(a.totalSpent, 0);
          const revB = customerStatusMap.get(b.id)?.confirmedTotalSpent || asNumber(b.totalSpent, 0);
          return revB - revA;
        }

        const dateA = asDateMs(a.createdAt, 0);
        const dateB = asDateMs(b.createdAt, 0);

        if (sortBy === "oldest") return dateA - dateB;
        return dateB - dateA; // newest default
      });
  }, [preprocessedCustomers, searchTerm, quickFilter, selectedTagFilter, sortBy, customerStatusMap, customerMetricsMap]);

  const paginatedCustomers = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return filteredCustomers.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredCustomers, currentPage, itemsPerPage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, quickFilter, sortBy, itemsPerPage]);

  useEffect(() => {
    const closeDropdown = () => {
      setOpenDropdownId(null);
      setDropdownPosition(null);
    };
    document.addEventListener("click", closeDropdown);
    window.addEventListener("resize", closeDropdown);
    window.addEventListener("scroll", closeDropdown, true);
    return () => {
      document.removeEventListener("click", closeDropdown);
      window.removeEventListener("resize", closeDropdown);
      window.removeEventListener("scroll", closeDropdown, true);
    };
  }, []);

  const handleToggleRowActions = (e: React.MouseEvent<HTMLButtonElement>, customerId: string) => {
    e.stopPropagation();
    if (openDropdownId === customerId) {
      setOpenDropdownId(null);
      setDropdownPosition(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 244;
    const estimatedHeight = 350;
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow < estimatedHeight && rect.top > estimatedHeight
        ? Math.max(8, rect.top - estimatedHeight - 6)
        : Math.min(window.innerHeight - estimatedHeight - 8, rect.bottom + 6);
    const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth));
    setDropdownPosition({ top, left });
    setOpenDropdownId(customerId);
  };

  // Birthday reminder for upcoming 7 days

  // Correlate sales to active selected customer for timeline, history, and aggregate products
  const customerOrders = useMemo(() => {
    if (!activeCustomer) return [];
    
    return sales.filter((o) => isOrderFromCustomer(o, activeCustomer, customers));
  }, [sales, activeCustomer, customers]);

  // Get most bought products for this client
  const customerProducts = useMemo(() => {
    const productsMap: {
      [id: string]: {
        name: string;
        image?: string;
        qty: number;
        totalSpent: number;
        lastPrice: number;
      };
    } = {};

    customerOrders.forEach((order) => {
      order.items?.forEach((item) => {
        const id = item.id || item.product_name;
        if (!productsMap[id]) {
          productsMap[id] = {
            name: item.product_name,
            image: item.image,
            qty: 0,
            totalSpent: 0,
            lastPrice: item.price || 0,
          };
        }
        productsMap[id].qty += item.quantity || 1;
        productsMap[id].totalSpent += (item.price || 0) * (item.quantity || 1);
        productsMap[id].lastPrice = item.price || 0;
      });
    });

    return Object.values(productsMap).sort((a, b) => b.qty - a.qty);
  }, [customerOrders]);

  // Generate an elegant dynamic timeline
  const timelineEvents = useMemo(() => {
    if (!activeCustomer) return [];
    const events: {
      id: string;
      type: "creation" | "order" | "info" | "note";
      date: Date;
      title: string;
      desc: string;
      valueLabel?: string;
      icon: any;
      statusColor?: string;
    }[] = [];

    // Registration event
    const regDate = activeCustomer.createdAt?.toDate
      ? activeCustomer.createdAt.toDate()
      : new Date(activeCustomer.createdAt || Date.now());

    events.push({
      id: "creation",
      type: "creation",
      date: regDate,
      title: "Conta Criada",
      desc: "Cliente registrado na plataforma.",
      icon: UserCheck,
      statusColor: "emerald",
    });

    // Orders milestones
    customerOrders.forEach((o) => {
      const orderDate = o.createdAt?.toDate
        ? o.createdAt.toDate()
        : new Date(o.createdAt || Date.now());

      events.push({
        id: `order-${o.id}`,
        type: "order",
        date: orderDate,
        title: `Compra #${o.code || "Realizada"}`,
        desc: `Status: ${translateStatus(o.status).toUpperCase()}`,
        valueLabel: formatCurrency(o.total || 0),
        icon: ShoppingBag,
        statusColor: o.status === "paid" || o.status === "fully_paid" || o.status === "delivered" ? "emerald" : "amber",
      });
    });

    // Birthday event
    if (activeCustomer.birthDate) {
      try {
        const parts = activeCustomer.birthDate.split("/");
        if (parts.length >= 2) {
          const [d, m] = parts;
          const currentYear = new Date().getFullYear();
          const birthDate = new Date(currentYear, parseInt(m) - 1, parseInt(d));
          events.push({
            id: "birthday",
            type: "info",
            date: birthDate,
            title: `Aniversário (${activeCustomer.birthDate})`,
            desc: "Data especial de nascimento registrada.",
            icon: Cake,
            statusColor: "purple",
          });
        }
      } catch (e) {}
    }

    return events.sort((a, b) => b.date.getTime() - a.date.getTime());
  }, [activeCustomer, customerOrders]);

  const activeCustomerStatus = useMemo(
    () => (activeCustomer ? customerStatusMap.get(activeCustomer.id) : undefined),
    [activeCustomer, customerStatusMap]
  );

  const activeCustomerMetrics = useMemo(
    () => (activeCustomer ? calculateCustomerMetrics(activeCustomer, customerOrders) : null),
    [activeCustomer, customerOrders]
  );

  const handleSaveInteractions = async (interactions: CustomerInteraction[]) => {
    if (!activeCustomer) return;
    try {
      const updates = { interactions };
      await updateCustomer(activeCustomer.id, updates);
      
      setSelectedCustomer({
        ...activeCustomer,
        ...updates
      });


    } catch (err) {
      console.error("Error updating interactions:", err);
    }
  };

  // CRM notes updates
  const handleSaveNotes = async (internalNotes?: CustomerNote[], commercialNotes?: CustomerNote[]) => {
    if (!activeCustomer) return;
    setSavingNotes(true);
    try {
      const updates: any = {};
      
      if (internalNotes !== undefined) updates.internalNotes = internalNotes;
      if (commercialNotes !== undefined) updates.commercialNotes = commercialNotes;
      
      if (noteText !== activeCustomer.notes) {
        updates.notes = noteText;
      }

      await updateCustomer(activeCustomer.id, updates);
      
      setSelectedCustomer({
        ...activeCustomer,
        ...updates
      });

      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: 'Notas atualizadas com sucesso!',
        priority: 'HIGH',
        customerName: '',
        productName: '',
        companyId,
        data: { success: true, title: 'Sucesso' }
      });
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: 'Erro ao salvar observações.',
        priority: 'HIGH',
        customerName: '',
        productName: '',
        companyId,
        data: { success: false, title: 'Erro' }
      });
    } finally {
      setSavingNotes(false);
    }
  };

  // Form handlers (status is always calculated automatically — never manually set)
  const handleOpenNewForm = () => {
    if (onNavigateNewCustomer) {
      onNavigateNewCustomer();
      return;
    }
    setSelectedCustomer(null);
    setFormErrors({});
    setFormData({
      personType: "PF",
      name: "",
      legalName: "",
      tradeName: "",
      responsibleName: "",
      contact: "",
      email: "",
      cpfCnpj: "",
      birthDate: "",
      address: "",
      number: "",
      neighborhood: "",
      city: "",
      state: "",
      zipCode: "",
      notes: "",
      contacts: [],
      addresses: [],
      tags: [],
      internalNotes: [],
      commercialNotes: [],
    });
    setIsModalOpen(true);
  };

  const handleOpenEdit = (customer: Customer) => {
    setSelectedCustomer(customer);
    setFormErrors({});
    const inferredType = inferCustomerPersonType(customer);
    const rawDoc = asString(customer?.cpfCnpj || (customer as any)?.cpf);
    const docDigits = onlyDigits(rawDoc);
    const formattedDoc = docDigits
      ? inferredType === "PJ"
        ? formatCNPJ(docDigits)
        : formatCPF(docDigits)
      : rawDoc;
    const safeContact = asString(customer?.contact || customer?.phone);
    const safeEmail = asString(customer?.email);
    const safeNotes = asString(customer?.notes);
    const existingContacts = asArray<CustomerContact>(customer?.contacts).filter(Boolean);
    const existingAddresses = asArray<CustomerAddress>(customer?.addresses).filter(Boolean);
    const existingTags = asArray<CustomerTag>(customer?.tags).filter((t) => t && typeof t === "object");
    const existingInternalNotes = asArray<CustomerNote>(customer?.internalNotes).filter(Boolean);
    const existingCommercialNotes = asArray<CustomerNote>(customer?.commercialNotes).filter(Boolean);

    setFormData({
      personType: inferredType,
      name: asString(customer?.name),
      legalName:
        inferredType === "PJ"
          ? asString(customer?.legalName || customer?.name)
          : asString(customer?.legalName),
      tradeName: asString(customer?.tradeName),
      responsibleName: asString(customer?.responsibleName),
      contact: safeContact ? formatPhone(safeContact) : "",
      email: safeEmail,
      cpfCnpj: formattedDoc,
      birthDate: normalizeBirthDateForDateInput(asString(customer?.birthDate)),
      address: asString(customer?.address),
      number: asString(customer?.number),
      neighborhood: asString(customer?.neighborhood),
      city: asString(customer?.city),
      state: asString(customer?.state),
      zipCode: asString(customer?.zipCode),
      notes: safeNotes,
      contacts: existingContacts.length > 0 ? existingContacts : [{
        id: Math.random().toString(),
        phone: safeContact,
        email: safeEmail,
        type: 'Principal',
        isMain: true
      }],
      addresses: existingAddresses.length > 0 ? existingAddresses : [{
        id: Math.random().toString(),
        zipCode: asString(customer?.zipCode),
        street: asString(customer?.address),
        number: asString(customer?.number),
        neighborhood: asString(customer?.neighborhood),
        city: asString(customer?.city),
        state: asString(customer?.state),
        isMain: true
      }],
      tags: existingTags,
      internalNotes: existingInternalNotes.length > 0 ? existingInternalNotes : (safeNotes ? [{
        id: Math.random().toString(),
        date: new Date().toISOString(),
        userId: 'system',
        userName: 'Sistema',
        note: safeNotes,
        type: 'internal'
      }] : []),
      commercialNotes: existingCommercialNotes,
    });
    setIsDetailDrawerOpen(false);
    setIsModalOpen(true);
  };

  const confirmDelete = async () => {
    if (customerToDelete) {
      setLoading(true);
      try {
        await deleteCustomer(customerToDelete);
        if (activeCustomer?.id === customerToDelete) {
          setIsDetailDrawerOpen(false);
          setSelectedCustomer(null);
        }
      } catch (error) {
        console.error("Erro ao deletar cliente:", error);
      } finally {
        setLoading(false);
        setCustomerToDelete(null);
      }
    }
  };

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;

    const validation = validateAdminCustomerInput({
      personType: formData.personType,
      name: formData.name,
      legalName: formData.legalName,
      contact: formData.contact,
      cpfCnpj: formData.cpfCnpj,
    });

    const nextErrors: Record<string, string> = { ...validation.errors };
    if (!nextErrors.cpfCnpj && documentDuplicateEval.blockingDuplicate) {
      const targetField = documentDuplicateEval.errorField || "cpfCnpj";
      const dup = documentDuplicateEval.blockingDuplicate;
      const docLabel = formData.personType === "PJ" ? "CNPJ" : "CPF";
      nextErrors[targetField] =
        documentDuplicateEval.message ||
        `Este ${docLabel} já está cadastrado para ${getCustomerDisplayName(dup) || dup.name}${
          dup.code ? ` (Cód. ${dup.code})` : ""
        }.`;
    }

    if (Object.keys(nextErrors).length > 0) {
      setFormErrors(nextErrors);
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: Object.values(nextErrors)[0],
        priority: 'HIGH',
        customerName: '',
        productName: '',
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: false, title: 'Verifique os campos' }
      });
      requestAnimationFrame(() => focusFirstFormError(formEl));
      return;
    }

    setFormErrors({});
    setLoading(true);
    try {
      const isPJ = formData.personType === "PJ";
      const docDigits = onlyDigits(formData.cpfCnpj);
      const formattedDoc = docDigits
        ? isPJ
          ? formatCNPJ(docDigits)
          : formatCPF(docDigits)
        : "";
      const primaryName = isPJ
        ? formData.legalName.trim()
        : formData.name.trim();

      const normalizedAddresses: CustomerAddress[] = (() => {
        const list = Array.isArray(formData.addresses) ? [...formData.addresses] : [];
        const hasTopAddress = Boolean(
          formData.zipCode || formData.address || formData.number || formData.neighborhood || formData.city || formData.state
        );
        if (hasTopAddress) {
          const mainIdx = list.findIndex((a) => a.isMain);
          const updatedMain: CustomerAddress = {
            id: mainIdx >= 0 ? list[mainIdx].id : Math.random().toString(),
            zipCode: formData.zipCode,
            street: formData.address,
            number: formData.number,
            neighborhood: formData.neighborhood,
            city: formData.city,
            state: formData.state,
            isMain: true,
          };
          if (mainIdx >= 0) list[mainIdx] = { ...list[mainIdx], ...updatedMain };
          else list.unshift(updatedMain);
        }
        return list;
      })();

      const basePayload: Partial<Customer> = {
        ...formData,
        personType: formData.personType,
        name: primaryName,
        legalName: isPJ ? formData.legalName.trim() : "",
        tradeName: isPJ ? formData.tradeName.trim() : "",
        responsibleName: isPJ ? formData.responsibleName.trim() : "",
        birthDate: isPJ ? "" : formData.birthDate.trim(),
        contact: formData.contact.trim(),
        phone: formData.contact.trim(),
        email: formData.email.trim(),
        cpfCnpj: formattedDoc,
        contacts: formData.contacts,
        addresses: normalizedAddresses,
      };

      const computedStatus = calculateCustomerStatus(
        basePayload,
        activeCustomer ? customerOrders : []
      ).status;

      if (activeCustomer) {
        const targetCompany = preserveOrDefaultCompanyId(activeCustomer.companyId);
        await updateCustomer(activeCustomer.id, {
          ...basePayload,
          status: computedStatus,
          companyId: targetCompany,
        });
        orchestrator.dispatchEvent({
          type: 'FEEDBACK',
          message: 'Cliente atualizado com sucesso!',
          priority: 'HIGH',
          customerName: '',
          productName: '',
          companyId: OFFICIAL_COMPANY_ID,
          data: { success: true, title: 'Sucesso' }
        });
      } else {
        await addCustomer(
          {
            ...(basePayload as any),
            status: computedStatus,
            companyId: OFFICIAL_COMPANY_ID,
            totalSpent: 0,
            ordersCount: 0,
          },
          { bypassCpfCheck: true }
        );
        orchestrator.dispatchEvent({
          type: 'FEEDBACK',
          message: 'Cliente cadastrado com sucesso!',
          priority: 'HIGH',
          customerName: '',
          productName: '',
          companyId: OFFICIAL_COMPANY_ID,
          data: { success: true, title: 'Sucesso' }
        });
      }

      setIsModalOpen(false);
      setSelectedCustomer(null);
    } catch (error) {
      console.error("Erro ao salvar cliente:", error);
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: "Erro ao salvar cliente.",
        priority: 'HIGH',
        customerName: '',
        productName: '',
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: false, title: 'Erro' }
      });
    } finally {
      setLoading(false);
    }
  };

  // Copy full customer summary card to clipboard
  const handleCopyCustomerSummary = (customer: Customer) => {
    const statusInfo = customerStatusMap.get(customer.id);
    const computedStatus = statusInfo?.status || calculateCustomerStatus(customer, []).status;
    const lastPurchaseStr = statusInfo?.lastConfirmedPurchaseDate
      ? formatOrderDateBR(statusInfo.lastConfirmedPurchaseDate) || "Sem compra confirmada"
      : "Sem compra confirmada";

    const summaryText = `
=== RESUMO CRM CLIENTE ===
Código: #${customer.code}
Nome: ${customer.name}
Telefone: ${formatPhone(customer.contact || customer.phone || "")}
E-mail: ${customer.email || "Não cadastrado"}
CPF/CNPJ: ${customer.cpfCnpj ? formatCPFOrCNPJ(customer.cpfCnpj) : "Não cadastrado"}
Data de Nascimento: ${customer.birthDate || "Não informada"}
Endereço: ${customer.address ? `${customer.address}, ${customer.number} - ${customer.neighborhood}, ${customer.city}/${customer.state} (${customer.zipCode})` : "Sem endereço cadastrado"}
Status: ${computedStatus}${statusInfo?.missingSummary ? ` (Pendências: ${statusInfo.missingSummary})` : ""}

Histórico de Compras Confirmadas:
- Total Pedidos: ${statusInfo?.confirmedOrdersCount ?? (customer.ordersCount || 0)} un.
- Última Compra: ${lastPurchaseStr}
- Valor Investido: ${formatCurrency(statusInfo?.confirmedTotalSpent ?? (customer.totalSpent || 0))}
- Observações CRM: ${customer.notes || "Nenhuma anotação disponível"}
    `.trim();

    navigator.clipboard.writeText(summaryText);
    setCopiedId(customer.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Premium initials avatar renderer
  const renderAvatar = (name: unknown, url?: string, size: "sm" | "md" | "lg" = "sm") => {
    const safeName = asString(name, "Cliente").trim() || "Cliente";
    const initials = safeName
      .split(/\s+/)
      .map((n) => n[0] || "")
      .slice(0, 2)
      .join("")
      .toUpperCase();

    const dimensions = {
      sm: "w-10 h-10 text-xs",
      md: "w-12 h-12 text-sm",
      lg: "w-16 h-16 text-lg",
    };

    if (url) {
      return (
        <img
          src={url}
          alt={safeName}
          className={`${dimensions[size]} rounded-[10px] object-cover border border-slate-200`}
          referrerPolicy="no-referrer"
        />
      );
    }

    const gradients = [
      "from-slate-100 to-slate-200/80 text-[#0F2C59]",
      "from-amber-50 to-amber-100/80 text-[#A88334]",
      "from-emerald-50 to-emerald-100/80 text-emerald-700",
      "from-blue-50 to-blue-100/80 text-blue-700",
    ];

    const hash = safeName.split("").reduce((acc, char) => acc + char.charCodeAt(0), 0);
    const selectedGradient = gradients[hash % gradients.length];

    return (
      <div
        className={`${dimensions[size]} rounded-[10px] flex items-center justify-center font-semibold uppercase border border-slate-200/70 bg-gradient-to-tr ${selectedGradient}`}
      >
        {initials || "?"}
      </div>
    );
  };

  if (isModalOpen) {
    return (
      <AdminFormPageShell
        title={activeCustomer ? "Editar cliente" : "Novo cliente"}
        onBack={() => {
          setIsModalOpen(false);
          setSelectedCustomer(null);
          setFormErrors({});
        }}
        icon={<Users size={18} strokeWidth={1.75} />}
      >
        <form
          onSubmit={handleSave}
          noValidate
          className="w-full flex flex-col"
        >
          {/* 1. Dados Pessoais e Comerciais */}
          <AdminFormSection
            title="Dados pessoais e comerciais"
            icon={<Users size={16} strokeWidth={1.75} />}
            tint="rose"
          >
            <CustomerIdentityFields
              idPrefix="client-edit"
              values={formData}
              errors={formErrors}
              duplicateCustomer={duplicateCustomerInForm}
              sameDocumentCustomers={documentDuplicateEval.sameDocumentCustomers}
              requiresTradeName={documentDuplicateEval.requiresTradeName}
              duplicateField={documentDuplicateEval.errorField}
              onClearError={(field) => {
                if (formErrors[field]) {
                  setFormErrors((prev) => {
                    const next = { ...prev };
                    delete next[field];
                    return next;
                  });
                }
              }}
              onChange={(patch) =>
                setFormData((prev) => ({ ...prev, ...patch }))
              }
            />
          </AdminFormSection>

          {/* 2. Endereço */}
          <AdminFormSection
            title="Endereço"
            icon={<MapPin size={16} strokeWidth={1.75} />}
            tint="lilac"
          >
            <div className="grid grid-cols-1 md:grid-cols-6 gap-3">
              <div className="md:col-span-2 relative">
                <label htmlFor="client-edit-cep" className="admin-form-label">
                  CEP
                </label>
                <input
                  id="client-edit-cep"
                  type="text"
                  placeholder="00000-000"
                  className="admin-form-input"
                  value={formData.zipCode}
                  onChange={async (e) => {
                    const v = e.target.value.replace(/\D/g, "").slice(0, 8);
                    const formatted = v.length > 5 ? `${v.slice(0, 5)}-${v.slice(5)}` : v;
                    setFormData((prev) => ({ ...prev, zipCode: formatted }));
                    if (v.length === 8) {
                      setIsFetchingAddress(true);
                      try {
                        const address = await fetchAddressByCep(formatted);
                        if (address) {
                          setFormData((prev) => ({
                            ...prev,
                            address: address.address || prev.address,
                            neighborhood: address.neighborhood || prev.neighborhood,
                            city: address.city || prev.city,
                            state: address.state || prev.state,
                          }));
                          requestAnimationFrame(() => {
                            editNumberInputRef.current?.focus();
                          });
                        }
                      } finally {
                        setIsFetchingAddress(false);
                      }
                    }
                  }}
                />
                {isFetchingAddress && (
                  <div className="absolute right-3 top-9">
                    <RefreshCw size={14} className="animate-spin text-[#DB2777]" />
                  </div>
                )}
              </div>

              <div className="md:col-span-3">
                <label htmlFor="client-edit-street" className="admin-form-label">
                  Rua / Logradouro
                </label>
                <input
                  id="client-edit-street"
                  type="text"
                  placeholder="Rua das Acácias"
                  className="admin-form-input"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                />
              </div>

              <div className="md:col-span-1">
                <label htmlFor="client-edit-number" className="admin-form-label">
                  Número
                </label>
                <input
                  ref={editNumberInputRef}
                  id="client-edit-number"
                  type="text"
                  placeholder="123"
                  className="admin-form-input"
                  value={formData.number}
                  onChange={(e) => setFormData({ ...formData, number: e.target.value })}
                />
              </div>

              <div className="md:col-span-2">
                <label htmlFor="client-edit-neighborhood" className="admin-form-label">
                  Bairro
                </label>
                <input
                  id="client-edit-neighborhood"
                  type="text"
                  placeholder="Centro"
                  className="admin-form-input"
                  value={formData.neighborhood}
                  onChange={(e) =>
                    setFormData({ ...formData, neighborhood: e.target.value })
                  }
                />
              </div>

              <div className="md:col-span-3">
                <label htmlFor="client-edit-city" className="admin-form-label">
                  Cidade
                </label>
                <input
                  id="client-edit-city"
                  type="text"
                  placeholder="São Paulo"
                  className="admin-form-input"
                  value={formData.city}
                  onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                />
              </div>

              <div className="md:col-span-1">
                <label htmlFor="client-edit-state" className="admin-form-label">
                  UF
                </label>
                <select
                  id="client-edit-state"
                  className="admin-form-select"
                  value={formData.state}
                  onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                >
                  <option value="">UF</option>
                  {[
                    "AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG",
                    "PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO",
                  ].map((uf) => (
                    <option key={uf} value={uf}>
                      {uf}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </AdminFormSection>

          {/* 3. Contatos adicionais, Tags e Anotações */}
          <AdminFormSection
            title="Contatos, endereços adicionais e anotações"
            icon={<Bookmark size={16} strokeWidth={1.75} />}
            tint="sky"
          >
            <div className="space-y-4">
              <div>
                <label htmlFor="client-edit-notes" className="admin-form-label">
                  Observações iniciais
                </label>
                <textarea
                  id="client-edit-notes"
                  rows={2}
                  placeholder="Preferências, feedbacks..."
                  className="admin-form-textarea"
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                />
              </div>

              <ContactsSection
                contacts={formData.contacts}
                onChange={(contacts) => setFormData({ ...formData, contacts })}
              />

              <AddressesSection
                addresses={formData.addresses}
                onChange={(addresses) => setFormData({ ...formData, addresses })}
              />

              <TagsSection
                tags={formData.tags}
                onChange={(tags) => setFormData({ ...formData, tags })}
              />

              <NotesSection
                type="internal"
                notes={formData.internalNotes}
                onChange={(internalNotes) =>
                  setFormData({ ...formData, internalNotes })
                }
              />

              <NotesSection
                type="commercial"
                notes={formData.commercialNotes}
                onChange={(commercialNotes) =>
                  setFormData({ ...formData, commercialNotes })
                }
              />
            </div>
          </AdminFormSection>

          <AdminFormActions
            onCancel={() => {
              setIsModalOpen(false);
              setSelectedCustomer(null);
            }}
            cancelLabel="Cancelar"
            submitLabel={activeCustomer ? "Atualizar cliente" : "Cadastrar cliente"}
            savingLabel="Salvando..."
            isSaving={loading}
          />
        </form>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-4 pb-6 select-none">
      {/* HEADER SECTION */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb text-[#0F2C59]">
            <Users size={18} />
          </div>
          <div className="min-w-0">
            <h1 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#1B2537] tracking-tight">
              Clientes & CRM
            </h1>
            <p className="text-[12px] text-[#64748B]">
              Painel de clientes, comportamento e histórico de consumo
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <CSVHandler
            moduleName="Clientes"
            data={filteredCustomers.map((c) => {
              const info = customerStatusMap.get(c.id);
              return {
                ...c,
                status: info?.status || "Inativo",
                ordersCount: info?.confirmedOrdersCount ?? (c.ordersCount || 0),
                totalSpent: info?.confirmedTotalSpent ?? (c.totalSpent || 0),
              };
            })}
            companyId={companyId}
            fields={[
              "name",
              "code",
              "contact",
              "email",
              "cpfCnpj",
              "birthDate",
              "address",
              "city",
              "state",
              "zipCode",
              "status",
              "notes",
            ]}
            onImport={(newData) => {
              if (!companyId) {
                for (const item of newData) {
                  const autoStatus = calculateCustomerStatus(
                    { ...item, companyId },
                    []
                  ).status;
                  addCustomer(
                    {
                      ...item,
                      companyId,
                      totalSpent: parseFloat(item.totalSpent) || 0,
                      ordersCount: parseInt(item.ordersCount) || 0,
                      status: autoStatus,
                    },
                    { bypassCpfCheck: true }
                  );
                }
              }
            }}
          />

          <button
            type="button"
            onClick={() => {
              const rows = filteredCustomers.map((c) => {
                const info = customerStatusMap.get(c.id);
                const lastBuy = info?.lastConfirmedPurchaseDate
                  ? formatOrderDateBR(info.lastConfirmedPurchaseDate) || "Sem compra"
                  : "Sem compra";
                return [
                  c.name,
                  c.contact || "---",
                  c.email || "---",
                  `${info?.confirmedOrdersCount ?? (c.ordersCount || 0)}`,
                  lastBuy,
                  formatCurrency(info?.confirmedTotalSpent ?? (c.totalSpent || 0)),
                  info?.status || "Inativo",
                ];
              });
              const quickFilterLabels: Record<string, string> = {
                Todos: "Todos",
                Ativos: "Ativos",
                Inativos: "Inativos",
                Incompletos: "Incompletos",
                PF: "Pessoa Física",
                PJ: "Pessoa Jurídica",
                ComPedidos: "Com pedidos",
                SemPedidos: "Sem pedidos",
                Recorrentes: "Recorrentes",
                Aniversariantes: "Aniversariantes",
                VIP: "VIP",
                Novos: "Novos",
                MaiorLTV: "Maior LTV",
                MaiorFreq: "Maior frequência",
                Oportunidade: "Oportunidade",
                AltoValor: "Alto valor",
                SemCompra: "Sem compra",
                Prioritarios: "Prioritários",
              };
              exportGenericReportPDF({
                title: "Relatório CRM de Clientes",
                columns: ["Nome", "Telefone", "E-mail", "Pedidos", "Última Compra", "Total Gasto", "Status"],
                rows,
                filters: `Busca: ${searchTerm || "Nenhuma"} | Filtro rápido: ${quickFilterLabels[quickFilter] || quickFilter}`,
              });
            }}
            className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Printer size={16} /> Exportar PDF
          </button>

          <button
            type="button"
            onClick={handleOpenNewForm}
            className="admin-btn-primary h-[38px] px-4 rounded-[10px] text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <UserPlus size={16} /> Novo cliente
          </button>
        </div>
      </div>

      {/* METRIC CARDS GRID */}
      <div className="admin-grid-kpi">
        <button
          type="button"
          onClick={() => setQuickFilter("Todos")}
          className={`admin-glass-surface text-left p-3 sm:p-4 rounded-[12px] flex flex-col justify-between transition-all cursor-pointer ${
            quickFilter === "Todos" ? "ring-1 ring-[#0F2C59]/30 border-[#0F2C59]" : "hover:border-slate-300"
          }`}
        >
          <span className="text-[12px] font-medium text-[#64748B] block">Total de clientes</span>
          <div className="flex items-baseline justify-between gap-2 mt-1.5">
            <span className="text-[20px] font-semibold text-[#1B2537] tabular-nums">{clientKPIs.total}</span>
            <span className="text-[12px] text-[#64748B]">+{clientKPIs.newCustomers} em 30d</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setQuickFilter(quickFilter === "Ativos" ? "Todos" : "Ativos")}
          className={`admin-glass-surface text-left p-3 sm:p-4 rounded-[12px] flex flex-col justify-between transition-all cursor-pointer ${
            quickFilter === "Ativos" ? "border-emerald-500 ring-1 ring-emerald-500/20" : "hover:border-emerald-300"
          }`}
        >
          <span className="text-[12px] font-medium text-[#64748B] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
            Ativos
          </span>
          <div className="flex items-baseline justify-between gap-2 mt-1.5">
            <span className="text-[20px] font-semibold text-[#1B2537] tabular-nums">{clientKPIs.active}</span>
            <span className="text-[12px] text-emerald-700">Compra &lt; 6 meses</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setQuickFilter(quickFilter === "Inativos" ? "Todos" : "Inativos")}
          className={`admin-glass-surface text-left p-3 sm:p-4 rounded-[12px] flex flex-col justify-between transition-all cursor-pointer ${
            quickFilter === "Inativos" ? "border-slate-500 ring-1 ring-slate-500/20" : "hover:border-slate-300"
          }`}
        >
          <span className="text-[12px] font-medium text-[#64748B] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-slate-400 shrink-0" aria-hidden="true" />
            Inativos
          </span>
          <div className="flex items-baseline justify-between gap-2 mt-1.5">
            <span className="text-[20px] font-semibold text-[#1B2537] tabular-nums">{clientKPIs.inactive}</span>
            <span className="text-[12px] text-[#64748B]">6+ meses ou s/ compra</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setQuickFilter(quickFilter === "Incompletos" ? "Todos" : "Incompletos")}
          className={`admin-glass-surface text-left p-3 sm:p-4 rounded-[12px] flex flex-col justify-between transition-all cursor-pointer ${
            quickFilter === "Incompletos" ? "border-amber-500 ring-1 ring-amber-500/20" : "hover:border-amber-300"
          }`}
        >
          <span className="text-[12px] font-medium text-[#64748B] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
            Cadastros incompletos
          </span>
          <div className="flex items-baseline justify-between gap-2 mt-1.5">
            <span className="text-[20px] font-semibold text-[#1B2537] tabular-nums">{clientKPIs.incomplete}</span>
            <span className="text-[12px] text-amber-700">Dados pendentes</span>
          </div>
        </button>
      </div>

      {/* BIRTHDAYS CORNER */}
      {birthdayCustomers.length > 0 && (
        <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="admin-icon-orb text-[#A88334] bg-amber-50">
              <Cake size={16} />
            </div>
            <div className="min-w-0">
              <h2 className="whitespace-nowrap text-[14px] font-semibold text-[#1B2537]">
                Aniversariantes da semana
              </h2>
              <p className="text-[12px] text-[#64748B] truncate mt-0.5">
                {birthdayCustomers.map((c) => `${c.name} (${c.birthDate})`).join(", ")}
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 bg-amber-50 border border-amber-200/80 text-[12px] font-medium rounded-[8px] text-amber-800 shrink-0">
            {birthdayCustomers.length} aviso(s)
          </span>
        </div>
      )}

      {customers.length === 0 ? (
        <div className="admin-glass-surface rounded-[12px] p-8 sm:p-10 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 bg-slate-100 rounded-[12px] flex items-center justify-center mb-3 text-[#64748B]">
            <UserPlus size={22} />
          </div>
          <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537] mb-1">
            Nenhum cliente cadastrado
          </h2>
          <p className="text-[13px] text-[#64748B] max-w-md mb-4">
            Você ainda não possui nenhum cliente registrado. Cadastre seu primeiro cliente para construir seu relacionamento e registrar vendas.
          </p>
          <button
            type="button"
            onClick={handleOpenNewForm}
            className="admin-btn-primary h-[38px] px-4 rounded-[10px] text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus size={16} /> Cadastrar primeiro cliente
          </button>
        </div>
      ) : (
        <>
          {/* CONTROL ACTIONS BAR */}
          <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-3">
            <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
              {/* Main Search */}
              <div className="relative flex-1 min-w-0">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B]" size={16} />
                <input
                  type="text"
                  placeholder="Buscar por nome, telefone, e-mail, CPF/CNPJ, cidade ou código..."
                  className="admin-form-input pl-10"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <select
                  aria-label="Ordenar clientes por"
                  className="admin-form-select w-full lg:w-[210px]"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                >
                  <option value="newest">Ordenar: Mais recente</option>
                  <option value="oldest">Ordenar: Mais antigo</option>
                  <option value="name_asc">Ordenar: Nome A-Z</option>
                  <option value="name_desc">Ordenar: Nome Z-A</option>
                  <option value="revenue">Ordenar: Maior faturamento</option>
                  <option value="orders">Ordenar: Mais pedidos</option>
                </select>
              </div>
            </div>

            {/* Quick Filters */}
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: "Todos", label: "Todos", count: clientKPIs.total, dotClass: "" },
                { id: "Ativos", label: "Ativos", count: clientKPIs.active, dotClass: "bg-emerald-500" },
                { id: "Inativos", label: "Inativos", count: clientKPIs.inactive, dotClass: "bg-slate-400" },
                { id: "Incompletos", label: "Cadastros incompletos", count: clientKPIs.incomplete, dotClass: "bg-amber-400" },
                { id: "PF", label: "Pessoa Física" },
                { id: "PJ", label: "Pessoa Jurídica" },
                { id: "Recorrentes", label: "Recorrentes" },
                { id: "Novos", label: "Novos" },
                { id: "VIP", label: "VIP" },
                { id: "MaiorLTV", label: "Maior LTV" },
                { id: "MaiorFreq", label: "Maior Freq." },
                { id: "Aniversariantes", label: "Aniversariantes" },
                { id: "Oportunidade", label: "Oportunidade Retorno" },
                { id: "AltoValor", label: "Alto Valor" },
                { id: "SemCompra", label: "Sem Compra Recente" },
                { id: "Prioritarios", label: "Prioritários" }
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setQuickFilter(f.id as any)}
                  className={`admin-filter-chip ${
                    quickFilter === f.id ? "admin-filter-chip-active" : ""
                  }`}
                >
                  {f.dotClass && (
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${f.dotClass}`} aria-hidden="true" />
                  )}
                  <span>{f.label}</span>
                  {typeof f.count === "number" && (
                    <span className={`text-[11px] tabular-nums ${quickFilter === f.id ? "text-slate-300" : "text-[#64748B]"}`}>
                      ({f.count})
                    </span>
                  )}
                </button>
              ))}
              {quickFilter !== "Todos" && (
                <button
                  type="button"
                  onClick={() => setQuickFilter("Todos")}
                  className="admin-btn-ghost h-[38px] px-3 rounded-[10px] text-[13px] font-medium text-rose-600 hover:text-rose-700 hover:bg-rose-50 transition-all ml-auto inline-flex items-center gap-2 cursor-pointer"
                >
                  <X size={16} /> Limpar filtro
                </button>
              )}
            </div>
          </div>

          {/* CUSTOMER LISTING (DESKTOP TABLE + COMPACT MOBILE LIST) */}
          {paginatedCustomers.length === 0 ? (
            <div className="admin-glass-surface rounded-[12px] p-8 flex flex-col items-center justify-center text-center">
              <div className="w-12 h-12 bg-slate-100 rounded-[12px] flex items-center justify-center mb-3 text-[#64748B]">
                <Search size={20} />
              </div>
              <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537] mb-1">
                Nenhum cliente encontrado
              </h2>
              <p className="text-[13px] text-[#64748B] max-w-sm">
                Não encontramos nenhum cliente que corresponda aos filtros e termos de pesquisa atuais.
              </p>
            </div>
          ) : (
            <>
              {/* DESKTOP / TABLET HORIZONTAL TABLE */}
              <div className="hidden md:block admin-glass-surface rounded-[12px] border border-slate-200/80">
                <div className="overflow-x-auto w-full rounded-[12px]">
                  <table className="w-full text-left text-[11.5px] xl:text-[12px] 2xl:text-[12.5px]">
                    <thead>
                      <tr className="bg-slate-50/80 border-b border-slate-200 text-[#64748B] font-semibold text-[11px] 2xl:text-[11.5px]">
                        <th className="py-2.5 pl-2 pr-0.5 w-6" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label="Selecionar todos os clientes filtrados"
                            checked={
                              filteredCustomers.length > 0 &&
                              selectedIds.length === filteredCustomers.length
                            }
                            onChange={(e) => handleSelectAll(e.target.checked)}
                          />
                        </th>
                        <th className="py-2.5 px-1 2xl:px-2 whitespace-nowrap">Código</th>
                        <th className="py-2.5 px-1 2xl:px-2 min-w-[100px] 2xl:min-w-[145px]">Nome do cliente</th>
                        <th className="py-2.5 px-1 2xl:px-2 whitespace-nowrap">WhatsApp</th>
                        <th className="py-2.5 px-1 2xl:px-2 leading-tight whitespace-nowrap">Cidade / UF</th>
                        <th className="py-2.5 px-1 2xl:px-2 leading-tight">Status automático</th>
                        <th className="py-2.5 px-1 2xl:px-2 text-center leading-tight">Compras confirmadas</th>
                        <th className="py-2.5 px-1 2xl:px-2 leading-tight">Última compra</th>
                        <th className="py-2.5 px-1 2xl:px-2 text-right leading-tight">Valor total investido</th>
                        <th className="py-2.5 pl-1 pr-2 text-right whitespace-nowrap w-[46px] 2xl:w-[96px]">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="text-[#1B2537]">
                      {paginatedCustomers.map((c) => {
                        const statusInfo = customerStatusMap.get(c.id);
                        const statusMeta = getStatusIndicatorMeta(statusInfo?.status || "Inativo");
                        const confirmedOrdersCount = statusInfo?.confirmedOrdersCount ?? (c.ordersCount || 0);
                        const confirmedSpent = statusInfo?.confirmedTotalSpent ?? (c.totalSpent || 0);
                        const lastPurchaseDate = statusInfo?.lastConfirmedPurchaseDate || null;
                        const isChecked = selectedIds.includes(c.id);
                        const rawPhone = c.contact || c.phone || "";

                        return (
                          <tr
                            key={c.id}
                            onClick={() => {
                              setDrawerTab("details");
                              setSelectedCustomer(c);
                              setIsDetailDrawerOpen(true);
                            }}
                            className={`transition-colors cursor-pointer group ${
                              isChecked ? "bg-slate-50/90" : ""
                            }`}
                          >
                            <td className="py-2.5 pl-2 pr-0.5 w-6" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                aria-label={`Selecionar ${c.name}`}
                                checked={isChecked}
                                onChange={(e) => handleSelectOne(c.id, e.target.checked)}
                              />
                            </td>
                            <td className="py-2.5 px-1 2xl:px-2 font-mono text-[11px] xl:text-[11.5px] 2xl:text-[12px] font-semibold text-[#A88334] whitespace-nowrap">
                              #{c.code || "---"}
                            </td>
                            <td className="py-2.5 px-1 2xl:px-2 max-w-[140px] 2xl:max-w-[200px]">
                              <span className="font-semibold text-[#1B2537] group-hover:text-[#0F2C59] transition-colors truncate block">
                                {getCustomerDisplayName(c) || c.name}
                              </span>
                            </td>
                            <td className="py-2.5 px-1 2xl:px-2 font-mono text-[11px] xl:text-[11.5px] 2xl:text-[12px] whitespace-nowrap">
                              <div className="inline-flex items-center gap-0.5 2xl:gap-1">
                                <span>{formatPhone(rawPhone) || "---"}</span>
                                {rawPhone && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const wa = buildWhatsappUrl(rawPhone);
                                      if (wa) openExternalUrl(wa);
                                    }}
                                    className="hidden 2xl:inline-flex admin-btn-ghost admin-btn-compact w-7 h-7 min-h-[24px] p-0 rounded-[7px] text-emerald-600 hover:bg-emerald-50 cursor-pointer"
                                    title="Abrir conversa no WhatsApp"
                                    aria-label={`Conversar no WhatsApp com ${c.name}`}
                                  >
                                    <MessageSquare size={14} />
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-1 2xl:px-2 text-[#475569] min-w-[140px] 2xl:min-w-[180px] whitespace-nowrap">
                              {c.city ? `${c.city}${c.state ? ` / ${c.state}` : ""}` : "---"}
                            </td>
                            <td className="py-2.5 px-1 2xl:px-2 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 2xl:px-2 py-0.5 rounded-[8px] text-[10.5px] xl:text-[11px] font-medium border ${statusMeta.textClass} ${statusMeta.subtleBgClass}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusMeta.dotClass}`} aria-hidden="true" />
                                <span>{statusMeta.label}</span>
                              </span>
                            </td>
                            <td className="py-2.5 px-1 2xl:px-2 text-center font-mono font-medium tabular-nums">
                              {confirmedOrdersCount}
                            </td>
                            <td className="py-2.5 px-1 2xl:px-2 text-[11px] xl:text-[11.5px] 2xl:text-[12px] text-[#475569] whitespace-nowrap tabular-nums">
                              {lastPurchaseDate ? formatOrderDateBR(lastPurchaseDate) || "Sem compra" : "Sem compra"}
                            </td>
                            <td className="py-2.5 px-1 2xl:px-2 text-right font-mono font-semibold text-[#0F2C59] whitespace-nowrap tabular-nums">
                              {formatCurrency(confirmedSpent)}
                            </td>
                            <td className="py-2.5 pl-1 pr-2 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                              <div className="inline-flex items-center justify-end gap-0.5 2xl:gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDrawerTab("details");
                                    setSelectedCustomer(c);
                                    setIsDetailDrawerOpen(true);
                                  }}
                                  className="hidden 2xl:inline-flex admin-btn-ghost admin-btn-compact w-7 h-7 min-h-[28px] p-0 rounded-[8px] text-[#64748B] hover:text-[#0F2C59] cursor-pointer"
                                  title="Visualizar detalhes"
                                  aria-label={`Visualizar detalhes de ${c.name}`}
                                >
                                  <Eye size={15} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenEdit(c)}
                                  className="hidden 2xl:inline-flex admin-btn-ghost admin-btn-compact w-7 h-7 min-h-[28px] p-0 rounded-[8px] text-[#64748B] hover:text-[#0F2C59] cursor-pointer"
                                  title="Editar cliente"
                                  aria-label={`Editar ${c.name}`}
                                >
                                  <Edit2 size={15} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => handleToggleRowActions(e, c.id)}
                                  aria-expanded={openDropdownId === c.id}
                                  aria-haspopup="menu"
                                  className={`admin-btn-secondary admin-btn-compact w-7 h-7 min-h-[28px] p-0 rounded-[8px] cursor-pointer ${
                                    openDropdownId === c.id ? "text-[#0F2C59] border-[#D4AF37]" : "text-[#475569]"
                                  }`}
                                  title="Mais ações"
                                  aria-label={`Mais ações para ${c.name}`}
                                >
                                  <MoreHorizontal size={16} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* MOBILE COMPACT VERTICAL LIST (NOT BIG CARDS) */}
              <div className="md:hidden admin-glass-surface rounded-[12px] border border-slate-200/80 divide-y divide-slate-200/75">
                {paginatedCustomers.map((c) => {
                  const statusInfo = customerStatusMap.get(c.id);
                  const statusMeta = getStatusIndicatorMeta(statusInfo?.status || "Inativo");
                  const confirmedOrdersCount = statusInfo?.confirmedOrdersCount ?? (c.ordersCount || 0);
                  const confirmedSpent = statusInfo?.confirmedTotalSpent ?? (c.totalSpent || 0);
                  const rawPhone = c.contact || c.phone || "";
                  const isChecked = selectedIds.includes(c.id);

                  return (
                    <div
                      key={c.id}
                      onClick={() => {
                        setDrawerTab("details");
                        setSelectedCustomer(c);
                        setIsDetailDrawerOpen(true);
                      }}
                      className={`px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                        isChecked ? "bg-slate-50/90" : "hover:bg-slate-50/70"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Selecionar ${c.name}`}
                            checked={isChecked}
                            onChange={(e) => handleSelectOne(c.id, e.target.checked)}
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono text-[11px] font-semibold text-[#A88334] shrink-0">
                              #{c.code || "---"}
                            </span>
                            <span className="font-semibold text-[13.5px] text-[#1B2537] truncate">
                              {getCustomerDisplayName(c) || c.name}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[6px] text-[10.5px] font-medium shrink-0 border ${statusMeta.textClass} ${statusMeta.subtleBgClass}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusMeta.dotClass}`} aria-hidden="true" />
                              <span>
                                {statusMeta.label === "Cadastro incompleto" ? "Incompleto" : statusMeta.label}
                              </span>
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-[11.5px] text-[#64748B]">
                            <span className="font-mono">
                              {formatPhone(rawPhone) || "Sem WhatsApp"}
                            </span>
                            {c.city && (
                              <span className="whitespace-nowrap">
                                · {c.city}{c.state ? `/${c.state}` : ""}
                              </span>
                            )}
                            <span className="font-semibold text-[#0F2C59] tabular-nums">
                              · {confirmedOrdersCount} {confirmedOrdersCount === 1 ? "compra" : "compras"} · {formatCurrency(confirmedSpent)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={(e) => handleToggleRowActions(e, c.id)}
                          aria-expanded={openDropdownId === c.id}
                          aria-haspopup="menu"
                          className="admin-btn-secondary admin-btn-compact w-9 h-9 min-h-[36px] p-0 rounded-[8px] text-[#475569] cursor-pointer"
                          title="Ações do cliente"
                          aria-label={`Ações para ${c.name}`}
                        >
                          <MoreHorizontal size={16} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* FIXED FLOATING ACTIONS MENU (PORTALED TO BODY SO NEVER CLIPPED) */}
              {openDropdownId && dropdownPosition && typeof document !== "undefined" && (() => {
                const targetCustomer = paginatedCustomers.find((c) => c.id === openDropdownId);
                if (!targetCustomer) return null;
                const targetPhone = targetCustomer.contact || targetCustomer.phone || "";
                const targetWhatsappUrl = targetPhone
                  ? buildWhatsappUrl(targetPhone, undefined, { fallbackToOfficial: false })
                  : null;
                const isGeneratingThis = generatingLinkAction?.customerId === targetCustomer.id;

                return createPortal(
                  <div
                    role="menu"
                    onClick={(e) => e.stopPropagation()}
                    style={{ top: dropdownPosition.top, left: dropdownPosition.left }}
                    className="admin-floating-menu fixed z-[260] w-[244px] bg-white rounded-[12px] border border-slate-200 shadow-2xl p-1.5 flex flex-col gap-0.5 font-['Poppins',sans-serif]"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenDropdownId(null);
                        setDropdownPosition(null);
                        setDrawerTab("details");
                        setSelectedCustomer(targetCustomer);
                        setIsDetailDrawerOpen(true);
                      }}
                      className="admin-btn-compact admin-orders-menu-item w-full flex items-center justify-start gap-2.5 px-2.5 py-2 text-left cursor-pointer"
                    >
                      <Eye size={15} className="text-[#0F2C59] shrink-0" />
                      <span>Visualizar detalhes</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenDropdownId(null);
                        setDropdownPosition(null);
                        handleOpenEdit(targetCustomer);
                      }}
                      className="admin-btn-compact admin-orders-menu-item w-full flex items-center justify-start gap-2.5 px-2.5 py-2 text-left cursor-pointer"
                    >
                      <Edit2 size={15} className="text-[#0F2C59] shrink-0" />
                      <span>Editar cadastro</span>
                    </button>

                    {onNewOrder && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenDropdownId(null);
                          setDropdownPosition(null);
                          onNewOrder(targetCustomer.id);
                        }}
                        className="admin-btn-compact admin-orders-menu-item w-full flex items-center justify-start gap-2.5 px-2.5 py-2 text-left cursor-pointer"
                      >
                        <ShoppingBag size={15} className="text-[#A88334] shrink-0" />
                        <span>Novo pedido</span>
                      </button>
                    )}

                    <div className="my-1 border-t border-slate-100" />

                    <button
                      type="button"
                      role="menuitem"
                      disabled={generatingLinkAction !== null}
                      onClick={() => {
                        setOpenDropdownId(null);
                        setDropdownPosition(null);
                        void handleCopyCompletionLink(targetCustomer);
                      }}
                      className="admin-btn-compact admin-orders-menu-item w-full flex items-center justify-start gap-2.5 px-2.5 py-2 text-left cursor-pointer disabled:opacity-50"
                    >
                      {isGeneratingThis && generatingLinkAction?.mode === "copy" ? (
                        <Loader2 size={15} className="animate-spin text-amber-600 shrink-0" />
                      ) : (
                        <Link2 size={15} className="text-amber-600 shrink-0" />
                      )}
                      <span>Copiar link de cadastro</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      disabled={generatingLinkAction !== null}
                      onClick={() => {
                        setOpenDropdownId(null);
                        setDropdownPosition(null);
                        void handleSendCompletionLinkWhatsapp(targetCustomer);
                      }}
                      className="admin-btn-compact admin-orders-menu-item w-full flex items-center justify-start gap-2.5 px-2.5 py-2 text-left cursor-pointer disabled:opacity-50"
                    >
                      {isGeneratingThis && generatingLinkAction?.mode === "whatsapp" ? (
                        <Loader2 size={15} className="animate-spin text-emerald-600 shrink-0" />
                      ) : (
                        <Send size={15} className="text-emerald-600 shrink-0" />
                      )}
                      <span>Compartilhar no WhatsApp</span>
                    </button>

                    {targetWhatsappUrl && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenDropdownId(null);
                          setDropdownPosition(null);
                          openExternalUrl(targetWhatsappUrl);
                        }}
                        className="admin-btn-compact admin-orders-menu-item w-full flex items-center justify-start gap-2.5 px-2.5 py-2 text-left cursor-pointer"
                      >
                        <MessageSquare size={15} className="text-emerald-600 shrink-0" />
                        <span>Conversar no WhatsApp</span>
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenDropdownId(null);
                        setDropdownPosition(null);
                        handleCopyCustomerSummary(targetCustomer);
                      }}
                      className="admin-btn-compact admin-orders-menu-item w-full flex items-center justify-start gap-2.5 px-2.5 py-2 text-left cursor-pointer"
                    >
                      <Copy size={15} className="text-[#64748B] shrink-0" />
                      <span>Copiar resumo CRM</span>
                    </button>

                    <div className="my-1 border-t border-slate-100" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenDropdownId(null);
                        setDropdownPosition(null);
                        setCustomerToDelete(targetCustomer.id);
                      }}
                      className="admin-btn-compact admin-orders-menu-item admin-orders-menu-item-danger w-full flex items-center justify-start gap-2.5 px-2.5 py-2 text-left cursor-pointer"
                    >
                      <Trash2 size={15} className="shrink-0" />
                      <span>Excluir cliente</span>
                    </button>
                  </div>,
                  document.body
                );
              })()}
            </>
          )}

      {/* PAGINATION */}
      {filteredCustomers.length > 0 && (
        <div className="admin-glass-surface flex flex-wrap items-center justify-between gap-2.5 p-3 sm:p-4 rounded-[12px]">
          <div className="text-[12px] text-[#64748B]">
            Exibindo {((currentPage - 1) * itemsPerPage) + 1} - {Math.min(currentPage * itemsPerPage, filteredCustomers.length)} de {filteredCustomers.length}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={itemsPerPage}
              onChange={(e) => {
                setItemsPerPage(Number(e.target.value) as any);
                setCurrentPage(1);
              }}
              className="admin-filter-select w-auto min-w-[130px]"
            >
              {[10, 20, 50, 100].map(v => <option key={v} value={v}>{v} por página</option>)}
            </select>
            <button
              type="button"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage(p => p - 1)}
              className="admin-btn-secondary h-[38px] px-3 rounded-[10px] text-[13px] font-medium disabled:opacity-50 cursor-pointer"
            >
              Anterior
            </button>
            <span className="text-[13px] font-semibold text-[#1B2537] tabular-nums px-1">
              {currentPage} de {Math.max(1, Math.ceil(filteredCustomers.length / itemsPerPage))}
            </span>
            <button
              type="button"
              disabled={currentPage >= Math.ceil(filteredCustomers.length / itemsPerPage)}
              onClick={() => setCurrentPage(p => p + 1)}
              className="admin-btn-secondary h-[38px] px-3 rounded-[10px] text-[13px] font-medium disabled:opacity-50 cursor-pointer"
            >
              Próximo
            </button>
          </div>
        </div>
      )}
      </>
      )}

      {/* DETAIL DRAWER / SLIDE OVER PANEL (AdminDrawer padronizado) */}
      <AdminDrawer
        open={Boolean(isDetailDrawerOpen && activeCustomer)}
        onClose={() => {
          setIsDetailDrawerOpen(false);
          setSelectedCustomer(null);
        }}
        title={activeCustomer?.name || ""}
        subtitle={
          activeCustomer ? `Código do cliente: #${activeCustomer.code || "---"}` : undefined
        }
        icon={
          activeCustomer
            ? renderAvatar(activeCustomer.name, activeCustomer.avatarUrl, "md")
            : undefined
        }
        statusColor={
          activeCustomerStatus?.status === "Ativo"
            ? "#10B981"
            : activeCustomerStatus?.status === "Cadastro incompleto"
              ? "#F59E0B"
              : "#D4AF37"
        }
        neonIntensity={
          activeCustomerStatus?.status === "Cadastro incompleto" ? "intense" : "medium"
        }
        maxWidthClassName="lg:max-w-[1060px]"
        summaryWidthClassName="lg:w-[290px]"
        zIndexClassName="z-[150]"
        ariaLabel={activeCustomer ? `Cliente ${activeCustomer.name}` : "Detalhes do cliente"}
        badges={
          activeCustomer
            ? (() => {
                const activeMeta = getStatusIndicatorMeta(activeCustomerStatus?.status || "Inativo");
                return (
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[8px] text-[11px] font-medium border ${activeMeta.subtleBgClass} ${activeMeta.textClass}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeMeta.dotClass}`} aria-hidden="true" />
                    <span>{activeMeta.label}</span>
                  </span>
                );
              })()
            : undefined
        }
        navigation={
          activeCustomer
            ? (() => {
                const currentIndex = filteredCustomers.findIndex((c) => c.id === activeCustomer.id);
                if (currentIndex === -1 || filteredCustomers.length <= 1) return undefined;
                return {
                  currentIndex,
                  total: filteredCustomers.length,
                  hasPrev: currentIndex > 0,
                  hasNext: currentIndex < filteredCustomers.length - 1,
                  onPrev: () => {
                    if (currentIndex > 0) setSelectedCustomer(filteredCustomers[currentIndex - 1]);
                  },
                  onNext: () => {
                    if (currentIndex < filteredCustomers.length - 1) {
                      setSelectedCustomer(filteredCustomers[currentIndex + 1]);
                    }
                  },
                  label: "Navegar entre clientes",
                };
              })()
            : undefined
        }
        summaryColumn={
          activeCustomer
            ? (() => {
                const confirmedSpent =
                  activeCustomerStatus?.confirmedTotalSpent ?? (activeCustomer.totalSpent || 0);
                const confirmedCount =
                  activeCustomerStatus?.confirmedOrdersCount ?? (activeCustomer.ordersCount || 0);
                const avgTicket = confirmedCount > 0 ? confirmedSpent / confirmedCount : 0;
                return (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 lg:grid-cols-1 gap-2">
                      <div className="admin-glass-surface admin-glow-bottom-medium rounded-[12px] p-3">
                        <span className="text-[11px] font-medium admin-text-muted block">
                          Total investido
                        </span>
                        <span className="text-[15px] font-semibold text-emerald-500 mt-0.5 block tabular-nums">
                          {formatCurrency(confirmedSpent)}
                        </span>
                      </div>
                      <div className="admin-glass-surface rounded-[12px] p-3">
                        <span className="text-[11px] font-medium admin-text-muted block">
                          Compras confirmadas
                        </span>
                        <span className="text-[15px] font-semibold admin-heading-color mt-0.5 block tabular-nums">
                          {confirmedCount} un.
                        </span>
                      </div>
                      <div className="admin-glass-surface admin-glass-tint-royal admin-glow-bottom-medium rounded-[12px] p-3">
                        <span className="text-[11px] font-medium admin-text-muted block">
                          Ticket médio
                        </span>
                        <span className="text-[15px] font-semibold admin-heading-color mt-0.5 block tabular-nums">
                          {formatCurrency(avgTicket)}
                        </span>
                      </div>
                    </div>

                    <div className="admin-tabs-rail flex lg:flex-col p-1 rounded-[10px] gap-1 overflow-x-auto scrollbar-hide">
                      {[
                        { id: "details", label: "Dados Gerais" },
                        { id: "intelligence", label: "Inteligência" },
                        { id: "orders", label: `Pedidos (${customerOrders.length})` },
                        { id: "products", label: "Produtos" },
                        { id: "timeline", label: "Histórico CRM" },
                        { id: "notes", label: "Notas CRM" },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setDrawerTab(tab.id as any)}
                          className={`admin-btn-compact h-[36px] px-3 rounded-[8px] text-[13px] font-medium text-left whitespace-nowrap shrink-0 cursor-pointer ${
                            drawerTab === tab.id ? "admin-tab-item-active" : "admin-tab-item-idle"
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()
            : undefined
        }
        footer={
          activeCustomer ? (
            <div className="w-full flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => handleCopyCustomerSummary(activeCustomer)}
                className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <Copy size={16} /> Copiar resumo
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsDetailDrawerOpen(false);
                    handleOpenEdit(activeCustomer);
                  }}
                  className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium cursor-pointer"
                >
                  Editar dados
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsDetailDrawerOpen(false);
                    setCustomerToDelete(activeCustomer.id);
                  }}
                  className="admin-btn-danger h-[38px] px-3.5 rounded-[10px] text-[13px] font-semibold transition-all cursor-pointer"
                >
                  Excluir
                </button>
              </div>
            </div>
          ) : undefined
        }
      >
        {activeCustomer && (
          <div>
                {drawerTab === "details" && (
                  <div className="space-y-4">
                    {/* Incomplete registration banner */}
                    {activeCustomerStatus?.status === "Cadastro incompleto" && activeCustomerStatus.missingFields.length > 0 && (
                      <div className="bg-amber-50/80 p-3 sm:p-4 rounded-[12px] border border-amber-200/80 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold text-amber-900 flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
                            Cadastro incompleto — dados obrigatórios pendentes
                          </span>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(activeCustomer)}
                            className="text-[12px] font-semibold text-amber-900 underline hover:text-amber-700 cursor-pointer shrink-0"
                          >
                            Editar no Admin
                          </button>
                        </div>
                        <ul className="flex flex-wrap gap-1.5">
                          {activeCustomerStatus.missingFields.map((field) => (
                            <li
                              key={field.key}
                              className="text-[12px] font-medium text-amber-900 bg-white/80 border border-amber-200/80 px-2.5 py-1 rounded-[8px]"
                            >
                              {field.label}
                            </li>
                          ))}
                        </ul>
                        <div className="pt-2 border-t border-amber-200/70 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleCopyCompletionLink(activeCustomer)}
                            disabled={generatingLinkAction !== null}
                            className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium text-amber-900 inline-flex items-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            {generatingLinkAction?.customerId === activeCustomer.id && generatingLinkAction.mode === "copy" ? (
                              <Loader2 size={16} className="animate-spin" />
                            ) : copiedCompletionLinkId === activeCustomer.id ? (
                              <Check size={16} className="text-emerald-600" />
                            ) : (
                              <Link2 size={16} />
                            )}
                            <span>
                              {copiedCompletionLinkId === activeCustomer.id
                                ? "Link copiado!"
                                : "Copiar link de cadastro"}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSendCompletionLinkWhatsapp(activeCustomer)}
                            disabled={generatingLinkAction !== null}
                            className="admin-btn-primary h-[38px] px-3.5 rounded-[10px] bg-emerald-600 hover:bg-emerald-700 text-white text-[13px] font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            {generatingLinkAction?.customerId === activeCustomer.id && generatingLinkAction.mode === "whatsapp" ? (
                              <Loader2 size={16} className="animate-spin" />
                            ) : (
                              <Send size={16} />
                            )}
                            <span>Enviar pelo WhatsApp</span>
                          </button>
                          <span className="text-[12px] text-amber-800/80 w-full">
                            Link exclusivo válido por 7 dias. Gerar um novo link invalida automaticamente o anterior.
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Dados Principais */}
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px]">
                      <div className="flex justify-between items-center mb-3">
                        <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537] flex items-center gap-2">
                          <Users size={16} className="text-[#0F2C59]" /> Dados principais
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {(() => {
                          const drawerPersonType = inferCustomerPersonType(activeCustomer);
                          const isDrawerPJ = drawerPersonType === "PJ";
                          const rawDoc = activeCustomer.cpfCnpj || (activeCustomer as any).cpf || "";
                          const formattedDoc = rawDoc ? formatCPFOrCNPJ(rawDoc) : "-";
                          return (
                            <>
                              <div>
                                <span className="text-[12px] font-medium text-[#64748B] block">Tipo de pessoa</span>
                                <span className="text-[13px] font-semibold text-[#1B2537]">
                                  {isDrawerPJ ? "Pessoa Jurídica (PJ)" : "Pessoa Física (PF)"}
                                </span>
                              </div>
                              <div>
                                <span className="text-[12px] font-medium text-[#64748B] block">
                                  {isDrawerPJ ? "Razão social" : "Nome"}
                                </span>
                                <span className="text-[13px] font-semibold text-[#1B2537]">
                                  {isDrawerPJ ? activeCustomer.legalName || activeCustomer.name : activeCustomer.name}
                                </span>
                              </div>
                              {isDrawerPJ && (
                                <>
                                  <div>
                                    <span className="text-[12px] font-medium text-[#64748B] block">Nome fantasia</span>
                                    <span className="text-[13px] font-semibold text-[#1B2537]">
                                      {activeCustomer.tradeName || "-"}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-[12px] font-medium text-[#64748B] block">Responsável</span>
                                    <span className="text-[13px] font-semibold text-[#1B2537]">
                                      {activeCustomer.responsibleName || "-"}
                                    </span>
                                  </div>
                                </>
                              )}
                              <div>
                                <span className="text-[12px] font-medium text-[#64748B] block">
                                  {isDrawerPJ ? "CNPJ" : "CPF"}
                                </span>
                                <span className="text-[13px] font-semibold text-[#1B2537] tabular-nums">
                                  {formattedDoc}
                                </span>
                              </div>
                              {!isDrawerPJ && (
                                <div>
                                  <span className="text-[12px] font-medium text-[#64748B] block">Aniversário</span>
                                  <span className="text-[13px] font-semibold text-[#1B2537] tabular-nums">
                                    {formatBirthDateDisplay(activeCustomer.birthDate)}
                                  </span>
                                </div>
                              )}
                              <div>
                                <span className="text-[12px] font-medium text-[#64748B] block">WhatsApp / Telefone</span>
                                <span className="text-[13px] font-semibold text-[#1B2537] tabular-nums">
                                  {formatPhone(activeCustomer.contact || activeCustomer.phone || "") || "-"}
                                </span>
                              </div>
                              <div>
                                <span className="text-[12px] font-medium text-[#64748B] block">E-mail</span>
                                <span className="text-[13px] font-semibold text-[#1B2537] break-all">
                                  {activeCustomer.email || "-"}
                                </span>
                              </div>
                              <div className="sm:col-span-2">
                                <span className="text-[12px] font-medium text-[#64748B] block">Última compra confirmada</span>
                                <span className="text-[13px] font-semibold text-[#1B2537] tabular-nums">
                                  {activeCustomerStatus?.lastConfirmedPurchaseDate
                                    ? formatOrderDateBR(activeCustomerStatus.lastConfirmedPurchaseDate) || "Sem compra confirmada"
                                    : "Sem compra confirmada"}
                                </span>
                              </div>
                            </>
                          );
                        })()}
                      </div>
                    </div>

                    {/* Endereço */}
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px]">
                      <div className="flex justify-between items-center mb-3">
                        <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537] flex items-center gap-2">
                          <MapPin size={16} className="text-[#0F2C59]" /> Endereço
                        </h3>
                        <button
                          type="button"
                          className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
                          onClick={() => {
                            if (activeCustomer.address) {
                              const search = `${activeCustomer.address}, ${activeCustomer.number || ""} - ${activeCustomer.city || ""}`;
                              openExternalUrl(`https://maps.google.com/?q=${encodeURIComponent(search)}`);
                            }
                          }}
                        >
                          <MapPin size={16} /> Abrir mapa
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="sm:col-span-2">
                          <span className="text-[12px] font-medium text-[#64748B] block">Endereço completo</span>
                          <span className="text-[13px] font-semibold text-[#1B2537]">
                            {activeCustomer.address ? `${activeCustomer.address}, ${activeCustomer.number || "S/N"}` : "-"}
                          </span>
                        </div>
                        <div>
                          <span className="text-[12px] font-medium text-[#64748B] block">Bairro</span>
                          <span className="text-[13px] font-semibold text-[#1B2537]">{activeCustomer.neighborhood || "-"}</span>
                        </div>
                        <div>
                          <span className="text-[12px] font-medium text-[#64748B] block">Cidade / UF</span>
                          <span className="text-[13px] font-semibold text-[#1B2537]">{activeCustomer.city ? `${activeCustomer.city}/${activeCustomer.state || ""}` : "-"}</span>
                        </div>
                        <div>
                          <span className="text-[12px] font-medium text-[#64748B] block">CEP</span>
                          <span className="text-[13px] font-semibold text-[#1B2537]">{activeCustomer.zipCode || "-"}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {drawerTab === "intelligence" && (
                  <div className="space-y-4">
                    {/* Resumo Comercial */}
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px]">
                      <div className="flex items-center gap-2 mb-3">
                        <Activity size={16} className="text-[#0F2C59]" />
                        <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537]">Resumo comercial</h3>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="bg-slate-50/70 p-3 rounded-[10px] border border-slate-200/80">
                          <span className="text-[12px] font-medium text-[#64748B] block">Segmento</span>
                          <span className="text-[14px] font-semibold text-[#1B2537] mt-0.5 block">{activeCustomerMetrics?.segment || "Não classificado"}</span>
                        </div>
                        <div className="bg-slate-50/70 p-3 rounded-[10px] border border-slate-200/80">
                          <span className="text-[12px] font-medium text-[#64748B] block">Valor acumulado (LTV)</span>
                          <span className="text-[14px] font-semibold text-[#0F2C59] mt-0.5 block tabular-nums">{formatCurrency(activeCustomerMetrics?.ltv || 0)}</span>
                        </div>
                        <div className="bg-slate-50/70 p-3 rounded-[10px] border border-slate-200/80">
                          <span className="text-[12px] font-medium text-[#64748B] block">Ticket médio</span>
                          <span className="text-[14px] font-semibold text-[#1B2537] mt-0.5 block tabular-nums">{formatCurrency(activeCustomerMetrics?.avgTicket || 0)}</span>
                        </div>
                        <div className="bg-slate-50/70 p-3 rounded-[10px] border border-slate-200/80">
                          <span className="text-[12px] font-medium text-[#64748B] block">Frequência</span>
                          <span className="text-[14px] font-semibold text-[#1B2537] mt-0.5 block">{activeCustomerMetrics?.frequency ? `A cada ${activeCustomerMetrics.frequency} dias` : "Não informada"}</span>
                        </div>
                      </div>
                    </div>

                    {/* Ações Recomendadas */}
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] relative overflow-hidden">
                      <div className="flex items-center gap-2 mb-3">
                        <Zap size={16} className="text-[#A88334]" />
                        <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537]">Ações recomendadas</h3>
                      </div>
                      <div className="space-y-2.5">
                        {activeCustomerMetrics?.segment === 'VIP' && (
                          <div className="p-3 bg-amber-50 rounded-[10px] border border-amber-200/70 flex gap-2.5 items-start">
                            <Star size={16} className="text-amber-600 shrink-0 mt-0.5" />
                            <div>
                              <p className="text-[13px] font-semibold text-amber-900">Cliente VIP: manter relacionamento premium</p>
                              <p className="text-[12px] text-amber-800 mt-0.5">Sugerido contato especial para apresentar lançamentos ou oferecer atendimento exclusivo.</p>
                            </div>
                          </div>
                        )}
                        {activeCustomerMetrics?.segment === 'Inativo' && (
                          <div className="p-3 bg-rose-50 rounded-[10px] border border-rose-200/70 flex gap-2.5 items-start">
                            <Clock size={16} className="text-rose-600 shrink-0 mt-0.5" />
                            <div>
                              <p className="text-[13px] font-semibold text-rose-900">Cliente inativo: campanha de retorno</p>
                              <p className="text-[12px] text-rose-800 mt-0.5">Este cliente não compra há algum tempo. Sugerido enviar uma campanha de retorno com incentivo.</p>
                            </div>
                          </div>
                        )}
                        {activeCustomerMetrics?.segment === 'Recorrente' && (
                          <div className="p-3 bg-blue-50 rounded-[10px] border border-blue-200/70 flex gap-2.5 items-start">
                            <RefreshCw size={16} className="text-blue-600 shrink-0 mt-0.5" />
                            <div>
                              <p className="text-[13px] font-semibold text-blue-900">Cliente recorrente: sugerir recompra</p>
                              <p className="text-[12px] text-blue-800 mt-0.5">Cliente ativo e recorrente. Apresente novidades alinhadas aos produtos favoritos.</p>
                            </div>
                          </div>
                        )}
                        {activeCustomerMetrics?.segment === 'Novo' && (
                          <div className="p-3 bg-emerald-50 rounded-[10px] border border-emerald-200/70 flex gap-2.5 items-start">
                            <UserCheck size={16} className="text-emerald-600 shrink-0 mt-0.5" />
                            <div>
                              <p className="text-[13px] font-semibold text-emerald-900">Cliente novo: acompanhamento pós-venda</p>
                              <p className="text-[12px] text-emerald-800 mt-0.5">Realizar contato para avaliar a experiência da primeira compra e fortalecer o relacionamento.</p>
                            </div>
                          </div>
                        )}
                        {(!activeCustomerMetrics || !['VIP', 'Inativo', 'Recorrente', 'Novo'].includes(activeCustomerMetrics.segment)) && (
                          <p className="text-[12px] text-[#64748B]">Nenhuma ação recomendada no momento baseada no comportamento atual.</p>
                        )}
                      </div>
                    </div>

                    {/* Comportamento */}
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-3">
                      <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537]">Comportamento de compra</h3>
                      <div>
                        <span className="text-[12px] font-medium text-[#64748B] block mb-2">Top 3 produtos favoritos</span>
                        {customerProducts.slice(0, 3).length > 0 ? (
                          <div className="space-y-2">
                            {customerProducts.slice(0, 3).map((p, i) => (
                              <div key={i} className="flex justify-between items-center text-[13px] p-2.5 bg-slate-50 rounded-[10px] border border-slate-200/70">
                                <span className="font-medium text-[#1B2537] truncate">{p.name}</span>
                                <span className="text-[#64748B] font-semibold ml-2 shrink-0 tabular-nums">{p.qty} un.</span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[12px] text-[#64748B]">Sem dados suficientes</span>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-3 text-[12px]">
                        <div className="p-3 bg-slate-50 rounded-[10px] border border-slate-200/70">
                          <span className="block text-[#64748B] mb-0.5">Primeira compra</span>
                          <span className="font-semibold text-[#1B2537] tabular-nums">
                            {(() => {
                              const validMs = customerOrders
                                .map((o) => asDateMs(o?.createdAt, 0))
                                .filter((ms) => ms > 0);
                              return validMs.length > 0
                                ? formatOrderDateBR(new Date(Math.min(...validMs))) || "Não informada"
                                : "Não informada";
                            })()}
                          </span>
                        </div>
                        <div className="p-3 bg-slate-50 rounded-[10px] border border-slate-200/70">
                          <span className="block text-[#64748B] mb-0.5">Última compra</span>
                          <span className="font-semibold text-[#1B2537] tabular-nums">
                            {activeCustomerMetrics?.lastPurchaseDate ? formatOrderDateBR(activeCustomerMetrics.lastPurchaseDate) || "Não informada" : "Não informada"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {drawerTab === "orders" && (
                  <div className="space-y-3">
                    <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537] border-b border-slate-200 pb-2">
                      Histórico de pedidos ({customerOrders.length})
                    </h3>

                    {loadingSales ? (
                      <div className="flex justify-center p-6">
                        <RefreshCw className="animate-spin text-[#0F2C59]" size={20} />
                      </div>
                    ) : customerOrders.length === 0 ? (
                      <div className="admin-glass-surface text-center py-8 rounded-[12px] p-4">
                        <ShoppingBag size={24} className="mx-auto text-slate-300 mb-2" />
                        <p className="text-[13px] font-semibold text-[#1B2537]">Nenhum pedido encontrado</p>
                        <p className="text-[12px] text-[#64748B] mt-1">Este cliente ainda não realizou compras registradas no painel.</p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {customerOrders.map((order) => (
                          <div
                            key={order.id}
                            className="admin-glass-surface p-3 rounded-[12px] flex flex-col justify-between space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[13px] font-mono font-semibold text-[#0F2C59]">#{order.code || "---"}</span>
                              <span className={`px-2 py-0.5 rounded-[8px] text-[11px] font-semibold border ${
                                order.status === "paid" || order.status === "fully_paid"
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : "bg-amber-50 text-amber-700 border-amber-200"
                              }`}>
                                {translateStatus(order.status)}
                              </span>
                            </div>

                            <div className="text-[12px] text-[#475569]">
                              {order.items?.map((item) => `${item.quantity || 1}x ${item.product_name}`).join(", ")}
                            </div>

                            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                              <span className="text-[12px] text-[#64748B] tabular-nums">
                                {safeFormat(order.createdAt, "dd/MM/yyyy HH:mm") || "Não informado"}
                              </span>
                              <span className="text-[13px] font-semibold text-[#1B2537] tabular-nums">
                                {formatCurrency(order.total || 0)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {drawerTab === "products" && (
                  <div className="space-y-3">
                    <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537] border-b border-slate-200 pb-2">
                      Produtos preferidos do cliente
                    </h3>
                    {customerProducts.length === 0 ? (
                      <div className="admin-glass-surface text-center py-8 rounded-[12px] p-4">
                        <ShoppingBag size={24} className="mx-auto text-slate-300 mb-2" />
                        <p className="text-[13px] font-semibold text-[#1B2537]">Nenhum produto comprado</p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {customerProducts.map((p, idx) => (
                          <div
                            key={`p-pref-${idx}`}
                            className="admin-glass-surface p-3 rounded-[12px] flex items-center gap-3"
                          >
                            <div className="w-11 h-11 rounded-[10px] overflow-hidden border border-slate-200 bg-slate-50 shrink-0">
                              <img src={p.image} alt={p.name} className="w-full h-full object-cover" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-[13px] font-semibold text-[#1B2537] truncate">{p.name}</p>
                              <div className="flex items-center justify-between mt-1">
                                <span className="text-[12px] font-medium text-[#A88334] bg-amber-50 px-1.5 py-0.5 rounded-[6px]">
                                  {p.qty} comprados
                                </span>
                                <span className="text-[13px] font-semibold text-[#1B2537] tabular-nums">
                                  {formatCurrency(p.totalSpent)}
                                </span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {drawerTab === "timeline" && (
                  <div className="space-y-4">
                    <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537] border-b border-slate-200 pb-2">
                      Linha do tempo CRM
                    </h3>

                    <div className="relative pl-6 border-l-2 border-slate-200 ml-2.5 space-y-3 py-1">
                      {timelineEvents.map((ev) => {
                        const IconComponent = ev.icon;
                        return (
                          <div key={ev.id} className="relative">
                            <div className="absolute -left-[33px] top-1 w-6 h-6 rounded-full bg-white border border-slate-200 flex items-center justify-center text-[#1B2537]">
                              <IconComponent size={12} className={ev.statusColor === "emerald" ? "text-emerald-600" : "text-[#0F2C59]"} />
                            </div>

                            <div className="admin-glass-surface p-3 rounded-[12px] space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <h4 className="text-[13px] font-semibold text-[#1B2537]">{ev.title}</h4>
                                <span className="text-[12px] text-[#64748B] tabular-nums">
                                  {formatOrderDateBR(ev.date) || "—"}
                                </span>
                              </div>
                              <p className="text-[12px] text-[#64748B] leading-relaxed">{ev.desc}</p>
                              {ev.valueLabel && (
                                <span className="inline-block mt-1 text-[12px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-[6px] tabular-nums">
                                  {ev.valueLabel}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {drawerTab === "notes" && (
                  <div className="space-y-3">
                    <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537] border-b border-slate-200 pb-2">
                      Observações e registro interno CRM
                    </h3>

                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-4">
                      <p className="text-[12px] text-[#64748B] leading-relaxed">
                        Escreva notas de atendimento, preferências de brindes, observações sobre entregas especiais ou feedbacks. Estas informações são estritamente internas e seguras.
                      </p>

                      <div className="space-y-4">
                        <NotesSection
                          notes={activeCustomer.internalNotes || []}
                          onChange={(internalNotes) => handleSaveNotes(internalNotes, activeCustomer.commercialNotes)}
                          type="internal"
                        />

                        <NotesSection
                          notes={activeCustomer.commercialNotes || []}
                          onChange={(commercialNotes) => handleSaveNotes(activeCustomer.internalNotes, commercialNotes)}
                          type="commercial"
                        />

                        <div className="pt-3 border-t border-slate-200">
                          <InteractionsSection
                            interactions={activeCustomer.interactions || []}
                            onChange={handleSaveInteractions}
                          />
                        </div>

                        {activeCustomer.notes && (
                          <div className="pt-3 border-t border-slate-200">
                            <span className="admin-form-label mb-1">Anotação legada</span>
                            <div className="bg-slate-50 p-3 rounded-[10px] border border-slate-200 text-[12px] text-[#64748B]">
                              {activeCustomer.notes}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
          </div>
        )}
      </AdminDrawer>

      {/* CONFIRM DELETE MODAL */}
      <AnimatePresence>
        {customerToDelete && (
          <div className="fixed inset-0 z-[170] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="admin-glass-surface max-w-sm w-full rounded-[12px] p-4 sm:p-5 text-center"
            >
              <div className="w-11 h-11 rounded-[10px] bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-3">
                <Trash2 size={20} />
              </div>
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537]">
                Excluir cliente permanentemente?
              </h3>
              <p className="text-[12px] text-[#64748B] mt-1.5 leading-relaxed">
                Essa ação não pode ser desfeita. Isso não apagará os pedidos feitos pelo cliente, mas removerá o registro cadastral do CRM permanentemente.
              </p>
              <div className="flex gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => setCustomerToDelete(null)}
                  className="admin-btn-secondary flex-1 h-[38px] rounded-[10px] text-[13px] font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={confirmDelete}
                  className="admin-btn-danger flex-1 h-[38px] rounded-[10px] text-[13px] font-semibold transition-all cursor-pointer"
                >
                  Sim, excluir
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* CONFIRM BULK DELETE MODAL */}
      <AnimatePresence>
        {isBulkDeleteModalOpen && (
          <div className="fixed inset-0 z-[170] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="admin-glass-surface max-w-sm w-full rounded-[12px] p-4 sm:p-5 text-center"
            >
              <div className="w-11 h-11 rounded-[10px] bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-3">
                <Trash2 size={20} />
              </div>
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#1B2537]">
                Excluir {selectedIds.length} clientes?
              </h3>
              <p className="text-[12px] text-[#64748B] mt-1.5 leading-relaxed">
                Você selecionou {selectedIds.length} clientes para exclusão permanente. Esta ação não poderá ser desfeita.
              </p>
              <div className="flex gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => setIsBulkDeleteModalOpen(false)}
                  className="admin-btn-secondary flex-1 h-[38px] rounded-[10px] text-[13px] font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleBulkDelete}
                  className="admin-btn-danger flex-1 h-[38px] rounded-[10px] text-[13px] font-semibold transition-all cursor-pointer"
                >
                  Sim, excluir todos
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* FLOATING ACTION STRIP FOR SELECTED ITEMS */}
      {selectedIds.length > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 admin-glass-surface shadow-2xl rounded-[12px] p-3 flex flex-wrap items-center gap-2 z-50 max-w-[calc(100vw-24px)]">
          <span className="text-[13px] font-medium text-[#1B2537] whitespace-nowrap px-1">
            {selectedIds.length} {selectedIds.length === 1 ? "cliente selecionado" : "clientes selecionados"}
          </span>
          <button
            type="button"
            onClick={() => setIsBulkDeleteModalOpen(true)}
            className="admin-btn-danger h-[38px] px-3.5 rounded-[10px] text-[13px] font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Trash2 size={16} /> Excluir selecionados
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds([])}
            className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium cursor-pointer"
          >
            Cancelar
          </button>
        </div>
      )}
    </div>
  );
});
