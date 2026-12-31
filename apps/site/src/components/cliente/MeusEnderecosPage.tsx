import React, { useRef, useState } from 'react';
import { useCustomer } from '../../hooks/useCustomer';
import { updateMyCustomerProfile } from '../../services/firebaseService';
import { CustomerAddress } from '@lapallyra/contracts';
import { MapPin, Plus, Trash2, Edit2, CheckCircle, Loader2, Search, X, Save } from 'lucide-react';
import { appConfirm, appToast } from '../AppDialogProvider';
import { useCepAutofill } from '../../hooks/useCepAutofill';
import { formatCep } from '@lapallyra/domain-rules';

interface AddressDraft {
  id: string;
  alias: string;
  zipCode: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  isMain: boolean;
}

const emptyDraft = (isMain: boolean): AddressDraft => ({
  id: '',
  alias: 'Casa',
  zipCode: '',
  street: '',
  number: '',
  complement: '',
  neighborhood: '',
  city: '',
  state: '',
  isMain,
});

export const MeusEnderecosPage: React.FC = () => {
  const { customer, loading } = useCustomer();
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [draft, setDraft] = useState<AddressDraft>(emptyDraft(true));
  const numberInputRef = useRef<HTMLInputElement>(null);

  const { cepLoading, cepFeedback, lookupCep, handleCepInputChange, resetCepState } =
    useCepAutofill({
      numberInputRef,
      onCepChange: (formatted) => {
        setFormError(null);
        setDraft((prev) => ({ ...prev, zipCode: formatted }));
      },
      onAddressFound: (result, formattedCep) => {
        setDraft((prev) => ({
          ...prev,
          zipCode: formattedCep,
          street: result.address || prev.street,
          neighborhood: result.neighborhood || prev.neighborhood,
          city: result.city || prev.city,
          state: (result.state || prev.state).toUpperCase().slice(0, 2),
        }));
      },
    });

  if (loading) {
    return (
      <div className="p-12 text-center text-stone-500 flex flex-col items-center justify-center">
        <div className="w-10 h-10 rounded-full border-4 border-[#0F2C59] border-t-transparent animate-spin mb-3" />
        <p className="text-xs font-semibold text-[#1B2537]">Carregando seus endereços...</p>
      </div>
    );
  }

  if (!customer) {
    return (
      <div className="bg-white rounded-3xl p-12 text-center border border-[#D4AF37]/25 shadow-2xs">
        <p className="text-xs text-[#1B2537]/70">Perfil de cliente não encontrado.</p>
      </div>
    );
  }

  const addresses = Array.isArray(customer.addresses) ? customer.addresses : [];

  const handleUpdate = async (updatedAddresses: CustomerAddress[]) => {
    if (!customer) return;
    const mainAddr = updatedAddresses.find((a) => a.isMain) || updatedAddresses[0];
    await updateMyCustomerProfile(customer.id, {
      addresses: updatedAddresses,
      ...(mainAddr
        ? {
            zipCode: mainAddr.zipCode || '',
            address: mainAddr.street || '',
            number: mainAddr.number || '',
            neighborhood: mainAddr.neighborhood || '',
            city: mainAddr.city || '',
            state: mainAddr.state || '',
          }
        : {}),
    });
  };

  const openNewAddress = () => {
    const next = emptyDraft(addresses.length === 0);
    setDraft(next);
    setFormError(null);
    resetCepState('');
    setFormOpen(true);
  };

  const openEditAddress = (addr: CustomerAddress) => {
    const fmtCep = addr.zipCode ? formatCep(addr.zipCode) : '';
    setDraft({
      id: addr.id,
      alias: addr.alias || 'Endereço de Entrega',
      zipCode: fmtCep,
      street: addr.street || '',
      number: addr.number || '',
      complement: addr.complement || '',
      neighborhood: addr.neighborhood || '',
      city: addr.city || '',
      state: (addr.state || '').toUpperCase().slice(0, 2),
      isMain: Boolean(addr.isMain),
    });
    setFormError(null);
    resetCepState(fmtCep);
    setFormOpen(true);
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormError(null);

    if (!draft.street.trim() || !draft.number.trim() || !draft.city.trim() || !draft.state.trim()) {
      setFormError('Preencha Logradouro, Número, Cidade e UF para salvar o endereço.');
      return;
    }

    setSaving(true);
    try {
      const targetId = draft.id || `addr_${Date.now()}`;
      const newEntry: CustomerAddress = {
        id: targetId,
        alias: draft.alias.trim() || 'Endereço de Entrega',
        zipCode: formatCep(draft.zipCode),
        street: draft.street.trim(),
        number: draft.number.trim(),
        complement: draft.complement.trim(),
        neighborhood: draft.neighborhood.trim(),
        city: draft.city.trim(),
        state: draft.state.trim().toUpperCase().slice(0, 2),
        isMain: draft.isMain || addresses.length === 0,
      };

      const exists = addresses.some((a) => a.id === targetId);
      let nextList = exists
        ? addresses.map((a) => (a.id === targetId ? newEntry : a))
        : [...addresses, newEntry];

      if (newEntry.isMain) {
        nextList = nextList.map((a) => ({ ...a, isMain: a.id === targetId }));
      }

      await handleUpdate(nextList);
      setFormOpen(false);
      appToast(exists ? 'Endereço atualizado com sucesso.' : 'Endereço adicionado com sucesso.', 'success');
    } catch (error) {
      console.error('Erro ao salvar endereço:', error);
      setFormError('Não foi possível salvar o endereço. Tente novamente.');
    } finally {
      setSaving(false);
    }
  };

  const setAsMain = async (id: string) => {
    try {
      const updated = addresses.map((addr) => ({ ...addr, isMain: addr.id === id }));
      await handleUpdate(updated);
      appToast('Endereço principal atualizado.', 'success');
    } catch (error) {
      console.error('Erro ao definir principal:', error);
    }
  };

  const removeAddress = async (id: string) => {
    if (
      await appConfirm({
        title: 'Excluir endereço',
        message: 'Deseja remover este endereço?',
        danger: true,
        confirmText: 'Excluir',
      })
    ) {
      try {
        await handleUpdate(addresses.filter((addr) => addr.id !== id));
        appToast('Endereço excluído com sucesso.', 'success');
      } catch (error) {
        console.error('Erro ao excluir endereço:', error);
      }
    }
  };

  return (
    <div className="space-y-5 pb-8 px-2 sm:px-3">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-3xl p-5 border border-[#D4AF37]/25 shadow-2xs">
        <div>
          <h1 className="whitespace-nowrap text-[clamp(1.15rem,2.6vw,1.5rem)] font-bold text-[#0F2C59] tracking-tight">
            Meus Endereços
          </h1>
          <p className="text-xs text-[#1B2537]/70 mt-0.5">
            Gerencie os locais de entrega dos seus pedidos artesanais
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-xs font-bold bg-[#F3ECDF] text-[#A88334] px-3.5 py-1.5 rounded-full border border-[#D4AF37]/25">
            {addresses.length} {addresses.length === 1 ? 'endereço' : 'endereços'}
          </span>
          <button
            type="button"
            onClick={openNewAddress}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0F2C59] hover:bg-[#163B75] text-white text-xs font-bold transition-colors cursor-pointer"
          >
            <Plus size={14} /> Novo Endereço
          </button>
        </div>
      </div>

      {formOpen && (
        <form
          onSubmit={handleSaveAddress}
          className="bg-white rounded-3xl p-5 sm:p-6 border border-[#D4AF37]/35 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#D4AF37]/20">
            <h2 className="whitespace-nowrap text-[clamp(0.95rem,2vw,1.1rem)] font-bold text-[#0F2C59]">
              {draft.id ? 'Editar Endereço' : 'Adicionar Novo Endereço'}
            </h2>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="p-2 rounded-xl text-[#1B2537]/60 hover:bg-[#F3ECDF] cursor-pointer"
              aria-label="Fechar formulário de endereço"
            >
              <X size={16} />
            </button>
          </div>

          {formError && (
            <div className="p-3 rounded-xl bg-[#FAF8F5] border border-[#A88334]/50 text-[#0F2C59] text-xs font-semibold">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-6 gap-3.5">
            <div className="sm:col-span-2 space-y-1">
              <label htmlFor="my-addr-alias" className="text-[11px] font-bold text-[#0F2C59]/80 uppercase tracking-wider">
                Identificação
              </label>
              <input
                id="my-addr-alias"
                type="text"
                value={draft.alias}
                onChange={(e) => setDraft({ ...draft, alias: e.target.value })}
                placeholder="Ex: Casa, Trabalho"
                className="w-full bg-[#FAF8F5] border border-[#D4AF37]/30 rounded-xl px-3.5 py-2.5 text-sm text-[#1B2537] outline-none focus:border-[#0F2C59]"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label htmlFor="my-addr-cep" className="text-[11px] font-bold text-[#0F2C59]/80 uppercase tracking-wider">
                CEP (busca automática)
              </label>
              <div className="flex gap-1.5">
                <input
                  id="my-addr-cep"
                  type="text"
                  inputMode="numeric"
                  maxLength={9}
                  value={draft.zipCode}
                  onChange={(e) => handleCepInputChange(e.target.value)}
                  onBlur={() => {
                    const clean = draft.zipCode.replace(/\D/g, '');
                    if (clean.length === 8) void lookupCep(clean);
                  }}
                  placeholder="00000-000"
                  className="w-full bg-[#FAF8F5] border border-[#D4AF37]/30 rounded-xl px-3.5 py-2.5 text-sm text-[#1B2537] outline-none focus:border-[#0F2C59] tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => void lookupCep(draft.zipCode, true)}
                  disabled={cepLoading}
                  title="Buscar CEP"
                  className="px-3 rounded-xl bg-[#F3ECDF] hover:bg-[#EAE0CC] border border-[#D4AF37]/30 text-[#0F2C59] flex items-center justify-center shrink-0 cursor-pointer"
                >
                  {cepLoading ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
                </button>
              </div>
              {cepFeedback && !cepLoading && (
                <p className={`text-[11px] font-medium ${cepFeedback.type === 'success' ? 'text-emerald-700' : 'text-[#A88334]'}`}>
                  {cepFeedback.text}
                </p>
              )}
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label htmlFor="my-addr-uf" className="text-[11px] font-bold text-[#0F2C59]/80 uppercase tracking-wider">
                UF *
              </label>
              <input
                id="my-addr-uf"
                type="text"
                maxLength={2}
                value={draft.state}
                onChange={(e) => setDraft({ ...draft, state: e.target.value.toUpperCase().slice(0, 2) })}
                placeholder="PR"
                className="w-full bg-[#FAF8F5] border border-[#D4AF37]/30 rounded-xl px-3.5 py-2.5 text-sm uppercase text-[#1B2537] outline-none focus:border-[#0F2C59]"
              />
            </div>

            <div className="sm:col-span-4 space-y-1">
              <label htmlFor="my-addr-street" className="text-[11px] font-bold text-[#0F2C59]/80 uppercase tracking-wider">
                Logradouro (Rua / Av.) *
              </label>
              <input
                id="my-addr-street"
                type="text"
                value={draft.street}
                onChange={(e) => setDraft({ ...draft, street: e.target.value })}
                placeholder="Rua, Avenida..."
                className="w-full bg-[#FAF8F5] border border-[#D4AF37]/30 rounded-xl px-3.5 py-2.5 text-sm text-[#1B2537] outline-none focus:border-[#0F2C59]"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label htmlFor="my-addr-number" className="text-[11px] font-bold text-[#0F2C59]/80 uppercase tracking-wider">
                Número *
              </label>
              <input
                id="my-addr-number"
                ref={numberInputRef}
                type="text"
                value={draft.number}
                onChange={(e) => setDraft({ ...draft, number: e.target.value })}
                placeholder="Ex: 123"
                className="w-full bg-[#FAF8F5] border border-[#D4AF37]/30 rounded-xl px-3.5 py-2.5 text-sm text-[#1B2537] outline-none focus:border-[#0F2C59]"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label htmlFor="my-addr-neighborhood" className="text-[11px] font-bold text-[#0F2C59]/80 uppercase tracking-wider">
                Bairro
              </label>
              <input
                id="my-addr-neighborhood"
                type="text"
                value={draft.neighborhood}
                onChange={(e) => setDraft({ ...draft, neighborhood: e.target.value })}
                placeholder="Bairro"
                className="w-full bg-[#FAF8F5] border border-[#D4AF37]/30 rounded-xl px-3.5 py-2.5 text-sm text-[#1B2537] outline-none focus:border-[#0F2C59]"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label htmlFor="my-addr-city" className="text-[11px] font-bold text-[#0F2C59]/80 uppercase tracking-wider">
                Cidade *
              </label>
              <input
                id="my-addr-city"
                type="text"
                value={draft.city}
                onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                placeholder="Cidade"
                className="w-full bg-[#FAF8F5] border border-[#D4AF37]/30 rounded-xl px-3.5 py-2.5 text-sm text-[#1B2537] outline-none focus:border-[#0F2C59]"
              />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <label htmlFor="my-addr-complement" className="text-[11px] font-bold text-[#0F2C59]/80 uppercase tracking-wider">
                Complemento
              </label>
              <input
                id="my-addr-complement"
                type="text"
                value={draft.complement}
                onChange={(e) => setDraft({ ...draft, complement: e.target.value })}
                placeholder="Apto, bloco..."
                className="w-full bg-[#FAF8F5] border border-[#D4AF37]/30 rounded-xl px-3.5 py-2.5 text-sm text-[#1B2537] outline-none focus:border-[#0F2C59]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#D4AF37]/20">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#1B2537] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.isMain}
                onChange={(e) => setDraft({ ...draft, isMain: e.target.checked })}
                className="w-4 h-4 accent-[#0F2C59]"
              />
              Definir como endereço principal
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-4 py-2 rounded-xl bg-[#F3ECDF] text-[#0F2C59] text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                <span>{saving ? 'Salvando...' : 'Salvar Endereço'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {addresses.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 text-center border border-[#D4AF37]/25 shadow-2xs space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#F3ECDF] text-[#A88334] flex items-center justify-center mx-auto">
            <MapPin size={24} />
          </div>
          <h3 className="text-base font-bold text-[#0F2C59]">Nenhum endereço cadastrado</h3>
          <p className="text-xs text-[#1B2537]/70 max-w-sm mx-auto">
            Cadastre seu endereço acima ou durante o checkout para agilizar entregas futuras.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {addresses.map((addr) => (
            <div
              key={addr.id}
              className={`bg-white p-5 rounded-3xl border ${
                addr.isMain ? 'border-[#0F2C59] ring-1 ring-[#0F2C59]/20' : 'border-[#D4AF37]/25'
              } shadow-2xs relative flex flex-col justify-between`}
            >
              <div>
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-[#F3ECDF] text-[#A88334] flex items-center justify-center">
                      <MapPin size={16} />
                    </div>
                    <h3 className="font-bold text-sm text-[#0F2C59]">
                      {addr.alias || 'Endereço de Entrega'}
                    </h3>
                  </div>
                  {addr.isMain && (
                    <span className="text-[10px] font-bold bg-[#0F2C59] text-white px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                      Principal
                    </span>
                  )}
                </div>

                <div className="space-y-1 text-xs text-[#1B2537]/75 pl-1">
                  <p className="font-medium text-[#1B2537]">
                    {addr.street}, {addr.number} {addr.complement && `- ${addr.complement}`}
                  </p>
                  <p>
                    {addr.neighborhood} - {addr.city}/{addr.state}
                  </p>
                  <p className="text-[#1B2537]/55 font-mono text-[11px]">CEP: {addr.zipCode}</p>
                </div>
              </div>

              <div className="flex items-center justify-between pt-4 mt-4 border-t border-[#D4AF37]/15">
                {!addr.isMain ? (
                  <button
                    type="button"
                    onClick={() => void setAsMain(addr.id)}
                    className="text-xs font-bold text-[#A88334] hover:underline cursor-pointer"
                  >
                    Definir como principal
                  </button>
                ) : (
                  <span className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1">
                    <CheckCircle size={13} /> Usado por padrão
                  </span>
                )}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEditAddress(addr)}
                    className="p-2 rounded-xl text-[#0F2C59] hover:bg-[#F3ECDF] transition-colors cursor-pointer"
                    title="Editar Endereço"
                  >
                    <Edit2 size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeAddress(addr.id)}
                    className="p-2 rounded-xl text-[#A88334] hover:bg-[#FAF8F5] hover:text-[#0F2C59] transition-colors cursor-pointer"
                    title="Excluir Endereço"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
