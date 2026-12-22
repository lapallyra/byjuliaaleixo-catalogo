import React, { useState, useEffect } from "react";
import { ShoppingBag, CheckCircle2, MessageSquare, CreditCard, UserX } from "lucide-react";
import { getAdminGlobalSettings, saveGlobalSettings } from "../../../services/firebaseService";
import { appToast } from "../../AppDialogProvider";

export const NotificationSettings: React.FC = () => {
  const [notifyNewOrder, setNotifyNewOrder] = useState(true);
  const [notifyApproved, setNotifyApproved] = useState(true);
  const [notifyAdjustments, setNotifyAdjustments] = useState(true);
  const [notifyPayment, setNotifyPayment] = useState(true);
  const [notifyIncompleteClient, setNotifyIncompleteClient] = useState(true);

  useEffect(() => {
    getAdminGlobalSettings().then((data) => {
      if (!data) return;
      if (typeof data.notify_new_order === "boolean") setNotifyNewOrder(data.notify_new_order);
      if (typeof data.notify_approved === "boolean") setNotifyApproved(data.notify_approved);
      if (typeof data.notify_adjustments === "boolean") setNotifyAdjustments(data.notify_adjustments);
      if (typeof data.notify_payment === "boolean") setNotifyPayment(data.notify_payment);
      if (typeof data.notify_incomplete_client === "boolean") setNotifyIncompleteClient(data.notify_incomplete_client);
    }).catch(() => {});
  }, []);

  const toggleSetting = async (field: string, value: boolean, setter: (v: boolean) => void) => {
    setter(value);
    await saveGlobalSettings({ [field]: value });
    appToast("Preferência de notificação salva.", "success");
  };

  return (
    <div className="space-y-3">
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <ShoppingBag size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Novo Pedido</p>
              <p className="text-[12px] text-[#64748B]">Notificar quando um novo pedido for criado.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={notifyNewOrder} onChange={() => toggleSetting("notify_new_order", !notifyNewOrder, setNotifyNewOrder)} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <CheckCircle2 size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Pedido Aprovado</p>
              <p className="text-[12px] text-[#64748B]">Aviso quando o cliente aprovar as artes.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={notifyApproved} onChange={() => toggleSetting("notify_approved", !notifyApproved, setNotifyApproved)} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <MessageSquare size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Solicitação de Ajustes</p>
              <p className="text-[12px] text-[#64748B]">Alerta quando houver pedido de mudança na arte.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={notifyAdjustments} onChange={() => toggleSetting("notify_adjustments", !notifyAdjustments, setNotifyAdjustments)} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <CreditCard size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Pagamento Aprovado</p>
              <p className="text-[12px] text-[#64748B]">Notificação de sucesso no pagamento.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={notifyPayment} onChange={() => toggleSetting("notify_payment", !notifyPayment, setNotifyPayment)} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <UserX size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Cadastro de Cliente Incompleto</p>
              <p className="text-[12px] text-[#64748B]">Alertar se faltar dados como CPF/CNPJ.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={notifyIncompleteClient} onChange={() => toggleSetting("notify_incomplete_client", !notifyIncompleteClient, setNotifyIncompleteClient)} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>
      </div>
    </div>
  );
};

