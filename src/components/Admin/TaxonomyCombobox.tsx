import React, { useState, useRef, useEffect, useMemo } from "react";
import { Plus, Search, ChevronDown, Check, X, Loader2 } from "lucide-react";
import { normalizeTaxonomyName } from "../../utils/productTaxonomy";

export interface TaxonomyOption {
  id: string;
  name: string;
  active?: boolean;
}

interface TaxonomyComboboxProps {
  id: string;
  label: string;
  required?: boolean;
  options: TaxonomyOption[];
  selectedId: string | null;
  selectedName: string;
  placeholder: string;
  disabled?: boolean;
  disabledHint?: string;
  error?: string;
  createPlaceholder?: string;
  createButtonTitle?: string;
  onSelect: (option: TaxonomyOption | null) => void;
  onCreate: (name: string) => Promise<TaxonomyOption>;
}

export const TaxonomyCombobox: React.FC<TaxonomyComboboxProps> = ({
  id,
  label,
  required = false,
  options,
  selectedId,
  selectedName,
  placeholder,
  disabled = false,
  disabledHint,
  error,
  createPlaceholder = "Nome da nova opção...",
  createButtonTitle = "Criar nova opção",
  onSelect,
  onCreate,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const createInputRef = useRef<HTMLInputElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [isCreatingMode, setIsCreatingMode] = useState(false);
  const [newOptionName, setNewOptionName] = useState("");
  const [isSavingNew, setIsSavingNew] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
        setIsCreatingMode(false);
        setCreateError(null);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  useEffect(() => {
    if (isOpen && !isCreatingMode) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [isOpen, isCreatingMode]);

  useEffect(() => {
    if (isCreatingMode) {
      requestAnimationFrame(() => createInputRef.current?.focus());
    }
  }, [isCreatingMode]);

  const filteredOptions = useMemo(() => {
    const q = normalizeTaxonomyName(searchTerm);
    if (!q) return options;
    return options.filter((opt) => normalizeTaxonomyName(opt.name).includes(q));
  }, [options, searchTerm]);

  const exactMatchExists = useMemo(() => {
    const q = normalizeTaxonomyName(searchTerm);
    if (!q) return false;
    return options.some((opt) => normalizeTaxonomyName(opt.name) === q);
  }, [options, searchTerm]);

  const handleOpenCreate = (prefill = "") => {
    if (disabled) return;
    setCreateError(null);
    setNewOptionName(prefill);
    setIsCreatingMode(true);
    setIsOpen(true);
  };

  const handleConfirmCreate = async () => {
    const trimmed = newOptionName.trim();
    if (!trimmed) {
      setCreateError("Informe o nome para cadastrar.");
      return;
    }
    setIsSavingNew(true);
    setCreateError(null);
    try {
      const created = await onCreate(trimmed);
      onSelect(created);
      setNewOptionName("");
      setSearchTerm("");
      setIsCreatingMode(false);
      setIsOpen(false);
    } catch (err: any) {
      setCreateError(err?.message || "Não foi possível salvar a nova opção.");
    } finally {
      setIsSavingNew(false);
    }
  };

  const displayValue = selectedName || "";

  return (
    <div ref={containerRef} className="relative w-full">
      <label htmlFor={id} className="admin-form-label">
        {label} {required && <span className="text-rose-500">*</span>}
      </label>

      <div className="flex items-center gap-1.5">
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-expanded={isOpen}
          aria-invalid={Boolean(error)}
          onClick={() => {
            if (disabled) return;
            setCreateError(null);
            setIsCreatingMode(false);
            setIsOpen((prev) => !prev);
          }}
          className={`admin-form-input flex-1 text-left flex items-center justify-between gap-2 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed ${
            error ? "admin-form-input-error" : ""
          }`}
        >
          <span
            className={`truncate ${
              displayValue ? "text-[#1E293B]" : "text-[#94A3B8]"
            }`}
          >
            {displayValue || (disabled && disabledHint ? disabledHint : placeholder)}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {displayValue && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                aria-label={`Limpar ${label}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(null);
                }}
                className="p-0.5 rounded-md text-[#94A3B8] hover:text-[#1E293B] hover:bg-slate-100 transition-colors"
              >
                <X size={14} />
              </span>
            )}
            <ChevronDown
              size={16}
              strokeWidth={1.75}
              className={`text-[#64748B] transition-transform ${
                isOpen ? "rotate-180" : ""
              }`}
            />
          </span>
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => handleOpenCreate(searchTerm.trim())}
          title={createButtonTitle}
          aria-label={createButtonTitle}
          className="h-[42px] w-[42px] shrink-0 rounded-[12px] border border-pink-200/80 bg-pink-50/70 hover:bg-pink-100/80 text-[#DB2777] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <Plus size={17} strokeWidth={2} />
        </button>
      </div>

      {error && <p className="text-[12px] text-rose-600 mt-1">{error}</p>}

      {isOpen && !disabled && (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-[14px] border border-slate-200/90 bg-white/98 backdrop-blur-xl shadow-[0_14px_34px_rgba(15,23,42,0.12)] overflow-hidden">
          {isCreatingMode ? (
            <div className="p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-[#1E293B]">
                  {createButtonTitle}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setIsCreatingMode(false);
                    setCreateError(null);
                  }}
                  className="text-[12px] text-[#64748B] hover:text-[#1E293B] cursor-pointer"
                >
                  Voltar
                </button>
              </div>

              <input
                ref={createInputRef}
                type="text"
                maxLength={80}
                value={newOptionName}
                onChange={(e) => {
                  setCreateError(null);
                  setNewOptionName(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleConfirmCreate();
                  } else if (e.key === "Escape") {
                    setIsCreatingMode(false);
                    setCreateError(null);
                  }
                }}
                placeholder={createPlaceholder}
                className="w-full h-[38px] px-3 rounded-[10px] border border-slate-200 text-[14px] text-[#1E293B] placeholder:text-[#94A3B8] outline-none focus:border-pink-400"
              />

              {createError && (
                <p className="text-[12px] text-rose-600 leading-snug">{createError}</p>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsCreatingMode(false);
                    setCreateError(null);
                  }}
                  disabled={isSavingNew}
                  className="h-[34px] px-3 rounded-[10px] border border-slate-200 text-[12.5px] font-medium text-[#475569] hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleConfirmCreate}
                  disabled={isSavingNew || !newOptionName.trim()}
                  className="h-[34px] px-3.5 rounded-[10px] bg-pink-600 hover:bg-pink-700 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSavingNew ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Salvando...</span>
                    </>
                  ) : (
                    <>
                      <Check size={14} />
                      <span>Salvar e selecionar</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="p-2 border-b border-slate-100">
                <div className="relative">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8]"
                  />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={`Pesquisar ${label.toLowerCase()}...`}
                    className="w-full h-[34px] pl-8 pr-3 rounded-[9px] bg-slate-50/90 border border-slate-200/80 text-[13px] text-[#1E293B] placeholder:text-[#94A3B8] outline-none focus:bg-white focus:border-pink-300"
                  />
                </div>
              </div>

              <div className="max-h-56 overflow-y-auto py-1">
                {filteredOptions.length > 0 ? (
                  filteredOptions.map((opt) => {
                    const isSelected = selectedId === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          onSelect(opt);
                          setSearchTerm("");
                          setIsOpen(false);
                        }}
                        className={`w-full px-3 py-2 text-left text-[13.5px] flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-pink-50/80 text-[#BE185D] font-medium"
                            : "text-[#1E293B] hover:bg-slate-50"
                        }`}
                      >
                        <span className="truncate flex items-center gap-2">
                          <span>{opt.name}</span>
                          {opt.active === false && (
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                              Inativa
                            </span>
                          )}
                        </span>
                        {isSelected && <Check size={14} className="shrink-0 text-[#DB2777]" />}
                      </button>
                    );
                  })
                ) : (
                  <p className="px-3 py-3 text-[12.5px] text-[#64748B] text-center">
                    Nenhuma opção encontrada.
                  </p>
                )}
              </div>

              <div className="p-2 border-t border-slate-100 bg-slate-50/60">
                <button
                  type="button"
                  onClick={() => handleOpenCreate(exactMatchExists ? "" : searchTerm.trim())}
                  className="w-full h-[34px] px-3 rounded-[9px] bg-white hover:bg-pink-50 border border-pink-200/70 text-[#BE185D] text-[12.5px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Plus size={14} />
                  <span>
                    {searchTerm.trim() && !exactMatchExists
                      ? `Criar "${searchTerm.trim()}"`
                      : createButtonTitle}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
