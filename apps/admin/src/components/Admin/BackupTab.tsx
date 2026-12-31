import { buildApiUrl } from "@lapallyra/api-client";
import React, { useState } from "react";
import { Download, Upload, AlertTriangle, Shield, Database, Clock } from "lucide-react";
import { collection, getDocs, doc, writeBatch } from "../../services/backendDataStore";
import { db } from "../../lib/firebase";
import { createAuditLog } from "../../services/auditService";
import { safeFormat } from "@lapallyra/domain-rules";
import { appConfirm, appPrompt, appAlert, appToast } from "../AppDialogProvider";
import { getAdminAuthHeaders } from "../../utils/adminAuthHeader";

const FORBIDDEN_DOC_IDS = new Set(["__proto__", "constructor", "prototype", ".", ".."]);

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
    if (String(typed || "").trim().toUpperCase() !== "RESTAURAR") {
      appToast("Operação cancelada.", "info");
      return;
    }

    setRestoreLoading(true);
    try {
      // 1. Parse and validate the ENTIRE backup structure before performing ANY write
      const text = await restoreFile.text();
      let backupData: unknown;
      try {
        backupData = JSON.parse(text);
      } catch {
        throw new Error("O arquivo selecionado não contém um JSON válido.");
      }

      if (!backupData || typeof backupData !== "object" || Array.isArray(backupData)) {
        throw new Error("Formato de backup inválido: esperado um objeto com coleções.");
      }

      const backupRecord = backupData as Record<string, unknown>;
      const targetCollections = Object.keys(backupRecord).filter((colName) =>
        COLLECTIONS.includes(colName)
      );

      if (targetCollections.length === 0) {
        throw new Error("Nenhuma coleção reconhecida foi encontrada neste arquivo de backup.");
      }

      for (const colName of targetCollections) {
        const docs = backupRecord[colName];
        if (!Array.isArray(docs)) {
          throw new Error(`Backup inválido: a coleção '${colName}' deve ser uma lista.`);
        }
        const seenIds = new Set<string>();
        for (let i = 0; i < docs.length; i++) {
          const item = docs[i];
          if (!item || typeof item !== "object" || Array.isArray(item)) {
            throw new Error(`Backup inválido: registro ${i} da coleção '${colName}' não é um objeto.`);
          }
          const rawId = (item as Record<string, unknown>).id;
          if (typeof rawId !== "string") {
            throw new Error(`Backup inválido: registro ${i} da coleção '${colName}' sem 'id' válido.`);
          }
          const cleanId = rawId.trim();
          if (
            !cleanId ||
            cleanId.length > 128 ||
            cleanId.includes("/") ||
            cleanId.includes("\\") ||
            FORBIDDEN_DOC_IDS.has(cleanId) ||
            /^__.*__$/.test(cleanId)
          ) {
            throw new Error(`Backup inválido: identificador '${cleanId || rawId}' não permitido em '${colName}'.`);
          }
          if (seenIds.has(cleanId)) {
            throw new Error(`Backup inválido: identificador duplicado ('${cleanId}') na coleção '${colName}'.`);
          }
          seenIds.add(cleanId);
        }
      }

      // 2. Verify administrator authorization on the backend BEFORE any write
      const authHeaders = await getAdminAuthHeaders(true);
      const sessionRes = await fetch(buildApiUrl("/api/admin/session"), {
        method: "GET",
        headers: authHeaders,
      });
      const sessionJson = await sessionRes.json().catch(() => null);
      if (
        !sessionRes.ok ||
        !sessionJson?.authenticated ||
        sessionJson?.role !== "ADMINISTRADOR"
      ) {
        throw new Error(
          sessionJson?.error ||
            "Permissão negada: apenas administradores autorizados podem restaurar o backup."
        );
      }

      const ordersDocs = Array.isArray(backupRecord.orders)
        ? (backupRecord.orders as Record<string, unknown>[])
        : null;

      // 3. Restore orders exclusively via protected backend Admin SDK endpoint
      // (the server validates 100% of orders before committing any write; runs before all other collections)
      if (ordersDocs && ordersDocs.length > 0) {
        const restoreRes = await fetch(buildApiUrl("/api/admin/orders/restore"), {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            orders: ordersDocs,
            confirmRestore: true,
            confirmationText: "RESTAURAR",
            sourceFileName: restoreFile.name,
          }),
        });
        const restoreJson = await restoreRes.json().catch(() => null);
        if (!restoreRes.ok || !restoreJson?.success) {
          throw new Error(
            restoreJson?.error ||
              (restoreRes.status === 413
                ? "O backup de pedidos excede o limite máximo permitido pelo servidor (2 MB)."
                : "Falha na validação ou restauração dos pedidos no servidor. Nenhuma gravação foi iniciada.")
          );
        }
      }

      const customersDocs = Array.isArray(backupRecord.customers)
        ? (backupRecord.customers as Record<string, unknown>[])
        : null;

      if (customersDocs && customersDocs.length > 0) {
        const custRestoreRes = await fetch(buildApiUrl("/api/admin/customers/restore"), {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            customers: customersDocs,
            confirmRestore: true,
            confirmationText: "RESTAURAR",
          }),
        });
        const custRestoreJson = await custRestoreRes.json().catch(() => null);
        if (!custRestoreRes.ok || !custRestoreJson?.success) {
          throw new Error(custRestoreJson?.error || "Falha na restauração dos clientes no servidor.");
        }
      }

      // 4. Restore remaining non-orders/non-customers collections directly
      for (const colName of targetCollections) {
        if (colName === "orders" || colName === "customers") continue;

        const docs = backupRecord[colName] as Array<Record<string, any>>;
        let batch = writeBatch(db);
        let count = 0;

        for (const docData of docs) {
          const { id, ...data } = docData;
          const cleanId = String(id).trim();
          const docRef = doc(db, colName, cleanId);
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
    } catch (error: any) {
      console.error("Erro ao restaurar backup:", error);
      await appAlert({
        title: "Erro na restauração",
        message: error?.message || "Erro ao restaurar backup. Verifique se o arquivo é válido."
      });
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

