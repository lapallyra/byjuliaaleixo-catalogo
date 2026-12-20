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
    <div className="space-y-4 pt-4 border-t border-[#E5E5EA]">
      <h5 className="text-[10px] font-extrabold uppercase tracking-widest text-[#cca062] flex items-center justify-between">
        Endereços
        <button type="button" onClick={addAddress} className="text-[#1C1C1E]"><Plus size={14} /></button>
      </h5>
      {safeAddresses.map((addr, idx) => (
        <div key={addr.id || idx} className="bg-[#FAF9F6] p-3 rounded-xl border border-[#E5E5EA] text-xs flex justify-between items-center">
          <span>{addr.alias || 'Endereço'} - {addr.street}, {addr.number}</span>
          <button type="button" onClick={() => removeAddress(addr.id)} className="text-rose-500"><Trash2 size={14} /></button>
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
    <div className="space-y-4 pt-4 border-t border-[#E5E5EA]">
      <h5 className="text-[10px] font-extrabold uppercase tracking-widest text-[#cca062] flex items-center justify-between">
        Contatos
        <button type="button" onClick={addContact} className="text-[#1C1C1E]"><Plus size={14} /></button>
      </h5>
      {safeContacts.map((c, idx) => (
        <div key={c.id || idx} className="bg-[#FAF9F6] p-3 rounded-xl border border-[#E5E5EA] text-xs flex justify-between items-center">
          <span>{c.name || 'Contato'} - {c.phone}</span>
          <button type="button" onClick={() => removeContact(c.id)} className="text-rose-500"><Trash2 size={14} /></button>
        </div>
      ))}
    </div>
  );
};
