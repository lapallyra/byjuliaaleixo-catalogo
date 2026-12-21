import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { CustomerAddress, CustomerContact } from '../../types';
import { asArray } from '../../utils/safeData';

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
