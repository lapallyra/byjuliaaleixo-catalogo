import React, { useState, useEffect, useRef } from "react";
import {
  Folder,
  FolderPlus,
  UploadCloud,
  Grid,
  List,
  Search,
  MoreVertical,
  ChevronRight,
  Eye,
  Edit3,
  ExternalLink,
  Copy,
  Trash2,
  FileText,
  File,
  X,
  Plus,
  Check,
  ChevronLeft,
  Move,
  ArrowRight,
  Sparkles,
  AlertCircle
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import {
  subscribeToMediaFolders,
  saveMediaFolder,
  deleteMediaFolder,
  subscribeToMediaFiles,
  saveMediaFile,
  deleteMediaFile,
  subscribeToCollections,
  subscribeToProducts,
} from "../../services/firebaseService";
import {
  uploadImage,
  deleteImage,
  processAdminImage,
  MAX_UPLOAD_IMAGE_BYTES,
} from "../../services/firebaseStorageService";
import { validateImageFileLimits } from "@lapallyra/domain-rules";
import { ImageWithFallback } from "../ImageWithFallback";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { appConfirm, appToast } from "../AppDialogProvider";

// Interfaces
interface MediaFolder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt?: any;
}

interface MediaFile {
  id: string;
  name: string;
  url: string;
  format: string;
  size: number;
  dimensions: string;
  origin: string;
  folderId: string | null;
  createdAt?: any;
}

interface MediaCenterTabProps { products: any[]; }
export const MediaCenterTab: React.FC<MediaCenterTabProps> = React.memo(({ products }) => {
  const orchestrator = useAdminOrchestrator();
  // DB States
  const [folders, setFolders] = useState<MediaFolder[]>([]);
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [collections, setCollections] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Layout & Navigation
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [searchQuery, setSearchQuery] = useState("");
  const [formatFilter, setFormatFilter] = useState<string>("ALL");

  // Selection & Details panel
  const [selectedFile, setSelectedFile] = useState<MediaFile | null>(null);

  // Active uploads queue
  const [uploadQueue, setUploadQueue] = useState<any[]>([]);

  // Modals / Modifiers
  const [isNewFolderOpen, setIsNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [movingItem, setMovingItem] = useState<{ type: "folder" | "file"; item: any } | null>(null);
  const [renamingItem, setRenamingItem] = useState<{ type: "folder" | "file"; item: any } | null>(null);
  const [renamingName, setRenamingName] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Load Real Data
  useEffect(() => {
    const unsubFolders = subscribeToMediaFolders((data) => {
      setFolders(data);
      // Pre-populate default folders if completely empty
      if (data.length === 0) {
        const defaults = [
          "Produtos",
          "Categorias",
          "Coleções",
          "Banner",
          "Lista de Presentes",
          "Logotipos",
          "Ícones",
          "Temporários",
          "Outros",
        ];
        defaults.forEach((name) => {
          saveMediaFolder({ name, parentId: null });
        });
      }
    });

    const unsubFiles = subscribeToMediaFiles((data) => {
      setFiles(data);
      setLoading(false);
    });

    const unsubCols = subscribeToCollections((data) => {
      setCollections(data);
    });

    return () => {
      unsubFolders();
      unsubFiles();
      unsubCols();
      };
  }, []);

  // Update selected file references if lists update
  useEffect(() => {
    if (selectedFile) {
      const updated = files.find((f) => f.id === selectedFile.id);
      if (updated) setSelectedFile(updated);
    }
  }, [files]);

  // Formats bytes
  const formatBytes = (bytes: number) => {
    if (!bytes || bytes === 0) return "0 Bytes";
    const k = 1024;
    const sizes = ["Bytes", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  };

  // Get date string
  const formatDate = (timestamp: any) => {
    if (!timestamp) return "-";
    const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return date.toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  // Breadcrumbs calculation
  const getBreadcrumbs = () => {
    const crumbs: { id: string | null; name: string }[] = [{ id: null, name: "Raiz" }];
    if (!currentFolderId) return crumbs;

    const path: { id: string; name: string }[] = [];
    let current = folders.find((f) => f.id === currentFolderId);
    while (current) {
      path.unshift({ id: current.id, name: current.name });
      current = current.parentId ? folders.find((f) => f.id === current.parentId) : undefined;
    }
    return [...crumbs, ...path];
  };

  // Folder creation
  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;

    try {
      await saveMediaFolder({
        name: newFolderName.trim(),
        parentId: currentFolderId,
      });
      setNewFolderName("");
      setIsNewFolderOpen(false);
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao criar pasta.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Erro' }
    });
    }
  };

  // Rename item
  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingItem || !renamingName.trim()) return;

    try {
      if (renamingItem.type === "folder") {
        await saveMediaFolder({ ...renamingItem.item, name: renamingName.trim() });
      } else {
        await saveMediaFile({ ...renamingItem.item, name: renamingName.trim() });
      }
      setRenamingItem(null);
      setRenamingName("");
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao renomear.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Erro' }
    });
    }
  };

  // Move item
  const handleMove = async (targetFolderId: string | null) => {
    if (!movingItem) return;

    try {
      if (movingItem.type === "folder") {
        // Prevent moving a folder into itself
        if (movingItem.item.id === targetFolderId) {
          orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Não é possível mover uma pasta para dentro de si mesma.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: true, title: 'Sucesso' }
    });
          return;
        }
        await saveMediaFolder({ ...movingItem.item, parentId: targetFolderId });
      } else {
        await saveMediaFile({ ...movingItem.item, folderId: targetFolderId });
      }
      setMovingItem(null);
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao mover.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Erro' }
    });
    }
  };

  // Duplicate file
  const handleDuplicateFile = async (file: MediaFile) => {
    try {
      const duplicated: Omit<MediaFile, "id"> = {
        name: `${file.name.replace(/\.[^/.]+$/, "")} (Cópia).${file.format}`,
        url: file.url,
        format: file.format,
        size: file.size,
        dimensions: file.dimensions,
        origin: file.origin,
        folderId: file.folderId,
      };
      await saveMediaFile(duplicated);
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao duplicar arquivo.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Erro' }
    });
    }
  };

  // Delete item
  const handleDeleteItem = async (type: "folder" | "file", item: any) => {
    if (!(await appConfirm({
      title: type === "folder" ? "Excluir pasta" : "Excluir arquivo",
      message: `Deseja realmente excluir este(a) ${type === "folder" ? "pasta" : "arquivo"}? Esta ação não pode ser desfeita.`,
      danger: true,
      confirmText: "Excluir"
    }))) {
      return;
    }

    try {
      if (type === "folder") {
        // Find nested subfolders and files to move them to parent or delete
        const childFolders = folders.filter((f) => f.parentId === item.id);
        const childFiles = files.filter((f) => f.folderId === item.id);

        // Batch update children to move them up
        for (const cf of childFolders) {
          await saveMediaFolder({ ...cf, parentId: item.parentId });
        }
        for (const cf of childFiles) {
          await saveMediaFile({ ...cf, folderId: item.parentId });
        }

        await deleteMediaFolder(item.id);
        appToast("Pasta excluída.", "success");
      } else {
        // Delete from firestore
        await deleteMediaFile(item.id);
        // Optional: delete from firebase storage if it was directly uploaded and not external
        if (item.url.includes("firebasestorage.googleapis.com")) {
          try {
            await deleteImage(item.url);
          } catch (e) {
            console.warn("Storage deletion warning (might already be deleted or permission denied):", e);
          }
        }
        if (selectedFile?.id === item.id) {
          setSelectedFile(null);
        }
      }
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao excluir.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Erro' }
    });
    }
  };

  // Upload handler
  const handleFileUpload = async (filesToUpload: FileList | null) => {
    if (!filesToUpload || filesToUpload.length === 0) return;

    const items = Array.from(filesToUpload);

    for (const rawFile of items) {
      const isPdf = rawFile.type === "application/pdf" || rawFile.name.toLowerCase().endsWith(".pdf");
      if (isPdf) {
        if (rawFile.size <= 0 || rawFile.size > MAX_UPLOAD_IMAGE_BYTES) {
          appToast(`"${rawFile.name}": o PDF deve ter entre 1 byte e 20 MB.`, "error");
          continue;
        }
      } else {
        const limitCheck = validateImageFileLimits(rawFile.size, rawFile.type, "general_media");
        if (limitCheck.ok === false) {
          appToast(`"${rawFile.name}": ${limitCheck.error}`, "error");
          continue;
        }
      }

      const queueId = Math.random().toString(36).substr(2, 9);

      // Add to UI queue
      setUploadQueue((prev) => [
        ...prev,
        {
          id: queueId,
          name: rawFile.name,
          progress: 0,
          status: "uploading",
          task: null,
        },
      ]);

      try {
        let fileToSend = rawFile;
        let dimensions = "-";
        let format = rawFile.name.split(".").pop()?.toLowerCase() || (isPdf ? "pdf" : "unknown");

        if (!isPdf) {
          const processed = await processAdminImage(rawFile, {
            purpose: "general_media",
            maxWidthOrHeight: 1800,
            allowWebpConversion: false,
          });
          fileToSend = processed.file;
          format =
            processed.outputMime === "image/png"
              ? "png"
              : processed.outputMime === "image/webp"
                ? "webp"
                : processed.outputMime === "image/jpeg"
                  ? "jpg"
                  : format;
          if (processed.width && processed.height) {
            dimensions = `${processed.width}x${processed.height}`;
          }
        }

        // Execute upload preserving real MIME and alpha channel
        const path = `media_center/${currentFolderId || "root"}`;
        const { promise, task } = uploadImage(
          fileToSend,
          path,
          (prog) => {
            setUploadQueue((prev) =>
              prev.map((item) =>
                item.id === queueId ? { ...item, progress: Math.round(prog) } : item
              )
            );
          },
          "general_media"
        );

        // Track task in state so we can cancel it
        setUploadQueue((prev) =>
          prev.map((item) => (item.id === queueId ? { ...item, task } : item))
        );

        const downloadUrl = await promise;

        // Save to Firestore/PostgreSQL metadata
        await saveMediaFile({
          name: fileToSend.name,
          url: downloadUrl,
          format,
          size: fileToSend.size,
          dimensions,
          origin: "Central de Mídia",
          folderId: currentFolderId,
        });

        setUploadQueue((prev) =>
          prev.map((item) =>
            item.id === queueId ? { ...item, progress: 100, status: "completed" } : item
          )
        );

        setTimeout(() => {
          setUploadQueue((prev) => prev.filter((item) => item.id !== queueId));
        }, 2000);
      } catch (err: any) {
        console.error("Upload error:", err);
        const msg = err?.message || "Erro ao enviar arquivo.";
        if (err?.code !== "storage/canceled" && msg !== "storage/canceled") {
          appToast(`"${rawFile.name}": ${msg}`, "error");
        }
        setUploadQueue((prev) =>
          prev.map((item) =>
            item.id === queueId
              ? { ...item, status: err?.code === "storage/canceled" ? "canceled" : "error" }
              : item
          )
        );
      }
    }
  };

  const cancelQueueUpload = (item: any) => {
    if (item.task) {
      item.task.cancel();
    }
    setUploadQueue((prev) => prev.filter((q) => q.id !== item.id));
  };

  const triggerFileInput = () => {
    fileInputRef.current?.click();
  };

  // Drag and Drop
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    handleFileUpload(e.dataTransfer.files);
  };

  // Copy URL
  const handleCopyUrl = (url: string) => {
    navigator.clipboard.writeText(url);
    orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "URL copiada para a área de transferência!",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: true, title: 'Sucesso' }
    });
  };

  // Filtering and Searching
  const currentFolders = folders.filter((f) => f.parentId === currentFolderId);
  const currentFiles = files.filter((f) => f.folderId === currentFolderId);

  const filteredFolders = currentFolders.filter((f) =>
    f.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredFiles = currentFiles.filter((f) => {
    const matchesSearch = f.name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesFormat =
      formatFilter === "ALL" ||
      (formatFilter === "OTHER" && !["png", "webp", "jpg", "jpeg", "svg", "pdf"].includes(f.format)) ||
      f.format === formatFilter.toLowerCase() ||
      (formatFilter === "JPG" && (f.format === "jpg" || f.format === "jpeg"));

    return matchesSearch && matchesFormat;
  });

  // Calculate usage of a file
  const getFileUsage = (fileUrl: string) => {
    const usedCollections = collections.filter(
      (c) => c.image === fileUrl || c.banner === fileUrl
    );
    const usedProducts = products.filter(
      (p) => p.image === fileUrl || p.image_hover === fileUrl || p.images?.includes(fileUrl)
    );
    return { collections: usedCollections, products: usedProducts };
  };

  // Icon selector based on extension
  const getFileIcon = (format: string) => {
    const fmt = format.toLowerCase();
    if (["png", "webp", "jpg", "jpeg", "svg"].includes(fmt)) {
      return null; // indicates to show image preview
    }
    if (fmt === "pdf") {
      return <FileText className="text-red-500" size={32} />;
    }
    return <File className="text-[#8E8E93]" size={32} />;
  };

  return (
    <div
      className="space-y-4 animate-in fade-in duration-300 w-full select-none"
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* HEADER SECTION */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
            <UploadCloud size={20} strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <h1 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#1E293B] tracking-[-0.015em] leading-tight">
              Central de Mídia
            </h1>
            <p className="text-[12px] text-[#64748B] mt-0.5">
              Biblioteca de arquivos da vitrine e do painel
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIsNewFolderOpen(true)}
            className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <FolderPlus size={16} /> Nova pasta
          </button>

          <button
            type="button"
            onClick={triggerFileInput}
            className="admin-btn-primary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <UploadCloud size={16} /> Enviar arquivos
          </button>
          <input
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,application/pdf"
            ref={fileInputRef}
            onChange={(e) => {
              handleFileUpload(e.target.files);
              e.target.value = "";
            }}
            className="hidden"
          />
        </div>
      </div>

      {/* TOP CONTROLS: SEARCH, FILTERS, VIEW MODES */}
      <div className="admin-glass-surface rounded-[12px] p-3 grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-center">
        {/* Search */}
        <div className="relative lg:col-span-5">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]" size={16} />
          <input
            type="text"
            placeholder="Pesquisar arquivo pelo nome..."
            className="admin-form-input !pl-9"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        {/* Filters */}
        <div className="lg:col-span-5 flex flex-wrap gap-1.5 items-center">
          {["ALL", "PNG", "WEBP", "JPG", "SVG", "PDF", "OTHER"].map((filter) => (
            <button
              key={filter}
              type="button"
              onClick={() => setFormatFilter(filter)}
              className={`admin-filter-chip admin-btn-compact cursor-pointer ${
                formatFilter === filter ? "admin-filter-chip-active" : ""
              }`}
            >
              {filter === "ALL" ? "Todos" : filter === "OTHER" ? "Outros" : filter}
            </button>
          ))}
        </div>

        {/* Layout Mode */}
        <div className="lg:col-span-2 flex items-center justify-end gap-1.5">
          <div className="admin-view-switch inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className={`admin-view-toggle-btn admin-btn-compact inline-flex items-center justify-center cursor-pointer ${
                viewMode === "grid" ? "admin-view-toggle-btn-active" : ""
              }`}
              title="Visualização em grade"
            >
              <Grid size={16} />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`admin-view-toggle-btn admin-btn-compact inline-flex items-center justify-center cursor-pointer ${
                viewMode === "list" ? "admin-view-toggle-btn-active" : ""
              }`}
              title="Visualização em lista"
            >
              <List size={16} />
            </button>
          </div>
        </div>
      </div>

      {/* UPLOAD QUEUE */}
      <AnimatePresence>
        {uploadQueue.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="admin-glass-surface rounded-[12px] p-3 space-y-2 border-amber-200/80"
          >
            <h4 className="text-[13px] font-semibold text-[#0F2C59] flex items-center gap-1.5">
              <Sparkles size={15} className="text-[#D4AF37]" /> Fila de envios ({uploadQueue.length})
            </h4>
            <div className="space-y-2 max-h-32 overflow-y-auto">
              {uploadQueue.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 bg-slate-50 p-2 rounded-[10px] border border-slate-200/80">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-[13px] font-medium truncate text-[#1E293B]">
                      {item.name}
                    </p>
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 flex-1 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#0F2C59] transition-all duration-300"
                          style={{ width: `${item.progress}%` }}
                        />
                      </div>
                      <span className="text-[12px] font-semibold text-[#64748B] tabular-nums">
                        {item.progress}%
                      </span>
                    </div>
                  </div>
                  <div>
                    {item.status === "completed" ? (
                      <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-[8px] border border-emerald-200/70">
                        Sucesso
                      </span>
                    ) : item.status === "error" ? (
                      <span className="text-[11px] font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-[8px] border border-rose-200/70">
                        Erro
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => cancelQueueUpload(item)}
                        className="p-1 hover:bg-white rounded-[8px] text-[#64748B] hover:text-rose-600 transition-colors cursor-pointer"
                        title="Cancelar envio"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* BREADCRUMBS */}
      <div className="admin-glass-surface rounded-[12px] px-3 py-2 flex flex-wrap items-center gap-1.5 text-[13px] text-[#64748B]">
        {getBreadcrumbs().map((crumb, idx) => (
          <React.Fragment key={crumb.id || "root"}>
            {idx > 0 && <ChevronRight size={14} className="text-[#94A3B8]" />}
            <button
              type="button"
              onClick={() => {
                setCurrentFolderId(crumb.id);
                setSelectedFile(null);
              }}
              className={`hover:text-[#1E293B] transition-colors cursor-pointer ${
                currentFolderId === crumb.id ? "text-[#0F2C59] font-semibold" : "font-medium"
              }`}
            >
              {crumb.name}
            </button>
          </React.Fragment>
        ))}
      </div>

      {/* DRAG-DROP ZONE AND MAIN LIBRARY CONTENT */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 min-h-[300px] flex flex-col justify-between">
        {loading ? (
          <div className="h-44 flex items-center justify-center flex-1">
            <div className="w-7 h-7 border-[3px] border-[#0F2C59] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : filteredFolders.length === 0 && filteredFiles.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center py-10 px-4 flex-1">
            <UploadCloud size={30} className="text-[#94A3B8] mb-2" />
            <h4 className="text-[15px] font-semibold text-[#1E293B]">Arraste arquivos aqui</h4>
            <p className="text-[12px] text-[#64748B] max-w-sm mt-1">
              Selecione pastas acima ou arraste imagens diretamente para esta área para iniciar o upload automático.
            </p>
          </div>
        ) : (
          <div className="space-y-4 flex-1">
            {/* SUBFOLDERS SECTION */}
            {filteredFolders.length > 0 && (
              <div className="space-y-2.5">
                <h2 className="text-[16px] font-semibold text-[#1E293B] whitespace-nowrap">
                  Pastas ({filteredFolders.length})
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
                  {filteredFolders.map((folder) => (
                    <div
                      key={folder.id}
                      className="group relative bg-white border border-slate-200/80 hover:border-slate-300 rounded-[12px] p-3 flex flex-col justify-between items-start gap-2 transition-all"
                    >
                      <div
                        onClick={() => setCurrentFolderId(folder.id)}
                        className="w-full flex flex-col gap-1.5 cursor-pointer"
                      >
                        <Folder className="text-[#D4AF37] group-hover:scale-105 transition-transform" size={24} />
                        <span className="text-[13px] font-medium text-[#1E293B] truncate">
                          {folder.name}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity self-end">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingItem({ type: "folder", item: folder });
                            setRenamingName(folder.name);
                          }}
                          className="p-1 hover:bg-slate-100 rounded-[6px] text-[#64748B] hover:text-[#1E293B] cursor-pointer"
                          title="Renomear"
                        >
                          <Edit3 size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setMovingItem({ type: "folder", item: folder })}
                          className="p-1 hover:bg-slate-100 rounded-[6px] text-[#64748B] hover:text-[#1E293B] cursor-pointer"
                          title="Mover"
                        >
                          <Move size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteItem("folder", folder)}
                          className="p-1 hover:bg-rose-50 rounded-[6px] text-[#64748B] hover:text-rose-600 cursor-pointer"
                          title="Excluir"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* FILES LIBRARY SECTION */}
            {filteredFiles.length > 0 && (
              <div className="space-y-2.5">
                <h2 className="text-[16px] font-semibold text-[#1E293B] whitespace-nowrap">
                  Arquivos ({filteredFiles.length})
                </h2>

                {viewMode === "grid" ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                    {filteredFiles.map((file) => {
                      const icon = getFileIcon(file.format);
                      const isSelected = selectedFile?.id === file.id;

                      return (
                        <div
                          key={file.id}
                          className={`group relative bg-white border rounded-[12px] overflow-hidden transition-all flex flex-col justify-between cursor-pointer ${
                            isSelected
                              ? "border-[#0F2C59] ring-2 ring-[#0F2C59]/15"
                              : "border-slate-200/80 hover:border-slate-300"
                          }`}
                          onClick={() => setSelectedFile(file)}
                        >
                          <div className="relative aspect-square admin-checkerboard-bg border-b border-slate-100 flex items-center justify-center overflow-hidden p-1.5">
                            {icon === null ? (
                              <ImageWithFallback
                                src={file.url}
                                alt={file.name}
                                className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-105"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              icon
                            )}

                            <div className="absolute top-2 left-2 px-1.5 py-0.5 bg-white/95 text-[10px] font-semibold uppercase text-[#1E293B] border border-slate-200/80 rounded-[6px]">
                              {file.format}
                            </div>
                          </div>

                          <div className="p-2.5 space-y-0.5">
                            <p className="text-[13px] font-medium text-[#1E293B] truncate" title={file.name}>
                              {file.name}
                            </p>
                            <p className="text-[11px] text-[#64748B] flex items-center justify-between tabular-nums">
                              <span>{formatBytes(file.size)}</span>
                              <span>{file.dimensions !== "-" ? file.dimensions : ""}</span>
                            </p>
                          </div>

                          <div className="absolute top-2 right-2 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-center gap-0.5 bg-white/95 p-0.5 rounded-[8px] border border-slate-200/80" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => setSelectedFile(file)}
                              className="p-1 hover:bg-slate-100 rounded-[6px] text-[#64748B] hover:text-[#1E293B]"
                              title="Ver detalhes"
                            >
                              <Eye size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingItem({ type: "file", item: file });
                                setRenamingName(file.name);
                              }}
                              className="p-1 hover:bg-slate-100 rounded-[6px] text-[#64748B] hover:text-[#1E293B]"
                              title="Renomear"
                            >
                              <Edit3 size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setMovingItem({ type: "file", item: file })}
                              className="p-1 hover:bg-slate-100 rounded-[6px] text-[#64748B] hover:text-[#1E293B]"
                              title="Mover"
                            >
                              <Move size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDuplicateFile(file)}
                              className="p-1 hover:bg-slate-100 rounded-[6px] text-[#64748B] hover:text-[#1E293B]"
                              title="Duplicar"
                            >
                              <Copy size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyUrl(file.url)}
                              className="p-1 hover:bg-slate-100 rounded-[6px] text-[#64748B] hover:text-[#1E293B]"
                              title="Copiar link"
                            >
                              <ExternalLink size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteItem("file", file)}
                              className="p-1 hover:bg-rose-50 rounded-[6px] text-[#64748B] hover:text-rose-600"
                              title="Excluir"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="border border-slate-200/80 rounded-[12px] overflow-hidden bg-white divide-y divide-slate-100">
                    {filteredFiles.map((file) => {
                      const icon = getFileIcon(file.format);
                      const isSelected = selectedFile?.id === file.id;

                      return (
                        <div
                          key={file.id}
                          onClick={() => setSelectedFile(file)}
                          className={`flex items-center justify-between p-3 hover:bg-slate-50/70 transition-colors cursor-pointer gap-3 ${
                            isSelected ? "bg-slate-50" : ""
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <div className="w-10 h-10 rounded-[8px] admin-checkerboard-bg border border-slate-200/80 overflow-hidden shrink-0 flex items-center justify-center p-0.5">
                              {icon === null ? (
                                <ImageWithFallback
                                  src={file.url}
                                  alt={file.name}
                                  className="w-full h-full object-contain"
                                  referrerPolicy="no-referrer"
                                />
                              ) : (
                                <div className="scale-75">{icon}</div>
                              )}
                            </div>

                            <div className="min-w-0 flex-1">
                              <p className="text-[13px] font-medium text-[#1E293B] truncate">
                                {file.name}
                              </p>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#64748B] mt-0.5 tabular-nums">
                                <span className="bg-slate-100 px-1.5 py-0.5 rounded uppercase font-semibold text-[#1E293B]">
                                  {file.format}
                                </span>
                                <span>{formatBytes(file.size)}</span>
                                {file.dimensions !== "-" && <span>{file.dimensions}</span>}
                                <span>{formatDate(file.createdAt)}</span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => handleCopyUrl(file.url)}
                              className="admin-btn-secondary w-8 h-8 rounded-[8px] text-[#64748B] hover:text-[#1E293B] inline-flex items-center justify-center cursor-pointer"
                              title="Copiar URL"
                            >
                              <ExternalLink size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingItem({ type: "file", item: file });
                                setRenamingName(file.name);
                              }}
                              className="admin-btn-secondary w-8 h-8 rounded-[8px] text-[#64748B] hover:text-[#1E293B] inline-flex items-center justify-center cursor-pointer"
                              title="Renomear"
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteItem("file", file)}
                              className="w-8 h-8 bg-rose-50 border border-rose-200/70 rounded-[8px] text-rose-600 hover:bg-rose-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                              title="Excluir"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* DETALHES SIDEBAR PANEL */}
      <AnimatePresence>
        {selectedFile && (
          <div className="admin-drawer-root admin-drawer-backdrop fixed inset-0 z-[150] flex justify-end" onClick={() => setSelectedFile(null)}>
            <motion.div
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 30, stiffness: 300 }}
              onClick={(e) => e.stopPropagation()}
              className="admin-drawer-panel admin-glow-side-medium w-full lg:max-w-md h-[100dvh] overflow-y-auto flex flex-col"
            >
              <div className="admin-drawer-header px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="admin-icon-orb w-8 h-8 rounded-[8px] text-[#D4AF37] flex items-center justify-center">
                    <Eye size={15} />
                  </div>
                  <div>
                    <h4 className="text-[14px] font-semibold admin-heading-color">
                      Detalhes do arquivo
                    </h4>
                    <p className="text-[11px] admin-text-muted">
                      Uso e especificações
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedFile(null)}
                  className="admin-btn-secondary w-[38px] h-[38px] rounded-[10px] inline-flex items-center justify-center text-[#64748B] cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-4 space-y-4 flex-1">
                <div className="aspect-square admin-checkerboard-bg rounded-[12px] border border-slate-200/80 overflow-hidden flex items-center justify-center p-3">
                  {getFileIcon(selectedFile.format) === null ? (
                    <ImageWithFallback
                      src={selectedFile.url}
                      alt={selectedFile.name}
                      className="max-w-full max-h-full object-contain rounded-[8px]"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="scale-125">{getFileIcon(selectedFile.format)}</div>
                  )}
                </div>

                <div className="space-y-2.5">
                  <h4 className="text-[14px] font-semibold text-[#1E293B] border-b border-slate-100 pb-1.5">
                    Metadados técnicos
                  </h4>

                  <div className="grid grid-cols-2 gap-2.5 text-[12px]">
                    <div>
                      <span className="text-[#64748B] block">Nome</span>
                      <span className="font-semibold text-[#1E293B] break-all">{selectedFile.name}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">Formato</span>
                      <span className="font-semibold text-[#1E293B] uppercase">{selectedFile.format}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">Tamanho</span>
                      <span className="font-semibold text-[#1E293B]">{formatBytes(selectedFile.size)}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">Dimensões</span>
                      <span className="font-semibold text-[#1E293B]">{selectedFile.dimensions}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">Data de envio</span>
                      <span className="font-semibold text-[#1E293B]">{formatDate(selectedFile.createdAt)}</span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">Origem</span>
                      <span className="font-semibold text-[#1E293B]">{selectedFile.origin}</span>
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <h4 className="text-[14px] font-semibold text-[#1E293B] border-b border-slate-100 pb-1.5">
                    Onde está sendo utilizado
                  </h4>

                  {(() => {
                    const usage = getFileUsage(selectedFile.url);
                    const noUsage = usage.collections.length === 0 && usage.products.length === 0;

                    if (noUsage) {
                      return (
                        <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-[10px] flex items-center gap-2 text-[12px] text-[#64748B]">
                          <AlertCircle size={15} />
                          <span>Não está vinculado a nenhuma coleção ou produto.</span>
                        </div>
                      );
                    }

                    return (
                      <div className="space-y-3">
                        {usage.collections.length > 0 && (
                          <div className="space-y-1.5">
                            <span className="text-[12px] font-medium text-[#64748B] block">Coleções</span>
                            {usage.collections.map((col) => (
                              <div key={col.id} className="p-2 bg-slate-50 border border-slate-200/80 rounded-[10px] flex items-center gap-2">
                                <Folder size={14} className="text-[#D4AF37]" />
                                <span className="text-[13px] font-medium text-[#1E293B]">{col.name}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {usage.products.length > 0 && (
                          <div className="space-y-1.5">
                            <span className="text-[12px] font-medium text-[#64748B] block">Produtos</span>
                            <div className="space-y-1.5 max-h-40 overflow-y-auto">
                              {usage.products.map((prod) => (
                                <div key={prod.id} className="p-2 bg-slate-50 border border-slate-200/80 rounded-[10px] flex items-center gap-2.5">
                                  <div className="w-7 h-7 rounded-[6px] bg-white overflow-hidden border border-slate-200/80 shrink-0">
                                    <img src={prod.image} alt={prod.product_name} className="w-full h-full object-cover" />
                                  </div>
                                  <span className="text-[13px] font-medium text-[#1E293B] truncate">{prod.product_name}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                <div className="pt-2 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyUrl(selectedFile.url)}
                    className="admin-btn-secondary w-full h-[38px] rounded-[10px] text-[13px] font-medium flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Copy size={16} /> Copiar URL do arquivo
                  </button>

                  <a
                    href={selectedFile.url}
                    target="_blank"
                    rel="noreferrer"
                    className="admin-btn-primary w-full h-[38px] rounded-[10px] text-[13px] font-medium flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ExternalLink size={16} /> Abrir em nova guia
                  </a>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* NEW FOLDER MODAL */}
      <AnimatePresence>
        {isNewFolderOpen && (
          <div className="fixed inset-0 bg-slate-950/35 backdrop-blur-xs z-[130] flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="admin-glass-surface rounded-[12px] p-4 w-full max-w-sm space-y-3"
            >
              <h3 className="text-[16px] font-semibold text-[#1E293B] flex items-center gap-2">
                <FolderPlus size={16} className="text-[#0F2C59]" /> Nova pasta
              </h3>

              <form onSubmit={handleCreateFolder} className="space-y-3">
                <div>
                  <label className="admin-form-label">Nome da pasta</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: Primavera, Banners Principais"
                    className="admin-form-input"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setIsNewFolderOpen(false);
                      setNewFolderName("");
                    }}
                    className="admin-btn-secondary h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="admin-btn-primary h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
                  >
                    Criar pasta
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* RENAME MODAL */}
      <AnimatePresence>
        {renamingItem && (
          <div className="fixed inset-0 bg-slate-950/35 backdrop-blur-xs z-[130] flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="admin-glass-surface rounded-[12px] p-4 w-full max-w-sm space-y-3"
            >
              <h3 className="text-[16px] font-semibold text-[#1E293B]">
                Renomear {renamingItem.type === "folder" ? "pasta" : "arquivo"}
              </h3>

              <form onSubmit={handleRename} className="space-y-3">
                <div>
                  <label className="admin-form-label">Novo nome</label>
                  <input
                    type="text"
                    required
                    className="admin-form-input"
                    value={renamingName}
                    onChange={(e) => setRenamingName(e.target.value)}
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setRenamingItem(null)}
                    className="admin-btn-secondary h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="admin-btn-primary h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
                  >
                    Renomear
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MOVE MODAL */}
      <AnimatePresence>
        {movingItem && (
          <div className="fixed inset-0 bg-slate-950/35 backdrop-blur-xs z-[130] flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="admin-glass-surface rounded-[12px] p-4 w-full max-w-md space-y-3"
            >
              <div>
                <h3 className="text-[16px] font-semibold text-[#1E293B] flex items-center gap-2">
                  <Move size={16} className="text-[#0F2C59]" /> Mover item
                </h3>
                <p className="text-[12px] text-[#64748B] mt-0.5">
                  Mover "{movingItem.item.name}" para outro diretório
                </p>
              </div>

              <div className="border border-slate-200/80 rounded-[10px] max-h-60 overflow-y-auto divide-y divide-slate-100 bg-white">
                <div
                  onClick={() => handleMove(null)}
                  className="p-2.5 flex items-center justify-between cursor-pointer hover:bg-slate-50 transition-colors"
                >
                  <span className="text-[13px] font-medium text-[#1E293B] flex items-center gap-2">
                    <Folder size={14} className="text-[#D4AF37]" /> Diretório raiz
                  </span>
                  <ArrowRight size={14} className="text-[#64748B]" />
                </div>

                {folders
                  .filter((f) => f.id !== movingItem.item.id)
                  .map((folder) => (
                    <div
                      key={folder.id}
                      onClick={() => handleMove(folder.id)}
                      className="p-2.5 flex items-center justify-between cursor-pointer hover:bg-slate-50 transition-colors"
                    >
                      <span className="text-[13px] font-medium text-[#1E293B] flex items-center gap-2">
                        <Folder size={14} className="text-[#D4AF37]" /> {folder.name}
                      </span>
                      <ArrowRight size={14} className="text-[#64748B]" />
                    </div>
                  ))}
              </div>

              <div className="flex items-center justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setMovingItem(null)}
                  className="admin-btn-secondary h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
});
