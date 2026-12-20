import React, { useState, useRef, useEffect } from "react";
import { ChevronRight, Search, X } from "lucide-react";
import type { StoreCategoryNode } from "../../utils/productTaxonomy";

interface CatalogSearchSuggestion {
  label: string;
  type: "product" | "category";
}

interface CatalogHierarchyNavProps {
  tree: StoreCategoryNode[];
  selectedCategoryKey: string | null;
  selectedSubcategoryId: string | null;
  selectedProductTypeId: string | null;
  totalAvailableProducts: number;
  searchQuery: string;
  suggestions?: CatalogSearchSuggestion[];
  onSearchChange: (value: string) => void;
  onSelectCategory: (categoryKey: string | null) => void;
  onSelectSubcategory: (subcategoryId: string | null) => void;
  onSelectProductType: (productTypeId: string | null) => void;
}

export const CatalogHierarchyNav: React.FC<CatalogHierarchyNavProps> = ({
  tree,
  selectedCategoryKey,
  selectedSubcategoryId,
  selectedProductTypeId,
  totalAvailableProducts,
  searchQuery,
  suggestions = [],
  onSearchChange,
  onSelectCategory,
  onSelectSubcategory,
  onSelectProductType,
}) => {
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        searchWrapRef.current &&
        !searchWrapRef.current.contains(event.target as Node)
      ) {
        setIsSearchFocused(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const activeCategory = selectedCategoryKey
    ? tree.find((c) => c.key === selectedCategoryKey) || null
    : null;
  const activeSubcategories = activeCategory?.subcategories || [];
  const activeSubcategory = selectedSubcategoryId
    ? activeSubcategories.find((s) => s.id === selectedSubcategoryId) || null
    : null;
  const activeTypes = activeSubcategory?.types || [];

  const showSuggestions =
    isSearchFocused && searchQuery.trim().length > 0 && suggestions.length > 0;

  return (
    <div
      className="category-pill-container w-full mb-3 space-y-2.5 py-2.5 px-2.5 sm:px-3.5 rounded-2xl bg-white/90 border border-[#E2D8C7]"
      aria-label="Pesquisa e navegação por categoria, subcategoria e tipo"
    >
      {/* Top row: Compact search + Level 1 Categories */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
        {/* Search by name / classification */}
        <div ref={searchWrapRef} className="relative w-full lg:w-[270px] shrink-0">
          <div className="flex items-center gap-2 bg-[#FAF8F5] border border-[#DFD5C5] focus-within:border-[#0F2C59] focus-within:bg-white rounded-xl px-3 h-9 transition-colors">
            <Search size={14} className="text-[#A88334] shrink-0" />
            <input
              type="search"
              value={searchQuery}
              onFocus={() => setIsSearchFocused(true)}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Buscar produto por nome..."
              aria-label="Buscar produto por nome"
              className="w-full bg-transparent text-xs font-poppins text-[#1B2537] placeholder:text-[#1B2537]/45 outline-none border-none p-0"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                aria-label="Limpar busca"
                className="text-[#1B2537]/45 hover:text-[#0F2C59] transition-colors cursor-pointer shrink-0"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {showSuggestions && (
            <div
              role="listbox"
              aria-label="Sugestões de busca"
              className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-[#E2D8C7] rounded-xl shadow-lg py-1 overflow-hidden"
            >
              {suggestions.map((sug, idx) => (
                <button
                  key={`${sug.type}-${sug.label}-${idx}`}
                  type="button"
                  role="option"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onSearchChange(sug.label);
                    setIsSearchFocused(false);
                  }}
                  className="w-full px-3 py-2 text-left text-xs font-poppins hover:bg-[#FAF8F5] flex items-center justify-between gap-2 text-[#1B2537] transition-colors cursor-pointer"
                >
                  <span className="truncate">{sug.label}</span>
                  <span className="text-[10px] text-[#A88334] shrink-0">
                    {sug.type === "product" ? "Produto" : "Categoria"}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Level 1: Categorias */}
        {tree.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => onSelectCategory(null)}
              className={`px-3 h-9 rounded-xl text-xs font-poppins font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0 border ${
                !selectedCategoryKey
                  ? "bg-[#0F2C59] text-[#FAF8F5] border-[#0F2C59]"
                  : "bg-[#FAF8F5] text-[#1B2537] border-[#E2D8C7] hover:border-[#0F2C59]/40 hover:text-[#0F2C59]"
              }`}
            >
              Todos{" "}
              <span
                className={`ml-1 tabular-nums text-[11px] ${
                  !selectedCategoryKey ? "text-[#D4AF37]" : "text-[#1B2537]/50"
                }`}
              >
                {totalAvailableProducts}
              </span>
            </button>

            {tree.map((cat) => {
              const isSelected = selectedCategoryKey === cat.key;
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => onSelectCategory(isSelected ? null : cat.key)}
                  className={`px-3 h-9 rounded-xl text-xs font-poppins font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0 border ${
                    isSelected
                      ? "bg-[#0F2C59] text-[#FAF8F5] border-[#0F2C59]"
                      : "bg-[#FAF8F5] text-[#1B2537] border-[#E2D8C7] hover:border-[#0F2C59]/40 hover:text-[#0F2C59]"
                  }`}
                >
                  {cat.name}{" "}
                  <span
                    className={`ml-1 tabular-nums text-[11px] ${
                      isSelected ? "text-[#D4AF37]" : "text-[#1B2537]/50"
                    }`}
                  >
                    {cat.productCount}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Level 2: Subcategorias */}
      {activeCategory && activeSubcategories.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pt-2 border-t border-[#E8E2D5]/80">
          <span className="inline-flex items-center gap-1 text-[11px] font-poppins font-medium text-[#A88334] shrink-0 pr-1">
            <ChevronRight size={13} className="text-[#D4AF37]" />
            <span>Subcategoria</span>
          </span>

          <button
            type="button"
            onClick={() => onSelectSubcategory(null)}
            className={`px-2.5 h-8 rounded-lg text-[11.5px] font-poppins whitespace-nowrap transition-colors cursor-pointer shrink-0 border ${
              !selectedSubcategoryId
                ? "bg-[#F3ECDF] text-[#0F2C59] border-[#D4AF37] font-semibold"
                : "bg-white text-[#1B2537]/80 border-[#E8E2D5] hover:border-[#D4AF37]/70"
            }`}
          >
            Todas{" "}
            <span className="ml-1 tabular-nums text-[#1B2537]/50">
              {activeCategory.productCount}
            </span>
          </button>

          {activeSubcategories.map((sub) => {
            const isSelected = selectedSubcategoryId === sub.id;
            return (
              <button
                key={sub.id}
                type="button"
                onClick={() => onSelectSubcategory(isSelected ? null : sub.id)}
                className={`px-2.5 h-8 rounded-lg text-[11.5px] font-poppins whitespace-nowrap transition-colors cursor-pointer shrink-0 border ${
                  isSelected
                    ? "bg-[#F3ECDF] text-[#0F2C59] border-[#D4AF37] font-semibold"
                    : "bg-white text-[#1B2537]/80 border-[#E8E2D5] hover:border-[#D4AF37]/70"
                }`}
              >
                {sub.name}{" "}
                <span className="ml-1 tabular-nums text-[#1B2537]/50">
                  {sub.productCount}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Level 3: Tipos */}
      {activeSubcategory && activeTypes.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pt-2 border-t border-[#E8E2D5]/80">
          <span className="inline-flex items-center gap-1 text-[11px] font-poppins font-medium text-[#0F2C59]/70 shrink-0 pr-1">
            <ChevronRight size={13} className="text-[#D4AF37]" />
            <span>Tipo</span>
          </span>

          <button
            type="button"
            onClick={() => onSelectProductType(null)}
            className={`px-2.5 h-8 rounded-lg text-[11.5px] font-poppins whitespace-nowrap transition-colors cursor-pointer shrink-0 border ${
              !selectedProductTypeId
                ? "bg-[#0F2C59]/10 text-[#0F2C59] border-[#0F2C59]/45 font-semibold"
                : "bg-white text-[#1B2537]/80 border-[#E8E2D5] hover:border-[#0F2C59]/35"
            }`}
          >
            Todos{" "}
            <span className="ml-1 tabular-nums text-[#1B2537]/50">
              {activeSubcategory.productCount}
            </span>
          </button>

          {activeTypes.map((typ) => {
            const isSelected = selectedProductTypeId === typ.id;
            return (
              <button
                key={typ.id}
                type="button"
                onClick={() => onSelectProductType(isSelected ? null : typ.id)}
                className={`px-2.5 h-8 rounded-lg text-[11.5px] font-poppins whitespace-nowrap transition-colors cursor-pointer shrink-0 border ${
                  isSelected
                    ? "bg-[#0F2C59]/10 text-[#0F2C59] border-[#0F2C59]/45 font-semibold"
                    : "bg-white text-[#1B2537]/80 border-[#E8E2D5] hover:border-[#0F2C59]/35"
                }`}
              >
                {typ.name}{" "}
                <span className="ml-1 tabular-nums text-[#1B2537]/50">
                  {typ.productCount}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
