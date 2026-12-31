import React, { useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  GripVertical,
  ImagePlus,
  Loader2,
  RefreshCw,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import {
  ALLOWED_IMAGE_TYPES,
  MAX_UPLOAD_IMAGE_BYTES,
  processAdminImage,
  uploadImage,
} from "../../services/firebaseStorageService";
import {
  MAX_PRODUCT_DETAIL_IMAGES,
  ProductGalleryState,
  promoteDetailImageToMain,
  removeMainImage,
  reorderDetailImages,
} from "@lapallyra/domain-rules";
import { ImageWithFallback } from "../ImageWithFallback";

interface ProductGalleryManagerProps {
  value: ProductGalleryState;
  onChange: React.Dispatch<React.SetStateAction<ProductGalleryState>>;
  storagePath: string;
  onUploadingChange?: (isUploading: boolean) => void;
}

type UploadSlotKey = "main" | `detail-${number}` | `new-${string}`;

interface ActiveUpload {
  key: UploadSlotKey;
  progress: number;
  label: string;
}

const validateImageFile = (file: File): string | null => {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type as any)) {
    return `"${file.name}": formato não suportado. Use PNG, JPG ou WEBP.`;
  }
  if (file.size > MAX_UPLOAD_IMAGE_BYTES) {
    return `"${file.name}": imagem maior que 20 MB.`;
  }
  return null;
};

export const ProductGalleryManager: React.FC<ProductGalleryManagerProps> = ({
  value,
  onChange,
  storagePath,
  onUploadingChange,
}) => {
  const [uploads, setUploads] = useState<ActiveUpload[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [draggedDetailIndex, setDraggedDetailIndex] = useState<number | null>(null);
  const [dragOverDetailIndex, setDragOverDetailIndex] = useState<number | null>(null);
  const [isMainDragOver, setIsMainDragOver] = useState(false);

  const mainInputRef = useRef<HTMLInputElement>(null);
  const detailAddInputRef = useRef<HTMLInputElement>(null);
  const detailReplaceInputRef = useRef<HTMLInputElement>(null);
  const replacingDetailIndexRef = useRef<number | null>(null);
  const activeCountRef = useRef(0);

  const setActiveDelta = (delta: number) => {
    activeCountRef.current = Math.max(0, activeCountRef.current + delta);
    onUploadingChange?.(activeCountRef.current > 0);
  };

  const upsertUpload = (entry: ActiveUpload) => {
    setUploads((prev) => {
      const idx = prev.findIndex((u) => u.key === entry.key);
      if (idx === -1) return [...prev, entry];
      const next = [...prev];
      next[idx] = entry;
      return next;
    });
  };

  const removeUpload = (key: UploadSlotKey) => {
    setUploads((prev) => prev.filter((u) => u.key !== key));
  };

  const runUpload = async (
    file: File,
    slotKey: UploadSlotKey,
    label: string
  ): Promise<string | null> => {
    const validationErr = validateImageFile(file);
    if (validationErr) {
      setError(validationErr);
      return null;
    }

    setError(null);
    setActiveDelta(1);
    upsertUpload({ key: slotKey, progress: 0, label });

    try {
      const processed = await processAdminImage(file, {
        purpose: "general_media",
        allowWebpConversion: false,
      });
      const { promise } = uploadImage(
        processed.file,
        storagePath,
        (progress) => {
          upsertUpload({ key: slotKey, progress: Math.round(progress), label });
        },
        "general_media"
      );
      return await promise;
    } catch (err: any) {
      console.error("[ProductGalleryManager] Upload failed:", err);
      const message =
        err?.code === "storage/unauthorized"
          ? "Sem permissão para enviar imagens ao Storage. Verifique seu login de administrador."
          : err?.message || "Erro ao enviar imagem.";
      setError(message);
      return null;
    } finally {
      removeUpload(slotKey);
      setActiveDelta(-1);
    }
  };

  const handleMainFileSelect = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (mainInputRef.current) mainInputRef.current.value = "";
    const url = await runUpload(file, "main", "Foto principal");
    if (!url) return;
    onChange((prev) => ({
      ...prev,
      mainImage: url,
      // Avoid duplicating the new main photo inside the detail list
      detailImages: prev.detailImages.filter((item) => item !== url),
    }));
  };

  const handleDetailFilesAdd = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remainingSlots = Math.max(0, MAX_PRODUCT_DETAIL_IMAGES - value.detailImages.length);
    if (remainingSlots === 0) {
      setError(`Limite máximo de ${MAX_PRODUCT_DETAIL_IMAGES} fotos detalhadas atingido.`);
      if (detailAddInputRef.current) detailAddInputRef.current.value = "";
      return;
    }

    const fileList = Array.from(files).slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      setError(
        `Apenas ${remainingSlots} ${remainingSlots === 1 ? "imagem foi adicionada" : "imagens foram adicionadas"} para respeitar o limite de ${MAX_PRODUCT_DETAIL_IMAGES} fotos detalhadas.`
      );
    } else {
      setError(null);
    }

    if (detailAddInputRef.current) detailAddInputRef.current.value = "";

    const uploadedUrls: string[] = [];
    await Promise.all(
      fileList.map(async (file, idx) => {
        const key: UploadSlotKey = `new-${Date.now()}-${idx}`;
        const url = await runUpload(file, key, `Foto detalhada ${idx + 1}`);
        if (url) uploadedUrls.push(url);
      })
    );

    if (uploadedUrls.length > 0) {
      onChange((prev) => {
        const seen = new Set<string>([prev.mainImage, ...prev.detailImages].filter(Boolean));
        const nextDetails = [...prev.detailImages];
        for (const url of uploadedUrls) {
          if (!seen.has(url) && nextDetails.length < Math.max(MAX_PRODUCT_DETAIL_IMAGES, prev.detailImages.length)) {
            seen.add(url);
            nextDetails.push(url);
          }
        }
        return { ...prev, detailImages: nextDetails };
      });
    }
  };

  const handleDetailReplaceSelect = async (files: FileList | null) => {
    const targetIdx = replacingDetailIndexRef.current;
    replacingDetailIndexRef.current = null;
    if (detailReplaceInputRef.current) detailReplaceInputRef.current.value = "";
    const file = files?.[0];
    if (!file || targetIdx === null) return;

    const url = await runUpload(file, `detail-${targetIdx}`, `Substituindo foto #${targetIdx + 1}`);
    if (!url) return;

    onChange((prev) => {
      if (targetIdx < 0 || targetIdx >= prev.detailImages.length) return prev;
      const nextDetails = [...prev.detailImages];
      nextDetails[targetIdx] = url;
      return {
        ...prev,
        detailImages: nextDetails.filter((item, i) => item !== prev.mainImage && nextDetails.indexOf(item) === i),
      };
    });
  };

  const openDetailReplace = (idx: number) => {
    replacingDetailIndexRef.current = idx;
    detailReplaceInputRef.current?.click();
  };

  const handleRemoveDetail = (idx: number) => {
    onChange((prev) => ({
      ...prev,
      detailImages: prev.detailImages.filter((_, i) => i !== idx),
    }));
  };

  const handleMoveDetail = (from: number, to: number) => {
    onChange((prev) => ({
      ...prev,
      detailImages: reorderDetailImages(prev.detailImages, from, to),
    }));
  };

  const handlePromoteToMain = (idx: number) => {
    onChange((prev) => promoteDetailImageToMain(prev, idx));
  };

  const handleRemoveMain = () => {
    onChange((prev) => removeMainImage(prev, false));
  };

  const mainUpload = uploads.find((u) => u.key === "main");
  const canAddMoreDetails = value.detailImages.length < MAX_PRODUCT_DETAIL_IMAGES;
  const totalCount = (value.mainImage ? 1 : 0) + value.detailImages.length;

  return (
    <div className="w-full space-y-3">
      <input
        ref={mainInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => handleMainFileSelect(e.target.files)}
      />
      <input
        ref={detailAddInputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => handleDetailFilesAdd(e.target.files)}
      />
      <input
        ref={detailReplaceInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => handleDetailReplaceSelect(e.target.files)}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
        {/* Foto principal (vitrine) */}
        <div className="lg:col-span-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="admin-form-label mb-0 flex items-center gap-1.5">
              <Star size={14} className="text-[#D4AF37] fill-[#D4AF37]" />
              Foto principal (vitrine)
            </span>
            <span className="text-[12px] font-medium text-[#64748B] tabular-nums">
              {value.mainImage ? "1/1" : "0/1"}
            </span>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsMainDragOver(true);
            }}
            onDragLeave={() => setIsMainDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsMainDragOver(false);
              if (e.dataTransfer.files?.length) {
                handleMainFileSelect(e.dataTransfer.files);
              }
            }}
            className={`relative aspect-square w-full max-w-[300px] lg:max-w-none rounded-[12px] overflow-hidden border transition-all flex items-center justify-center ${
              isMainDragOver
                ? "border-[#0F2C59] ring-2 ring-[#0F2C59]/15 bg-blue-50/30"
                : value.mainImage
                ? "border-slate-200/90 admin-checkerboard-bg"
                : "border-dashed border-slate-300 hover:border-[#0F2C59]/50 bg-slate-50/60"
            }`}
          >
            {value.mainImage ? (
              <>
                <ImageWithFallback
                  src={value.mainImage}
                  alt="Foto principal do produto"
                  className="w-full h-full object-contain"
                  referrerPolicy="no-referrer"
                />
                <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-[#0F2C59]/90 backdrop-blur-sm text-white text-[10px] font-semibold uppercase tracking-wide flex items-center gap-1">
                  <Star size={10} className="fill-[#D4AF37] text-[#D4AF37]" />
                  Vitrine
                </div>
                <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-slate-950/75 via-slate-950/35 to-transparent flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => mainInputRef.current?.click()}
                    className="h-8 px-3 rounded-[9px] bg-white/95 hover:bg-white text-[#1E293B] text-[11px] font-semibold inline-flex items-center gap-1.5 shadow-sm cursor-pointer transition-colors"
                  >
                    <RefreshCw size={12} /> Substituir
                  </button>
                  <button
                    type="button"
                    onClick={handleRemoveMain}
                    className="h-8 px-3 rounded-[9px] bg-rose-600/95 hover:bg-rose-600 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 shadow-sm cursor-pointer transition-colors"
                    aria-label="Remover foto principal"
                  >
                    <Trash2 size={12} /> Remover
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => mainInputRef.current?.click()}
                className="w-full h-full p-4 flex flex-col items-center justify-center gap-2 text-center cursor-pointer"
              >
                <div className="w-11 h-11 rounded-[10px] bg-white border border-slate-200/80 shadow-xs flex items-center justify-center text-[#0F2C59]">
                  <Upload size={20} strokeWidth={1.75} />
                </div>
                <div className="space-y-0.5">
                  <p className="text-[13px] font-semibold text-[#1E293B]">
                    Enviar foto principal
                  </p>
                  <p className="text-[12px] text-[#64748B]">
                    Clique ou arraste • PNG, JPG ou WEBP (até 20 MB)
                  </p>
                </div>
              </button>
            )}

            {mainUpload && (
              <div className="absolute inset-0 bg-white/90 backdrop-blur-sm flex flex-col items-center justify-center gap-2.5 p-4 z-10">
                <Loader2 size={24} className="text-[#0F2C59] animate-spin" />
                <div className="w-3/4 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#0F2C59] transition-all duration-200"
                    style={{ width: `${mainUpload.progress}%` }}
                  />
                </div>
                <span className="text-[12px] font-semibold text-[#0F2C59] tabular-nums">
                  Enviando... {mainUpload.progress}%
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Fotos detalhadas (galeria até 5 fotos) */}
        <div className="lg:col-span-8 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="admin-form-label mb-0">
              Fotos detalhadas (galeria do produto)
            </span>
            <div className="flex items-center gap-2.5">
              <span className="text-[12px] font-medium text-[#64748B] tabular-nums">
                {value.detailImages.length}/{MAX_PRODUCT_DETAIL_IMAGES} detalhadas • {totalCount}/6 no total
              </span>
              {canAddMoreDetails && (
                <button
                  type="button"
                  onClick={() => detailAddInputRef.current?.click()}
                  className="admin-btn-secondary h-[38px] px-3 rounded-[10px] text-[13px] font-medium text-[#0F2C59] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ImagePlus size={15} /> Adicionar fotos
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
            {value.detailImages.map((url, idx) => {
              const slotUpload = uploads.find((u) => u.key === `detail-${idx}`);
              const isDragged = draggedDetailIndex === idx;
              const isDragOver = dragOverDetailIndex === idx && draggedDetailIndex !== idx;

              return (
                <div
                  key={`${url}-${idx}`}
                  draggable
                  onDragStart={(e) => {
                    setDraggedDetailIndex(idx);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => {
                    setDraggedDetailIndex(null);
                    setDragOverDetailIndex(null);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (draggedDetailIndex !== null && draggedDetailIndex !== idx) {
                      setDragOverDetailIndex(idx);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverDetailIndex === idx) setDragOverDetailIndex(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverDetailIndex(null);
                    if (draggedDetailIndex !== null) {
                      handleMoveDetail(draggedDetailIndex, idx);
                      setDraggedDetailIndex(null);
                    }
                  }}
                  className={`rounded-[10px] border bg-white overflow-hidden flex flex-col transition-all ${
                    isDragged
                      ? "opacity-45 scale-[0.98]"
                      : isDragOver
                      ? "border-[#0F2C59] ring-2 ring-[#0F2C59]/20"
                      : "border-slate-200/90"
                  }`}
                >
                  <div className="relative aspect-square admin-checkerboard-bg overflow-hidden">
                    <ImageWithFallback
                      src={url}
                      alt={`Foto detalhada ${idx + 1}`}
                      className="w-full h-full object-contain"
                      referrerPolicy="no-referrer"
                    />
                    <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-slate-900/75 text-white text-[10px] font-semibold inline-flex items-center gap-0.5 tabular-nums">
                      <GripVertical size={10} />
                      {idx + 1}
                    </div>
                    {slotUpload && (
                      <div className="absolute inset-0 bg-white/90 flex flex-col items-center justify-center gap-1.5 p-2 z-10">
                        <Loader2 size={18} className="text-[#0F2C59] animate-spin" />
                        <span className="text-[10px] font-semibold text-[#0F2C59] tabular-nums">
                          {slotUpload.progress}%
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Ações diretas do card */}
                  <div className="p-1.5 flex flex-col gap-1 bg-white border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => handlePromoteToMain(idx)}
                      className="w-full h-7 rounded-[8px] bg-amber-50 hover:bg-amber-100 text-amber-900 text-[10.5px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                      title="Usar esta imagem como foto principal da vitrine"
                    >
                      <Star size={11} className="text-[#D4AF37]" /> Principal
                    </button>
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveDetail(idx, idx - 1)}
                        className="flex-1 h-7 rounded-[7px] bg-slate-50 hover:bg-slate-100 disabled:opacity-35 text-slate-600 inline-flex items-center justify-center cursor-pointer disabled:cursor-default"
                        title="Mover para a esquerda"
                        aria-label={`Mover foto ${idx + 1} para a esquerda`}
                      >
                        <ChevronLeft size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === value.detailImages.length - 1}
                        onClick={() => handleMoveDetail(idx, idx + 1)}
                        className="flex-1 h-7 rounded-[7px] bg-slate-50 hover:bg-slate-100 disabled:opacity-35 text-slate-600 inline-flex items-center justify-center cursor-pointer disabled:cursor-default"
                        title="Mover para a direita"
                        aria-label={`Mover foto ${idx + 1} para a direita`}
                      >
                        <ChevronRight size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => openDetailReplace(idx)}
                        className="flex-1 h-7 rounded-[7px] bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-[#0F2C59] inline-flex items-center justify-center cursor-pointer"
                        title="Substituir imagem"
                        aria-label={`Substituir foto ${idx + 1}`}
                      >
                        <RefreshCw size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveDetail(idx)}
                        className="flex-1 h-7 rounded-[7px] bg-slate-50 hover:bg-rose-50 text-slate-600 hover:text-rose-600 inline-flex items-center justify-center cursor-pointer"
                        title="Remover imagem"
                        aria-label={`Remover foto ${idx + 1}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Slots vazios para completar até 5 fotos detalhadas */}
            {Array.from({
              length: Math.max(0, MAX_PRODUCT_DETAIL_IMAGES - value.detailImages.length),
            }).map((_, emptyIdx) => (
              <button
                key={`empty-${emptyIdx}`}
                type="button"
                onClick={() => detailAddInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.files?.length) {
                    handleDetailFilesAdd(e.dataTransfer.files);
                  }
                }}
                className="aspect-square rounded-[10px] border border-dashed border-slate-300 bg-slate-50/45 hover:bg-blue-50/25 hover:border-[#0F2C59]/45 flex flex-col items-center justify-center gap-1.5 text-slate-400 hover:text-[#0F2C59] transition-colors cursor-pointer"
              >
                <ImagePlus size={18} strokeWidth={1.75} />
                <span className="text-[12px] font-medium">
                  Foto {value.detailImages.length + emptyIdx + 1}
                </span>
              </button>
            ))}
          </div>

          {uploads.some((u) => u.key.startsWith("new-")) && (
            <div className="rounded-[12px] border border-blue-200/80 bg-blue-50/60 px-3 py-2 flex flex-wrap items-center gap-3 text-[12px] text-[#0F2C59]">
              <Loader2 size={14} className="animate-spin shrink-0" />
              <span className="font-medium">
                Enviando {uploads.filter((u) => u.key.startsWith("new-")).length} imagem(ns) para a galeria...
              </span>
            </div>
          )}

          <p className="text-[11.5px] text-[#64748B]">
            Arraste os cards ou use as setas para reorganizar a galeria. Clique em <strong>Principal</strong> em qualquer foto detalhada para defini-la como capa da vitrine. As imagens são salvas no Firebase Storage com carregamento otimizado em produção.
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[12px] border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 text-[12.5px] text-rose-700 font-medium"
        >
          {error}
        </div>
      )}
    </div>
  );
};
