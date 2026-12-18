import React, { useState, useMemo, useEffect } from "react";
import {
  ShoppingBag,
  Calendar,
  CheckCircle2,
  Check,
  ChevronRight,
  Plus,
  Trash2,
  Zap,
  Target,
} from "lucide-react";
import { AdminFormPageShell } from "./AdminFormPageShell";
import {
  format,
  subDays,
  startOfMonth,
  endOfMonth,
  isWithinInterval,
  addDays,
  isAfter,
  isBefore,
} from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  Order,
  Product,
  Customer,
  CompanyId,
  Campaign,
} from "../../types";
import { formatCurrency } from "../../lib/currencyUtils";
import { db, auth } from "../../lib/firebase";
import {
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  deleteDoc,
  doc,
  updateDoc,
  serverTimestamp,
  limit,
} from "firebase/firestore";
import { motion, AnimatePresence } from "framer-motion";
import { commemorativeDateService } from "../../services/commemorativeDateService";
import {
  subscribeToCampaigns,
  handleFirestoreError,
  OperationType,
} from "../../services/firebaseService";
import { eventBus } from "../../services/eventBus";
import { matchesAtelierScope } from "../../services/atelierScopePolicy";
import { AtelierBadge } from "./AtelierBadge";
import {
  AdminCard,
  AdminButton,
  AdminInput,
  AdminSelect,
  AdminBadge,
  type AdminBadgeTone,
} from "./ui";
import { DashboardQuickActions } from "./DashboardQuickActions";

interface DashboardTabProps {
  orders: Order[];
  products: Product[];
  customers: Customer[];
  companyId?: CompanyId;
  userName?: string;
  onAction: (action: any) => void;
  onOpenOrder: (order: Order) => void;
}

interface ChecklistItem {
  id: string;
  text: string;
  completed: boolean;
  companyId: string;
}

interface EventItem {
  id: string;
  title: string;
  date: Date;
  category: "global" | "nacional" | "regional" | "personalizado";
}

function getOrderStatusPresentation(status?: string): {
  label: string;
  tone: AdminBadgeTone;
} {
  const normalized = (status || "").toLowerCase();
  if (["novo pedido", "new"].includes(normalized)) {
    return { label: "Novo pedido", tone: "rose" };
  }
  if (["approval", "aprovacao", "aprovação"].includes(normalized)) {
    return { label: "Aprovação", tone: "lilac" };
  }
  if (
    ["aguardando sinal", "waiting_payment", "waiting_deposit", "pending"].includes(
      normalized
    )
  ) {
    return { label: "Aguardando sinal", tone: "sky" };
  }
  if (["em produção", "production", "in_production"].includes(normalized)) {
    return { label: "Em produção", tone: "warning" };
  }
  if (["montagem", "assembly"].includes(normalized)) {
    return { label: "Montagem", tone: "lilac" };
  }
  if (["packaging", "embalagem"].includes(normalized)) {
    return { label: "Embalagem", tone: "neutral" };
  }
  if (["enviado", "delivery"].includes(normalized)) {
    return { label: "Entrega", tone: "success" };
  }
  return { label: status || "Em andamento", tone: "neutral" };
}

export const DashboardTab: React.FC<DashboardTabProps> = ({
  orders = [],
  products = [],
  customers = [],
  companyId,
  userName,
  onAction,
  onOpenOrder,
}) => {
  const filteredOrders = useMemo(
    () =>
      companyId && companyId !== ("all" as any)
        ? orders.filter((o) => matchesAtelierScope(o, companyId, "pedidos"))
        : orders,
    [orders, companyId]
  );
  const filteredProducts = useMemo(
    () =>
      companyId && companyId !== ("all" as any)
        ? products.filter((p) => matchesAtelierScope(p, companyId, "produtos"))
        : products,
    [products, companyId]
  );
  const filteredCustomers = useMemo(
    () =>
      companyId && companyId !== ("all" as any)
        ? customers.filter((c) => matchesAtelierScope(c, companyId, "clientes"))
        : customers,
    [customers, companyId]
  );

  // Keep references to scoped collections preserved for future/child continuity
  void filteredProducts;
  void filteredCustomers;

  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [newChecklistItem, setNewChecklistItem] = useState("");
  const [user, setUser] = useState(auth.currentUser);
  const [isEventModalOpen, setIsEventModalOpen] = useState(false);
  const [newEvent, setNewEvent] = useState({
    title: "",
    date: "",
    category: "personalizado" as
      | "global"
      | "nacional"
      | "regional"
      | "personalizado",
  });
  const [liveEvents, setLiveEvents] = useState<any[]>([]);

  useEffect(() => {
    const unsubAuth = auth.onAuthStateChanged((currentUser) => {
      setUser(currentUser);
    });
    return () => unsubAuth();
  }, []);

  const firstName = useMemo(() => {
    const rawName = (
      userName ||
      user?.displayName ||
      user?.email?.split("@")[0] ||
      "Júlia"
    ).trim();
    const firstPart = rawName.split(/\s+/)[0] || rawName;
    if (!firstPart) return "Júlia";
    return firstPart.charAt(0).toUpperCase() + firstPart.slice(1);
  }, [userName, user]);

  // Pre-populate with recent filteredOrders when filteredOrders load
  useEffect(() => {
    if (filteredOrders.length > 0 && liveEvents.length === 0) {
      const initial = filteredOrders.slice(0, 10).map((order) => ({
        id: `initial-ev-${order.id}`,
        type:
          order.status === "paid" || order.status === "fully_paid"
            ? "ORDER_PAID"
            : "ORDER_CREATED",
        message:
          order.status === "paid" || order.status === "fully_paid"
            ? `Pedido #${order.code || ""} de ${order.customerName} confirmado como pago`
            : `Pedido #${order.code || ""} criado por ${order.customerName} - ${formatCurrency(order.total)}`,
        color:
          order.status === "paid" || order.status === "fully_paid"
            ? "#10B981"
            : "#3B82F6",
        badge:
          order.status === "paid" || order.status === "fully_paid"
            ? "Pago"
            : "Novo pedido",
        timestamp: order.createdAt?.toDate
          ? order.createdAt.toDate()
          : order.createdAt?.seconds
            ? new Date(order.createdAt.seconds * 1000)
            : new Date(),
        rawData: order,
      }));
      setLiveEvents(initial);
    }
  }, [filteredOrders]);

  // Subscribe to real-time eventBus events
  useEffect(() => {
    const addLiveEvent = (
      type: string,
      message: string,
      color: string,
      badge: string,
      rawData: any
    ) => {
      const newEv = {
        id: `live-ev-${Math.random().toString(36).substr(2, 9)}`,
        type,
        message,
        color,
        badge,
        timestamp: new Date(),
        rawData,
      };
      setLiveEvents((prev) => [newEv, ...prev].slice(0, 20));
    };

    const unsubCreated = eventBus.on("ORDER_CREATED", ({ order }) => {
      addLiveEvent(
        "ORDER_CREATED",
        `Pedido #${order.code || ""} criado por ${order.customerName} - ${formatCurrency(order.total)}`,
        "#10B981",
        "Novo pedido",
        order
      );
    });

    const unsubPaid = eventBus.on("ORDER_PAID", ({ order }) => {
      addLiveEvent(
        "ORDER_PAID",
        `Pedido #${order.code || ""} de ${order.customerName} confirmado como pago`,
        "#10B981",
        "Pago",
        order
      );
    });

    const unsubUpdated = eventBus.on("ORDER_UPDATED", ({ order }) => {
      addLiveEvent(
        "ORDER_UPDATED",
        `Status do pedido #${order.code || ""} alterado para "${order.status}"`,
        "#3B82F6",
        "Atualizado",
        order
      );
    });

    const unsubStock = eventBus.on("STOCK_LOW", ({ product, currentStock }) => {
      addLiveEvent(
        "STOCK_LOW",
        `Estoque de "${product.product_name}" caiu para ${currentStock}`,
        "#F59E0B",
        "Estoque crítico",
        product
      );
    });

    const unsubClient = eventBus.on("CLIENT_CREATED", ({ customer }) => {
      addLiveEvent(
        "CLIENT_CREATED",
        `Novo cliente "${customer.name}" registrado no sistema`,
        "#8B5CF6",
        "Novo cliente",
        customer
      );
    });

    return () => {
      unsubCreated();
      unsubPaid();
      unsubUpdated();
      unsubStock();
      unsubClient();
    };
  }, []);

  // Fetch Checklist
  useEffect(() => {
    if (!auth.currentUser) return;
    const q = companyId
      ? query(
          collection(db, "checklist"),
          where("companyId", "==", companyId),
          limit(100)
        )
      : query(collection(db, "checklist"), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setChecklist(
          snap.docs.map(
            (docSnap) => ({ id: docSnap.id, ...docSnap.data() } as ChecklistItem)
          )
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, "checklist", false);
      }
    );
    return () => unsub();
  }, [companyId]);

  // Fetch Campaigns
  useEffect(() => {
    const unsub = subscribeToCampaigns(setCampaigns);
    return () => unsub();
  }, []);

  // Fetch Events (Base + custom from Firestore + commemorative dates)
  useEffect(() => {
    let systemCommemorativeDates: any[] = [];
    let customEvents: EventItem[] = [];

    function updateEvents() {
      const currentYear = new Date().getFullYear();

      const mapCommemorativeDates = (year: number) => {
        return systemCommemorativeDates.map((c) => {
          const month = c.month.toString().padStart(2, "0");
          const day = c.day.toString().padStart(2, "0");
          return {
            id: `commemorative-${c.id}-${year}`,
            title: c.name,
            date: new Date(`${year}-${month}-${day}T00:00:00`),
            category:
              c.categoryId === "global"
                ? "global"
                : c.categoryId === "national"
                  ? "nacional"
                  : "regional",
          };
        });
      };

      const generateBaseEvents = (year: number): EventItem[] => [
        // Globais
        { id: `c-anonovo-${year}`, title: "Confraternização Universal (Ano Novo)", date: new Date(`${year}-01-01`), category: "global" },
        { id: `c-diamulher-${year}`, title: "Dia Internacional da Mulher", date: new Date(`${year}-03-08`), category: "global" },
        { id: `c-consumidor-${year}`, title: "Dia do Consumidor", date: new Date(`${year}-03-15`), category: "global" },
        { id: `c-trabalhador-${year}`, title: "Dia do Trabalhador", date: new Date(`${year}-05-01`), category: "global" },
        { id: `c-amigo-${year}`, title: "Dia do Amigo", date: new Date(`${year}-07-20`), category: "global" },
        { id: `c-halloween-${year}`, title: "Halloween", date: new Date(`${year}-10-31`), category: "global" },
        { id: `c-natal-${year}`, title: "Natal", date: new Date(`${year}-12-25`), category: "global" },
        { id: `c-reveillon-${year}`, title: "Véspera de Ano Novo", date: new Date(`${year}-12-31`), category: "global" },

        // Nacionais
        { id: `c-indio-${year}`, title: "Dia dos Povos Indígenas", date: new Date(`${year}-04-19`), category: "nacional" },
        { id: `c-tiradentes-${year}`, title: "Tiradentes", date: new Date(`${year}-04-21`), category: "nacional" },
        { id: `c-descobrimento-${year}`, title: "Descobrimento do Brasil", date: new Date(`${year}-04-22`), category: "nacional" },
        { id: `c-maes-${year}`, title: "Dia das Mães", date: new Date(`${year}-05-10`), category: "nacional" },
        { id: `c-namorados-${year}`, title: "Dia dos Namorados", date: new Date(`${year}-06-12`), category: "nacional" },
        { id: `c-saojoao-${year}`, title: "Dia de São João", date: new Date(`${year}-06-24`), category: "nacional" },
        { id: `c-avos-${year}`, title: "Dia dos Avós", date: new Date(`${year}-07-26`), category: "nacional" },
        { id: `c-pais-${year}`, title: "Dia dos Pais", date: new Date(`${year}-08-09`), category: "nacional" },
        { id: `c-independencia-${year}`, title: "Independência do Brasil", date: new Date(`${year}-09-07`), category: "nacional" },
        { id: `c-cliente-${year}`, title: "Dia do Cliente", date: new Date(`${year}-09-15`), category: "nacional" },
        { id: `c-arvore-${year}`, title: "Dia da Árvore", date: new Date(`${year}-09-21`), category: "nacional" },
        { id: `c-criancas-${year}`, title: "Nossa Senhora Aparecida / Crianças", date: new Date(`${year}-10-12`), category: "nacional" },
        { id: `c-professores-${year}`, title: "Dia do Professor", date: new Date(`${year}-10-15`), category: "nacional" },
        { id: `c-finados-${year}`, title: "Finados", date: new Date(`${year}-11-02`), category: "nacional" },
        { id: `c-republica-${year}`, title: "Proclamação da República", date: new Date(`${year}-11-15`), category: "nacional" },
        { id: `c-bandeira-${year}`, title: "Dia da Bandeira", date: new Date(`${year}-11-19`), category: "nacional" },
        { id: `c-consciencia-${year}`, title: "Dia da Consciência Negra", date: new Date(`${year}-11-20`), category: "nacional" },
      ];

      const baseEvents = [
        ...generateBaseEvents(currentYear),
        ...generateBaseEvents(currentYear + 1),
        ...mapCommemorativeDates(currentYear),
        ...mapCommemorativeDates(currentYear + 1),
      ];

      const allPossibleEvents = [...baseEvents, ...customEvents];
      allPossibleEvents.sort((a, b) => a.date.getTime() - b.date.getTime());

      const uniqueEventsMap = new Map();
      allPossibleEvents.forEach((e) => {
        if (!uniqueEventsMap.has(e.title)) {
          uniqueEventsMap.set(e.title, e);
        }
      });

      const allEvents = Array.from(uniqueEventsMap.values())
        .filter((e) => {
          const sixtyDaysFromNow = addDays(new Date(), 60);
          return (
            isAfter(e.date, subDays(new Date(), 1)) &&
            isBefore(e.date, sixtyDaysFromNow)
          );
        })
        .sort((a, b) => a.date.getTime() - b.date.getTime());

      setEvents(allEvents);
    }

    const unsubCommemorative = commemorativeDateService.subscribe((dates) => {
      systemCommemorativeDates = dates;
      updateEvents();
    });

    let unsubEvents = () => {};
    if (auth.currentUser) {
      const q = companyId
        ? query(
            collection(db, "events"),
            where("companyId", "==", companyId),
            limit(100)
          )
        : query(collection(db, "events"), limit(100));
      unsubEvents = onSnapshot(
        q,
        (snap) => {
          customEvents = snap.docs.map(
            (docSnap) =>
              ({
                id: docSnap.id,
                ...docSnap.data(),
                date: docSnap.data().date?.toDate()
                  ? docSnap.data().date.toDate()
                  : new Date(docSnap.data().date),
              } as EventItem)
          );
          updateEvents();
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, "events", false);
        }
      );
    }

    return () => {
      unsubCommemorative();
      unsubEvents();
    };
  }, [companyId]);

  // Metrics: Monthly Goal (R$ 2.500,00)
  const monthlyMetrics = useMemo(() => {
    const start = startOfMonth(new Date());
    const end = endOfMonth(new Date());

    const monthOrders = filteredOrders.filter((o) => {
      const date = o.createdAt?.toDate
        ? o.createdAt.toDate()
        : new Date(o.createdAt);
      return isWithinInterval(date, { start, end }) && o.status !== "cancelled";
    });

    const reached = monthOrders.reduce(
      (sum, o) => sum + (Number(o.total) || 0),
      0
    );
    const goal = 2500;
    const percent = Math.min(100, (reached / goal) * 100);
    const remaining = Math.max(0, goal - reached);

    return { reached, goal, percent, remaining };
  }, [filteredOrders]);

  // Total Sales and Faturamento
  const totalMetrics = useMemo(() => {
    const completedOrders = filteredOrders.filter(
      (o) => !["cancelled", "pending"].includes(o.status)
    );
    const count = completedOrders.length;
    const revenue = completedOrders.reduce(
      (sum, o) => sum + (Number(o.total) || 0),
      0
    );
    return { count, revenue };
  }, [filteredOrders]);

  const atelierMetrics = useMemo(() => {
    const completedOrders = filteredOrders.filter(
      (o) => !["cancelled", "pending"].includes(o.status)
    );
    const count = completedOrders.length;
    const revenue = completedOrders.reduce(
      (sum, o) => sum + (Number(o.total) || 0),
      0
    );
    return [
      { id: "madrinha", name: "Madrinha dos Personalizados", count, revenue },
    ];
  }, [filteredOrders]);

  const activeOrders = useMemo(() => {
    return filteredOrders
      .filter((o) =>
        [
          "novo pedido",
          "approval",
          "waiting_payment",
          "production",
          "in_production",
          "assembly",
          "packaging",
          "delivery",
        ].includes(o.status)
      )
      .sort((a, b) => {
        const dateA = a.createdAt?.toDate
          ? a.createdAt.toDate()
          : new Date(a.createdAt);
        const dateB = b.createdAt?.toDate
          ? b.createdAt.toDate()
          : new Date(b.createdAt);
        return dateB.getTime() - dateA.getTime();
      });
  }, [filteredOrders]);

  const sortedChecklist = useMemo(() => {
    return [...checklist].sort(
      (a, b) => Number(a.completed) - Number(b.completed)
    );
  }, [checklist]);

  const handleAddChecklistItem = async () => {
    if (!newChecklistItem.trim()) return;
    await addDoc(collection(db, "checklist"), {
      text: newChecklistItem.trim(),
      completed: false,
      companyId: companyId || "empresa",
      createdAt: serverTimestamp(),
    });
    setNewChecklistItem("");
  };

  const toggleChecklistItem = async (item: ChecklistItem) => {
    await updateDoc(doc(db, "checklist", item.id), {
      completed: !item.completed,
    });
  };

  const deleteChecklistItem = async (id: string) => {
    await deleteDoc(doc(db, "checklist", id));
  };

  const handleCreateEvent = async () => {
    if (!newEvent.title || !newEvent.date) return;
    await addDoc(collection(db, "events"), {
      title: newEvent.title,
      date: new Date(newEvent.date),
      category: newEvent.category,
      companyId: companyId || "empresa",
      createdAt: serverTimestamp(),
    });
    setNewEvent({ title: "", date: "", category: "personalizado" });
    setIsEventModalOpen(false);
  };

  if (isEventModalOpen) {
    return (
      <AdminFormPageShell
        title="Novo evento"
        subtitle="Cadastre uma data ou marco no calendário do ateliê"
        breadcrumb="Dashboard / Novo evento"
        onBack={() => setIsEventModalOpen(false)}
      >
        <div className="p-5 sm:p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-3">
              <AdminInput
                label="Título"
                type="text"
                value={newEvent.title}
                onChange={(e) =>
                  setNewEvent({ ...newEvent, title: e.target.value })
                }
                placeholder="Ex: Lançamento de inverno"
              />
            </div>
            <div>
              <AdminInput
                label="Data"
                type="date"
                value={newEvent.date}
                onChange={(e) =>
                  setNewEvent({ ...newEvent, date: e.target.value })
                }
              />
            </div>
            <div className="md:col-span-2">
              <AdminSelect
                label="Categoria"
                value={newEvent.category}
                onChange={(e) =>
                  setNewEvent({
                    ...newEvent,
                    category: e.target.value as EventItem["category"],
                  })
                }
                options={[
                  { value: "personalizado", label: "Personalizado" },
                  { value: "global", label: "Global" },
                  { value: "nacional", label: "Nacional" },
                  { value: "regional", label: "Regional" },
                ]}
              />
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-3 pt-4 border-t border-slate-200/75">
            <AdminButton
              variant="secondary"
              onClick={() => setIsEventModalOpen(false)}
            >
              Cancelar
            </AdminButton>
            <AdminButton variant="primary" onClick={handleCreateEvent}>
              Salvar evento
            </AdminButton>
          </div>
        </div>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-5 pb-10 relative w-full overflow-x-clip">
      {/* 1. SAUDAÇÃO */}
      <header className="text-left space-y-0.5 pt-0.5">
        <h1 className="whitespace-nowrap text-[clamp(1.375rem,2.6vw,1.625rem)] font-semibold text-[#1E293B] tracking-[-0.02em] leading-tight">
          Olá, {firstName}!
        </h1>
        <p className="text-[14px] font-normal text-[#64748B] leading-snug">
          Resumo do seu ateliê
        </p>
      </header>

      {/* 2. MINI CARDS — AÇÕES RÁPIDAS (4 em linha no desktop, 2x2 no tablet/mobile) */}
      <DashboardQuickActions onSelect={(actionId) => onAction(actionId)} />

      {/* 3. META MENSAL — VERSÃO HORIZONTAL COMPACTA */}
      <section aria-label="Meta mensal">
        <AdminCard
          tint="rose"
          padded={false}
          className="px-4 py-4 sm:px-5 sm:py-4.5 w-full"
        >
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Target
                size={16}
                strokeWidth={1.75}
                className="text-[#DB2777] shrink-0"
              />
              <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B] tracking-[-0.01em] leading-snug">
                Meta mensal
              </h2>
            </div>

            <div className="flex items-baseline justify-between gap-3">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                <span className="text-[20px] sm:text-[22px] font-semibold text-[#1E293B] tabular-nums tracking-[-0.02em]">
                  {formatCurrency(monthlyMetrics.reached)}
                </span>
                <span className="text-[14px] font-normal text-[#64748B] tabular-nums">
                  de {formatCurrency(monthlyMetrics.goal)}
                </span>
              </div>
              <span className="text-[16px] sm:text-[18px] font-semibold text-[#DB2777] tabular-nums shrink-0">
                {monthlyMetrics.percent.toFixed(0)}%
              </span>
            </div>

            <div className="w-full h-2.5 bg-slate-100/90 rounded-full border border-slate-200/70 overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${monthlyMetrics.percent}%` }}
                transition={{ duration: 0.75, ease: "easeOut" }}
                className="h-full rounded-full bg-gradient-to-r from-[#F472B6] via-[#EC4899] to-[#C084FC]"
              />
            </div>

            <p className="text-[12px] text-[#64748B] tabular-nums">
              {monthlyMetrics.remaining > 0 ? (
                <>Faltam {formatCurrency(monthlyMetrics.remaining)}</>
              ) : (
                <span className="font-medium text-emerald-600">
                  Meta mensal atingida
                </span>
              )}
            </p>
          </div>
        </AdminCard>
      </section>

      {/* 4. PEDIDOS ATIVOS (60%) E CHECKLIST DIÁRIO (40%) LADO A LADO */}
      <section className="grid grid-cols-1 lg:grid-cols-10 gap-4 items-start w-full">
        {/* PEDIDOS ATIVOS — 60% no desktop */}
        <AdminCard
          tint="neutral"
          padded={false}
          className="lg:col-span-6 p-4 sm:p-5 w-full"
        >
          <div className="flex items-center justify-between gap-3 mb-3.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="admin-icon-orb w-8 h-8 rounded-[10px] flex items-center justify-center text-[#DB2777] shrink-0">
                <ShoppingBag size={16} strokeWidth={1.7} />
              </div>
              <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B] tracking-[-0.01em] leading-snug">
                Pedidos ativos
              </h2>
              <span className="text-[12px] font-medium text-[#64748B] tabular-nums bg-slate-100/80 border border-slate-200/80 rounded-[8px] px-2 py-0.5 shrink-0">
                {activeOrders.length}
              </span>
            </div>

            {activeOrders.length > 0 && (
              <button
                type="button"
                onClick={() => onAction("orders")}
                className="admin-btn-ghost admin-btn-compact h-[32px] px-2.5 rounded-[10px] text-[12px] font-medium text-[#64748B] hover:text-[#1E293B] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Ver todos</span>
                <ChevronRight size={14} strokeWidth={1.75} />
              </button>
            )}
          </div>

          {activeOrders.length === 0 ? (
            <div className="py-7 px-4 flex flex-col items-center justify-center text-center gap-2.5 rounded-[12px] bg-slate-50/55 border border-dashed border-slate-200/85">
              <div className="admin-icon-orb w-10 h-10 rounded-[12px] flex items-center justify-center text-[#94A3B8]">
                <ShoppingBag size={19} strokeWidth={1.5} />
              </div>
              <p className="text-[14px] font-medium text-[#64748B]">
                Nenhum pedido ativo
              </p>
            </div>
          ) : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-0.5">
              <AnimatePresence mode="popLayout">
                {activeOrders.slice(0, 20).map((order) => {
                  const statusInfo = getOrderStatusPresentation(order.status);
                  return (
                    <motion.button
                      layout
                      type="button"
                      key={order.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      onClick={() => onOpenOrder(order)}
                      className="admin-order-row w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer group"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[12px] font-medium text-[#64748B] font-mono tabular-nums">
                            #{order.code}
                          </span>
                          <AdminBadge tone={statusInfo.tone}>
                            {statusInfo.label}
                          </AdminBadge>
                          {order.companyId && (
                            <AtelierBadge
                              companyId={order.companyId}
                              size="xs"
                              showDot={false}
                            />
                          )}
                        </div>
                        <p className="text-[14px] font-medium text-[#1E293B] truncate">
                          {order.customerName}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[14px] font-semibold text-[#1E293B] tabular-nums">
                          {formatCurrency(order.total)}
                        </span>
                        <ChevronRight
                          size={15}
                          strokeWidth={1.75}
                          className="text-[#94A3B8] group-hover:text-[#DB2777] transition-colors"
                        />
                      </div>
                    </motion.button>
                  );
                })}
              </AnimatePresence>
            </div>
          )}
        </AdminCard>

        {/* CHECKLIST DIÁRIO — 40% no desktop */}
        <AdminCard
          tint="lilac"
          padded={false}
          className="lg:col-span-4 p-4 sm:p-5 w-full"
        >
          <div className="flex items-center justify-between gap-2 mb-3.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="admin-icon-orb w-8 h-8 rounded-[10px] flex items-center justify-center text-[#8B5CF6] shrink-0">
                <CheckCircle2 size={16} strokeWidth={1.7} />
              </div>
              <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B] tracking-[-0.01em] leading-snug">
                Checklist diário
              </h2>
            </div>
            {checklist.length > 0 && (
              <span className="text-[12px] font-medium text-[#64748B] tabular-nums">
                {checklist.filter((i) => i.completed).length}/{checklist.length}
              </span>
            )}
          </div>

          {/* Campo adicionar tarefa logo abaixo do título */}
          <div className="flex items-center gap-2 mb-3.5">
            <input
              type="text"
              value={newChecklistItem}
              onChange={(e) => setNewChecklistItem(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAddChecklistItem();
                }
              }}
              placeholder="Adicionar tarefa..."
              aria-label="Adicionar tarefa ao checklist diário"
              className="admin-field-control flex-1 h-[40px] px-3.5 rounded-[12px] text-[15px] text-[#1E293B] placeholder:text-[#94A3B8]"
            />
            <button
              type="button"
              onClick={handleAddChecklistItem}
              aria-label="Adicionar tarefa"
              title="Adicionar tarefa"
              className="admin-btn-pink-glass w-[40px] h-[40px] rounded-[12px] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Plus size={18} strokeWidth={2} />
            </button>
          </div>

          {/* Tarefas abaixo do campo */}
          {sortedChecklist.length === 0 ? (
            <div className="py-5 px-3 flex flex-col items-center justify-center text-center gap-2 rounded-[12px] bg-slate-50/55 border border-dashed border-slate-200/85">
              <CheckCircle2
                size={18}
                strokeWidth={1.5}
                className="text-[#94A3B8]"
              />
              <p className="text-[13px] font-medium text-[#64748B]">
                Nenhuma tarefa para hoje
              </p>
            </div>
          ) : (
            <div className="space-y-2 max-h-[340px] overflow-y-auto pr-0.5">
              <AnimatePresence mode="popLayout">
                {sortedChecklist.map((item) => (
                  <motion.div
                    layout
                    key={item.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: 12 }}
                    className="flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] bg-white/80 border border-slate-200/70 hover:border-pink-200/70 transition-colors group"
                  >
                    <button
                      type="button"
                      onClick={() => toggleChecklistItem(item)}
                      aria-label={
                        item.completed
                          ? `Desmarcar tarefa ${item.text}`
                          : `Concluir tarefa ${item.text}`
                      }
                      className={`admin-checklist-toggle flex items-center justify-center shrink-0 cursor-pointer transition-all ${
                        item.completed
                          ? "admin-checklist-toggle-checked"
                          : "admin-checklist-toggle-idle"
                      }`}
                    >
                      <Check size={13} strokeWidth={2.5} />
                    </button>

                    <span
                      className={`text-[14px] flex-1 min-w-0 break-words leading-snug ${
                        item.completed
                          ? "text-[#94A3B8] line-through"
                          : "text-[#1E293B]"
                      }`}
                    >
                      {item.text}
                    </span>

                    <button
                      type="button"
                      onClick={() => deleteChecklistItem(item.id)}
                      aria-label={`Remover tarefa ${item.text}`}
                      className="admin-btn-ghost admin-btn-compact w-7 h-7 rounded-[8px] flex items-center justify-center text-[#94A3B8] hover:text-rose-600 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0 cursor-pointer"
                    >
                      <Trash2 size={14} strokeWidth={1.7} />
                    </button>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </AdminCard>
      </section>

      {/* 5. DEMAIS COMPONENTES EXISTENTES DO DASHBOARD (IDENTIDADE ETAPA 85) */}

      {/* Campanhas */}
      <section aria-label="Campanhas">
        <AdminCard tint="sky" padded={false} className="p-4 sm:p-5 w-full">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="admin-icon-orb w-8 h-8 rounded-[10px] flex items-center justify-center text-[#0284C7] shrink-0">
                <Zap size={16} strokeWidth={1.7} />
              </div>
              <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B] tracking-[-0.01em]">
                Campanhas
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onAction("campaigns")}
              className="admin-btn-ghost admin-btn-compact h-[32px] px-2.5 rounded-[10px] text-[12px] font-medium text-[#64748B] hover:text-[#1E293B] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>Gerenciar</span>
              <ChevronRight size={14} strokeWidth={1.75} />
            </button>
          </div>

          {campaigns.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {campaigns.slice(0, 4).map((campaign) => (
                <div
                  key={campaign.id}
                  className="p-3.5 bg-white/85 rounded-[12px] border border-slate-200/75 hover:border-sky-200/80 transition-colors flex flex-col gap-1.5"
                >
                  <div>
                    <AdminBadge tone={campaign.active ? "success" : "warning"}>
                      {campaign.active ? "Ativa" : "Programada"}
                    </AdminBadge>
                  </div>
                  <h3 className="text-[14px] font-semibold text-[#1E293B] truncate">
                    {campaign.title}
                  </h3>
                  <p className="text-[12px] text-[#64748B] truncate">
                    {campaign.type}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-5 px-4 rounded-[12px] bg-slate-50/55 border border-dashed border-slate-200/85 text-center">
              <p className="text-[13px] text-[#64748B]">
                Nenhuma campanha cadastrada no momento
              </p>
            </div>
          )}
        </AdminCard>
      </section>

      {/* Eventos próximos */}
      <section aria-label="Eventos próximos">
        <AdminCard tint="neutral" padded={false} className="p-4 sm:p-5 w-full">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="admin-icon-orb w-8 h-8 rounded-[10px] flex items-center justify-center text-[#DB2777] shrink-0">
                <Calendar size={16} strokeWidth={1.7} />
              </div>
              <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B] tracking-[-0.01em]">
                Eventos próximos
              </h2>
            </div>

            <AdminButton
              variant="secondary"
              size="sm"
              leftIcon={<Plus size={15} strokeWidth={1.8} />}
              onClick={() => setIsEventModalOpen(true)}
            >
              Novo evento
            </AdminButton>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {events.slice(0, 6).map((event) => (
              <div
                key={event.id}
                className="p-3.5 bg-white/88 border border-slate-200/80 rounded-[12px] hover:border-pink-200/80 transition-colors flex flex-col justify-between gap-2"
              >
                <h3
                  className="text-[13px] font-medium text-[#1E293B] line-clamp-2 leading-snug"
                  title={event.title}
                >
                  {event.title}
                </h3>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-[#DB2777] capitalize tabular-nums">
                    {format(event.date, "dd MMM", { locale: ptBR })}
                  </span>
                  <span className="text-[11px] text-[#64748B] capitalize truncate">
                    {event.category}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </AdminCard>
      </section>

      {/* Faturamento total e Pedidos concluídos */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4 w-full">
        <AdminCard
          tint="rose"
          padded={false}
          className="p-5 flex flex-col items-center justify-center gap-4"
        >
          <h2 className="whitespace-nowrap text-[14px] font-semibold text-[#64748B]">
            Faturamento total
          </h2>
          <div className="flex items-center justify-center gap-1.5 sm:gap-2 flex-wrap">
            <span className="text-[20px] sm:text-[24px] font-semibold text-[#94A3B8] mr-1">
              R$
            </span>
            {Math.floor(totalMetrics.revenue)
              .toString()
              .padStart(6, "0")
              .split("")
              .map((digit, i) => (
                <FlipDigit key={i} digit={digit} color="emerald" />
              ))}
          </div>
        </AdminCard>

        <AdminCard
          tint="lilac"
          padded={false}
          className="p-5 flex flex-col items-center justify-center gap-4"
        >
          <h2 className="whitespace-nowrap text-[14px] font-semibold text-[#64748B]">
            Pedidos concluídos
          </h2>
          <div className="flex items-center justify-center gap-1.5 sm:gap-2">
            {totalMetrics.count
              .toString()
              .padStart(4, "0")
              .split("")
              .map((digit, i) => (
                <FlipDigit key={i} digit={digit} color="pink" />
              ))}
          </div>
        </AdminCard>
      </section>

      {/* Resumo por ateliê */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 w-full">
        {atelierMetrics.map((atelier) => (
          <AdminCard
            key={atelier.id}
            tint="neutral"
            padded={false}
            className="p-4 sm:p-5 flex flex-col justify-between gap-4"
          >
            <div>
              <h3 className="text-[14px] font-semibold text-[#1E293B] truncate">
                {atelier.name}
              </h3>
              <div className="w-8 h-0.5 bg-gradient-to-r from-pink-300 to-purple-300 mt-2 rounded-full" />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-[12px] text-[#64748B] mb-0.5">Pedidos</p>
                <p className="text-[16px] font-semibold text-[#1E293B] tabular-nums">
                  {atelier.count.toString().padStart(2, "0")}
                </p>
              </div>

              <div>
                <p className="text-[12px] text-[#64748B] mb-0.5">Faturamento</p>
                <p className="text-[16px] font-semibold text-[#1E293B] tabular-nums">
                  {formatCurrency(atelier.revenue)}
                </p>
              </div>
            </div>
          </AdminCard>
        ))}
      </section>
    </div>
  );
};

// COMPONENTE AUXILIAR (Liquid Glass FlipDigit)
const FlipDigit = ({
  digit,
  color = "pink",
}: {
  digit: string;
  color?: "indigo" | "emerald" | "slate" | "pink";
}) => {
  return (
    <motion.div
      initial={{ y: 8, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      className={`w-10 h-14 sm:w-12 sm:h-16 rounded-[12px] flex items-center justify-center text-[24px] sm:text-[28px] font-semibold tabular-nums border border-slate-200/85 bg-white/92 backdrop-blur-md shadow-[0_6px_16px_-8px_rgba(15,23,42,0.08),inset_0_1px_0_rgba(255,255,255,1)] ${
        color === "pink"
          ? "text-[#DB2777]"
          : color === "emerald"
            ? "text-emerald-600"
            : "text-[#1E293B]"
      }`}
    >
      {digit}
    </motion.div>
  );
};

