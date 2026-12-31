import React, { useState, useEffect } from "react";
import { Users, Smartphone, ShieldAlert, Edit3, AlertCircle, Save, Loader2, Check } from "lucide-react";
import { CompanyId, CrmSettings } from "@lapallyra/contracts";
import { getCrmSettings, saveCrmSettings } from "../../../services/firebaseService";

export const ClientSettings: React.FC<{ companyId: CompanyId }> = ({ companyId }) => {
  const [settings, setSettings] = useState<CrmSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);

  useEffect(() => {
    const loadSettings = async () => {
      setLoading(true);
      const data = await getCrmSettings(companyId);
      setSettings(data);
      setLoading(false);
    };
    loadSettings();
  }, [companyId]);

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      await saveCrmSettings(companyId, settings);
      setShowFeedback(true);
      setTimeout(() => setShowFeedback(false), 2000);
    } catch (error) {
      console.error(error);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center p-6">
        <Loader2 className="animate-spin text-[#0F2C59]" size={20} />
      </div>
    );
  }

  if (!settings) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] flex items-center justify-center text-[#0F2C59] shrink-0">
            <Users size={16} />
          </div>
          <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] truncate">
            Configurações de Clientes
          </h3>
        </div>
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="admin-btn-primary rounded-[10px] inline-flex items-center gap-2 px-3.5 text-[13px]"
        >
          {saving ? <Loader2 className="animate-spin" size={16} /> : showFeedback ? <Check size={16} /> : <Save size={16} />}
          {saving ? "Salvando..." : showFeedback ? "Salvo" : "Salvar Alterações"}
        </button>
      </div>

      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <Smartphone size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Identificador Principal</p>
              <p className="text-[12px] text-[#64748B]">Usar telefone como chave única de cadastro.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={settings.usePhoneId} onChange={() => setSettings({ ...settings, usePhoneId: !settings.usePhoneId })} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <ShieldAlert size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">CPF/CNPJ Obrigatório</p>
              <p className="text-[12px] text-[#64748B]">Exigir documento para finalização de pedido.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={settings.requireCpf} onChange={() => setSettings({ ...settings, requireCpf: !settings.requireCpf })} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <AlertCircle size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Alerta de Cadastro Incompleto</p>
              <p className="text-[12px] text-[#64748B] flex flex-wrap items-center gap-1">
                Exibir <span className="inline-flex items-center text-amber-600 gap-1 font-medium"><span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse inline-block" /> LED Laranja</span> para pendências.
              </p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={settings.alertIncomplete} onChange={() => setSettings({ ...settings, alertIncomplete: !settings.alertIncomplete })} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Edit3 size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Permitir Edição pelo Cliente</p>
              <p className="text-[12px] text-[#64748B]">Clientes podem editar seus dados no checkout.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={settings.allowEditCheckout} onChange={() => setSettings({ ...settings, allowEditCheckout: !settings.allowEditCheckout })} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>
      </div>
    </div>
  );
};
