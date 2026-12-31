import React from "react";
import { Info } from "lucide-react";
import {
  SERVICE_HIGHLIGHT_HEADLINE,
  SERVICE_HIGHLIGHT_SUBTEXT,
} from "@lapallyra/domain-rules";

interface ServiceHighlightCardProps {
  compact?: boolean;
  className?: string;
}

export const ServiceHighlightCard: React.FC<ServiceHighlightCardProps> = ({
  compact = false,
  className = "",
}) => {
  return (
    <div
      role="note"
      className={`rounded-xl border border-[#D4AF37]/55 bg-[#FCF9F3] text-[#0F2C59] shadow-[0_2px_10px_rgba(212,175,55,0.08)] ${
        compact ? "px-3 py-2.5" : "px-4 py-3"
      } ${className}`}
    >
      <div className="flex items-start gap-2.5">
        <Info
          size={compact ? 15 : 16}
          className="text-[#A88334] shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <div className="space-y-0.5 min-w-0">
          <p
            className={`font-bold tracking-wide text-[#0F2C59] leading-snug ${
              compact ? "text-[11px]" : "text-[12px]"
            }`}
          >
            {SERVICE_HIGHLIGHT_HEADLINE}
          </p>
          <p
            className={`text-[#0F2C59]/85 leading-relaxed ${
              compact ? "text-[11px]" : "text-[12px]"
            }`}
          >
            {SERVICE_HIGHLIGHT_SUBTEXT}
          </p>
        </div>
      </div>
    </div>
  );
};
