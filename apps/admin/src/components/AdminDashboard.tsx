import React, { useState, useEffect } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "motion/react";
import { Product, CompanyId, Order, Componente, Insumo, Customer, AuditLog, Equipment } from "@lapallyra/contracts";
import { checkIsAdminDomain } from "../lib/utils";
import { formatOrderDateBR } from "@lapallyra/domain-rules";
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
import { resolveGlobalLaborRatePerMinute } from "@lapallyra/domain-rules";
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
  Sun,
  Moon,
} from "lucide-react";
import { playSuccessSound } from "../utils/audio";
import { useAuth } from "./AuthProvider";
import { canAccessAdminTab, type StaffRole } from "@lapallyra/contracts";

import { lazyWithRetry } from "../lib/lazyWithRetry";

// Modular Tabs (on-demand lazy chunks to split ERP bundle cleanly)
const DashboardTab = lazyWithRetry(() => import("./Admin/DashboardTab").then((m) => ({ default: m.DashboardTab })));
const OrdersTab = lazyWithRetry(() => import("./Admin/OrdersTab").then((m) => ({ default: m.OrdersTab })));
const InventoryTab = lazyWithRetry(() => import("./Admin/InventoryTab").then((m) => ({ default: m.InventoryTab })));
const ProductsTab = lazyWithRetry(() => import("./Admin/ProductsTab").then((m) => ({ default: m.ProductsTab })));
const KitsTab = lazyWithRetry(() => import("./Admin/KitsTab").then((m) => ({ default: m.KitsTab })));
const ClientsTab = lazyWithRetry(() => import("./Admin/ClientsTab").then((m) => ({ default: m.ClientsTab })));
const FinanceTab = lazyWithRetry(() => import("./Admin/FinanceTab").then((m) => ({ default: m.FinanceTab })));
const ReportsTab = lazyWithRetry(() => import("./Admin/ReportsTab").then((m) => ({ default: m.ReportsTab })));
const SettingsTab = lazyWithRetry(() => import("./Admin/SettingsTab").then((m) => ({ default: m.SettingsTab })));
const GiftListsTab = lazyWithRetry(() => import("./Admin/GiftListsTab").then((m) => ({ default: m.GiftListsTab })));
const CommemorativeDatesTab = lazyWithRetry(() => import("./Admin/CommemorativeDatesTab").then((m) => ({ default: m.CommemorativeDatesTab })));
const PromotionalCampaignsTab = lazyWithRetry(() => import("./Admin/PromotionalCampaignsTab").then((m) => ({ default: m.PromotionalCampaignsTab })));
const AddonsTab = lazyWithRetry(() => import("./Admin/AddonsTab").then((m) => ({ default: m.AddonsTab })));
const PrizesTab = lazyWithRetry(() => import("./Admin/PrizesTab").then((m) => ({ default: m.PrizesTab })));
const FeedbacksTab = lazyWithRetry(() => import("./Admin/FeedbacksTab").then((m) => ({ default: m.FeedbacksTab })));
const FunnelLogsTab = lazyWithRetry(() => import("./Admin/FunnelLogsTab").then((m) => ({ default: m.FunnelLogsTab })));
const AuditoriaTab = lazyWithRetry(() => import("./Admin/AuditoriaTab").then((m) => ({ default: m.AuditoriaTab })));
const AuditTimelineTab = lazyWithRetry(() => import("./Admin/AuditTimelineTab").then((m) => ({ default: m.AuditTimelineTab })));
const CollectionsTab = lazyWithRetry(() => import("./Admin/CollectionsTab").then((m) => ({ default: m.CollectionsTab })));
const MediaCenterTab = lazyWithRetry(() => import("./Admin/MediaCenterTab").then((m) => ({ default: m.MediaCenterTab })));
const CampaignsTab = lazyWithRetry(() => import("./Admin/CampaignsTab").then((m) => ({ default: m.CampaignsTab })));
const CouponsTab = lazyWithRetry(() => import("./Admin/CouponsTab").then((m) => ({ default: m.CouponsTab })));
const TrackableLinksTab = lazyWithRetry(() => import("./Admin/TrackableLinksTab").then((m) => ({ default: m.TrackableLinksTab })));
const IntegrationsTab = lazyWithRetry(() => import("./Admin/IntegrationsTab").then((m) => ({ default: m.IntegrationsTab })));
const NotificationsTab = lazyWithRetry(() => import("./Admin/NotificationsTab").then((m) => ({ default: m.NotificationsTab })));
const ComponentsTab = lazyWithRetry(() => import("./Admin/ComponentsTab").then((m) => ({ default: m.ComponentsTab })));
const PurchasesTab = lazyWithRetry(() => import("./Admin/PurchasesTab").then((m) => ({ default: m.PurchasesTab })));
const OperationalEfficiencyTab = lazyWithRetry(() => import("./Admin/OperationalEfficiencyTab").then((m) => ({ default: m.OperationalEfficiencyTab })));
const OrderControlCenterTab = lazyWithRetry(() => import("./Admin/OrderControlCenterTab").then((m) => ({ default: m.OrderControlCenterTab })));
const DeliveriesTab = lazyWithRetry(() => import("./Admin/DeliveriesTab").then((m) => ({ default: m.DeliveriesTab })));
const UsersTab = lazyWithRetry(() => import("./Admin/UsersTab").then((m) => ({ default: m.UsersTab })));
const BackupTab = lazyWithRetry(() => import("./Admin/BackupTab").then((m) => ({ default: m.BackupTab })));
const MigrationTab = lazyWithRetry(() => import("./Admin/MigrationTab").then((m) => ({ default: m.MigrationTab })));

import { GlobalSearch } from "./Admin/GlobalSearch";
import { AdminNotificationPortal } from "./AdminNotificationPortal";
import { Sidebar } from "./Admin/Sidebar";
import { useAdminOrchestrator } from "./AdminOrchestratorSystem";
const OrderReceiptModal = lazyWithRetry(() => import("./Admin/OrderReceiptModal").then((m) => ({ default: m.OrderReceiptModal })));
const OrderWizardModal = lazyWithRetry(() => import("./Admin/OrderWizardModal").then((m) => ({ default: m.OrderWizardModal })));
import type { PostSaveShareOrderSummary } from "./Admin/OrderPostSaveShareModal";
const OrderPostSaveShareModal = lazyWithRetry(() =>
  import("./Admin/OrderPostSaveShareModal").then((m) => ({ default: m.OrderPostSaveShareModal }))
);
const CustomerFormPage = lazyWithRetry(() => import("./Admin/CustomerFormPage").then((m) => ({ default: m.CustomerFormPage })));
const InsumoFormModal = lazyWithRetry(() => import("./Admin/InsumoFormModal").then((m) => ({ default: m.InsumoFormModal })));
const PurchaseOrderForm = lazyWithRetry(() => import("./Admin/PurchaseOrderForm").then((m) => ({ default: m.PurchaseOrderForm })));
import { AdminFormFocusProvider } from "./Admin/AdminFormPageShell";
import { safeFormatISO } from "@lapallyra/domain-rules";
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
import { useAdminOffline } from "../hooks/useAdminOffline";
import { AdminOfflineIndicator } from "./Admin/AdminOfflineIndicator";
import { AdminOfflineModal } from "./Admin/AdminOfflineModal";
import { registerAdminOfflineServiceWorker } from "../utils/adminSwRegister";
import { useAdminPwa } from "../hooks/useAdminPwa";
import {
  AdminInstallButton,
  AdminInstallModal,
  AdminStandaloneSplash,
} from "./Admin/AdminInstallModal";
import { useAdminTheme } from "./Admin/ui/AdminThemeContext";
import { AdminDrawer } from "./Admin/ui/AdminDrawer";
import { calculateOrderPriority } from "@lapallyra/domain-rules";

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
  const { user, firebaseUser, isAdmin, isStaff, role, loading, logout, adminToken } = useAuth();
  const { theme, setTheme } = useAdminTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const orchestrator = useAdminOrchestrator();
  const isAdminDomain = checkIsAdminDomain();
  const [isOfflineModalOpen, setIsOfflineModalOpen] = useState(false);
  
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

  useEffect(() => {
    if (!isStaff || !role || isAdmin || role === "ADMINISTRADOR") return;
    if (!canAccessAdminTab(role as StaffRole, activeTab)) {
      setActiveTab("dashboard");
      const fullPath = isAdminDomain ? "/" : "/admin";
      navigate(fullPath, { replace: true });
    }
  }, [isStaff, isAdmin, role, activeTab, isAdminDomain, navigate]);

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
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("admin_sidebar_collapsed");
      if (saved === "true") return true;
      if (saved === "false") return false;
    } catch {
      // ignora erro de leitura
    }
    return true;
  });
  const [expandedGroup, setExpandedGroup] = useState<string | null>(() => {
    return localStorage.getItem("admin_sidebar_expanded") || "Operação";
  });

  useEffect(() => {
    try {
      localStorage.setItem("admin_sidebar_collapsed", String(isSidebarCollapsed));
    } catch {
      // ignora erro de gravação
    }
  }, [isSidebarCollapsed]);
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

  useEffect(() => {
    if (!isStaff || !firebaseUser) return;

    const handleEditOrder = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail) {
        setSelectedOrderId(customEvent.detail);
        handleSetTab("orders");
      }
    };

    window.addEventListener('edit-order', handleEditOrder);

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
  }, [isStaff, firebaseUser]);

  const adminPwa = useAdminPwa();

  // Register admin-scoped offline Service Worker (never affects public site or checkout)
  useEffect(() => {
    registerAdminOfflineServiceWorker();
  }, []);

  const adminOffline = useAdminOffline({
    userId: firebaseUser?.uid || user?.uid || null,
    userEmail: firebaseUser?.email || user?.email || null,
    displayName: firebaseUser?.displayName || user?.displayName || "Administrador",
    role: role || "ADMINISTRADOR",
    isAdmin: isStaff,
    adminToken,
    clients: customers,
    products,
    orders: sales,
    insumos,
  });

  // Lazy secondary listeners (loaded only when respective tabs/modals are accessed)
  useEffect(() => {
    if (!isStaff || !firebaseUser) return;
    if (!secondaryLoadedTabs.insumos) return;
    const unsubInsumos = subscribeToInsumos((data) => setInsumos(data as any));
    const unsubEquipments = subscribeToEquipments(setEquipments);
    return () => {
      unsubInsumos();
      unsubEquipments();
    };
  }, [isStaff, firebaseUser, secondaryLoadedTabs.insumos]);

  useEffect(() => {
    if (!isStaff || !firebaseUser) return;
    if (!secondaryLoadedTabs.suggestions) return;
    return subscribeToSuggestions(setSuggestions);
  }, [isStaff, firebaseUser, secondaryLoadedTabs.suggestions]);

  useEffect(() => {
    if (!isStaff || !firebaseUser) return;
    if (!secondaryLoadedTabs.feedbacks) return;
    return subscribeToFeedbacks(setFeedbacks);
  }, [isStaff, firebaseUser, secondaryLoadedTabs.feedbacks]);

  useEffect(() => {
    if (!isStaff || !firebaseUser) return;
    if (!secondaryLoadedTabs.funnel) return;
    return subscribeToCheckoutEvents(setCheckoutEvents);
  }, [isStaff, firebaseUser, secondaryLoadedTabs.funnel]);

  useEffect(() => {
    if (!isStaff || !firebaseUser) return;
    if (!secondaryLoadedTabs.audit) return;
    return subscribeToAuditLogs(setAuditLogs);
  }, [isStaff, firebaseUser, secondaryLoadedTabs.audit]);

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

  const adminBrandLogo =
    (typeof settings?.store_isotipo === "string" && settings.store_isotipo) ||
    (typeof settings?.store_logo === "string" && settings.store_logo) ||
    undefined;

  if (loading) {
    if (adminPwa.isStandalone) {
      return <AdminStandaloneSplash logoUrl={adminBrandLogo} />;
    }
    return (
      <div
        data-admin-theme={theme}
        className="min-h-[100dvh] flex flex-col items-center justify-center p-8 admin-wrapper"
      >
        <TabLoader />
      </div>
    );
  }

  if (!isStaff) {
    return (
      <div
        data-admin-theme={theme}
        className="min-h-screen flex flex-col items-center justify-center p-6 text-center admin-login-wrapper"
      >
        <div className="admin-glass-surface admin-glass-tint-gold admin-glow-bottom-medium max-w-md w-full rounded-[16px] p-8 flex flex-col items-center">
          <div className="admin-icon-orb w-14 h-14 rounded-[14px] flex items-center justify-center mb-5 text-[#D4AF37]">
            <Shield size={26} strokeWidth={1.6} />
          </div>
          <h1 className="whitespace-nowrap text-[24px] font-semibold admin-heading-color mb-2">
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

  const menuItems = allMenuItems.filter((item) => {
    if (isAdmin || role === "ADMINISTRADOR") return true;
    return canAccessAdminTab(role as StaffRole, item.id);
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
  const terminalOrderStatuses = new Set(["delivered", "cancelled", "finalized"]);
  const urgentOrdersCount = sales.reduce((count, order) => {
    if (!order || terminalOrderStatuses.has(order.status)) return count;
    const result = calculateOrderPriority(order);
    return result.isDelayed || result.priority === "URGENTE" ? count + 1 : count;
  }, 0);
  const sidebarUrgentCounts: Record<string, number> = {
    ...(urgentOrdersCount > 0 ? { orders: urgentOrdersCount } : {}),
    ...(unreadSuggestionsCount > 0 ? { notifications: unreadSuggestionsCount } : {}),
    ...(urgentOrdersCount + unreadSuggestionsCount > 0
      ? { dashboard: urgentOrdersCount + unreadSuggestionsCount }
      : {}),
  };

  return (
    <AdminFormFocusProvider value={formFocusContextValue}>
    <div
      data-admin-theme={theme}
      className="h-[100dvh] flex font-sans overflow-hidden relative selection:bg-[#D4AF37]/25 admin-wrapper"
    >
      <AdminNotificationPortal />

      {!isFormFocusMode && (
        <Sidebar
          isCollapsed={isSidebarCollapsed}
          toggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
          activeTab={activeTab}
          setActiveTab={handleSetTab}
          menuGroups={menuGroups}
          groupedMenu={groupedMenu}
          urgentCounts={sidebarUrgentCounts}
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
                          className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-[10px] transition-all cursor-pointer mb-0.5 ${
                            isActive ? "admin-nav-active" : "admin-nav-item"
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <item.icon
                              size={16}
                              strokeWidth={1.6}
                              className={isActive ? "text-[#D4AF37]" : "admin-text-muted"}
                            />
                            <span className="text-[13px]">{item.label}</span>
                          </span>
                          {(sidebarUrgentCounts[item.id] || 0) > 0 && (
                            <span className="admin-neon-urgent-badge min-w-[20px] h-[18px] px-1.5 rounded-full text-[10px] font-semibold inline-flex items-center justify-center tabular-nums">
                              {sidebarUrgentCounts[item.id] > 99 ? "99+" : sidebarUrgentCounts[item.id]}
                            </span>
                          )}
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

                <div className="mt-3 pt-3 border-t border-[var(--admin-glass-border)] shrink-0 space-y-2 pb-[env(safe-area-inset-bottom)]">
                  <div
                    role="group"
                    aria-label="Tema do painel administrativo"
                    className="admin-theme-switch flex items-center gap-1 p-1 rounded-[10px]"
                  >
                    <button
                      type="button"
                      onClick={() => setTheme("clean")}
                      aria-label="Tema claro"
                      aria-pressed={theme === "clean"}
                      title="Tema claro"
                      className={`admin-btn-compact admin-theme-btn flex-1 h-[34px] rounded-[8px] flex items-center justify-center cursor-pointer ${
                        theme === "clean" ? "admin-theme-btn-active" : ""
                      }`}
                    >
                      <Sun size={16} strokeWidth={1.85} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setTheme("dark")}
                      aria-label="Tema escuro"
                      aria-pressed={theme === "dark"}
                      title="Tema escuro"
                      className={`admin-btn-compact admin-theme-btn flex-1 h-[34px] rounded-[8px] flex items-center justify-center cursor-pointer ${
                        theme === "dark" ? "admin-theme-btn-active" : ""
                      }`}
                    >
                      <Moon size={16} strokeWidth={1.85} />
                    </button>
                  </div>
                  {!adminPwa.isStandalone && (
                    <AdminInstallButton
                      visible={!adminPwa.isInstalled}
                      compact
                      className="w-full min-h-[42px]"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        adminPwa.openInstallModal();
                      }}
                    />
                  )}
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
      <main className="flex-1 flex flex-col h-[100dvh] min-w-0 overflow-hidden relative z-10 admin-main-stage">
        {/* Compact Top Bar aligned with main content usable-area margins */}
        <header className="admin-main-padding admin-topbar-glass h-13 flex items-center justify-between gap-3 z-40 flex-shrink-0">
          {/* Left: Mobile drawer button + Active Module Title */}
          <div className="flex items-center gap-2.5 min-w-0">
            {!isFormFocusMode && (
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(true)}
                aria-label="Abrir menu lateral"
                className="admin-btn-compact lg:hidden w-9 h-9 rounded-[10px] flex items-center justify-center admin-heading-color shrink-0 cursor-pointer"
              >
                <Menu size={16} strokeWidth={1.6} />
              </button>
            )}

            {activeTab !== "dashboard" && (
              <span className="text-[16px] font-semibold admin-heading-color whitespace-nowrap truncate">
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

            <AdminInstallButton
              visible={!adminPwa.isStandalone && !adminPwa.isInstalled}
              onClick={adminPwa.openInstallModal}
            />

            <AdminOfflineIndicator
              visualState={adminOffline.visualState}
              pendingCount={adminOffline.pendingCount}
              conflictCount={adminOffline.conflictCount}
              onClick={() => setIsOfflineModalOpen(true)}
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

        {adminPwa.isInstallModalOpen && (
          <AdminInstallModal
            platform={adminPwa.platform}
            canPromptNativeInstall={adminPwa.canPromptNativeInstall}
            isStandalone={adminPwa.isStandalone}
            logoUrl={adminBrandLogo}
            onTriggerNativeInstall={adminPwa.triggerNativeInstall}
            onClose={adminPwa.closeInstallModal}
          />
        )}

        {isOfflineModalOpen && (
          <AdminOfflineModal
            onClose={() => setIsOfflineModalOpen(false)}
            isOnline={adminOffline.isOnline}
            visualState={adminOffline.visualState}
            isUnlocked={adminOffline.isUnlocked}
            isSyncing={adminOffline.isSyncing}
            sessionExpired={adminOffline.sessionExpired}
            lastSyncError={adminOffline.lastSyncError}
            grant={adminOffline.grant}
            cachedClients={adminOffline.cachedClients}
            cachedProducts={adminOffline.cachedProducts}
            cachedOrders={adminOffline.cachedOrders}
            cachedInsumos={adminOffline.cachedInsumos}
            drafts={adminOffline.drafts}
            queueItems={adminOffline.queueItems}
            onSyncNow={adminOffline.syncNow}
            onCreateDraft={adminOffline.createOfflineOrderDraft}
            onUpdateDraft={adminOffline.updateOfflineOrderDraft}
            onToggleChecklist={adminOffline.enqueueChecklistProgress}
            onResolveDiscard={adminOffline.resolveConflictDiscard}
            onResolveRetryForce={adminOffline.resolveConflictRetryForce}
            onSetupPin={adminOffline.setupPin}
            onUnlockPin={adminOffline.unlockWithPin}
            onLockNow={adminOffline.lockNow}
            onPurgeVault={adminOffline.purgeVault}
            onExportVaultTransfer={adminOffline.exportVaultTransfer}
            onImportVaultTransfer={adminOffline.importVaultTransfer}
          />
        )}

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

        {/* Suggestions & Notifications Standardized AdminDrawer */}
        <AdminDrawer
          open={isSuggestionsModalOpen}
          onClose={() => setIsSuggestionsModalOpen(false)}
          title="Notificações"
          subtitle="Sistema e interações recentes"
          icon={<Bell size={19} strokeWidth={1.8} className="text-[#D4AF37]" />}
          statusColor={unreadSuggestionsCount > 0 ? "#F43F5E" : "#D4AF37"}
          neonIntensity={unreadSuggestionsCount > 0 ? "intense" : "medium"}
          maxWidthClassName="lg:max-w-[820px]"
          summaryWidthClassName="lg:w-[250px]"
          zIndexClassName="z-[200]"
          ariaLabel="Central de notificações"
          badges={
            unreadSuggestionsCount > 0 ? (
              <span className="admin-neon-urgent-badge px-2 h-[22px] rounded-full text-[11px] font-semibold inline-flex items-center tabular-nums">
                {unreadSuggestionsCount} não lido(s)
              </span>
            ) : undefined
          }
          summaryColumn={
            <div className="space-y-3">
              <div className="admin-glass-surface rounded-[12px] p-3 space-y-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide admin-text-muted">
                  Resumo ao vivo
                </span>
                <div className="flex items-center justify-between text-[13px]">
                  <span className="admin-text-secondary">Alertas totais</span>
                  <span className="font-semibold admin-heading-color tabular-nums">{suggestions.length}</span>
                </div>
                <div className="flex items-center justify-between text-[13px]">
                  <span className="admin-text-secondary">Não lidos</span>
                  <span className="font-semibold admin-heading-color tabular-nums">{unreadSuggestionsCount}</span>
                </div>
                <div className="flex items-center justify-between text-[13px]">
                  <span className="admin-text-secondary">Mensagens</span>
                  <span className="font-semibold admin-heading-color tabular-nums">{feedbacks.length}</span>
                </div>
              </div>

              <div className="admin-tabs-rail flex lg:flex-col p-1 rounded-[10px] gap-1">
                <button
                  type="button"
                  onClick={() => setActiveNotificationTab("suggestions")}
                  className={`admin-btn-compact flex-1 h-[38px] px-3 text-[13px] font-medium rounded-[8px] transition-all cursor-pointer text-left flex items-center justify-between ${
                    activeNotificationTab === "suggestions"
                      ? "admin-tab-item-active"
                      : "admin-tab-item-idle"
                  }`}
                >
                  <span>Alertas</span>
                  <span className="tabular-nums text-[12px] opacity-80">{suggestions.length}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveNotificationTab("feedbacks")}
                  className={`admin-btn-compact flex-1 h-[38px] px-3 text-[13px] font-medium rounded-[8px] transition-all cursor-pointer text-left flex items-center justify-between ${
                    activeNotificationTab === "feedbacks"
                      ? "admin-tab-item-active"
                      : "admin-tab-item-idle"
                  }`}
                >
                  <span>Mensagens</span>
                  <span className="tabular-nums text-[12px] opacity-80">{feedbacks.length}</span>
                </button>
              </div>
            </div>
          }
        >
          {activeNotificationTab === "suggestions" ? (
            <div className="space-y-2.5">
              {suggestions.length === 0 && (
                <div className="py-12 flex flex-col items-center justify-center text-center gap-2.5">
                  <div className="admin-icon-orb w-10 h-10 rounded-[12px] inline-flex items-center justify-center admin-text-muted shrink-0">
                    <Box size={20} strokeWidth={1.75} />
                  </div>
                  <p className="text-[13px] font-medium admin-text-muted">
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
                    className={`p-3 sm:p-3.5 rounded-[12px] transition-all cursor-pointer ${
                      s.read
                        ? "admin-glass-surface opacity-70"
                        : "admin-glass-surface admin-glass-tint-urgent admin-glow-side-intense"
                    }`}
                  >
                    <div className="flex justify-between items-center mb-1.5 text-[12px] admin-text-muted">
                      <span className="font-medium admin-heading-color">
                        Madrinha dos Personalizados
                      </span>
                      <span className="tabular-nums">
                        {formatOrderDateBR(s.createdAt) || "Recente"}
                      </span>
                    </div>
                    <p className="text-[13px] admin-text-primary leading-relaxed whitespace-pre-wrap">
                      {s.message}
                    </p>
                    {!s.read && (
                      <p className="mt-1.5 text-[12px] font-medium text-rose-500">
                        Novo evento · clique para marcar como lido
                      </p>
                    )}
                  </div>
                ))}
            </div>
          ) : (
            <div className="space-y-2.5">
              {feedbacks.length === 0 && (
                <div className="py-12 flex flex-col items-center justify-center text-center gap-2.5">
                  <div className="admin-icon-orb w-10 h-10 rounded-[12px] inline-flex items-center justify-center admin-text-muted shrink-0">
                    <Heart size={20} strokeWidth={1.75} />
                  </div>
                  <p className="text-[13px] font-medium admin-text-muted">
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
                    className="admin-glass-surface admin-glow-bottom-medium p-3 sm:p-3.5 rounded-[12px]"
                  >
                    <div className="flex justify-between items-center mb-1.5">
                      <span className="text-[13px] font-semibold admin-heading-color">
                        {fb.name}
                      </span>
                      <span className="text-[12px] admin-text-muted tabular-nums">
                        {formatOrderDateBR(fb.createdAt) || "Recente"}
                      </span>
                    </div>

                    <div className="flex gap-1 mb-2 text-[#D4AF37]">
                      {Array.from({ length: fb.stars || 5 }).map((_, i) => (
                        <Star key={i} size={13} fill="currentColor" stroke="none" />
                      ))}
                    </div>

                    <p className="text-[13px] admin-text-secondary leading-relaxed">
                      "{fb.text}"
                    </p>
                  </div>
                ))}
            </div>
          )}
        </AdminDrawer>
        <React.Suspense fallback={null}>
          <OrderPostSaveShareModal
            order={postSaveShareOrder}
            onClose={() => setPostSaveShareOrder(null)}
            onOpenOrderDetails={(orderId) => handleSetTab("orders", { orderId })}
          />
        </React.Suspense>
      </main>
    </div>
    </AdminFormFocusProvider>
  );
};
