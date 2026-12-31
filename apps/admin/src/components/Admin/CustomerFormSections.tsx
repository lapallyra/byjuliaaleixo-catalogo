import React from 'react';
import { AlertCircle, Building2, Plus, Trash2, User } from 'lucide-react';
import { Customer, CustomerAddress, CustomerContact } from '@lapallyra/contracts';
import { asArray } from '@lapallyra/domain-rules';
import { formatCNPJ, formatCPF, formatPhone } from '@lapallyra/domain-rules';
import { onlyDigits } from '@lapallyra/domain-rules';

/**
 * Converts legacy DD/MM/YYYY strings to YYYY-MM-DD so `<input type="date">`
 * preserves existing records safely without clearing birth dates.
 */
export function normalizeBirthDateForDateInput(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const brMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brMatch) {
    const [, dd, mm, yyyy] = brMatch;
    return `${yyyy}-${mm}-${dd}`;
  }
  return '';
}

export function formatBirthDateDisplay(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '-';
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const [, yyyy, mm, dd] = isoMatch;
    return `${dd}/${mm}/${yyyy}`;
  }
  return trimmed;
}

export interface CustomerIdentityValues {
  personType: 'PF' | 'PJ';
  name: string;
  legalName: string;
  tradeName: string;
  responsibleName: string;
  cpfCnpj: string;
  birthDate: string;
  contact: string;
  email: string;
}

interface CustomerIdentityFieldsProps {
  idPrefix: string;
  values: CustomerIdentityValues;
  errors: Record<string, string>;
  duplicateCustomer?: Customer | null;
  sameDocumentCustomers?: Customer[];
  requiresTradeName?: boolean;
  duplicateField?: 'cpfCnpj' | 'tradeName';
  onChange: (patch: Partial<CustomerIdentityValues>) => void;
  onClearError: (field: string) => void;
}

export const CustomerIdentityFields: React.FC<CustomerIdentityFieldsProps> = ({
  idPrefix,
  values,
  errors,
  duplicateCustomer,
  sameDocumentCustomers = [],
  requiresTradeName = false,
  duplicateField,
  onChange,
  onClearError,
}) => {
  const isPJ = values.personType === 'PJ';
  const hasSharedCnpj = isPJ && sameDocumentCustomers.length > 0;
  const cnpjHasBlockingError = Boolean(errors.cpfCnpj || (duplicateCustomer && duplicateField !== 'tradeName'));
  const tradeNameHasBlockingError = Boolean(errors.tradeName || (duplicateCustomer && duplicateField === 'tradeName'));

  const handleSelectPersonType = (nextType: 'PF' | 'PJ') => {
    if (nextType === values.personType) return;

    const currentDigits = onlyDigits(values.cpfCnpj);
    const nextDoc =
      nextType === 'PF'
        ? currentDigits.length <= 11
          ? formatCPF(currentDigits)
          : ''
        : formatCNPJ(currentDigits);

    onClearError('cpfCnpj');
    onClearError('name');
    onClearError('legalName');

    if (nextType === 'PJ') {
      const carriedLegal = values.legalName.trim() || values.name.trim();
      onChange({
        personType: 'PJ',
        legalName: carriedLegal,
        cpfCnpj: nextDoc,
      });
    } else {
      const carriedName = values.name.trim() || values.legalName.trim();
      onChange({
        personType: 'PF',
        name: carriedName,
        cpfCnpj: nextDoc,
      });
    }
  };

  const handleDocChange = (raw: string) => {
    onClearError('cpfCnpj');
    const maxLen = isPJ ? 14 : 11;
    const digits = onlyDigits(raw).slice(0, maxLen);
    onChange({
      cpfCnpj: isPJ ? formatCNPJ(digits) : formatCPF(digits),
    });
  };

  return (
    <div className="space-y-4">
      {/* Seletor de Tipo de Pessoa */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-200/75">
        <div>
          <span className="admin-form-label mb-0.5">Tipo de pessoa</span>
          <p className="text-[12px] text-[#64748B]">
            Selecione o perfil para exibir os campos e validações correspondentes.
          </p>
        </div>

        <div
          role="radiogroup"
          aria-label="Tipo de pessoa"
          className="grid grid-cols-2 w-full sm:w-auto sm:inline-flex items-center gap-1 p-1 rounded-[10px] bg-slate-100/80 border border-slate-200/85"
        >
          <button
            type="button"
            role="radio"
            aria-checked={!isPJ}
            data-admin-selected={!isPJ ? 'true' : undefined}
            onClick={() => handleSelectPersonType('PF')}
            className={`admin-segmented-btn !w-full sm:!w-auto !px-2 sm:!px-3.5 h-[34px] rounded-[8px] inline-flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer whitespace-nowrap min-w-0 ${
              !isPJ ? 'admin-segmented-btn-active' : ''
            }`}
          >
            <User size={14} strokeWidth={1.8} className="shrink-0" />
            <span className="sm:hidden">PF · Física</span>
            <span className="hidden sm:inline">Pessoa Física (PF)</span>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={isPJ}
            data-admin-selected={isPJ ? 'true' : undefined}
            onClick={() => handleSelectPersonType('PJ')}
            className={`admin-segmented-btn !w-full sm:!w-auto !px-2 sm:!px-3.5 h-[34px] rounded-[8px] inline-flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer whitespace-nowrap min-w-0 ${
              isPJ ? 'admin-segmented-btn-active' : ''
            }`}
          >
            <Building2 size={14} strokeWidth={1.8} className="shrink-0" />
            <span className="sm:hidden">PJ · Jurídica</span>
            <span className="hidden sm:inline">Pessoa Jurídica (PJ)</span>
          </button>
        </div>
      </div>

      {/* Campos específicos PF / PJ */}
      {!isPJ ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="md:col-span-2 lg:col-span-2">
            <label htmlFor={`${idPrefix}-name`} className="admin-form-label">
              Nome completo <span className="text-rose-500">*</span>
            </label>
            <input
              id={`${idPrefix}-name`}
              type="text"
              required
              aria-invalid={Boolean(errors.name)}
              placeholder="Ex: Maria Alice Ferreira"
              className={`admin-form-input ${errors.name ? 'admin-form-input-error' : ''}`}
              value={values.name}
              onChange={(e) => {
                onClearError('name');
                onChange({ name: e.target.value });
              }}
            />
            {errors.name && (
              <p className="text-[12px] text-rose-600 mt-1">{errors.name}</p>
            )}
          </div>

          <div>
            <label htmlFor={`${idPrefix}-cpf`} className="admin-form-label">
              CPF
            </label>
            <input
              id={`${idPrefix}-cpf`}
              type="text"
              inputMode="numeric"
              maxLength={14}
              aria-invalid={Boolean(errors.cpfCnpj || duplicateCustomer)}
              placeholder="000.000.000-00"
              className={`admin-form-input tabular-nums ${
                errors.cpfCnpj || duplicateCustomer ? 'admin-form-input-error' : ''
              }`}
              value={values.cpfCnpj}
              onChange={(e) => handleDocChange(e.target.value)}
            />
            {errors.cpfCnpj ? (
              <p className="text-[12px] text-rose-600 mt-1">{errors.cpfCnpj}</p>
            ) : duplicateCustomer ? (
              <p className="text-[12px] text-rose-600 mt-1 flex items-start gap-1">
                <AlertCircle size={13} className="shrink-0 mt-0.5" />
                <span>
                  CPF já cadastrado para{' '}
                  <strong>{duplicateCustomer.name}</strong>
                  {duplicateCustomer.code ? ` (Cód. ${duplicateCustomer.code})` : ''}.
                </span>
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor={`${idPrefix}-birthdate`} className="admin-form-label">
              Data de nascimento
            </label>
            <input
              id={`${idPrefix}-birthdate`}
              type="date"
              className="admin-form-input tabular-nums"
              value={values.birthDate}
              onChange={(e) => onChange({ birthDate: e.target.value })}
            />
          </div>

          <div>
            <label htmlFor={`${idPrefix}-contact`} className="admin-form-label">
              WhatsApp <span className="text-rose-500">*</span>
            </label>
            <input
              id={`${idPrefix}-contact`}
              type="tel"
              required
              aria-invalid={Boolean(errors.contact)}
              placeholder="(00) 00000-0000"
              className={`admin-form-input tabular-nums ${
                errors.contact ? 'admin-form-input-error' : ''
              }`}
              value={values.contact}
              onChange={(e) => {
                onClearError('contact');
                onChange({ contact: formatPhone(e.target.value) });
              }}
            />
            {errors.contact && (
              <p className="text-[12px] text-rose-600 mt-1">{errors.contact}</p>
            )}
          </div>

          <div>
            <label htmlFor={`${idPrefix}-email`} className="admin-form-label">
              E-mail
            </label>
            <input
              id={`${idPrefix}-email`}
              type="email"
              placeholder="cliente@exemplo.com"
              className="admin-form-input"
              value={values.email}
              onChange={(e) => onChange({ email: e.target.value })}
            />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="md:col-span-2 lg:col-span-2">
            <label htmlFor={`${idPrefix}-legal-name`} className="admin-form-label">
              Razão social <span className="text-rose-500">*</span>
            </label>
            <input
              id={`${idPrefix}-legal-name`}
              type="text"
              required
              aria-invalid={Boolean(errors.legalName || errors.name)}
              placeholder="Ex: Studio Criativo Personalizados Ltda"
              className={`admin-form-input ${
                errors.legalName || errors.name ? 'admin-form-input-error' : ''
              }`}
              value={values.legalName}
              onChange={(e) => {
                onClearError('legalName');
                onClearError('name');
                onChange({ legalName: e.target.value, name: e.target.value });
              }}
            />
            {(errors.legalName || errors.name) && (
              <p className="text-[12px] text-rose-600 mt-1">
                {errors.legalName || errors.name}
              </p>
            )}
          </div>

          <div>
            <label htmlFor={`${idPrefix}-cnpj`} className="admin-form-label">
              CNPJ
            </label>
            <input
              id={`${idPrefix}-cnpj`}
              type="text"
              inputMode="numeric"
              maxLength={18}
              aria-invalid={cnpjHasBlockingError}
              placeholder="00.000.000/0000-00"
              className={`admin-form-input tabular-nums ${
                cnpjHasBlockingError ? 'admin-form-input-error' : ''
              }`}
              value={values.cpfCnpj}
              onChange={(e) => {
                onClearError('tradeName');
                handleDocChange(e.target.value);
              }}
            />
            {errors.cpfCnpj ? (
              <p className="text-[12px] text-rose-600 mt-1">{errors.cpfCnpj}</p>
            ) : duplicateCustomer && duplicateField !== 'tradeName' ? (
              <p className="text-[12px] text-rose-600 mt-1 flex items-start gap-1">
                <AlertCircle size={13} className="shrink-0 mt-0.5" />
                <span>
                  CNPJ já cadastrado para{' '}
                  <strong>{duplicateCustomer.tradeName || duplicateCustomer.legalName || duplicateCustomer.name}</strong>
                  {duplicateCustomer.code ? ` (Cód. ${duplicateCustomer.code})` : ''}.
                </span>
              </p>
            ) : hasSharedCnpj ? (
              <p className="text-[12px] text-[#0F2C59] mt-1 flex items-start gap-1">
                <AlertCircle size={13} className="shrink-0 mt-0.5 text-[#A88334]" />
                <span>
                  CNPJ já vinculado a {sameDocumentCustomers.length}{' '}
                  {sameDocumentCustomers.length === 1 ? 'cadastro' : 'cadastros'}.{' '}
                  {duplicateCustomer
                    ? 'Informe um nome fantasia distinto (secretaria ou departamento) para criar uma nova unidade independente.'
                    : 'Esta nova unidade será salva com ID, contato e endereço independentes.'}
                </span>
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor={`${idPrefix}-trade-name`} className="admin-form-label">
              Nome fantasia{hasSharedCnpj || requiresTradeName ? <span className="text-rose-500"> *</span> : null}
            </label>
            <input
              id={`${idPrefix}-trade-name`}
              type="text"
              aria-invalid={tradeNameHasBlockingError}
              placeholder={
                hasSharedCnpj
                  ? 'Ex.: Secretaria de Saúde, Depto. de Compras'
                  : 'Nome comercial ou departamento'
              }
              className={`admin-form-input ${
                tradeNameHasBlockingError ? 'admin-form-input-error' : ''
              }`}
              value={values.tradeName}
              onChange={(e) => {
                onClearError('tradeName');
                onChange({ tradeName: e.target.value });
              }}
            />
            {errors.tradeName ? (
              <p className="text-[12px] text-rose-600 mt-1">{errors.tradeName}</p>
            ) : duplicateCustomer && duplicateField === 'tradeName' ? (
              <p className="text-[12px] text-rose-600 mt-1 flex items-start gap-1">
                <AlertCircle size={13} className="shrink-0 mt-0.5" />
                <span>
                  {requiresTradeName
                    ? 'Informe um nome fantasia distinto para diferenciar esta unidade/departamento.'
                    : `Já existe um cadastro com este CNPJ e nome fantasia (${duplicateCustomer.tradeName || duplicateCustomer.legalName || duplicateCustomer.name}).`}
                </span>
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor={`${idPrefix}-responsible`} className="admin-form-label">
              Nome do responsável
            </label>
            <input
              id={`${idPrefix}-responsible`}
              type="text"
              placeholder="Pessoa de contato principal"
              className="admin-form-input"
              value={values.responsibleName}
              onChange={(e) => onChange({ responsibleName: e.target.value })}
            />
          </div>

          <div>
            <label htmlFor={`${idPrefix}-contact`} className="admin-form-label">
              WhatsApp <span className="text-rose-500">*</span>
            </label>
            <input
              id={`${idPrefix}-contact`}
              type="tel"
              required
              aria-invalid={Boolean(errors.contact)}
              placeholder="(00) 00000-0000"
              className={`admin-form-input tabular-nums ${
                errors.contact ? 'admin-form-input-error' : ''
              }`}
              value={values.contact}
              onChange={(e) => {
                onClearError('contact');
                onChange({ contact: formatPhone(e.target.value) });
              }}
            />
            {errors.contact && (
              <p className="text-[12px] text-rose-600 mt-1">{errors.contact}</p>
            )}
          </div>

          <div className="md:col-span-2 lg:col-span-3">
            <label htmlFor={`${idPrefix}-email`} className="admin-form-label">
              E-mail
            </label>
            <input
              id={`${idPrefix}-email`}
              type="email"
              placeholder="contato@empresa.com.br"
              className="admin-form-input"
              value={values.email}
              onChange={(e) => onChange({ email: e.target.value })}
            />
          </div>
        </div>
      )}
    </div>
  );
};

interface AddressesSectionProps {
  addresses: CustomerAddress[];
  onChange: (addresses: CustomerAddress[]) => void;
}

export const AddressesSection: React.FC<AddressesSectionProps> = ({ addresses, onChange }) => {
  const safeAddresses = asArray<CustomerAddress>(addresses).filter(Boolean);

  const addAddress = () => {
    onChange([...safeAddresses, {
      id: Math.random().toString(),
      alias: 'Novo Endereço',
      zipCode: '',
      street: '',
      number: '',
      neighborhood: '',
      city: '',
      state: '',
      isMain: safeAddresses.length === 0
    }]);
  };

  const removeAddress = (id: string) => {
    onChange(safeAddresses.filter(a => a.id !== id));
  };

  return (
    <div className="space-y-3 pt-3 border-t border-slate-200/80">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-semibold text-[#1B2537]">Endereços</span>
        <button
          type="button"
          onClick={addAddress}
          className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
        >
          <Plus size={16} /> Adicionar
        </button>
      </div>
      {safeAddresses.map((addr, idx) => (
        <div key={addr.id || idx} className="bg-slate-50/75 p-3 rounded-[10px] border border-slate-200/80 text-[13px] flex justify-between items-center gap-2">
          <span className="truncate">{addr.alias || 'Endereço'} - {addr.street}, {addr.number}</span>
          <button
            type="button"
            onClick={() => removeAddress(addr.id)}
            className="h-8 w-8 rounded-[8px] text-rose-500 hover:bg-rose-50 inline-flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="Remover endereço"
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
    </div>
  );
};

interface ContactsSectionProps {
  contacts: CustomerContact[];
  onChange: (contacts: CustomerContact[]) => void;
}

export const ContactsSection: React.FC<ContactsSectionProps> = ({ contacts, onChange }) => {
  const safeContacts = asArray<CustomerContact>(contacts).filter(Boolean);

  const addContact = () => {
    onChange([...safeContacts, {
      id: Math.random().toString(),
      name: '',
      phone: '',
      type: 'Outro',
      isMain: safeContacts.length === 0
    }]);
  };

  const removeContact = (id: string) => {
    onChange(safeContacts.filter(c => c.id !== id));
  };

  return (
    <div className="space-y-3 pt-3 border-t border-slate-200/80">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-semibold text-[#1B2537]">Contatos</span>
        <button
          type="button"
          onClick={addContact}
          className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
        >
          <Plus size={16} /> Adicionar
        </button>
      </div>
      {safeContacts.map((c, idx) => (
        <div key={c.id || idx} className="bg-slate-50/75 p-3 rounded-[10px] border border-slate-200/80 text-[13px] flex justify-between items-center gap-2">
          <span className="truncate">{c.name || 'Contato'} - {c.phone}</span>
          <button
            type="button"
            onClick={() => removeContact(c.id)}
            className="h-8 w-8 rounded-[8px] text-rose-500 hover:bg-rose-50 inline-flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="Remover contato"
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
    </div>
  );
};
