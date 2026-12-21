import React, { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  MessageSquare,
  X,
} from "lucide-react";
import { orderReviewService } from "../../services/orderReviewService";
import { openExternalUrl } from "../../lib/openExternal";
import { appToast } from "../AppDialogProvider";

export interface PostSaveShareOrderSummary {
  id: string;
  code: string;
  customerName?: string;
  contact?: string;
  reviewToken?: string;
  total?: number;
}

interface OrderPostSaveShareModalProps {
  order: PostSaveShareOrderSummary | null;
  onClose: () => void;
  onOpenOrderDetails?: (orderId: string) => void;
}

export const OrderPostSaveShareModal: React.FC<OrderPostSaveShareModalProps> = ({
  order,
  onClose,
  onOpenOrderDetails,
}) => {
  const [reviewUrl, setReviewUrl] = useState("");
  const [whatsappUrl, setWhatsappUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!order) return;
    let cancelled = false;
    setCopied(false);
    setError("");

    const orderCode = String(order.code || order.id || "").trim();
    const token = String(order.reviewToken || "").trim();

    if (orderCode && token) {
      const local = orderReviewService.buildLocalReviewLinksFromOrder(
        orderCode,
        token,
        order.customerName,
        order.contact
      );
      setReviewUrl(local.reviewUrl);
      setWhatsappUrl(local.whatsappUrl);
      setLoading(false);
      return;
    }

    setLoading(true);
    setReviewUrl("");
    setWhatsappUrl("");

    orderReviewService
      .ensureAdminReviewLink(order.id || orderCode, order.contact)
      .then((res) => {
        if (cancelled) return;
        setReviewUrl(res.reviewUrl);
        setWhatsappUrl(res.whatsappUrl);
      })
      .catch((err: any) => {
        if (cancelled) return;
        setError(
          err?.message || "Não foi possível gerar o link de conferência do pedido."
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [order]);

  if (!order) return null;

  const handleCopyLink = async () => {
    if (!reviewUrl) return;
    try {
      await navigator.clipboard.writeText(reviewUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
      appToast("Link do pedido copiado!", "success");
    } catch {
      appToast("Não foi possível copiar automaticamente. Selecione o link abaixo.", "error");
    }
  };

  const handleShareWhatsapp = () => {
    if (!whatsappUrl) return;
    openExternalUrl(whatsappUrl);
  };

  const handlePreviewSummary = () => {
    if (!reviewUrl) return;
    openExternalUrl(reviewUrl);
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-3 sm:p-4 bg-slate-900/45 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="w-full max-w-lg bg-white/95 backdrop-blur-xl border border-slate-200/90 rounded-[12px] shadow-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200/80 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-[10px] bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
              <CheckCircle2 size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="text-[clamp(15px,2.8vw,18px)] font-semibold text-[#0F2C59] whitespace-nowrap">
                Pedido #{order.code || order.id} salvo!
              </h2>
              <p className="text-[12px] text-[#64748B] truncate">
                {order.customerName
                  ? `Envie o link para ${order.customerName} conferir, ajustar e confirmar.`
                  : "Envie o link individual para o cliente conferir e confirmar o pedido."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="h-[34px] w-[34px] rounded-[8px] text-[#64748B] hover:text-[#1E293B] hover:bg-slate-100 inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="bg-[#FAF8F5] border border-[#D4AF37]/30 rounded-[10px] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[#0F2C59] inline-flex items-center gap-1.5">
              <Link2 size={14} className="text-[#A88334]" />
              Link individual de conferência do cliente
            </span>
            <span className="text-[11px] font-medium text-[#A88334]">
              Domínio oficial
            </span>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 text-[12px] text-[#64748B] py-2">
              <Loader2 size={14} className="animate-spin text-[#0F2C59]" />
              <span>Gerando link seguro de conferência...</span>
            </div>
          ) : error ? (
            <div className="text-[12px] text-rose-700 bg-rose-50 border border-rose-200 rounded-[8px] p-2.5">
              {error}
            </div>
          ) : (
            <code className="block text-[12px] font-mono text-slate-700 bg-white border border-slate-200/85 rounded-[8px] px-2.5 py-2 break-all select-all">
              {reviewUrl}
            </code>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            type="button"
            disabled={!reviewUrl || loading}
            onClick={handleCopyLink}
            className="h-[38px] px-3 rounded-[10px] bg-[#0F2C59] hover:bg-[#163B75] text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}
            <span>{copied ? "Copiado!" : "Copiar link do pedido"}</span>
          </button>

          <button
            type="button"
            disabled={!whatsappUrl || loading}
            onClick={handleShareWhatsapp}
            className="h-[38px] px-3 rounded-[10px] bg-emerald-600 hover:bg-emerald-700 text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <MessageSquare size={16} />
            <span>Compartilhar pelo WhatsApp</span>
          </button>

          <button
            type="button"
            disabled={!reviewUrl || loading}
            onClick={handlePreviewSummary}
            className="h-[38px] px-3 rounded-[10px] bg-white hover:bg-slate-50 border border-slate-200/90 text-[#0F2C59] text-[13px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <ExternalLink size={16} className="text-[#A88334]" />
            <span>Visualizar resumo</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
          {onOpenOrderDetails ? (
            <button
              type="button"
              onClick={() => {
                const targetId = order.id || order.code;
                onClose();
                if (targetId) onOpenOrderDetails(targetId);
              }}
              className="h-[38px] px-3 rounded-[10px] bg-white hover:bg-slate-50 border border-slate-200/90 text-[#0F2C59] text-[13px] font-medium transition-colors cursor-pointer"
            >
              Abrir detalhes do pedido
            </button>
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={onClose}
            className="h-[38px] px-4 rounded-[10px] bg-slate-100 hover:bg-slate-200 text-[#334155] text-[13px] font-medium transition-colors cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
