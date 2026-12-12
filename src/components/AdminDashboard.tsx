import React, { useState, useEffect } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "motion/react";
import { Product, CompanyId, Order, Componente, Insumo, Customer, AuditLog } from "../types";
import { checkIsAdminDomain } from "../lib/utils";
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
  subscribeToAllSettings,
  addInsumo,
  updateInsumo,
  deleteInsumo,
  updateOrderStatus,
  updateOrder,
  deleteOrder,
  saveSale,
  getOrderByCode,
  subscribeToCheckoutEvents,
  subscribeToAuditLogs,
  preloadAdminData,
  hydrateAllSettingsCache,
} from "../services/firebaseService";
import { startProductProduction } from "../services/productionService";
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
import { CustomerFormPage } from "./Admin/CustomerFormPage";
import { InsumoFormModal } from "./Admin/InsumoFormModal";
import { PurchaseOrderForm } from "./Admin/PurchaseOrderForm";
import { safeFormatISO } from "../lib/dateUtils";
import { ErrorBoundary } from "./ErrorBoundary";
import { ImageWithFallback } from "./ImageWithFallback";
import { appToast } from "./AppDialogProvider";
import { eventBus } from "../services/eventBus";
import { markOrderAsAutoPrinted, shouldAutoPrintOrder } from "../utils/thermalPrint";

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
  
  // Helper to map pathname to TabType
  const getTabFromPath = (pathname: string): TabType => {
    const path = pathname.replace(/^\/admin/, "").replace(/\/$/, "");
    if (path === "/pedidos/novo" || path === "/novo-pedido" || path === "/novo/pedido") return "novo-pedido";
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

  // Sync activeTab when URL changes
  useEffect(() => {
    const currentPathTab = getTabFromPath(location.pathname);
    if (currentPathTab !== activeTab) {
      setActiveTab(currentPathTab);
    }
  }, [location.pathname, activeTab]);

  // Update URL when activeTab changes (e.g. via sidebar click)
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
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
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [feedbacks, setFeedbacks] = useState<any[]>([]);
  const [checkoutEvents, setCheckoutEvents] = useState<any[]>([]);
  const [activeNotificationTab, setActiveNotificationTab] = useState<'suggestions' | 'feedbacks'>('suggestions');
  const [settings, setSettings] = useState<Record<string, any>>({});
  const [globalSearch, setGlobalSearch] = useState("");
  const [isSuggestionsModalOpen, setIsSuggestionsModalOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState<string | null>(() => {
    return localStorage.getItem("admin_sidebar_expanded") || "Operação";
  });
  const [printQueue, setPrintQueue] = useState<Array<{ order: Order; autoPrint: boolean }>>([]);
  const currentPrintJob = printQueue[0] || null;

  const enqueuePrintJob = React.useCallback((order: Order, shouldAutoPrint: boolean) => {
    if (!order) return;
    if (shouldAutoPrint) {
      markOrderAsAutoPrinted(order);
      appToast(`Imprimindo cupom 58mm do pedido #${order.code || order.id}...`, "info");
    }
    setPrintQueue((prev) => {
      const targetKey = order.id || order.code;
      if (targetKey && prev.some((job) => (job.order.id || job.order.code) === targetKey && job.autoPrint === shouldAutoPrint)) {
        return prev;
      }
      return [...prev, { order, autoPrint: shouldAutoPrint }];
    });
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    const unsubOrderCreated = eventBus.on("ORDER_CREATED", ({ order }) => {
      if (shouldAutoPrintOrder(order, "listener")) {
        enqueuePrintJob(order, true);
      }
    });
    return () => {
      unsubOrderCreated();
    };
  }, [isAdmin, firebaseUser, enqueuePrintJob]);
  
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
    const unsubSettings = subscribeToAllSettings(setSettings);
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
    return subscribeToInsumos((data) => setInsumos(data as any));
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

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F5F5F7] flex flex-col items-center justify-center p-8">
        <TabLoader />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-[#1C1C1E] flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 bg-white/5 rounded-[2rem] flex items-center justify-center mb-6 border border-white/10 shadow-[0_0_20px_rgba(255,255,255,0.05)]">
          <Box className="text-[#F5F5F7]" size={40} />
        </div>
        <h2 className="text-3xl font-medium text-white mb-4 tracking-tight">
          Acesso Restrito
        </h2>
        <p className="text-[#8E8E93] mb-8 max-w-sm text-sm leading-relaxed">
          Este painel é exclusivo para a administração. Faça login com as
          credenciais autorizadas.
        </p>
        <div className="flex flex-col gap-4 w-full max-w-xs">
          <button
            onClick={() => import("../lib/firebase").then((m) => m.login())}
            className="relative overflow-hidden bg-white/10 backdrop-blur-xl border border-white/20 text-white font-medium py-3.5 px-8 rounded-2xl hover:bg-white/20 transition-all shadow-[0_8px_30px_rgb(0,0,0,0.12)] hover:-translate-y-0.5"
          >
            <div className="absolute inset-0 bg-gradient-to-tr from-white/10 to-transparent" />
            <div className="absolute inset-0 shadow-[inset_0_1px_2px_rgba(255,255,255,0.2)] rounded-2xl" />
            <span className="relative z-10 flex items-center justify-center gap-2">
               Acessar com Google
            </span>
          </button>
          <button
            onClick={onGoBack}
            className="text-[#8E8E93] hover:text-white transition-colors text-xs font-medium mt-4"
          >
            ← Voltar ao Início
          </button>
        </div>
      </div>
    );
  }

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

  return (
    <div className="h-screen bg-slate-50 text-slate-900 flex font-sans overflow-hidden relative selection:bg-slate-200 selection:text-slate-900 admin-wrapper">
      <AdminNotificationPortal />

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

      <AnimatePresence>
        {isMobileMenuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileMenuOpen(false)}
              className="fixed inset-0 bg-black/20 backdrop-blur-sm z-[100] lg:hidden"
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              className="fixed left-0 top-0 bottom-0 w-72 bg-white z-[110] lg:hidden border-r border-slate-200/50 flex flex-col shadow-2xl"
            >
              <div className="p-4 flex flex-col h-full">
                <div className="flex items-center justify-end mb-4">
                  <button
                    onClick={() => setIsMobileMenuOpen(false)}
                    className="p-2 bg-white rounded-xl text-[#8E8E93] hover:text-[#1C1C1E] shadow-sm transition-all"
                  >
                    <X size={18} />
                  </button>
                </div>

                <nav className="flex-1 space-y-4 overflow-y-auto pr-2 scrollbar-hide">
                  {menuGroups.map((groupName) => {
                    const items = groupedMenu[groupName] || [];
                    const isExpanded = expandedGroup === groupName;
                    const isDashboard = groupName === "Dashboard";

                    if (isDashboard && items.length > 0) {
                      const item = items[0];
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={`mob-${item.id}`}
                          onClick={() => {
                            handleSetTab(item.id as TabType);
                            setIsMobileMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl transition-all relative mb-2 ${isActive ? "bg-[#FF1493] text-white" : "text-[#8E8E93] hover:text-[#FF1493]"}`}
                        >
                          <item.icon
                            size={16}
                            strokeWidth={isActive ? 2.5 : 2}
                            className={isActive ? "text-white" : "text-[#8E8E93]"}
                          />
                          <span className="text-[11px] font-bold uppercase tracking-wider">
                            {groupName}
                          </span>
                        </button>
                      );
                    }

                    return (
                      <div key={`mob-group-${groupName}`} className="space-y-1.5">
                        <button
                          onClick={() => setExpandedGroup(expandedGroup === groupName ? null : groupName)}
                          className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl transition-all ${isExpanded ? "bg-[#FF1493] text-white" : "text-[#8E8E93] hover:text-[#FF1493]"}`}
                        >
                          <div className="flex items-center gap-3">
                            <div className="w-5 h-5 flex items-center justify-center">
                              {groupName === "Operação" && <ShoppingBag size={16} />}
                              {groupName === "Produção" && <Box size={16} />}
                              {groupName === "Financeiro" && <DollarSign size={16} />}
                              {groupName === "Marketing" && <Megaphone size={16} />}
                              {groupName === "Sistema" && <Settings size={16} />}
                            </div>
                            <span className="text-[10px] font-black uppercase tracking-[0.15em]">{groupName}</span>
                          </div>
                          <ChevronDown 
                            size={14} 
                            className={`transition-transform duration-300 opacity-40 ${isExpanded ? "rotate-180" : ""}`} 
                          />
                        </button>

                        <AnimatePresence initial={false}>
                          {isExpanded && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              className="overflow-hidden"
                            >
                              <div className="pl-10 space-y-1 py-1.5">
                                {items.map((item) => {
                                  const isActive = activeTab === item.id;
                                  return (
                                    <button
                                      key={`mob-sub-${item.id}`}
                                      onClick={() => {
                                        handleSetTab(item.id as TabType);
                                        setIsMobileMenuOpen(false);
                                      }}
                                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all relative ${isActive ? "bg-gradient-to-b from-pink-400 to-pink-500 text-white font-bold shadow-md" : "text-[#8E8E93] hover:text-[#FF1493]"}`}
                                    >
                                      {isActive && (
                                        <div className="absolute left-1 w-1 h-1 bg-white rounded-full shadow-[0_0_8px_#FFF]" />
                                      )}
                                      <span className="text-[11px] tracking-wide">
                                        {item.label}
                                      </span>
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

                <div className="mt-auto pt-4 space-y-2">
                  <button
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      logout();
                      navigate("/");
                    }}
                    className="w-full flex items-center justify-center gap-3 py-2.5 rounded-xl text-[#8E8E93] bg-white hover:text-[#1C1C1E] hover:shadow-sm transition-all text-xs font-medium"
                  >
                    <LogOut size={14} /> Encerrar Sessão
                  </button>
                </div>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col h-screen overflow-hidden relative z-10 bg-slate-50 admin-main-stage">
        {/* Top Header Bar */}
        {activeTab === "dashboard" ? (
          <header className="h-12 bg-white border-b border-slate-200/80 px-4 lg:px-6 flex items-center justify-between z-40 flex-shrink-0 shadow-sm">
            {/* Lado Esquerdo - Mobile Menu Toggle */}
            <div className="flex items-center gap-4 lg:hidden">
              <button
                onClick={() => setIsMobileMenuOpen(true)}
                className="p-2 text-slate-400 hover:text-slate-900 transition-colors"
              >
                <LayoutDashboard size={20} />
              </button>
            </div>

            {/* CENTRAL - Quick Action Buttons */}
            <div className="hidden md:flex items-center gap-2 bg-slate-50 p-1 rounded-xl border border-slate-100">
              <button 
                onClick={() => handleSetTab("novo-pedido")}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white text-slate-700 rounded-lg text-[10px] font-black uppercase tracking-widest hover:text-pink-500 transition-all shadow-sm border border-slate-100 active:scale-95"
              >
                <ShoppingBag size={14} className="text-pink-500" /> Novo Pedido
              </button>
              <button 
                onClick={() => handleSetTab("novo-cliente")}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white text-slate-700 rounded-lg text-[10px] font-black uppercase tracking-widest hover:text-emerald-500 transition-all shadow-sm border border-slate-100 active:scale-95"
              >
                <User size={14} className="text-emerald-500" /> Novo Cliente
              </button>
              <button 
                onClick={() => handleSetTab("novo-insumo")}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white text-slate-700 rounded-lg text-[10px] font-black uppercase tracking-widest hover:text-amber-500 transition-all shadow-sm border border-slate-100 active:scale-95"
              >
                <Package size={14} className="text-amber-500" /> Novo Insumo
              </button>
              <button 
                onClick={() => handleSetTab("nova-compra")}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white text-slate-700 rounded-lg text-[10px] font-black uppercase tracking-widest hover:text-indigo-500 transition-all shadow-sm border border-slate-100 active:scale-95"
              >
                <ShoppingBag size={14} className="text-indigo-500" /> Nova Compra
              </button>
            </div>

            {/* Lado Direito - Ateliê Ativo & Notificações */}
            <div className="flex items-center gap-3">
              <GlobalSearch 
                orders={sales} 
                products={products} 
                customers={customers} 
                insumos={insumos} 
                onResultClick={(type, id) => {
                  if (type === 'Pedido') { setSelectedOrderId(id); handleSetTab('orders'); }
                  else if (type === 'Cliente') { setSelectedCustomerId(id); handleSetTab('clients'); }
                  else if (type === 'Produto') { handleSetTab('products'); }
                  else if (type === 'Insumo') { handleSetTab('inventory'); }
                  else if (type === 'Componente') { handleSetTab('componentes'); }
                }}
              />
              <div className="relative">
                <button
                  onClick={() => setIsSuggestionsModalOpen(true)}
                  className="w-10 h-10 rounded-xl bg-white border border-slate-100 shadow-sm flex items-center justify-center text-slate-400 hover:text-pink-500 hover:border-pink-200 transition-all relative group"
                >
                  <Bell size={18} />
                  {suggestions.filter((s) => !s.read).length > 0 && (
                    <span className="absolute top-2.5 right-2.5 w-2 h-2 bg-pink-500 rounded-full border-2 border-white shadow-[0_0_8px_rgba(236,72,153,0.5)]" />
                  )}
                </button>
              </div>
            </div>
          </header>
        ) : (
          /* Mobile-only tiny menu when header is hidden to prevent getting stuck */
          <div className="lg:hidden h-12 px-4 flex items-center justify-between bg-white border-b border-slate-200 z-50 flex-shrink-0">
            <button
              onClick={() => setIsMobileMenuOpen(true)}
              className="p-2 text-[#8E8E93] hover:text-[#1C1C1E] transition-colors"
            >
              <LayoutDashboard size={18} />
            </button>
            <span className="text-[9px] font-black font-mono tracking-widest text-[#1C1C1E] uppercase">
              {activeTab}
            </span>
          </div>
        )}

        {/* Content Tabs Container */}
        <div ref={scrollContainerRef} className="flex-1 min-h-0 overflow-y-auto w-full max-w-[1600px] mx-auto px-2 sm:px-3 lg:px-4 py-2 lg:py-3 scrollbar-hide scroll-smooth">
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
                  fallback={
                    <div className="h-full flex flex-col items-center justify-center p-10 text-center animate-in fade-in">
                      <div className="w-16 h-16 bg-white border border-[#E5E5EA] rounded-2xl flex items-center justify-center text-[#FF3B30] mb-6 shadow-sm">
                        <X size={24} />
                      </div>
                      <h3 className="text-sm font-medium text-[#1C1C1E] mb-2">
                        Falha ao carregar o módulo
                      </h3>
                      <p className="text-xs text-[#8E8E93] max-w-xs mb-8">
                        Ocorreu um erro interno. Por favor, recarregue a página para continuar.
                      </p>
                      <button
                        onClick={() => window.location.reload()}
                        className="px-6 py-2.5 bg-white border border-[#E5E5EA] hover:border-[#1C1C1E] text-[#1C1C1E] rounded-xl text-xs font-medium shadow-sm transition-all"
                      >
                        Recarregar Dashboard
                      </button>
                    </div>
                  }
                >
                  {activeTab === "dashboard" && (
                    <DashboardTab
                      orders={sales}
                      products={products}
                      customers={customers}
                      onAction={(action: any) => {
                        if (action === "new_order") handleSetTab("novo-pedido");
                        else if (action === "orders") handleSetTab("orders");
                        else if (action === "new_client") handleSetTab("novo-cliente");
                        else if (action === "clients") handleSetTab("clients");
                        else if (action === "new_insumo") handleSetTab("novo-insumo");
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
                        setPrintQueue((prev) => prev.slice(1));
                      }}
                    />
                  )}
                  {activeTab === "orders" && (
                    <OrdersTab
                      orders={sales}
                      products={products}
                      insumos={insumos}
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
                        if (status === 'production') {
                           const order = sales.find(o => o.id === id);
                           if (order && user) {
                               for (const item of order.items) {
                                   const product = products.find(p => p.id === item.productId || p.id === item.id);
                                   if (product) {
                                       await startProductProduction(id, product, user.uid);
                                   }
                               }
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
                            if (shouldAutoPrintOrder(createdTestOrder, "admin")) {
                              enqueuePrintJob(createdTestOrder, true);
                            }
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
                          const orderCode = await saveSale(data);
                          playSuccessSound();
                          if (orderCode) {
                            const fetchedOrder = await getOrderByCode(orderCode);
                            const createdOrder = fetchedOrder || ({
                              ...data,
                              id: orderCode,
                              code: orderCode,
                            } as Order);
                            if (shouldAutoPrintOrder(createdOrder, "admin")) {
                              enqueuePrintJob(createdOrder, true);
                            }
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
                    />
                  )}
                  {activeTab === "purchases" && (
                    <PurchasesTab 
                      orders={sales} 
                      onNavigateNewInsumo={() => handleSetTab("novo-insumo")}
                      onNavigateNewPurchase={() => handleSetTab("nova-compra")}
                    />
                  )}
                  {activeTab === "novo-pedido" && (
                    <OrderWizardModal
                      isPage={true}
                      products={products}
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
                          if (shouldAutoPrintOrder(createdTestOrder, "admin")) {
                            enqueuePrintJob(createdTestOrder, true);
                          }
                          handleSetTab("orders");
                          return payload.orderId;
                        }
                        const orderCode = await saveSale(data);
                        playSuccessSound();
                        if (orderCode) {
                          const fetchedOrder = await getOrderByCode(orderCode);
                          const createdOrder = fetchedOrder || ({
                            ...data,
                            id: orderCode,
                            code: orderCode,
                          } as Order);
                          if (shouldAutoPrintOrder(createdOrder, "admin")) {
                            enqueuePrintJob(createdOrder, true);
                          }
                        }
                        handleSetTab("orders");
                        return orderCode;
                      }}
                    />
                  )}
                  {activeTab === "novo-cliente" && (
                    <CustomerFormPage
                      onClose={() => handleSetTab("clients")}
                    />
                  )}
                  {activeTab === "novo-insumo" && (
                    <InsumoFormModal
                      isPage={true}
                      editing={null}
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
                      onOpenOrder={handleOpenOrderDetails}
                      onViewProductionPlan={() => handleSetTab("inventory")}
                    />
                  )}
                  {activeTab === "products" && (
                    <ProductsTab
                      products={products}
                      insumos={insumos}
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
                    <AddonsTab />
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
                    <IntegrationsTab />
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

        {/* Suggestions Modal Overlay */}
        <AnimatePresence>
          {isSuggestionsModalOpen && (
            <div className="fixed inset-0 z-[200] flex items-center justify-end p-0 sm:p-4">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setIsSuggestionsModalOpen(false)}
                className="absolute inset-0 bg-black/20 backdrop-blur-sm"
              />
              <motion.div
                initial={{ opacity: 0, x: 100 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 100 }}
                transition={{ type: "spring", damping: 25, stiffness: 200 }}
                className="relative w-full max-w-md bg-slate-50 h-full sm:rounded-l-3xl border-l border-slate-200/80 shadow-2xl flex flex-col overflow-hidden"
              >
                <div className="p-6 border-b border-slate-200 bg-white space-y-6">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-white text-[#1C1C1E] flex items-center justify-center border border-[#E5E5EA] shadow-sm relative">
                         <div className="absolute top-1 right-1 w-1.5 h-1.5 bg-[#007AFF] rounded-full" />
                         <Bell size={16} />
                      </div>
                      <div>
                        <h2 className="text-sm font-medium text-[#1C1C1E]">
                          Notificações
                        </h2>
                        <p className="text-[10px] text-[#8E8E93] uppercase tracking-wider font-medium mt-0.5">
                          Sistema & Interações
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsSuggestionsModalOpen(false)}
                      className="p-2.5 bg-white hover:bg-[#F5F5F7] border border-[#E5E5EA] rounded-xl text-[#8E8E93] hover:text-[#1C1C1E] transition-all cursor-pointer outline-none shadow-sm"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  {/* Tab menu */}
                  <div className="flex p-1 bg-[#F5F5F7] rounded-xl border border-[#E5E5EA] relative">
                    <button
                      type="button"
                      onClick={() => setActiveNotificationTab('suggestions')}
                      className={`flex-1 py-2 text-xs font-medium rounded-lg transition-all cursor-pointer outline-none relative z-10 ${
                        activeNotificationTab === 'suggestions'
                          ? 'text-[#1C1C1E]'
                          : 'text-[#8E8E93] hover:text-[#1C1C1E]'
                      }`}
                    >
                      Alertas ({suggestions.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveNotificationTab('feedbacks')}
                      className={`flex-1 py-2 text-xs font-medium rounded-lg transition-all cursor-pointer outline-none relative z-10 ${
                        activeNotificationTab === 'feedbacks'
                          ? 'text-[#1C1C1E]'
                          : 'text-[#8E8E93] hover:text-[#1C1C1E]'
                      }`}
                    >
                      Mensagens ({feedbacks.length})
                    </button>
                    <motion.div
                       layoutId="notificationTabIndicator"
                       className="absolute top-1 bottom-1 w-[calc(50%-4px)] bg-white rounded-lg shadow-sm border border-[#E5E5EA]"
                       animate={{ left: activeNotificationTab === 'suggestions' ? 4 : 'calc(50% + 0px)' }}
                       transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                    />
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-6 space-y-3 scrollbar-hide">
                  {activeNotificationTab === 'suggestions' ? (
                    <>
                      {suggestions.length === 0 && (
                        <div className="h-full flex flex-col items-center justify-center text-center p-10">
                          <Box size={32} className="text-[#D1D1D6] mb-4" />
                          <p className="text-xs font-medium text-[#8E8E93]">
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
                        .map((s, idx) => (
                          <motion.div
                            key={s.id}
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: idx * 0.05 }}
                            onClick={() => {
                              if (!s.read) markSuggestionAsRead(s.id);
                            }}
                            className={`p-5 rounded-2xl border transition-all cursor-pointer relative overflow-hidden group ${s.read ? "bg-transparent border-[#E5E5EA] opacity-60" : "bg-white border-[#E5E5EA] shadow-sm"}`}
                          >
                            <div className="flex justify-between items-center mb-3">
                              <span
                                className={`text-[10px] font-medium px-2 py-0.5 rounded-md ${s.read ? "bg-[#E5E5EA] text-[#8E8E93]" : "bg-[#007AFF]/10 text-[#007AFF] border border-[#007AFF]/20"}`}
                              >
                                {s.companyId}
                              </span>
                              <span className="text-[10px] font-medium text-[#8E8E93]">
                                {s.createdAt?.toDate
                                  ? s.createdAt.toDate().toLocaleDateString()
                                  : "Recente"}
                              </span>
                            </div>
                            <p className="text-xs font-medium text-[#1C1C1E] leading-relaxed whitespace-pre-wrap">
                              {s.message}
                            </p>
                            {!s.read && (
                              <div className="mt-3 flex items-center gap-2">
                                <div className="w-1.5 h-1.5 rounded-full bg-[#007AFF] shadow-[0_0_8px_#007AFF]" />
                                <span className="text-[10px] font-medium text-[#007AFF]">
                                  Novo Evento
                                </span>
                              </div>
                            )}
                          </motion.div>
                        ))}
                    </>
                  ) : (
                    <>
                      {feedbacks.length === 0 && (
                        <div className="h-full flex flex-col items-center justify-center text-center p-10">
                          <Heart size={32} className="text-[#D1D1D6] mb-4" />
                          <p className="text-xs font-medium text-[#8E8E93]">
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
                        .map((fb, idx) => (
                          <motion.div
                            key={fb.id}
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: idx * 0.05 }}
                            className="p-5 rounded-2xl border border-[#E5E5EA] bg-white shadow-sm transition-all"
                          >
                            <div className="flex justify-between items-center mb-2">
                              <span className="text-xs font-medium text-[#1C1C1E]">
                                {fb.name}
                              </span>
                              <span className="text-[10px] font-medium text-[#8E8E93]">
                                {fb.createdAt?.toDate
                                  ? fb.createdAt.toDate().toLocaleDateString()
                                  : "Recente"}
                              </span>
                            </div>
                            
                            <div className="flex gap-1 mb-3 text-[#FF9500]">
                              {Array.from({ length: fb.stars || 5 }).map((_, i) => (
                                <Star key={i} size={12} fill="currentColor" stroke="none" />
                              ))}
                            </div>

                            <p className="text-xs text-[#8E8E93] leading-relaxed">
                              "{fb.text}"
                            </p>
                          </motion.div>
                        ))}
                    </>
                  )}
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
};
