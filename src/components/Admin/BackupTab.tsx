import React, { useState } from "react";
import { Download, Upload, AlertTriangle, Shield, Database, Clock } from "lucide-react";
import { collection, getDocs, doc, writeBatch } from "firebase/firestore";
import { db } from "../../lib/firebase";
import { createAuditLog } from "../../services/auditService";
import { safeFormat } from "../../lib/dateUtils";
import { appConfirm, appPrompt, appAlert, appToast } from "../AppDialogProvider";

export const BackupTab: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [restoreLoading, setRestoreLoading] = useState(false);
  const [lastBackupDate, setLastBackupDate] = useState<string | null>(localStorage.getItem('last_backup_date'));
  const [restoreFile, setRestoreFile] = useState<File | null>(null);

  const COLLECTIONS = [
    "customers",
    "orders",
    "products",
    "insumos",
    "insumo_movements",
    "finance",
    "settings",
    "admin_users",
    "product_collections",
    "product_campaigns",
    "datas_comemorativas",
    "giftLists",
    "prizes",
    "coupons"
  ];

  const handleExport = async () => {
    if (!(await appConfirm({ title: "Backup completo", message: "Iniciar backup completo do banco de dados? Isso pode levar alguns instantes.", confirmText: "Iniciar backup" }))) return;

    setLoading(true);
    try {
      const backupData: Record<string, any> = {};

      for (const colName of COLLECTIONS) {
        const querySnapshot = await getDocs(collection(db, colName));
        backupData[colName] = querySnapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data()
        }));
      }

      const backupJSON = JSON.stringify(backupData, null, 2);
      const blob = new Blob([backupJSON], { type: "application/json" });
      const url = URL.createObjectURL(blob);

      const a = document.createElement("a");
      a.href = url;
      a.download = `erp_backup_${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      const now = safeFormat(new Date(), "dd/MM/yyyy HH:mm");
      setLastBackupDate(now);
      localStorage.setItem('last_backup_date', now);

      await createAuditLog('Configurações', 'Exportação', 'backup_full', 'Backup do Sistema', {
        details: `Backup completo realizado. Coleções: ${COLLECTIONS.join(', ')}`
      });

      appToast("Backup realizado com sucesso!", "success");
    } catch (error) {
      console.error("Erro ao realizar backup:", error);
      await appAlert({ title: "Erro no backup", message: "Erro ao realizar backup. Consulte o console para mais detalhes." });
    } finally {
      setLoading(false);
    }
  };

  const handleRestore = async () => {
    if (!restoreFile) {
      appToast("Selecione um arquivo de backup (.json) primeiro.", "warning");
      return;
    }

    if (!(await appConfirm({
      title: "Restaurar backup",
      message: "ATENÇÃO EXTREMA: Isso irá SOBRESCREVER os dados atuais com o conteúdo do arquivo de backup. Tem certeza absoluta que deseja prosseguir?",
      danger: true,
      confirmText: "Continuar"
    }))) {
      return;
    }

    const typed = await appPrompt({
      title: "Confirmação final de restauração",
      message: "Digite 'RESTAURAR' para confirmar a sobrescrita dos dados:",
      placeholder: "RESTAURAR",
      confirmText: "Restaurar"
    });
    if (typed !== "RESTAURAR") {
      appToast("Operação cancelada.", "info");
      return;
    }

    setRestoreLoading(true);
    try {
      const text = await restoreFile.text();
      const backupData = JSON.parse(text);

      for (const colName of Object.keys(backupData)) {
        if (!COLLECTIONS.includes(colName)) continue;

        const docs = backupData[colName];
        if (!Array.isArray(docs)) continue;

        let batch = writeBatch(db);
        let count = 0;

        for (const docData of docs) {
          const { id, ...data } = docData;
          if (!id) continue;

          const docRef = doc(db, colName, id);
          batch.set(docRef, data);
          count++;

          if (count === 490) {
            await batch.commit();
            batch = writeBatch(db);
            count = 0;
          }
        }

        if (count > 0) {
          await batch.commit();
        }
      }

      await createAuditLog('Configurações', 'Restauração', 'restore_full', 'Restauração do Sistema', {
        details: `Restauração realizada a partir do arquivo: ${restoreFile.name}`
      });

      appToast("Restauração concluída com sucesso!", "success");
      setRestoreFile(null);
    } catch (error) {
      console.error("Erro ao restaurar backup:", error);
      await appAlert({ title: "Erro na restauração", message: "Erro ao restaurar backup. Verifique se o arquivo é válido." });
    } finally {
      setRestoreLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="admin-icon-orb w-9 h-9 rounded-[10px] shrink-0">
          <Database size={16} />
        </div>
        <div className="min-w-0">
          <h2 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] leading-tight">
            Backup e Recuperação
          </h2>
          <p className="text-[12px] text-[#64748B]">
            Gerencie a segurança dos dados e continuidade da operação
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
        {/* EXPORT SECTION */}
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col justify-between space-y-3">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-[10px] bg-[#0F2C59]/10 text-[#0F2C59] flex items-center justify-center shrink-0">
                <Database size={16} />
              </div>
              <div>
                <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                  Exportar Backup
                </h3>
                <p className="text-[12px] text-[#64748B]">Baixar cópia local do banco de dados</p>
              </div>
            </div>

            <div className="bg-slate-50/80 p-3 rounded-[10px] border border-slate-200/80 flex items-start gap-2.5">
              <Shield className="text-emerald-600 shrink-0 mt-0.5" size={16} />
              <div>
                <p className="text-[13px] font-semibold text-[#1B2537]">Dados incluídos no backup:</p>
                <p className="text-[12px] text-[#64748B] mt-0.5">
                  Clientes, Pedidos, Produtos, Estoque, Financeiro, Configurações, Usuários, Campanhas, Cupons e Auditoria.
                </p>
              </div>
            </div>

            {lastBackupDate && (
              <div className="flex items-center gap-2 text-[12px] text-[#64748B]">
                <Clock size={14} />
                <span>Último backup realizado em: <strong className="text-[#1B2537]">{lastBackupDate}</strong></span>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleExport}
            disabled={loading}
            className="admin-btn-primary w-full justify-center disabled:opacity-50"
          >
            {loading ? (
              <span>Gerando Backup...</span>
            ) : (
              <>
                <Download size={16} />
                <span>Baixar Backup (JSON)</span>
              </>
            )}
          </button>
        </div>

        {/* IMPORT SECTION */}
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col justify-between space-y-3 border-t-2 border-t-rose-500">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-[10px] bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle size={16} />
              </div>
              <div>
                <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                  Restaurar Sistema
                </h3>
                <p className="text-[12px] text-[#64748B]">Recuperar dados de um backup anterior</p>
              </div>
            </div>

            <div className="bg-rose-50/70 p-3 rounded-[10px] border border-rose-200 text-rose-800">
              <p className="text-[12px] font-semibold uppercase tracking-wide mb-0.5">Atenção Crítica</p>
              <p className="text-[12px] leading-relaxed">
                A restauração irá <strong>sobrescrever</strong> os dados atuais pelas informações contidas no arquivo de backup. Esta operação não pode ser desfeita.
              </p>
            </div>

            <div>
              <label className="admin-form-label">Arquivo de Backup (.json)</label>
              <input
                type="file"
                accept=".json"
                onChange={(e) => setRestoreFile(e.target.files?.[0] || null)}
                className="block w-full text-[13px] text-[#64748B] file:mr-3 file:h-[38px] file:px-3.5 file:rounded-[10px] file:border file:border-slate-200 file:text-[13px] file:font-semibold file:bg-white file:text-[#0F2C59] hover:file:bg-slate-50 transition-colors cursor-pointer"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleRestore}
            disabled={!restoreFile || restoreLoading}
            className="admin-btn-danger w-full justify-center disabled:opacity-50"
          >
            {restoreLoading ? (
              <span>Restaurando Dados...</span>
            ) : (
              <>
                <Upload size={16} />
                <span>Restaurar Banco de Dados</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

