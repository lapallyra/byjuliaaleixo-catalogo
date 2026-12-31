import React, { useState, useEffect, useRef } from 'react';
import { useCustomer } from '../../hooks/useCustomer';
import { updateMyCustomerProfile, registerMyCustomerProfile } from '../../services/firebaseService';
import { useAuth } from '../AuthProvider';
import { 
  User, 
  Phone, 
  Mail, 
  Save, 
  X, 
  Edit2, 
  Shield, 
  Key, 
  CheckCircle2, 
  AlertCircle,
  Calendar,
  CreditCard,
  Sparkles,
  MapPin,
  Search,
  Loader2,
} from 'lucide-react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '../../lib/firebase';
import { appToast } from '../AppDialogProvider';
import { formatCPFOrCNPJ, formatPhone } from '@lapallyra/domain-rules';
import { validateCpfOrCnpj } from '@lapallyra/domain-rules';
import { useCepAutofill } from '../../hooks/useCepAutofill';
import { formatCep } from '@lapallyra/domain-rules';
import { formatOrderDateBR } from '@lapallyra/domain-rules';

export const MinhaContaPage: React.FC = () => {
  const { customer, loading } = useCustomer();
  const { user } = useAuth();
  
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  const numberInputRef = useRef<HTMLInputElement>(null);

  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    cpfCnpj: '',
    birthDate: '',
    notes: '',
    zipCode: '',
    address: '',
    number: '',
    neighborhood: '',
    city: '',
    state: '',
  });

  const { cepLoading, cepFeedback, lookupCep, handleCepInputChange, resetCepState } =
    useCepAutofill({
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

  useEffect(() => {
    if (customer) {
      const mainAddr = Array.isArray(customer.addresses)
        ? customer.addresses.find((a) => a.isMain) || customer.addresses[0]
        : undefined;
      const initialCep = formatCep(customer.zipCode || mainAddr?.zipCode || '');
      resetCepState(initialCep);
      setFormData({
        name: customer.name || '',
        phone: formatPhone(customer.contact || customer.phone || ''),
        cpfCnpj: formatCPFOrCNPJ(customer.cpfCnpj || (customer as any).cpf || ''),
        birthDate: (customer as any).birthDate || '',
        notes: customer.notes || '',
        zipCode: initialCep,
        address: customer.address || mainAddr?.street || '',
        number: customer.number || mainAddr?.number || '',
        neighborhood: customer.neighborhood || mainAddr?.neighborhood || '',
        city: customer.city || mainAddr?.city || '',
        state: (customer.state || mainAddr?.state || '').toUpperCase().slice(0, 2),
      });
    } else if (user) {
      resetCepState('');
      setFormData({
        name: user.displayName || '',
        phone: formatPhone(user.phoneNumber || ''),
        cpfCnpj: '',
        birthDate: '',
        notes: '',
        zipCode: '',
        address: '',
        number: '',
        neighborhood: '',
        city: '',
        state: '',
      });
    }
  }, [customer, user, resetCepState]);

  if (loading) {
    return (
      <div className="p-8 text-center text-stone-500 flex flex-col items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-[#8C6D37] border-t-transparent animate-spin mb-3" />
        <p className="text-xs font-semibold text-[#2A2421]">Carregando dados da sua conta...</p>
      </div>
    );
  }

  const handleSave = async () => {
    setSuccessMsg(null);
    setErrorMsg(null);

    const trimmedName = formData.name.trim();
    const phoneDigits = formData.phone.replace(/\D/g, '');
    if (trimmedName.length < 2) {
      setErrorMsg('Informe seu nome completo.');
      return;
    }
    if (phoneDigits.length < 10) {
      setErrorMsg('Informe um número de WhatsApp / Telefone válido com DDD.');
      return;
    }

    const docValidation = validateCpfOrCnpj(formData.cpfCnpj);
    if (!docValidation.valid) {
      setErrorMsg(docValidation.error || 'Informe um CPF ou CNPJ válido.');
      return;
    }

    setSaving(true);
    try {
      const addressPatch = {
        zipCode: formatCep(formData.zipCode),
        address: formData.address.trim(),
        number: formData.number.trim(),
        neighborhood: formData.neighborhood.trim(),
        city: formData.city.trim(),
        state: formData.state.trim().toUpperCase().slice(0, 2),
      };

      const existingAddresses = Array.isArray(customer?.addresses) ? [...customer.addresses] : [];
      if (addressPatch.address || addressPatch.zipCode) {
        const mainIdx = existingAddresses.findIndex((a) => a.isMain);
        const mainObj = {
          id: mainIdx >= 0 ? existingAddresses[mainIdx].id : `addr_${Date.now()}`,
          alias: mainIdx >= 0 ? existingAddresses[mainIdx].alias || 'Principal' : 'Principal',
          street: addressPatch.address,
          number: addressPatch.number,
          complement: mainIdx >= 0 ? existingAddresses[mainIdx].complement || '' : '',
          neighborhood: addressPatch.neighborhood,
          city: addressPatch.city,
          state: addressPatch.state,
          zipCode: addressPatch.zipCode,
          isMain: true,
        };
        if (mainIdx >= 0) {
          existingAddresses[mainIdx] = mainObj;
        } else {
          existingAddresses.unshift(mainObj);
        }
      }

      if (customer?.id) {
        const editablePatch: any = {
          name: trimmedName,
          phone: formData.phone.trim(),
          contact: formData.phone.trim(),
          birthDate: formData.birthDate,
          notes: formData.notes,
          ...addressPatch,
          ...(existingAddresses.length > 0 ? { addresses: existingAddresses } : {}),
        };
        if (!customer.cpfCnpj && formData.cpfCnpj.trim()) {
          editablePatch.cpfCnpj = formData.cpfCnpj.trim();
        }
        await updateMyCustomerProfile(customer.id, editablePatch);
      } else if (user?.email) {
        await registerMyCustomerProfile({
          name: trimmedName || user.displayName || 'Cliente',
          phone: formData.phone.trim(),
          contact: formData.phone.trim(),
          cpfCnpj: formData.cpfCnpj.trim(),
          birthDate: formData.birthDate,
          notes: formData.notes,
          ...addressPatch,
          ...(existingAddresses.length > 0 ? { addresses: existingAddresses } : {}),
        } as any);
      }
      setEditing(false);
      setSuccessMsg('Dados do perfil atualizados com sucesso!');
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (error: any) {
      console.error('Erro ao atualizar perfil:', error);
      setErrorMsg('Não foi possível salvar as alterações. Tente novamente.');
    } finally {
      setSaving(false);
    }
  };

  const handleSendResetPassword = async () => {
    const targetEmail = customer?.email || user?.email;
    if (!targetEmail) return;
    try {
      await sendPasswordResetEmail(auth, targetEmail);
      setResetSent(true);
      setTimeout(() => setResetSent(false), 6000);
    } catch (err: any) {
      console.error('Reset password error:', err);
      appToast('Erro ao solicitar e-mail de redefinição.', 'error');
    }
  };

  const activeEmail = customer?.email || user?.email || 'Sem e-mail cadastrado';

  return (
    <div className="space-y-5 pb-8 px-2 sm:px-3">
      
      {/* HEADER PAGE */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white rounded-3xl p-5 border border-stone-200/80 shadow-2xs">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#2A2421] tracking-tight">Minha Conta & Perfil</h1>
          <p className="text-xs text-[#6E645E] mt-0.5">
            Gerencie suas informações pessoais e credenciais da Madrinha.
          </p>
        </div>

        {!editing ? (
          <button 
            onClick={() => setEditing(true)} 
            className="flex items-center gap-2 text-xs font-bold bg-[#F5F1EB] hover:bg-[#2A2421] text-[#2A2421] hover:text-white px-5 py-2.5 rounded-full border border-stone-200/80 transition-all shadow-2xs cursor-pointer self-start sm:self-auto"
          >
            <Edit2 size={14} /> Editar Perfil
          </button>
        ) : (
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button 
              onClick={() => setEditing(false)} 
              className="text-xs font-bold bg-stone-100 hover:bg-stone-200 text-[#2A2421] px-4 py-2.5 rounded-full transition-all cursor-pointer"
            >
              <X size={14} /> Cancelar
            </button>
            <button 
              onClick={handleSave} 
              disabled={saving}
              className="text-xs font-bold bg-[#2A2421] hover:bg-[#8C6D37] text-white px-5 py-2.5 rounded-full transition-all shadow-2xs flex items-center gap-2 cursor-pointer"
            >
              {saving ? 'Salvando...' : (
                <>
                  <Save size={14} />
                  <span>Salvar Alterações</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* FEEDBACK NOTIFICATIONS */}
      {successMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2.5">
          <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-center gap-2.5">
          <AlertCircle size={16} className="text-red-500 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* MAIN PROFILE CARD */}
      <div className="bg-white p-5 sm:p-6 rounded-3xl border border-stone-200/80 shadow-2xs space-y-6">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-[#8C6D37] border-b border-stone-200/80 pb-3">
          <Sparkles size={14} />
          <span>Dados Pessoais</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          
          {/* NOME COMPLETO */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-[#6E645E] uppercase tracking-wider">
              Nome Completo
            </label>
            {editing ? (
              <input 
                type="text"
                value={formData.name} 
                onChange={(e) => setFormData({...formData, name: e.target.value})} 
                className="w-full bg-[#F5F1EB] p-3 rounded-xl border border-stone-200/80 text-xs text-[#2A2421] focus:outline-none focus:border-[#8C6D37]" 
              />
            ) : (
              <div className="flex items-center gap-3 p-3 bg-[#F5F1EB]/60 rounded-xl border border-stone-200/60 text-xs text-[#2A2421]">
                <User size={18} className="text-[#8C6D37] shrink-0" />
                <span className="font-semibold">{formData.name || 'Não informado'}</span>
              </div>
            )}
          </div>

          {/* EMAIL */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-[#6E645E] uppercase tracking-wider">
              E-mail de Acesso (Login)
            </label>
            <div className="flex items-center gap-3 p-3 bg-[#F5F1EB]/60 rounded-xl border border-stone-200/60 text-xs text-[#2A2421]">
              <Mail size={18} className="text-[#8C6D37] shrink-0" />
              <span className="font-semibold">{activeEmail}</span>
              <span className="ml-auto text-[10px] bg-emerald-100 text-emerald-800 px-2.5 py-0.5 rounded-full font-bold">Verificado</span>
            </div>
          </div>

          {/* TELEFONE */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-[#6E645E] uppercase tracking-wider">
              WhatsApp / Telefone *
            </label>
            {editing ? (
              <input 
                type="tel"
                value={formData.phone} 
                onChange={(e) => setFormData({...formData, phone: formatPhone(e.target.value)})} 
                placeholder="(11) 99999-9999"
                className="w-full bg-[#F5F1EB] p-3 rounded-xl border border-stone-200/80 text-xs text-[#2A2421] focus:outline-none focus:border-[#8C6D37]" 
              />
            ) : (
              <div className="flex items-center gap-3 p-3 bg-[#F5F1EB]/60 rounded-xl border border-stone-200/60 text-xs text-[#2A2421]">
                <Phone size={18} className="text-[#8C6D37] shrink-0" />
                <span className="font-semibold">{formData.phone || 'Não informado'}</span>
              </div>
            )}
          </div>

          {/* CPF / CNPJ */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-[#6E645E] uppercase tracking-wider">
              CPF ou CNPJ * (Pessoa Física ou Jurídica)
            </label>
            {editing ? (
              <input 
                type="text"
                value={formData.cpfCnpj} 
                onChange={(e) => setFormData({...formData, cpfCnpj: formatCPFOrCNPJ(e.target.value)})} 
                placeholder="000.000.000-00 ou 00.000.000/0000-00"
                className="w-full bg-[#F5F1EB] p-3 rounded-xl border border-stone-200/80 text-xs text-[#2A2421] focus:outline-none focus:border-[#8C6D37]" 
              />
            ) : (
              <div className="flex items-center gap-3 p-3 bg-[#F5F1EB]/60 rounded-xl border border-stone-200/60 text-xs text-[#2A2421]">
                <CreditCard size={18} className="text-[#8C6D37] shrink-0" />
                <span className="font-semibold">{formData.cpfCnpj || 'Não cadastrado'}</span>
              </div>
            )}
          </div>

          {/* DATA DE NASCIMENTO */}
          <div className="space-y-1.5 md:col-span-2">
            <label className="text-[11px] font-bold text-[#6E645E] uppercase tracking-wider">
              Data de Nascimento (para Mimos de Aniversário)
            </label>
            {editing ? (
              <input 
                type="date"
                value={formData.birthDate} 
                onChange={(e) => setFormData({...formData, birthDate: e.target.value})} 
                className="w-full bg-[#F5F1EB] p-3 rounded-xl border border-stone-200/80 text-xs text-[#2A2421] focus:outline-none focus:border-[#8C6D37]" 
              />
            ) : (
              <div className="flex items-center gap-3 p-3 bg-[#F5F1EB]/60 rounded-xl border border-stone-200/60 text-xs text-[#2A2421]">
                <Calendar size={18} className="text-[#8C6D37] shrink-0" />
                <span className="font-semibold">{formData.birthDate ? (formatOrderDateBR(formData.birthDate) || 'Não informada') : 'Não informada'}</span>
              </div>
            )}
          </div>

        </div>
      </div>

      {/* ADDRESS CARD (CEP autofill + Number auto-focus) */}
      <div className="bg-white p-5 sm:p-6 rounded-3xl border border-stone-200/80 shadow-2xs space-y-5">
        <div className="flex items-center justify-between border-b border-stone-200/80 pb-3">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-[#8C6D37]">
            <MapPin size={14} />
            <span>Endereço Principal</span>
          </div>
          {editing && (
            <span className="text-[11px] text-[#6E645E]">Preenchimento automático pelo CEP</span>
          )}
        </div>

        {editing ? (
          <div className="grid grid-cols-1 sm:grid-cols-6 gap-4">
            <div className="sm:col-span-2 space-y-1.5">
              <label htmlFor="account-cep" className="text-[11px] font-bold text-[#6E645E] uppercase tracking-wider">
                CEP
              </label>
              <div className="flex gap-1.5">
                <input
                  id="account-cep"
                  type="text"
                  inputMode="numeric"
                  maxLength={9}
                  value={formData.zipCode}
                  onChange={(e) => handleCepInputChange(e.target.value)}
                  onBlur={() => {
                    const clean = formData.zipCode.replace(/\D/g, '');
                    if (clean.length === 8) void lookupCep(clean);
                  }}
                  placeholder="00000-000"
                  className="w-full bg-[#F5F1EB] p-3 rounded-xl border border-stone-200/80 text-xs text-[#2A2421] focus:outline-none focus:border-[#8C6D37] tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => void lookupCep(formData.zipCode, true)}
                  disabled={cepLoading}
                  title="Buscar CEP"
                  className="px-3 rounded-xl bg-[#F5F1EB] hover:bg-stone-200 border border-stone-200/80 text-[#2A2421] flex items-center justify-center shrink-0 cursor-pointer"
                >
                  {cepLoading ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
                </button>
              </div>
              {cepFeedback && !cepLoading && (
                <p className={`text-[11px] font-medium ${cepFeedback.type === 'success' ? 'text-emerald-700' : 'text-[#A88334]'}`}>
                  {cepFeedback.text}
                </p>
              )}
            </div>

            <div className="sm:col-span-3 space-y-1.5">
              <label htmlFor="account-address" className="text-[11px] font-bold text-[#6E645E] uppercase tracking-wider">
                Logradouro (Rua / Av.)
              </label>
              <input
                id="account-address"
                type="text"
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                placeholder="Rua, Avenida..."
                className="w-full bg-[#F5F1EB] p-3 rounded-xl border border-stone-200/80 text-xs text-[#2A2421] focus:outline-none focus:border-[#8C6D37]"
              />
            </div>

            <div className="sm:col-span-1 space-y-1.5">
              <label htmlFor="account-number" className="text-[11px] font-bold text-[#6E645E] uppercase tracking-wider">
                Número
              </label>
              <input
                id="account-number"
                ref={numberInputRef}
                type="text"
                value={formData.number}
                onChange={(e) => setFormData({ ...formData, number: e.target.value })}
                placeholder="Nº"
                className="w-full bg-[#F5F1EB] p-3 rounded-xl border border-stone-200/80 text-xs text-[#2A2421] focus:outline-none focus:border-[#8C6D37]"
              />
            </div>

            <div className="sm:col-span-2 space-y-1.5">
              <label htmlFor="account-neighborhood" className="text-[11px] font-bold text-[#6E645E] uppercase tracking-wider">
                Bairro
              </label>
              <input
                id="account-neighborhood"
                type="text"
                value={formData.neighborhood}
                onChange={(e) => setFormData({ ...formData, neighborhood: e.target.value })}
                placeholder="Bairro"
                className="w-full bg-[#F5F1EB] p-3 rounded-xl border border-stone-200/80 text-xs text-[#2A2421] focus:outline-none focus:border-[#8C6D37]"
              />
            </div>

            <div className="sm:col-span-3 space-y-1.5">
              <label htmlFor="account-city" className="text-[11px] font-bold text-[#6E645E] uppercase tracking-wider">
                Cidade
              </label>
              <input
                id="account-city"
                type="text"
                value={formData.city}
                onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                placeholder="Cidade"
                className="w-full bg-[#F5F1EB] p-3 rounded-xl border border-stone-200/80 text-xs text-[#2A2421] focus:outline-none focus:border-[#8C6D37]"
              />
            </div>

            <div className="sm:col-span-1 space-y-1.5">
              <label htmlFor="account-state" className="text-[11px] font-bold text-[#6E645E] uppercase tracking-wider">
                UF
              </label>
              <input
                id="account-state"
                type="text"
                maxLength={2}
                value={formData.state}
                onChange={(e) => setFormData({ ...formData, state: e.target.value.toUpperCase().slice(0, 2) })}
                placeholder="PR"
                className="w-full bg-[#F5F1EB] p-3 rounded-xl border border-stone-200/80 text-xs uppercase text-[#2A2421] focus:outline-none focus:border-[#8C6D37]"
              />
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-3 p-3.5 bg-[#F5F1EB]/60 rounded-xl border border-stone-200/60 text-xs text-[#2A2421]">
            <MapPin size={18} className="text-[#8C6D37] shrink-0 mt-0.5" />
            {formData.address || formData.city ? (
              <div className="space-y-0.5">
                <p className="font-semibold">
                  {formData.address || 'Logradouro não informado'}
                  {formData.number ? `, ${formData.number}` : ''}
                </p>
                <p className="text-[#6E645E]">
                  {[formData.neighborhood, formData.city && formData.state ? `${formData.city}/${formData.state}` : formData.city]
                    .filter(Boolean)
                    .join(' · ')}
                  {formData.zipCode ? ` · CEP ${formData.zipCode}` : ''}
                </p>
              </div>
            ) : (
              <span className="text-[#6E645E]">Nenhum endereço cadastrado. Clique em Editar Perfil para informar seu CEP.</span>
            )}
          </div>
        )}
      </div>

      {/* SECURITY CARD */}
      <div className="bg-white p-5 sm:p-6 rounded-3xl border border-stone-200/80 shadow-2xs space-y-4">
        <div className="flex items-center justify-between border-b border-stone-200/80 pb-3">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-[#8C6D37]">
            <Shield size={16} />
            <span>Segurança da Conta</span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl bg-[#F5F1EB]/70 border border-stone-200/80">
          <div className="space-y-1">
            <h4 className="text-xs font-bold text-[#2A2421] flex items-center gap-1.5">
              <Key size={14} className="text-[#8C6D37]" />
              <span>Redefinir Senha de Acesso</span>
            </h4>
            <p className="text-[11px] text-[#6E645E]">
              Enviaremos um link de segurança direto para o seu e-mail cadastrado.
            </p>
          </div>

          <button
            onClick={handleSendResetPassword}
            disabled={resetSent}
            className="px-4 py-2 rounded-full bg-[#2A2421] hover:bg-[#8C6D37] text-white text-xs font-bold uppercase tracking-wider transition-all shadow-2xs cursor-pointer shrink-0"
          >
            {resetSent ? 'E-mail Enviado! ✓' : 'Enviar Link de Senha'}
          </button>
        </div>
      </div>

    </div>
  );
};

