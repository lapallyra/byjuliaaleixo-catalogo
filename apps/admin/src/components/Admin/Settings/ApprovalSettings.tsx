import React, { useState, useEffect } from "react";
import { CheckCircle2, Lock, History, MessageSquare } from "lucide-react";
import { getAdminGlobalSettings, saveGlobalSettings } from "../../../services/firebaseService";
import { appToast } from "../../AppDialogProvider";

export const ApprovalSettings: React.FC = () => {
  const [approvalFlow, setApprovalFlow] = useState(true);
  const [allowAdjustments, setAllowAdjustments] = useState(true);
  const [lockAfterApproval, setLockAfterApproval] = useState(true);
  const [versionHistory, setVersionHistory] = useState(true);

  useEffect(() => {
    getAdminGlobalSettings().then((data) => {
      if (!data) return;
      if (typeof data.approval_flow === "boolean") setApprovalFlow(data.approval_flow);
      if (typeof data.approval_allow_adjustments === "boolean") setAllowAdjustments(data.approval_allow_adjustments);
      if (typeof data.approval_lock_after === "boolean") setLockAfterApproval(data.approval_lock_after);
      if (typeof data.approval_version_history === "boolean") setVersionHistory(data.approval_version_history);
    }).catch(() => {});
  }, []);

  const updateSetting = async (field: string, value: boolean, setter: (v: boolean) => void) => {
    setter(value);
    await saveGlobalSettings({ [field]: value });
    appToast("Configuração de aprovação salva.", "success");
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="admin-icon-orb w-9 h-9 rounded-[10px] flex items-center justify-center text-[#0F2C59] shrink-0">
          <CheckCircle2 size={16} />
        </div>
        <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
          Configurações de Aprovação
        </h3>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
            <div className="flex items-center gap-3 min-w-0">
              <CheckCircle2 size={16} className="text-[#64748B] shrink-0" />
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-[#1B2537]">Ativar Fluxo de Aprovação</p>
                <p className="text-[12px] text-[#64748B]">Exigir aprovação do cliente antes do checkout.</p>
              </div>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input type="checkbox" className="sr-only peer" checked={approvalFlow} onChange={() => updateSetting("approval_flow", !approvalFlow, setApprovalFlow)} />
              <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
            </label>
          </div>

          <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
            <div className="flex items-center gap-3 min-w-0">
              <MessageSquare size={16} className="text-[#64748B] shrink-0" />
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-[#1B2537]">Permitir Solicitação de Ajustes</p>
                <p className="text-[12px] text-[#64748B]">Clientes podem pedir mudanças no pedido.</p>
              </div>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input type="checkbox" className="sr-only peer" checked={allowAdjustments} onChange={() => updateSetting("approval_allow_adjustments", !allowAdjustments, setAllowAdjustments)} />
              <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
            </label>
          </div>

          <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
            <div className="flex items-center gap-3 min-w-0">
              <Lock size={16} className="text-[#64748B] shrink-0" />
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-[#1B2537]">Travar Pedido Após Aprovação</p>
                <p className="text-[12px] text-[#64748B]">Impedir edições após o cliente aprovar a arte.</p>
              </div>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input type="checkbox" className="sr-only peer" checked={lockAfterApproval} onChange={() => updateSetting("approval_lock_after", !lockAfterApproval, setLockAfterApproval)} />
              <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
            </label>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <History size={16} className="text-[#64748B] shrink-0" />
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-[#1B2537]">Ativar Histórico de Versões</p>
                <p className="text-[12px] text-[#64748B]">Salvar cada versão do pedido alterada.</p>
              </div>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input type="checkbox" className="sr-only peer" checked={versionHistory} onChange={() => updateSetting("approval_version_history", !versionHistory, setVersionHistory)} />
              <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};

