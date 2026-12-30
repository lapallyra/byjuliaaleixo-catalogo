import React, { useState, useEffect } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "motion/react";
import { Product, CompanyId, Order, Componente, Insumo, Customer, AuditLog, Equipment } from "../types";
import { checkIsAdminDomain } from "../lib/utils";
import { formatOrderDateBR } from "../lib/dateUtils";
import { LoadingScreen } from "./LoadingScreen";
import {
  addProduct,
  updateProduct,
  deleteProduct,
  subscribeToProducts,
  subscribeToSales,
  subscribeToInsumos,
  subscribeToCustomers,
  subscribeToSuggestions,
  subscribeToFeedbacks,
  markSuggestionAsRead,
  subscribeToAllAdminSettings,
  addInsumo,
  updateInsumo,
  deleteInsumo,
  updateOrderStatus,
  updateOrder,
  deleteOrder,
  createAdminOrderApi,
  subscribeToCheckoutEvents,
  subscribeToAuditLogs,
  preloadAdminData,
  hydrateAllSettingsCache,
} from "../services/firebaseService";
import { startProductionAPI } from "../services/productionService";
import {
  deleteEquipmentRecord,
  recordManualEquipmentUsage,
  registerEquipmentMaintenance,
  saveEquipmentRecord,
  subscribeToEquipments,
} from "../services/equipmentService";
import { resolveGlobalLaborRatePerMinute } from "../utils/equipmentPricing";
import {
  ArrowLeft,
  LayoutDashboard,
  ShoppingBag,
  Calendar,
  Archive,
  Box,
  Search,
  Bell,
  LogOut,
  Database,
  Settings,
  User,
  X,
  DollarSign,
  BarChart3,
  Sparkles,
  Gift,
  ChevronRight,
  ChevronDown,
  Star,
  Heart,
  TrendingUp,
  FileCheck,
  PackagePlus,
  Activity,
  Layers,
  UploadCloud,
  Megaphone,
  Tag,
  Truck,
  Package,
  Zap,
  Shield,
  Link2,
  Menu,
} from "lucide-react";
import { playSuccessSound } from "../utils/audio";
import { useAuth } from "./AuthProvider";

// Modular Tabs
import { DashboardTab } from "./Admin/DashboardTab";
import { OrdersTab } from "./Admin/OrdersTab";
import { InventoryTab } from "./Admin/InventoryTab";
import { ProductsTab } from "./Admin/ProductsTab";
import { KitsTab } from "./Admin/KitsTab";
import { ClientsTab } from "./Admin/ClientsTab";
import { FinanceTab } from "./Admin/FinanceTab";
import { ReportsTab } from "./Admin/ReportsTab";
import { SettingsTab } from "./Admin/SettingsTab";
import { GiftListsTab } from "./Admin/GiftListsTab";
import { CommemorativeDatesTab } from "./Admin/CommemorativeDatesTab";
import { PromotionalCampaignsTab } from "./Admin/PromotionalCampaignsTab";
import { AddonsTab } from "./Admin/AddonsTab";
import { PrizesTab } from "./Admin/PrizesTab";
import { FeedbacksTab } from "./Admin/FeedbacksTab";
import { FunnelLogsTab } from "./Admin/FunnelLogsTab";
import { AuditoriaTab } from "./Admin/AuditoriaTab";
import { AuditTimelineTab } from "./Admin/AuditTimelineTab";
import { CollectionsTab } from "./Admin/CollectionsTab";
import { MediaCenterTab } from "./Admin/MediaCenterTab";
import { CampaignsTab } from "./Admin/CampaignsTab";
import { CouponsTab } from "./Admin/CouponsTab";
import { TrackableLinksTab } from "./Admin/TrackableLinksTab";
import { IntegrationsTab } from "./Admin/IntegrationsTab";
import { NotificationsTab } from "./Admin/NotificationsTab";
import { ComponentsTab } from "./Admin/ComponentsTab";
import { PurchasesTab } from "./Admin/PurchasesTab";
import { OperationalEfficiencyTab } from "./Admin/OperationalEfficiencyTab";
import { OrderControlCenterTab } from "./Admin/OrderControlCenterTab";
import { DeliveriesTab } from "./Admin/DeliveriesTab";

import { GlobalSearch } from "./Admin/GlobalSearch";
import { AdminNotificationPortal } from "./AdminNotificationPortal";
import { Sidebar } from "./Admin/Sidebar";
import { useAdminOrchestrator } from "./AdminOrchestratorSystem";
import { OrderReceiptModal } from "./Admin/OrderReceiptModal";
import { UsersTab } from "./Admin/UsersTab";
import { BackupTab } from "./Admin/BackupTab";
import { MigrationTab } from "./Admin/MigrationTab";
import { OrderWizardModal } from "./Admin/OrderWizardModal";
import {
  OrderPostSaveShareModal,
  type PostSaveShareOrderSummary,
} from "./Admin/OrderPostSaveShareModal";
import { CustomerFormPage } from "./Admin/CustomerFormPage";
import { InsumoFormModal } from "./Admin/InsumoFormModal";
import { PurchaseOrderForm } from "./Admin/PurchaseOrderForm";
import { AdminFormFocusProvider } from "./Admin/AdminFormPageShell";
import { safeFormatISO } from "../lib/dateUtils";
import { ErrorBoundary } from "./ErrorBoundary";
import { ImageWithFallback } from "./ImageWithFallback";
import { appToast } from "./AppDialogProvider";
import { eventBus } from "../services/eventBus";
import {
  findRecoverablePrintOrders,
  loadPendingPrintQueue,
  markOrderAsAutoPrinted,
  savePendingPrintQueue,
  shouldAutoPrintOrder,
  type PendingPrintJob,
} from "../utils/thermalPrint";

type TabType =
  | "dashboard"
  | "orders"
  | "inventory"
  | "products"
  | "kits"
  | "clients"
  | "financeiro"
  | "auditoria"
  | "deliveries"
  | "gift-lists"
  | "commemorative-dates"
  | "promotional-campaigns"
  | "reports"
  | "settings"
  | "addons"
  | "prizes"
  | "feedbacks"
  | "funnel"
  | "activity-logs"
  | "collections"
  | "media-center"
  | "campaigns"
  | "integrations"
  | "notifications"
  | "componentes"
  | "purchases"
  | "efficiency"
  | "control_center"
  | "coupons"
  | "trackable-links"
  | "users"
  | "backup"
  | "migration"
  | "novo-pedido"
  | "novo-cliente"
  | "novo-insumo"
  | "nova-compra";

interface AdminDashboardProps {
  onGoBack: () => void;
}

const TabLoader = () => <LoadingScreen fullScreen={false} />;

const TAB_TO_PATH: Record<TabType, string> = {
  dashboard: "/",
  orders: "/pedidos",
  inventory: "/estoque",
  products: "/produtos",
  kits: "/kits",
  clients: "/clientes",
  financeiro: "/financeiro",
  auditoria: "/auditoria",
  deliveries: "/entregas",
  "gift-lists": "/listas-presentes",
  "commemorative-dates": "/datas-comemorativas",
  "promotional-campaigns": "/campanhas",
  reports: "/relatorios",
  settings: "/configuracoes",
  addons: "/adicionais",
  prizes: "/premios",
  feedbacks: "/feedbacks",
  funnel: "/funil",
  "activity-logs": "/logs",
  collections: "/colecoes",
  "media-center": "/midia",
  campaigns: "/marketing",
  integrations: "/integracoes",
  notifications: "/notificacoes",
  componentes: "/componentes",
  purchases: "/compras",
  efficiency: "/eficiencia",
  control_center: "/controle",
  coupons: "/cupons",
  "trackable-links": "/links-rastreaveis",
  users: "/usuarios",
  backup: "/backup",
  migration: "/migracao",
  "novo-pedido": "/pedidos/novo",
  "novo-cliente": "/clientes/novo",
  "novo-insumo": "/estoque/novo",
  "nova-compra": "/compras/novo"
};

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ onGoBack }) => {
  const { user, firebaseUser, isAdmin, role, loading, logout, isTempTestSession, adminToken } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const orchestrator = useAdminOrchestrator();
  const isAdminDomain = checkIsAdminDomain();
  
  const extractOrderIdFromPath = (pathname: string): string | null => {
    const path = pathname.replace(/^\/admin/, "").replace(/\/$/, "");
    const match = path.match(/^\/pedidos\/([^/]+)$/);
    if (!match) return null;
    const candidate = decodeURIComponent(match[1] || "").trim();
    if (!candidate || candidate.toLowerCase() === "novo") return null;
    return candidate;
  };

  // Helper to map pathname to TabType
  const getTabFromPath = (pathname: string): TabType => {
    const path = pathname.replace(/^\/admin/, "").replace(/\/$/, "");
    if (path === "/pedidos/novo" || path === "/novo-pedido" || path === "/novo/pedido") return "novo-pedido";
    if (extractOrderIdFromPath(path)) return "orders";
    if (path === "/clientes/novo" || path === "/novo-cliente" || path === "/novo/cliente") return "novo-cliente";
    if (path === "/estoque/novo" || path === "/componentes/novo" || path === "/insumos/novo" || path === "/novo-insumo") return "novo-insumo";
    if (path === "/compras/novo" || path === "/nova-compra" || path === "/pedidos-compra/novo") return "nova-compra";

    const foundTab = (Object.entries(TAB_TO_PATH) as [TabType, string][]).find(
      ([_, tabPath]) => tabPath === (path || "/")
    );
    return foundTab ? foundTab[0] : "dashboard";
  };
  
  // Initialize activeTab from URL
  const [activeTab, setActiveTab] = useState<TabType>(() => {
    return getTabFromPath(location.pathname);
  });

  // Update URL when activeTab changes (e.g. via sidebar click)
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(() => {
    return extractOrderIdFromPath(location.pathname);
  });

  // Sync activeTab and deep-linked orderId when URL changes
  useEffect(() => {
    const currentPathTab = getTabFromPath(location.pathname);
    setActiveTab((prev) => (prev !== currentPathTab ? currentPathTab : prev));
    const pathOrderId = extractOrderIdFromPath(location.pathname);
    if (pathOrderId) {
      setSelectedOrderId(pathOrderId);
    }
  }, [location.pathname]);

  const handleSetTab = (tab: TabType, options?: { orderId?: string | null }) => {
    if (options && "orderId" in options) {
      setSelectedOrderId(options.orderId ?? null);
    } else {
      setSelectedOrderId(null);
    }
    setActiveTab(tab);
    const path = TAB_TO_PATH[tab];
    const fullPath = isAdminDomain ? path : `/admin${path === "/" ? "" : path}`;
    navigate(fullPath);
  };
  const handleOpenOrderDetails = (order: Order) => {
    const targetId = order?.id || order?.code;
    if (!targetId) return;
    handleSetTab("orders", { orderId: targetId });
  };
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [postSaveShareOrder, setPostSaveShareOrder] = useState<PostSaveShareOrderSummary | null>(null);
  const [tabError, setTabError] = useState<string | null>(null);
  const scrollContainerRef = React.useRef<HTMLDivElement>(null);

  // Clear tab error when switching tabs and scroll to top
  useEffect(() => {
    setTabError(null);
    orchestrator.registerInteraction();
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [activeTab]);
  const [products, setProducts] = useState<Product[]>([]);
  const [sales, setSales] = useState<Order[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [insumos, setInsumos] = useState<Insumo[]>([]);
  const [equipments, setEquipments] = useState<Equipment[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [feedbacks, setFeedbacks] = useState<any[]>([]);
  const [checkoutEvents, setCheckoutEvents] = useState<any[]>([]);
  const [activeNotificationTab, setActiveNotificationTab] = useState<'suggestions' | 'feedbacks'>('suggestions');
  const [settings, setSettings] = useState<Record<string, any>>({});
  const globalLaborRatePerMinute = React.useMemo(
    () =>
      resolveGlobalLaborRatePerMinute({
        ...(settings?.madrinha || {}),
        ...(settings?.global || {}),
      }),
    [settings]
  );
  const [globalSearch, setGlobalSearch] = useState("");
  const [isSuggestionsModalOpen, setIsSuggestionsModalOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState<string | null>(() => {
    return localStorage.getItem("admin_sidebar_expanded") || "Operação";
  });
  const [printQueue, setPrintQueue] = useState<PendingPrintJob[]>(() => loadPendingPrintQueue());
  const currentPrintJob = printQueue[0] || null;

  useEffect(() => {
    savePendingPrintQueue(printQueue);
  }, [printQueue]);

  const enqueuePrintJob = React.useCallback((order: Order, shouldAutoPrint: boolean) => {
    try {
      if (!order) return;
      const targetKey = String(order.id || order.code || "").trim().toUpperCase();
      setPrintQueue((prev) => {
        if (
          targetKey &&
          prev.some(
            (job) =>
              String(job.order.id || job.order.code || "").trim().toUpperCase() === targetKey
          )
        ) {
          return prev;
        }
        if (shouldAutoPrint) {
          appToast(
            `Abrindo resumo 58mm do pedido #${order.code || order.id} para impressão...`,
            "info"
          );
        }
        return [...prev, { order, autoPrint: shouldAutoPrint }];
      });
    } catch (err) {
      console.error("[PrintStation] Falha ao enfileirar impressão:", err);
      appToast("Pedido salvo, mas não foi possível abrir a fila de impressão automaticamente.", "error");
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    const unsubOrderCreated = eventBus.on("ORDER_CREATED", ({ order }) => {
      try {
        if (shouldAutoPrintOrder(order, "listener")) {
          enqueuePrintJob(order, true);
        }
      } catch (err) {
        console.error("[PrintStation] Falha no listener ORDER_CREATED:", err);
      }
    });
    return () => {
      unsubOrderCreated();
    };
  }, [isAdmin, firebaseUser, enqueuePrintJob]);

  useEffect(() => {
    if (!isAdmin) return;
    const recoverPending = () => {
      try {
        const recoverable = findRecoverablePrintOrders(sales);
        recoverable.forEach((order) => enqueuePrintJob(order, true));
      } catch (err) {
        console.error("[PrintStation] Falha ao recuperar fila de impressão:", err);
      }
    };
    recoverPending();
    window.addEventListener("online", recoverPending);
    return () => window.removeEventListener("online", recoverPending);
  }, [isAdmin, sales, enqueuePrintJob]);
  
  // Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'TEXTAREA' || (e.target as HTMLElement).isContentEditable) return;
      
      if (e.ctrlKey && e.key === 'k') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('trigger-global-search'));
      } else if (e.ctrlKey && e.key === 'n') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('trigger-new-order'));
      } else if (e.ctrlKey && e.key === 'p') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('trigger-print-coupon'));
      } else if (e.ctrlKey && e.key === 'e') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('trigger-print-etiqueta'));
      } else if (e.ctrlKey && e.key === 'f') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('trigger-focus-search'));
      } else if (e.key === 'Escape') {
        window.dispatchEvent(new CustomEvent('trigger-close-modals'));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Listen to trigger-new-order to navigate to /pedidos/novo
  useEffect(() => {
    const handleNewOrder = () => handleSetTab("novo-pedido");
    window.addEventListener('trigger-new-order', handleNewOrder);
    return () => window.removeEventListener('trigger-new-order', handleNewOrder);
  }, []);

  // Sync expanded group to local storage
  useEffect(() => {
    if (expandedGroup) {
      localStorage.setItem("admin_sidebar_expanded", expandedGroup);
    }
  }, [expandedGroup]);

  const [secondaryLoadedTabs, setSecondaryLoadedTabs] = useState<{
    insumos: boolean;
    suggestions: boolean;
    feedbacks: boolean;
    funnel: boolean;
    audit: boolean;
  }>({
    insumos: false,
    suggestions: false,
    feedbacks: false,
    funnel: false,
    audit: false,
  });
  const secondaryTempLoadedRef = React.useRef(false);

  useEffect(() => {
    const needsInsumos = ["orders", "componentes", "inventory", "financeiro", "products", "kits", "auditoria", "reports", "novo-insumo", "purchases"].includes(activeTab);
    const needsSuggestions = isSuggestionsModalOpen || activeTab === "commemorative-dates";
    const needsFeedbacks = isSuggestionsModalOpen || activeTab === "feedbacks";
    const needsFunnel = activeTab === "funnel";
    const needsAudit = ["financeiro", "products", "activity-logs"].includes(activeTab);

    setSecondaryLoadedTabs(prev => {
      if (
        (needsInsumos && !prev.insumos) ||
        (needsSuggestions && !prev.suggestions) ||
        (needsFeedbacks && !prev.feedbacks) ||
        (needsFunnel && !prev.funnel) ||
        (needsAudit && !prev.audit)
      ) {
        return {
          insumos: prev.insumos || needsInsumos,
          suggestions: prev.suggestions || needsSuggestions,
          feedbacks: prev.feedbacks || needsFeedbacks,
          funnel: prev.funnel || needsFunnel,
          audit: prev.audit || needsAudit,
        };
      }
      return prev;
    });
  }, [activeTab, isSuggestionsModalOpen]);

  // [TEMPORÁRIO PARA TESTE] Carregamento via servidor local durante sessão temporária de teste
  const refreshDevTestBootstrap = React.useCallback(async (scope: "core" | "secondary" | "all" = "core") => {
    if (!import.meta.env.DEV || !isTempTestSession || !adminToken) return;
    try {
      const res = await fetch(`/api/admin/dev-test-bootstrap?scope=${scope}`, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!data?.success) return;
      if (scope === "core" || scope === "all") {
        setProducts(Array.isArray(data.products) ? data.products : []);
        setSales(Array.isArray(data.orders) ? data.orders : []);
        const loadedSettings = data.settings && typeof data.settings === "object" ? data.settings : {};
        setSettings(loadedSettings);
        hydrateAllSettingsCache(loadedSettings);
        setCustomers(Array.isArray(data.customers) ? data.customers : []);
      }
      if (scope === "secondary" || scope === "all") {
        setInsumos(Array.isArray(data.insumos) ? data.insumos : []);
        setEquipments(Array.isArray(data.equipamentos) ? data.equipamentos : []);
        setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
        setFeedbacks(Array.isArray(data.feedbacks) ? data.feedbacks : []);
        setCheckoutEvents(Array.isArray(data.checkoutEvents) ? data.checkoutEvents : []);
        setAuditLogs(Array.isArray(data.auditLogs) ? data.auditLogs : []);
      }
    } catch (err) {
      console.warn("[TEMP TEST] Erro ao carregar dados do Admin local:", err);
    }
  }, [isTempTestSession, adminToken]);

  useEffect(() => {
    if (!import.meta.env.DEV || !isTempTestSession || secondaryTempLoadedRef.current) return;
    if (
      secondaryLoadedTabs.insumos ||
      secondaryLoadedTabs.suggestions ||
      secondaryLoadedTabs.feedbacks ||
      secondaryLoadedTabs.funnel ||
      secondaryLoadedTabs.audit
    ) {
      secondaryTempLoadedRef.current = true;
      void refreshDevTestBootstrap("secondary");
    }
  }, [isTempTestSession, secondaryLoadedTabs, refreshDevTestBootstrap]);

  useEffect(() => {
    if (!isAdmin || !firebaseUser) return;

    const handleEditOrder = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail) {
        setSelectedOrderId(customEvent.detail);
        handleSetTab("orders");
      }
    };

    window.addEventListener('edit-order', handleEditOrder);

    // [TEMPORÁRIO PARA TESTE] Em sessão local de teste, usa ponte dev-test-bootstrap (sem alterar regras do Firestore)
    if (import.meta.env.DEV && isTempTestSession) {
      void refreshDevTestBootstrap("core");
      return () => {
        window.removeEventListener('edit-order', handleEditOrder);
      };
    }

    console.log("Attaching core admin listeners as:", firebaseUser.email);
    
    // Preload administrative cache data silently without blocking UI
    preloadAdminData();

    const unsubProducts = subscribeToProducts(setProducts);
    const unsubSales = subscribeToSales((loaded) =>
      setSales(loaded as Order[]),
    );
    const unsubSettings = subscribeToAllAdminSettings(setSettings);
    const unsubCustomers = subscribeToCustomers(setCustomers);

    return () => {
      window.removeEventListener('edit-order', handleEditOrder);
      unsubProducts();
      unsubSales();
      unsubSettings();
      unsubCustomers();
    };
  }, [isAdmin, firebaseUser, isTempTestSession, refreshDevTestBootstrap]);

  // Lazy secondary listeners (loaded only when respective tabs/modals are accessed)
  useEffect(() => {
    if (!isAdmin || !firebaseUser || (import.meta.env.DEV && isTempTestSession)) return;
    if (!secondaryLoadedTabs.insumos) return;
    const unsubInsumos = subscribeToInsumos((data) => setInsumos(data as any));
    const unsubEquipments = subscribeToEquipments(setEquipments);
    return () => {
      unsubInsumos();
      unsubEquipments();
    };
  }, [isAdmin, firebaseUser, isTempTestSession, secondaryLoadedTabs.insumos]);

  useEffect(() => {
    if (!isAdmin || !firebaseUser || (import.meta.env.DEV && isTempTestSession)) return;
    if (!secondaryLoadedTabs.suggestions) return;
    return subscribeToSuggestions(setSuggestions);
  }, [isAdmin, firebaseUser, isTempTestSession, secondaryLoadedTabs.suggestions]);

  useEffect(() => {
    if (!isAdmin || !firebaseUser || (import.meta.env.DEV && isTempTestSession)) return;
    if (!secondaryLoadedTabs.feedbacks) return;
    return subscribeToFeedbacks(setFeedbacks);
  }, [isAdmin, firebaseUser, isTempTestSession, secondaryLoadedTabs.feedbacks]);

  useEffect(() => {
    if (!isAdmin || !firebaseUser || (import.meta.env.DEV && isTempTestSession)) return;
    if (!secondaryLoadedTabs.funnel) return;
    return subscribeToCheckoutEvents(setCheckoutEvents);
  }, [isAdmin, firebaseUser, isTempTestSession, secondaryLoadedTabs.funnel]);

  useEffect(() => {
    if (!isAdmin || !firebaseUser || (import.meta.env.DEV && isTempTestSession)) return;
    if (!secondaryLoadedTabs.audit) return;
    return subscribeToAuditLogs(setAuditLogs);
  }, [isAdmin, firebaseUser, isTempTestSession, secondaryLoadedTabs.audit]);

  const allMenuItems: { id: TabType; label: string; icon: any; group: string; allowedRoles?: string[] }[] = [
    { id: "dashboard", label: "Dashboard", group: "Dashboard", icon: LayoutDashboard },
    
    // Operação
    { id: "orders", label: "Pedidos", group: "Operação", icon: ShoppingBag, allowedRoles: ["ADMINISTRADOR", "ATENDIMENTO"] },
    { id: "products", label: "Produtos", group: "Operação", icon: Box, allowedRoles: ["ADMINISTRADOR", "PRODUCAO"] },
    { id: "clients", label: "Clientes", group: "Operação", icon: User, allowedRoles: ["ADMINISTRADOR", "ATENDIMENTO"] },
    { id: "gift-lists", label: "Lista de Presentes", group: "Operação", icon: Gift, allowedRoles: ["ADMINISTRADOR", "ATENDIMENTO"] },
    
    // Produção
    { id: "control_center", label: "Painel de Operação", group: "Produção", icon: Zap, allowedRoles: ["ADMINISTRADOR", "PRODUCAO"] },
    { id: "inventory", label: "Produção", group: "Produção", icon: Archive, allowedRoles: ["ADMINISTRADOR", "PRODUCAO"] },
    { id: "efficiency", label: "Eficiência Operacional", group: "Produção", icon: Activity, allowedRoles: ["ADMINISTRADOR", "PRODUCAO"] },
    { id: "purchases", label: "Estoque", group: "Estoque", icon: Package, allowedRoles: ["ADMINISTRADOR", "PRODUCAO"] },
    { id: "deliveries", label: "Entregas", group: "Produção", icon: Truck, allowedRoles: ["ADMINISTRADOR", "PRODUCAO"] },
    { id: "financeiro", label: "Financeiro", group: "Financeiro", icon: DollarSign, allowedRoles: ["ADMINISTRADOR", "FINANCEIRO"] },
    { id: "auditoria", label: "Engenharia & Custos", group: "Produção", icon: FileCheck, allowedRoles: ["ADMINISTRADOR", "PRODUCAO", "FINANCEIRO"] },
    { id: "kits", label: "Kits & Combos", group: "Produção", icon: PackagePlus, allowedRoles: ["ADMINISTRADOR", "PRODUCAO"] },

    // Financeiro
    { id: "funnel", label: "Checkout & Pagamentos", group: "Financeiro", icon: TrendingUp, allowedRoles: ["ADMINISTRADOR", "FINANCEIRO"] },
    { id: "reports", label: "Relatórios", group: "Financeiro", icon: BarChart3, allowedRoles: ["ADMINISTRADOR", "FINANCEIRO"] },

    // Marketing
    { id: "campaigns", label: "Campanhas Gerais", group: "Marketing", icon: Megaphone, allowedRoles: ["ADMINISTRADOR"] },
    { id: "promotional-campaigns", label: "Campanhas Promocionais", group: "Marketing", icon: Megaphone, allowedRoles: ["ADMINISTRADOR"] },
    { id: "commemorative-dates", label: "Datas Comemorativas", group: "Marketing", icon: Star, allowedRoles: ["ADMINISTRADOR"] },
    { id: "collections", label: "Coleções", group: "Marketing", icon: Layers, allowedRoles: ["ADMINISTRADOR"] },
    { id: "prizes", label: "Cards Surpresa", group: "Marketing", icon: Gift, allowedRoles: ["ADMINISTRADOR"] },
    { id: "feedbacks", label: "Avaliações", group: "Marketing", icon: Star, allowedRoles: ["ADMINISTRADOR", "ATENDIMENTO"] },
    { id: "coupons", label: "Cupons", group: "Marketing", icon: Tag, allowedRoles: ["ADMINISTRADOR"] },
    { id: "trackable-links", label: "Links", group: "Marketing", icon: Link2, allowedRoles: ["ADMINISTRADOR"] },

    // Sistema
    { id: "settings", label: "Configurações", group: "Sistema", icon: Settings, allowedRoles: ["ADMINISTRADOR"] },
    { id: "users", label: "Usuários e Permissões", group: "Sistema", icon: User, allowedRoles: ["ADMINISTRADOR"] },
    { id: "backup", label: "Backup e Recuperação", group: "Sistema", icon: Database, allowedRoles: ["ADMINISTRADOR"] },
    { id: "migration", label: "Saneamento de Dados", group: "Sistema", icon: Shield, allowedRoles: ["ADMINISTRADOR"] },
    { id: "notifications", label: "Notificações", group: "Sistema", icon: Bell, allowedRoles: ["ADMINISTRADOR"] },
    { id: "integrations", label: "Integrações", group: "Sistema", icon: Sparkles, allowedRoles: ["ADMINISTRADOR"] },
    { id: "addons", label: "Adicionais", group: "Sistema", icon: Star, allowedRoles: ["ADMINISTRADOR"] },
    { id: "activity-logs", label: "Atividades", group: "Sistema", icon: Activity, allowedRoles: ["ADMINISTRADOR"] },
  ];

  const activeTabTitle = React.useMemo(() => {
    const specialTitles: Record<string, string> = {
      "novo-pedido": "Novo pedido",
      "novo-cliente": "Novo cliente",
      "novo-insumo": "Novo insumo",
      "nova-compra": "Nova compra",
      componentes: "Insumos, componentes e equipamentos",
      shortcuts: "Atalhos",
    };
    if (specialTitles[activeTab]) return specialTitles[activeTab];
    const found = allMenuItems.find((m) => m.id === activeTab);
    return found?.label || "Painel";
  }, [activeTab]);

  // ETAPA 90: Global full-page form focus mode (hides sidebar completely & restores prior collapsed state on exit)
  const [formFocusCount, setFormFocusCount] = useState(0);
  const enterFormFocus = React.useCallback(() => {
    setFormFocusCount((c) => c + 1);
  }, []);
  const leaveFormFocus = React.useCallback(() => {
    setFormFocusCount((c) => Math.max(0, c - 1));
  }, []);

  const isDedicatedFormTab =
    activeTab === "novo-pedido" ||
    activeTab === "novo-cliente" ||
    activeTab === "novo-insumo" ||
    activeTab === "nova-compra";
  const isFormFocusMode = formFocusCount > 0 || isDedicatedFormTab;

  useEffect(() => {
    if (isFormFocusMode && isMobileMenuOpen) {
      setIsMobileMenuOpen(false);
    }
  }, [isFormFocusMode, isMobileMenuOpen]);

  const formFocusContextValue = React.useMemo(
    () => ({
      enterFormFocus,
      leaveFormFocus,
      isFormFocusMode,
    }),
    [enterFormFocus, leaveFormFocus, isFormFocusMode]
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center p-8 admin-wrapper">
        <TabLoader />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center p-6 text-center admin-login-wrapper">
        <div className="admin-glass-surface admin-glass-elevated max-w-md w-full rounded-[16px] p-8 flex flex-col items-center">
          <div className="admin-icon-orb w-14 h-14 rounded-[14px] flex items-center justify-center mb-5 text-[#1E293B]">
            <Shield size={26} strokeWidth={1.6} />
          </div>
          <h1 className="text-[24px] font-semibold text-[#1E293B] mb-2">
            Acesso restrito
          </h1>
          <p className="text-[14px] text-[#64748B] mb-7 max-w-sm leading-relaxed">
            Este painel é exclusivo para a administração. Faça login com uma conta Google autorizada.
          </p>
          <div className="flex flex-col gap-3 w-full">
            <button
              type="button"
              onClick={() => import("../lib/firebase").then((m) => m.login())}
              className="admin-btn-primary w-full h-[42px] rounded-[12px] px-5 text-[14px] font-medium flex items-center justify-center gap-2 cursor-pointer transition-all"
            >
              Acessar com Google
            </button>
            <button
              type="button"
              onClick={onGoBack}
              className="h-[40px] rounded-[12px] text-[14px] font-medium text-[#64748B] hover:text-[#1E293B] transition-colors cursor-pointer"
            >
              Voltar ao início
            </button>
          </div>
        </div>
      </div>
    );
  }

  const menuItems = allMenuItems.filter(item => {
    if (isAdmin) return true;
    if (!item.allowedRoles) return true; // dashboard is available to all
    return item.allowedRoles.includes(role || "");
  });

  const menuGroups = [
    "Dashboard",
    "Operação",
    "Produção",
    "Estoque",
    "Financeiro",
    "Marketing",
    "Sistema"
  ];

  const groupedMenu = menuItems.reduce((acc, item) => {
    if (!acc[item.group]) acc[item.group] = [];
    acc[item.group].push(item);
    return acc;
  }, {} as Record<string, typeof menuItems>);

  const authUserEmail = firebaseUser?.email || (user as any)?.email || "";
  const authUserName =
    firebaseUser?.displayName ||
    (user as any)?.name ||
    (authUserEmail ? authUserEmail.split("@")[0] : "Administrador");
  const unreadSuggestionsCount = suggestions.filter((s) => !s.read).length;

  return (
    <AdminFormFocusProvider value={formFocusContextValue}>
    <div className="h-screen bg-white text-[#1E293B] flex font-sans overflow-hidden relative selection:bg-pink-100 selection:text-[#1E293B] admin-wrapper">
      <AdminNotificationPortal />

      {!isFormFocusMode && (
        <Sidebar
          isCollapsed={isSidebarCollapsed}
          toggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
          activeTab={activeTab}
          setActiveTab={handleSetTab}
          menuGroups={menuGroups}
          groupedMenu={groupedMenu}
          logout={() => {
            logout();
            navigate("/");
          }}
        />
      )}

      <AnimatePresence>
        {!isFormFocusMode && isMobileMenuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileMenuOpen(false)}
              className="fixed inset-0 bg-slate-900/20 backdrop-blur-xs z-[100] lg:hidden"
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="admin-sidebar-glass fixed left-0 top-0 bottom-0 w-[280px] max-w-[85vw] z-[110] lg:hidden flex flex-col"
            >
              <div className="p-4 flex flex-col h-full min-h-0">
                <div className="flex items-center justify-between mb-2.5 pb-2 border-b border-slate-200/70">
                  <span className="text-[14px] font-semibold text-[#1E293B]">Menu</span>
                  <button
                    type="button"
                    onClick={() => setIsMobileMenuOpen(false)}
                    aria-label="Fechar menu"
                    className="admin-btn-compact admin-btn-ghost w-9 h-9 rounded-[10px] flex items-center justify-center text-[#64748B] hover:text-[#1E293B] cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>

                <nav className="flex-1 space-y-1 overflow-y-auto pr-1 scrollbar-hide">
                  {menuGroups.map((groupName) => {
                    const items = groupedMenu[groupName] || [];
                    if (items.length === 0) return null;
                    const isExpanded = expandedGroup === groupName;
                    const isDashboard = groupName === "Dashboard";

                    if (isDashboard) {
                      const item = items[0];
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={`mob-${item.id}`}
                          type="button"
                          onClick={() => {
                            handleSetTab(item.id as TabType);
                            setIsMobileMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-[10px] transition-all cursor-pointer mb-0.5 ${
                            isActive ? "admin-nav-active" : "admin-nav-item"
                          }`}
                        >
                          <item.icon
                            size={16}
                            strokeWidth={1.6}
                            className={isActive ? "text-[#DB2777]" : "text-[#64748B]"}
                          />
                          <span className="text-[13px]">{item.label}</span>
                        </button>
                      );
                    }

                    return (
                      <div key={`mob-group-${groupName}`} className="flex flex-col">
                        <button
                          type="button"
                          onClick={() => setExpandedGroup(expandedGroup === groupName ? null : groupName)}
                          aria-expanded={isExpanded}
                          className="admin-nav-group admin-btn-compact w-full flex items-center justify-between px-3 py-1.5 mt-1 text-left cursor-pointer"
                        >
                          <span className="text-[12px] font-semibold text-[#64748B]">
                            {groupName}
                          </span>
                          <ChevronDown
                            size={14}
                            strokeWidth={1.6}
                            className={`text-[#94A3B8] transition-transform duration-200 ${
                              isExpanded ? "rotate-180 text-[#64748B]" : ""
                            }`}
                          />
                        </button>

                        <AnimatePresence initial={false}>
                          {isExpanded && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.2 }}
                              className="overflow-hidden"
                            >
                              <div className="pl-3 ml-2.5 border-l border-slate-200/70 space-y-1 py-1">
                                {items.map((item) => {
                                  const isActive = activeTab === item.id;
                                  return (
                                    <button
                                      key={`mob-sub-${item.id}`}
                                      type="button"
                                      onClick={() => {
                                        handleSetTab(item.id as TabType);
                                        setIsMobileMenuOpen(false);
                                      }}
                                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-[12px] transition-all cursor-pointer ${
                                        isActive ? "admin-nav-active" : "admin-nav-item"
                                      }`}
                                    >
                                      <item.icon
                                        size={17}
                                        strokeWidth={1.6}
                                        className={isActive ? "text-[#0F2C59]" : "text-[#64748B]"}
                                      />
                                      <span className="text-[14px] truncate">{item.label}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </nav>

                <div className="mt-3 pt-3 border-t border-slate-200/70 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      logout();
                      navigate("/");
                    }}
                    className="admin-nav-logout w-full flex items-center justify-center gap-2.5 py-2.5 cursor-pointer"
                  >
                    <LogOut size={17} strokeWidth={1.6} />
                    <span className="text-[14px]">Sair</span>
                  </button>
                </div>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col h-screen min-w-0 overflow-hidden relative z-10 bg-[#FAF8F5] admin-main-stage">
        {/* Compact Top Bar aligned with main content usable-area margins */}
        <header
          className={`admin-main-padding flex items-center justify-between gap-3 z-40 flex-shrink-0 ${
            activeTab === "dashboard"
              ? "h-13 bg-[#FAF8F5] border-b border-[#0F2C59]/[0.07]"
              : "admin-topbar-glass h-13"
          }`}
        >
          {/* Left: Mobile drawer button + Active Module Title */}
          <div className="flex items-center gap-2.5 min-w-0">
            {!isFormFocusMode && (
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(true)}
                aria-label="Abrir menu lateral"
                className="admin-btn-compact lg:hidden w-9 h-9 rounded-[10px] flex items-center justify-center text-[#0F2C59] shrink-0 cursor-pointer"
              >
                <Menu size={16} strokeWidth={1.6} />
              </button>
            )}

            {activeTab !== "dashboard" && (
              <span className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap truncate">
                {activeTabTitle}
              </span>
            )}

            {activeTab !== "dashboard" && !isFormFocusMode && (
              <div className="hidden xl:flex items-center gap-2 pl-2.5 ml-1 border-l border-slate-200/80">
                <button
                  type="button"
                  onClick={() => handleSetTab("novo-pedido")}
                  className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] flex items-center gap-2 text-[13px] font-medium text-[#1B2537] hover:border-[#D4AF37]/60 cursor-pointer whitespace-nowrap"
                >
                  <ShoppingBag size={16} className="text-[#0F2C59]" /> <span>Novo pedido</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSetTab("novo-cliente")}
                  className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] flex items-center gap-2 text-[13px] font-medium text-[#1B2537] hover:border-[#D4AF37]/60 cursor-pointer whitespace-nowrap"
                >
                  <User size={16} className="text-[#A88334]" /> <span>Novo cliente</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSetTab("novo-insumo")}
                  className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] flex items-center gap-2 text-[13px] font-medium text-[#1B2537] hover:border-[#D4AF37]/60 cursor-pointer whitespace-nowrap"
                >
                  <Package size={16} className="text-[#0F2C59]" /> <span>Novo insumo</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSetTab("nova-compra")}
                  className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] flex items-center gap-2 text-[13px] font-medium text-[#1B2537] hover:border-[#D4AF37]/60 cursor-pointer whitespace-nowrap"
                >
                  <ShoppingBag size={16} className="text-[#A88334]" /> <span>Nova compra</span>
                </button>
              </div>
            )}
          </div>

          {/* Right: Glass Search + Discreet Notifications */}
          <div className="flex items-center gap-2 shrink-0">
            <GlobalSearch
              orders={sales}
              products={products}
              customers={customers}
              insumos={insumos}
              onResultClick={(type, id) => {
                if (type === "Pedido") {
                  setSelectedOrderId(id);
                  handleSetTab("orders");
                } else if (type === "Cliente") {
                  setSelectedCustomerId(id);
                  handleSetTab("clients");
                } else if (type === "Produto") {
                  handleSetTab("products");
                } else if (type === "Insumo") {
                  handleSetTab("inventory");
                } else if (type === "Componente") {
                  handleSetTab("componentes");
                }
              }}
            />

            <button
              type="button"
              onClick={() => setIsSuggestionsModalOpen(true)}
              aria-label="Abrir notificações"
              title="Notificações"
              className="admin-btn-compact w-[38px] h-[38px] rounded-[10px] flex items-center justify-center text-[#64748B] hover:text-[#0F2C59] relative shrink-0 cursor-pointer"
            >
              <Bell size={16} strokeWidth={1.6} />
              {unreadSuggestionsCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#0F2C59] border border-[#D4AF37] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums shadow-xs">
                  {unreadSuggestionsCount > 9 ? "9+" : unreadSuggestionsCount}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Content Tabs Container — standardized 38px desktop / 24px tablet / 16px mobile */}
        <div
          ref={scrollContainerRef}
          className={`admin-stage-container admin-main-padding flex-1 min-h-0 overflow-y-auto overflow-x-hidden w-full scroll-smooth ${
            isFormFocusMode ? "py-3 sm:py-4" : "py-4 sm:py-5"
          }`}
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="pb-2"
            >
              <React.Suspense fallback={<TabLoader />}>
                <ErrorBoundary
                  key={activeTab}
                  fallback={({ reset }) => (
                    <div className="h-full flex flex-col items-center justify-center p-10 text-center animate-in fade-in">
                      <div className="w-16 h-16 bg-white border border-[#E5E5EA] rounded-2xl flex items-center justify-center text-[#FF3B30] mb-6 shadow-sm">
                        <X size={24} />
                      </div>
                      <h3 className="text-sm font-medium text-[#1C1C1E] mb-2">
                        Falha ao carregar o módulo
                      </h3>
                      <p className="text-xs text-[#8E8E93] max-w-xs mb-8">
                        Ocorreu um erro interno. Tente novamente ou recarregue a página para continuar.
                      </p>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={reset}
                          className="px-5 py-2.5 bg-[#1C1C1E] hover:bg-[#3A3A3C] text-white rounded-xl text-xs font-medium shadow-sm transition-all cursor-pointer"
                        >
                          Tentar novamente
                        </button>
                        <button
                          type="button"
                          onClick={() => window.location.reload()}
                          className="px-5 py-2.5 bg-white border border-[#E5E5EA] hover:border-[#1C1C1E] text-[#1C1C1E] rounded-xl text-xs font-medium shadow-sm transition-all cursor-pointer"
                        >
                          Recarregar painel
                        </button>
                      </div>
                    </div>
                  )}
                >
                  {activeTab === "dashboard" && (
                    <DashboardTab
                      orders={sales}
                      products={products}
                      customers={customers}
                      userName={authUserName}
                      onAction={(action: any) => {
                        if (action === "new_order") handleSetTab("novo-pedido");
                        else if (action === "orders") handleSetTab("orders");
                        else if (action === "new_client") handleSetTab("novo-cliente");
                        else if (action === "clients") handleSetTab("clients");
                        else if (action === "new_insumo") handleSetTab("novo-insumo");
                        else if (action === "new_purchase") handleSetTab("nova-compra");
                        else if (action === "inventory") handleSetTab("inventory");
                        else if (action === "products") handleSetTab("products");
                        else if (action === "campaigns") handleSetTab("campaigns");
                        else if (action === "coupons") handleSetTab("coupons");
                        else if (action === "notifications") handleSetTab("notifications");
                        else if (action === "purchases") handleSetTab("purchases");
                        else if (action === "finance") handleSetTab("financeiro");
                        else if (action === "go_back") onGoBack();
                      }}
                      onOpenOrder={handleOpenOrderDetails}
                    />
                  )}
                  {currentPrintJob && (
                    <OrderReceiptModal
                      key={`print-${currentPrintJob.order.id || currentPrintJob.order.code || "job"}-${currentPrintJob.autoPrint ? "auto" : "manual"}`}
                      order={currentPrintJob.order}
                      autoPrint={currentPrintJob.autoPrint}
                      onClose={() => {
                        if (currentPrintJob.autoPrint) {
                          markOrderAsAutoPrinted(currentPrintJob.order);
                        }
                        setPrintQueue((prev) => prev.slice(1));
                      }}
                    />
                  )}
                  {activeTab === "orders" && (
                    <OrdersTab
                      orders={sales}
                      products={products}
                      insumos={insumos}
                      equipments={equipments}
                      customers={customers}
                      onNavigateNewOrder={() => handleSetTab("novo-pedido")}
                      onUpdateStatus={async (id, status) => {
                        // [TEMPORÁRIO PARA TESTE] Atualiza status via rota local dev-test-orders quando em teste local
                        if (import.meta.env.DEV && isTempTestSession && adminToken) {
                          const res = await fetch(`/api/admin/dev-test-orders/${encodeURIComponent(id)}`, {
                            method: "PATCH",
                            credentials: "include",
                            headers: {
                              "Content-Type": "application/json",
                              Authorization: `Bearer ${adminToken}`,
                            },
                            body: JSON.stringify({ status }),
                          });
                          if (!res.ok) throw new Error("Falha ao atualizar status no modo de teste.");
                          await refreshDevTestBootstrap();
                          if (["fully_paid", "paid", "ready", "delivered", "planned_active"].includes(status)) {
                            playSuccessSound();
                          }
                          return;
                        }
                        if (status === 'production' && user) {
                          try {
                            await startProductionAPI({
                              orderId: id,
                              userId: user.uid,
                              allowPartialStock: true,
                            });
                          } catch (prodErr: any) {
                            console.warn("[AdminDashboard] Aviso ao iniciar produção:", prodErr);
                            appToast(
                              prodErr?.message || "Não foi possível baixar o estoque automaticamente ao iniciar produção.",
                              "warning"
                            );
                          }
                        }
                        await updateOrderStatus(id, status);
                        if (["fully_paid", "paid", "ready", "delivered", "planned_active"].includes(status)) {
                          playSuccessSound();
                        }
                      }}
                      onSaveOrder={async (data) => {
                        // [TEMPORÁRIO PARA TESTE] Salva/edita pedido via rota local dev-test-orders quando em teste local
                        if (import.meta.env.DEV && isTempTestSession && adminToken) {
                          if (data.id) {
                            const res = await fetch(`/api/admin/dev-test-orders/${encodeURIComponent(data.id)}`, {
                              method: "PATCH",
                              credentials: "include",
                              headers: {
                                "Content-Type": "application/json",
                                Authorization: `Bearer ${adminToken}`,
                              },
                              body: JSON.stringify(data),
                            });
                            if (!res.ok) throw new Error("Falha ao atualizar pedido no modo de teste.");
                            await refreshDevTestBootstrap();
                            return;
                          } else {
                            const res = await fetch("/api/admin/dev-test-orders", {
                              method: "POST",
                              credentials: "include",
                              headers: {
                                "Content-Type": "application/json",
                                Authorization: `Bearer ${adminToken}`,
                              },
                              body: JSON.stringify(data),
                            });
                            const payload = await res.json().catch(() => null);
                            if (!res.ok || !payload?.success) throw new Error(payload?.error || "Falha ao criar pedido no modo de teste.");
                            playSuccessSound();
                            await refreshDevTestBootstrap();
                            const createdTestOrder = {
                              ...(payload.order || {}),
                              ...data,
                              id: payload.orderId,
                              code: payload.order?.code || payload.orderId,
                            } as Order;
                            try {
                              if (shouldAutoPrintOrder(createdTestOrder, "admin")) {
                                enqueuePrintJob(createdTestOrder, true);
                              }
                            } catch (printErr) {
                              console.error("[PrintStation] Erro não bloqueante após salvar pedido teste:", printErr);
                            }
                            setPostSaveShareOrder({
                              id: createdTestOrder.id,
                              code: createdTestOrder.code || createdTestOrder.id,
                              customerName: createdTestOrder.customerName,
                              contact: createdTestOrder.contact,
                              reviewToken: createdTestOrder.reviewToken,
                              total: createdTestOrder.total,
                            });
                            return payload.orderId;
                          }
                        }
                        if (data.id) {
                          await updateOrder(data.id, data);
                          if (data.status && ["fully_paid", "paid", "ready", "delivered", "planned_active"].includes(data.status)) {
                            playSuccessSound();
                          }
                          return;
                        } else {
                          const { orderId: createdId, code: orderCode, order: serverOrder } = await createAdminOrderApi(data);
                          playSuccessSound();
                          if (orderCode) {
                            const createdOrder: Order = {
                              ...data,
                              ...(serverOrder || {}),
                              id: createdId || orderCode,
                              code: orderCode,
                            } as Order;
                            try {
                              if (shouldAutoPrintOrder(createdOrder, "admin")) {
                                enqueuePrintJob(createdOrder, true);
                              }
                            } catch (printErr) {
                              console.error("[PrintStation] Erro não bloqueante após salvar pedido:", printErr);
                            }
                            setPostSaveShareOrder({
                              id: createdOrder.id || orderCode,
                              code: createdOrder.code || orderCode,
                              customerName: createdOrder.customerName || data.customerName,
                              contact: createdOrder.contact || data.contact,
                              reviewToken: createdOrder.reviewToken,
                              total: createdOrder.total ?? data.total,
                            });
                          }
                          return orderCode;
                        }
                      }}
                      onDeleteOrder={async (id) => {
                        // [TEMPORÁRIO PARA TESTE] Exclui pedido via rota local dev-test-orders quando em teste local
                        if (import.meta.env.DEV && isTempTestSession && adminToken) {
                          const res = await fetch(`/api/admin/dev-test-orders/${encodeURIComponent(id)}`, {
                            method: "DELETE",
                            credentials: "include",
                            headers: {
                              Authorization: `Bearer ${adminToken}`,
                            },
                          });
                          if (!res.ok) throw new Error("Falha ao excluir pedido no modo de teste.");
                          await refreshDevTestBootstrap();
                          return;
                        }
                        await deleteOrder(id);
                      }}
                      initialOrderId={selectedOrderId}
                      onClearInitialOrder={() => setSelectedOrderId(null)}
                      initialCustomerId={selectedCustomerId}
                    />
                  )}
                  {activeTab === "componentes" && (
                    <ComponentsTab
                      products={products}
                      componentes={insumos}
                      equipments={equipments}
                      onNavigateNewItem={() => handleSetTab("novo-insumo")}
                      onSaveComponente={async (data) => {
                        if (data.id) {
                          await updateInsumo(data.id, data as any);
                        } else {
                          await addInsumo(data as any);
                        }
                      }}
                      onDeleteComponente={async (id) => {
                        await deleteInsumo(id);
                      }}
                      onSaveEquipment={async (data) => {
                        await saveEquipmentRecord(data, equipments);
                      }}
                      onDeleteEquipment={async (id) => {
                        await deleteEquipmentRecord(id);
                      }}
                      onRegisterEquipmentMaintenance={registerEquipmentMaintenance}
                      onRecordEquipmentManualUsage={recordManualEquipmentUsage}
                    />
                  )}
                  {activeTab === "purchases" && (
                    <PurchasesTab 
                      orders={sales}
                      equipments={equipments}
                      onSaveEquipment={async (data) => {
                        await saveEquipmentRecord(data, equipments);
                      }}
                      onDeleteEquipment={async (id) => {
                        await deleteEquipmentRecord(id);
                      }}
                      onRegisterEquipmentMaintenance={registerEquipmentMaintenance}
                      onRecordEquipmentManualUsage={recordManualEquipmentUsage}
                      onNavigateNewInsumo={() => handleSetTab("novo-insumo")}
                      onNavigateNewPurchase={() => handleSetTab("nova-compra")}
                    />
                  )}
                  {activeTab === "novo-pedido" && (
                    <OrderWizardModal
                      isPage={true}
                      products={products}
                      insumos={insumos}
                      customers={customers}
                      initialCustomerId={selectedCustomerId || undefined}
                      onClose={() => handleSetTab("orders")}
                      onSave={async (data) => {
                        // [TEMPORÁRIO PARA TESTE] Salva novo pedido via rota local dev-test-orders quando em teste local
                        if (import.meta.env.DEV && isTempTestSession && adminToken) {
                          const res = await fetch("/api/admin/dev-test-orders", {
                            method: "POST",
                            credentials: "include",
                            headers: {
                              "Content-Type": "application/json",
                              Authorization: `Bearer ${adminToken}`,
                            },
                            body: JSON.stringify(data),
                          });
                          const payload = await res.json().catch(() => null);
                          if (!res.ok || !payload?.success) {
                            throw new Error(payload?.error || "Falha ao salvar pedido no modo de teste.");
                          }
                          playSuccessSound();
                          await refreshDevTestBootstrap();
                          const createdTestOrder = {
                            ...(payload.order || {}),
                            ...data,
                            id: payload.orderId,
                            code: payload.order?.code || payload.orderId,
                          } as Order;
                          try {
                            if (shouldAutoPrintOrder(createdTestOrder, "admin")) {
                              enqueuePrintJob(createdTestOrder, true);
                            }
                          } catch (printErr) {
                            console.error("[PrintStation] Erro não bloqueante após salvar pedido teste:", printErr);
                          }
                          handleSetTab("orders");
                          setPostSaveShareOrder({
                            id: createdTestOrder.id,
                            code: createdTestOrder.code || createdTestOrder.id,
                            customerName: createdTestOrder.customerName,
                            contact: createdTestOrder.contact,
                            reviewToken: createdTestOrder.reviewToken,
                            total: createdTestOrder.total,
                          });
                          return payload.orderId;
                        }
                        const { orderId: createdId, code: orderCode, order: serverOrder } = await createAdminOrderApi(data);
                        playSuccessSound();
                        if (orderCode) {
                          const createdOrder: Order = {
                            ...data,
                            ...(serverOrder || {}),
                            id: createdId || orderCode,
                            code: orderCode,
                          } as Order;
                          try {
                            if (shouldAutoPrintOrder(createdOrder, "admin")) {
                              enqueuePrintJob(createdOrder, true);
                            }
                          } catch (printErr) {
                            console.error("[PrintStation] Erro não bloqueante após salvar pedido:", printErr);
                          }
                          handleSetTab("orders");
                          setPostSaveShareOrder({
                            id: createdOrder.id || orderCode,
                            code: createdOrder.code || orderCode,
                            customerName: createdOrder.customerName || data.customerName,
                            contact: createdOrder.contact || data.contact,
                            reviewToken: createdOrder.reviewToken,
                            total: createdOrder.total ?? data.total,
                          });
                          return orderCode;
                        }
                        handleSetTab("orders");
                        return orderCode;
                      }}
                    />
                  )}
                  {activeTab === "novo-cliente" && (
                    <CustomerFormPage
                      existingCustomers={customers}
                      onClose={() => handleSetTab("clients")}
                    />
                  )}
                  {activeTab === "novo-insumo" && (
                    <InsumoFormModal
                      isPage={true}
                      editing={null}
                      existingInsumos={insumos}
                      equipments={equipments}
                      onClose={() => handleSetTab("componentes")}
                      onSave={async (data) => {
                        await addInsumo(data as any);
                        handleSetTab("componentes");
                      }}
                    />
                  )}
                  {activeTab === "nova-compra" && (
                    <PurchaseOrderForm
                      isPage={true}
                      onClose={() => handleSetTab("purchases")}
                    />
                  )}
                  {activeTab === "financeiro" && (
                    <FinanceTab
                      auditLogs={auditLogs}
                      orders={sales}
                      products={products}
                      componentes={insumos}
                    />
                  )}
                  {activeTab === "inventory" && (
                    <InventoryTab
                      orders={sales}
                      products={products}
                      insumos={insumos}
                      equipments={equipments}
                      onUpdateOrder={async (id, data) => {
                        await updateOrder(id, data);
                      }}
                    />
                  )}
                  {activeTab === "efficiency" && (
                    <OperationalEfficiencyTab
                      orders={sales}
                      products={products}
                      onViewAllOrders={() => handleSetTab("orders")}
                    />
                  )}
                  {activeTab === "control_center" && (
                    <OrderControlCenterTab
                      orders={sales}
                      onOpenOrder={handleOpenOrderDetails}
                      onViewProductionPlan={() => handleSetTab("inventory")}
                    />
                  )}
                  {activeTab === "products" && (
                    <ProductsTab
                      products={products}
                      insumos={insumos}
                      equipments={equipments}
                      globalLaborRatePerMinute={globalLaborRatePerMinute}
                      orders={sales}
                      auditLogs={auditLogs}
                      onSaveProduct={async (p) => {
                        if (p.id) {
                          await updateProduct(p.id, p);
                        } else {
                          await addProduct(p as any);
                        }
                      }}
                      onDeleteProduct={(id) => deleteProduct(id)}
                    />
                  )}
                  {activeTab === "collections" && (
                    <CollectionsTab products={products} />
                  )}
                  {activeTab === "campaigns" && (
                    <CampaignsTab products={products} />
                  )}
                  {activeTab === "coupons" && (
                    <CouponsTab
                      orders={sales}
                      products={products}
                    />
                  )}
                  {activeTab === "trackable-links" && (
                    <TrackableLinksTab />
                  )}
                  {activeTab === "media-center" && (
                    <MediaCenterTab products={products} />
                  )}
                  {activeTab === "kits" && (
                    <KitsTab
                      products={products}
                      insumos={insumos}
                    />
                  )}
                  {activeTab === "clients" && (
                    <ClientsTab
                      orders={sales}
                      customers={customers}
                      onNavigateNewCustomer={() => handleSetTab("novo-cliente")}
                      onNewOrder={(customerId) => {
                        setSelectedCustomerId(customerId);
                        handleSetTab("novo-pedido");
                      }}
                    />
                  )}
                  {activeTab === "gift-lists" && (
                    <GiftListsTab products={products} />
                  )}
                  {activeTab === "commemorative-dates" && (
                    <CommemorativeDatesTab
                      onCreateCampaign={() => handleSetTab("promotional-campaigns")}
                      onViewSuggestions={() => setIsSuggestionsModalOpen(true)}
                    />
                  )}
                  {activeTab === "promotional-campaigns" && (
                    <PromotionalCampaignsTab products={products} />
                  )}
                  {activeTab === "reports" && (
                    <ReportsTab
                      orders={sales}
                      products={products}
                      customers={customers}
                      insumos={insumos}
                    />
                  )}
                  { activeTab === "auditoria" && (
                    <AuditoriaTab
                      orders={sales}
                      products={products}
                      insumos={insumos}
                    />
                  )}
                  {activeTab === "deliveries" && (
                    <DeliveriesTab
                      orders={sales}
                    />
                  )}
                  {activeTab === "settings" && (
                    <SettingsTab onNavigateTab={(tab) => handleSetTab(tab as TabType)} />
                  )}
                  {activeTab === "users" && (
                    <UsersTab />
                  )}
                  {activeTab === "backup" && (
                    <BackupTab />
                  )}
                  {activeTab === "migration" && (
                    <MigrationTab />
                  )}
                  {activeTab === "addons" && (
                    <AddonsTab products={products} insumos={insumos} />
                  )}
                  {activeTab === "prizes" && (
                    <PrizesTab />
                  )}
                  {activeTab === "feedbacks" && (
                    <FeedbacksTab feedbacks={feedbacks} />
                  )}
                  {activeTab === "funnel" && (
                    <FunnelLogsTab events={checkoutEvents} />
                  )}
                  {activeTab === "integrations" && (
                    <IntegrationsTab onNavigateTab={(tab) => handleSetTab(tab as TabType)} />
                  )}
                  {activeTab === "notifications" && (
                    <NotificationsTab />
                  )}
                  {activeTab === "activity-logs" && (
                    <AuditTimelineTab auditLogs={auditLogs} />
                  )}
                </ErrorBoundary>
              </React.Suspense>
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Suggestions & Notifications Glass Drawer */}
        <AnimatePresence>
          {isSuggestionsModalOpen && (
            <div className="fixed inset-0 z-[200] flex items-center justify-end p-0 sm:p-4">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setIsSuggestionsModalOpen(false)}
                className="absolute inset-0 bg-slate-900/20 backdrop-blur-xs"
              />
              <motion.div
                initial={{ opacity: 0, x: 80 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 80 }}
                transition={{ duration: 0.22, ease: "easeOut" }}
                className="admin-glass-surface admin-glass-elevated relative w-full max-w-md h-full sm:rounded-[12px] flex flex-col overflow-hidden"
              >
                <div className="p-3.5 sm:p-4 border-b border-slate-200/75 space-y-3">
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5">
                      <div className="admin-icon-orb w-9 h-9 rounded-[10px] text-[#0F2C59] inline-flex items-center justify-center shrink-0">
                        <Bell size={20} strokeWidth={1.75} />
                      </div>
                      <div>
                        <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B]">
                          Notificações
                        </h2>
                        <p className="text-[12px] text-[#64748B]">
                          Sistema e interações recentes
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsSuggestionsModalOpen(false)}
                      aria-label="Fechar notificações"
                      className="admin-btn-compact admin-btn-ghost w-9 h-9 rounded-[10px] flex items-center justify-center text-[#64748B] hover:text-[#1E293B] cursor-pointer"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  {/* Segmented Glass Tabs */}
                  <div className="admin-tabs-rail flex p-1 rounded-[10px] gap-1">
                    <button
                      type="button"
                      onClick={() => setActiveNotificationTab("suggestions")}
                      className={`admin-btn-compact flex-1 h-[36px] text-[13px] font-medium rounded-[8px] transition-all cursor-pointer ${
                        activeNotificationTab === "suggestions"
                          ? "admin-tab-item-active text-[#1E293B]"
                          : "admin-tab-item-idle text-[#64748B] hover:text-[#1E293B]"
                      }`}
                    >
                      Alertas ({suggestions.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveNotificationTab("feedbacks")}
                      className={`admin-btn-compact flex-1 h-[36px] text-[13px] font-medium rounded-[8px] transition-all cursor-pointer ${
                        activeNotificationTab === "feedbacks"
                          ? "admin-tab-item-active text-[#1E293B]"
                          : "admin-tab-item-idle text-[#64748B] hover:text-[#1E293B]"
                      }`}
                    >
                      Mensagens ({feedbacks.length})
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-2.5 scrollbar-hide bg-white/60">
                  {activeNotificationTab === "suggestions" ? (
                    <>
                      {suggestions.length === 0 && (
                        <div className="h-full flex flex-col items-center justify-center text-center p-6 gap-2.5">
                          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#64748B] shrink-0">
                            <Box size={20} strokeWidth={1.75} />
                          </div>
                          <p className="text-[13px] font-medium text-[#64748B]">
                            Nenhum alerta pendente.
                          </p>
                        </div>
                      )}
                      {[...suggestions]
                        .sort((a, b) => {
                          const timeA =
                            a.createdAt?.toMillis?.() ||
                            a.createdAt?.seconds * 1000 ||
                            0;
                          const timeB =
                            b.createdAt?.toMillis?.() ||
                            b.createdAt?.seconds * 1000 ||
                            0;
                          return timeB - timeA;
                        })
                        .map((s) => (
                          <div
                            key={s.id}
                            onClick={() => {
                              if (!s.read) markSuggestionAsRead(s.id);
                            }}
                            className={`p-3 sm:p-3.5 rounded-[12px] border transition-all cursor-pointer ${
                              s.read
                                ? "bg-slate-50/70 border-slate-200/70 opacity-70"
                                : "admin-glass-surface admin-glass-tint-rose"
                            }`}
                          >
                            <div className="flex justify-between items-center mb-1.5 text-[12px] text-[#64748B]">
                              <span className="font-medium text-[#1E293B]">
                                Madrinha dos Personalizados
                              </span>
                              <span className="tabular-nums">
                                {formatOrderDateBR(s.createdAt) || "Recente"}
                              </span>
                            </div>
                            <p className="text-[13px] text-[#1E293B] leading-relaxed whitespace-pre-wrap">
                              {s.message}
                            </p>
                            {!s.read && (
                              <p className="mt-1.5 text-[12px] font-medium text-[#DB2777]">
                                Novo evento · clique para marcar como lido
                              </p>
                            )}
                          </div>
                        ))}
                    </>
                  ) : (
                    <>
                      {feedbacks.length === 0 && (
                        <div className="h-full flex flex-col items-center justify-center text-center p-6 gap-2.5">
                          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#64748B] shrink-0">
                            <Heart size={20} strokeWidth={1.75} />
                          </div>
                          <p className="text-[13px] font-medium text-[#64748B]">
                            Nenhuma mensagem recebida.
                          </p>
                        </div>
                      )}
                      {[...feedbacks]
                        .sort((a, b) => {
                          const timeA =
                            a.createdAt?.toMillis?.() ||
                            a.createdAt?.seconds * 1000 ||
                            0;
                          const timeB =
                            b.createdAt?.toMillis?.() ||
                            b.createdAt?.seconds * 1000 ||
                            0;
                          return timeB - timeA;
                        })
                        .map((fb) => (
                          <div
                            key={fb.id}
                            className="admin-glass-surface p-3 sm:p-3.5 rounded-[12px]"
                          >
                            <div className="flex justify-between items-center mb-1.5">
                              <span className="text-[13px] font-semibold text-[#1E293B]">
                                {fb.name}
                              </span>
                              <span className="text-[12px] text-[#64748B] tabular-nums">
                                {formatOrderDateBR(fb.createdAt) || "Recente"}
                              </span>
                            </div>

                            <div className="flex gap-1 mb-2 text-amber-500">
                              {Array.from({ length: fb.stars || 5 }).map((_, i) => (
                                <Star key={i} size={13} fill="currentColor" stroke="none" />
                              ))}
                            </div>

                            <p className="text-[13px] text-[#64748B] leading-relaxed">
                              "{fb.text}"
                            </p>
                          </div>
                        ))}
                    </>
                  )}
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
        <OrderPostSaveShareModal
          order={postSaveShareOrder}
          onClose={() => setPostSaveShareOrder(null)}
          onOpenOrderDetails={(orderId) => handleSetTab("orders", { orderId })}
        />
      </main>
    </div>
    </AdminFormFocusProvider>
  );
};
