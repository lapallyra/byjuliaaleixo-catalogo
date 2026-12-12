import React, { useState, useEffect, useMemo, useRef } from "react";
import { Search, Plus, X, Calendar, Loader2, Save, User, Minus, Trash2, ShoppingCart, Truck, ArrowLeft } from "lucide-react";
import { Product, Customer, Order, CompanyId, CartItem, OrderOperationType, OrderPayment } from "../../types";
import { addCustomer } from "../../services/firebaseService";
import { safeFormatISO, safeToISOString, addBusinessDays } from "../../lib/dateUtils";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { useAuth } from "../AuthProvider";

interface OrderWizardModalProps {
  products: Product[];
  customers: Customer[];
  companyId?: CompanyId;
  onClose: () => void;
  onSave: (orderData: Partial<Order>) => Promise<any>;
  initialCustomerId?: string;
  isPage?: boolean;
}

export const OrderWizardModal: React.FC<OrderWizardModalProps> = ({
  products,
  customers,
  companyId,
  onClose,
  onSave,
  initialCustomerId,
  isPage = false,
}) => {
  const orchestrator = useAdminOrchestrator();
  const { isTempTestSession, adminToken } = useAuth();
  const [selectedAtelier, setSelectedAtelier] = useState<CompanyId>(companyId || "pallyra");
  // --- Form State ---
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(initialCustomerId || null);
  const [customerSearch, setCustomerSearch] = useState("");
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const [orderDate, setOrderDate] = useState(safeFormatISO(new Date(), "yyyy-MM-dd"));
  const [operationType, setOperationType] = useState<OrderOperationType>("sale");
  const [investmentPurpose, setInvestmentPurpose] = useState("");
  const [status, setStatus] = useState<Order["status"]>("quote");
  const [origin, setOrigin] = useState("Vitrine");
  const [customOrigins, setCustomOrigins] = useState<string[]>([]);
  const [isAddingOrigin, setIsAddingOrigin] = useState(false);
  const [newOrigin, setNewOrigin] = useState("");

  const handleAddOrigin = () => {
    if (newOrigin.trim() && !customOrigins.includes(newOrigin.trim())) {
      setCustomOrigins(prev => [...prev, newOrigin.trim()]);
      setOrigin(newOrigin.trim());
      setNewOrigin("");
      setIsAddingOrigin(false);
    }
  };

  const [productionDate, setProductionDate] = useState("");
  const [deliveryDate, setDeliveryDate] = useState(() => addBusinessDays(new Date(), 10));

  const [description, setDescription] = useState("");
  const [responsible, setResponsible] = useState("");
  const [priority, setPriority] = useState<Order["priority"]>("normal");

  const [customizationName, setCustomizationName] = useState("");
  const [customizationTheme, setCustomizationTheme] = useState("");
  const [customizationColors, setCustomizationColors] = useState("");
  const [customizationArtText, setCustomizationArtText] = useState("");
  const [customizationEventDate, setCustomizationEventDate] = useState("");
  const [customizationNotes, setCustomizationNotes] = useState("");

  const [items, setItems] = useState<CartItem[]>([]);
  const [deliveryType, setDeliveryType] = useState<"retirada" | "delivery" | "shipping">("retirada");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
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
    return [
      { id: "Vitrine", label: "🟠 Vitrine" },
      { id: "WhatsApp", label: "🟢 WhatsApp" },
      { id: "Instagram", label: "🔵 Instagram" },
      { id: "Facebook", label: "🟣 Facebook" },
      { id: "Shopee", label: "🟡 Shopee" },
      { id: "Mercado Livre", label: "⚫ Mercado Livre" },
      { id: "Loja Física", label: "🟤 Loja Física" },
      { id: "Manual", label: "⚪ Manual" },
      ...customOrigins.map(o => ({ id: o, label: `⚪ ${o}` }))
    ];
  }, [customOrigins]);

  const filteredCustomers = useMemo(() => {
    if (!customerSearch) return allCustomers.slice(0, 5); // Show first 5 if empty
    const q = customerSearch.toLowerCase();
    return allCustomers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.cpfCnpj && c.cpfCnpj.includes(q)) ||
        (c.contact && c.contact.includes(q))
    ).slice(0, 10);
  }, [allCustomers, customerSearch]);

  const filteredProducts = useMemo(() => {
    if (!productSearch) {
      return products.filter(p => !selectedAtelier || (p.companyId || p.company) === selectedAtelier).slice(0, 12);
    }
    const q = productSearch.toLowerCase();
    return products.filter((p) => p.product_name.toLowerCase().includes(q) || (p.code && p.code.toLowerCase().includes(q))).slice(0, 15);
  }, [products, productSearch, selectedAtelier]);

  const selectedCustomer = useMemo(() => {
    return allCustomers.find((c) => c.id === selectedCustomerId) || null;
  }, [allCustomers, selectedCustomerId]);

  useEffect(() => {
    if (selectedCustomer) {
      if (!customerSearch) {
        setCustomerSearch(selectedCustomer.name || "");
      }
      const addr = formatCustomerAddress(selectedCustomer);
      if (addr && !deliveryAddress.trim()) {
        setDeliveryAddress(addr);
      }
    }
  }, [selectedCustomer]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
      if (productDropdownRef.current && !productDropdownRef.current.contains(event.target as Node)) {
        setIsProductDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleAddProduct = (product: Product) => {
    setItems(prev => {
      const existing = prev.find(i => i.id === product.id);
      if (existing) {
        return prev.map(i => i.id === product.id ? { ...i, quantity: i.quantity + 1 } : i);
      }
      const initialPrice = Number(product.current_price ?? product.retail_price ?? product.price ?? 0);
      return [...prev, { ...product, quantity: 1, productId: product.id, current_price: initialPrice, retail_price: initialPrice }];
    });
    setProductSearch("");
    setIsProductDropdownOpen(false);
  };

  const handleUpdateItemQuantity = (id: string, delta: number) => {
    setItems(prev => prev.map(i => {
      if (i.id === id) {
        const newQ = Math.max(1, i.quantity + delta);
        return { ...i, quantity: newQ };
      }
      return i;
    }));
  };

  const handleUpdateItemPrice = (id: string, price: number) => {
    const cleanPrice = Math.max(0, isNaN(price) ? 0 : price);
    setItems(prev => prev.map(i => (
      i.id === id ? { ...i, current_price: cleanPrice, retail_price: cleanPrice } : i
    )));
  };

  const handleRemoveItem = (id: string) => {
    setItems(prev => prev.filter(i => i.id !== id));
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustomer.name) return;
    setIsRegisteringCustomer(true);
    try {
      let customerId: string | undefined;
      // [TEMPORÁRIO PARA TESTE] Cadastro rápido de cliente em sessão local de teste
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
            companyId: selectedAtelier,
            status: "Ativo",
            totalSpent: 0,
            ordersCount: 0,
          }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok || !payload?.success) throw new Error(payload?.error || "Erro ao cadastrar cliente.");
        customerId = payload.customerId;
        createdObj = payload.customer || {
          id: customerId!,
          name: newCustomer.name,
          contact: newCustomer.contact,
          companyId: selectedAtelier,
          status: "Ativo",
          totalSpent: 0,
          ordersCount: 0,
        } as Customer;
      } else {
        customerId = await addCustomer({
          ...newCustomer,
          companyId: selectedAtelier,
          status: "Ativo",
          totalSpent: 0,
          ordersCount: 0,
        });
        if (customerId) {
          createdObj = {
            id: customerId,
            name: newCustomer.name,
            contact: newCustomer.contact,
            companyId: selectedAtelier,
            status: "Ativo",
            totalSpent: 0,
            ordersCount: 0,
          } as Customer;
        }
      }
      if (customerId) {
        if (createdObj) {
          setCreatedCustomersFallback(prev => [...prev, createdObj!]);
        }
        setSelectedCustomerId(customerId);
        setCustomerSearch(newCustomer.name);
        setFormError(null);
        setIsNewCustomerModalOpen(false);
        setNewCustomer({ name: "", contact: "" });
      }
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao cadastrar cliente.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: ((typeof window !== 'undefined' && (window as any).companyId) || 'company_1') as any,
      data: { success: false, title: 'Erro' }
    });
    } finally {
      setIsRegisteringCustomer(false);
    }
  };

  const subtotalItems = useMemo(() => {
    return items.reduce((acc, item) => acc + (item.quantity * Number(item.current_price ?? item.retail_price ?? item.price ?? 0)), 0);
  }, [items]);

  const finalOrderTotal = useMemo(() => {
    return Math.max(0, subtotalItems - discount + shippingCost);
  }, [subtotalItems, discount, shippingCost]);

  const totalPaidSum = useMemo(() => {
    return payments.reduce((sum, p) => sum + (p.amount || 0), 0);
  }, [payments]);

  const barterPaidSum = useMemo(() => {
    return payments.filter(p => p.method === 'barter' || p.method?.toLowerCase() === 'permuta').reduce((sum, p) => sum + (p.amount || 0), 0);
  }, [payments]);

  const cashPaidSum = useMemo(() => {
    return Math.max(0, totalPaidSum - barterPaidSum);
  }, [totalPaidSum, barterPaidSum]);

  const remainingOrderBalance = useMemo(() => {
    return Math.max(0, finalOrderTotal - totalPaidSum);
  }, [finalOrderTotal, totalPaidSum]);

  const handleAddPayment = () => {
    setPaymentError(null);
    const amountNum = typeof currentPaymentAmount === 'number' ? currentPaymentAmount : parseFloat(currentPaymentAmount || "0");
    if (!amountNum || isNaN(amountNum) || amountNum <= 0) {
      setPaymentError("Informe um valor de pagamento válido maior que zero.");
      return;
    }
    if (currentPaymentMethod === 'barter' && !currentBarterDescription.trim()) {
      setPaymentError("A descrição do que foi recebido é obrigatória para pagamentos em Permuta.");
      return;
    }

    const newPay: OrderPayment = {
      id: Date.now().toString(),
      date: new Date().toISOString().split('T')[0],
      amount: amountNum,
      method: currentPaymentMethod,
      description: currentPaymentMethod === 'barter' ? currentBarterDescription.trim() : undefined,
      notes: ""
    };

    setPayments(prev => [...prev, newPay]);
    setCurrentPaymentAmount("");
    setCurrentBarterDescription("");
  };

  const handleRemovePayment = (id: string) => {
    setPayments(prev => prev.filter(p => p.id !== id));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!selectedCustomerId) {
      const msg = "Por favor, selecione ou cadastre um cliente.";
      setFormError(msg);
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: msg,
        priority: 'HIGH',
        customerName: '',
        productName: '',
        companyId: ((typeof window !== 'undefined' && (window as any).companyId) || 'company_1') as any,
        data: { success: false, title: 'Aviso' }
      });
      return;
    }

    if (deliveryType !== "retirada") {
      const addr = deliveryAddress.trim();
      if (!addr) {
        const msg = "O endereço é obrigatório para pedidos com entrega ou envio.";
        setFormError(msg);
        return;
      }
      const segments = addr.split(",").map(s => s.trim()).filter(Boolean);
      if (segments.length < 3 || addr.length < 15) {
        const msg = "Endereço incompleto. Informe Rua, Número, Bairro e Cidade separados por vírgula.";
        setFormError(msg);
        return;
      }
    }

    setIsSaving(true);
    try {
      const subtotal = items.reduce((acc, item) => acc + (item.quantity * Number(item.current_price ?? item.retail_price ?? item.price ?? 0)), 0);
      const total = Math.max(0, subtotal - discount + shippingCost);

      let finalPayments = [...payments];
      const pendingAmount = typeof currentPaymentAmount === 'number' ? currentPaymentAmount : parseFloat(currentPaymentAmount || "0");
      if (pendingAmount && pendingAmount > 0) {
        if (currentPaymentMethod === 'barter' && !currentBarterDescription.trim()) {
          setPaymentError("A descrição do que foi recebido é obrigatória para o pagamento em Permuta.");
          setIsSaving(false);
          return;
        }
        finalPayments.push({
          id: Date.now().toString(),
          date: new Date().toISOString().split('T')[0],
          amount: pendingAmount,
          method: currentPaymentMethod,
          description: currentPaymentMethod === 'barter' ? currentBarterDescription.trim() : undefined,
          notes: ""
        });
      }

      const calculatedTotalPaid = finalPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
      const isInvestment = operationType === 'investment';
      const primaryMethod = isInvestment && finalPayments.length === 0
        ? 'Investimento'
        : (finalPayments.length === 1 
            ? (finalPayments[0].method === 'barter' ? 'Permuta' : finalPayments[0].method)
            : (finalPayments.length > 1 ? 'Múltiplos' : 'Não informado'));

      const calculatedPaymentStatus = isInvestment && finalPayments.length === 0
        ? 'paid'
        : (calculatedTotalPaid >= total - 0.01 ? 'paid' : (calculatedTotalPaid > 0 ? 'partial' : 'pending'));

      const orderData: Partial<Order> = {
        companyId: selectedAtelier,
        operationType,
        investmentPurpose: isInvestment ? (investmentPurpose.trim() || "Divulgação / Parceria") : undefined,
        customerName: selectedCustomer?.name || customerSearch.trim() || "",
        customerCpfCnpj: selectedCustomer?.cpfCnpj || "",
        contact: selectedCustomer?.contact || "",
        deliveryType,
        address: deliveryType !== "retirada" ? deliveryAddress.trim() : (formatCustomerAddress(selectedCustomer) || ""),
        status,
        marketplace: origin,
        deliveryDate: deliveryDate,
        observations: description + (productionDate ? `\n[Previsão Produção]: ${productionDate}` : ""),
        items: items,
        shippingCost: shippingCost,
        discount: discount,
        payments: finalPayments,
        hasSignal: calculatedTotalPaid > 0,
        signalValue: calculatedTotalPaid,
        paymentMethod: primaryMethod,
        paymentStatus: calculatedPaymentStatus,
        total: total,
        createdAt: safeToISOString(orderDate),
        isWholesale: false,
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
      type: 'FEEDBACK',
      message: "Erro ao salvar o pedido.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: ((typeof window !== 'undefined' && (window as any).companyId) || 'company_1') as any,
      data: { success: false, title: 'Erro' }
    });
    } finally {
      setIsSaving(false);
    }
  };

  if (isPage) {
    return (
      <div className="w-full max-w-[1500px] mx-auto pb-12 animate-in fade-in duration-200 px-2 sm:px-3">
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm flex flex-col overflow-hidden relative">
          {/* Header */}
          <div className="bg-white border-b border-slate-100 p-4 md:p-6 shrink-0 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="p-2.5 rounded-xl hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition-all border border-slate-200 flex items-center gap-1.5 text-xs font-bold"
                title="Voltar para Pedidos"
              >
                <ArrowLeft size={16} />
                <span>Voltar</span>
              </button>
              <div>
                <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-pink-500">
                  <span>Pedidos</span>
                  <span>/</span>
                  <span>Novo Pedido</span>
                </div>
                <h2 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight">
                  Novo Pedido
                </h2>
                <p className="text-xs font-medium text-slate-500 mt-0.5">
                  Cadastre um novo pedido para iniciar o fluxo de produção.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-all border border-slate-200"
            >
              <X size={18} />
            </button>
          </div>

          {/* Content */}
          <form id="new-order-form" onSubmit={handleSave} className="p-4 md:p-8 space-y-6">
            {formError && (
              <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                {formError}
              </div>
            )}
            {/* Section: Dados do Pedido */}
            <div className="bg-slate-50/70 border border-slate-200/80 rounded-[20px] p-5 md:p-6 shadow-xs">
              <h3 className="text-xs font-bold text-slate-600 uppercase tracking-widest block border-b border-slate-200/80 pb-2 mb-6">
                Dados do Pedido
              </h3>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Cliente */}
                <div className="space-y-1 relative" ref={dropdownRef}>
                  <label className="text-[11px] font-bold text-slate-600 block">
                    Cliente <span className="text-pink-500">*</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                      <input
                        type="text"
                        placeholder="Digite para buscar..."
                        className="w-full bg-white border border-slate-200 rounded-xl pl-10 pr-4 py-3 text-sm outline-none focus:border-pink-500 focus:ring-1 focus:ring-pink-500/20 transition-all text-slate-800 font-medium"
                        value={customerSearch}
                        onChange={(e) => {
                          setCustomerSearch(e.target.value);
                          setSelectedCustomerId(null);
                          setIsDropdownOpen(true);
                          setFormError(null);
                        }}
                        onFocus={() => setIsDropdownOpen(true)}
                        required={!selectedCustomerId}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsNewCustomerModalOpen(true)}
                      className="p-3 bg-pink-50 hover:bg-pink-100 text-pink-600 rounded-xl border border-pink-200 transition-all shadow-xs"
                      title="Cadastrar Novo Cliente"
                    >
                      <Plus size={18} />
                    </button>
                  </div>

                  {/* Dropdown Results */}
                  {isDropdownOpen && (
                    <div className="absolute left-0 right-0 top-full mt-2 bg-white rounded-2xl shadow-xl border border-slate-200 py-2 z-50 max-h-60 overflow-y-auto">
                      {filteredCustomers.length > 0 ? (
                        filteredCustomers.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              setSelectedCustomerId(c.id!);
                              setCustomerSearch(c.name);
                              const addr = formatCustomerAddress(c);
                              if (addr) setDeliveryAddress(addr);
                              setFormError(null);
                              setIsDropdownOpen(false);
                            }}
                            className="w-full px-4 py-3 text-left hover:bg-pink-50/50 flex flex-col gap-0.5 border-b border-slate-50 last:border-0"
                          >
                            <span className="font-bold text-xs text-slate-800">{c.name}</span>
                            <span className="text-[10px] text-slate-400">{c.contact || c.email || "Sem contato"}</span>
                          </button>
                        ))
                      ) : (
                        <div className="p-4 text-center">
                          <p className="text-xs text-slate-500 mb-2">Nenhum cliente encontrado.</p>
                          <button
                            type="button"
                            onClick={() => {
                              setIsDropdownOpen(false);
                              setNewCustomer((prev) => ({ ...prev, name: customerSearch }));
                              setIsNewCustomerModalOpen(true);
                            }}
                            className="text-xs font-bold text-pink-600 hover:underline"
                          >
                            + Cadastrar "{customerSearch}"
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  {selectedCustomerId && (
                    <p className="text-[10px] text-emerald-600 font-bold mt-1">✓ Cliente selecionado</p>
                  )}
                </div>

                {/* Data do Pedido */}
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">Data do Pedido</label>
                  <div className="relative">
                    <Calendar className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                    <input
                      type="date"
                      className="w-full bg-white border border-slate-200 rounded-xl pl-10 pr-4 py-3 text-sm outline-none focus:border-pink-500 transition-all text-slate-800 font-medium"
                      value={orderDate}
                      onChange={(e) => setOrderDate(e.target.value)}
                    />
                  </div>
                  <p className="text-[10px] text-slate-400">Altere apenas se o pedido for retroativo.</p>
                </div>

                {/* Status Inicial */}
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">
                    Status Inicial <span className="text-pink-500">*</span>
                  </label>
                  <select
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-pink-500 transition-all text-slate-800 font-medium"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as any)}
                  >
                    <option value="quote">Orçamento</option>
                    <option value="pending">Aguardando Pagamento</option>
                    <option value="paid">Confirmado / Pago</option>
                    <option value="production">Em Produção</option>
                  </select>
                </div>

                {/* Origem do Pedido */}
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">
                    Origem do Pedido <span className="text-pink-500">*</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      className="flex-1 bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-pink-500 transition-all text-slate-800 font-medium"
                      value={origin}
                      onChange={(e) => setOrigin(e.target.value)}
                    >
                      <option value="Vitrine">🟠 Vitrine</option>
                      <option value="WhatsApp">🟢 WhatsApp</option>
                      <option value="Instagram">🟣 Instagram</option>
                      <option value="Presencial">🔵 Presencial / Loja</option>
                      <option value="Indicação">🟡 Indicação</option>
                      {customOrigins.map((co) => (
                        <option key={co} value={co}>
                          ⚪ {co}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setIsAddingOrigin(true)}
                      className="p-3 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl transition-all"
                      title="Adicionar Origem Personalizada"
                    >
                      <Plus size={18} />
                    </button>
                  </div>
                  {isAddingOrigin && (
                    <div className="flex items-center gap-2 mt-2">
                      <input
                        type="text"
                        placeholder="Nome da nova origem..."
                        className="flex-1 bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs outline-none focus:border-pink-500 text-slate-800"
                        value={newOrigin}
                        onChange={(e) => setNewOrigin(e.target.value)}
                      />
                      <button
                        type="button"
                        onClick={handleAddOrigin}
                        className="px-3 py-1.5 bg-pink-500 text-white rounded-xl text-xs font-bold"
                      >
                        Salvar
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsAddingOrigin(false)}
                        className="p-1.5 text-slate-400 hover:text-slate-600 text-xs"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  )}
                </div>

                {/* Ateliê / Marca do Pedido */}
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">
                    Ateliê Responsável <span className="text-pink-500">*</span>
                  </label>
                  <select
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-pink-500 transition-all text-slate-800 font-medium"
                    value={selectedAtelier}
                    onChange={(e) => setSelectedAtelier(e.target.value as CompanyId)}
                  >
                    <option value="pallyra">Pallyra</option>
                    <option value="guennita">Guennita</option>
                    <option value="mimada">Mimada</option>
                    <option value="tuttymimo">Tuttymimo</option>
                    <option value="madrinha">Madrinha</option>
                  </select>
                </div>
              </div>

              {/* Tipo de Operação */}
              <div className="mt-6 pt-6 border-t border-slate-200/80">
                <label className="text-[11px] font-bold text-slate-600 block mb-3">
                  Tipo de Operação <span className="text-pink-500">*</span>
                </label>
                <div className="grid grid-cols-3 gap-3">
                  {[
                    { id: "sale", label: "Venda", desc: "Operação comercial normal de venda." },
                    { id: "investment", label: "🎁 Investimento", desc: "Brindes, parcerias, marketing." },
                    { id: "barter", label: "Permuta", desc: "Troca de produtos ou serviços." },
                  ].map((op) => (
                    <button
                      key={op.id}
                      type="button"
                      onClick={() => setOperationType(op.id as any)}
                      className={`p-3.5 rounded-xl border text-left transition-all ${
                        operationType === op.id
                          ? "bg-slate-900 border-slate-900 text-white shadow-sm"
                          : "bg-white border-slate-200 text-slate-700 hover:border-slate-300"
                      }`}
                    >
                      <div className="font-bold text-xs">{op.label}</div>
                      <div className={`text-[10px] mt-0.5 line-clamp-1 ${operationType === op.id ? "text-slate-300" : "text-slate-400"}`}>
                        {op.desc}
                      </div>
                    </button>
                  ))}
                </div>

                {operationType === "investment" && (
                  <div className="mt-4 space-y-1 animate-in fade-in duration-200">
                    <label className="text-[11px] font-bold text-slate-600 block">
                      Finalidade do Investimento <span className="text-pink-500">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="Ex: Parceria com influencer, degustação para noiva..."
                      className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs outline-none focus:border-pink-500 text-slate-800"
                      value={investmentPurpose}
                      onChange={(e) => setInvestmentPurpose(e.target.value)}
                      required
                    />
                  </div>
                )}
              </div>

              {/* Responsável */}
              <div className="mt-6 space-y-1">
                <label className="text-[11px] font-bold text-slate-600 block">Responsável</label>
                <div className="relative">
                  <User className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                  <input
                    type="text"
                    placeholder="Nome do responsável..."
                    className="w-full bg-white border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-xs outline-none focus:border-pink-500 text-slate-800 font-medium"
                    value={responsible}
                    onChange={(e) => setResponsible(e.target.value)}
                  />
                </div>
              </div>
            </div>

            {/* Section: Personalização */}
            <div className="bg-slate-50/70 border border-slate-200/80 rounded-[20px] p-5 md:p-6 shadow-xs">
              <h3 className="text-xs font-bold text-slate-600 uppercase tracking-widest block border-b border-slate-200/80 pb-2 mb-6">
                Personalização
              </h3>
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">Nome para Personalização</label>
                  <input
                    type="text"
                    placeholder="Nome do aniversariante, casal, etc."
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs outline-none focus:border-pink-500 text-slate-800"
                    value={customizationName}
                    onChange={(e) => setCustomizationName(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">Tema</label>
                  <input
                    type="text"
                    placeholder="Tema da festa ou evento..."
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs outline-none focus:border-pink-500 text-slate-800"
                    value={customizationTheme}
                    onChange={(e) => setCustomizationTheme(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">Cores Principais</label>
                  <input
                    type="text"
                    placeholder="Ex: Rosa seco, dourado e branco"
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs outline-none focus:border-pink-500 text-slate-800"
                    value={customizationColors}
                    onChange={(e) => setCustomizationColors(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">Data do Evento</label>
                  <input
                    type="date"
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs outline-none focus:border-pink-500 text-slate-800"
                    value={customizationEventDate}
                    onChange={(e) => setCustomizationEventDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="mt-4 space-y-1">
                <label className="text-[11px] font-bold text-slate-600 block">Texto / Frase da Arte</label>
                <textarea
                  rows={2}
                  placeholder="Frase ou texto que irá na arte..."
                  className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs outline-none focus:border-pink-500 text-slate-800"
                  value={customizationArtText}
                  onChange={(e) => setCustomizationArtText(e.target.value)}
                />
              </div>

              <div className="mt-4 space-y-1">
                <label className="text-[11px] font-bold text-slate-600 block">Observações Gerais</label>
                <textarea
                  rows={2}
                  placeholder="Informações adicionais relevantes para a produção..."
                  className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs outline-none focus:border-pink-500 text-slate-800"
                  value={customizationNotes}
                  onChange={(e) => setCustomizationNotes(e.target.value)}
                />
              </div>
            </div>

            {/* Section: Produtos e Itens */}
            <div className="bg-slate-50/70 border border-slate-200/80 rounded-[20px] p-5 md:p-6 shadow-xs">
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-2 mb-6">
                <h3 className="text-xs font-bold text-slate-600 uppercase tracking-widest block">
                  Produtos / Itens do Pedido
                </h3>
                <span className="text-xs font-bold text-pink-600">
                  Total Itens: {items.reduce((acc, i) => acc + i.quantity, 0)}
                </span>
              </div>

              {/* Product Search Input */}
              <div className="space-y-1 relative mb-4" ref={productDropdownRef}>
                <label className="text-[11px] font-bold text-slate-600 block">
                  Buscar Produto no Catálogo
                </label>
                <div className="relative">
                  <ShoppingCart className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                  <input
                    type="text"
                    placeholder="Digite o nome ou código do produto..."
                    className="w-full bg-white border border-slate-200 rounded-xl pl-10 pr-4 py-3 text-sm outline-none focus:border-pink-500 focus:ring-1 focus:ring-pink-500/20 transition-all text-slate-800 font-medium"
                    value={productSearch}
                    onChange={(e) => {
                      setProductSearch(e.target.value);
                      setIsProductDropdownOpen(true);
                    }}
                    onFocus={() => setIsProductDropdownOpen(true)}
                  />
                </div>
                {isProductDropdownOpen && (
                  <div className="absolute left-0 right-0 top-full mt-2 bg-white rounded-2xl shadow-xl border border-slate-200 py-2 z-40 max-h-60 overflow-y-auto">
                    {filteredProducts.length === 0 ? (
                      <div className="p-4 text-xs text-slate-400 text-center">
                        Nenhum produto encontrado.
                      </div>
                    ) : (
                      filteredProducts.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleAddProduct(p)}
                          className="w-full px-4 py-2.5 text-left hover:bg-pink-50/50 flex items-center justify-between border-b border-slate-50 last:border-0"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-xs text-slate-800 truncate">{p.product_name}</p>
                            <p className="text-[10px] text-slate-400">{p.code || "Sem código"}</p>
                          </div>
                          <span className="font-bold text-xs text-pink-600 shrink-0 ml-3">
                            R$ {Number(p.current_price ?? p.retail_price ?? p.price ?? 0).toFixed(2).replace(".", ",")}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Quick Product selector */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                {products.filter(p => !selectedAtelier || (p.companyId || p.company) === selectedAtelier).slice(0, 8).map((product) => (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => handleAddProduct(product)}
                    className="p-3 bg-white border border-slate-200 hover:border-pink-400 rounded-xl text-left flex items-center justify-between group transition-all"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-pink-50 flex items-center justify-center text-pink-500 font-bold text-xs shrink-0">
                        📦
                      </div>
                      <div>
                        <p className="font-bold text-xs text-slate-800 group-hover:text-pink-600 transition-colors">
                          {product.product_name}
                        </p>
                        <p className="text-[10px] text-slate-400">
                          R$ {Number(product.current_price ?? product.retail_price ?? product.price ?? 0).toFixed(2).replace(".", ",")}
                        </p>
                      </div>
                    </div>
                    <Plus size={16} className="text-slate-400 group-hover:text-pink-500" />
                  </button>
                ))}
              </div>

              {/* Cart Items List */}
              {items.length > 0 ? (
                <div className="space-y-3">
                  {items.map((item, idx) => {
                    const price = Number(item.current_price ?? item.retail_price ?? item.price ?? 0);
                    return (
                      <div
                        key={`${item.id}-${idx}`}
                        className="bg-white p-4 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3 sm:gap-4"
                      >
                        <div className="flex-1 min-w-[160px]">
                          <p className="font-bold text-xs text-slate-800 truncate">{item.product_name}</p>
                          <div className="flex items-center gap-1.5 mt-1">
                            <span className="text-[10px] text-slate-400 font-semibold">Unitário (R$):</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              aria-label={`Preço unitário ${item.product_name}`}
                              value={price}
                              onChange={(e) => handleUpdateItemPrice(item.id, parseFloat(e.target.value) || 0)}
                              className="w-24 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 outline-none focus:border-pink-500"
                            />
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleUpdateItemQuantity(item.id, -1)}
                            className="w-7 h-7 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center justify-center text-slate-600"
                          >
                            <Minus size={12} />
                          </button>
                          <span className="w-8 text-center font-bold text-xs text-slate-800">{item.quantity}</span>
                          <button
                            type="button"
                            onClick={() => handleUpdateItemQuantity(item.id, 1)}
                            className="w-7 h-7 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center justify-center text-slate-600"
                          >
                            <Plus size={12} />
                          </button>
                        </div>

                        <div className="w-24 text-right">
                          <p className="font-bold text-xs text-slate-900">
                            R$ {(price * item.quantity).toFixed(2).replace(".", ",")}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRemoveItem(item.id)}
                          className="p-1.5 text-slate-400 hover:text-rose-500 rounded-lg transition-colors"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-8 text-center bg-white rounded-xl border border-dashed border-slate-200">
                  <ShoppingCart size={28} className="mx-auto text-slate-300 mb-2" />
                  <p className="text-xs text-slate-500">Nenhum produto adicionado ao pedido.</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Selecione os produtos acima para compor o pedido.</p>
                </div>
              )}
            </div>

            {/* Section: Entrega / Retirada */}
            <div className="bg-slate-50/70 border border-slate-200/80 rounded-[20px] p-5 md:p-6 shadow-xs">
              <h3 className="text-xs font-bold text-slate-600 uppercase tracking-widest block border-b border-slate-200/80 pb-2 mb-6">
                Entrega / Retirada
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">
                    Modalidade de Entrega <span className="text-pink-500">*</span>
                  </label>
                  <select
                    value={deliveryType}
                    onChange={(e) => setDeliveryType(e.target.value as any)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-pink-500 transition-all text-slate-800 font-medium"
                  >
                    <option value="retirada">Retirada no Ateliê</option>
                    <option value="delivery">Delivery Local</option>
                    <option value="shipping">Envio (Correios / Transportadora)</option>
                  </select>
                </div>

                {deliveryType !== "retirada" && (
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-600 block">
                      Endereço Completo <span className="text-pink-500">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="Rua, Número, Bairro, Cidade"
                      value={deliveryAddress}
                      onChange={(e) => {
                        setDeliveryAddress(e.target.value);
                        setFormError(null);
                      }}
                      required
                      className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-pink-500 text-slate-800 font-medium"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Section: Valores e Pagamento */}
            <div className="bg-slate-50/70 border border-slate-200/80 rounded-[20px] p-5 md:p-6 shadow-xs space-y-6">
              <h3 className="text-xs font-bold text-slate-600 uppercase tracking-widest block border-b border-slate-200/80 pb-2">
                Valores e Pagamento
              </h3>
              
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">Frete (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0,00"
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs outline-none focus:border-pink-500 text-slate-800 font-bold"
                    value={shippingCost || ""}
                    onChange={(e) => setShippingCost(parseFloat(e.target.value) || 0)}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">Desconto (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0,00"
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs outline-none focus:border-pink-500 text-slate-800 font-bold"
                    value={discount || ""}
                    onChange={(e) => setDiscount(parseFloat(e.target.value) || 0)}
                  />
                </div>

                <div className="p-4 bg-white rounded-xl border border-slate-200 flex flex-col justify-center">
                  <span className="text-[10px] uppercase font-bold text-slate-400">
                    {operationType === "investment" ? "Valor Comercial Ref." : "Total do Pedido"}
                  </span>
                  <span className="text-xl font-black text-slate-900 mt-1">
                    R$ {finalOrderTotal.toFixed(2).replace(".", ",")}
                  </span>
                </div>
              </div>

              {/* Registro de Pagamentos */}
              <div className="space-y-3 pt-4 border-t border-slate-200/80">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Registrar Pagamentos / Quitação
                  </h4>
                  <span className="text-[11px] text-slate-400">
                    Permite pagamentos múltiplos (ex: PIX + Permuta)
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 bg-white border border-slate-200 rounded-2xl p-4">
                  <div className="sm:col-span-5 space-y-1">
                    <label className="text-[11px] font-bold text-slate-600 block">
                      Forma de Pagamento
                    </label>
                    <select
                      value={currentPaymentMethod}
                      onChange={(e) => setCurrentPaymentMethod(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-semibold outline-none focus:border-pink-500 text-slate-800"
                    >
                      <option value="Pix">Pix</option>
                      <option value="Dinheiro">Dinheiro</option>
                      <option value="Cartão de Débito">Cartão de Débito</option>
                      <option value="Cartão de Crédito">Cartão de Crédito</option>
                      <option value="Boleto">Boleto</option>
                      <option value="Transferência">Transferência</option>
                      <option value="barter">Permuta</option>
                      <option value="Outro">Outro</option>
                    </select>
                  </div>

                  <div className="sm:col-span-4 space-y-1">
                    <label className="text-[11px] font-bold text-slate-600 block">
                      {currentPaymentMethod === "barter" ? "Valor da Permuta (R$)" : "Valor Pago (R$)"}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={currentPaymentAmount}
                      onChange={(e) => {
                        setCurrentPaymentAmount(e.target.value === "" ? "" : parseFloat(e.target.value) || 0);
                        setPaymentError(null);
                      }}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-semibold outline-none focus:border-pink-500 text-slate-800"
                      placeholder="0,00"
                    />
                  </div>

                  <div className="sm:col-span-3 flex items-end">
                    <button
                      type="button"
                      onClick={handleAddPayment}
                      className="w-full py-2.5 px-3 bg-pink-500 hover:bg-pink-600 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1"
                    >
                      <Plus size={14} /> Adicionar
                    </button>
                  </div>

                  {currentPaymentMethod === "barter" && (
                    <div className="sm:col-span-12 space-y-1 bg-amber-50 border border-amber-200 rounded-xl p-3">
                      <label className="text-[11px] font-bold text-amber-900 block">
                        Descrição do que foi recebido <span className="text-pink-600">*</span>
                      </label>
                      <input
                        type="text"
                        placeholder="Ex: Divulgação no Instagram, Ensaio fotográfico..."
                        value={currentBarterDescription}
                        onChange={(e) => {
                          setCurrentBarterDescription(e.target.value);
                          setPaymentError(null);
                        }}
                        className="w-full bg-white border border-amber-300 rounded-lg px-3 py-2 text-xs font-medium text-gray-800 outline-none focus:border-amber-500"
                        required
                      />
                    </div>
                  )}

                  {paymentError && (
                    <div className="sm:col-span-12 text-[11px] font-bold text-rose-600 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">
                      {paymentError}
                    </div>
                  )}
                </div>

                {payments.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                      Pagamentos Adicionados ({payments.length})
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {payments.map((p) => {
                        const isBarter = p.method === "barter" || p.method?.toLowerCase() === "permuta";
                        return (
                          <div
                            key={p.id}
                            className={`flex items-start justify-between p-2.5 rounded-xl border ${
                              isBarter ? "bg-amber-50 border-amber-200 text-amber-950" : "bg-white border-slate-200 text-slate-800"
                            }`}
                          >
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full ${isBarter ? "bg-amber-200 text-amber-900" : "bg-pink-100 text-pink-700"}`}>
                                  {isBarter ? "Permuta" : p.method}
                                </span>
                                <span className="font-bold text-xs">
                                  R$ {p.amount.toFixed(2).replace(".", ",")}
                                </span>
                              </div>
                              {p.description && <p className="text-[11px] text-amber-900 pl-1">{p.description}</p>}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemovePayment(p.id)}
                              className="text-slate-400 hover:text-rose-500 p-1 rounded-lg"
                              title="Remover pagamento"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Resumo Financeiro Real-Time */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-2 md:grid-cols-3 gap-4 text-xs text-slate-700">
                <div>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Subtotal</p>
                  <p className="text-sm font-bold mt-0.5">R$ {subtotalItems.toFixed(2).replace(".", ",")}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold text-rose-500 uppercase tracking-wider">Desconto (-)</p>
                  <p className="text-sm font-bold text-rose-600 mt-0.5">- R$ {discount.toFixed(2).replace(".", ",")}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Frete (+)</p>
                  <p className="text-sm font-bold mt-0.5">R$ {shippingCost.toFixed(2).replace(".", ",")}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">Total Quitado (-)</p>
                  <p className="text-sm font-bold text-emerald-600 mt-0.5">- R$ {totalPaidSum.toFixed(2).replace(".", ",")}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    {operationType === "investment" ? "Saldo de Referência" : "Saldo Restante"}
                  </p>
                  <p className="text-sm font-bold mt-0.5">R$ {remainingOrderBalance.toFixed(2).replace(".", ",")}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Final</p>
                  <p className="text-sm font-black text-slate-900 mt-0.5">R$ {finalOrderTotal.toFixed(2).replace(".", ",")}</p>
                </div>
              </div>
            </div>

            {/* Section: Prazos e Descrição */}
            <div className="bg-slate-50/70 border border-slate-200/80 rounded-[20px] p-5 md:p-6 shadow-xs space-y-6">
              <h3 className="text-xs font-bold text-slate-600 uppercase tracking-widest block border-b border-slate-200/80 pb-2">
                Prazos e Observações
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">Previsão para Produção</label>
                  <input
                    type="date"
                    value={productionDate}
                    onChange={(e) => setProductionDate(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs outline-none focus:border-pink-500 text-slate-800 font-medium"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 block">Previsão de Entrega</label>
                  <input
                    type="date"
                    value={deliveryDate}
                    onChange={(e) => setDeliveryDate(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs outline-none focus:border-pink-500 text-slate-800 font-medium"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600 block">Descrição do Pedido</label>
                <textarea
                  rows={3}
                  placeholder="Detalhes adicionais, observações de entrega ou produção..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs outline-none focus:border-pink-500 text-slate-800"
                />
              </div>
            </div>
          </form>

          {/* Footer */}
          <div className="bg-white border-t border-slate-100 p-4 md:p-6 shrink-0 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-6 py-3 bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-xl font-bold text-xs uppercase tracking-wider transition-all shadow-xs"
            >
              Cancelar
            </button>
            <button
              form="new-order-form"
              type="submit"
              disabled={isSaving}
              className="flex items-center gap-2 px-8 py-3 bg-gradient-to-b from-pink-500 to-pink-600 hover:from-pink-600 hover:to-pink-700 text-white rounded-xl font-bold text-xs uppercase tracking-wider shadow-md transition-all disabled:opacity-50"
            >
              {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              Salvar Pedido
            </button>
          </div>
        </div>

        {/* Quick Add Customer Modal */}
        {isNewCustomerModalOpen && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/35 backdrop-blur-sm animate-in fade-in duration-150">
             <form onSubmit={handleCreateCustomer} className="bg-white border border-slate-200 w-full max-w-md rounded-[24px] p-6 shadow-2xl animate-in zoom-in-95 duration-150">
                <div className="flex justify-between items-center mb-6 border-b border-slate-100 pb-2">
                  <h3 className="text-base font-bold text-slate-800">Novo Cliente Rápido</h3>
                  <button type="button" onClick={() => setIsNewCustomerModalOpen(false)} className="text-gray-400 hover:text-slate-600">
                    <X size={18} />
                  </button>
                </div>

                <div className="space-y-4">
                   <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-600 block">Nome *</label>
                      <input 
                        required
                        type="text"
                        value={newCustomer.name}
                        onChange={e => setNewCustomer({...newCustomer, name: e.target.value})}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs outline-none focus:bg-white focus:border-pink-500 transition-all text-slate-800"
                      />
                   </div>
                   <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-600 block">Telefone (Opcional)</label>
                      <input 
                        type="text"
                        value={newCustomer.contact}
                        onChange={e => setNewCustomer({...newCustomer, contact: e.target.value})}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs outline-none focus:bg-white focus:border-pink-500 transition-all text-slate-800"
                      />
                   </div>
                </div>

                <div className="mt-6 flex justify-end gap-3">
                   <button type="button" onClick={() => setIsNewCustomerModalOpen(false)} className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700 transition-colors">
                     Cancelar
                   </button>
                   <button type="submit" disabled={isRegisteringCustomer} className="px-6 py-2 bg-pink-500 hover:bg-pink-600 text-white rounded-xl text-xs font-bold shadow-sm transition-all disabled:opacity-50 flex items-center gap-2">
                     {isRegisteringCustomer && <Loader2 size={14} className="animate-spin" />}
                     Salvar
                   </button>
                </div>
             </form>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/35 backdrop-blur-sm">
      <div className="bg-[#FDF8F5]/90 backdrop-blur-xl w-full max-w-4xl max-h-[95vh] rounded-[28px] border border-white shadow-2xl flex flex-col overflow-hidden relative">
        
        {/* Header */}
        <div className="bg-white/50 border-b border-white p-6 shrink-0 flex items-start justify-between">
          <div>
            <h2 className="text-2xl font-extrabold text-gray-800 tracking-tight">
              Novo Pedido
            </h2>
            <p className="text-xs font-medium text-gray-400 mt-1">
              Cadastre um novo pedido para iniciar o fluxo de produção.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-pink-50 text-gray-400 hover:text-pink-600 transition-all"
          >
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <form id="new-order-form" onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6">
          
          {/* Section: Dados do Pedido */}
          <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm">
            <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block border-b border-white pb-2 mb-6">
              Dados do Pedido
            </h3>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Cliente */}
              <div className="space-y-1 relative" ref={dropdownRef}>
                <label className="text-[11px] font-bold text-gray-400 block">
                  Cliente <span className="text-pink-500">*</span>
                </label>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                    <input
                      type="text"
                      placeholder="Digite para buscar..."
                      className="w-full bg-white/60 border border-pink-100/85 rounded-xl pl-10 pr-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                      value={customerSearch}
                      onChange={(e) => {
                        setCustomerSearch(e.target.value);
                        setSelectedCustomerId(null);
                        setIsDropdownOpen(true);
                      }}
                      onFocus={() => setIsDropdownOpen(true)}
                      required={!selectedCustomerId}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsNewCustomerModalOpen(true)}
                    className="p-3 bg-white/80 border border-white/90 hover:bg-pink-50 rounded-xl text-gray-700 transition-all"
                    title="Novo Cliente"
                  >
                    <Plus size={20} />
                  </button>
                </div>
                {/* Dropdown Smart Search */}
                {isDropdownOpen && (
                  <div className="absolute top-full left-0 right-12 mt-1 bg-white/95 backdrop-blur-md border border-pink-100/50 rounded-xl shadow-lg z-20 max-h-48 overflow-y-auto">
                    {filteredCustomers.length === 0 ? (
                      <div className="p-4 text-sm text-gray-400 text-center">
                        Nenhum cliente encontrado.
                      </div>
                    ) : (
                      filteredCustomers.map(c => (
                        <div
                          key={c.id}
                          onClick={() => {
                            setSelectedCustomerId(c.id!);
                            setCustomerSearch(c.name);
                            setIsDropdownOpen(false);
                          }}
                          className="px-4 py-3 hover:bg-pink-50/50 cursor-pointer flex justify-between items-center border-b border-pink-50/30 last:border-0"
                        >
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-full bg-pink-100/50 flex items-center justify-center shrink-0">
                              <User size={14} className="text-pink-600" />
                            </div>
                            <div>
                              <p className="text-sm font-semibold text-gray-700">{c.name}</p>
                              {c.contact && <p className="text-xs text-gray-400">{c.contact}</p>}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
                <p className="text-[11px] text-gray-400 mt-1 pl-1">
                  Se não existir, clique no +
                </p>
              </div>

              {/* Data do Pedido */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Data do Pedido
                </label>
                <div className="relative">
                  <Calendar className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                  <input
                    type="date"
                    required
                    value={orderDate}
                    onChange={(e) => setOrderDate(e.target.value)}
                    className="w-full bg-white/60 border border-pink-100/85 rounded-xl pl-10 pr-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                  />
                </div>
                <p className="text-[11px] text-gray-400 mt-1 pl-1">
                  Altere apenas se o pedido for retroativo.
                </p>
              </div>

              {/* Status Inicial */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Status Inicial <span className="text-pink-500">*</span>
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as Order["status"])}
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-4 py-3 text-sm font-semibold outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                >
                  <option value="quote">Orçamento</option>
                  <option value="pending">Pendente / Novo</option>
                  <option value="waiting_payment">Aguardando Pagamento</option>
                  <option value="paid">Pago</option>
                  <option value="production">Em Produção</option>
                </select>
              </div>

              {/* Origem do Pedido */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Origem do Pedido <span className="text-pink-500">*</span>
                </label>
                <div className="flex items-center gap-2">
                  <select
                    value={origin}
                    onChange={(e) => setOrigin(e.target.value)}
                    className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-4 py-3 text-sm font-semibold outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                  >
                    {originsList.map(o => (
                      <option key={o.id} value={o.id}>{o.label}</option>
                    ))}
                  </select>
                  
                  {/* Custom Origin Button */}
                  <button
                    type="button"
                    onClick={() => setIsAddingOrigin(true)}
                    className="p-3 bg-white/80 border border-white/90 hover:bg-pink-50 rounded-xl text-gray-700 transition-all"
                    title="Adicionar Origem"
                  >
                    <Plus size={20} />
                  </button>
                </div>
                
                {/* Inline form for new origin */}
                {isAddingOrigin && (
                  <div className="flex items-center gap-2 mt-2 animate-in fade-in slide-in-from-top-1">
                    <input 
                      type="text" 
                      placeholder="Nova Origem..." 
                      className="flex-1 bg-white/60 border border-pink-100/80 rounded-xl px-3 py-1.5 text-sm outline-none"
                      value={newOrigin}
                      onChange={e => setNewOrigin(e.target.value)}
                      autoFocus
                    />
                    <button 
                      type="button"
                      onClick={() => {
                        if (newOrigin.trim()) {
                          setCustomOrigins([...customOrigins, newOrigin.trim()]);
                          setOrigin(newOrigin.trim());
                        }
                        setNewOrigin("");
                        setIsAddingOrigin(false);
                      }}
                      className="px-4 py-2 bg-gradient-to-b from-pink-400 to-pink-500 text-white rounded-xl text-xs font-bold shadow-sm"
                    >
                      OK
                    </button>
                    <button 
                      type="button"
                      onClick={() => setIsAddingOrigin(false)}
                      className="p-2 text-gray-400 hover:bg-pink-50 rounded-xl"
                    >
                      <X size={16} />
                    </button>
                  </div>
                )}
              </div>

              {/* Tipo de Operação */}
              <div className="space-y-1.5 md:col-span-2">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Tipo de operação <span className="text-pink-500">*</span>
                </label>
                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => setOperationType("sale")}
                    className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-1.5 ${
                      operationType === "sale"
                        ? "bg-slate-900 text-white border-slate-900 shadow-sm"
                        : "bg-white/60 border-pink-100/85 text-gray-700 hover:bg-white"
                    }`}
                  >
                    <span>Venda</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOperationType("investment")}
                    className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-1.5 ${
                      operationType === "investment"
                        ? "bg-purple-600 text-white border-purple-600 shadow-sm"
                        : "bg-white/60 border-pink-100/85 text-gray-700 hover:bg-white"
                    }`}
                  >
                    <span>🎁 Investimento</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOperationType("barter")}
                    className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-1.5 ${
                      operationType === "barter"
                        ? "bg-amber-600 text-white border-amber-600 shadow-sm"
                        : "bg-white/60 border-pink-100/85 text-gray-700 hover:bg-white"
                    }`}
                  >
                    <span>Permuta</span>
                  </button>
                </div>
                <p className="text-[10px] text-gray-400 pl-1">
                  {operationType === "sale" && "Operação comercial normal de venda."}
                  {operationType === "investment" && "Investimento em divulgação, presentes estratégicos, parcerias ou ações promocionais (sem receita em caixa)."}
                  {operationType === "barter" && "Troca de produtos ou serviços por outro produto ou serviço."}
                </p>
              </div>

              {/* Bloco Dedicado de Investimento */}
              {operationType === "investment" && (
                <div className="md:col-span-2 bg-purple-50/70 border border-purple-200/90 rounded-2xl p-4 space-y-2.5 animate-in fade-in">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-purple-900 flex items-center gap-1.5">
                      🎁 Operação de Investimento
                    </span>
                    <span className="text-[10px] font-bold text-purple-700 bg-purple-100/80 px-2.5 py-0.5 rounded-full border border-purple-200">
                      Não gera receita financeira
                    </span>
                  </div>
                  <p className="text-[11px] text-purple-800 leading-relaxed">
                    Produtos ou materiais utilizados estrategicamente para divulgação, presentes para influenciadores, parcerias ou ações promocionais. O estoque segue a baixa normal, registrando o valor comercial como referência.
                  </p>
                  <div className="space-y-1.5 pt-1">
                    <label className="text-[11px] font-bold text-purple-950 block">
                      Finalidade do investimento <span className="text-pink-600">*</span>
                    </label>
                    <input
                      type="text"
                      value={investmentPurpose}
                      onChange={(e) => setInvestmentPurpose(e.target.value)}
                      placeholder="Ex: Divulgação com influenciadora, Presente estratégico, Campanha promocional..."
                      className="w-full bg-white border border-purple-300 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-slate-800 outline-none focus:border-purple-500 shadow-xs"
                    />
                    <div className="flex items-center gap-1.5 flex-wrap pt-1">
                      <span className="text-[10px] text-purple-700 font-medium">Exemplos:</span>
                      {[
                        "Divulgação com influenciadora",
                        "Presente estratégico",
                        "Campanha promocional",
                        "Parceria comercial",
                        "Material de demonstração"
                      ].map((example) => (
                        <button
                          key={example}
                          type="button"
                          onClick={() => setInvestmentPurpose(example)}
                          className="text-[10px] bg-white hover:bg-purple-100 text-purple-800 font-medium px-2 py-0.5 rounded-md border border-purple-200 transition-colors"
                        >
                          + {example}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Responsável */}
              <div className="space-y-1 md:col-span-2">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Responsável
                </label>
                <div className="relative">
                  <User className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                  <input
                    type="text"
                    placeholder="Nome do responsável..."
                    className="w-full bg-white/60 border border-pink-100/85 rounded-xl pl-10 pr-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                    value={responsible}
                    onChange={(e) => setResponsible(e.target.value)}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Section: Personalização */}
          <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm">
            <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block border-b border-white pb-2 mb-6">
              Personalização
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Nome para Personalização */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Nome para Personalização
                </label>
                <input
                  type="text"
                  placeholder="Nome do aniversariante, casal, etc."
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700 font-medium"
                  value={customizationName}
                  onChange={(e) => setCustomizationName(e.target.value)}
                />
              </div>

              {/* Tema */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Tema
                </label>
                <input
                  type="text"
                  placeholder="Tema da festa ou evento..."
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700 font-medium"
                  value={customizationTheme}
                  onChange={(e) => setCustomizationTheme(e.target.value)}
                />
              </div>

              {/* Cores */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Cores
                </label>
                <input
                  type="text"
                  placeholder="Ex: Rosa e Dourado, Tons pastéis..."
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700 font-medium"
                  value={customizationColors}
                  onChange={(e) => setCustomizationColors(e.target.value)}
                />
              </div>

              {/* Texto da Arte */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Texto da Arte
                </label>
                <input
                  type="text"
                  placeholder="Frase ou texto que irá na arte..."
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700 font-medium"
                  value={customizationArtText}
                  onChange={(e) => setCustomizationArtText(e.target.value)}
                />
              </div>

              {/* Data do Evento */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Data do Evento
                </label>
                <input
                  type="date"
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700 font-medium"
                  value={customizationEventDate}
                  onChange={(e) => setCustomizationEventDate(e.target.value)}
                />
              </div>

              {/* Observações da Personalização */}
              <div className="space-y-1 md:col-span-2">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Observações da Personalização
                </label>
                <textarea
                  rows={2}
                  placeholder="Detalhes adicionais sobre a personalização (fita, embalagem, etc.)"
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700 font-medium resize-none"
                  value={customizationNotes}
                  onChange={(e) => setCustomizationNotes(e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* Section: Itens e Frete */}
          <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm">
            <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block border-b border-white pb-2 mb-6">
              Itens e Frete
            </h3>
            
            <div className="space-y-6">
              {/* Product Search */}
              <div className="space-y-1 relative" ref={productDropdownRef}>
                <label className="text-[11px] font-bold text-gray-400 block">
                  Buscar Produto
                </label>
                <div className="relative">
                  <ShoppingCart className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                  <input
                    type="text"
                    placeholder="Digite o nome ou código do produto..."
                    className="w-full bg-white/60 border border-pink-100/85 rounded-xl pl-10 pr-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                    value={productSearch}
                    onChange={(e) => {
                      setProductSearch(e.target.value);
                      setIsProductDropdownOpen(true);
                    }}
                    onFocus={() => setIsProductDropdownOpen(true)}
                  />
                </div>
                {/* Dropdown Product Search */}
                {isProductDropdownOpen && (
                  <div className="absolute top-full left-0 right-0 mt-1 bg-white/95 backdrop-blur-md border border-pink-100/50 rounded-xl shadow-lg z-20 max-h-48 overflow-y-auto">
                    {filteredProducts.length === 0 ? (
                      <div className="p-4 text-sm text-gray-400 text-center">
                        Nenhum produto encontrado.
                      </div>
                    ) : (
                      filteredProducts.map(p => (
                        <div
                          key={p.id}
                          onClick={() => handleAddProduct(p)}
                          className="px-4 py-3 hover:bg-pink-50/50 cursor-pointer flex justify-between items-center border-b border-pink-50/30 last:border-0"
                        >
                          <div className="flex items-center gap-3">
                            {p.image ? (
                              <img src={p.image} alt={p.product_name} className="w-8 h-8 rounded object-cover" />
                            ) : (
                              <div className="w-8 h-8 rounded bg-gray-100 flex items-center justify-center">
                                <ShoppingCart size={14} className="text-gray-400" />
                              </div>
                            )}
                            <div>
                              <p className="text-sm font-semibold text-gray-700">{p.product_name}</p>
                              <p className="text-[10px] text-gray-400">{p.code}</p>
                            </div>
                          </div>
                          <div className="text-sm font-bold text-gray-700">
                            R$ {(p.current_price || p.retail_price || 0).toFixed(2).replace(".", ",")}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Items List */}
              {items.length > 0 && (
                <div className="space-y-3">
                  {items.map(item => (
                    <div key={item.id} className="flex items-center justify-between p-3 bg-white/60 border border-pink-50 rounded-xl">
                      <div className="flex items-center gap-3 flex-1">
                        {item.image ? (
                           <img src={item.image} alt={item.product_name} className="w-10 h-10 rounded object-cover" />
                        ) : (
                           <div className="w-10 h-10 rounded bg-gray-100 flex items-center justify-center">
                             <ShoppingCart size={16} className="text-gray-400" />
                           </div>
                        )}
                        <div>
                          <p className="text-sm font-semibold text-gray-800">{item.product_name}</p>
                          <p className="text-xs text-gray-500">R$ {(item.current_price || item.retail_price || 0).toFixed(2).replace(".", ",")}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-4">
                        <div className="flex items-center gap-2 bg-gray-100 rounded-lg p-1">
                          <button type="button" onClick={() => handleUpdateItemQuantity(item.id, -1)} className="p-1 hover:bg-white rounded text-gray-600 shadow-sm"><Minus size={14} /></button>
                          <span className="text-xs font-bold w-6 text-center">{item.quantity}</span>
                          <button type="button" onClick={() => handleUpdateItemQuantity(item.id, 1)} className="p-1 hover:bg-white rounded text-gray-600 shadow-sm"><Plus size={14} /></button>
                        </div>
                        <div className="text-sm font-bold text-gray-800 min-w-[70px] text-right">
                          R$ {((item.quantity * (item.current_price || item.retail_price || 0))).toFixed(2).replace(".", ",")}
                        </div>
                        <button type="button" onClick={() => handleRemoveItem(item.id)} className="p-2 text-rose-400 hover:bg-rose-50 rounded-lg transition-colors">
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Frete, Desconto, Sinal e Forma de Pagamento */}
              <div className="pt-6 border-t border-pink-50/50 space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  {/* Valor do Frete */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-gray-400 block">
                      Valor do Frete
                    </label>
                    <div className="relative">
                      <Truck className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={shippingCost || ""}
                        onChange={(e) => setShippingCost(parseFloat(e.target.value) || 0)}
                        className="w-full bg-white/60 border border-pink-100/85 rounded-xl pl-10 pr-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                        placeholder="0.00"
                      />
                    </div>
                  </div>

                  {/* Valor do Desconto */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-gray-400 block">
                      Desconto (R$)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={discount || ""}
                      onChange={(e) => setDiscount(parseFloat(e.target.value) || 0)}
                      className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                      placeholder="0.00"
                    />
                  </div>

                  {/* Seção de Registro de Pagamentos & Quitação */}
                  <div className="col-span-1 md:col-span-2 space-y-3 pt-3 border-t border-pink-100/70">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                      <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                        Registrar Pagamentos / Quitação
                      </h4>
                      <span className="text-[11px] text-gray-400">
                        Permite pagamentos múltiplos (ex: PIX + Permuta)
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 bg-white/60 border border-pink-100/80 rounded-2xl p-4">
                      {/* Forma de Pagamento */}
                      <div className="sm:col-span-5 space-y-1">
                        <label className="text-[11px] font-bold text-gray-500 block">
                          Forma de Pagamento
                        </label>
                        <select
                          value={currentPaymentMethod}
                          onChange={(e) => setCurrentPaymentMethod(e.target.value)}
                          className="w-full bg-white border border-pink-100/90 rounded-xl px-3.5 py-2.5 text-xs font-semibold outline-none focus:border-pink-300 transition-all text-gray-700"
                        >
                          <option value="Pix">Pix</option>
                          <option value="Dinheiro">Dinheiro</option>
                          <option value="Cartão de Débito">Cartão de Débito</option>
                          <option value="Cartão de Crédito">Cartão de Crédito</option>
                          <option value="Boleto">Boleto</option>
                          <option value="Transferência">Transferência</option>
                          <option value="barter">Permuta</option>
                          <option value="Outro">Outro</option>
                        </select>
                      </div>

                      {/* Valor ou Valor da Permuta */}
                      <div className="sm:col-span-4 space-y-1">
                        <label className="text-[11px] font-bold text-gray-500 block">
                          {currentPaymentMethod === 'barter' ? "Valor da Permuta (R$)" : "Valor Pago (R$)"}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={currentPaymentAmount}
                          onChange={(e) => {
                            setCurrentPaymentAmount(e.target.value === "" ? "" : parseFloat(e.target.value) || 0);
                            setPaymentError(null);
                          }}
                          className="w-full bg-white border border-pink-100/90 rounded-xl px-3.5 py-2.5 text-xs font-semibold outline-none focus:border-pink-300 transition-all text-gray-700"
                          placeholder="0,00"
                        />
                      </div>

                      {/* Botão Adicionar */}
                      <div className="sm:col-span-3 flex items-end">
                        <button
                          type="button"
                          onClick={handleAddPayment}
                          className="w-full py-2.5 px-3 bg-pink-500 hover:bg-pink-600 text-white rounded-xl text-xs font-bold transition-all shadow-sm flex items-center justify-center gap-1"
                        >
                          <Plus size={14} /> Adicionar
                        </button>
                      </div>

                      {/* Campo condicional para Permuta */}
                      {currentPaymentMethod === 'barter' && (
                        <div className="sm:col-span-12 space-y-1 bg-amber-50/80 border border-amber-200/90 rounded-xl p-3">
                          <label className="text-[11px] font-bold text-amber-900 block">
                            Descrição do que foi recebido <span className="text-pink-600">*</span>
                          </label>
                          <input
                            type="text"
                            placeholder="Ex: Divulgação no Instagram, Ensaio fotográfico, Produto em troca..."
                            value={currentBarterDescription}
                            onChange={(e) => {
                              setCurrentBarterDescription(e.target.value);
                              setPaymentError(null);
                            }}
                            className="w-full bg-white border border-amber-300 rounded-lg px-3 py-2 text-xs font-medium text-gray-800 outline-none focus:border-amber-500"
                            required
                          />
                          <p className="text-[10px] text-amber-700/90">
                            Obrigatório: especifique o serviço ou produto recebido em contrapartida.
                          </p>
                        </div>
                      )}

                      {paymentError && (
                        <div className="sm:col-span-12 text-[11px] font-bold text-rose-600 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">
                          {paymentError}
                        </div>
                      )}
                    </div>

                    {/* Lista de Pagamentos Registrados */}
                    {payments.length > 0 && (
                      <div className="space-y-2 pt-1">
                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">
                          Pagamentos Adicionados ({payments.length})
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {payments.map((p) => {
                            const isBarter = p.method === 'barter' || p.method?.toLowerCase() === 'permuta';
                            return (
                              <div
                                key={p.id}
                                className={`flex items-start justify-between p-2.5 rounded-xl border ${
                                  isBarter
                                    ? 'bg-amber-50/70 border-amber-200 text-amber-950'
                                    : 'bg-white border-pink-100 text-gray-700'
                                } shadow-sm`}
                              >
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full ${
                                        isBarter
                                          ? 'bg-amber-200 text-amber-900 border border-amber-300'
                                          : 'bg-pink-100 text-pink-700'
                                      }`}
                                    >
                                      {isBarter ? 'Permuta' : p.method}
                                    </span>
                                    <span className="font-bold text-xs">
                                      R$ {p.amount.toFixed(2).replace('.', ',')}
                                    </span>
                                  </div>
                                  {p.description && (
                                    <p className="text-[11px] font-medium text-amber-900 pl-1 leading-snug">
                                      {p.description}
                                    </p>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleRemovePayment(p.id)}
                                  className="text-gray-400 hover:text-rose-500 p-1 rounded-lg hover:bg-rose-50 transition-colors"
                                  title="Remover pagamento"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Resumo Financeiro Claro e Real-Time */}
                {operationType === "investment" && (
                  <div className="bg-purple-50/90 border border-purple-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-purple-900">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-black text-sm text-purple-950">🎁 Operação de Investimento</span>
                        {investmentPurpose && (
                          <span className="bg-purple-200/80 text-purple-900 font-bold px-2 py-0.5 rounded-full text-[10px]">
                            {investmentPurpose}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-purple-800">
                        O valor dos produtos é considerado <strong>Valor Comercial de Referência</strong>. Não há geração de receita financeira no fluxo de caixa.
                      </p>
                    </div>
                    <span className="text-[10px] font-bold uppercase tracking-wider bg-purple-100 border border-purple-300 text-purple-800 px-3 py-1.5 rounded-xl shrink-0 text-center">
                      Sem receita em caixa
                    </span>
                  </div>
                )}

                <div className="bg-pink-50/30 border border-pink-100/40 rounded-2xl p-5 grid grid-cols-2 md:grid-cols-3 gap-6 text-xs text-gray-700">
                  <div>
                    <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Subtotal</p>
                    <p className="text-sm font-bold mt-0.5">
                      R$ {subtotalItems.toFixed(2).replace(".", ",")}
                    </p>
                  </div>

                  <div>
                    <p className="text-[10px] font-bold text-rose-400 uppercase tracking-wider">Desconto (-)</p>
                    <p className="text-sm font-bold text-rose-600 mt-0.5">
                      - R$ {discount.toFixed(2).replace(".", ",")}
                    </p>
                  </div>

                  <div>
                    <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Frete (+)</p>
                    <p className="text-sm font-bold mt-0.5">
                      R$ {shippingCost.toFixed(2).replace(".", ",")}
                    </p>
                  </div>

                  <div>
                    <p className="text-[10px] font-bold text-emerald-500 uppercase tracking-wider">Total Quitado (-)</p>
                    <p className="text-sm font-bold text-emerald-600 mt-0.5">
                      - R$ {totalPaidSum.toFixed(2).replace(".", ",")}
                    </p>
                    {barterPaidSum > 0 && (
                      <span className="text-[10px] text-amber-700 block font-semibold mt-0.5 leading-tight">
                        (Em caixa: R$ {cashPaidSum.toFixed(2).replace(".", ",")} | Permuta: R$ {barterPaidSum.toFixed(2).replace(".", ",")})
                      </span>
                    )}
                  </div>

                  <div>
                    <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                      {operationType === "investment" ? "Saldo de Referência" : "Saldo Restante"}
                    </p>
                    <p className="text-sm font-bold mt-0.5">
                      R$ {remainingOrderBalance.toFixed(2).replace(".", ",")}
                    </p>
                  </div>

                  <div className={`text-white rounded-xl p-3 text-center flex flex-col justify-center items-center col-span-2 md:col-span-1 shadow-sm ${
                    operationType === "investment"
                      ? "bg-gradient-to-b from-purple-600 to-purple-700"
                      : "bg-gradient-to-b from-pink-400 to-pink-500"
                  }`}>
                    <p className="text-[9px] font-bold uppercase tracking-wider text-white/90">
                      {operationType === "investment" ? "Valor Comercial Ref." : "Total Final"}
                    </p>
                    <p className="text-base font-black mt-0.5">
                      R$ {finalOrderTotal.toFixed(2).replace(".", ",")}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Section: Prazos */}
          <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm">
             <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block border-b border-white pb-2 mb-6">
              Prazos
            </h3>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
               <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Previsão para Produção
                </label>
                <input
                  type="date"
                  value={productionDate}
                  onChange={(e) => setProductionDate(e.target.value)}
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                />
                <p className="text-[11px] text-gray-400 mt-1 pl-1">
                  Opcional. Aparece no calendário de produção.
                </p>
              </div>

               <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">
                  Previsão de Entrega
                </label>
                <input
                  type="date"
                  value={deliveryDate}
                  onChange={(e) => setDeliveryDate(e.target.value)}
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                />
                <p className="text-[11px] text-gray-400 mt-1 pl-1">
                  Opcional. Auxilia no acompanhamento dos prazos.
                </p>
              </div>
            </div>
          </div>

          {/* Section: Descrição */}
          <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm">
            <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block border-b border-white pb-2 mb-6">
              Descrição do Pedido
            </h3>
            
            <div className="space-y-1">
               <textarea
                  placeholder="Ex.: Tema, cores, nomes, datas, observações ou qualquer detalhe importante."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-4 py-3 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700 min-h-[120px] resize-y"
                />
                <p className="text-[11px] text-gray-400 mt-1 pl-1">
                  Escreva uma descrição curta para identificar rapidamente este pedido.
                </p>
            </div>
          </div>

        </form>

        {/* Footer */}
        <div className="bg-white/50 border-t border-white p-6 shrink-0 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-6 py-3 bg-white border border-white/90 text-gray-600 hover:bg-pink-50 rounded-xl font-bold text-sm transition-all shadow-sm"
          >
            Cancelar
          </button>
          <button
            form="new-order-form"
            type="submit"
            disabled={isSaving}
            className="flex items-center gap-2 px-8 py-3 bg-gradient-to-b from-pink-400 to-pink-500 hover:from-pink-500 hover:to-pink-600 text-white rounded-xl font-bold text-sm shadow-md transition-all disabled:opacity-50"
          >
            {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            Salvar Pedido
          </button>
        </div>

      </div>

      {/* Quick Add Customer Modal */}
      {isNewCustomerModalOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/35 backdrop-blur-sm animate-in fade-in duration-150">
           <form onSubmit={handleCreateCustomer} className="bg-[#FDF8F5]/95 backdrop-blur-lg border border-white/80 w-full max-w-md rounded-[24px] p-6 shadow-2xl animate-in zoom-in-95 duration-150">
              <div className="flex justify-between items-center mb-6 border-b border-pink-100 pb-2">
                <h3 className="text-lg font-extrabold text-gray-800">Novo Cliente</h3>
                <button type="button" onClick={() => setIsNewCustomerModalOpen(false)} className="text-gray-400 hover:text-pink-600">
                  <X size={20} />
                </button>
              </div>

              <div className="space-y-4">
                 <div className="space-y-1">
                    <label className="text-[11px] font-bold text-gray-400 block">Nome *</label>
                    <input 
                      required
                      type="text"
                      value={newCustomer.name}
                      onChange={e => setNewCustomer({...newCustomer, name: e.target.value})}
                      className="w-full bg-white/60 border border-pink-100/80 rounded-xl px-4 py-2.5 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                    />
                 </div>
                 <div className="space-y-1">
                    <label className="text-[11px] font-bold text-gray-400 block">Telefone (Opcional)</label>
                    <input 
                      type="text"
                      value={newCustomer.contact}
                      onChange={e => setNewCustomer({...newCustomer, contact: e.target.value})}
                      className="w-full bg-white/60 border border-pink-100/80 rounded-xl px-4 py-2.5 text-sm outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                    />
                 </div>
              </div>

              <div className="mt-8 flex justify-end gap-3">
                 <button type="button" onClick={() => setIsNewCustomerModalOpen(false)} className="px-4 py-2 text-sm font-bold text-gray-400 hover:text-pink-600 transition-colors">
                   Cancelar
                 </button>
                 <button type="submit" disabled={isRegisteringCustomer} className="px-6 py-2 bg-gradient-to-b from-pink-400 to-pink-500 hover:from-pink-500 hover:to-pink-600 text-white rounded-xl text-sm font-bold shadow-md transition-all disabled:opacity-50 flex items-center gap-2">
                   {isRegisteringCustomer && <Loader2 size={14} className="animate-spin" />}
                   Salvar
                 </button>
              </div>
           </form>
        </div>
      )}

    </div>
  );
};
