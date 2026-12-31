import React, { useState, useEffect } from "react";
import { Settings, Database, Server, Download, Key, ShieldCheck } from "lucide-react";
import { collection, getDocs } from "../../../services/backendDataStore";
import { db } from "../../../lib/firebase";
import { getAdminGlobalSettings, saveGlobalSettings } from "../../../services/firebaseService";
import { stripSecretSettings } from "@lapallyra/domain-rules";
import { appToast } from "../../AppDialogProvider";

interface SystemSettingsProps {
  onNavigateTab?: (tab: string) => void;
}

export const SystemSettings: React.FC<SystemSettingsProps> = ({ onNavigateTab }) => {
  const [autoBackup, setAutoBackup] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    getAdminGlobalSettings().then((data) => {
      if (data && typeof data.system_auto_backup === "boolean") {
        setAutoBackup(data.system_auto_backup);
      }
    }).catch(() => {});
  }, []);

  const handleToggleAutoBackup = async () => {
    const next = !autoBackup;
    setAutoBackup(next);
    await saveGlobalSettings({ system_auto_backup: next });
    appToast(next ? "Backup automático ativado." : "Backup automático desativado.", "success");
  };

  const handleQuickExportAll = async () => {
    setExporting(true);
    try {
      const cols = ["customers", "orders", "products", "insumos", "finance", "settings"];
      const payload: Record<string, any> = {};
      for (const colName of cols) {
        const snap = await getDocs(collection(db, colName));
        payload[colName] = snap.docs.map((d) => {
          const data = { id: d.id, ...d.data() };
          return colName === "settings" ? stripSecretSettings(data) : data;
        });
      }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sistema_export_${new Date().toISOString().split("T")[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      appToast("Exportação JSON concluída.", "success");
    } catch {
      appToast("Não foi possível exportar os dados.", "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="admin-icon-orb w-9 h-9 rounded-[10px] flex items-center justify-center text-[#0F2C59] shrink-0">
          <Settings size={16} />
        </div>
        <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
          Configurações do Sistema
        </h3>
      </div>

      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <Database size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Backup Automático</p>
              <p className="text-[12px] text-[#64748B]">Gerar backup de dados diariamente.</p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" className="sr-only peer" checked={autoBackup} onChange={handleToggleAutoBackup} />
            <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#0F2C59]"></div>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <Server size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Backup Manual</p>
              <p className="text-[12px] text-[#64748B]">Gerar cópia de segurança dos dados agora.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab?.("backup")}
            className="admin-btn-secondary admin-btn-compact px-3 rounded-[10px] text-[13px] shrink-0"
          >
            Executar Backup
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <Download size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Exportação de Dados</p>
              <p className="text-[12px] text-[#64748B]">Exportar banco de dados completo (JSON).</p>
            </div>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={handleQuickExportAll}
            className="admin-btn-secondary admin-btn-compact px-3 rounded-[10px] text-[13px] shrink-0"
          >
            {exporting ? "Exportando..." : "Exportar Tudo"}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/70 pb-3">
          <div className="flex items-center gap-3 min-w-0">
            <Key size={16} className="text-[#64748B] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#1B2537]">Histórico de Registros</p>
              <p className="text-[12px] text-[#64748B]">Acessar registros de atividade do sistema.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab?.("activity-logs")}
            className="admin-btn-secondary admin-btn-compact px-3 rounded-[10px] text-[13px] shrink-0"
          >
            Ver Registros
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <ShieldCheck size={16} className="text-[#0F2C59] shrink-0" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-[#0F2C59]">Permissões de Usuários</p>
              <p className="text-[12px] text-[#64748B]">Gerenciar administradores e equipe.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab?.("users")}
            className="admin-btn-primary admin-btn-compact px-3 rounded-[10px] text-[13px] shrink-0"
          >
            Gerenciar
          </button>
        </div>
      </div>
    </div>
  );
};

