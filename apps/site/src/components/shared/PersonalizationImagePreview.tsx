import React, { useEffect, useState } from "react";
import { ImageOff, Loader2 } from "lucide-react";
import {
  extractPersonalizationFileId,
  getCachedPersonalizationPreviewUrl,
  isPrivatePersonalizationRef,
  resolvePersonalizationPreviewUrl,
} from "../../utils/personalizationFiles";

interface PersonalizationImagePreviewProps {
  refValue: string;
  alt?: string;
  className?: string;
  isAdmin?: boolean;
  asLink?: boolean;
  linkClassName?: string;
}

export const PersonalizationImagePreview: React.FC<PersonalizationImagePreviewProps> = ({
  refValue,
  alt = "Imagem de referência",
  className = "w-full h-full object-cover",
  isAdmin = false,
  asLink = false,
  linkClassName,
}) => {
  const trimmed = String(refValue || "").trim();
  const isPrivate = isPrivatePersonalizationRef(trimmed);
  const fileId = extractPersonalizationFileId(trimmed);

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() => {
    if (!trimmed) return null;
    if (!isPrivate) return trimmed;
    if (fileId) return getCachedPersonalizationPreviewUrl(fileId);
    return null;
  });
  const [loading, setLoading] = useState<boolean>(() => isPrivate && !resolvedUrl);
  const [failed, setFailed] = useState<boolean>(false);
  const [retried, setRetried] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    setRetried(false);

    if (!trimmed) {
      setResolvedUrl(null);
      setLoading(false);
      return;
    }

    if (!isPrivate) {
      setResolvedUrl(trimmed);
      setLoading(false);
      return;
    }

    const cached = fileId ? getCachedPersonalizationPreviewUrl(fileId) : null;
    if (cached) {
      setResolvedUrl(cached);
      setLoading(false);
      return;
    }

    setLoading(true);
    resolvePersonalizationPreviewUrl(trimmed, { isAdmin }).then((url) => {
      if (!active) return;
      setResolvedUrl(url);
      setLoading(false);
      if (!url) setFailed(true);
    });

    return () => {
      active = false;
    };
  }, [trimmed, isPrivate, fileId, isAdmin]);

  const handleError = () => {
    if (isPrivate && !retried) {
      setRetried(true);
      setLoading(true);
      resolvePersonalizationPreviewUrl(trimmed, {
        isAdmin,
        forceRefresh: true,
      }).then((freshUrl) => {
        setLoading(false);
        if (freshUrl) {
          setResolvedUrl(freshUrl);
        } else {
          setFailed(true);
        }
      });
      return;
    }
    setFailed(true);
  };

  if (loading) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#FAF8F5]">
        <Loader2 size={14} className="animate-spin text-[#0F2C59]/60" />
      </div>
    );
  }

  if (failed || !resolvedUrl) {
    return (
      <div
        className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400"
        title="Imagem privada indisponível"
      >
        <ImageOff size={14} />
      </div>
    );
  }

  const imgEl = (
    <img
      src={resolvedUrl}
      alt={alt}
      className={className}
      onError={handleError}
    />
  );

  if (asLink) {
    return (
      <a
        href={resolvedUrl}
        target="_blank"
        rel="noreferrer"
        referrerPolicy="no-referrer"
        className={linkClassName}
        title="Abrir imagem de referência"
      >
        {imgEl}
      </a>
    );
  }

  return imgEl;
};
