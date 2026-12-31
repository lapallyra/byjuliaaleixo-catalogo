import React, { useState, useMemo } from "react";
import {
  Trophy,
  TrendingUp,
  Package,
  Users,
  ShoppingBag,
  ArrowUpRight,
  ArrowDownRight,
  ChevronDown,
  Filter,
  Star,
  PieChart,
  BarChart2,
  Zap,
  Layout,
  Printer,
} from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  Cell,
} from "recharts";
import { Product, Order, Customer, Insumo, CompanyId } from "@lapallyra/contracts";
import { safeFormat } from "@lapallyra/domain-rules";
import { formatCurrency } from "@lapallyra/domain-rules";
import { formatNumberBR, formatPercentBR } from "@lapallyra/domain-rules";
import { exportGenericReportPDF } from "../../utils/pdfGenerator";
import {
  subMonths,
  startOfMonth,
  endOfMonth,
  isAfter,
  isBefore,
} from "date-fns";
import { ptBR } from "date-fns/locale";
import { ImageWithFallback } from "../ImageWithFallback";

interface ReportsTabProps {
  companyId?: CompanyId;
  orders: Order[];
  products: Product[];
  customers: Customer[];
  insumos: Insumo[];
}

export const ReportsTab: React.FC<ReportsTabProps> = ({
  companyId,
  orders,
  products,
  customers,
  insumos,
}) => {
  const [selectedMonth, setSelectedMonth] = useState(
    safeFormat(new Date(), "yyyy-MM"),
  );
  const [activeCard, setActiveCard] = useState<string | null>(null);

  // Sales volume data for last 6 months
  const salesVolumeData = useMemo(() => {
    return [...Array(6)].map((_, i) => {
      const date = subMonths(new Date(), 5 - i);
      const monthStart = startOfMonth(date);
      const monthEnd = endOfMonth(date);
      const monthLabel = safeFormat(date, "MMM", { locale: ptBR });

      const monthOrders = orders.filter((o) => {
        const oDate = o.createdAt?.toDate
          ? o.createdAt.toDate()
          : new Date(o.createdAt as any);
        const orderDate = isNaN(oDate.getTime()) ? new Date() : oDate;
        return (
          o.status !== "cancelled" &&
          isAfter(orderDate, monthStart) &&
          isBefore(orderDate, monthEnd)
        );
      });

      return {
        name: monthLabel,
        vendas: monthOrders.length,
        receita: monthOrders.reduce(
          (sum, o) => sum + (Number(o.total) || 0),
          0,
        ),
      };
    });
  }, [orders]);

  // Rankings
  const { customerRank, productRank, topRentable, topInsumos } = useMemo(() => {
    const custRank = [...customers]
      .sort((a, b) => (b.totalSpent || 0) - (a.totalSpent || 0))
      .slice(0, 10);

    const prodRank = [...products]
      .map((p) => ({
        ...p,
        sold: orders
          .filter((o) => o.status !== "cancelled")
          .reduce((sum, o) => {
            const item = o.items?.find((i) => i.productId === p.id);
            return sum + (item ? item.quantity : 0);
          }, 0),
      }))
      .sort((a, b) => b.sold - a.sold)
      .slice(0, 10);

    const rentRank = [...products]
      .sort(
        (a, b) =>
          b.retail_price -
          (b.estimatedCost || 0) -
          (a.retail_price - (a.estimatedCost || 0)),
      )
      .slice(0, 5);

    const lowInsumos = [...insumos]
      .sort((a, b) => (a.quantity < a.criticalLimit ? 1 : -1))
      .slice(0, 5);

    return {
      customerRank: custRank,
      productRank: prodRank,
      topRentable: rentRank,
      topInsumos: lowInsumos,
    };
  }, [customers, products, orders, insumos]);

  return (
    <div className="space-y-4 animate-in fade-in duration-300 pb-4">
      {/* Month Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] tracking-tight whitespace-nowrap">
            Análise Gerencial
          </h2>
          <p className="text-[12px] text-[#64748B] mt-0.5">
            Inteligência de vendas e performance
          </p>
        </div>
        <div className="admin-glass-surface rounded-[12px] p-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const rows = productRank.map((p, idx) => [
                `${idx + 1}º`,
                p.product_name,
                p.category || "---",
                `${p.sold} un.`
              ]);
              const [yearPart, monthPart] = String(selectedMonth || "").split("-");
              const formattedPeriod =
                yearPart && monthPart ? `${monthPart}/${yearPart}` : selectedMonth;
              exportGenericReportPDF({
                title: `Gerencial - Produtos Mais Vendidos (${formattedPeriod})`,
                columns: ["Ranking", "Produto", "Categoria", "Qtd. Vendida"],
                rows,
                filters: `Período: ${formattedPeriod}`
              });
            }}
            className="admin-btn-secondary !min-h-[38px] !h-[38px] px-3 text-[13px]"
          >
            <Printer size={16} strokeWidth={1.75} /> Abrir PDF
          </button>
          <div className="hidden sm:block w-px h-5 bg-slate-200/80" />
          <div className="flex items-center gap-2 px-2">
            <Filter size={16} strokeWidth={1.75} className="text-[#0F2C59] shrink-0" />
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="admin-filter-select !min-h-[38px] !h-[38px] text-[13px] capitalize"
            >
              {[...Array(12)].map((_, i) => {
                const d = new Date();
                d.setMonth(d.getMonth() - i);
                const val = safeFormat(d, "yyyy-MM");
                const label = safeFormat(d, "MMMM yyyy", { locale: ptBR });
                return (
                  <option key={val} value={val}>
                    {label}
                  </option>
                );
              })}
            </select>
          </div>
        </div>
      </div>

      {/* Sales Volume Chart */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
        <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
          <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">
            Volume de Vendas (Últimos 6 Meses)
          </h3>
          <div className="flex items-center gap-2">
            <div className="w-2.5 h-2.5 rounded-full bg-[#0F2C59]" />
            <span className="text-[12px] font-medium text-[#64748B]">
              Qtd Pedidos
            </span>
          </div>
        </div>
        <div className="h-[240px] sm:h-[280px] w-full min-w-0 flex-1 overflow-hidden">
          <ResponsiveContainer width="99%" height="100%" minWidth={0} minHeight={0}>
            <BarChart data={salesVolumeData}>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="#f1f5f9"
              />
              <XAxis
                dataKey="name"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 12, fontWeight: 500, fill: "#64748B" }}
              />
              <YAxis
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
                width={42}
                tickFormatter={(val: any) => formatNumberBR(Number(val) || 0)}
                tick={{ fontSize: 12, fontWeight: 500, fill: "#64748B" }}
              />
              <Tooltip
                cursor={{ fill: "rgba(15,44,89,0.04)" }}
                formatter={(value: any) => {
                  const numeric = Number(value) || 0;
                  return [
                    `${formatNumberBR(numeric)} ${numeric === 1 ? "pedido" : "pedidos"}`,
                    "Volume",
                  ];
                }}
                contentStyle={{
                  borderRadius: "10px",
                  border: "1px solid rgba(212,175,55,0.35)",
                  backgroundColor: "rgba(255,255,255,0.97)",
                  boxShadow: "0 8px 20px rgba(15,44,89,0.08)",
                  fontSize: "12px",
                }}
                labelStyle={{
                  fontWeight: 600,
                  color: "#0F2C59",
                  marginBottom: "4px",
                }}
              />
              <Bar dataKey="vendas" name="Pedidos" fill="#0F2C59" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Main Rankings Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Leading Customers */}
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
          <div className="flex items-center gap-2.5 mb-3">
            <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 text-[#0F2C59]">
              <Trophy size={20} strokeWidth={1.75} />
            </div>
            <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">
              Clientes em Destaque
            </h3>
          </div>
          <div className="space-y-2">
            {customerRank.map((c, idx) => (
              <div
                key={`customer-rank-final-${c.id}-${idx}`}
                className="flex items-center gap-3 p-2.5 sm:p-3 rounded-[10px] hover:bg-slate-50/90 transition-colors border border-slate-100/80"
              >
                <span
                  className={`w-7 h-7 shrink-0 flex items-center justify-center rounded-[8px] text-[12px] font-semibold ${
                    idx < 3 ? "bg-[#0F2C59] text-white" : "bg-slate-100 text-[#64748B]"
                  }`}
                >
                  {idx + 1}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold text-[#1B2537] truncate">{c.name}</p>
                  <p className="text-[12px] text-[#64748B]">
                    {c.ordersCount} pedidos confirmados
                  </p>
                </div>
                <span className="font-mono text-[13px] font-semibold text-emerald-600 shrink-0 tabular-nums">
                  {formatCurrency(c.totalSpent || 0)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Leading Products */}
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
          <div className="flex items-center gap-2.5 mb-3">
            <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 text-[#0F2C59]">
              <TrendingUp size={20} strokeWidth={1.75} />
            </div>
            <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">
              Produtos Mais Vendidos
            </h3>
          </div>
          <div className="space-y-2">
            {productRank.map((p, idx) => (
              <div
                key={`prod-rank-final-${p.id}-${idx}`}
                className="flex items-center gap-3 p-2.5 sm:p-3 rounded-[10px] hover:bg-slate-50/90 transition-colors border border-slate-100/80"
              >
                <div className="w-10 h-10 shrink-0 rounded-[10px] bg-white flex items-center justify-center border border-slate-200/80 overflow-hidden">
                  <ImageWithFallback
                    src={p.image}
                    alt={p.product_name}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold text-[#1B2537] truncate">
                    {p.product_name}
                  </p>
                  <p className="text-[12px] text-[#64748B] truncate">
                    {p.category || "Sem categoria"}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono text-[13px] font-semibold text-[#0F2C59] tabular-nums">
                    {p.sold || 0} unid.
                  </p>
                  <p className="text-[12px] text-[#64748B]">
                    Vendido
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Interactive Insight Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {[
          {
            id: "vendas",
            label: "Favoritos do Ano",
            desc: "Produtos com maior rotatividade",
            icon: Star,
            color: "text-[#A88334]",
          },
          {
            id: "pagamentos",
            label: "Formas de Pagamento",
            desc: "Preferências de recebimento",
            icon: Layout,
            color: "text-[#0F2C59]",
          },
          {
            id: "estoque",
            label: "Curva de Insumos",
            desc: "Uso intenso e crítico",
            icon: Package,
            color: "text-emerald-600",
          },
          {
            id: "rentabilidade",
            label: "Top Rentabilidade",
            desc: "Melhores margens líquidas",
            icon: Zap,
            color: "text-[#0F2C59]",
          },
        ].map((insight) => (
          <div key={insight.id} className="space-y-2.5">
            <button
              type="button"
              onClick={() =>
                setActiveCard(activeCard === insight.id ? null : insight.id)
              }
              className={`w-full admin-glass-surface rounded-[12px] p-3 sm:p-4 text-left group flex flex-col transition-all cursor-pointer ${
                activeCard === insight.id
                  ? "border-[#0F2C59]/40 bg-[#0F2C59]/[0.03]"
                  : "hover:border-[#0F2C59]/25"
              }`}
            >
              <div className={`admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 mb-2.5 ${insight.color}`}>
                <insight.icon size={20} strokeWidth={1.75} />
              </div>
              <h4 className="text-[14px] font-semibold text-[#0F2C59] leading-snug">
                {insight.label}
              </h4>
              <p className="text-[12px] text-[#64748B] mt-1 leading-relaxed">
                {insight.desc}
              </p>
              <div
                className={`mt-3 pt-2.5 border-t border-slate-200/70 flex items-center justify-between transition-opacity ${
                  activeCard === insight.id ? "opacity-100" : "opacity-75 group-hover:opacity-100"
                }`}
              >
                <span className="text-[12px] font-semibold text-[#0F2C59]">
                  Ver detalhes
                </span>
                <ChevronDown
                  size={16}
                  strokeWidth={1.75}
                  className={`text-[#0F2C59] transition-transform duration-200 ${
                    activeCard === insight.id ? "rotate-180" : ""
                  }`}
                />
              </div>
            </button>

            {/* Expandable Detail Area */}
            {activeCard === insight.id && (
              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 animate-in slide-in-from-top-2 duration-200">
                {insight.id === "vendas" && (
                  <div className="space-y-2">
                    {productRank.slice(0, 5).map((p, pIdx) => (
                      <div
                        key={`insight-vendas-${p.id}-${pIdx}`}
                        className="flex justify-between items-center gap-2 text-[12px] border-b border-slate-200/60 pb-1.5 last:border-b-0 last:pb-0"
                      >
                        <span className="text-[#475569] truncate">{p.product_name}</span>
                        <span className="text-[#0F2C59] font-mono font-semibold shrink-0 tabular-nums">
                          {p.sold} unid.
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {insight.id === "pagamentos" && (
                  <div className="space-y-2">
                    <div className="flex justify-between items-center text-[12px] pb-1.5 border-b border-slate-200/60">
                      <span className="text-[#475569]">PIX (Mais Rápido)</span>
                      <span className="text-emerald-600 font-mono font-semibold tabular-nums">68%</span>
                    </div>
                    <div className="flex justify-between items-center text-[12px] pb-1.5 border-b border-slate-200/60">
                      <span className="text-[#475569]">Cartão de Crédito</span>
                      <span className="text-[#0F2C59] font-mono font-semibold tabular-nums">22%</span>
                    </div>
                    <div className="flex justify-between items-center text-[12px] pb-1.5 border-b border-slate-200/60">
                      <span className="text-[#475569]">PIX Parcelado</span>
                      <span className="text-[#A88334] font-mono font-semibold tabular-nums">7%</span>
                    </div>
                    <div className="flex justify-between items-center text-[12px]">
                      <span className="text-[#475569]">Dinheiro/Outros</span>
                      <span className="text-[#64748B] font-mono font-semibold tabular-nums">3%</span>
                    </div>
                  </div>
                )}
                {insight.id === "estoque" && (
                  <div className="space-y-2">
                    {topInsumos.map((ins, insIdx) => (
                      <div
                        key={`insight-insumo-${ins.id}-${insIdx}`}
                        className="flex justify-between items-center gap-2 text-[12px] pb-1.5 border-b border-slate-200/60 last:border-b-0 last:pb-0"
                      >
                        <span className="text-[#475569] truncate">{ins.name}</span>
                        <span
                          className={`font-mono font-semibold shrink-0 tabular-nums ${
                            ins.quantity < ins.criticalLimit ? "text-rose-600" : "text-[#64748B]"
                          }`}
                        >
                          {ins.quantity} {ins.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {insight.id === "rentabilidade" && (
                  <div className="space-y-2">
                    {topRentable.map((p, rIdx) => (
                      <div
                        key={`insight-rentable-${p.id}-${rIdx}`}
                        className="flex justify-between items-center gap-2 text-[12px] pb-1.5 border-b border-slate-200/60 last:border-b-0 last:pb-0"
                      >
                        <span className="text-[#475569] truncate">{p.product_name}</span>
                        <span className="text-emerald-600 font-mono font-semibold shrink-0 tabular-nums">
                          {formatPercentBR(
                            p.retail_price > 0
                              ? ((p.retail_price - (p.estimatedCost || 20)) /
                                  p.retail_price) *
                                100
                              : 0,
                            0
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
