import React from "react";
import { ChevronRight, Layers } from "lucide-react";
import type { StoreCategoryNode } from "../../utils/productTaxonomy";

interface CatalogHierarchyNavProps {
  tree: StoreCategoryNode[];
  selectedCategoryKey: string | null;
  selectedSubcategoryId: string | null;
  selectedProductTypeId: string | null;
  totalAvailableProducts: number;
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
  onSelectCategory,
  onSelectSubcategory,
  onSelectProductType,
}) => {
  if (!tree || tree.length === 0) return null;

  const activeCategory = selectedCategoryKey
    ? tree.find((c) => c.key === selectedCategoryKey) || null
    : null;
  const activeSubcategories = activeCategory?.subcategories || [];
  const activeSubcategory = selectedSubcategoryId
    ? activeSubcategories.find((s) => s.id === selectedSubcategoryId) || null
    : null;
  const activeTypes = activeSubcategory?.types || [];

  return (
    <div
      className="category-pill-container w-full mb-3 space-y-2 py-2.5 px-2.5 sm:px-3.5 rounded-2xl bg-white/80 border border-[#D4AF37]/25 shadow-[0_4px_16px_rgba(15,44,89,0.03)]"
      aria-label="Navegação por categoria, subcategoria e tipo"
    >
      {/* Level 1: Categorias */}
      <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-0.5">
        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-[#A88334] shrink-0 pr-1">
          <Layers size={12} />
          <span>Categorias</span>
        </span>

        <button
          type="button"
          onClick={() => onSelectCategory(null)}
          className={`px-3 py-1.5 rounded-full text-[11px] font-semibold tracking-wide whitespace-nowrap transition-all cursor-pointer shrink-0 border ${
            !selectedCategoryKey
              ? "bg-[#0F2C59] text-[#FAF8F5] border-[#0F2C59] shadow-xs"
              : "bg-[#FAF8F5] text-[#1B2537] border-[#D4AF37]/30 hover:border-[#D4AF37] hover:text-[#0F2C59]"
          }`}
        >
          Todos ({totalAvailableProducts})
        </button>

        {tree.map((cat) => {
          const isSelected = selectedCategoryKey === cat.key;
          return (
            <button
              key={cat.key}
              type="button"
              onClick={() => onSelectCategory(isSelected ? null : cat.key)}
              className={`px-3 py-1.5 rounded-full text-[11px] font-semibold tracking-wide whitespace-nowrap transition-all cursor-pointer shrink-0 border ${
                isSelected
                  ? "bg-[#0F2C59] text-[#FAF8F5] border-[#0F2C59] shadow-xs"
                  : "bg-[#FAF8F5] text-[#1B2537] border-[#D4AF37]/30 hover:border-[#D4AF37] hover:text-[#0F2C59]"
              }`}
            >
              {cat.name}{" "}
              <span className={isSelected ? "text-[#D4AF37]" : "text-[#1B2537]/50"}>
                ({cat.productCount})
              </span>
            </button>
          );
        })}
      </div>

      {/* Level 2: Subcategorias */}
      {activeCategory && activeSubcategories.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pt-1.5 border-t border-[#D4AF37]/15">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#0F2C59]/70 shrink-0 pr-1">
            <ChevronRight size={12} className="text-[#D4AF37]" />
            <span>Subcategoria</span>
          </span>

          <button
            type="button"
            onClick={() => onSelectSubcategory(null)}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-all cursor-pointer shrink-0 border ${
              !selectedSubcategoryId
                ? "bg-[#D4AF37]/20 text-[#0F2C59] border-[#D4AF37] font-semibold"
                : "bg-white text-[#1B2537]/80 border-[#E8E2D5] hover:border-[#D4AF37]/60"
            }`}
          >
            Todas ({activeCategory.productCount})
          </button>

          {activeSubcategories.map((sub) => {
            const isSelected = selectedSubcategoryId === sub.id;
            return (
              <button
                key={sub.id}
                type="button"
                onClick={() => onSelectSubcategory(isSelected ? null : sub.id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-all cursor-pointer shrink-0 border ${
                  isSelected
                    ? "bg-[#D4AF37]/20 text-[#0F2C59] border-[#D4AF37] font-semibold"
                    : "bg-white text-[#1B2537]/80 border-[#E8E2D5] hover:border-[#D4AF37]/60"
                }`}
              >
                {sub.name}{" "}
                <span className="text-[#1B2537]/50">({sub.productCount})</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Level 3: Tipos */}
      {activeSubcategory && activeTypes.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pt-1.5 border-t border-[#D4AF37]/15">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#0F2C59]/70 shrink-0 pr-1">
            <ChevronRight size={12} className="text-[#D4AF37]" />
            <span>Tipo</span>
          </span>

          <button
            type="button"
            onClick={() => onSelectProductType(null)}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-all cursor-pointer shrink-0 border ${
              !selectedProductTypeId
                ? "bg-[#0F2C59]/10 text-[#0F2C59] border-[#0F2C59]/40 font-semibold"
                : "bg-white text-[#1B2537]/80 border-[#E8E2D5] hover:border-[#0F2C59]/35"
            }`}
          >
            Todos ({activeSubcategory.productCount})
          </button>

          {activeTypes.map((typ) => {
            const isSelected = selectedProductTypeId === typ.id;
            return (
              <button
                key={typ.id}
                type="button"
                onClick={() => onSelectProductType(isSelected ? null : typ.id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition-all cursor-pointer shrink-0 border ${
                  isSelected
                    ? "bg-[#0F2C59]/10 text-[#0F2C59] border-[#0F2C59]/40 font-semibold"
                    : "bg-white text-[#1B2537]/80 border-[#E8E2D5] hover:border-[#0F2C59]/35"
                }`}
              >
                {typ.name}{" "}
                <span className="text-[#1B2537]/50">({typ.productCount})</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
