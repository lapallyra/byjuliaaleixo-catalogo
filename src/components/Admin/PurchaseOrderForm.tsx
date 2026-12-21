import React, { useState, useEffect, useRef } from "react";
import {
  Save,
  Plus,
  Trash2,
  Search,
  ShoppingBag,
  Truck,
  Package,
  FileText,
} from "lucide-react";
import { CompanyId, Supplier, Componente, PurchaseItem } from "../../types";
import { db } from "../../lib/firebase";
import { collection, addDoc, serverTimestamp, query, getDocs } from "firebase/firestore";
import { formatCurrency } from "../../lib/currencyUtils";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { OFFICIAL_COMPANY_ID } from "../../config/company";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import {
  getComponentProductionMode,
  isManufacturedComponent,
} from "../../utils/insumoPricing";

interface PurchaseOrderFormProps {
  companyId?: CompanyId;
  suppliers?: Supplier[];
  insumos?: Componente[];
  initialItem?: { insumo: Componente; quantity?: number } | null;
  onClose: () => void;
  onSave?: (data: any) => Promise<any>;
  /** Kept for backwards compatibility; forms always open full-page per Etapa 90 */
  isPage?: boolean;
}

export const PurchaseOrderForm: React.FC<PurchaseOrderFormProps> = ({
  suppliers = [],
  insumos = [],
  initialItem = null,
  onClose,
}) => {
  const orchestrator = useAdminOrchestrator();
  const formRef = useRef<HTMLFormElement>(null);

  const [internalSuppliers, setInternalSuppliers] = useState<Supplier[]>(suppliers);
  const [internalInsumos, setInternalInsumos] = useState<Componente[]>(insumos);
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [items, setItems] = useState<PurchaseItem[]>(() => {
    if (!initialItem?.insumo) return [];
    const qty = Math.max(1, Math.ceil(initialItem.quantity || 1));
    const unitPrice = initialItem.insumo.unitCost || 0;
    return [
      {
        insumoId: initialItem.insumo.id,
        name: initialItem.insumo.name,
        quantity: qty,
        unitPrice,
        totalPrice: qty * unitPrice,
        unit: initialItem.insumo.unit,
      },
    ];
  });
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!suppliers || suppliers.length === 0) {
      const qSuppliers = query(collection(db, "suppliers"));
      getDocs(qSuppliers)
        .then((snap) => {
          setInternalSuppliers(
            snap.docs.map((doc) => ({ id: doc.id, ...doc.data() } as Supplier))
          );
        })
        .catch(console.error);
    } else {
      setInternalSuppliers(suppliers);
    }
  }, [suppliers]);

  useEffect(() => {
    if (!insumos || insumos.length === 0) {
      const qInsumos = query(collection(db, "componentes"));
      getDocs(qInsumos)
        .then((snap) => {
          setInternalInsumos(
            snap.docs.map((doc) => ({ id: doc.id, ...doc.data() } as Componente))
          );
        })
        .catch(console.error);
    } else {
      setInternalInsumos(insumos);
    }
  }, [insumos]);

  const addItem = (insumo: Componente) => {
    setErrors((prev) => ({ ...prev, items: "" }));
    const existing = items.find((i) => i.insumoId === insumo.id);
    if (existing) {
      setItems(
        items.map((i) =>
          i.insumoId === insumo.id
            ? {
                ...i,
                quantity: i.quantity + 1,
                totalPrice: (i.quantity + 1) * i.unitPrice,
              }
            : i
        )
      );
    } else {
      setItems([
        ...items,
        {
          insumoId: insumo.id,
          name: insumo.name,
          quantity: 1,
          unitPrice: insumo.unitCost || 0,
          totalPrice: insumo.unitCost || 0,
          unit: insumo.unit,
        },
      ]);
    }
  };

  const removeItem = (id: string) => {
    setItems(items.filter((i) => i.insumoId !== id));
  };

  const updateItemQty = (id: string, qty: number) => {
    const safeQty = Math.max(0, qty);
    setItems(
      items.map((i) =>
        i.insumoId === id
          ? {
              ...i,
              quantity: safeQty,
              totalPrice: safeQty * i.unitPrice,
            }
          : i
      )
    );
  };

  const updateItemPrice = (id: string, price: number) => {
    const safePrice = Math.max(0, price);
    setItems(
      items.map((i) =>
        i.insumoId === id
          ? {
              ...i,
              unitPrice: safePrice,
              totalPrice: i.quantity * safePrice,
            }
          : i
      )
    );
  };

  const totalValue = items.reduce((sum, item) => sum + item.totalPrice, 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const nextErrors: Record<string, string> = {};
    if (!selectedSupplierId) {
      nextErrors.supplier = "Selecione um fornecedor para o pedido de compra.";
    }
    if (items.length === 0) {
      nextErrors.items = "Adicione pelo menos um item ao pedido de compra.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: Object.values(nextErrors)[0],
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: false, title: "Verifique os campos" },
      });
      requestAnimationFrame(() => {
        focusFirstFormError(formRef.current);
      });
      return;
    }

    setErrors({});
    setLoading(true);
    try {
      const supplier = internalSuppliers.find((s) => s.id === selectedSupplierId);

      const purchaseData: any = {
        code: `COMP-${Math.floor(1000 + Math.random() * 9000)}`,
        companyId: OFFICIAL_COMPANY_ID,
        supplierId: selectedSupplierId,
        supplierName: supplier?.name || "Desconhecido",
        items,
        totalValue,
        status: "pendente",
        notes,
        orderDate: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await addDoc(collection(db, "purchase_orders"), purchaseData);
      onClose();
    } catch (error) {
      console.error("Error saving purchase order:", error);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Erro ao salvar pedido de compra.",
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: false, title: "Erro" },
      });
    } finally {
      setLoading(false);
    }
  };

  const filteredInsumos = internalInsumos.filter((i) => {
    if (i.isActive === false) return false;
    if (isManufacturedComponent(i) && getComponentProductionMode(i) === "sob_encomenda") {
      return false;
    }
    const q = searchTerm.toLowerCase();
    return (
      (i.name || "").toLowerCase().includes(q) ||
      (i.category || "").toLowerCase().includes(q) ||
      (i.code || "").toLowerCase().includes(q)
    );
  });

  return (
    <AdminFormPageShell
      title="Novo pedido de compra"
      backLabel="Voltar"
      icon={<ShoppingBag size={18} strokeWidth={1.75} />}
      onBack={onClose}
      headerRight={
        <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-[10px] border border-slate-200/80 bg-white/85">
          <span className="text-[12px] text-[#64748B]">Total estimado</span>
          <span className="text-[14px] font-semibold text-[#1E293B] tabular-nums">
            {formatCurrency(totalValue)}
          </span>
        </div>
      }
    >
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        className="w-full flex flex-col"
      >
        {/* 1. Fornecedor */}
        <AdminFormSection
          title="Fornecedor"
          icon={<Truck size={16} strokeWidth={1.75} />}
          tint="rose"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
            <div>
              <label htmlFor="purchase-supplier" className="admin-form-label">
                Fornecedor <span className="text-rose-500">*</span>
              </label>
              <select
                id="purchase-supplier"
                required
                aria-invalid={Boolean(errors.supplier)}
                value={selectedSupplierId}
                onChange={(e) => {
                  setErrors((prev) => ({ ...prev, supplier: "" }));
                  setSelectedSupplierId(e.target.value);
                }}
                className={`admin-form-select ${
                  errors.supplier ? "admin-form-input-error" : ""
                }`}
              >
                <option value="">Selecione um fornecedor...</option>
                {internalSuppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {errors.supplier && (
                <p className="text-[12px] text-rose-600 mt-1">{errors.supplier}</p>
              )}
            </div>

            <div>
              <span className="admin-form-label">Resumo rápido</span>
              <div className="h-[42px] px-3 rounded-[10px] border border-slate-200/80 bg-slate-50/75 flex items-center justify-between text-[13px]">
                <span className="text-[#64748B]">
                  {items.length} {items.length === 1 ? "item selecionado" : "itens selecionados"}
                </span>
                <span className="font-semibold text-[#1E293B] tabular-nums">
                  {formatCurrency(totalValue)}
                </span>
              </div>
            </div>
          </div>
        </AdminFormSection>

        {/* 2. Itens do Pedido de Compra */}
        <AdminFormSection
          title={`Itens selecionados (${items.length})`}
          icon={<ShoppingBag size={16} strokeWidth={1.75} />}
          tint="lilac"
        >
          {errors.items && (
            <div
              data-field-error="true"
              tabIndex={-1}
              className="mb-3 px-3.5 py-2.5 rounded-[12px] border border-rose-200 bg-rose-50/70 text-[13px] text-rose-700 font-medium"
            >
              {errors.items}
            </div>
          )}

          {items.length === 0 ? (
            <div className="py-6 px-4 rounded-[12px] border border-dashed border-slate-200/90 bg-slate-50/40 text-center">
              <p className="text-[13px] text-[#64748B]">
                Nenhum item adicionado ainda. Use o catálogo de insumos abaixo para incluir itens neste pedido.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile cards */}
              <div className="md:hidden space-y-2.5">
                {items.map((item) => (
                  <div
                    key={item.insumoId}
                    className="p-3 rounded-[12px] border border-slate-200/80 bg-white space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-[#1B2537] truncate">
                          {item.name}
                        </p>
                        <p className="text-[12px] text-[#64748B]">
                          Unidade: {item.unit}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeItem(item.insumoId)}
                        aria-label="Remover item"
                        className="w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#64748B] hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="admin-form-label">Quantidade</label>
                        <input
                          type="number"
                          min="1"
                          step="any"
                          value={item.quantity}
                          onChange={(e) =>
                            updateItemQty(item.insumoId, Number(e.target.value))
                          }
                          className="admin-form-input text-center tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="admin-form-label">Preço unit. (R$)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={item.unitPrice}
                          onChange={(e) =>
                            updateItemPrice(item.insumoId, Number(e.target.value))
                          }
                          className="admin-form-input tabular-nums"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[13px]">
                      <span className="text-[#64748B]">Subtotal</span>
                      <span className="font-semibold text-[#0F2C59] tabular-nums">
                        {formatCurrency(item.totalPrice)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block w-full overflow-x-auto rounded-[12px] border border-slate-200/80 bg-white">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/70">
                      <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B]">
                        Item
                      </th>
                      <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-32">
                        Quantidade
                      </th>
                      <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-36">
                        Preço unitário (R$)
                      </th>
                      <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-32 text-right">
                        Subtotal
                      </th>
                      <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-16 text-right">
                        Ação
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((item) => (
                      <tr key={item.insumoId} className="hover:bg-slate-50/50">
                        <td className="px-3.5 py-2.5">
                          <span className="text-[13px] font-medium text-[#1B2537]">
                            {item.name}
                          </span>
                          <span className="block text-[12px] text-[#64748B]">
                            Unidade: {item.unit}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <input
                            type="number"
                            min="1"
                            step="any"
                            value={item.quantity}
                            onChange={(e) =>
                              updateItemQty(item.insumoId, Number(e.target.value))
                            }
                            className="admin-form-input text-center tabular-nums"
                          />
                        </td>
                        <td className="px-3.5 py-2.5">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={item.unitPrice}
                            onChange={(e) =>
                              updateItemPrice(item.insumoId, Number(e.target.value))
                            }
                            className="admin-form-input tabular-nums"
                          />
                        </td>
                        <td className="px-3.5 py-2.5 text-right text-[13px] font-semibold text-[#0F2C59] tabular-nums">
                          {formatCurrency(item.totalPrice)}
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => removeItem(item.insumoId)}
                            aria-label="Remover item"
                            className="w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#64748B] hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          >
                            <Trash2 size={16} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </AdminFormSection>

        {/* 3. Catálogo de Insumos para Reposição */}
        <AdminFormSection
          title="Adicionar insumos e componentes"
          icon={<Package size={16} strokeWidth={1.75} />}
          tint="sky"
        >
          <div className="mb-3.5 max-w-md relative">
            <Search
              size={16}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
            />
            <input
              id="purchase-insumo-search"
              type="text"
              placeholder="Buscar insumo por nome ou categoria..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="admin-form-input !pl-10"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3">
            {filteredInsumos.map((insumo) => {
              const selected = items.find((i) => i.insumoId === insumo.id);
              return (
                <div
                  key={insumo.id}
                  className="p-3 rounded-[12px] border border-slate-200/80 bg-white flex items-center justify-between gap-2.5 hover:border-[#0F2C59]/30 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-[#1B2537] truncate">
                      {insumo.name}
                    </p>
                    <p className="text-[12px] text-[#64748B] mt-0.5 tabular-nums">
                      Estoque: {insumo.quantity} {insumo.unit} · Ref:{" "}
                      {formatCurrency(insumo.unitCost || 0)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => addItem(insumo)}
                    className={`min-h-[38px] h-[38px] px-3 rounded-[10px] text-[13px] font-medium flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                      selected
                        ? "bg-[#0F2C59]/10 text-[#0F2C59] border border-[#0F2C59]/25 font-semibold"
                        : "admin-btn-secondary text-[#1B2537]"
                    }`}
                  >
                    <Plus size={16} />
                    <span>{selected ? `+1 (${selected.quantity})` : "Adicionar"}</span>
                  </button>
                </div>
              );
            })}
            {filteredInsumos.length === 0 && (
              <p className="text-[13px] text-[#64748B] col-span-full py-4 text-center">
                Nenhum insumo encontrado para "{searchTerm}".
              </p>
            )}
          </div>
        </AdminFormSection>

        {/* 4. Observações */}
        <AdminFormSection
          title="Observações da compra"
          icon={<FileText size={16} strokeWidth={1.75} />}
          tint="neutral"
        >
          <label htmlFor="purchase-notes" className="admin-form-label">
            Instruções de entrega, prazos e condições combinadas
          </label>
          <textarea
            id="purchase-notes"
            rows={3}
            placeholder="Instruções de entrega, prazos combinados, condições de pagamento..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="admin-form-textarea"
          />
        </AdminFormSection>

        <AdminFormActions
          onCancel={onClose}
          cancelLabel="Cancelar"
          submitLabel="Confirmar pedido de compra"
          savingLabel="Salvando..."
          isSaving={loading}
          submitIcon={<Save size={16} />}
          leftSlot={
            <div className="flex items-center gap-2 text-[14px]">
              <span className="text-[#64748B]">Total estimado:</span>
              <span className="font-semibold text-[#1E293B] text-[16px] tabular-nums">
                {formatCurrency(totalValue)}
              </span>
            </div>
          }
        />
      </form>
    </AdminFormPageShell>
  );
};
