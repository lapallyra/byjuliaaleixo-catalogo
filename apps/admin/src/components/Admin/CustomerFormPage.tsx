import React, { useMemo, useState, useRef } from "react";
import {
  Save,
  Loader2,
  User,
  MapPin,
  Search,
  FileText,
} from "lucide-react";
import { CompanyId, Customer } from "@lapallyra/contracts";
import { addCustomer } from "../../services/firebaseService";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { OFFICIAL_COMPANY_ID } from "@lapallyra/brand-tokens";
import { formatCNPJ, formatCPF } from "@lapallyra/domain-rules";
import {
  calculateCustomerStatus,
  evaluateDocumentDuplicate,
  getCustomerDisplayName,
  onlyDigits,
  validateAdminCustomerInput,
} from "@lapallyra/domain-rules";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import { CustomerIdentityFields } from "./CustomerFormSections";
import { useCepAutofill } from "../../hooks/useCepAutofill";

interface CustomerFormPageProps {
  companyId?: CompanyId;
  existingCustomers?: Customer[];
  onClose: () => void;
  onSave?: (customerData: Partial<Customer>) => Promise<void>;
}

export const CustomerFormPage: React.FC<CustomerFormPageProps> = ({
  existingCustomers = [],
  onClose,
  onSave,
}) => {
  const orchestrator = useAdminOrchestrator();
  const formRef = useRef<HTMLFormElement>(null);
  const numberInputRef = useRef<HTMLInputElement>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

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
    zipCode: "",
    address: "",
    number: "",
    neighborhood: "",
    city: "",
    state: "",
    notes: "",
  });

  const documentDuplicateEval = useMemo(
    () =>
      evaluateDocumentDuplicate(existingCustomers, formData.cpfCnpj, {
        personType: formData.personType,
        tradeName: formData.tradeName,
      }),
    [existingCustomers, formData.cpfCnpj, formData.personType, formData.tradeName]
  );
  const duplicateCustomer = documentDuplicateEval.blockingDuplicate;

  const {
    cepLoading: isSearchingCep,
    cepFeedback,
    lookupCep,
    handleCepInputChange,
  } = useCepAutofill({
    numberInputRef,
    onCepChange: (formatted) =>
      setFormData((prev) => ({ ...prev, zipCode: formatted })),
    onAddressFound: (result, formattedCep) => {
      setFormData((prev) => ({
        ...prev,
        zipCode: formattedCep,
        address: result.address || prev.address,
        neighborhood: result.neighborhood || prev.neighborhood,
        city: result.city || prev.city,
        state: (result.state || prev.state).toUpperCase().slice(0, 2),
      }));
    },
  });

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
    setIsSaving(true);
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
        companyId: OFFICIAL_COMPANY_ID,
        totalSpent: 0,
        ordersCount: 0,
        createdAt: new Date().toISOString(),
      };

      const computed = calculateCustomerStatus(basePayload, []);
      const newCustomerPayload: Partial<Customer> = {
        ...basePayload,
        status: computed.status,
      };

      if (onSave) {
        await onSave(newCustomerPayload);
      } else {
        await addCustomer(newCustomerPayload as any, { bypassCpfCheck: true });
      }

      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Cliente cadastrado com sucesso!",
        priority: "HIGH",
        customerName: primaryName,
        productName: "",
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: true, title: "Sucesso" },
      });

      onClose();
    } catch (error) {
      console.error("Erro ao cadastrar cliente:", error);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Erro ao cadastrar cliente.",
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: false, title: "Erro" },
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AdminFormPageShell
      title="Novo cliente"
      backLabel="Voltar"
      icon={<User size={18} strokeWidth={1.75} />}
      onBack={onClose}
    >
      <form
        ref={formRef}
        id="new-customer-form"
        onSubmit={handleSubmit}
        noValidate
        className="w-full flex flex-col"
      >
        {/* 1. Dados Pessoais e Comerciais */}
        <AdminFormSection
          title="Dados pessoais e comerciais"
          icon={<User size={16} strokeWidth={1.75} />}
          tint="rose"
        >
          <CustomerIdentityFields
            idPrefix="customer"
            values={formData}
            errors={errors}
            duplicateCustomer={duplicateCustomer}
            sameDocumentCustomers={documentDuplicateEval.sameDocumentCustomers}
            requiresTradeName={documentDuplicateEval.requiresTradeName}
            duplicateField={documentDuplicateEval.errorField}
            onClearError={clearError}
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
            <div className="md:col-span-2">
              <label htmlFor="customer-cep" className="admin-form-label">
                CEP
              </label>
              <div className="admin-field-with-action">
                <input
                  id="customer-cep"
                  type="text"
                  inputMode="numeric"
                  maxLength={9}
                  placeholder="00000-000"
                  className="admin-form-input flex-1 tabular-nums"
                  value={formData.zipCode}
                  onChange={(e) => handleCepInputChange(e.target.value)}
                  onBlur={() => {
                    const clean = formData.zipCode.replace(/\D/g, "");
                    if (clean.length === 8) void lookupCep(clean);
                  }}
                />
                <button
                  type="button"
                  onClick={() => void lookupCep(formData.zipCode, true)}
                  disabled={isSearchingCep}
                  className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium flex items-center gap-2 shrink-0 cursor-pointer"
                  title="Buscar CEP"
                >
                  {isSearchingCep ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Search size={16} />
                  )}
                  <span className="hidden sm:inline">Buscar</span>
                </button>
              </div>
              {cepFeedback && !isSearchingCep && (
                <p
                  className={`text-[11px] font-medium mt-1 ${
                    cepFeedback.type === "success" ? "text-emerald-700" : "text-rose-600"
                  }`}
                >
                  {cepFeedback.text}
                </p>
              )}
            </div>

            <div className="md:col-span-3">
              <label htmlFor="customer-address" className="admin-form-label">
                Logradouro / Rua
              </label>
              <input
                id="customer-address"
                type="text"
                placeholder="Rua, Avenida, Travessa..."
                className="admin-form-input"
                value={formData.address}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, address: e.target.value }))
                }
              />
            </div>

            <div className="md:col-span-1">
              <label htmlFor="customer-number" className="admin-form-label">
                Número
              </label>
              <input
                id="customer-number"
                ref={numberInputRef}
                type="text"
                placeholder="123 ou S/N"
                className="admin-form-input"
                value={formData.number}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, number: e.target.value }))
                }
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor="customer-neighborhood" className="admin-form-label">
                Bairro
              </label>
              <input
                id="customer-neighborhood"
                type="text"
                placeholder="Bairro"
                className="admin-form-input"
                value={formData.neighborhood}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, neighborhood: e.target.value }))
                }
              />
            </div>

            <div className="md:col-span-3">
              <label htmlFor="customer-city" className="admin-form-label">
                Cidade
              </label>
              <input
                id="customer-city"
                type="text"
                placeholder="Cidade"
                className="admin-form-input"
                value={formData.city}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, city: e.target.value }))
                }
              />
            </div>

            <div className="md:col-span-1">
              <label htmlFor="customer-state" className="admin-form-label">
                UF
              </label>
              <input
                id="customer-state"
                type="text"
                maxLength={2}
                placeholder="UF"
                className="admin-form-input uppercase text-center"
                value={formData.state}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    state: e.target.value.toUpperCase(),
                  }))
                }
              />
            </div>
          </div>
        </AdminFormSection>

        {/* 3. Observações */}
        <AdminFormSection
          title="Observações gerais"
          icon={<FileText size={16} strokeWidth={1.75} />}
          tint="neutral"
        >
          <label htmlFor="customer-notes" className="admin-form-label">
            Preferências e anotações comerciais
          </label>
          <textarea
            id="customer-notes"
            rows={3}
            placeholder="Preferências do cliente, restrições ou anotações comerciais..."
            className="admin-form-textarea"
            value={formData.notes}
            onChange={(e) =>
              setFormData((prev) => ({ ...prev, notes: e.target.value }))
            }
          />
        </AdminFormSection>

        <AdminFormActions
          onCancel={onClose}
          cancelLabel="Cancelar"
          submitLabel="Salvar cliente"
          savingLabel="Salvando..."
          isSaving={isSaving}
          submitIcon={<Save size={16} />}
        />
      </form>
    </AdminFormPageShell>
  );
};
