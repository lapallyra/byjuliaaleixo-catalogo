import React, { useState, useRef } from "react";
import { Save, Truck, Phone, MapPin } from "lucide-react";
import { CompanyId, Supplier } from "@lapallyra/contracts";
import { db } from "../../lib/firebase";
import { collection, addDoc, updateDoc, doc, serverTimestamp } from "../../services/backendDataStore";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import { OFFICIAL_COMPANY_ID, preserveOrDefaultCompanyId } from "@lapallyra/brand-tokens";
import { asString, asStringArray } from "@lapallyra/domain-rules";

interface SupplierFormProps {
  companyId?: CompanyId;
  editingSupplier?: Supplier | null;
  onClose: () => void;
  /** Kept for backwards compatibility; forms always open full-page per Etapa 90 */
  isPage?: boolean;
}

export const SupplierForm: React.FC<SupplierFormProps> = ({
  editingSupplier,
  onClose,
}) => {
  const orchestrator = useAdminOrchestrator();
  const formRef = useRef<HTMLFormElement>(null);

  const [formData, setFormData] = useState({
    name: asString(editingSupplier?.name),
    contactName: asString(editingSupplier?.contactName),
    phone: asString(editingSupplier?.phone),
    email: asString(editingSupplier?.email),
    cnpj: asString(editingSupplier?.cnpj),
    address: asString(editingSupplier?.address),
    tags: asStringArray(editingSupplier?.tags).join(", "),
  });

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  const clearError = (field: string) => {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const nextErrors: Record<string, string> = {};
    if (!formData.name.trim()) {
      nextErrors.name = "Informe o nome do fornecedor.";
    }
    if (!formData.phone.trim()) {
      nextErrors.phone = "Informe o WhatsApp ou telefone do fornecedor.";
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
      const data: any = {
        ...formData,
        name: formData.name.trim(),
        phone: formData.phone.trim(),
        tags: formData.tags
          .split(",")
          .map((t) => t.trim())
          .filter((t) => t),
        companyId: editingSupplier?.id
          ? preserveOrDefaultCompanyId((editingSupplier as any).companyId)
          : OFFICIAL_COMPANY_ID,
        updatedAt: serverTimestamp(),
      };

      if (editingSupplier) {
        await updateDoc(doc(db, "suppliers", editingSupplier.id), data);
      } else {
        await addDoc(collection(db, "suppliers"), {
          ...data,
          createdAt: serverTimestamp(),
        });
      }
      onClose();
    } catch (error) {
      console.error("Error saving supplier:", error);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Erro ao salvar fornecedor.",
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

  return (
    <AdminFormPageShell
      title={editingSupplier ? "Editar fornecedor" : "Novo fornecedor"}
      backLabel="Voltar"
      onBack={onClose}
      icon={<Truck size={18} strokeWidth={1.75} />}
    >
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        className="w-full flex flex-col"
      >
        <AdminFormSection
          title="Dados cadastrais"
          icon={<Truck size={16} strokeWidth={1.75} />}
          tint="rose"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 sm:gap-3">
            <div className="md:col-span-2">
              <label htmlFor="supplier-name" className="admin-form-label">
                Nome da empresa <span className="text-rose-500">*</span>
              </label>
              <input
                id="supplier-name"
                required
                aria-invalid={Boolean(errors.name)}
                value={formData.name}
                onChange={(e) => {
                  clearError("name");
                  setFormData((prev) => ({ ...prev, name: e.target.value }));
                }}
                className={`admin-form-input ${errors.name ? "admin-form-input-error" : ""}`}
                placeholder="Ex: Papelaria & Distribuidora Silva"
              />
              {errors.name && (
                <p className="text-[12px] text-rose-600 mt-1">{errors.name}</p>
              )}
            </div>

            <div>
              <label htmlFor="supplier-cnpj" className="admin-form-label">
                CNPJ
              </label>
              <input
                id="supplier-cnpj"
                value={formData.cnpj}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, cnpj: e.target.value }))
                }
                className="admin-form-input"
                placeholder="00.000.000/0000-00"
              />
            </div>

            <div className="md:col-span-3">
              <label htmlFor="supplier-tags" className="admin-form-label">
                Categorias / Tags (separadas por vírgula)
              </label>
              <input
                id="supplier-tags"
                value={formData.tags}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, tags: e.target.value }))
                }
                className="admin-form-input"
                placeholder="Papelaria, Insumos, Embalagens"
              />
            </div>
          </div>
        </AdminFormSection>

        <AdminFormSection
          title="Contato e endereço"
          icon={<Phone size={16} strokeWidth={1.75} />}
          tint="lilac"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 sm:gap-3">
            <div>
              <label htmlFor="supplier-contact" className="admin-form-label">
                Pessoa de contato
              </label>
              <input
                id="supplier-contact"
                value={formData.contactName}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, contactName: e.target.value }))
                }
                className="admin-form-input"
                placeholder="Nome do responsável"
              />
            </div>

            <div>
              <label htmlFor="supplier-phone" className="admin-form-label">
                WhatsApp / Telefone <span className="text-rose-500">*</span>
              </label>
              <input
                id="supplier-phone"
                required
                aria-invalid={Boolean(errors.phone)}
                value={formData.phone}
                onChange={(e) => {
                  clearError("phone");
                  setFormData((prev) => ({ ...prev, phone: e.target.value }));
                }}
                className={`admin-form-input ${errors.phone ? "admin-form-input-error" : ""}`}
                placeholder="(00) 00000-0000"
              />
              {errors.phone && (
                <p className="text-[12px] text-rose-600 mt-1">{errors.phone}</p>
              )}
            </div>

            <div>
              <label htmlFor="supplier-email" className="admin-form-label">
                E-mail
              </label>
              <input
                id="supplier-email"
                type="email"
                value={formData.email}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, email: e.target.value }))
                }
                className="admin-form-input"
                placeholder="contato@fornecedor.com"
              />
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="supplier-address"
                className="admin-form-label flex items-center gap-1"
              >
                <MapPin size={13} className="text-[#64748B]" />
                Endereço completo
              </label>
              <textarea
                id="supplier-address"
                rows={2}
                value={formData.address}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, address: e.target.value }))
                }
                className="admin-form-textarea"
                placeholder="Rua, número, bairro, cidade - UF"
              />
            </div>
          </div>
        </AdminFormSection>

        <AdminFormActions
          onCancel={onClose}
          cancelLabel="Cancelar"
          submitLabel={editingSupplier ? "Salvar alterações" : "Salvar fornecedor"}
          savingLabel="Salvando..."
          isSaving={loading}
          submitIcon={<Save size={16} />}
        />
      </form>
    </AdminFormPageShell>
  );
};
