import React, { useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import {
  AlertCircle,
  BarChart2,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Edit2,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  MapPin,
  Monitor,
  Plus,
  Power,
  QrCode,
  RefreshCw,
  Search,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import {
  CreateTrackableLinkDTO,
  TrackableLink,
  TrackableLinkChannelHint,
  TrackableLinkEvent,
  TrackableLinkGeo,
  UpdateTrackableLinkDTO,
} from "../../types";
import {
  buildTrackableShortUrl,
  TrackableLinkApiError,
  trackableLinkService,
} from "../../services/trackableLinkService";
import { useAuth } from "../AuthProvider";
import { AdminFormPageShell } from "./AdminFormPageShell";

const PAGE_LIMIT = 15;

const CHANNEL_LABELS: Record<TrackableLinkChannelHint, string> = {
  general: "Geral",
  nfc: "NFC",
  qrcode: "QR Code",
  instagram: "Instagram",
  whatsapp: "WhatsApp",
  print: "Impresso",
};

const QUICK_INTERNAL_ROUTES: { label: string; path: string }[] = [
  { label: "Loja", path: "/loja" },
  { label: "Kits Prontos", path: "/kits" },
  { label: "Monte seu Kit", path: "/monte-seu-kit" },
  { label: "Lista de Presentes", path: "/listadepresentes" },
  { label: "Coleções", path: "/colecoes" },
  { label: "Personalize", path: "/personalize" },
  { label: "Sobre Nós", path: "/sobrenos" },
  { label: "Rastreamento", path: "/rastreamento" },
];

function parseDateValue(raw: any): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  if (typeof raw === "number") {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw === "string") {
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
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatGeo(geo: TrackableLinkGeo | null | undefined): string {
  if (!geo) return "Não informada";
  const parts = [geo.city, geo.region, geo.country].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "Não informada";
}

function DeviceIcon({ type }: { type: TrackableLinkEvent["deviceType"] }) {
  if (type === "mobile") return <Smartphone size={13} className="text-[#0F2C59]" />;
  if (type === "tablet") return <Tablet size={13} className="text-[#0F2C59]" />;
  if (type === "desktop") return <Monitor size={13} className="text-[#0F2C59]" />;
  return <Globe size={13} className="text-slate-400" />;
}

interface LinkFormState {
  mode: "create" | "edit";
  code?: string;
  name: string;
  destinationUrl: string;
  campaign: string;
  channelHint: TrackableLinkChannelHint;
  customCode: string;
  active: boolean;
}

export const TrackableLinksTab: React.FC = () => {
  const { adminToken, clearAdminSession } = useAuth();

  // Listing & pagination state
  const [links, setLinks] = useState<TrackableLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  const [searchTerm, setSearchTerm] = useState("");
  const [campaignFilter, setCampaignFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [knownCampaigns, setKnownCampaigns] = useState<string[]>([]);

  // Cursor-based pagination stack
  const [cursorStack, setCursorStack] = useState<(string | undefined)[]>([undefined]);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  // Action feedback states
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [togglingCode, setTogglingCode] = useState<string | null>(null);

  // Create/Edit Modal
  const [formModal, setFormModal] = useState<LinkFormState | null>(null);
  const [savingForm, setSavingForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdLinkSuccess, setCreatedLinkSuccess] = useState<TrackableLink | null>(null);

  // QR Code Modal
  const [qrLink, setQrLink] = useState<TrackableLink | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [qrSvg, setQrSvg] = useState<string>("");
  const [qrLoading, setQrLoading] = useState(false);

  // Metrics & History Modal
  const [metricsLink, setMetricsLink] = useState<TrackableLink | null>(null);
  const [metricsEvents, setMetricsEvents] = useState<TrackableLinkEvent[]>([]);
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [metricsError, setMetricsError] = useState<string | null>(null);

  const handleApiError = useCallback((err: unknown, fallbackMessage: string): string => {
    if (err instanceof TrackableLinkApiError) {
      if (err.isAuthExpired) {
        setSessionExpired(true);
      }
      return err.message;
    }
    return err instanceof Error ? err.message : fallbackMessage;
  }, []);

  const handleReauthenticate = () => {
    clearAdminSession();
    window.dispatchEvent(new Event("admin-session-expired"));
  };

  const fetchLinksPage = useCallback(
    async (pageIdx: number, stack: (string | undefined)[]) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const cursor = stack[pageIdx];
        const result = await trackableLinkService.list(adminToken, {
          campaign: campaignFilter !== "all" ? campaignFilter : undefined,
          active:
            statusFilter === "all"
              ? undefined
              : statusFilter === "active"
              ? true
              : false,
          limit: PAGE_LIMIT,
          cursor,
        });

        setSessionExpired(false);
        setLinks(result.links);
        setNextCursor(result.nextCursor);

        // Accumulate discovered campaigns so filter options remain stable
        setKnownCampaigns((prev) => {
          const merged = new Set(prev);
          result.links.forEach((l) => {
            if (l.campaign && l.campaign.trim()) {
              merged.add(l.campaign.trim());
            }
          });
          return Array.from(merged).sort((a, b) => a.localeCompare(b, "pt-BR"));
        });
      } catch (err) {
        const message = handleApiError(err, "Erro ao carregar links rastreáveis.");
        setErrorMsg(message);
      } finally {
        setLoading(false);
      }
    },
    [adminToken, campaignFilter, statusFilter, handleApiError]
  );

  useEffect(() => {
    const resetStack = [undefined];
    setCursorStack(resetStack);
    setCurrentPageIndex(0);
    void fetchLinksPage(0, resetStack);
  }, [fetchLinksPage]);

  const handleNextPage = () => {
    if (!nextCursor || loading) return;
    const nextIdx = currentPageIndex + 1;
    const updatedStack = [...cursorStack.slice(0, nextIdx), nextCursor];
    setCursorStack(updatedStack);
    setCurrentPageIndex(nextIdx);
    void fetchLinksPage(nextIdx, updatedStack);
  };

  const handlePrevPage = () => {
    if (currentPageIndex === 0 || loading) return;
    const prevIdx = currentPageIndex - 1;
    setCurrentPageIndex(prevIdx);
    void fetchLinksPage(prevIdx, cursorStack);
  };

  const filteredLinks = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return links;
    return links.filter((link) => {
      return (
        link.name.toLowerCase().includes(q) ||
        link.code.toLowerCase().includes(q) ||
        link.destinationUrl.toLowerCase().includes(q) ||
        (link.campaign || "").toLowerCase().includes(q)
      );
    });
  }, [links, searchTerm]);

  const handleCopyShortUrl = async (code: string) => {
    const shortUrl = buildTrackableShortUrl(code);
    try {
      await navigator.clipboard.writeText(shortUrl);
      setCopiedCode(code);
      setTimeout(() => {
        setCopiedCode((curr) => (curr === code ? null : curr));
      }, 2000);
    } catch {
      // Fallback copy method if clipboard API is restricted
      const input = document.createElement("input");
      input.value = shortUrl;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
      setCopiedCode(code);
      setTimeout(() => {
        setCopiedCode((curr) => (curr === code ? null : curr));
      }, 2000);
    }
  };

  const openCreateModal = () => {
    setCreatedLinkSuccess(null);
    setFormError(null);
    setFormModal({
      mode: "create",
      name: "",
      destinationUrl: "/loja",
      campaign: "",
      channelHint: "general",
      customCode: "",
      active: true,
    });
  };

  const openEditModal = (link: TrackableLink) => {
    setCreatedLinkSuccess(null);
    setFormError(null);
    setFormModal({
      mode: "edit",
      code: link.code,
      name: link.name,
      destinationUrl: link.destinationUrl,
      campaign: link.campaign || "",
      channelHint: link.channelHint || "general",
      customCode: link.code,
      active: link.active,
    });
  };

  const closeFormModal = () => {
    setFormModal(null);
    setFormError(null);
    setCreatedLinkSuccess(null);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formModal || savingForm) return;
    setFormError(null);

    const trimmedName = formModal.name.trim();
    const trimmedDest = formModal.destinationUrl.trim();
    if (!trimmedName) {
      setFormError("Informe o nome do link.");
      return;
    }
    if (!trimmedDest) {
      setFormError("Informe a URL ou caminho de destino.");
      return;
    }

    setSavingForm(true);
    try {
      if (formModal.mode === "create") {
        const dto: CreateTrackableLinkDTO = {
          name: trimmedName,
          destinationUrl: trimmedDest,
          campaign: formModal.campaign.trim() || null,
          channelHint: formModal.channelHint,
          active: formModal.active,
          ...(formModal.customCode.trim()
            ? { customCode: formModal.customCode.trim().toUpperCase() }
            : {}),
        };
        const created = await trackableLinkService.create(adminToken, dto);
        setCreatedLinkSuccess(created);
        void fetchLinksPage(0, [undefined]);
        setCurrentPageIndex(0);
        setCursorStack([undefined]);
      } else if (formModal.code) {
        const dto: UpdateTrackableLinkDTO = {
          name: trimmedName,
          destinationUrl: trimmedDest,
          campaign: formModal.campaign.trim() || null,
          channelHint: formModal.channelHint,
          active: formModal.active,
        };
        const updated = await trackableLinkService.update(adminToken, formModal.code, dto);
        setLinks((prev) => prev.map((item) => (item.code === updated.code ? updated : item)));
        closeFormModal();
      }
    } catch (err) {
      setFormError(handleApiError(err, "Erro ao salvar link rastreável."));
    } finally {
      setSavingForm(false);
    }
  };

  const handleToggleActive = async (link: TrackableLink) => {
    if (togglingCode === link.code) return;
    setTogglingCode(link.code);
    setErrorMsg(null);
    try {
      const updated = await trackableLinkService.toggleActive(
        adminToken,
        link.code,
        !link.active
      );
      setLinks((prev) => prev.map((item) => (item.code === updated.code ? updated : item)));
    } catch (err) {
      setErrorMsg(handleApiError(err, "Erro ao alterar status do link."));
    } finally {
      setTogglingCode(null);
    }
  };

  const openQrModal = async (link: TrackableLink) => {
    setQrLink(link);
    setQrLoading(true);
    setQrDataUrl("");
    setQrSvg("");
    const shortUrl = buildTrackableShortUrl(link.code);
    try {
      const [pngUrl, svgText] = await Promise.all([
        QRCode.toDataURL(shortUrl, {
          width: 512,
          margin: 2,
          errorCorrectionLevel: "M",
          color: { dark: "#0F2C59", light: "#FFFFFF" },
        }),
        QRCode.toString(shortUrl, {
          type: "svg",
          margin: 2,
          errorCorrectionLevel: "M",
          color: { dark: "#0F2C59", light: "#FFFFFF" },
        }),
      ]);
      setQrDataUrl(pngUrl);
      setQrSvg(svgText);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Não foi possível gerar o QR Code.");
      setQrLink(null);
    } finally {
      setQrLoading(false);
    }
  };

  const handleDownloadQrPng = () => {
    if (!qrDataUrl || !qrLink) return;
    const anchor = document.createElement("a");
    anchor.href = qrDataUrl;
    anchor.download = `qrcode-${qrLink.code}.png`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const handleDownloadQrSvg = () => {
    if (!qrSvg || !qrLink) return;
    const blob = new Blob([qrSvg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `qrcode-${qrLink.code}.svg`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  const openMetricsModal = async (link: TrackableLink) => {
    setMetricsLink(link);
    setMetricsEvents([]);
    setMetricsError(null);
    setMetricsLoading(true);
    try {
      const data = await trackableLinkService.getEvents(adminToken, link.code, 50);
      setMetricsLink(data.link);
      setMetricsEvents(data.events);
    } catch (err) {
      setMetricsError(handleApiError(err, "Erro ao carregar histórico de acessos."));
    } finally {
      setMetricsLoading(false);
    }
  };

  const metricsBreakdown = useMemo(() => {
    const countBy = (getter: (ev: TrackableLinkEvent) => string) => {
      const map: Record<string, number> = {};
      metricsEvents.forEach((ev) => {
        const key = getter(ev);
        map[key] = (map[key] || 0) + 1;
      });
      return Object.entries(map).sort((a, b) => b[1] - a[1]);
    };

    return {
      devices: countBy((ev) => {
        if (ev.deviceType === "mobile") return "Celular";
        if (ev.deviceType === "tablet") return "Tablet";
        if (ev.deviceType === "desktop") return "Computador";
        return "Outro";
      }),
      browsers: countBy((ev) => ev.browser || "Desconhecido"),
      os: countBy((ev) => ev.os || "Desconhecido"),
      referrers: countBy((ev) => ev.referrerDomain || "Acesso direto"),
      locations: countBy((ev) => formatGeo(ev.geo)),
    };
  }, [metricsEvents]);

  if (formModal) {
    return (
      <AdminFormPageShell
        title={
          createdLinkSuccess
            ? "Link Rastreável Criado"
            : formModal.mode === "create"
            ? "Novo Link Rastreável"
            : `Editar Link (${formModal.code})`
        }
        subtitle={
          createdLinkSuccess
            ? "Link pronto para uso em NFC, QR Code ou campanhas."
            : "Configure destino, campanha e canal de distribuição."
        }
        breadcrumb={`Marketing / Links / ${
          createdLinkSuccess
            ? "Concluído"
            : formModal.mode === "create"
            ? "Novo Link"
            : "Editar Link"
        }`}
        backLabel="Voltar para Links"
        icon={<Link2 size={18} />}
        onBack={closeFormModal}
      >
        {createdLinkSuccess ? (
          <div className="p-4 sm:p-6 space-y-5 max-w-2xl">
            <div className="bg-[#FAF8F5] border border-[#D4AF37]/40 rounded-2xl p-5 space-y-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#0F2C59]">
                URL Curta Gerada
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3.5 py-3">
                <span className="font-mono text-xs sm:text-sm font-semibold text-[#0F2C59] truncate">
                  {buildTrackableShortUrl(createdLinkSuccess.code)}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyShortUrl(createdLinkSuccess.code)}
                  className="px-3 py-1.5 rounded-lg bg-[#0F2C59] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedCode === createdLinkSuccess.code ? (
                    <>
                      <Check size={13} /> Copiado
                    </>
                  ) : (
                    <>
                      <Copy size={13} /> Copiar
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs text-slate-500 truncate">
                Destino: {createdLinkSuccess.destinationUrl}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const target = createdLinkSuccess;
                  closeFormModal();
                  void openQrModal(target);
                }}
                className="h-10 px-4 rounded-xl border border-slate-200 text-[#0F2C59] hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <QrCode size={14} /> Gerar QR Code
              </button>
              <button
                type="button"
                onClick={closeFormModal}
                className="h-10 px-5 rounded-xl bg-[#0F2C59] text-white text-xs font-semibold cursor-pointer"
              >
                Concluir
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSaveForm} className="p-4 sm:p-6 space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">
                  Nome do Link *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={formModal.name}
                  onChange={(e) => setFormModal({ ...formModal, name: e.target.value })}
                  placeholder="Ex.: Tag NFC Caneca Dia das Mães"
                  className="w-full h-11 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white focus:border-[#0F2C59] outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">
                  Canal Principal
                </label>
                <select
                  value={formModal.channelHint}
                  onChange={(e) =>
                    setFormModal({
                      ...formModal,
                      channelHint: e.target.value as TrackableLinkChannelHint,
                    })
                  }
                  className="w-full h-11 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white focus:border-[#0F2C59] outline-none"
                >
                  {Object.entries(CHANNEL_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">
                URL de Destino *
              </label>
              <input
                type="text"
                required
                value={formModal.destinationUrl}
                onChange={(e) =>
                  setFormModal({ ...formModal, destinationUrl: e.target.value })
                }
                placeholder="/loja ou https://byjuliaaleixo.online/..."
                className="w-full h-11 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono focus:bg-white focus:border-[#0F2C59] outline-none"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {QUICK_INTERNAL_ROUTES.map((route) => (
                  <button
                    key={route.path}
                    type="button"
                    onClick={() =>
                      setFormModal({ ...formModal, destinationUrl: route.path })
                    }
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-medium border transition-colors cursor-pointer ${
                      formModal.destinationUrl === route.path
                        ? "bg-[#0F2C59] text-white border-[#0F2C59]"
                        : "bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    {route.label} ({route.path})
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-slate-400 mt-1.5">
                Aceita caminhos internos (/rota) ou URLs HTTPS de domínios autorizados.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">
                  Campanha (opcional)
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={formModal.campaign}
                  onChange={(e) =>
                    setFormModal({ ...formModal, campaign: e.target.value })
                  }
                  placeholder="Ex.: dia-das-maes-2026"
                  className="w-full h-11 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white focus:border-[#0F2C59] outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">
                  {formModal.mode === "create"
                    ? "Código Curto Personalizado (opcional)"
                    : "Código Curto"}
                </label>
                <input
                  type="text"
                  disabled={formModal.mode === "edit"}
                  maxLength={24}
                  value={formModal.customCode}
                  onChange={(e) =>
                    setFormModal({
                      ...formModal,
                      customCode: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""),
                    })
                  }
                  placeholder="Automático (ex.: 7K9M2P)"
                  className="w-full h-11 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono uppercase focus:bg-white focus:border-[#0F2C59] outline-none disabled:opacity-60"
                />
              </div>

              <label className="h-11 px-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between cursor-pointer">
                <span className="text-xs font-medium text-slate-700">Link ativo</span>
                <input
                  type="checkbox"
                  checked={formModal.active}
                  onChange={(e) =>
                    setFormModal({ ...formModal, active: e.target.checked })
                  }
                  className="accent-[#0F2C59] w-4 h-4 cursor-pointer"
                />
              </label>
            </div>

            {formError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3.5 py-2.5 rounded-xl text-xs flex items-center gap-2">
                <AlertCircle size={15} className="shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={closeFormModal}
                className="h-10 px-4 rounded-xl text-xs font-medium text-slate-600 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingForm}
                className="h-10 px-5 rounded-xl bg-[#0F2C59] hover:bg-[#1B3F7A] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                {savingForm && <Loader2 size={14} className="animate-spin" />}
                <span>{formModal.mode === "create" ? "Criar Link" : "Salvar Alterações"}</span>
              </button>
            </div>
          </form>
        )}
      </AdminFormPageShell>
    );
  }

  return (
    <div className="w-full space-y-4">
      {/* Cabeçalho compacto */}
      <div className="bg-white border border-slate-200/80 rounded-2xl px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
        <div className="min-w-0">
          <h2 className="whitespace-nowrap text-[clamp(1.05rem,2.6vw,1.35rem)] font-bold text-[#0F2C59] flex items-center gap-2.5 tracking-tight">
            <Link2 className="text-[#D4AF37] shrink-0" size={20} />
            <span>Links Rastreáveis</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Crie URLs curtas próprias (/r/codigo) para NFC, QR Code, redes sociais e campanhas.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void fetchLinksPage(currentPageIndex, cursorStack)}
            disabled={loading}
            className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-[#0F2C59] hover:border-slate-300 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            title="Atualizar listagem"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            <span className="hidden sm:inline">Atualizar</span>
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="h-9 px-4 rounded-xl bg-[#0F2C59] hover:bg-[#1B3F7A] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-all shadow-xs cursor-pointer whitespace-nowrap"
          >
            <Plus size={15} />
            <span>Novo Link</span>
          </button>
        </div>
      </div>

      {/* Alerta de sessão expirada ou erro da API */}
      {(sessionExpired || errorMsg) && (
        <div
          className={`rounded-2xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
            sessionExpired
              ? "bg-amber-50 border-amber-200 text-amber-900"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle size={16} className="shrink-0" />
            <span className="font-medium">
              {errorMsg || "Sua sessão administrativa expirou. Autentique-se novamente."}
            </span>
          </div>
          {sessionExpired && (
            <button
              type="button"
              onClick={handleReauthenticate}
              className="px-3.5 py-1.5 rounded-xl bg-[#0F2C59] text-white font-semibold text-xs hover:bg-[#1B3F7A] transition-colors shrink-0 cursor-pointer"
            >
              Fazer Login Novamente
            </button>
          )}
        </div>
      )}

      {/* Barra de filtros + Tabela compacta */}
      <div className="bg-white border border-slate-200/80 rounded-2xl shadow-xs overflow-hidden">
        <div className="p-3 sm:p-4 border-b border-slate-100 flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search
              size={15}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por nome, código ou destino..."
              className="w-full h-9 pl-9 pr-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:border-[#0F2C59] outline-none transition-colors"
            />
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <select
              value={campaignFilter}
              onChange={(e) => setCampaignFilter(e.target.value)}
              aria-label="Filtrar por campanha"
              className="h-9 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 focus:bg-white focus:border-[#0F2C59] outline-none min-w-[150px]"
            >
              <option value="all">Todas campanhas</option>
              {knownCampaigns.map((camp) => (
                <option key={camp} value={camp}>
                  {camp}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "all" | "active" | "inactive")}
              aria-label="Filtrar por status"
              className="h-9 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 focus:bg-white focus:border-[#0F2C59] outline-none min-w-[120px]"
            >
              <option value="all">Todos status</option>
              <option value="active">Ativos</option>
              <option value="inactive">Inativos</option>
            </select>
          </div>
        </div>

        {/* Loading state */}
        {loading && links.length === 0 ? (
          <div className="py-12 flex flex-col items-center justify-center text-slate-400 gap-2">
            <Loader2 size={24} className="animate-spin text-[#0F2C59]" />
            <span className="text-xs">Carregando links rastreáveis...</span>
          </div>
        ) : filteredLinks.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-center mx-auto text-slate-400">
              <Link2 size={20} />
            </div>
            <p className="text-sm font-semibold text-slate-700">
              Nenhum link rastreável encontrado
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {searchTerm || campaignFilter !== "all" || statusFilter !== "all"
                ? "Ajuste a busca ou os filtros acima para visualizar outros links."
                : "Cadastre seu primeiro link curto para acompanhar acessos de NFC, QR Code ou campanhas."}
            </p>
          </div>
        ) : (
          <>
            {/* Tabela Desktop */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-4">Link / Código</th>
                    <th className="py-2.5 px-3">URL Curta</th>
                    <th className="py-2.5 px-3">Destino</th>
                    <th className="py-2.5 px-3">Campanha</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-right">Acessos</th>
                    <th className="py-2.5 px-3 text-right">Únicos</th>
                    <th className="py-2.5 px-3">Último Acesso</th>
                    <th className="py-2.5 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredLinks.map((link) => {
                    const shortUrl = buildTrackableShortUrl(link.code);
                    const isCopied = copiedCode === link.code;
                    const isToggling = togglingCode === link.code;
                    return (
                      <tr
                        key={link.code}
                        className="hover:bg-slate-50/60 transition-colors"
                      >
                        <td className="py-2.5 px-4 max-w-[220px]">
                          <div className="font-semibold text-[#1B2537] truncate" title={link.name}>
                            {link.name}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="font-mono text-[10px] font-bold text-[#0F2C59] bg-slate-100 px-1.5 py-0.5 rounded">
                              {link.code}
                            </span>
                            {link.channelHint && (
                              <span className="text-[10px] text-slate-500">
                                {CHANNEL_LABELS[link.channelHint] || link.channelHint}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 max-w-[210px]">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="font-mono text-[11px] text-slate-600 truncate"
                              title={shortUrl}
                            >
                              {shortUrl}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopyShortUrl(link.code)}
                              className="p-1 rounded-lg text-slate-400 hover:text-[#0F2C59] hover:bg-slate-100 transition-colors shrink-0 cursor-pointer"
                              title="Copiar URL curta"
                            >
                              {isCopied ? (
                                <Check size={13} className="text-emerald-600" />
                              ) : (
                                <Copy size={13} />
                              )}
                            </button>
                          </div>
                        </td>

                        <td className="py-2.5 px-3 max-w-[190px]">
                          <span
                            className="text-slate-600 truncate block"
                            title={link.destinationUrl}
                          >
                            {link.destinationUrl}
                          </span>
                        </td>

                        <td className="py-2.5 px-3 max-w-[140px]">
                          <span className="text-slate-600 truncate block">
                            {link.campaign || "—"}
                          </span>
                        </td>

                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide ${
                              link.active
                                ? "bg-emerald-50 text-emerald-700 border border-emerald-200/70"
                                : "bg-slate-100 text-slate-500 border border-slate-200"
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                link.active ? "bg-emerald-500" : "bg-slate-400"
                              }`}
                            />
                            {link.active ? "Ativo" : "Inativo"}
                          </span>
                        </td>

                        <td className="py-2.5 px-3 text-right font-semibold text-[#1B2537] tabular-nums">
                          {link.totalClicks ?? 0}
                        </td>

                        <td className="py-2.5 px-3 text-right text-slate-600 tabular-nums">
                          {link.uniqueVisitorsEstimate ?? 0}
                        </td>

                        <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap text-[11px]">
                          {formatDateTime(link.lastAccessedAt)}
                        </td>

                        <td className="py-2.5 px-4">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => void openMetricsModal(link)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#0F2C59] hover:bg-slate-100 transition-colors cursor-pointer"
                              title="Métricas e histórico"
                            >
                              <BarChart2 size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void openQrModal(link)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#0F2C59] hover:bg-slate-100 transition-colors cursor-pointer"
                              title="Gerar QR Code"
                            >
                              <QrCode size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(link)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-[#0F2C59] hover:bg-slate-100 transition-colors cursor-pointer"
                              title="Editar link"
                            >
                              <Edit2 size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleActive(link)}
                              disabled={isToggling}
                              className={`p-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-40 ${
                                link.active
                                  ? "text-emerald-600 hover:bg-emerald-50"
                                  : "text-slate-400 hover:text-[#0F2C59] hover:bg-slate-100"
                              }`}
                              title={link.active ? "Desativar link" : "Ativar link"}
                            >
                              {isToggling ? (
                                <Loader2 size={14} className="animate-spin" />
                              ) : (
                                <Power size={14} />
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Lista Compacta Mobile/Tablet */}
            <div className="lg:hidden divide-y divide-slate-100">
              {filteredLinks.map((link) => {
                const shortUrl = buildTrackableShortUrl(link.code);
                const isCopied = copiedCode === link.code;
                const isToggling = togglingCode === link.code;
                return (
                  <div key={link.code} className="p-3.5 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#1B2537] truncate">{link.name}</div>
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <span className="font-mono text-[10px] font-bold text-[#0F2C59] bg-slate-100 px-1.5 py-0.5 rounded">
                            {link.code}
                          </span>
                          {link.campaign && (
                            <span className="text-[10px] text-slate-500 bg-slate-50 border border-slate-200/70 px-1.5 py-0.5 rounded">
                              {link.campaign}
                            </span>
                          )}
                        </div>
                      </div>

                      <span
                        className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                          link.active
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200/70"
                            : "bg-slate-100 text-slate-500 border border-slate-200"
                        }`}
                      >
                        {link.active ? "Ativo" : "Inativo"}
                      </span>
                    </div>

                    <div className="bg-slate-50 rounded-xl px-2.5 py-2 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-[#0F2C59] truncate">
                          {shortUrl}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyShortUrl(link.code)}
                          className="text-[11px] font-semibold text-[#0F2C59] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          {isCopied ? (
                            <>
                              <Check size={12} className="text-emerald-600" /> Copiado
                            </>
                          ) : (
                            <>
                              <Copy size={12} /> Copiar
                            </>
                          )}
                        </button>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        Destino: {link.destinationUrl}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 pt-0.5">
                      <div className="flex items-center gap-3">
                        <span>
                          <strong className="text-[#1B2537]">{link.totalClicks ?? 0}</strong> acessos
                        </span>
                        <span>
                          <strong className="text-[#1B2537]">
                            {link.uniqueVisitorsEstimate ?? 0}
                          </strong>{" "}
                          únicos
                        </span>
                      </div>
                      <span className="text-slate-400">
                        {formatDateTime(link.lastAccessedAt)}
                      </span>
                    </div>

                    <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => void openMetricsModal(link)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-[#0F2C59] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <BarChart2 size={13} /> Métricas
                      </button>
                      <button
                        type="button"
                        onClick={() => void openQrModal(link)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-[#0F2C59] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <QrCode size={13} /> QR
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(link)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-[#0F2C59] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit2 size={13} /> Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(link)}
                        disabled={isToggling}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-[#0F2C59] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                      >
                        <Power size={13} /> {link.active ? "Pausar" : "Ativar"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Paginação */}
        <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/50 flex items-center justify-between text-xs text-slate-500">
          <span>
            Página {currentPageIndex + 1} • {filteredLinks.length}{" "}
            {filteredLinks.length === 1 ? "link exibido" : "links exibidos"}
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handlePrevPage}
              disabled={currentPageIndex === 0 || loading}
              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-[#0F2C59] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronLeft size={14} />
              <span>Anterior</span>
            </button>
            <button
              type="button"
              onClick={handleNextPage}
              disabled={!nextCursor || loading}
              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-[#0F2C59] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
            >
              <span>Próxima</span>
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* Modal de QR Code */}
      {qrLink && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-3 sm:p-4">
          <div
            onClick={() => setQrLink(null)}
            className="absolute inset-0 bg-slate-900/45 backdrop-blur-xs"
          />
          <div className="relative w-full max-w-sm bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-[#0F2C59] truncate">
                  QR Code • {qrLink.code}
                </h3>
                <p className="text-[11px] text-slate-500 truncate">{qrLink.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setQrLink(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 flex flex-col items-center gap-4">
              {qrLoading ? (
                <div className="w-52 h-52 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center">
                  <Loader2 size={24} className="animate-spin text-[#0F2C59]" />
                </div>
              ) : qrDataUrl ? (
                <div className="p-3 bg-white border border-slate-200 rounded-2xl shadow-xs">
                  <img
                    src={qrDataUrl}
                    alt={`QR Code do link ${qrLink.code}`}
                    className="w-48 h-48 object-contain"
                  />
                </div>
              ) : null}

              <div className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-[#0F2C59] truncate">
                  {buildTrackableShortUrl(qrLink.code)}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyShortUrl(qrLink.code)}
                  className="text-slate-500 hover:text-[#0F2C59] shrink-0 cursor-pointer"
                  title="Copiar URL curta"
                >
                  {copiedCode === qrLink.code ? (
                    <Check size={14} className="text-emerald-600" />
                  ) : (
                    <Copy size={14} />
                  )}
                </button>
              </div>

              <div className="w-full grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleDownloadQrPng}
                  disabled={!qrDataUrl}
                  className="h-9 rounded-xl bg-[#0F2C59] hover:bg-[#1B3F7A] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Download size={14} /> PNG
                </button>
                <button
                  type="button"
                  onClick={handleDownloadQrSvg}
                  disabled={!qrSvg}
                  className="h-9 rounded-xl border border-slate-200 hover:bg-slate-50 text-[#0F2C59] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Download size={14} /> SVG
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Métricas e Histórico */}
      {metricsLink && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center p-3 sm:p-4">
          <div
            onClick={() => setMetricsLink(null)}
            className="absolute inset-0 bg-slate-900/45 backdrop-blur-xs"
          />
          <div className="relative w-full max-w-3xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-[#0F2C59] truncate">
                    {metricsLink.name}
                  </h3>
                  <span className="font-mono text-[10px] font-bold text-[#0F2C59] bg-slate-100 px-1.5 py-0.5 rounded">
                    {metricsLink.code}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-0.5 truncate">
                  <span className="font-mono truncate">
                    {buildTrackableShortUrl(metricsLink.code)}
                  </span>
                  <span>→</span>
                  <span className="truncate">{metricsLink.destinationUrl}</span>
                  <a
                    href={buildTrackableShortUrl(metricsLink.code)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#0F2C59] hover:underline inline-flex items-center gap-0.5 shrink-0"
                  >
                    <ExternalLink size={11} />
                  </a>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMetricsLink(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Resumo de totais */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="bg-slate-50 border border-slate-200/70 rounded-xl px-3.5 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Total de Acessos
                  </div>
                  <div className="text-lg font-bold text-[#0F2C59] mt-0.5 tabular-nums">
                    {metricsLink.totalClicks ?? 0}
                  </div>
                </div>
                <div className="bg-slate-50 border border-slate-200/70 rounded-xl px-3.5 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Visitantes Únicos (Est.)
                  </div>
                  <div className="text-lg font-bold text-[#0F2C59] mt-0.5 tabular-nums">
                    {metricsLink.uniqueVisitorsEstimate ?? 0}
                  </div>
                </div>
                <div className="bg-slate-50 border border-slate-200/70 rounded-xl px-3.5 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Último Acesso
                  </div>
                  <div className="text-xs font-semibold text-[#1B2537] mt-1">
                    {formatDateTime(metricsLink.lastAccessedAt)}
                  </div>
                </div>
              </div>

              {metricsLoading ? (
                <div className="py-10 flex flex-col items-center justify-center text-slate-400 gap-2">
                  <Loader2 size={22} className="animate-spin text-[#0F2C59]" />
                  <span className="text-xs">Carregando histórico recente...</span>
                </div>
              ) : metricsError ? (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3.5 py-2.5 rounded-xl text-xs flex items-center gap-2">
                  <AlertCircle size={15} />
                  <span>{metricsError}</span>
                </div>
              ) : metricsEvents.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-200/70">
                  Nenhum acesso registrado neste link até o momento.
                </div>
              ) : (
                <>
                  {/* Breakdown por dimensão */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                    {[
                      { title: "Dispositivo", rows: metricsBreakdown.devices },
                      { title: "Navegador", rows: metricsBreakdown.browsers },
                      { title: "Sistema Operacional", rows: metricsBreakdown.os },
                      { title: "Origem / Referrer", rows: metricsBreakdown.referrers },
                      { title: "Localização Aprox.", rows: metricsBreakdown.locations },
                    ].map((group) => (
                      <div
                        key={group.title}
                        className="border border-slate-200/80 rounded-xl p-3 bg-white space-y-1.5"
                      >
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          {group.title}
                        </div>
                        <div className="space-y-1 max-h-28 overflow-y-auto">
                          {group.rows.slice(0, 5).map(([label, count]) => (
                            <div
                              key={label}
                              className="flex items-center justify-between gap-2 text-[11px]"
                            >
                              <span className="text-slate-700 truncate" title={label}>
                                {label}
                              </span>
                              <span className="font-semibold text-[#0F2C59] tabular-nums shrink-0">
                                {count}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Eventos recentes */}
                  <div className="border border-slate-200/80 rounded-xl overflow-hidden">
                    <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-100 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Eventos Recentes ({metricsEvents.length})
                    </div>
                    <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
                      {metricsEvents.map((ev, idx) => (
                        <div
                          key={ev.id || `${ev.visitorDailyHash}-${idx}`}
                          className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <DeviceIcon type={ev.deviceType} />
                            <span className="font-medium text-slate-700">
                              {ev.os} • {ev.browser}
                            </span>
                            <span className="text-[11px] text-slate-400 truncate">
                              {ev.referrerDomain || "Acesso direto"}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 text-[11px] text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              <MapPin size={11} className="text-slate-400" />
                              {formatGeo(ev.geo)}
                            </span>
                            <span className="tabular-nums">
                              {formatDateTime(ev.accessedAt, "Agora")}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
