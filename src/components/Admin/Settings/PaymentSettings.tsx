import React, { useState, useEffect } from "react";
import { CreditCard, QrCode, Webhook, RefreshCcw, Activity } from "lucide-react";
import { getAdminGlobalSettings, saveGlobalSettings } from "../../../services/firebaseService";
import { appToast } from "../../AppDialogProvider";
import { ThermalPixQrSettings } from "./ThermalPixQrSettings";

export const PaymentSettings: React.FC = () => {
  const [mercadoPago, setMercadoPago] = useState(true);
  const [pix, setPix] = useState(true);
  const [environment, setEnvironment] = useState("sandbox");
  const [webhooks, setWebhooks] = useState(true);
  const [autoUpdate, setAutoUpdate] = useState(true);

  useEffect(() => {
    getAdminGlobalSettings().then((data) => {
      if (!data) return;
      if (typeof data.payment_mercado_pago === "boolean") setMercadoPago(data.payment_mercado_pago);
      if (typeof data.payment_pix === "boolean") setPix(data.payment_pix);
      if (typeof data.payment_environment === "string") setEnvironment(data.payment_environment);
      if (typeof data.payment_webhooks === "boolean") setWebhooks(data.payment_webhooks);
      if (typeof data.payment_auto_update === "boolean") setAutoUpdate(data.payment_auto_update);
    }).catch(() => {});
  }, []);

  const persistField = async (field: string, value: any) => {
    await saveGlobalSettings({ [field]: value });
    appToast("Configuração de pagamento salva.", "success");
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="admin-icon-orb w-9 h-9 rounded-[10px] flex items-center justify-center text-[#0F2C59] shrink-0">
          <CreditCard size={16} />
        </div>
        <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
          Configurações de Pagamento
        </h3>
      </div>

      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <CreditCard size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Mercado Pago</p>
              <p className="text-[12px] text-[#64748B]">Aceitar cartões de crédito via Mercado Pago.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={mercadoPago} onChange={() => { const v = !mercadoPago; setMercadoPago(v); persistField("payment_mercado_pago", v); }} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <QrCode size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Pagamento via PIX</p>
              <p className="text-[12px] text-[#64748B]">Gerar QR Code automático no checkout.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={pix} onChange={() => { const v = !pix; setPix(v); persistField("payment_pix", v); }} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex flex-col gap-2.5 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3">
            <Activity size={16} className="text-[#64748B] shrink-0" />
            <p className="text-[13px] font-medium text-[#1B2537]">Ambiente de Execução</p>
          </div>
          <div className="grid grid-cols-2 gap-2.5 max-w-md">
            <label className={`h-[38px] border rounded-[10px] px-3 flex items-center justify-center gap-2 cursor-pointer transition-all text-[13px] font-medium ${environment === 'sandbox' ? 'border-amber-500 bg-amber-50 text-amber-800' : 'border-slate-200 bg-white text-[#475569] hover:border-slate-300'}`}>
              <input type="radio" name="env" value="sandbox" checked={environment === 'sandbox'} onChange={(e) => { setEnvironment(e.target.value); persistField("payment_environment", e.target.value); }} className="hidden" />
              <span>Sandbox</span>
            </label>
            <label className={`h-[38px] border rounded-[10px] px-3 flex items-center justify-center gap-2 cursor-pointer transition-all text-[13px] font-medium ${environment === 'production' ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-white text-[#475569] hover:border-slate-300'}`}>
              <input type="radio" name="env" value="production" checked={environment === 'production'} onChange={(e) => { setEnvironment(e.target.value); persistField("payment_environment", e.target.value); }} className="hidden" />
              <span>Produção</span>
            </label>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <Webhook size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Webhooks Ativos</p>
              <p className="text-[12px] text-[#64748B]">Receber notificações do Mercado Pago.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={webhooks} onChange={() => { const v = !webhooks; setWebhooks(v); persistField("payment_webhooks", v); }} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <RefreshCcw size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Atualização Automática</p>
              <p className="text-[12px] text-[#64748B]">Mudar status do pedido quando pago.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={autoUpdate} onChange={() => { const v = !autoUpdate; setAutoUpdate(v); persistField("payment_auto_update", v); }} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>
      </div>

      {/* Static PIX QR Code for 58x210mm thermal non-fiscal receipt */}
      <ThermalPixQrSettings />
    </div>
  );
};

