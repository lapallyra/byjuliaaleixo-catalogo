import { buildApiUrl } from "@lapallyra/api-client";
import React, { useState, useEffect, useMemo } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Gift,
  Search,
  Trash2,
  Calendar,
  Package,
  X,
  Plus,
  Edit2,
  Copy,
  Archive,
  CheckCircle,
  Eye,
  Filter,
  RefreshCw,
  FolderOpen,
  Tag,
  AlertCircle,
  Heart,
  Sparkles,
  ArrowUp,
  ArrowDown,
  Star,
  ExternalLink,
  Clock,
  User,
  MessageSquare,
  ChevronRight,
  Check,
  PlusCircle,
  MinusCircle
} from "lucide-react";
import { subscribeToGiftLists, saveGiftList, OperationType, handleFirestoreError } from "../../services/firebaseService";
import { AdminDrawer } from "./ui/AdminDrawer";
import { getAdminAuthHeaders } from "../../utils/adminAuthHeader";
import { db } from "../../lib/firebase";
import { doc, setDoc, deleteDoc, updateDoc } from "../../services/backendDataStore";
import { Product } from "@lapallyra/contracts";
import { safeRandomUUID } from "../../lib/utils";
import { formatCurrency } from "@lapallyra/domain-rules";
import { formatOrderDateBR, safeFormat } from "@lapallyra/domain-rules";
import { appConfirm, appPrompt, appToast } from "../AppDialogProvider";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import { NumericInput } from "../ui/NumericInput";

interface GiftListsTabProps {
  companyId?: string;
  products: Product[];
}

interface GiftListHistoryEntry {
  id: string;
  type: "created" | "product_added" | "product_removed" | "reservation" | "cancellation" | "delivery" | "ended" | "archived" | "order_changed" | "highlight_changed";
  title: string;
  description: string;
  timestamp: string;
}

interface GiftListItem {
  id: string;
  product_name: string;
  retail_price: number;
  image?: string;
  status: "disponivel" | "reservado" | "presenteado";
  qtyAvailable: number;
  qtyReserved: number;
  qtyDelivered: number;
  isHighlighted?: boolean;
  order: number;
  reservedBy?: string;
  giftedBy?: string;
}

interface GiftList {
  id: string;
  code: string;
  listName: string;
  hostName: string;
  eventType: string;
  eventDate: string;
  message?: string;
  banner?: string;
  status: "active" | "ended" | "archived";
  items: GiftListItem[];
  history?: GiftListHistoryEntry[];
  companyId: string;
  createdAt?: any;
}

const EVENT_TYPES = [
  "Casamento",
  "Aniversário",
  "Chá de Bebê",
  "Chá de Panela",
  "Bodas",
  "Outros"
];

const PRESET_BANNERS = [
  {
    name: "Clássico Minimalista",
    url: "https://images.unsplash.com/photo-1513519245088-0e12902e5a38?auto=format&fit=crop&q=80&w=600"
  },
  {
    name: "Floral Romântico",
    url: "https://images.unsplash.com/photo-1526047932273-341f2a7631f9?auto=format&fit=crop&q=80&w=600"
  },
  {
    name: "Celebração Ouro",
    url: "https://images.unsplash.com/photo-1513151233558-d860c5398176?auto=format&fit=crop&q=80&w=600"
  }
];

export const GiftListsTab: React.FC<GiftListsTabProps> = React.memo(({
  companyId,
  products = []
}) => {
  const orchestrator = useAdminOrchestrator();
  const [lists, setLists] = useState<GiftList[]>([]);
  const [loading, setLoading] = useState(true);

  // Search & Filter state
  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState("todos");
  const [filterStatus, setFilterStatus] = useState("todos");
  const [filterDate, setFilterDate] = useState("");
  const [filterMinGifts, setFilterMinGifts] = useState<number | "">("");

  // Sidebar detail panel state
  const [selectedList, setSelectedList] = useState<GiftList | null>(null);
  const [sidebarTab, setSidebarTab] = useState<"summary" | "products" | "timeline">("summary");
  
  // Sidebar sub-search states
  const [storeSearch, setStoreSearch] = useState("");
  const [listProductSearch, setListProductSearch] = useState("");

  // Form states (for creating/editing list metadata)
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [formData, setFormData] = useState<Partial<GiftList>>({
    code: "",
    listName: "",
    hostName: "",
    eventType: "Casamento",
    eventDate: "",
    message: "",
    banner: PRESET_BANNERS[0].url,
    status: "active",
    items: [],
    history: []
  });

  // Load lists from Firestore via subscription
  useEffect(() => {
    setLoading(true);
    const unsub = subscribeToGiftLists((fetchedLists) => {
      const formatted = fetchedLists.map((l: any) => ({
        ...l,
        status: l.status || "active",
        items: (l.items || []).map((item: any, idx: number) => ({
          ...item,
          qtyAvailable: typeof item.qtyAvailable === "number" ? item.qtyAvailable : (item.status === "disponivel" ? 1 : 0),
          qtyReserved: typeof item.qtyReserved === "number" ? item.qtyReserved : (item.status === "reservado" ? 1 : 0),
          qtyDelivered: typeof item.qtyDelivered === "number" ? item.qtyDelivered : (item.status === "presenteado" ? 1 : 0),
          isHighlighted: !!item.isHighlighted,
          order: typeof item.order === "number" ? item.order : idx + 1
        })),
        history: l.history || []
      })) as GiftList[];
      setLists(formatted);
      setLoading(false);
    });

    return () => unsub();
  }, []);

  // Keep selectedList synced with real-time lists updates
  const activeSelectedList = useMemo(() => {
    if (!selectedList) return null;
    return lists.find((l) => l.id === selectedList.id) || selectedList;
  }, [lists, selectedList]);

  // KPIs
  const kpis = useMemo(() => {
    const total = lists.length;
    const active = lists.filter((l) => l.status === "active").length;
    
    // Total registered gifts across all lists
    const totalGifts = lists.reduce((sum, l) => sum + (l.items?.length || 0), 0);

    // Upcoming events: Future events
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const upcoming = lists.filter((l) => {
      if (!l.eventDate || l.status !== "active") return false;
      const ed = new Date(l.eventDate);
      return ed >= now;
    }).length;

    return { total, active, upcoming, totalGifts };
  }, [lists]);

  // Automatic indicators
  const indicators = useMemo(() => {
    const activeLists = lists.filter((l) => l.status === "active");
    
    // 1. Evento mais próximo
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const futureLists = activeLists
      .filter((l) => l.eventDate)
      .sort((a, b) => new Date(a.eventDate).getTime() - new Date(b.eventDate).getTime());
    const closestEvent = futureLists.length > 0 ? futureLists[0] : null;

    // 2. Lista com mais presentes
    const listWithMostGifts = [...lists].sort((a, b) => (b.items?.length || 0) - (a.items?.length || 0))[0] || null;

    // 3. Produto mais reservado across all lists
    const productReservationCounts: Record<string, { name: string; count: number }> = {};
    lists.forEach((l) => {
      l.items?.forEach((item) => {
        const qty = item.qtyReserved || (item.status === "reservado" ? 1 : 0);
        if (qty > 0) {
          productReservationCounts[item.id] = {
            name: item.product_name,
            count: (productReservationCounts[item.id]?.count || 0) + qty,
          };
        }
      });
    });
    const mostReservedProduct = Object.values(productReservationCounts).sort((a, b) => b.count - a.count)[0] || null;

    // 4. Produto mais entregue across all lists
    const productDeliveryCounts: Record<string, { name: string; count: number }> = {};
    lists.forEach((l) => {
      l.items?.forEach((item) => {
        const qty = item.qtyDelivered || (item.status === "presenteado" ? 1 : 0);
        if (qty > 0) {
          productDeliveryCounts[item.id] = {
            name: item.product_name,
            count: (productDeliveryCounts[item.id]?.count || 0) + qty,
          };
        }
      });
    });
    const mostDeliveredProduct = Object.values(productDeliveryCounts).sort((a, b) => b.count - a.count)[0] || null;

    // 5. Listas encerradas
    const closedListsCount = lists.filter((l) => l.status === "ended").length;

    return {
      closestEvent,
      listWithMostGifts,
      mostReservedProduct,
      mostDeliveredProduct,
      closedListsCount,
    };
  }, [lists]);

  // Filtered lists logic
  const filteredLists = useMemo(() => {
    return lists.filter((l) => {
      const searchLower = search.toLowerCase();
      const matchesSearch =
        l.listName?.toLowerCase().includes(searchLower) ||
        l.hostName?.toLowerCase().includes(searchLower) ||
        l.code?.toLowerCase().includes(searchLower) ||
        l.eventType?.toLowerCase().includes(searchLower);

      const matchesType = filterType === "todos" || l.eventType === filterType;
      const matchesStatus = filterStatus === "todos" || l.status === filterStatus;
      const matchesDate = !filterDate || l.eventDate === filterDate;
      
      const minGiftsVal = filterMinGifts === "" ? 0 : Number(filterMinGifts);
      const matchesMinGifts = (l.items?.length || 0) >= minGiftsVal;

      return matchesSearch && matchesType && matchesStatus && matchesDate && matchesMinGifts;
    });
  }, [lists, search, filterType, filterStatus, filterDate, filterMinGifts]);

  // Firestore update helper
  const updateListInFirestore = async (updatedList: GiftList) => {
    const path = `giftLists/${updatedList.code}`;
    try {
      const docRef = doc(db, "giftLists", updatedList.code);
      await setDoc(docRef, updatedList);
    } catch (err) {
      console.error("Erro ao atualizar lista no Firestore:", err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Houve um problema ao salvar as alterações no banco de dados.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: true, title: 'Sucesso' }
    });
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  };

  // Actions
  const handleOpenCreate = () => {
    const random = Array.from({ length: 4 }, () =>
      String.fromCharCode(65 + Math.floor(Math.random() * 26))
    ).join("");
    const generatedCode = `MAD-${random}`;

    setFormData({
      code: generatedCode,
      listName: "",
      hostName: "",
      eventType: "Casamento",
      eventDate: "",
      message: "Preparamos esta lista com muito carinho para compartilhar este momento especial com vocês!",
      banner: PRESET_BANNERS[0].url,
      status: "active",
      items: [],
      history: []
    });
    setIsEditMode(false);
    setIsFormOpen(true);
  };

  const handleOpenEdit = (list: GiftList) => {
    setFormData({ ...list });
    setIsEditMode(true);
    setIsFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    if (!formData.listName?.trim() || !formData.hostName?.trim() || !formData.code?.trim()) {
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: "Por favor, preencha os campos obrigatórios: Nome da Lista, Anfitrião e Código.",
        priority: 'HIGH',
        customerName: '',
        productName: '',
        companyId: 'madrinha',
        data: { success: false, title: 'Aviso' }
      });
      if (!formData.listName?.trim()) {
        focusFirstFormError(formEl, '[data-field="gift-list-name"]');
      } else if (!formData.hostName?.trim()) {
        focusFirstFormError(formEl, '[data-field="gift-host-name"]');
      } else {
        focusFirstFormError(formEl, '[data-field="gift-code"]');
      }
      return;
    }

    const codeUpper = formData.code.trim().toUpperCase();

    if (!isEditMode && lists.some((l) => l.code === codeUpper)) {
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: `O código "${codeUpper}" já está em uso por outra lista de presentes.`,
        priority: 'HIGH',
        customerName: '',
        productName: '',
        companyId: 'madrinha',
        data: { success: false, title: 'Aviso' }
      });
      focusFirstFormError(formEl, '[data-field="gift-code"]');
      return;
    }

    const path = `giftLists/${codeUpper}`;
    try {
      const isNew = !isEditMode;

      const payload: Partial<GiftList> = {
        id: codeUpper,
        code: codeUpper,
        listName: formData.listName.trim(),
        hostName: formData.hostName.trim(),
        eventType: formData.eventType || "Casamento",
        eventDate: formData.eventDate || "",
        message: formData.message || "",
        banner: formData.banner || PRESET_BANNERS[0].url,
        status: formData.status || "active",
        items: formData.items || [],
        history: isNew ? [{
          id: safeRandomUUID(),
          type: "created",
          title: "Lista Criada",
          description: `A lista de presentes "${formData.listName.trim()}" foi criada com sucesso para o anfitrião ${formData.hostName.trim()}.`,
          timestamp: new Date().toISOString()
        }] : (formData.history || []),
        companyId: isNew ? "madrinha" : (formData.companyId || "madrinha")
      };

      const success = await saveGiftList(payload as any);
      if (!success) throw new Error("Erro ao salvar lista via API.");

      setIsFormOpen(false);
      appToast(isEditMode ? "Lista atualizada com sucesso!" : "Lista criada com sucesso!", "success");
    } catch (err: any) {
      console.error("Erro ao salvar lista de presentes:", err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao salvar lista de presentes. Por favor, tente novamente.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Erro' }
    });
      handleFirestoreError(err, isEditMode ? OperationType.UPDATE : OperationType.CREATE, path);
    }
  };

  const handleDuplicate = async (list: GiftList) => {
    const randomSuffix = Array.from({ length: 3 }, () =>
      String.fromCharCode(65 + Math.floor(Math.random() * 26))
    ).join("");
    const newCode = `MAD-${randomSuffix}`;
    const path = `giftLists/${newCode}`;

    try {
      const newHistoryEntry: GiftListHistoryEntry = {
        id: safeRandomUUID(),
        type: "created",
        title: "Lista Duplicada",
        description: `Esta lista foi duplicada a partir da lista original ${list.code}.`,
        timestamp: new Date().toISOString()
      };

      const payload: GiftList = {
        ...list,
        id: newCode,
        code: newCode,
        listName: `${list.listName} (Cópia)`,
        status: "active",
        history: [newHistoryEntry, ...(list.history || [])]
      };

      const success = await saveGiftList(payload as any);
      if (!success) throw new Error("Erro ao duplicar lista via API.");

      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: `Lista duplicada com sucesso! Novo Código: ${newCode}`,
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: true, title: 'Sucesso' }
    });
    } catch (err: any) {
      console.error("Erro ao duplicar lista:", err);
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  };

  const handleArchive = async (list: GiftList) => {
    const path = `giftLists/${list.code}`;
    try {
      const newHistoryEntry: GiftListHistoryEntry = {
        id: safeRandomUUID(),
        type: "archived",
        title: "Lista Arquivada",
        description: "A lista foi movida para os arquivos do painel administrativo.",
        timestamp: new Date().toISOString()
      };
      const payload = {
        ...list,
        status: "archived",
        history: [newHistoryEntry, ...(list.history || [])]
      };
      const success = await saveGiftList(payload as any);
      if (!success) throw new Error("Erro ao arquivar lista via API.");

      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: `Lista ${list.code} arquivada com sucesso.`,
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: true, title: 'Sucesso' }
    });
    } catch (err: any) {
      console.error("Erro ao arquivar lista:", err);
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleEnd = async (list: GiftList) => {
    const path = `giftLists/${list.code}`;
    try {
      const newHistoryEntry: GiftListHistoryEntry = {
        id: safeRandomUUID(),
        type: "ended",
        title: "Lista Encerrada",
        description: "A lista de presentes foi finalizada e dada como encerrada.",
        timestamp: new Date().toISOString()
      };
      const payload = {
        ...list,
        status: "ended",
        history: [newHistoryEntry, ...(list.history || [])]
      };
      const success = await saveGiftList(payload as any);
      if (!success) throw new Error("Erro ao encerrar lista via API.");

      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: `Lista ${list.code} encerrada com sucesso.`,
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: true, title: 'Sucesso' }
    });
    } catch (err: any) {
      console.error("Erro ao encerrar lista:", err);
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleDelete = async (list: GiftList) => {
    if (await appConfirm({
      title: "Excluir lista de presentes",
      message: `Deseja realmente deletar a lista de presentes "${list.listName}"? Esta ação não poderá ser desfeita.`,
      danger: true,
      confirmText: "Excluir"
    })) {
      const path = `giftLists/${list.code}`;
      try {
        const res = await fetch(buildApiUrl(`/api/admin/gift-lists/${encodeURIComponent(list.code)}`), {
          method: "DELETE",
          headers: await getAdminAuthHeaders(true),
        });
        const data = await res.json();
        if (!data.success) {
          throw new Error(data.error || "Erro ao excluir lista.");
        }
        appToast("Lista excluída com sucesso.", "success");
        orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Lista excluída com sucesso.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: true, title: 'Sucesso' }
    });
        if (selectedList?.id === list.id) {
          setSelectedList(null);
        }
      } catch (err: any) {
        console.error("Erro ao excluir lista:", err);
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    }
  };

  // List item actions inside Sidebar Detail Panel
  const handleAddProductToSelectedList = async (product: Product) => {
    if (!activeSelectedList) return;

    if (activeSelectedList.items.some((item) => item.id === product.id)) {
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Este produto já está incluído nesta lista.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: true, title: 'Sucesso' }
    });
      return;
    }

    const nextOrder = activeSelectedList.items.length > 0
      ? Math.max(...activeSelectedList.items.map((i) => i.order || 0)) + 1
      : 1;

    const newItem: GiftListItem = {
      id: product.id,
      product_name: product.product_name,
      retail_price: product.retail_price,
      image: product.image || "",
      status: "disponivel",
      qtyAvailable: 1,
      qtyReserved: 0,
      qtyDelivered: 0,
      isHighlighted: false,
      order: nextOrder
    };

    const newHistoryEntry: GiftListHistoryEntry = {
      id: safeRandomUUID(),
      type: "product_added",
      title: "Presente Adicionado",
      description: `O presente "${product.product_name}" foi adicionado à lista.`,
      timestamp: new Date().toISOString()
    };

    const updatedList: GiftList = {
      ...activeSelectedList,
      items: [...activeSelectedList.items, newItem],
      history: [newHistoryEntry, ...(activeSelectedList.history || [])]
    };

    await updateListInFirestore(updatedList);
  };

  const handleRemoveProductFromSelectedList = async (itemId: string, productName: string) => {
    if (!activeSelectedList) return;
    if (!(await appConfirm({
      title: "Remover presente",
      message: `Tem certeza de que deseja remover "${productName}" da lista?`,
      danger: true,
      confirmText: "Remover"
    }))) return;

    const newHistoryEntry: GiftListHistoryEntry = {
      id: safeRandomUUID(),
      type: "product_removed",
      title: "Presente Removido",
      description: `O presente "${productName}" foi excluído da lista de presentes.`,
      timestamp: new Date().toISOString()
    };

    const updatedList: GiftList = {
      ...activeSelectedList,
      items: activeSelectedList.items.filter((item) => item.id !== itemId),
      history: [newHistoryEntry, ...(activeSelectedList.history || [])]
    };

    await updateListInFirestore(updatedList);
  };

  const handleToggleProductHighlight = async (itemId: string, productName: string) => {
    if (!activeSelectedList) return;

    const updatedItems = activeSelectedList.items.map((item) => {
      if (item.id === itemId) {
        return { ...item, isHighlighted: !item.isHighlighted };
      }
      return item;
    });

    const isNowHighlighted = updatedItems.find((i) => i.id === itemId)?.isHighlighted;

    const newHistoryEntry: GiftListHistoryEntry = {
      id: safeRandomUUID(),
      type: "highlight_changed",
      title: isNowHighlighted ? "Presente em Destaque" : "Destaque Removido",
      description: `O presente "${productName}" foi ${isNowHighlighted ? "marcado como destaque" : "retirado dos destaques"}.`,
      timestamp: new Date().toISOString()
    };

    const updatedList: GiftList = {
      ...activeSelectedList,
      items: updatedItems,
      history: [newHistoryEntry, ...(activeSelectedList.history || [])]
    };

    await updateListInFirestore(updatedList);
  };

  const handleMoveProductOrder = async (index: number, direction: "up" | "down") => {
    if (!activeSelectedList) return;
    const sortedItems = [...activeSelectedList.items].sort((a, b) => (a.order || 0) - (b.order || 0));

    if (direction === "up" && index > 0) {
      const temp = sortedItems[index].order;
      sortedItems[index].order = sortedItems[index - 1].order;
      sortedItems[index - 1].order = temp;
    } else if (direction === "down" && index < sortedItems.length - 1) {
      const temp = sortedItems[index].order;
      sortedItems[index].order = sortedItems[index + 1].order;
      sortedItems[index + 1].order = temp;
    } else {
      return;
    }

    const newHistoryEntry: GiftListHistoryEntry = {
      id: safeRandomUUID(),
      type: "order_changed",
      title: "Ordenação de Presentes",
      description: "A ordem manual de exibição dos presentes foi ajustada.",
      timestamp: new Date().toISOString()
    };

    const updatedList: GiftList = {
      ...activeSelectedList,
      items: sortedItems,
      history: [newHistoryEntry, ...(activeSelectedList.history || [])]
    };

    await updateListInFirestore(updatedList);
  };

  const handleUpdateItemQuantities = async (
    itemId: string,
    updates: Partial<GiftListItem>,
    logTitle: string,
    logDesc: string,
    logType: GiftListHistoryEntry["type"]
  ) => {
    if (!activeSelectedList) return;

    const updatedItems = activeSelectedList.items.map((item) => {
      if (item.id === itemId) {
        const nextItem = { ...item, ...updates };

        // Automatically determine status if not explicitly overridden
        if (updates.qtyAvailable !== undefined || updates.qtyReserved !== undefined || updates.qtyDelivered !== undefined) {
          if (updates.status === undefined) {
            const avail = nextItem.qtyAvailable ?? 0;
            const res = nextItem.qtyReserved ?? 0;
            const del = nextItem.qtyDelivered ?? 0;
            
            if (avail > 0) {
              nextItem.status = "disponivel";
            } else if (res > 0) {
              nextItem.status = "reservado";
            } else if (del > 0) {
              nextItem.status = "presenteado";
            }
          }
        }
        return nextItem;
      }
      return item;
    });

    const newHistoryEntry: GiftListHistoryEntry = {
      id: safeRandomUUID(),
      type: logType,
      title: logTitle,
      description: logDesc,
      timestamp: new Date().toISOString()
    };

    const updatedList: GiftList = {
      ...activeSelectedList,
      items: updatedItems,
      history: [newHistoryEntry, ...(activeSelectedList.history || [])]
    };

    await updateListInFirestore(updatedList);
  };

  // Helper to filter store catalog products
  const filteredStoreProducts = useMemo(() => {
    return products.filter((p) => {
      const matchQuery = !storeSearch || p.product_name?.toLowerCase().includes(storeSearch.toLowerCase());
      return matchQuery;
    });
  }, [products, storeSearch]);

  // Helper to filter and sort list products
  const sortedAndFilteredListProducts = useMemo(() => {
    if (!activeSelectedList) return [];
    return [...activeSelectedList.items]
      .filter((item) => !listProductSearch || item.product_name?.toLowerCase().includes(listProductSearch.toLowerCase()))
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  }, [activeSelectedList, listProductSearch]);

  if (isFormOpen) {
    return (
      <AdminFormPageShell
        title={isEditMode ? "Editar lista de presentes" : "Nova lista de presentes"}
        onBack={() => setIsFormOpen(false)}
        icon={<Gift size={18} strokeWidth={1.75} />}
      >
        <form onSubmit={handleSave} noValidate className="w-full flex flex-col">
          <AdminFormSection title="Identificação da lista" tint="rose">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="admin-form-label">Nome da lista *</label>
                <input
                  data-field="gift-list-name"
                  type="text"
                  required
                  placeholder="Ex: Casamento de Maria & João"
                  value={formData.listName || ""}
                  onChange={(e) => setFormData({ ...formData, listName: e.target.value })}
                  className="admin-form-input"
                />
              </div>

              <div className="space-y-1">
                <label className="admin-form-label">Nome completo do anfitrião *</label>
                <input
                  data-field="gift-host-name"
                  type="text"
                  required
                  placeholder="Ex: Maria Souza"
                  value={formData.hostName || ""}
                  onChange={(e) => setFormData({ ...formData, hostName: e.target.value })}
                  className="admin-form-input"
                />
              </div>
            </div>
          </AdminFormSection>

          <AdminFormSection title="Evento e status" tint="lilac">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label className="admin-form-label">Tipo de evento</label>
                <select
                  value={formData.eventType || "Casamento"}
                  onChange={(e) => setFormData({ ...formData, eventType: e.target.value })}
                  className="admin-form-select"
                >
                  {EVENT_TYPES.map((type) => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="admin-form-label">Código da lista *</label>
                <input
                  data-field="gift-code"
                  type="text"
                  required
                  disabled={isEditMode}
                  placeholder="Ex: MAD-WEDDING"
                  value={formData.code || ""}
                  onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase().replace(/\s/g, "") })}
                  className="admin-form-input font-mono disabled:opacity-65"
                  title={isEditMode ? "O código identificador de uma lista não pode ser modificado após sua criação." : ""}
                />
              </div>

              <div className="space-y-1">
                <label className="admin-form-label">Data do evento</label>
                <input
                  type="date"
                  value={formData.eventDate || ""}
                  onChange={(e) => setFormData({ ...formData, eventDate: e.target.value })}
                  className="admin-form-input"
                />
              </div>

              <div className="space-y-1">
                <label className="admin-form-label">Status</label>
                <select
                  value={formData.status || "active"}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                  className="admin-form-select"
                >
                  <option value="active">Ativa</option>
                  <option value="ended">Encerrada</option>
                  <option value="archived">Arquivada</option>
                </select>
              </div>
            </div>
          </AdminFormSection>

          <AdminFormSection title="Mensagem e banner" tint="sky">
            <div className="space-y-1">
              <label className="admin-form-label">Mensagem para os convidados</label>
              <textarea
                placeholder="Deixe uma mensagem para os convidados..."
                value={formData.message || ""}
                onChange={(e) => setFormData({ ...formData, message: e.target.value })}
                rows={4}
                className="admin-form-textarea"
              />
            </div>

            <div className="space-y-2">
              <div className="space-y-1">
                <label className="admin-form-label">Banner da lista (URL opcional)</label>
                <input
                  type="url"
                  placeholder="https://exemplo.com/imagem.jpg"
                  value={formData.banner || ""}
                  onChange={(e) => setFormData({ ...formData, banner: e.target.value })}
                  className="admin-form-input"
                />
              </div>

              <div className="space-y-1.5">
                <span className="admin-form-label">Ou selecione um tema padrão</span>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
                  {PRESET_BANNERS.map((preset) => (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() => setFormData({ ...formData, banner: preset.url })}
                      className={`relative h-14 rounded-[12px] overflow-hidden border transition-all cursor-pointer ${
                        formData.banner === preset.url
                          ? "ring-2 ring-rose-400 border-rose-400"
                          : "border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      <img src={preset.url} alt={preset.name} className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </AdminFormSection>

          <AdminFormActions
            onCancel={() => setIsFormOpen(false)}
            submitLabel={isEditMode ? "Salvar alterações" : "Salvar lista"}
          />
        </form>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="admin-stage-container space-y-4 w-full text-[#1B2537]">
      {/* 1. CABEÇALHO */}
      <header className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 text-[#0F2C59]">
            <Gift size={20} strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <h1 className="text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] whitespace-nowrap truncate flex items-center gap-2">
              Lista de Presentes <Sparkles size={16} className="text-[#D4AF37] shrink-0" />
            </h1>
            <p className="text-[12px] text-[#64748B] truncate">
              Gerenciamento estrutural das listas de presentes da Vitrine
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleOpenCreate}
          className="admin-btn-primary w-full sm:w-auto shrink-0"
        >
          <Plus size={16} /> Nova Lista
        </button>
      </header>

      {/* 2. KPIs */}
      <section className="admin-grid-kpi">
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col justify-between gap-2">
          <div className="flex justify-between items-center gap-2">
            <span className="text-[12px] font-medium text-[#64748B]">Total de listas</span>
            <FolderOpen size={16} className="text-[#64748B] shrink-0" />
          </div>
          <div>
            <div className="text-[20px] font-semibold text-[#0F2C59] leading-tight">{kpis.total}</div>
            <p className="text-[12px] text-[#64748B] mt-0.5">Cadastradas</p>
          </div>
        </div>

        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col justify-between gap-2">
          <div className="flex justify-between items-center gap-2">
            <span className="text-[12px] font-medium text-[#64748B]">Listas ativas</span>
            <CheckCircle size={16} className="text-emerald-600 shrink-0" />
          </div>
          <div>
            <div className="text-[20px] font-semibold text-emerald-700 leading-tight">{kpis.active}</div>
            <p className="text-[12px] text-[#64748B] mt-0.5">Em andamento</p>
          </div>
        </div>

        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col justify-between gap-2">
          <div className="flex justify-between items-center gap-2">
            <span className="text-[12px] font-medium text-[#64748B]">Eventos próximos</span>
            <Calendar size={16} className="text-[#0F2C59] shrink-0" />
          </div>
          <div>
            <div className="text-[20px] font-semibold text-[#0F2C59] leading-tight">{kpis.upcoming}</div>
            <p className="text-[12px] text-[#64748B] mt-0.5">Ativos e futuros</p>
          </div>
        </div>

        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col justify-between gap-2">
          <div className="flex justify-between items-center gap-2">
            <span className="text-[12px] font-medium text-[#64748B]">Presentes mapeados</span>
            <Package size={16} className="text-[#A88334] shrink-0" />
          </div>
          <div>
            <div className="text-[20px] font-semibold text-[#0F2C59] leading-tight">{kpis.totalGifts}</div>
            <p className="text-[12px] text-[#64748B] mt-0.5">Mimos integrados</p>
          </div>
        </div>
      </section>

      {/* 2.2. INDICADORES ESTRATÉGICOS */}
      <section className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
        <h2 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap flex items-center gap-2">
          <Sparkles size={16} className="text-[#D4AF37] shrink-0" /> Indicadores Estratégicos
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-3">
          <div className="bg-slate-50/70 border border-slate-200/80 rounded-[10px] p-3 flex flex-col justify-between gap-1.5">
            <span className="text-[12px] font-medium text-[#64748B]">Próximo evento</span>
            <div>
              <p className="text-[13px] font-semibold text-[#0F2C59] truncate" title={indicators.closestEvent?.listName}>
                {indicators.closestEvent ? indicators.closestEvent.listName : "Nenhum ativo"}
              </p>
              <span className="text-[12px] text-[#64748B] mt-0.5 block">
                {indicators.closestEvent?.eventDate ? formatOrderDateBR(indicators.closestEvent.eventDate) || "—" : "—"}
              </span>
            </div>
          </div>

          <div className="bg-slate-50/70 border border-slate-200/80 rounded-[10px] p-3 flex flex-col justify-between gap-1.5">
            <span className="text-[12px] font-medium text-[#64748B]">Maior lista</span>
            <div>
              <p className="text-[13px] font-semibold text-[#0F2C59] truncate" title={indicators.listWithMostGifts?.listName}>
                {indicators.listWithMostGifts ? indicators.listWithMostGifts.listName : "—"}
              </p>
              <span className="text-[12px] text-[#64748B] mt-0.5 block">
                {indicators.listWithMostGifts ? `${indicators.listWithMostGifts.items?.length || 0} presentes` : "—"}
              </span>
            </div>
          </div>

          <div className="bg-slate-50/70 border border-slate-200/80 rounded-[10px] p-3 flex flex-col justify-between gap-1.5">
            <span className="text-[12px] font-medium text-[#64748B]">Mais reservado</span>
            <div>
              <p className="text-[13px] font-semibold text-[#0F2C59] truncate" title={indicators.mostReservedProduct?.name}>
                {indicators.mostReservedProduct ? indicators.mostReservedProduct.name : "Nenhum"}
              </p>
              <span className="text-[12px] font-medium text-[#A88334] mt-0.5 block">
                {indicators.mostReservedProduct ? `${indicators.mostReservedProduct.count} reservas` : "—"}
              </span>
            </div>
          </div>

          <div className="bg-slate-50/70 border border-slate-200/80 rounded-[10px] p-3 flex flex-col justify-between gap-1.5">
            <span className="text-[12px] font-medium text-[#64748B]">Mais entregue</span>
            <div>
              <p className="text-[13px] font-semibold text-[#0F2C59] truncate" title={indicators.mostDeliveredProduct?.name}>
                {indicators.mostDeliveredProduct ? indicators.mostDeliveredProduct.name : "Nenhum"}
              </p>
              <span className="text-[12px] font-medium text-emerald-700 mt-0.5 block">
                {indicators.mostDeliveredProduct ? `${indicators.mostDeliveredProduct.count} entregues` : "—"}
              </span>
            </div>
          </div>

          <div className="bg-slate-50/70 border border-slate-200/80 rounded-[10px] p-3 flex flex-col justify-between gap-1.5">
            <span className="text-[12px] font-medium text-[#64748B]">Listas encerradas</span>
            <div>
              <div className="text-[16px] font-semibold text-[#0F2C59]">{indicators.closedListsCount}</div>
              <span className="text-[12px] text-[#64748B] mt-0.5 block">Histórico finalizado</span>
            </div>
          </div>
        </div>
      </section>

      {/* BUSCA E FILTROS */}
      <section className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 sm:gap-3 items-center">
          <div className="relative md:col-span-4">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B]" size={16} />
            <input
              type="text"
              placeholder="Buscar por lista, anfitrião, código..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="admin-form-input pl-10"
            />
          </div>

          <div className="md:col-span-2">
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="admin-form-select"
            >
              <option value="todos">Todos os eventos</option>
              {EVENT_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="admin-form-select"
            >
              <option value="todos">Todos os status</option>
              <option value="active">Ativa</option>
              <option value="ended">Encerrada</option>
              <option value="archived">Arquivada</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <input
              type="date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="admin-form-input"
              title="Filtrar por data do evento"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilterType("todos");
                setFilterStatus("todos");
                setFilterDate("");
                setFilterMinGifts("");
              }}
              className="admin-btn-secondary w-full"
            >
              <RefreshCw size={15} /> Limpar
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 bg-slate-50/70 px-3 py-2 rounded-[10px] border border-slate-200/80 w-fit">
          <Filter size={15} className="text-[#64748B]" />
          <label className="text-[13px] font-medium text-[#334155]">Quantidade mínima de presentes:</label>
          <NumericInput
            min="0"
            value={filterMinGifts}
            placeholder="0"
            onChange={(e) => setFilterMinGifts(e.target.value === "" ? "" : Number(e.target.value))}
            className="w-16 h-[32px] px-2 bg-white border border-slate-200 rounded-[8px] text-[13px] font-medium text-center text-[#0F2C59] outline-none focus:border-[#0F2C59]"
          />
        </div>
      </section>

      {/* 3. LISTA DAS LISTAS */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">
            Listas cadastradas ({filteredLists.length})
          </h2>
          <div className="h-px bg-slate-200 flex-1" />
        </div>

        <div className="admin-grid-cards">
          <AnimatePresence mode="popLayout">
            {filteredLists.map((list) => {
              const totalGifts = list.items?.length || 0;
              const isEnded = list.status === "ended";

              return (
                <motion.div
                  key={list.id}
                  layout
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.18 }}
                  className="admin-glass-surface rounded-[12px] overflow-hidden flex flex-col group relative hover:shadow-md transition-shadow"
                >
                  {/* Status badge */}
                  <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5 bg-slate-900/70 backdrop-blur-sm px-2.5 py-1 rounded-[8px] border border-white/20">
                    <span className={`w-2 h-2 rounded-full ${
                      list.status === "active" ? "bg-emerald-400" : isEnded ? "bg-rose-400" : "bg-slate-300"
                    }`} />
                    <span className="text-[12px] font-medium text-white">
                      {list.status === "active" ? "Ativa" : isEnded ? "Encerrada" : "Arquivada"}
                    </span>
                  </div>

                  {/* Banner */}
                  <div className="h-28 bg-slate-100 relative overflow-hidden shrink-0">
                    {list.banner ? (
                      <img
                        src={list.banner}
                        alt={list.listName}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                    ) : (
                      <div className="w-full h-full bg-slate-100 flex items-center justify-center text-[#0F2C59]/30">
                        <Gift size={28} strokeWidth={1.5} />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/15 to-transparent flex items-end p-3">
                      <div className="min-w-0">
                        <span className="text-[12px] font-medium text-[#F5E1A4] block truncate">
                          {list.eventType}
                        </span>
                        <h3 className="text-[15px] font-semibold text-white truncate">
                          {list.listName}
                        </h3>
                      </div>
                    </div>
                  </div>

                  {/* Corpo */}
                  <div className="p-3 sm:p-4 flex-1 flex flex-col justify-between gap-3 bg-white">
                    <div className="space-y-2">
                      <div className="flex justify-between items-center gap-2 text-[13px]">
                        <span className="text-[#64748B]">Anfitrião:</span>
                        <span className="font-medium text-[#1B2537] truncate max-w-[160px]">
                          {list.hostName}
                        </span>
                      </div>

                      <div className="flex justify-between items-center gap-2 text-[13px]">
                        <span className="text-[#64748B]">Código único:</span>
                        <span className="font-mono font-medium text-[#0F2C59] bg-slate-50 border border-slate-200 px-2 py-0.5 rounded-[8px] text-[12px]">
                          {list.code}
                        </span>
                      </div>

                      <div className="flex justify-between items-center gap-2 text-[13px]">
                        <span className="text-[#64748B]">Data do evento:</span>
                        <span className="font-medium text-[#1B2537] flex items-center gap-1.5">
                          <Calendar size={14} className="text-[#64748B]" />
                          {list.eventDate ? formatOrderDateBR(list.eventDate) || "Não informada" : "Não informada"}
                        </span>
                      </div>

                      <div className="flex justify-between items-center gap-2 text-[13px]">
                        <span className="text-[#64748B]">Produtos na lista:</span>
                        <span className="font-medium text-[#1B2537] flex items-center gap-1.5">
                          <Package size={14} className="text-[#64748B]" />
                          {totalGifts} presentes
                        </span>
                      </div>
                    </div>

                    {/* Ações */}
                    <div className="pt-3 border-t border-slate-100 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedList(list);
                          setSidebarTab("summary");
                        }}
                        className="admin-btn-primary flex-1 min-w-[90px]"
                      >
                        <Eye size={15} /> Painel
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenEdit(list)}
                        className="admin-btn-secondary flex-1 min-w-[90px]"
                      >
                        <Edit2 size={15} /> Editar
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDuplicate(list)}
                        className="admin-btn-secondary px-2.5"
                        title="Duplicar lista"
                      >
                        <Copy size={15} />
                      </button>

                      {list.status === "active" && (
                        <button
                          type="button"
                          onClick={() => handleEnd(list)}
                          className="admin-btn-secondary px-2.5 hover:text-rose-600"
                          title="Encerrar lista"
                        >
                          <X size={15} />
                        </button>
                      )}

                      {list.status !== "archived" && (
                        <button
                          type="button"
                          onClick={() => handleArchive(list)}
                          className="admin-btn-secondary px-2.5"
                          title="Arquivar lista"
                        >
                          <Archive size={15} />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleDelete(list)}
                        className="h-[38px] px-2.5 bg-white border border-rose-200 hover:bg-rose-50 text-rose-600 rounded-[10px] flex items-center justify-center transition-colors"
                        title="Excluir lista"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>

          {filteredLists.length === 0 && !loading && (
            <div className="admin-glass-surface rounded-[12px] p-6 text-center text-[#64748B] col-span-full">
              <Gift size={32} className="mx-auto mb-2 opacity-40" />
              <h3 className="text-[16px] font-semibold text-[#0F2C59]">Nenhuma lista encontrada</h3>
              <p className="text-[12px] text-[#64748B] max-w-sm mx-auto mt-1">
                Revise os filtros aplicados ou crie uma nova lista de presentes no cabeçalho.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* PAINEL LATERAL PADRONIZADO (AdminDrawer) */}
      <AdminDrawer
        open={Boolean(activeSelectedList)}
        onClose={() => setSelectedList(null)}
        title={activeSelectedList?.listName || ""}
        icon={<Gift size={19} strokeWidth={1.8} className="text-[#D4AF37]" />}
        statusColor="#D4AF37"
        neonIntensity="medium"
        maxWidthClassName="lg:max-w-[1060px]"
        summaryWidthClassName="lg:w-[270px]"
        zIndexClassName="z-[150]"
        ariaLabel={activeSelectedList ? `Lista ${activeSelectedList.listName}` : "Detalhes da lista"}
        badges={
          activeSelectedList ? (
            <span className="admin-badge-gold border text-[11px] font-mono font-semibold px-2 py-0.5 rounded-[6px]">
              {activeSelectedList.code}
            </span>
          ) : undefined
        }
        headerActions={
          activeSelectedList ? (
            <a
              href={`/consulta/${activeSelectedList.code}`}
              target="_blank"
              rel="noopener noreferrer"
              className="admin-btn-secondary h-9 px-3 rounded-[10px] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ExternalLink size={14} /> <span className="hidden sm:inline">Visualizar</span>
            </a>
          ) : undefined
        }
        navigation={
          activeSelectedList
            ? (() => {
                const currentIndex = filteredLists.findIndex((l) => l.id === activeSelectedList.id);
                if (currentIndex === -1 || filteredLists.length <= 1) return undefined;
                return {
                  currentIndex,
                  total: filteredLists.length,
                  hasPrev: currentIndex > 0,
                  hasNext: currentIndex < filteredLists.length - 1,
                  onPrev: () => {
                    if (currentIndex > 0) setSelectedList(filteredLists[currentIndex - 1]);
                  },
                  onNext: () => {
                    if (currentIndex < filteredLists.length - 1) {
                      setSelectedList(filteredLists[currentIndex + 1]);
                    }
                  },
                  label: "Navegar entre listas",
                };
              })()
            : undefined
        }
        summaryColumn={
          activeSelectedList ? (
            <div className="space-y-3">
              <div className="admin-glass-surface rounded-[12px] p-3 space-y-1.5 text-[12px]">
                <span className="text-[10px] font-semibold uppercase tracking-wider admin-text-muted block">
                  Resumo rápido
                </span>
                <div className="flex justify-between items-center">
                  <span className="admin-text-secondary">Itens</span>
                  <span className="font-semibold admin-heading-color tabular-nums">
                    {activeSelectedList.items.length}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="admin-text-secondary">Valoração</span>
                  <span className="font-semibold text-[#D4AF37] tabular-nums">
                    {formatCurrency(
                      activeSelectedList.items.reduce(
                        (sum, item) =>
                          sum +
                          item.retail_price *
                            (item.qtyAvailable + item.qtyReserved + item.qtyDelivered || 1),
                        0
                      )
                    )}
                  </span>
                </div>
              </div>

              <div className="admin-tabs-rail flex lg:flex-col p-1 rounded-[10px] gap-1">
                <button
                  type="button"
                  onClick={() => setSidebarTab("summary")}
                  className={`admin-btn-compact h-[38px] px-3 text-[13px] font-medium rounded-[8px] flex items-center gap-2 cursor-pointer flex-1 ${
                    sidebarTab === "summary" ? "admin-tab-item-active" : "admin-tab-item-idle"
                  }`}
                >
                  <InfoIcon size={15} /> <span className="truncate">Resumo</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarTab("products")}
                  className={`admin-btn-compact h-[38px] px-3 text-[13px] font-medium rounded-[8px] flex items-center gap-2 cursor-pointer flex-1 ${
                    sidebarTab === "products" ? "admin-tab-item-active" : "admin-tab-item-idle"
                  }`}
                >
                  <Package size={15} /> <span className="truncate">Produtos</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarTab("timeline")}
                  className={`admin-btn-compact h-[38px] px-3 text-[13px] font-medium rounded-[8px] flex items-center gap-2 cursor-pointer flex-1 ${
                    sidebarTab === "timeline" ? "admin-tab-item-active" : "admin-tab-item-idle"
                  }`}
                >
                  <Clock size={15} /> <span className="truncate">Histórico</span>
                </button>
              </div>
            </div>
          ) : undefined
        }
        footer={
          activeSelectedList ? (
            <div className="w-full flex flex-col sm:flex-row justify-between items-center gap-3">
              <div className="flex items-center gap-2.5">
                <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#D4AF37] shrink-0">
                  <Package size={18} strokeWidth={1.75} />
                </div>
                <div>
                  <span className="text-[12px] admin-text-muted block">Valoração estimada</span>
                  <span className="text-[14px] font-semibold admin-heading-color tabular-nums">
                    {formatCurrency(
                      activeSelectedList.items.reduce(
                        (sum, item) =>
                          sum +
                          item.retail_price *
                            (item.qtyAvailable + item.qtyReserved + item.qtyDelivered || 1),
                        0
                      )
                    )}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedList(null)}
                className="admin-btn-secondary w-full sm:w-auto"
              >
                Fechar painel
              </button>
            </div>
          ) : undefined
        }
      >
        {activeSelectedList && (
          <AnimatePresence mode="wait">
                  {/* ABA 1: RESUMO */}
                  {sidebarTab === "summary" && (
                    <motion.div
                      key="summary-tab"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      className="space-y-4"
                    >
                      {activeSelectedList.banner && (
                        <div className="relative h-40 rounded-[12px] overflow-hidden border border-slate-200">
                          <img
                            src={activeSelectedList.banner}
                            alt={activeSelectedList.listName}
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/60 to-transparent flex items-end p-3">
                            <span className="text-[12px] font-medium text-white bg-slate-900/50 backdrop-blur-xs px-2.5 py-1 rounded-[8px]">
                              {activeSelectedList.eventType}
                            </span>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-2.5">
                          <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap flex items-center gap-2 border-b border-slate-100 pb-2">
                            <User size={16} /> Dados do anfitrião
                          </h3>
                          <div>
                            <span className="text-[12px] text-[#64748B] block">Nome completo</span>
                            <span className="text-[13px] font-semibold text-[#1B2537] block">{activeSelectedList.hostName}</span>
                          </div>
                          <div>
                            <span className="text-[12px] text-[#64748B] block">Código do evento</span>
                            <span className="font-mono text-[13px] font-semibold text-[#A88334] block">{activeSelectedList.code}</span>
                          </div>
                        </div>

                        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-2.5">
                          <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap flex items-center gap-2 border-b border-slate-100 pb-2">
                            <Calendar size={16} /> Cronograma
                          </h3>
                          <div>
                            <span className="text-[12px] text-[#64748B] block">Data do evento</span>
                            <span className="text-[13px] font-semibold text-[#1B2537] block">
                              {activeSelectedList.eventDate ? formatOrderDateBR(activeSelectedList.eventDate) || "Não agendado" : "Não agendado"}
                            </span>
                          </div>
                          <div>
                            <span className="text-[12px] text-[#64748B] block">Estado atual</span>
                            <span className="text-[13px] font-semibold text-[#0F2C59]">
                              {activeSelectedList.status === "active" ? "Ativo" : activeSelectedList.status === "ended" ? "Encerrado" : "Arquivado"}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-2.5">
                        <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap flex items-center gap-2 border-b border-slate-100 pb-2">
                          <MessageSquare size={16} /> Mensagem aos convidados
                        </h3>
                        <div className="bg-slate-50/80 border-l-4 border-[#D4AF37] p-3 rounded-r-[10px]">
                          <p className="text-[13px] text-[#1B2537] leading-relaxed">
                            "{activeSelectedList.message || "Sem mensagem customizada registrada."}"
                          </p>
                        </div>
                      </div>

                      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                        <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap flex items-center gap-2 border-b border-slate-100 pb-2">
                          <Sparkles size={16} className="text-[#D4AF37]" /> Desempenho e reservas
                        </h3>

                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                          <div className="text-center p-2.5 bg-slate-50 rounded-[10px] border border-slate-200/80">
                            <span className="text-[12px] text-[#64748B] block">Mimos totais</span>
                            <span className="text-[18px] font-semibold text-[#0F2C59] mt-0.5 block">{activeSelectedList.items.length}</span>
                          </div>

                          <div className="text-center p-2.5 bg-emerald-50 rounded-[10px] border border-emerald-200/70">
                            <span className="text-[12px] text-emerald-800 block">Disponíveis</span>
                            <span className="text-[18px] font-semibold text-emerald-700 mt-0.5 block">
                              {activeSelectedList.items.filter(i => i.qtyAvailable > 0 || i.status === "disponivel").length}
                            </span>
                          </div>

                          <div className="text-center p-2.5 bg-amber-50 rounded-[10px] border border-amber-200/70">
                            <span className="text-[12px] text-amber-800 block">Reservados</span>
                            <span className="text-[18px] font-semibold text-amber-700 mt-0.5 block">
                              {activeSelectedList.items.filter(i => i.qtyReserved > 0 || i.status === "reservado").length}
                            </span>
                          </div>

                          <div className="text-center p-2.5 bg-blue-50 rounded-[10px] border border-blue-200/70">
                            <span className="text-[12px] text-blue-800 block">Entregues</span>
                            <span className="text-[18px] font-semibold text-blue-700 mt-0.5 block">
                              {activeSelectedList.items.filter(i => i.qtyDelivered > 0 || i.status === "presenteado").length}
                            </span>
                          </div>
                        </div>

                        <div>
                          <div className="flex justify-between items-center text-[12px] font-medium text-[#64748B] mb-1.5">
                            <span>Progresso de aquisição</span>
                            <span>
                              {activeSelectedList.items.length > 0
                                ? Math.round((activeSelectedList.items.filter(i => i.status === "presenteado" || i.qtyDelivered > 0).length / activeSelectedList.items.length) * 100)
                                : 0}
                              % concluído
                            </span>
                          </div>
                          <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                            <div
                              className="h-full bg-[#0F2C59]"
                              style={{
                                width: `${
                                  activeSelectedList.items.length > 0
                                    ? (activeSelectedList.items.filter(i => i.status === "presenteado" || i.qtyDelivered > 0).length / activeSelectedList.items.length) * 100
                                    : 0
                                }%`
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  )}

                  {/* ABA 2: PRODUTOS */}
                  {sidebarTab === "products" && (
                    <motion.div
                      key="products-tab"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      className="space-y-4"
                    >
                      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                        <div className="border-b border-slate-100 pb-2">
                          <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap flex items-center gap-2">
                            <PlusCircle size={16} /> Adicionar presentes do catálogo
                          </h3>
                          <p className="text-[12px] text-[#64748B] mt-0.5">
                            Pesquise os produtos da loja e adicione-os instantaneamente a esta lista
                          </p>
                        </div>

                        <div className="relative">
                          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B]" size={16} />
                          <input
                            type="text"
                            placeholder="Buscar produtos em catálogo da loja..."
                            value={storeSearch}
                            onChange={(e) => setStoreSearch(e.target.value)}
                            className="admin-form-input pl-10"
                          />
                        </div>

                        <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-[10px] bg-white px-2">
                          {filteredStoreProducts.slice(0, 10).map((prod) => {
                            const isAlreadyInList = activeSelectedList.items.some((item) => item.id === prod.id);

                            return (
                              <div key={prod.id} className="flex items-center justify-between gap-2 py-2 px-1">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div className="w-9 h-9 bg-slate-50 border border-slate-200 rounded-[8px] overflow-hidden shrink-0 flex items-center justify-center">
                                    {prod.image ? (
                                      <img src={prod.image} alt={prod.product_name} className="w-full h-full object-cover" />
                                    ) : (
                                      <Gift size={16} className="text-slate-300" />
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <h4 className="text-[13px] font-medium text-[#1B2537] truncate">{prod.product_name}</h4>
                                    <span className="text-[12px] text-[#A88334] font-medium">{formatCurrency(prod.retail_price)}</span>
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => handleAddProductToSelectedList(prod)}
                                  disabled={isAlreadyInList}
                                  className={`admin-btn-compact shrink-0 ${
                                    isAlreadyInList
                                      ? "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed"
                                      : "admin-btn-secondary"
                                  }`}
                                >
                                  {isAlreadyInList ? (
                                    <>
                                      <Check size={14} /> Na lista
                                    </>
                                  ) : (
                                    <>
                                      <Plus size={14} /> Incluir
                                    </>
                                  )}
                                </button>
                              </div>
                            );
                          })}

                          {filteredStoreProducts.length === 0 && (
                            <div className="py-5 text-center text-[#64748B]">
                              <p className="text-[12px]">Nenhum produto encontrado no catálogo.</p>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                        <div className="border-b border-slate-100 pb-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div>
                            <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap flex items-center gap-2">
                              <Package size={16} className="text-[#A88334]" /> Presentes na lista ({activeSelectedList.items.length})
                            </h3>
                            <p className="text-[12px] text-[#64748B] mt-0.5">
                              Ajuste posições, destaques e reservas para cada presente
                            </p>
                          </div>

                          <input
                            type="text"
                            placeholder="Buscar nesta lista..."
                            value={listProductSearch}
                            onChange={(e) => setListProductSearch(e.target.value)}
                            className="admin-form-input sm:w-52"
                          />
                        </div>

                        <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
                          {sortedAndFilteredListProducts.map((item, idx) => (
                            <div
                              key={item.id}
                              className="bg-slate-50/70 border border-slate-200/80 rounded-[10px] p-3 space-y-3"
                            >
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5 border-b border-slate-200/70 pb-2.5">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div className="w-10 h-10 bg-white border border-slate-200 rounded-[8px] overflow-hidden shrink-0 flex items-center justify-center">
                                    {item.image ? (
                                      <img src={item.image} alt={item.product_name} className="w-full h-full object-cover" />
                                    ) : (
                                      <Gift size={16} className="text-slate-300" />
                                    )}
                                  </div>

                                  <div className="min-w-0">
                                    <h4 className="text-[13px] font-semibold text-[#0F2C59] flex items-center gap-2 flex-wrap">
                                      <span className="truncate">{item.product_name}</span>
                                      {item.isHighlighted && (
                                        <span className="bg-amber-50 text-amber-700 border border-amber-200 text-[12px] font-medium px-2 py-0.5 rounded-[8px] inline-flex items-center gap-1">
                                          <Star size={12} fill="#D97706" className="text-amber-600" /> Destaque
                                        </span>
                                      )}
                                    </h4>
                                    <span className="text-[12px] text-[#64748B] block">
                                      {formatCurrency(item.retail_price)}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleMoveProductOrder(idx, "up")}
                                    disabled={idx === 0}
                                    className="w-8 h-8 hover:bg-slate-100 rounded-[8px] text-[#64748B] hover:text-[#0F2C59] disabled:opacity-30 transition-colors border border-slate-200 bg-white flex items-center justify-center"
                                    title="Mover para cima"
                                  >
                                    <ArrowUp size={14} />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleMoveProductOrder(idx, "down")}
                                    disabled={idx === sortedAndFilteredListProducts.length - 1}
                                    className="w-8 h-8 hover:bg-slate-100 rounded-[8px] text-[#64748B] hover:text-[#0F2C59] disabled:opacity-30 transition-colors border border-slate-200 bg-white flex items-center justify-center"
                                    title="Mover para baixo"
                                  >
                                    <ArrowDown size={14} />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleToggleProductHighlight(item.id, item.product_name)}
                                    className={`w-8 h-8 rounded-[8px] transition-colors border flex items-center justify-center ${
                                      item.isHighlighted
                                        ? "bg-amber-50 border-amber-200 text-amber-600"
                                        : "bg-white border-slate-200 text-[#64748B] hover:text-amber-600"
                                    }`}
                                    title="Alternar destaque"
                                  >
                                    <Star size={14} fill={item.isHighlighted ? "#D97706" : "none"} />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleRemoveProductFromSelectedList(item.id, item.product_name)}
                                    className="w-8 h-8 bg-white hover:bg-rose-50 border border-rose-200 text-rose-600 rounded-[8px] flex items-center justify-center transition-colors"
                                    title="Remover da lista"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                                <div className="bg-white border border-slate-200 rounded-[10px] p-2.5 flex flex-col justify-between">
                                  <span className="text-[12px] text-[#64748B] block mb-1">Disponível</span>
                                  <div className="flex items-center justify-between">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUpdateItemQuantities(
                                          item.id,
                                          { qtyAvailable: Math.max(0, item.qtyAvailable - 1) },
                                          "Estoque Disponível Reduzido",
                                          `A quantidade disponível do presente "${item.product_name}" foi reduzida para ${Math.max(0, item.qtyAvailable - 1)}.`,
                                          "order_changed"
                                        )
                                      }
                                      className="text-[#64748B] hover:text-rose-600"
                                    >
                                      <MinusCircle size={16} />
                                    </button>
                                    <span className="text-[13px] font-semibold text-[#0F2C59]">{item.qtyAvailable}</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUpdateItemQuantities(
                                          item.id,
                                          { qtyAvailable: item.qtyAvailable + 1 },
                                          "Estoque Disponível Incrementado",
                                          `A quantidade disponível do presente "${item.product_name}" foi incrementada para ${item.qtyAvailable + 1}.`,
                                          "order_changed"
                                        )
                                      }
                                      className="text-[#64748B] hover:text-emerald-600"
                                    >
                                      <PlusCircle size={16} />
                                    </button>
                                  </div>
                                </div>

                                <div className="bg-white border border-slate-200 rounded-[10px] p-2.5 flex flex-col justify-between">
                                  <span className="text-[12px] text-[#64748B] block mb-1">Reservado</span>
                                  <div className="flex items-center justify-between">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUpdateItemQuantities(
                                          item.id,
                                          { qtyReserved: Math.max(0, item.qtyReserved - 1) },
                                          "Reserva Desfeita",
                                          `A quantidade reservada do presente "${item.product_name}" foi atualizada para ${Math.max(0, item.qtyReserved - 1)}.`,
                                          "cancellation"
                                        )
                                      }
                                      className="text-[#64748B] hover:text-rose-600"
                                    >
                                      <MinusCircle size={16} />
                                    </button>
                                    <span className="text-[13px] font-semibold text-amber-600">{item.qtyReserved}</span>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const nextCount = item.qtyReserved + 1;
                                        const name = await appPrompt({
                                          title: "Reservar presente",
                                          message: "Insira o nome do convidado que deseja reservar este presente:",
                                          defaultValue: item.reservedBy || "",
                                          placeholder: "Nome do convidado",
                                          confirmText: "Confirmar reserva"
                                        });
                                        if (name === null) return;
                                        handleUpdateItemQuantities(
                                          item.id,
                                          {
                                            qtyReserved: nextCount,
                                            reservedBy: name.trim() || item.reservedBy || "Convidado"
                                          },
                                          "Reserva Efetuada",
                                          `Uma nova unidade do presente "${item.product_name}" foi reservada por "${name.trim() || 'Convidado'}".`,
                                          "reservation"
                                        );
                                      }}
                                      className="text-[#64748B] hover:text-emerald-600"
                                    >
                                      <PlusCircle size={16} />
                                    </button>
                                  </div>
                                </div>

                                <div className="bg-white border border-slate-200 rounded-[10px] p-2.5 flex flex-col justify-between">
                                  <span className="text-[12px] text-[#64748B] block mb-1">Entregue / Comprado</span>
                                  <div className="flex items-center justify-between">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUpdateItemQuantities(
                                          item.id,
                                          { qtyDelivered: Math.max(0, item.qtyDelivered - 1) },
                                          "Entrega Desfeita",
                                          `A quantidade entregue do presente "${item.product_name}" foi atualizada para ${Math.max(0, item.qtyDelivered - 1)}.`,
                                          "order_changed"
                                        )
                                      }
                                      className="text-[#64748B] hover:text-rose-600"
                                    >
                                      <MinusCircle size={16} />
                                    </button>
                                    <span className="text-[13px] font-semibold text-[#0F2C59]">{item.qtyDelivered}</span>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const nextCount = item.qtyDelivered + 1;
                                        const name = await appPrompt({
                                          title: "Registrar entrega / compra",
                                          message: "Insira o nome do comprador que adquiriu este presente:",
                                          defaultValue: item.giftedBy || "",
                                          placeholder: "Nome do comprador",
                                          confirmText: "Confirmar"
                                        });
                                        if (name === null) return;
                                        handleUpdateItemQuantities(
                                          item.id,
                                          {
                                            qtyDelivered: nextCount,
                                            giftedBy: name.trim() || item.giftedBy || "Convidado"
                                          },
                                          "Presente Entregue",
                                          `Uma unidade do presente "${item.product_name}" foi marcada como comprada/entregue por "${name.trim() || 'Convidado'}".`,
                                          "delivery"
                                        );
                                      }}
                                      className="text-[#64748B] hover:text-emerald-600"
                                    >
                                      <PlusCircle size={16} />
                                    </button>
                                  </div>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                                <div>
                                  <label className="admin-form-label">Status dominante</label>
                                  <select
                                    value={item.status || "disponivel"}
                                    onChange={(e) => {
                                      const status = e.target.value as any;
                                      handleUpdateItemQuantities(
                                        item.id,
                                        { status },
                                        "Status Modificado",
                                        `O status do presente "${item.product_name}" foi modificado manualmente para "${status}".`,
                                        status === "reservado" ? "reservation" : status === "presenteado" ? "delivery" : "cancellation"
                                      );
                                    }}
                                    className="admin-form-select"
                                  >
                                    <option value="disponivel">Disponível</option>
                                    <option value="reservado">Reservado</option>
                                    <option value="presenteado">Presenteado / Entregue</option>
                                  </select>
                                </div>

                                <div className="flex flex-col justify-end">
                                  {item.status === "reservado" && (
                                    <div>
                                      <label className="admin-form-label">Nome do convidado</label>
                                      <input
                                        type="text"
                                        placeholder="Nome de quem reservou"
                                        value={item.reservedBy || ""}
                                        onChange={(e) =>
                                          handleUpdateItemQuantities(
                                            item.id,
                                            { reservedBy: e.target.value },
                                            "Nome de Reserva Atualizado",
                                            `O nome da pessoa que reservou o presente "${item.product_name}" foi atualizado para "${e.target.value}".`,
                                            "order_changed"
                                          )
                                        }
                                        className="admin-form-input"
                                      />
                                    </div>
                                  )}

                                  {item.status === "presenteado" && (
                                    <div>
                                      <label className="admin-form-label">Nome do comprador</label>
                                      <input
                                        type="text"
                                        placeholder="Nome de quem presenteou"
                                        value={item.giftedBy || ""}
                                        onChange={(e) =>
                                          handleUpdateItemQuantities(
                                            item.id,
                                            { giftedBy: e.target.value },
                                            "Nome de Comprador Atualizado",
                                            `O nome do comprador do presente "${item.product_name}" foi atualizado para "${e.target.value}".`,
                                            "order_changed"
                                          )
                                        }
                                        className="admin-form-input"
                                      />
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}

                          {sortedAndFilteredListProducts.length === 0 && (
                            <div className="admin-glass-surface rounded-[12px] p-6 text-center text-[#64748B]">
                              <Package size={28} className="mx-auto mb-2 opacity-40" />
                              <h4 className="text-[14px] font-semibold text-[#0F2C59]">Nenhum presente na lista</h4>
                              <p className="text-[12px] text-[#64748B] mt-0.5">Use o campo acima para buscar e incluir novos presentes.</p>
                            </div>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  )}

                  {/* ABA 3: HISTÓRICO */}
                  {sidebarTab === "timeline" && (
                    <motion.div
                      key="timeline-tab"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      className="space-y-4"
                    >
                      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                        <div className="border-b border-slate-100 pb-2">
                          <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap flex items-center gap-2">
                            <Clock size={16} /> Histórico de alterações
                          </h3>
                          <p className="text-[12px] text-[#64748B] mt-0.5">
                            Linha do tempo detalhada registrando criação, inclusões, reservas, entregas e encerramentos
                          </p>
                        </div>

                        <div className="relative pl-6 border-l-2 border-slate-200 space-y-4 ml-2 py-1">
                          {activeSelectedList.history && activeSelectedList.history.length > 0 ? (
                            activeSelectedList.history.map((log) => (
                              <div key={log.id} className="relative">
                                <span className="absolute -left-[31px] top-1 flex h-4 w-4 items-center justify-center rounded-full bg-white border-2 border-[#0F2C59] ring-4 ring-white">
                                  {log.type === "created" && <Gift size={9} className="text-[#0F2C59]" />}
                                  {log.type === "product_added" && <Plus size={9} className="text-emerald-600" />}
                                  {log.type === "product_removed" && <Trash2 size={9} className="text-rose-600" />}
                                  {log.type === "reservation" && <Sparkles size={9} className="text-amber-600" />}
                                  {log.type === "cancellation" && <X size={9} className="text-rose-600" />}
                                  {log.type === "delivery" && <Check size={9} className="text-blue-600" />}
                                  {log.type === "ended" && <CheckCircle size={9} className="text-[#A88334]" />}
                                  {(!["created", "product_added", "product_removed", "reservation", "cancellation", "delivery", "ended"].includes(log.type)) && (
                                    <Clock size={9} className="text-[#64748B]" />
                                  )}
                                </span>

                                <div className="space-y-1">
                                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                                    <h4 className="text-[13px] font-semibold text-[#0F2C59]">{log.title}</h4>
                                    <span className="text-[12px] text-[#64748B] tabular-nums">
                                      {safeFormat(log.timestamp, "dd/MM/yyyy HH:mm") || "—"}
                                    </span>
                                  </div>
                                  <p className="text-[12px] text-[#1B2537] leading-relaxed bg-slate-50/80 p-2.5 rounded-[10px] border border-slate-200/80">
                                    {log.description}
                                  </p>
                                </div>
                              </div>
                            ))
                          ) : (
                            <div className="relative">
                              <span className="absolute -left-[31px] top-1 flex h-4 w-4 items-center justify-center rounded-full bg-white border-2 border-[#0F2C59] ring-4 ring-white">
                                <Gift size={9} className="text-[#0F2C59]" />
                              </span>
                              <div className="space-y-1">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                                  <h4 className="text-[13px] font-semibold text-[#0F2C59]">Lista criada</h4>
                                  <span className="text-[12px] text-[#64748B] tabular-nums">
                                    {safeFormat(activeSelectedList.createdAt, "dd/MM/yyyy HH:mm") || "Data da criação original"}
                                  </span>
                                </div>
                                <p className="text-[12px] text-[#1B2537] leading-relaxed bg-slate-50/80 p-2.5 rounded-[10px] border border-slate-200/80">
                                  A lista de presentes "{activeSelectedList.listName}" foi registrada com o código único {activeSelectedList.code}.
                                </p>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  )}
          </AnimatePresence>
        )}
      </AdminDrawer>
    </div>
  );
});

// Simple icon helpers representing Slider/Info icon without unnecessary external imports
const SlidersIcon: React.FC<{ size: number }> = ({ size }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="4" y1="21" x2="4" y2="14" />
    <line x1="4" y1="10" x2="4" y2="3" />
    <line x1="12" y1="21" x2="12" y2="12" />
    <line x1="12" y1="8" x2="12" y2="3" />
    <line x1="20" y1="21" x2="20" y2="16" />
    <line x1="20" y1="12" x2="20" y2="3" />
    <line x1="2" y1="14" x2="6" y2="14" />
    <line x1="10" y1="8" x2="14" y2="8" />
    <line x1="18" y1="16" x2="22" y2="16" />
  </svg>
);

const InfoIcon: React.FC<{ size: number }> = ({ size }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="16" x2="12" y2="12" />
    <line x1="12" y1="8" x2="12.01" y2="8" />
  </svg>
);
