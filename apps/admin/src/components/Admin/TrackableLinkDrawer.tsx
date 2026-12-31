import React, { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertCircle,
  Calendar,
  Check,
  Copy,
  Edit2,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  MapPin,
  Monitor,
  Power,
  QrCode,
  ShieldCheck,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import {
  TrackableLink,
  TrackableLinkChannelHint,
  TrackableLinkEvent,
  TrackableLinkGeo,
} from "@lapallyra/contracts";
import { buildTrackableShortUrl } from "../../services/trackableLinkService";
import { AdminDrawer, type AdminDrawerNavigation } from "./ui/AdminDrawer";

type PeriodFilter = "7d" | "14d" | "30d" | "all";

const PERIOD_OPTIONS: { value: PeriodFilter; label: string }[] = [
  { value: "7d", label: "7 dias" },
  { value: "14d", label: "14 dias" },
  { value: "30d", label: "30 dias" },
  { value: "all", label: "Todos" },
];

const CHANNEL_LABELS: Record<TrackableLinkChannelHint, string> = {
  general: "Geral",
  nfc: "NFC",
  qrcode: "QR Code",
  instagram: "Instagram",
  whatsapp: "WhatsApp",
  print: "Impresso",
};

function parseDateValue(raw: any): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  if (typeof raw === "number" || typeof raw === "string") {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw === "object") {
    const seconds =
      typeof raw._seconds === "number"
        ? raw._seconds
        : typeof raw.seconds === "number"
        ? raw.seconds
        : null;
    if (seconds !== null) {
      const d = new Date(seconds * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof raw.toDate === "function") {
      const d = raw.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    }
  }
  return null;
}

function formatDateTime(raw: any, emptyLabel = "Nunca acessado"): string {
  const d = parseDateValue(raw);
  if (!d) return emptyLabel;
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatShortDay(d: Date): string {
  return d.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });
}

function toLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatGeo(geo: TrackableLinkGeo | null | undefined): string | null {
  if (!geo) return null;
  const parts = [geo.city, geo.region, geo.country].filter(
    (part): part is string => typeof part === "string" && part.trim().length > 0
  );
  return parts.length > 0 ? parts.join(", ") : null;
}

function formatDeviceLabel(type: TrackableLinkEvent["deviceType"]): string {
  if (type === "mobile") return "Celular";
  if (type === "tablet") return "Tablet";
  if (type === "desktop") return "Computador";
  if (type === "bot") return "Bot / Prévia";
  return "Não identificado";
}

function DeviceIcon({ type }: { type: TrackableLinkEvent["deviceType"] }) {
  if (type === "mobile")
    return <Smartphone size={16} strokeWidth={1.75} className="text-[#0F2C59] shrink-0" />;
  if (type === "tablet")
    return <Tablet size={16} strokeWidth={1.75} className="text-[#0F2C59] shrink-0" />;
  if (type === "desktop")
    return <Monitor size={16} strokeWidth={1.75} className="text-[#0F2C59] shrink-0" />;
  return <Globe size={16} strokeWidth={1.75} className="text-[#64748B] shrink-0" />;
}

interface BreakdownRow {
  label: string;
  count: number;
  pct: number;
}

function buildBreakdown(
  events: TrackableLinkEvent[],
  getter: (ev: TrackableLinkEvent) => string | null
): BreakdownRow[] {
  const counts = new Map<string, number>();
  let total = 0;

  events.forEach((ev) => {
    const key = getter(ev);
    if (!key) return;
    counts.set(key, (counts.get(key) || 0) + 1);
    total += 1;
  });

  if (total === 0) return [];

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([label, count]) => ({
      label,
      count,
      pct: Math.round((count / total) * 100),
    }));
}

interface TrackableLinkDrawerProps {
  link: TrackableLink | null;
  events: TrackableLinkEvent[];
  loading: boolean;
  error: string | null;
  copiedCode: string | null;
  togglingCode: string | null;
  onClose: () => void;
  onCopyUrl: (code: string) => void;
  onOpenQr: (link: TrackableLink) => void;
  onEdit: (link: TrackableLink) => void;
  onToggleActive: (link: TrackableLink) => void;
  navigation?: AdminDrawerNavigation;
}

export const TrackableLinkDrawer: React.FC<TrackableLinkDrawerProps> = ({
  link,
  events,
  loading,
  error,
  copiedCode,
  togglingCode,
  onClose,
  onCopyUrl,
  onOpenQr,
  onEdit,
  onToggleActive,
  navigation,
}) => {
  const [period, setPeriod] = useState<PeriodFilter>("7d");

  useEffect(() => {
    if (!link) return;
    setPeriod("7d");
  }, [link?.code]);

  useEffect(() => {
    if (!link) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [link]);

  const parsedEvents = useMemo(
    () =>
      events.map((ev) => ({
        ev,
        date: parseDateValue(ev.accessedAt),
      })),
    [events]
  );

  const chartData = useMemo(() => {
    const dated = parsedEvents.filter(
      (item): item is { ev: TrackableLinkEvent; date: Date } => item.date !== null
    );
    if (dated.length === 0) return [];

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const countByDay = new Map<string, number>();

    dated.forEach(({ date }) => {
      const key = toLocalDateKey(date);
      countByDay.set(key, (countByDay.get(key) || 0) + 1);
    });

    if (period === "all") {
      const sortedDates = dated
        .map(({ date }) => new Date(date.getFullYear(), date.getMonth(), date.getDate()))
        .sort((a, b) => a.getTime() - b.getTime());

      const firstDay = sortedDates[0];
      const lastDay =
        sortedDates[sortedDates.length - 1].getTime() > today.getTime()
          ? sortedDates[sortedDates.length - 1]
          : today;

      const diffDays = Math.min(
        60,
        Math.max(0, Math.round((lastDay.getTime() - firstDay.getTime()) / 86400000))
      );

      // Se o intervalo for maior que 60 dias, agrupa apenas pelos dias com registro
      if (Math.round((lastDay.getTime() - firstDay.getTime()) / 86400000) > 60) {
        return Array.from(countByDay.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, accesses]) => {
            const [y, m, d] = key.split("-").map(Number);
            const dt = new Date(y, m - 1, d);
            return {
              dateKey: key,
              label: formatShortDay(dt),
              fullDate: dt.toLocaleDateString("pt-BR"),
              accesses,
            };
          });
      }

      const startDay = new Date(lastDay);
      startDay.setDate(lastDay.getDate() - diffDays);

      const points: { dateKey: string; label: string; fullDate: string; accesses: number }[] = [];
      for (let i = 0; i <= diffDays; i++) {
        const dt = new Date(startDay);
        dt.setDate(startDay.getDate() + i);
        const key = toLocalDateKey(dt);
        points.push({
          dateKey: key,
          label: formatShortDay(dt),
          fullDate: dt.toLocaleDateString("pt-BR"),
          accesses: countByDay.get(key) || 0,
        });
      }
      return points;
    }

    const daysCount = period === "7d" ? 7 : period === "14d" ? 14 : 30;
    const points: { dateKey: string; label: string; fullDate: string; accesses: number }[] = [];
    for (let i = daysCount - 1; i >= 0; i--) {
      const dt = new Date(today);
      dt.setDate(today.getDate() - i);
      const key = toLocalDateKey(dt);
      points.push({
        dateKey: key,
        label: formatShortDay(dt),
        fullDate: dt.toLocaleDateString("pt-BR"),
        accesses: countByDay.get(key) || 0,
      });
    }
    return points;
  }, [parsedEvents, period]);

  const periodAccessCount = useMemo(
    () => chartData.reduce((sum, pt) => sum + pt.accesses, 0),
    [chartData]
  );

  const breakdown = useMemo(() => {
    const origins = buildBreakdown(events, (ev) =>
      ev.referrerDomain && ev.referrerDomain.trim() ? ev.referrerDomain.trim() : null
    );
    const directCount = events.filter(
      (ev) => !ev.referrerDomain || !ev.referrerDomain.trim()
    ).length;

    const allOrigins: BreakdownRow[] =
      events.length > 0
        ? [
            ...buildBreakdown(events, (ev) =>
              ev.referrerDomain && ev.referrerDomain.trim()
                ? ev.referrerDomain.trim()
                : "Acesso direto"
            ),
          ]
        : [];

    const hasKnownOrigins = origins.length > 0;
    const devices = buildBreakdown(events, (ev) => formatDeviceLabel(ev.deviceType));
    const browsers = buildBreakdown(events, (ev) =>
      ev.browser && ev.browser.trim() && ev.browser !== "Desconhecido"
        ? ev.browser.trim()
        : null
    );
    const osList = buildBreakdown(events, (ev) =>
      ev.os && ev.os.trim() && ev.os !== "Desconhecido" ? ev.os.trim() : null
    );
    const locations = buildBreakdown(events, (ev) => formatGeo(ev.geo));

    return {
      allOrigins,
      hasKnownOrigins,
      directCount,
      devices,
      browsers,
      osList,
      locations,
    };
  }, [events]);

  const shortUrl = link ? buildTrackableShortUrl(link.code) : "";
  const isCopied = Boolean(link && copiedCode === link.code);
  const isToggling = Boolean(link && togglingCode === link.code);
  const totalClicks = link?.totalClicks ?? 0;
  const uniqueVisitors = link?.uniqueVisitorsEstimate ?? 0;
  const hasTruncatedHistory = totalClicks > events.length && events.length > 0;

  return (
    <AdminDrawer
      open={Boolean(link)}
      onClose={onClose}
      title={link?.name || ""}
      icon={<Link2 size={19} strokeWidth={1.8} className="text-[#D4AF37]" />}
      statusColor={link?.active ? "#10B981" : "#94A3B8"}
      neonIntensity={link?.active ? "medium" : "medium"}
      navigation={navigation}
      maxWidthClassName="lg:max-w-[980px]"
      summaryWidthClassName="lg:w-[320px]"
      zIndexClassName="z-[150]"
      ariaLabel={link ? `Detalhes do link ${link.name}` : "Detalhes do link"}
      badges={
        link ? (
          <>
            <span className="font-mono text-[11px] font-semibold tracking-wide admin-badge-gold border px-2 py-0.5 rounded-[6px]">
              {link.code}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-[10px] font-semibold uppercase tracking-wide border ${
                link.active ? "admin-badge-success" : "admin-badge-neutral"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  link.active ? "bg-emerald-400" : "bg-slate-400"
                }`}
              />
              {link.active ? "Ativo" : "Inativo"}
            </span>
          </>
        ) : undefined
      }
      subtitle={
        link?.channelHint ? CHANNEL_LABELS[link.channelHint] || link.channelHint : undefined
      }
      summaryColumn={
        link ? (
          <div className="space-y-3">
            {/* Identificação e URLs */}
            <section className="admin-glass-surface admin-glow-bottom-medium rounded-[12px] p-3.5 space-y-2.5">
              <div className="space-y-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#D4AF37]">
                  URL curta
                </span>
                <div className="admin-field-control flex items-center gap-2 rounded-[10px] px-3 py-2">
                  <span
                    className="font-mono text-[12px] font-semibold admin-heading-color truncate flex-1"
                    title={shortUrl}
                  >
                    {shortUrl}
                  </span>
                  <button
                    type="button"
                    onClick={() => onCopyUrl(link.code)}
                    className="inline-flex items-center justify-center w-7 h-7 rounded-[8px] admin-heading-color hover:bg-[#D4AF37]/15 transition-colors shrink-0 cursor-pointer"
                    title="Copiar URL curta"
                  >
                    {isCopied ? (
                      <Check size={16} strokeWidth={1.75} className="text-emerald-500" />
                    ) : (
                      <Copy size={16} strokeWidth={1.75} />
                    )}
                  </button>
                  <a
                    href={shortUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center w-7 h-7 rounded-[8px] admin-heading-color hover:bg-[#D4AF37]/15 transition-colors shrink-0"
                    title="Abrir link em nova aba"
                  >
                    <ExternalLink size={16} strokeWidth={1.75} />
                  </a>
                </div>
              </div>

              <div className="space-y-2 pt-0.5 text-[12px]">
                <div className="min-w-0">
                  <span className="text-[10px] font-semibold uppercase tracking-wider admin-text-muted block">
                    Destino
                  </span>
                  <span
                    className="font-mono admin-text-primary truncate block mt-0.5"
                    title={link.destinationUrl}
                  >
                    {link.destinationUrl}
                  </span>
                </div>

                <div className="min-w-0">
                  <span className="text-[10px] font-semibold uppercase tracking-wider admin-text-muted block">
                    Campanha vinculada
                  </span>
                  <span className="admin-text-primary font-medium truncate block mt-0.5">
                    {link.campaign && link.campaign.trim()
                      ? link.campaign
                      : "Nenhuma campanha vinculada"}
                  </span>
                </div>
              </div>
            </section>

            {/* KPIs principais com glow inferior */}
            <section className="grid grid-cols-2 gap-2.5">
              <div className="admin-glass-surface admin-glow-bottom-medium rounded-[12px] p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider admin-text-muted truncate">
                  Acessos
                </div>
                <div className="text-[20px] font-bold admin-heading-color tabular-nums mt-0.5 leading-tight">
                  {totalClicks.toLocaleString("pt-BR")}
                </div>
              </div>

              <div className="admin-glass-surface admin-glass-tint-royal admin-glow-bottom-medium rounded-[12px] p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider admin-text-muted truncate">
                  Únicos
                </div>
                <div className="text-[20px] font-bold admin-heading-color tabular-nums mt-0.5 leading-tight">
                  {uniqueVisitors.toLocaleString("pt-BR")}
                </div>
                <div className="text-[10px] admin-text-muted truncate mt-0.5">
                  Est. diária
                </div>
              </div>

              <div className="col-span-2 admin-glass-surface rounded-[12px] p-3 flex items-center justify-between gap-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider admin-text-muted">
                  Último acesso
                </div>
                <div className="text-[12px] font-semibold admin-text-primary tabular-nums">
                  {formatDateTime(link.lastAccessedAt)}
                </div>
              </div>
            </section>
          </div>
        ) : undefined
      }
      footer={
        link ? (
          <div className="w-full grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              onClick={() => onCopyUrl(link.code)}
              className="admin-btn-secondary h-[38px] px-2.5 rounded-[10px] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {isCopied ? (
                <>
                  <Check size={16} strokeWidth={1.75} className="text-emerald-500" />
                  <span>Copiado</span>
                </>
              ) : (
                <>
                  <Copy size={16} strokeWidth={1.75} />
                  <span>Copiar URL</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => onOpenQr(link)}
              className="admin-btn-secondary h-[38px] px-2.5 rounded-[10px] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <QrCode size={16} strokeWidth={1.75} />
              <span>QR Code</span>
            </button>

            <button
              type="button"
              onClick={() => onEdit(link)}
              className="admin-btn-secondary h-[38px] px-2.5 rounded-[10px] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Edit2 size={16} strokeWidth={1.75} />
              <span>Editar</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleActive(link)}
              disabled={isToggling}
              className={`h-[38px] px-2.5 rounded-[10px] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors border disabled:opacity-50 ${
                link.active ? "admin-badge-success hover:opacity-90" : "admin-btn-primary"
              }`}
            >
              {isToggling ? (
                <Loader2 size={16} strokeWidth={1.75} className="animate-spin" />
              ) : (
                <Power size={16} strokeWidth={1.75} />
              )}
              <span>{link.active ? "Desativar" : "Ativar"}</span>
            </button>
          </div>
        ) : undefined
      }
    >
      {link && (
        <div className="space-y-3.5">

          {/* Gráfico de acessos por período */}
          <section className="admin-glass-surface rounded-[12px] p-3.5 border border-[#0F2C59]/10 shadow-[0_6px_18px_-12px_rgba(15,44,89,0.22),inset_0_-2px_0_rgba(212,175,55,0.4)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Calendar size={16} strokeWidth={1.75} className="text-[#A88334] shrink-0" />
                <h3 className="whitespace-nowrap text-[13px] font-semibold text-[#0F2C59]">
                  Acessos por período
                </h3>
              </div>

              <div className="inline-flex items-center bg-[#F3ECDF]/80 border border-[#D4AF37]/30 rounded-[8px] p-0.5">
                {PERIOD_OPTIONS.map((opt) => {
                  const active = period === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setPeriod(opt.value)}
                      className={`px-2 py-1 rounded-[6px] text-[11px] font-medium transition-all cursor-pointer whitespace-nowrap ${
                        active
                          ? "bg-[#0F2C59] text-white shadow-xs"
                          : "text-[#0F2C59]/75 hover:text-[#0F2C59]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {loading ? (
              <div className="h-[180px] flex flex-col items-center justify-center text-[#64748B] gap-2">
                <Loader2 size={20} className="animate-spin text-[#0F2C59]" />
                <span className="text-[12px]">Carregando acessos...</span>
              </div>
            ) : error ? (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2.5 rounded-[10px] text-[12px] flex items-center gap-2">
                <AlertCircle size={16} strokeWidth={1.75} className="shrink-0" />
                <span>{error}</span>
              </div>
            ) : events.length === 0 || periodAccessCount === 0 ? (
              <div className="h-[140px] rounded-[10px] bg-white/70 border border-dashed border-[#0F2C59]/15 flex flex-col items-center justify-center text-center px-4 gap-1">
                <span className="text-[12px] font-medium text-[#1B2537]">
                  Sem acessos registrados neste período
                </span>
                <span className="text-[11px] text-[#64748B]">
                  {events.length === 0
                    ? "Assim que alguém abrir a URL curta, os dados aparecerão aqui."
                    : "Altere o filtro acima para visualizar outros dias registrados."}
                </span>
              </div>
            ) : (
              <>
                <div className="h-[185px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={chartData}
                      margin={{ top: 8, right: 8, left: -24, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="trackableAccessFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0F2C59" stopOpacity={0.32} />
                          <stop offset="65%" stopColor="#D4AF37" stopOpacity={0.14} />
                          <stop offset="95%" stopColor="#FAF8F5" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(15,44,89,0.08)" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10, fill: "#64748B" }}
                        axisLine={false}
                        tickLine={false}
                        interval="preserveStartEnd"
                        minTickGap={16}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 10, fill: "#64748B" }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "rgba(255,255,255,0.96)",
                          border: "1px solid rgba(212,175,55,0.45)",
                          borderRadius: "10px",
                          boxShadow: "0 8px 20px -6px rgba(15,44,89,0.22)",
                          fontSize: "12px",
                          color: "#1B2537",
                        }}
                        labelFormatter={(_, payload) =>
                          payload?.[0]?.payload?.fullDate
                            ? `Data: ${payload[0].payload.fullDate}`
                            : ""
                        }
                        formatter={(value: any) => [
                          `${Number(value || 0).toLocaleString("pt-BR")} ${
                            Number(value || 0) === 1 ? "acesso" : "acessos"
                          }`,
                          "Total",
                        ]}
                      />
                      <Area
                        type="monotone"
                        dataKey="accesses"
                        stroke="#0F2C59"
                        strokeWidth={2.2}
                        fill="url(#trackableAccessFill)"
                        activeDot={{ r: 5, fill: "#D4AF37", stroke: "#0F2C59", strokeWidth: 2 }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#64748B] pt-0.5">
                  <span>
                    <strong className="text-[#0F2C59] tabular-nums">
                      {periodAccessCount.toLocaleString("pt-BR")}
                    </strong>{" "}
                    {periodAccessCount === 1 ? "acesso" : "acessos"} no período
                  </span>
                  {hasTruncatedHistory && (
                    <span className="truncate ml-2">
                      Baseado nos {events.length} acessos mais recentes
                    </span>
                  )}
                </div>
              </>
            )}
          </section>

          {/* Origem, dispositivos e detalhes técnicos */}
          {!loading && !error && (
            <section className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* Dispositivos */}
              <div className="admin-glass-surface rounded-[12px] p-3 border border-[#0F2C59]/10 shadow-[0_4px_14px_-10px_rgba(15,44,89,0.2),inset_0_-2px_0_rgba(212,175,55,0.38)] space-y-2">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#0F2C59]">
                  Dispositivos
                </h4>
                {breakdown.devices.length === 0 ? (
                  <p className="text-[11px] text-[#64748B] py-2">
                    Nenhum dado de dispositivo registrado ainda.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {breakdown.devices.slice(0, 5).map((row) => (
                      <div key={row.label} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#1B2537] truncate">{row.label}</span>
                          <span className="font-semibold text-[#0F2C59] tabular-nums shrink-0">
                            {row.count} ({row.pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#0F2C59]/8 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#0F2C59] to-[#D4AF37]"
                            style={{ width: `${Math.max(6, row.pct)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Origem / Referrer */}
              <div className="admin-glass-surface rounded-[12px] p-3 border border-[#0F2C59]/10 shadow-[0_4px_14px_-10px_rgba(15,44,89,0.2),inset_0_-2px_0_rgba(212,175,55,0.38)] space-y-2">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#0F2C59]">
                  Origem
                </h4>
                {breakdown.allOrigins.length === 0 ? (
                  <p className="text-[11px] text-[#64748B] py-2">
                    Nenhuma origem registrada ainda.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {breakdown.allOrigins.slice(0, 5).map((row) => (
                      <div key={row.label} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#1B2537] truncate" title={row.label}>
                            {row.label}
                          </span>
                          <span className="font-semibold text-[#0F2C59] tabular-nums shrink-0">
                            {row.count} ({row.pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#0F2C59]/8 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#A88334] to-[#D4AF37]"
                            style={{ width: `${Math.max(6, row.pct)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                    {!breakdown.hasKnownOrigins && (
                      <p className="text-[10px] text-[#64748B] pt-0.5">
                        Os acessos registrados não enviaram domínio de origem.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Navegador */}
              <div className="admin-glass-surface rounded-[12px] p-3 border border-[#0F2C59]/10 space-y-1.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#0F2C59]">
                  Navegador
                </h4>
                {breakdown.browsers.length === 0 ? (
                  <p className="text-[11px] text-[#64748B]">Indisponível</p>
                ) : (
                  <div className="space-y-1">
                    {breakdown.browsers.slice(0, 4).map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="text-[#1B2537] truncate">{row.label}</span>
                        <span className="font-semibold text-[#0F2C59] tabular-nums shrink-0">
                          {row.count}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Sistema e Localização */}
              <div className="admin-glass-surface rounded-[12px] p-3 border border-[#0F2C59]/10 space-y-1.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#0F2C59]">
                  Sistema operacional
                </h4>
                {breakdown.osList.length === 0 ? (
                  <p className="text-[11px] text-[#64748B]">Indisponível</p>
                ) : (
                  <div className="space-y-1">
                    {breakdown.osList.slice(0, 4).map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="text-[#1B2537] truncate">{row.label}</span>
                        <span className="font-semibold text-[#0F2C59] tabular-nums shrink-0">
                          {row.count}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Localização aproximada */}
              <div className="sm:col-span-2 admin-glass-surface rounded-[12px] p-3 border border-[#0F2C59]/10 space-y-1.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#0F2C59] flex items-center gap-1.5">
                  <MapPin size={13} strokeWidth={1.75} className="text-[#A88334]" />
                  Localização aproximada
                </h4>
                {breakdown.locations.length === 0 ? (
                  <p className="text-[11px] text-[#64748B]">
                    Localização indisponível para os acessos registrados.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {breakdown.locations.slice(0, 6).map((row) => (
                      <span
                        key={row.label}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-white border border-[#0F2C59]/12 text-[11px] text-[#1B2537]"
                      >
                        <span>{row.label}</span>
                        <strong className="text-[#0F2C59] tabular-nums">{row.count}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Histórico de acessos */}
          {!loading && !error && (
            <section className="admin-glass-surface rounded-[12px] overflow-hidden border border-[#0F2C59]/10 shadow-[0_6px_18px_-12px_rgba(15,44,89,0.22),inset_0_-2px_0_rgba(212,175,55,0.42)]">
              <div className="px-3.5 py-2.5 bg-[#F3ECDF]/70 border-b border-[#0F2C59]/10 flex items-center justify-between gap-2">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#0F2C59]">
                  Histórico de acessos ({events.length})
                </h4>
                <span className="inline-flex items-center gap-1 text-[10px] text-[#64748B]">
                  <ShieldCheck size={12} strokeWidth={1.75} className="text-[#A88334]" />
                  Dados anonimizados
                </span>
              </div>

              {events.length === 0 ? (
                <div className="p-5 text-center text-[12px] text-[#64748B]">
                  Nenhum acesso registrado neste link até o momento.
                </div>
              ) : (
                <div className="max-h-[260px] overflow-y-auto divide-y divide-[#0F2C59]/8 bg-white/60">
                  {events.map((ev, idx) => {
                    const geoLabel = formatGeo(ev.geo);
                    return (
                      <div
                        key={ev.id || `event-${idx}`}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-[12px]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-[8px] bg-[#FAF8F5] border border-[#0F2C59]/10 inline-flex items-center justify-center shrink-0">
                            <DeviceIcon type={ev.deviceType} />
                          </div>
                          <div className="min-w-0">
                            <div className="font-medium text-[#1B2537] truncate">
                              {formatDeviceLabel(ev.deviceType)}
                              {ev.os && ev.os !== "Desconhecido" ? ` • ${ev.os}` : ""}
                              {ev.browser && ev.browser !== "Desconhecido"
                                ? ` • ${ev.browser}`
                                : ""}
                            </div>
                            <div className="text-[11px] text-[#64748B] truncate flex items-center gap-2">
                              <span>
                                {ev.referrerDomain && ev.referrerDomain.trim()
                                  ? ev.referrerDomain
                                  : "Acesso direto"}
                              </span>
                              {geoLabel && (
                                <span className="inline-flex items-center gap-0.5 truncate">
                                  <MapPin size={11} strokeWidth={1.75} className="shrink-0" />
                                  {geoLabel}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] text-[#64748B] tabular-nums shrink-0 text-right">
                          {formatDateTime(ev.accessedAt, "Agora")}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </AdminDrawer>
  );
};
