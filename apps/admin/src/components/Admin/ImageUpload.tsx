import React, { useState, useRef } from "react";
import { Upload, X, Loader2, Ban } from "lucide-react";
import {
  formatByteLimitLabel,
  IMAGE_PURPOSE_LIMITS_BYTES,
  validateImageFileLimits,
  type ImageUploadPurpose,
} from "@lapallyra/domain-rules";
import {
  uploadImage,
  processAdminImage,
} from "../../services/firebaseStorageService";
import { ImageWithFallback } from "../ImageWithFallback";

interface ImageUploadProps {
  onUploadComplete: (url: string) => void;
  onRemove: () => void;
  currentUrl?: string | null;
  path: string;
  label?: string;
  purpose?: ImageUploadPurpose;
  allowWebpConversion?: boolean;
  onUploadStarted?: () => void;
  onUploadFinished?: () => void;
}

export const ImageUpload: React.FC<ImageUploadProps> = ({
  onUploadComplete,
  onRemove,
  currentUrl,
  path,
  label = "Imagem",
  purpose = "general_media",
  allowWebpConversion = false,
  onUploadStarted,
  onUploadFinished,
}) => {
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [lastAlphaStatus, setLastAlphaStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTaskRef = useRef<{ cancel: () => void } | null>(null);

  const maxBytes = IMAGE_PURPOSE_LIMITS_BYTES[purpose];
  const acceptTypes = purpose === "thermal_pix_qr" ? "image/png" : "image/png,image/jpeg,image/webp";

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validation = validateImageFileLimits(file.size, file.type, purpose);
    if (validation.ok === false) {
      setError(validation.error);
      e.target.value = "";
      return;
    }

    setError(null);
    setLastAlphaStatus(null);
    setIsUploading(true);
    if (onUploadStarted) onUploadStarted();
    setUploadProgress(0);

    try {
      const processed = await processAdminImage(file, {
        purpose,
        allowWebpConversion,
      });
      const { promise, task } = uploadImage(
        processed.file,
        path,
        (progress) => {
          setUploadProgress(Math.round(progress));
        },
        purpose
      );
      uploadTaskRef.current = task;
      const url = await promise;
      if (processed.hasAlpha && processed.alphaPreserved) {
        setLastAlphaStatus(
          `${processed.outputMime === "image/png" ? "PNG" : "WEBP"} com transparência preservada`
        );
      } else {
        setLastAlphaStatus(null);
      }
      onUploadComplete(url);
    } catch (err: any) {
      console.error("Upload Error Details:", err);
      if (err?.code === "storage/canceled" || err?.message === "storage/canceled") {
        setError("O upload foi cancelado.");
      } else {
        setError(err?.message || "Erro ao enviar.");
      }
    } finally {
      setIsUploading(false);
      uploadTaskRef.current = null;
      e.target.value = "";
      if (onUploadFinished) onUploadFinished();
    }
  };

  const cancelUpload = () => {
    if (uploadTaskRef.current) {
      uploadTaskRef.current.cancel();
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const file = e.dataTransfer.files?.[0];
    if (file) {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      if (fileInputRef.current) {
        fileInputRef.current.files = dataTransfer.files;
        handleFileChange({ target: fileInputRef.current } as any);
      }
    }
  };

  return (
    <div className="space-y-1.5">
      <label className="admin-form-label">
        {label}
      </label>

      <div
        className={`relative rounded-[12px] border-2 border-dashed transition-all overflow-hidden flex items-center justify-center min-h-[150px] ${
          currentUrl
            ? "border-[#0F2C59]/25 admin-checkerboard-bg"
            : "border-slate-200 hover:border-[#0F2C59]/40 bg-white"
        }`}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        {currentUrl ? (
          <div className="relative group w-full h-full p-2.5 flex items-center justify-center">
            <ImageWithFallback
              src={currentUrl}
              alt="Preview"
              className="max-h-[132px] rounded-[10px] object-contain"
              referrerPolicy="no-referrer"
            />
            {lastAlphaStatus && (
              <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-[#0F2C59]/90 text-white text-[10px] font-semibold">
                {lastAlphaStatus}
              </span>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLastAlphaStatus(null);
                onRemove();
              }}
              className="absolute top-2.5 right-2.5 w-8 h-8 flex items-center justify-center bg-rose-600 text-white rounded-[10px] opacity-90 group-hover:opacity-100 transition-all shadow-sm hover:bg-rose-700"
              title="Remover imagem"
            >
              <X size={16} />
            </button>
          </div>
        ) : (
          <div
            onClick={() => fileInputRef.current?.click()}
            className="flex flex-col items-center gap-2 p-4 cursor-pointer w-full text-center"
          >
            <div className="w-10 h-10 bg-[#0F2C59]/8 text-[#0F2C59] rounded-[10px] flex items-center justify-center">
              <Upload size={16} />
            </div>
            <div className="space-y-0.5">
              <p className="text-[13px] font-semibold text-[#1B2537]">
                Clique ou arraste a imagem
              </p>
              <p className="text-[12px] text-[#64748B]">
                {purpose === "thermal_pix_qr"
                  ? `Somente PNG até ${formatByteLimitLabel(maxBytes)}`
                  : `PNG, JPG ou WEBP até ${formatByteLimitLabel(maxBytes)} (transparência preservada)`}
              </p>
            </div>
          </div>
        )}

        {isUploading && (
          <div className="absolute inset-0 bg-white/95 backdrop-blur-xs flex flex-col items-center justify-center p-4 z-10">
            <Loader2 size={20} className="text-[#0F2C59] animate-spin mb-2" />
            <div className="w-full max-w-[200px] h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#0F2C59] transition-all duration-300"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
            <p className="text-[12px] font-semibold text-[#0F2C59] mt-2">
              Enviando... {uploadProgress}%
            </p>
            <button
              type="button"
              onClick={cancelUpload}
              className="mt-2.5 admin-btn-secondary admin-btn-compact text-rose-600"
            >
              <Ban size={14} /> Cancelar
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          accept={acceptTypes}
          onChange={handleFileChange}
        />
      </div>

      {error && (
        <p className="text-[12px] font-medium text-rose-600 mt-1 flex items-center gap-1">
          <X size={14} /> {error}
        </p>
      )}
    </div>
  );
};
