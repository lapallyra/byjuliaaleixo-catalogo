import React, { useState, useEffect, useMemo, useRef } from "react";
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
import { Customer, CompanyId, Order, CustomerContact, CustomerAddress, CustomerTag, CustomerNote } from "../../types";
import { OFFICIAL_COMPANY_ID, preserveOrDefaultCompanyId } from "../../config/company";
import { openExternalUrl } from "../../lib/openExternal";
import { buildWhatsappUrl } from "../../lib/whatsapp";
import {
  deleteCustomer,
  updateCustomer,
  addCustomer,
  
} from "../../services/firebaseService";
import { exportGenericReportPDF } from "../../utils/pdfGenerator";
import { calculateCustomerMetrics } from "../../utils/customerMetrics";
import {
  buildCustomerStatusMap,
  calculateCustomerStatus,
  validateAdminCustomerInput,
  CustomerAutomaticStatus,
} from "../../utils/customerStatus";
import { formatPhone, formatCPFOrCNPJ } from "../../utils/masks";
import { HorizontalScroll } from "../shared/HorizontalScroll";
import { motion, AnimatePresence } from "motion/react";
import { fetchAddressByCep } from "../../utils/address";
import { ContactsSection, AddressesSection } from "./CustomerFormSections";
import { TagsSection } from "./TagsSection";
import { NotesSection } from "./NotesSection";
import { InteractionsSection } from "./InteractionsSection";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import { CustomerInteraction } from "../../types";
import { asArray, asDateMs, asNumber, asString } from "../../utils/safeData";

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
  const s = (status || "").toLowerCase();
  const map: Record<string, string> = {
    "novo pedido": "Novo Pedido",
    "quote": "Orçamento",
    "orçamento": "Orçamento",
    "waiting_payment": "Aguardando Pagamento",
    "waiting_deposit": "Aguardando Sinal",
    "aguardando sinal": "Aguardando Sinal",
    "approval": "Aprovação de Arte",
    "aguardando aprovação cliente": "Aprovação de Arte",
    "production": "Em Produção",
    "em produção": "Em Produção",
    "assembly": "Montagem",
    "montagem": "Montagem",
    "ready": "Pronto para Retirada",
    "pronto para entregar": "Pronto para Retirada",
    "delivery": "Enviado",
    "enviado": "Enviado",
    "delivered": "Entregue",
    "fully_paid": "Pago",
    "concluído (pagamento completo)": "Pago",
    "cancelled": "Cancelado"
  };
  return map[s] || status;
};
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";

import { normalizePhone, isOrderFromCustomer } from "../../utils/customerUtils";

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
    name: "",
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
        normName: asString(c?.name).toLowerCase().trim(),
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
      .filter(({ customer: c, normName, normEmail, normCity, normCode, cleanContact, cleanCpfCnpj }) => {
        const matchesSearch =
          !normSearch ||
          normName.includes(normSearch) ||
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
        if (quickFilter === "PF" && cleanCpfCnpj.length !== 11) return false;
        if (quickFilter === "PJ" && cleanCpfCnpj.length !== 14) return false;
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
    const handleClickOutside = () => setOpenDropdownId(null);
    document.addEventListener("click", handleClickOutside);
    return () => document.removeEventListener("click", handleClickOutside);
  }, []);

  // Birthday reminder for upcoming 7 days

  // Correlate sales to active selected customer for timeline, history, and aggregate products
  const customerOrders = useMemo(() => {
    if (!activeCustomer) return [];
    
    return sales.filter((o) => isOrderFromCustomer(o, activeCustomer));
  }, [sales, activeCustomer]);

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
        valueLabel: `R$ ${(o.total || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`,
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
      name: "",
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
    const safeContact = asString(customer?.contact || customer?.phone);
    const safeEmail = asString(customer?.email);
    const safeNotes = asString(customer?.notes);
    const existingContacts = asArray<CustomerContact>(customer?.contacts).filter(Boolean);
    const existingAddresses = asArray<CustomerAddress>(customer?.addresses).filter(Boolean);
    const existingTags = asArray<CustomerTag>(customer?.tags).filter((t) => t && typeof t === "object");
    const existingInternalNotes = asArray<CustomerNote>(customer?.internalNotes).filter(Boolean);
    const existingCommercialNotes = asArray<CustomerNote>(customer?.commercialNotes).filter(Boolean);

    setFormData({
      name: asString(customer?.name),
      contact: safeContact,
      email: safeEmail,
      cpfCnpj: asString(customer?.cpfCnpj || (customer as any)?.cpf),
      birthDate: asString(customer?.birthDate),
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
      name: formData.name,
      contact: formData.contact,
    });

    if (!validation.valid) {
      setFormErrors(validation.errors);
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: Object.values(validation.errors)[0],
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
        name: formData.name.trim(),
        contact: formData.contact.trim(),
        phone: formData.contact.trim(),
        email: formData.email.trim(),
        cpfCnpj: formData.cpfCnpj.trim(),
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
      ? statusInfo.lastConfirmedPurchaseDate.toLocaleDateString("pt-BR")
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
- Valor Investido: R$ ${(statusInfo?.confirmedTotalSpent ?? (customer.totalSpent || 0)).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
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
      md: "w-16 h-16 text-lg",
      lg: "w-20 h-20 text-2xl",
    };

    if (url) {
      return (
        <img
          src={url}
          alt={safeName}
          className={`${dimensions[size]} rounded-2xl object-cover border border-[#E5E5EA]`}
          referrerPolicy="no-referrer"
        />
      );
    }

    const gradients = [
      "from-[#1C1C1E]/5 to-[#1C1C1E]/10 text-[#1C1C1E]",
      "from-[#cca062]/10 to-[#cca062]/20 text-[#cca062]",
      "from-emerald-50 to-emerald-100 text-emerald-700",
      "from-blue-50 to-blue-100 text-blue-700",
    ];

    const hash = safeName.split("").reduce((acc, char) => acc + char.charCodeAt(0), 0);
    const selectedGradient = gradients[hash % gradients.length];

    return (
      <div
        className={`${dimensions[size]} rounded-2xl flex items-center justify-center font-extrabold uppercase tracking-widest border border-[#E5E5EA]/40 shadow-3xs bg-gradient-to-tr ${selectedGradient}`}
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
          {/* 1. Informações Pessoais */}
          <AdminFormSection
            title="Informações pessoais"
            icon={<Users size={16} strokeWidth={1.75} />}
            tint="rose"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div>
                <label htmlFor="client-edit-name" className="admin-form-label">
                  Nome completo <span className="text-rose-500">*</span>
                </label>
                <input
                  id="client-edit-name"
                  required
                  type="text"
                  aria-invalid={Boolean(formErrors.name)}
                  placeholder="Ex: Maria Alice Ferreira"
                  className={`admin-form-input ${formErrors.name ? "admin-form-input-error" : ""}`}
                  value={formData.name}
                  onChange={(e) => {
                    if (formErrors.name) setFormErrors((prev) => ({ ...prev, name: "" }));
                    setFormData({ ...formData, name: e.target.value });
                  }}
                />
                {formErrors.name && (
                  <p className="text-[12px] text-rose-600 mt-1">{formErrors.name}</p>
                )}
              </div>

              <div>
                <label htmlFor="client-edit-contact" className="admin-form-label">
                  WhatsApp <span className="text-rose-500">*</span>
                </label>
                <input
                  id="client-edit-contact"
                  required
                  type="text"
                  aria-invalid={Boolean(formErrors.contact)}
                  placeholder="(00) 00000-0000"
                  className={`admin-form-input ${formErrors.contact ? "admin-form-input-error" : ""}`}
                  value={formData.contact}
                  onChange={(e) => {
                    if (formErrors.contact) setFormErrors((prev) => ({ ...prev, contact: "" }));
                    setFormData({ ...formData, contact: formatPhone(e.target.value) });
                  }}
                />
                {formErrors.contact && (
                  <p className="text-[12px] text-rose-600 mt-1">{formErrors.contact}</p>
                )}
              </div>

              <div>
                <label htmlFor="client-edit-email" className="admin-form-label">
                  E-mail
                </label>
                <input
                  id="client-edit-email"
                  type="email"
                  placeholder="exemplo@gmail.com"
                  className="admin-form-input"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                />
              </div>

              <div>
                <label htmlFor="client-edit-cpf" className="admin-form-label">
                  CPF / CNPJ
                </label>
                <input
                  id="client-edit-cpf"
                  type="text"
                  placeholder="000.000.000-00"
                  className="admin-form-input"
                  value={formData.cpfCnpj}
                  onChange={(e) =>
                    setFormData({ ...formData, cpfCnpj: formatCPFOrCNPJ(e.target.value) })
                  }
                />
              </div>

              <div>
                <label htmlFor="client-edit-birth" className="admin-form-label">
                  Data de nascimento
                </label>
                <input
                  id="client-edit-birth"
                  type="text"
                  placeholder="DD/MM/AAAA"
                  className="admin-form-input"
                  value={formData.birthDate}
                  onChange={(e) => {
                    let v = e.target.value.replace(/\D/g, "");
                    v = v.replace(/(\d{2})(\d{2})(\d{4})/, "$1/$2/$3");
                    setFormData({ ...formData, birthDate: v });
                  }}
                />
              </div>
            </div>
          </AdminFormSection>

          {/* 2. Endereço */}
          <AdminFormSection
            title="Endereço"
            icon={<MapPin size={16} strokeWidth={1.75} />}
            tint="lilac"
          >
            <div className="grid grid-cols-1 md:grid-cols-6 gap-3.5">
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
    <div className="space-y-8 animate-in fade-in duration-500 pb-12 select-none">
      {/* HEADER SECTION WITH STATS CARDS */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <div className="p-3.5 rounded-2xl bg-white border border-[#E5E5EA] text-[#1C1C1E] shadow-sm">
            <Users size={24} className="text-[#cca062]" />
          </div>
          <div>
            <h3 className="text-xl font-extrabold text-[#1C1C1E] tracking-tight">
              Clientes & CRM
            </h3>
            <p className="text-[10px] text-[#8E8E93] font-bold uppercase tracking-widest mt-1">
              Painel de Clientes, Comportamento e Histórico de Consumo
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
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
            onClick={() => {
              const rows = filteredCustomers.map((c) => {
                const info = customerStatusMap.get(c.id);
                const lastBuy = info?.lastConfirmedPurchaseDate
                  ? info.lastConfirmedPurchaseDate.toLocaleDateString("pt-BR")
                  : "Sem compra";
                return [
                  c.name,
                  c.contact || "---",
                  c.email || "---",
                  `${info?.confirmedOrdersCount ?? (c.ordersCount || 0)}`,
                  lastBuy,
                  `R$ ${(info?.confirmedTotalSpent ?? (c.totalSpent || 0)).toFixed(2)}`,
                  info?.status || "Inativo",
                ];
              });
              exportGenericReportPDF({
                title: "Relatório CRM de Clientes",
                columns: ["Nome", "Telefone", "E-mail", "Pedidos", "Última Compra", "Total Gasto", "Status"],
                rows,
                filters: `Busca: ${searchTerm || "Nenhuma"} | Filtro Rápido: ${quickFilter}`,
              });
            }}
            className="flex items-center gap-2 px-5 py-3 bg-white border border-[#E5E5EA] hover:border-[#1C1C1E] rounded-xl font-bold text-xs uppercase tracking-wider text-[#1C1C1E] transition-all shadow-sm active:scale-95 cursor-pointer border-b-[3px] border-b-[#E5E5EA] hover:border-b-[#1C1C1E]"
          >
            <Printer size={15} /> Exportar PDF
          </button>

          <button
            onClick={handleOpenNewForm}
            className="flex items-center gap-2 px-6 py-3 bg-[#1C1C1E] hover:bg-black text-white rounded-xl font-bold text-xs uppercase tracking-wider transition-all shadow-md active:scale-95 cursor-pointer border-b-[3px] border-b-black"
          >
            <UserPlus size={15} /> Novo Cliente
          </button>
        </div>
      </div>

      {/* METRIC CARDS GRID */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => setQuickFilter("Todos")}
          className={`text-left bg-white p-4 rounded-2xl border shadow-xs flex flex-col justify-between transition-all cursor-pointer ${
            quickFilter === "Todos" ? "border-slate-900 ring-1 ring-slate-900/10" : "border-[#E5E5EA] hover:border-slate-300"
          }`}
        >
          <span className="text-[11px] font-medium text-slate-500 block">Total de clientes</span>
          <div className="flex items-baseline justify-between gap-2 mt-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">{clientKPIs.total}</span>
            <span className="text-[11px] text-slate-400">+{clientKPIs.newCustomers} em 30d</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setQuickFilter(quickFilter === "Ativos" ? "Todos" : "Ativos")}
          className={`text-left bg-white p-4 rounded-2xl border shadow-xs flex flex-col justify-between transition-all cursor-pointer ${
            quickFilter === "Ativos" ? "border-emerald-500 ring-1 ring-emerald-500/20" : "border-[#E5E5EA] hover:border-emerald-300"
          }`}
        >
          <span className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
            Ativos
          </span>
          <div className="flex items-baseline justify-between gap-2 mt-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">{clientKPIs.active}</span>
            <span className="text-[11px] text-emerald-700/80">Compra &lt; 6 meses</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setQuickFilter(quickFilter === "Inativos" ? "Todos" : "Inativos")}
          className={`text-left bg-white p-4 rounded-2xl border shadow-xs flex flex-col justify-between transition-all cursor-pointer ${
            quickFilter === "Inativos" ? "border-slate-500 ring-1 ring-slate-500/20" : "border-[#E5E5EA] hover:border-slate-300"
          }`}
        >
          <span className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-slate-400 shrink-0" aria-hidden="true" />
            Inativos
          </span>
          <div className="flex items-baseline justify-between gap-2 mt-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">{clientKPIs.inactive}</span>
            <span className="text-[11px] text-slate-500">6+ meses ou s/ compra</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setQuickFilter(quickFilter === "Incompletos" ? "Todos" : "Incompletos")}
          className={`text-left bg-white p-4 rounded-2xl border shadow-xs flex flex-col justify-between transition-all cursor-pointer ${
            quickFilter === "Incompletos" ? "border-amber-500 ring-1 ring-amber-500/20" : "border-[#E5E5EA] hover:border-amber-300"
          }`}
        >
          <span className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
            Cadastros incompletos
          </span>
          <div className="flex items-baseline justify-between gap-2 mt-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">{clientKPIs.incomplete}</span>
            <span className="text-[11px] text-amber-700/90">Dados pendentes</span>
          </div>
        </button>
      </div>

      {/* BIRTHDAYS CORNER */}
      {birthdayCustomers.length > 0 && (
        <div className="p-5 rounded-2xl bg-gradient-to-r from-amber-50/50 via-white to-amber-50/20 border border-[#E5E5EA] flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-4">
            <div className="p-3 rounded-xl bg-amber-100/50 text-amber-700">
              <Cake size={20} className="animate-bounce" />
            </div>
            <div>
              <h4 className="text-xs font-bold text-[#1C1C1E] uppercase tracking-wider">
                Aniversariantes da Semana 🎉
              </h4>
              <p className="text-[11px] text-[#8E8E93] font-medium mt-1">
                {birthdayCustomers.map((c) => `${c.name} (${c.birthDate})`).join(", ")}
              </p>
            </div>
          </div>
          <span className="px-3 py-1 bg-white border border-[#E5E5EA] text-[10px] font-bold rounded-lg text-amber-700">
            {birthdayCustomers.length} Aviso(s)
          </span>
        </div>
      )}

      {customers.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E5E5EA] shadow-xs p-24 flex flex-col items-center justify-center text-center mt-8">
          <div className="w-20 h-20 bg-[#F5F5F7] rounded-full flex items-center justify-center mb-6">
            <UserPlus className="text-[#8E8E93]" size={32} />
          </div>
          <h2 className="text-[#1C1C1E] font-extrabold text-lg uppercase tracking-wider mb-2">Nenhum Cliente Cadastrado</h2>
          <p className="text-sm text-[#8E8E93] max-w-md mb-8">
            Você ainda não possui nenhum cliente registrado. Cadastre seu primeiro cliente para começar a construir seu relacionamento e registrar vendas.
          </p>
          <button
            onClick={handleOpenNewForm}
            className="flex items-center gap-2 px-8 py-4 bg-[#1C1C1E] hover:bg-black text-white rounded-xl font-bold text-xs uppercase tracking-wider transition-all shadow-md active:scale-95 cursor-pointer border-b-[3px] border-b-black"
          >
            <Plus size={16} /> Cadastrar Primeiro Cliente
          </button>
        </div>
      ) : (
        <>
          {/* CONTROL ACTIONS BAR */}
          <div className="bg-white p-5 rounded-2xl border border-[#E5E5EA] shadow-xs space-y-4">
            <div className="flex flex-col lg:flex-row items-center gap-4">
              {/* Main Search */}
          <div className="relative flex-1 w-full">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-[#8E8E93]" size={16} />
            <input
              type="text"
              placeholder="BUSCAR POR NOME, TELEFONE, E-MAIL, CPF/CNPJ, CIDADE OU CÓDIGO..."
              className="w-full bg-[#F5F5F7] border border-[#E5E5EA] rounded-xl pl-12 pr-4 py-3 text-xs font-bold uppercase tracking-wider outline-none focus:border-[#1C1C1E] transition-all"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          <div className="flex items-center gap-3 w-full lg:w-auto shrink-0">
            {/* Sort selection */}
            <div className="flex items-center gap-2 border border-[#E5E5EA] rounded-xl px-3 py-2 bg-white">
              <span className="text-[10px] font-bold text-[#8E8E93] uppercase">ORDENAR POR:</span>
              <select
                className="text-xs font-bold bg-transparent outline-none text-[#1C1C1E] uppercase cursor-pointer"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
              >
                <option value="name_asc">Nome A-Z</option>
                <option value="name_desc">Nome Z-A</option>
                <option value="newest">Mais recente</option>
                <option value="oldest">Mais antigo</option>
                <option value="revenue">Maior faturamento</option>
                <option value="orders">Mais pedidos</option>
              </select>
            </div>
          </div>
        </div>

        {/* Quick Filters */}
        <div className="flex flex-wrap items-center gap-2 pt-2">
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
          ].map(f => (
            <button
              key={f.id}
              onClick={() => setQuickFilter(f.id as any)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all border cursor-pointer ${
                quickFilter === f.id
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-600 border-[#E5E5EA] hover:border-slate-400 hover:text-slate-900"
              }`}
            >
              {f.dotClass && (
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${f.dotClass}`} aria-hidden="true" />
              )}
              <span>{f.label}</span>
              {typeof f.count === "number" && (
                <span className={`text-[10px] tabular-nums ${quickFilter === f.id ? "text-slate-300" : "text-slate-400"}`}>
                  ({f.count})
                </span>
              )}
            </button>
          ))}
          {quickFilter !== "Todos" && (
            <button
              onClick={() => setQuickFilter("Todos")}
              className="px-3 py-1.5 rounded-lg text-[11px] font-semibold text-rose-600 hover:text-rose-700 hover:bg-rose-50 transition-all ml-auto flex items-center gap-1 cursor-pointer"
            >
              <X size={12} /> Limpar filtro
            </button>
          )}
        </div>
      </div>

      {/* CUSTOMER CARDS GRID */}
      {paginatedCustomers.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E5E5EA] shadow-xs p-16 flex flex-col items-center justify-center text-center">
          <div className="w-16 h-16 bg-[#F5F5F7] rounded-full flex items-center justify-center mb-4">
            <Search className="text-[#8E8E93]" size={24} />
          </div>
          <h3 className="text-[#1C1C1E] font-bold uppercase tracking-wider mb-2">Nenhum cliente encontrado</h3>
          <p className="text-xs text-[#8E8E93] max-w-sm">
            Não encontramos nenhum cliente que corresponda aos filtros e termos de pesquisa atuais.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {paginatedCustomers.map((c) => {
            const metrics = customerMetricsMap.get(c.id);
            const statusInfo = customerStatusMap.get(c.id);
            const statusMeta = getStatusIndicatorMeta(statusInfo?.status || "Inativo");
            const confirmedOrdersCount = statusInfo?.confirmedOrdersCount ?? (c.ordersCount || 0);
            const confirmedSpent = statusInfo?.confirmedTotalSpent ?? (c.totalSpent || 0);
            const lastPurchaseDate = statusInfo?.lastConfirmedPurchaseDate || null;

            return (
              <div
                key={c.id}
                onClick={() => {
                  setSelectedCustomer(c);
                  setIsDetailDrawerOpen(true);
                }}
                className="bg-white p-5 rounded-2xl border border-[#E5E5EA] shadow-xs hover:border-[#1C1C1E] transition-all cursor-pointer group flex flex-col relative"
              >
                {/* Header row: Avatar + Name + Actions */}
                <div className="flex items-start justify-between mb-3.5 gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative shrink-0">
                      {renderAvatar(c.name, c.avatarUrl, "md")}
                      {metrics?.activeOrders ? (
                        <div className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-emerald-500 rounded-full shadow-[0_0_8px_#10b981] animate-pulse border-2 border-white" />
                      ) : null}
                    </div>
                    <div className="flex flex-col items-start min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[10px] font-bold text-[#cca062] uppercase tracking-wider">
                          #{c.code || "----"}
                        </span>
                        <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${statusMeta.textClass}`}>
                          <span className={`w-2 h-2 rounded-full shrink-0 ${statusMeta.dotClass}`} aria-hidden="true" />
                          <span>{statusMeta.label}</span>
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-[#1C1C1E] group-hover:text-[#cca062] transition-colors line-clamp-1 mt-0.5">
                        {c.name}
                      </h3>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {metrics?.isRecurrent && (
                          <span className="text-[9px] font-semibold text-[#9a7338] bg-[#cca062]/15 px-1.5 py-[1px] rounded">
                            Recorrente
                          </span>
                        )}
                        {asArray<CustomerTag>(c.tags).filter((t) => t && t.active).map((t, idx) => (
                          <span key={t.id || idx} style={{ backgroundColor: t.color || "#64748B" }} className="text-[8px] font-bold text-white px-1.5 py-[1px] rounded uppercase tracking-wider">
                            {t.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Actions Dropdown Trigger (preventing drawer open) */}
                  <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      className="p-1.5 rounded-lg text-[#8E8E93] hover:text-[#1C1C1E] hover:bg-[#F5F5F7] transition-all cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenDropdownId(openDropdownId === c.id ? null : c.id);
                      }}
                    >
                      <MoreHorizontal size={18} />
                    </button>
                    {openDropdownId === c.id && (
                      <div className="absolute top-full right-0 mt-1 w-48 bg-white rounded-xl shadow-lg border border-[#E5E5EA] py-1 z-50 overflow-hidden">
                        {onNewOrder && (
                          <button
                            onClick={(e) => { e.stopPropagation(); onNewOrder(c.id); setOpenDropdownId(null); }}
                            className="w-full text-left px-4 py-2 text-xs font-bold text-[#1C1C1E] hover:bg-[#F5F5F7] flex items-center gap-2 cursor-pointer"
                          >
                            <Plus size={14} /> Novo Pedido
                          </button>
                        )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenEdit(c);
                            setOpenDropdownId(null);
                          }}
                          className="w-full text-left px-4 py-2 text-xs font-bold text-[#1C1C1E] hover:bg-[#F5F5F7] flex items-center gap-2 cursor-pointer"
                        >
                          <Edit2 size={14} /> Editar Cliente
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            const waUrl = buildWhatsappUrl(c.contact, undefined, { fallbackToOfficial: false });
                            if (waUrl) {
                              openExternalUrl(waUrl);
                            }
                            setOpenDropdownId(null);
                          }}
                          className="w-full text-left px-4 py-2 text-xs font-bold text-[#1C1C1E] hover:bg-[#F5F5F7] flex items-center gap-2 cursor-pointer"
                        >
                          <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z"/></svg> Abrir WhatsApp
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedCustomer(c);
                            setIsDetailDrawerOpen(true);
                            setDrawerTab("orders");
                            setOpenDropdownId(null);
                          }}
                          className="w-full text-left px-4 py-2 text-xs font-bold text-[#1C1C1E] hover:bg-[#F5F5F7] flex items-center gap-2 cursor-pointer"
                        >
                          <History size={14} /> Ver Histórico
                        </button>
                        {statusInfo?.status === "Cadastro incompleto" && (
                          <>
                            <div className="h-px bg-[#F2F2F7] my-1" />
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenDropdownId(null);
                                void handleCopyCompletionLink(c);
                              }}
                              disabled={Boolean(generatingLinkAction)}
                              className="w-full text-left px-4 py-2 text-xs font-bold text-amber-800 hover:bg-amber-50 flex items-center gap-2 cursor-pointer disabled:opacity-60"
                            >
                              <Link2 size={14} /> Copiar link de cadastro
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenDropdownId(null);
                                void handleSendCompletionLinkWhatsapp(c);
                              }}
                              disabled={Boolean(generatingLinkAction)}
                              className="w-full text-left px-4 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50 flex items-center gap-2 cursor-pointer disabled:opacity-60"
                            >
                              <Send size={14} /> Enviar pelo WhatsApp
                            </button>
                          </>
                        )}
                        <div className="h-px bg-[#F2F2F7] my-1" />
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setCustomerToDelete(c.id);
                            setOpenDropdownId(null);
                          }}
                          className="w-full text-left px-4 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                        >
                          <Archive size={14} /> Arquivar Cliente
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Incomplete registration missing fields indicator & completion link actions */}
                {statusInfo?.status === "Cadastro incompleto" && statusInfo.missingFields.length > 0 && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="mb-3 px-3 py-2.5 rounded-xl bg-amber-50/75 border border-amber-200/70 text-[11px] text-amber-900 leading-snug space-y-2"
                    title={`Campos pendentes: ${statusInfo.missingFields.map((f) => f.label).join(", ")}`}
                  >
                    <div>
                      <span className="font-semibold text-amber-800">Pendente: </span>
                      <span className="text-amber-900/90">{statusInfo.missingSummary}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-amber-200/60">
                      <button
                        type="button"
                        onClick={() => void handleCopyCompletionLink(c)}
                        disabled={generatingLinkAction !== null}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white hover:bg-amber-100/70 border border-amber-200 text-[11px] font-semibold text-amber-900 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                      >
                        {generatingLinkAction?.customerId === c.id && generatingLinkAction.mode === "copy" ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : copiedCompletionLinkId === c.id ? (
                          <Check size={12} className="text-emerald-600" />
                        ) : (
                          <Link2 size={12} />
                        )}
                        <span>
                          {copiedCompletionLinkId === c.id ? "Link copiado!" : "Copiar link de cadastro"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSendCompletionLinkWhatsapp(c)}
                        disabled={generatingLinkAction !== null}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                      >
                        {generatingLinkAction?.customerId === c.id && generatingLinkAction.mode === "whatsapp" ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <Send size={12} />
                        )}
                        <span>Enviar pelo WhatsApp</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Details grid */}
                <div className="grid grid-cols-2 gap-y-3 gap-x-2 mt-auto text-xs border-t border-[#F2F2F7] pt-3">
                  <div>
                    <span className="text-[10px] font-medium text-slate-400 block mb-0.5">WhatsApp</span>
                    <span className="font-semibold text-[#1C1C1E]">{formatPhone(c.contact || c.phone || "") || "Não informado"}</span>
                  </div>
                  <div>
                    <span className="text-[10px] font-medium text-slate-400 block mb-0.5">Cidade / UF</span>
                    <span className="font-medium text-[#1C1C1E] truncate block" title={`${c.city || ""} / ${c.state || ""}`}>
                      {c.city ? `${c.city}${c.state ? ` / ${c.state}` : ""}` : "Não informada"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] font-medium text-slate-400 block mb-0.5">Compras confirmadas</span>
                    <span className="font-semibold text-[#1C1C1E] bg-[#F5F5F7] px-2 py-0.5 rounded-md border border-[#E5E5EA] tabular-nums">
                      {confirmedOrdersCount}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] font-medium text-slate-400 block mb-0.5">Última compra</span>
                    <span className="font-medium text-[#1C1C1E] tabular-nums">
                      {lastPurchaseDate ? lastPurchaseDate.toLocaleDateString("pt-BR") : "Sem compra"}
                    </span>
                  </div>
                  <div className="col-span-2 pt-2 mt-1 border-t border-[#F2F2F7] flex items-center justify-between">
                    <span className="text-[10px] font-medium text-slate-400 block">Valor investido</span>
                    <span className="font-bold text-emerald-700 tabular-nums">
                      R$ {confirmedSpent.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* PAGINATION */}
      {filteredCustomers.length > 0 && (
        <div className="flex items-center justify-between p-4 bg-white rounded-2xl shadow-sm border border-[#E5E5EA]">
              <div className="text-xs text-[#8E8E93]">
                Exibindo {((currentPage - 1) * itemsPerPage) + 1} - {Math.min(currentPage * itemsPerPage, filteredCustomers.length)} de {filteredCustomers.length}
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={itemsPerPage}
                  onChange={(e) => {
                    setItemsPerPage(Number(e.target.value) as any);
                    setCurrentPage(1);
                  }}
                  className="px-2 py-1 text-xs border rounded-lg"
                >
                  {[10, 20, 50, 100].map(v => <option key={v} value={v}>{v} por página</option>)}
                </select>
                <button disabled={currentPage === 1} onClick={() => setCurrentPage(p => p - 1)} className="px-3 py-1 text-xs border rounded-lg disabled:opacity-50">Anterior</button>
                <span className="text-xs font-bold">{currentPage} de {Math.max(1, Math.ceil(filteredCustomers.length / itemsPerPage))}</span>
                <button disabled={currentPage >= Math.ceil(filteredCustomers.length / itemsPerPage)} onClick={() => setCurrentPage(p => p + 1)} className="px-3 py-1 text-xs border rounded-lg disabled:opacity-50">Próximo</button>
              </div>
            </div>
      )}
      </>
      )}

      {/* DETAIL DRAWER / SLIDE OVER PANEL (CRM SIDEBAR) */}
      <AnimatePresence>
        {isDetailDrawerOpen && activeCustomer && (
          <div className="fixed inset-0 bg-black/45 backdrop-blur-xs z-[150] flex justify-end">
            <motion.div
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 28, stiffness: 280 }}
              className="w-full max-w-2xl bg-white h-full shadow-2xl overflow-hidden flex flex-col border-l border-[#E5E5EA]"
            >
              {/* Drawer Header Area */}
              <div className="p-6 border-b border-[#E5E5EA] flex items-center justify-between shrink-0 bg-[#F5F5F7]">
                <div className="flex items-center gap-4">
                  {renderAvatar(activeCustomer.name, activeCustomer.avatarUrl, "md")}
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-base font-extrabold text-[#1C1C1E] tracking-tight truncate max-w-[280px]">
                        {activeCustomer.name}
                      </h4>
                      {(() => {
                        const activeMeta = getStatusIndicatorMeta(activeCustomerStatus?.status || "Inativo");
                        return (
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-[11px] font-semibold border ${activeMeta.subtleBgClass} ${activeMeta.textClass}`}>
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeMeta.dotClass}`} aria-hidden="true" />
                            <span>{activeMeta.label}</span>
                          </span>
                        );
                      })()}
                    </div>
                    <p className="text-[10px] text-[#cca062] font-bold uppercase tracking-widest mt-1">
                      Código do Cliente: #{activeCustomer.code || "---"}
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => {
                    setIsDetailDrawerOpen(false);
                    setSelectedCustomer(null);
                  }}
                  className="p-2 hover:bg-white border border-[#E5E5EA] hover:border-[#1C1C1E] rounded-xl text-[#8E8E93] hover:text-[#1C1C1E] transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              {/* CRM KPIs Strip */}
              {(() => {
                const confirmedSpent = activeCustomerStatus?.confirmedTotalSpent ?? (activeCustomer.totalSpent || 0);
                const confirmedCount = activeCustomerStatus?.confirmedOrdersCount ?? (activeCustomer.ordersCount || 0);
                const avgTicket = confirmedCount > 0 ? confirmedSpent / confirmedCount : 0;
                return (
                  <div className="grid grid-cols-3 border-b border-[#E5E5EA] bg-[#FAF9F6]/50 shrink-0 text-center">
                    <div className="p-4 border-r border-[#E5E5EA]">
                      <span className="text-[10px] font-medium text-slate-500 block">Total investido</span>
                      <span className="text-base font-bold text-emerald-700 mt-1 block tabular-nums">
                        R$ {confirmedSpent.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="p-4 border-r border-[#E5E5EA]">
                      <span className="text-[10px] font-medium text-slate-500 block">Compras confirmadas</span>
                      <span className="text-base font-bold text-[#1C1C1E] mt-1 block tabular-nums">
                        {confirmedCount} un.
                      </span>
                    </div>
                    <div className="p-4">
                      <span className="text-[10px] font-medium text-slate-500 block">Ticket médio</span>
                      <span className="text-base font-bold text-[#cca062] mt-1 block tabular-nums">
                        R$ {avgTicket.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Navigation Tabs inside Drawer */}
              <HorizontalScroll className="border-b border-[#E5E5EA] bg-white text-xs shrink-0 w-full">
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
                    onClick={() => setDrawerTab(tab.id as any)}
                    className={`flex-1 min-w-[90px] py-3.5 border-b-2 text-center font-bold uppercase text-[9px] tracking-wider transition-all whitespace-nowrap cursor-pointer ${
                      drawerTab === tab.id
                        ? "border-[#cca062] text-[#cca062] bg-[#FAF9F6]/30"
                        : "border-transparent text-[#8E8E93] hover:text-[#1C1C1E]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </HorizontalScroll>

              {/* Drawer Content */}
              <div className="flex-1 overflow-y-auto p-6 bg-[#FAF9F6]/30">
                {drawerTab === "details" && (
                  <div className="space-y-6">
                    {/* Incomplete registration banner */}
                    {activeCustomerStatus?.status === "Cadastro incompleto" && activeCustomerStatus.missingFields.length > 0 && (
                      <div className="bg-amber-50/80 p-4 rounded-2xl border border-amber-200/80 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-amber-900 flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
                            Cadastro incompleto — dados obrigatórios pendentes
                          </span>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(activeCustomer)}
                            className="text-xs font-semibold text-amber-900 underline hover:text-amber-700 cursor-pointer shrink-0"
                          >
                            Editar no Admin
                          </button>
                        </div>
                        <ul className="flex flex-wrap gap-1.5">
                          {activeCustomerStatus.missingFields.map((field) => (
                            <li
                              key={field.key}
                              className="text-[11px] font-medium text-amber-900 bg-white/80 border border-amber-200/80 px-2.5 py-1 rounded-lg"
                            >
                              {field.label}
                            </li>
                          ))}
                        </ul>
                        <div className="pt-2.5 border-t border-amber-200/70 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleCopyCompletionLink(activeCustomer)}
                            disabled={generatingLinkAction !== null}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-amber-100/70 border border-amber-200 text-xs font-semibold text-amber-900 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            {generatingLinkAction?.customerId === activeCustomer.id && generatingLinkAction.mode === "copy" ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : copiedCompletionLinkId === activeCustomer.id ? (
                              <Check size={13} className="text-emerald-600" />
                            ) : (
                              <Link2 size={13} />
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
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            {generatingLinkAction?.customerId === activeCustomer.id && generatingLinkAction.mode === "whatsapp" ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Send size={13} />
                            )}
                            <span>Enviar pelo WhatsApp</span>
                          </button>
                          <span className="text-[11px] text-amber-800/80 w-full">
                            Link exclusivo válido por 7 dias. Gerar um novo link invalida automaticamente o anterior.
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Dados Principais */}
                    <div className="bg-white p-5 rounded-2xl border border-[#E5E5EA] shadow-3xs">
                      <div className="flex justify-between items-start mb-4">
                        <h4 className="text-[#1C1C1E] font-bold uppercase tracking-wider text-xs flex items-center gap-2">
                          <Users size={14} className="text-[#cca062]" /> Dados Principais
                        </h4>
                      </div>
                      <div className="grid grid-cols-2 gap-y-4 gap-x-6">
                        <div>
                          <span className="text-[10px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">Nome</span>
                          <span className="text-sm font-semibold text-[#1C1C1E]">{activeCustomer.name}</span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">WhatsApp / Telefone</span>
                          <span className="text-sm font-semibold text-[#1C1C1E]">{formatPhone(activeCustomer.contact || activeCustomer.phone || "") || "-"}</span>
                        </div>
                        <div className="col-span-2 md:col-span-1">
                          <span className="text-[10px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">E-mail</span>
                          <span className="text-sm font-semibold text-[#1C1C1E] break-all">{activeCustomer.email || "-"}</span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">CPF/CNPJ</span>
                          <span className="text-sm font-semibold text-[#1C1C1E]">{activeCustomer.cpfCnpj || (activeCustomer as any).cpf || "-"}</span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">Aniversário</span>
                          <span className="text-sm font-semibold text-[#1C1C1E]">{activeCustomer.birthDate || "-"}</span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">Última compra confirmada</span>
                          <span className="text-sm font-semibold text-[#1C1C1E] tabular-nums">
                            {activeCustomerStatus?.lastConfirmedPurchaseDate
                              ? activeCustomerStatus.lastConfirmedPurchaseDate.toLocaleDateString("pt-BR")
                              : "Sem compra confirmada"}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Endereço */}
                    <div className="bg-white p-5 rounded-2xl border border-[#E5E5EA] shadow-3xs">
                      <div className="flex justify-between items-start mb-4">
                        <h4 className="text-[#1C1C1E] font-bold uppercase tracking-wider text-xs flex items-center gap-2">
                          <MapPin size={14} className="text-[#cca062]" /> Endereço
                        </h4>
                        <button 
                          className="text-[#cca062] hover:text-[#b08750] transition-colors"
                          onClick={() => {
                            if (activeCustomer.address) {
                              const search = `${activeCustomer.address}, ${activeCustomer.number || ""} - ${activeCustomer.city || ""}`;
                              openExternalUrl(`https://maps.google.com/?q=${encodeURIComponent(search)}`);
                            }
                          }}
                        >
                          <MapPin size={14} />
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-y-4 gap-x-6">
                        <div className="col-span-2">
                          <span className="text-[10px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">Endereço Completo</span>
                          <span className="text-sm font-semibold text-[#1C1C1E]">
                            {activeCustomer.address ? `${activeCustomer.address}, ${activeCustomer.number || "S/N"}` : "-"}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">Bairro</span>
                          <span className="text-sm font-semibold text-[#1C1C1E]">{activeCustomer.neighborhood || "-"}</span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">Cidade/UF</span>
                          <span className="text-sm font-semibold text-[#1C1C1E]">{activeCustomer.city ? `${activeCustomer.city}/${activeCustomer.state || ""}` : "-"}</span>
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">CEP</span>
                          <span className="text-sm font-semibold text-[#1C1C1E]">{activeCustomer.zipCode || "-"}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {drawerTab === "intelligence" && (
                  <div className="p-6 space-y-6">
                    {/* Resumo Comercial */}
                    <div className="bg-gradient-to-r from-[#cca062]/10 to-transparent p-5 rounded-2xl border border-[#cca062]/20">
                      <div className="flex items-center gap-3 mb-4">
                        <div className="p-2 bg-[#cca062]/20 text-[#cca062] rounded-lg">
                          <Activity size={18} />
                        </div>
                        <h4 className="text-[#1C1C1E] font-bold uppercase tracking-wider text-xs">Resumo Comercial</h4>
                      </div>
                      
                      <div className="grid grid-cols-2 gap-4">
                        <div className="bg-white p-4 rounded-xl border border-[#E5E5EA] shadow-sm">
                          <span className="text-[9px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">Segmento</span>
                          <span className="text-sm font-bold text-[#1C1C1E] uppercase">{activeCustomerMetrics?.segment || "N/A"}</span>
                        </div>
                        <div className="bg-white p-4 rounded-xl border border-[#E5E5EA] shadow-sm">
                          <span className="text-[9px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">Valor Acumulado (LTV)</span>
                          <span className="text-sm font-bold text-[#cca062] uppercase">R$ {(activeCustomerMetrics?.ltv || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</span>
                        </div>
                        <div className="bg-white p-4 rounded-xl border border-[#E5E5EA] shadow-sm">
                          <span className="text-[9px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">Ticket Médio</span>
                          <span className="text-sm font-bold text-[#1C1C1E] uppercase">R$ {(activeCustomerMetrics?.avgTicket || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</span>
                        </div>
                        <div className="bg-white p-4 rounded-xl border border-[#E5E5EA] shadow-sm">
                          <span className="text-[9px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-1">Frequência</span>
                          <span className="text-sm font-bold text-[#1C1C1E] uppercase">{activeCustomerMetrics?.frequency ? `A cada ${activeCustomerMetrics.frequency} dias` : "N/A"}</span>
                        </div>
                      </div>
                    </div>
                    {/* Ações Recomendadas */}
                    <div className="bg-white p-5 rounded-2xl border border-[#cca062]/50 shadow-sm relative overflow-hidden">
                      <div className="absolute top-0 left-0 w-1 h-full bg-[#cca062]"></div>
                      <div className="flex items-center gap-2 mb-4">
                        <Zap size={16} className="text-[#cca062]" />
                        <h4 className="text-[#1C1C1E] font-bold uppercase tracking-wider text-xs">Ações Recomendadas</h4>
                      </div>
                      <div className="space-y-3">
                        {activeCustomerMetrics?.segment === 'VIP' && (
                          <div className="p-3 bg-yellow-50 rounded-xl border border-yellow-100 flex gap-3 items-start">
                            <Star size={16} className="text-yellow-600 shrink-0 mt-0.5" />
                            <div>
                              <p className="text-xs font-bold text-yellow-800">Cliente VIP: Manter Relacionamento Premium</p>
                              <p className="text-[10px] text-yellow-700 mt-1">Sugerido contato especial para apresentar lançamentos ou oferecer atendimento exclusivo.</p>
                            </div>
                          </div>
                        )}
                        {activeCustomerMetrics?.segment === 'Inativo' && (
                          <div className="p-3 bg-red-50 rounded-xl border border-red-100 flex gap-3 items-start">
                            <Clock size={16} className="text-red-600 shrink-0 mt-0.5" />
                            <div>
                              <p className="text-xs font-bold text-red-800">Cliente Inativo: Campanha de Retorno</p>
                              <p className="text-[10px] text-red-700 mt-1">Este cliente não compra há algum tempo. Sugerido enviar uma campanha de retorno com incentivo.</p>
                            </div>
                          </div>
                        )}
                        {activeCustomerMetrics?.segment === 'Recorrente' && (
                          <div className="p-3 bg-blue-50 rounded-xl border border-blue-100 flex gap-3 items-start">
                            <RefreshCw size={16} className="text-blue-600 shrink-0 mt-0.5" />
                            <div>
                              <p className="text-xs font-bold text-blue-800">Cliente Recorrente: Sugerir Recompra</p>
                              <p className="text-[10px] text-blue-700 mt-1">Cliente ativo e recorrente. Apresente novidades alinhadas aos produtos favoritos.</p>
                            </div>
                          </div>
                        )}
                        {activeCustomerMetrics?.segment === 'Novo' && (
                          <div className="p-3 bg-green-50 rounded-xl border border-green-100 flex gap-3 items-start">
                            <UserCheck size={16} className="text-green-600 shrink-0 mt-0.5" />
                            <div>
                              <p className="text-xs font-bold text-green-800">Cliente Novo: Acompanhamento Pós-venda</p>
                              <p className="text-[10px] text-green-700 mt-1">Realizar contato para avaliar a experiência da primeira compra e fortalecer o relacionamento.</p>
                            </div>
                          </div>
                        )}
                        {(!activeCustomerMetrics || !['VIP', 'Inativo', 'Recorrente', 'Novo'].includes(activeCustomerMetrics.segment)) && (
                          <p className="text-[11px] text-[#8E8E93]">Nenhuma ação recomendada no momento baseada no comportamento atual.</p>
                        )}
                      </div>
                    </div>

                    {/* Comportamento */}
                    <div className="bg-white p-5 rounded-2xl border border-[#E5E5EA] shadow-sm">
                      <h4 className="text-[#1C1C1E] font-bold uppercase tracking-wider text-xs mb-4">Comportamento de Compra</h4>
                      <div className="space-y-4">
                        <div>
                          <span className="text-[10px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-2">Top 3 Produtos Favoritos</span>
                          {customerProducts.slice(0, 3).length > 0 ? (
                            <div className="space-y-2">
                              {customerProducts.slice(0, 3).map((p, i) => (
                                <div key={i} className="flex justify-between items-center text-xs p-2 bg-[#F5F5F7] rounded-lg">
                                  <span className="font-bold text-[#1C1C1E] truncate">{p.name}</span>
                                  <span className="text-[#8E8E93] font-bold ml-2 shrink-0">{p.qty} un.</span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <span className="text-xs text-[#8E8E93]">Sem dados suficientes</span>
                          )}
                        </div>
                        
                        <div>
                          <span className="text-[10px] font-bold text-[#8E8E93] uppercase tracking-widest block mb-2">Relacionamento</span>
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="p-3 bg-[#F5F5F7] rounded-lg">
                              <span className="block text-[#8E8E93] mb-1">Primeira Compra:</span>
                              <span className="font-bold text-[#1C1C1E]">
                                {(() => {
                                  const validMs = customerOrders
                                    .map((o) => asDateMs(o?.createdAt, 0))
                                    .filter((ms) => ms > 0);
                                  return validMs.length > 0
                                    ? new Date(Math.min(...validMs)).toLocaleDateString("pt-BR")
                                    : "N/A";
                                })()}
                              </span>
                            </div>
                            <div className="p-3 bg-[#F5F5F7] rounded-lg">
                              <span className="block text-[#8E8E93] mb-1">Última Compra:</span>
                              <span className="font-bold text-[#1C1C1E]">
                                {activeCustomerMetrics?.lastPurchaseDate ? activeCustomerMetrics.lastPurchaseDate.toLocaleDateString("pt-BR") : "N/A"}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {drawerTab === "orders" && (
                  <div className="space-y-4">
                    <h5 className="text-[10px] font-extrabold uppercase tracking-widest text-[#cca062] border-b border-[#E5E5EA] pb-2">
                      Histórico de Pedidos ({customerOrders.length})
                    </h5>

                    {loadingSales ? (
                      <div className="flex justify-center p-8">
                        <RefreshCw className="animate-spin text-[#cca062]" />
                      </div>
                    ) : customerOrders.length === 0 ? (
                      <div className="text-center py-12 bg-white rounded-2xl border border-[#E5E5EA] p-6">
                        <ShoppingBag size={32} className="mx-auto text-[#D1D1D6] mb-2" />
                        <p className="text-xs font-bold text-[#8E8E93] uppercase">Nenhum pedido encontrado</p>
                        <p className="text-[10px] text-[#8E8E93] mt-1">Este cliente ainda não realizou compras registradas no painel.</p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {customerOrders.map((order) => (
                          <div
                            key={order.id}
                            className="bg-white p-4 rounded-xl border border-[#E5E5EA] shadow-3xs flex flex-col justify-between space-y-3"
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-[#cca062]">#{order.code || "---"}</span>
                              </div>
                              <span className={`px-2.5 py-0.5 rounded-full text-[8px] font-extrabold uppercase tracking-wider border ${
                                order.status === "paid" || order.status === "fully_paid"
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : "bg-amber-50 text-amber-700 border-amber-200"
                              }`}>
                                {translateStatus(order.status)}
                              </span>
                            </div>

                            <div className="text-xs font-semibold text-[#8E8E93]">
                              {order.items?.map((item) => `${item.quantity || 1}x ${item.product_name}`).join(", ")}
                            </div>

                            <div className="flex items-center justify-between pt-2 border-t border-[#F2F2F7]">
                              <span className="text-[10px] text-[#8E8E93] font-medium">
                                {order.createdAt?.toDate
                                  ? order.createdAt.toDate().toLocaleString("pt-BR")
                                  : new Date(order.createdAt || Date.now()).toLocaleString("pt-BR")}
                              </span>
                              <span className="text-xs font-bold text-[#1C1C1E]">
                                R$ {(order.total || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {drawerTab === "products" && (
                  <div className="space-y-4">
                    <h5 className="text-[10px] font-extrabold uppercase tracking-widest text-[#cca062] border-b border-[#E5E5EA] pb-2">
                      Produtos Preferidos do Cliente
                    </h5>
                    {customerProducts.length === 0 ? (
                      <div className="text-center py-12 bg-white rounded-2xl border border-[#E5E5EA] p-6">
                        <ShoppingBag size={32} className="mx-auto text-[#D1D1D6] mb-2" />
                        <p className="text-xs font-bold text-[#8E8E93] uppercase">Nenhum produto comprado</p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {customerProducts.map((p, idx) => (
                          <div
                            key={`p-pref-${idx}`}
                            className="bg-white p-3.5 rounded-xl border border-[#E5E5EA] shadow-3xs flex items-center gap-3"
                          >
                            <div className="w-12 h-12 rounded-lg overflow-hidden border border-[#E5E5EA] bg-[#F5F5F7] shrink-0">
                              <img src={p.image} alt={p.name} className="w-full h-full object-cover" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-[#1C1C1E] truncate uppercase">{p.name}</p>
                              <div className="flex items-center justify-between mt-1">
                                <span className="text-[10px] font-bold text-[#cca062] bg-[#cca062]/10 px-1.5 py-0.5 rounded">
                                  {p.qty} comprados
                                </span>
                                <span className="text-xs font-bold text-[#1C1C1E]">
                                  R$ {p.totalSpent.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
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
                  <div className="space-y-6">
                    <h5 className="text-[10px] font-extrabold uppercase tracking-widest text-[#cca062] border-b border-[#E5E5EA] pb-2">
                      Linha do Tempo CRM
                    </h5>

                    <div className="relative pl-6 border-l-2 border-[#E5E5EA]/80 ml-3 space-y-6 py-2">
                      {timelineEvents.map((ev, index) => {
                        const IconComponent = ev.icon;
                        return (
                          <div key={ev.id} className="relative">
                            {/* Dot icon */}
                            <div className="absolute -left-[31px] top-0.5 w-6 h-6 rounded-full bg-white border border-[#E5E5EA] flex items-center justify-center shadow-3xs text-[#1C1C1E]">
                              <IconComponent size={12} className={ev.statusColor === "emerald" ? "text-emerald-600" : "text-[#cca062]"} />
                            </div>

                            <div className="bg-white p-4 rounded-xl border border-[#E5E5EA] shadow-3xs space-y-1">
                              <div className="flex items-center justify-between">
                                <h6 className="text-xs font-bold text-[#1C1C1E] uppercase">{ev.title}</h6>
                                <span className="text-[9px] text-[#8E8E93] font-bold">
                                  {ev.date.toLocaleDateString("pt-BR")}
                                </span>
                              </div>
                              <p className="text-[11px] text-[#8E8E93] font-medium leading-relaxed">{ev.desc}</p>
                              {ev.valueLabel && (
                                <span className="inline-block mt-2 text-xs font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded">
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
                  <div className="space-y-4">
                    <h5 className="text-[10px] font-extrabold uppercase tracking-widest text-[#cca062] border-b border-[#E5E5EA] pb-2">
                      Observações & Registro Interno CRM
                    </h5>

                    <div className="bg-white p-5 rounded-2xl border border-[#E5E5EA] shadow-3xs space-y-4">
                      <p className="text-[11px] font-semibold text-[#8E8E93] uppercase tracking-wider leading-relaxed">
                        Escreva notas de atendimento, preferências de brindes, observações sobre entregas especiais ou feedbacks. Estas informações são estritamente internas e seguras.
                      </p>

                      <div className="space-y-6">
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

                      <div className="pt-4 mt-6 border-t border-[#E5E5EA]">
                        <InteractionsSection 
                          interactions={activeCustomer.interactions || []}
                          onChange={handleSaveInteractions}
                        />
                      </div>

                      {activeCustomer.notes && (
                        <div className="pt-4 border-t border-[#E5E5EA]">
                          <h5 className="text-[10px] font-extrabold uppercase tracking-widest text-[#8E8E93] mb-2">Anotação Legada</h5>
                          <div className="bg-[#FAF9F6] p-3 rounded-xl border border-[#E5E5EA] text-xs text-[#8E8E93]">
                            {activeCustomer.notes}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                )}

              </div>

              {/* Drawer footer */}
              <div className="p-6 bg-[#F5F5F7] border-t border-[#E5E5EA] flex items-center justify-between shrink-0">
                <button
                  onClick={() => handleCopyCustomerSummary(activeCustomer)}
                  className="px-4 py-2.5 bg-white hover:bg-[#F5F5F7] border border-[#E5E5EA] rounded-xl text-xs font-bold text-[#1C1C1E] flex items-center gap-1.5 transition-all shadow-xs"
                >
                  <Copy size={13} /> Copiar Resumo
                </button>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setIsDetailDrawerOpen(false);
                      handleOpenEdit(activeCustomer);
                    }}
                    className="px-5 py-2.5 bg-white hover:bg-[#FAF9F6] border border-[#E5E5EA] text-[#1C1C1E] rounded-xl text-xs font-bold uppercase tracking-wider transition-all shadow-xs"
                  >
                    Editar Dados
                  </button>
                  <button
                    onClick={() => {
                      setIsDetailDrawerOpen(false);
                      setCustomerToDelete(activeCustomer.id);
                    }}
                    className="px-5 py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-xl text-xs font-bold uppercase tracking-wider transition-all"
                  >
                    Excluir
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* CONFIRM DELETE MODAL */}
      <AnimatePresence>
        {customerToDelete && (
          <div className="fixed inset-0 z-[170] flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white max-w-sm w-full rounded-2xl p-6 text-center border border-[#E5E5EA]"
            >
              <Trash2 size={40} className="mx-auto text-rose-500 mb-4" />
              <h3 className="text-sm font-bold text-[#1C1C1E] uppercase">
                Excluir Cliente Permanentemente?
              </h3>
              <p className="text-xs text-[#8E8E93] mt-2 leading-relaxed">
                Essa ação não pode ser desfeita. Isso não apagará os pedidos feitos pelo cliente, mas removerá o registro cadastral do CRM permanentemente.
              </p>
              <div className="flex gap-3 mt-6">
                <button
                  onClick={() => setCustomerToDelete(null)}
                  className="flex-1 py-2.5 bg-slate-100 rounded-xl font-bold text-xs uppercase text-[#8E8E93] hover:text-[#1C1C1E] transition-all cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  onClick={confirmDelete}
                  className="flex-1 py-2.5 bg-rose-500 text-white rounded-xl font-bold text-xs uppercase shadow-md shadow-rose-200 hover:bg-rose-600 transition-all cursor-pointer"
                >
                  Sim, Excluir
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* CONFIRM BULK DELETE MODAL */}
      <AnimatePresence>
        {isBulkDeleteModalOpen && (
          <div className="fixed inset-0 z-[170] flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white max-w-sm w-full rounded-2xl p-6 text-center border border-[#E5E5EA]"
            >
              <Trash2 size={40} className="mx-auto text-rose-500 mb-4" />
              <h3 className="text-sm font-bold text-[#1C1C1E] uppercase">
                Excluir {selectedIds.length} Clientes?
              </h3>
              <p className="text-xs text-[#8E8E93] mt-2 leading-relaxed">
                Você selecionou {selectedIds.length} clientes para exclusão permanente. Esta ação não poderá ser desfeita.
              </p>
              <div className="flex gap-3 mt-6">
                <button
                  onClick={() => setIsBulkDeleteModalOpen(false)}
                  className="flex-1 py-2.5 bg-slate-100 rounded-xl font-bold text-xs uppercase text-[#8E8E93] hover:text-[#1C1C1E] transition-all cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleBulkDelete}
                  className="flex-1 py-2.5 bg-rose-600 text-white rounded-xl font-bold text-xs uppercase shadow-md shadow-rose-200 hover:bg-rose-700 transition-all cursor-pointer"
                >
                  Sim, Excluir todos
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* FLOATING ACTION STRIP FOR SELECTED ITEMS */}
      {selectedIds.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-white border border-[#E5E5EA] shadow-2xl rounded-2xl p-4 flex items-center gap-6 z-50 animate-in slide-in-from-bottom-2 duration-300">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
            {selectedIds.length} {selectedIds.length === 1 ? "cliente selecionado" : "clientes selecionados"}
          </span>
          <button
            onClick={() => setIsBulkDeleteModalOpen(true)}
            className="flex items-center gap-2 px-5 py-3 rounded-xl bg-rose-600 text-white font-bold text-[9px] uppercase tracking-wider hover:bg-rose-700 transition-all hover:scale-102 active:scale-95 shadow-md shadow-rose-100"
          >
            <Trash2 size={13} /> Excluir Selecionados
          </button>
          <button
            onClick={() => setSelectedIds([])}
            className="text-[9px] font-bold uppercase tracking-widest text-[#8E8E93] hover:text-slate-900 transition-colors"
          >
            Cancelar
          </button>
        </div>
      )}
    </div>
  );
});
