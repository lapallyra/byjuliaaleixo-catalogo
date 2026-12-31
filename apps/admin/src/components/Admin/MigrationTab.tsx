import { buildApiUrl } from "@lapallyra/api-client";
import React, { useState } from "react";
import { Play, AlertCircle, Shield, Users, RefreshCw } from "lucide-react";
import { collection, getDocs } from "../../services/backendDataStore";
import { db } from "../../lib/firebase";
import { createAuditLog } from "../../services/auditService";
import { getAdminAuthHeaders } from "../../utils/adminAuthHeader";
import { Customer, Order } from "@lapallyra/contracts";
import { normalizePhone, resolveOrderCustomer } from "@lapallyra/domain-rules";
import { safeFormat } from "@lapallyra/domain-rules";
import { appConfirm } from "../AppDialogProvider";

export const MigrationTab: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [dupLoading, setDupLoading] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [duplicates, setDuplicates] = useState<any[]>([]);

  const addLog = (msg: string) => {
    setLogs(prev => [...prev, `${safeFormat(new Date(), "HH:mm")} - ${msg}`]);
  };

  const handleMigration = async () => {
    if (!(await appConfirm({ title: "Iniciar migração", message: "Iniciar migração de pedidos sem vínculo de cliente?", confirmText: "Iniciar" }))) return;
    setLoading(true);
    setLogs([]);

    try {
      addLog("Iniciando carregamento de clientes...");
      const customersSnap = await getDocs(collection(db, "customers"));
      const customers = customersSnap.docs.map(d => ({ id: d.id, ...d.data() } as Customer));
      addLog(`Encontrados ${customers.length} clientes no sistema.`);

      addLog("Buscando pedidos...");
      const ordersSnap = await getDocs(collection(db, "orders"));
      const allOrders = ordersSnap.docs.map(d => ({ id: d.id, ...d.data() } as Order));

      const ordersWithoutId = allOrders.filter(o => !o.customerId);
      addLog(`Encontrados ${ordersWithoutId.length} pedidos sem vínculo de cliente.`);

      let processed = 0;
      let updated = 0;
      let notFound = 0;

      const batchSize = 400;
      for (let i = 0; i < ordersWithoutId.length; i += batchSize) {
        const chunk = ordersWithoutId.slice(i, i + batchSize);
        const linksToSend: Array<{ orderId: string; customerId: string }> = [];

        for (const order of chunk) {
          processed++;
          const matchedCustomer = resolveOrderCustomer(order, customers);

          if (matchedCustomer && matchedCustomer.id && order.id) {
            linksToSend.push({ orderId: order.id, customerId: matchedCustomer.id });
          } else {
            notFound++;
          }
        }

        if (linksToSend.length > 0) {
          addLog(`Salvando lote de ${linksToSend.length} alterações via servidor...`);
          const res = await fetch(buildApiUrl("/api/admin/orders/link-customer"), {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(await getAdminAuthHeaders(true)),
            },
            body: JSON.stringify({ links: linksToSend }),
          });
          const payload = await res.json().catch(() => null);
          if (!res.ok || !payload?.success) {
            throw new Error(payload?.error || "Falha ao vincular pedidos no servidor.");
          }
          updated += Number(payload.updatedCount ?? linksToSend.length);
        }
      }

      const summary = `Migração finalizada. Processados: ${processed}, Atualizados: ${updated}, Sem correspondência: ${notFound}.`;
      addLog(summary);

      await createAuditLog(
        "Configurações",
        "Alteração",
        "migration",
        "Saneamento de Dados",
        { details: summary },
        "madrinha" as any
      );

    } catch (err: any) {
      addLog(`ERRO: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const checkDuplicates = async () => {
    setDupLoading(true);
    setDuplicates([]);
    try {
      const customersSnap = await getDocs(collection(db, "customers"));
      const customers = customersSnap.docs.map(d => ({ id: d.id, ...d.data() } as Customer));

      const byEmail = new Map<string, Customer[]>();
      const byPhone = new Map<string, Customer[]>();
      const byCpf = new Map<string, Customer[]>();

      for (const c of customers) {
        if (c.email) {
          const e = c.email.toLowerCase().trim();
          if (e) {
            if (!byEmail.has(e)) byEmail.set(e, []);
            byEmail.get(e)!.push(c);
          }
        }

        const phone = normalizePhone(c.contact);
        if (phone) {
          if (!byPhone.has(phone)) byPhone.set(phone, []);
          byPhone.get(phone)!.push(c);
        }

        const cpf = normalizePhone(c.cpfCnpj);
        if (cpf) {
          if (!byCpf.has(cpf)) byCpf.set(cpf, []);
          byCpf.get(cpf)!.push(c);
        }
      }

      const dupes: any[] = [];
      const addDupe = (type: string, value: string, group: Customer[]) => {
        if (group.length > 1) {
          dupes.push({ type, value, group });
        }
      };

      byEmail.forEach((group, val) => addDupe("E-mail", val, group));
      byPhone.forEach((group, val) => addDupe("Telefone", val, group));
      byCpf.forEach((group, val) => addDupe("CPF/CNPJ", val, group));

      setDuplicates(dupes);
    } catch (err) {
      console.error(err);
    } finally {
      setDupLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="admin-icon-orb w-9 h-9 rounded-[10px] shrink-0">
          <RefreshCw size={16} />
        </div>
        <div className="min-w-0">
          <h2 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] leading-tight">
            Saneamento de Dados
          </h2>
          <p className="text-[12px] text-[#64748B]">
            Execute rotinas de migração progressiva e auditoria de relacionamentos do CRM
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-[10px] bg-[#D4AF37]/15 flex items-center justify-center text-[#A88334] shrink-0">
              <RefreshCw size={16} />
            </div>
            <div>
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                Migração Progressiva
              </h3>
              <p className="text-[12px] text-[#64748B]">Vincular pedidos antigos ao cadastro de cliente correto.</p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleMigration}
            disabled={loading}
            className="admin-btn-primary w-full justify-center disabled:opacity-50"
          >
            {loading ? <RefreshCw size={16} className="animate-spin" /> : <Play size={16} />}
            <span>{loading ? "Processando..." : "Iniciar Migração de Pedidos"}</span>
          </button>

          {logs.length > 0 && (
            <div className="bg-slate-50 rounded-[10px] p-3 max-h-56 overflow-y-auto border border-slate-200/80">
              <ul className="space-y-1.5 font-mono text-[12px] text-[#1B2537]">
                {logs.map((log, i) => (
                  <li key={i}>{log}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-[10px] bg-[#0F2C59]/10 flex items-center justify-center text-[#0F2C59] shrink-0">
              <Users size={16} />
            </div>
            <div>
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                Auditoria de Duplicados
              </h3>
              <p className="text-[12px] text-[#64748B]">Identificar clientes com informações repetidas.</p>
            </div>
          </div>

          <button
            type="button"
            onClick={checkDuplicates}
            disabled={dupLoading}
            className="admin-btn-secondary w-full justify-center disabled:opacity-50"
          >
            {dupLoading ? <RefreshCw size={16} className="animate-spin" /> : <AlertCircle size={16} />}
            <span>{dupLoading ? "Analisando..." : "Verificar Duplicidades"}</span>
          </button>

          {duplicates.length > 0 && (
            <div className="bg-slate-50 rounded-[10px] p-3 max-h-56 overflow-y-auto border border-slate-200/80 space-y-2.5">
              <p className="text-[13px] font-semibold text-[#0F2C59]">
                Grupos Duplicados Encontrados ({duplicates.length})
              </p>
              {duplicates.map((d, i) => (
                <div key={i} className="bg-white p-2.5 rounded-[10px] border border-slate-200 space-y-1">
                  <p className="text-[12px] font-semibold text-[#A88334]">{d.type}: {d.value}</p>
                  <div className="space-y-0.5">
                    {d.group.map((c: Customer) => (
                      <div key={c.id} className="text-[12px] text-[#1B2537] flex justify-between gap-2">
                        <span className="truncate">{c.name || 'Sem nome'}</span>
                        <span className="text-[#64748B] font-mono shrink-0">{c.id}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {!dupLoading && duplicates.length === 0 && logs.length === 0 && (
            <div className="flex flex-col items-center justify-center py-8 bg-slate-50/70 rounded-[10px] border border-slate-200/70">
              <Shield className="w-6 h-6 text-[#64748B] mb-1.5" />
              <p className="text-[12px] text-[#64748B]">Relatório de auditoria limpo</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

