import React from 'react';
import { ChevronDown, X } from 'lucide-react';

interface CatalogInfoBarProps {
  selectedCategory: string | null;
  selectedSubcategory?: string | null;
  selectedProductType?: string | null;
  sortBy: string;
  onSortChange: (value: string) => void;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
  searchQuery?: string;
  totalResults?: number;
  onClearSearch?: () => void;
}

export const CatalogInfoBar: React.FC<CatalogInfoBarProps> = ({
  selectedCategory,
  selectedSubcategory = null,
  selectedProductType = null,
  sortBy,
  onSortChange,
  hasActiveFilters,
  onClearFilters,
  searchQuery = "",
  totalResults = 0,
  onClearSearch
}) => {
  const breadcrumbParts = [selectedCategory, selectedSubcategory, selectedProductType].filter(
    Boolean
  ) as string[];

  return (
    <div className="catalog-info-bar mb-3 py-2 border-b border-[#E2D8C7] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      {/* Left side: Breadcrumb, Heading & compact count */}
      <div className="flex flex-col gap-0.5 min-w-0">
        {selectedCategory ? (
          <h2 className="whitespace-nowrap overflow-hidden text-ellipsis text-[clamp(1.35rem,3vw,2.1rem)] font-mea-culpa text-[#0F2C59] leading-[1.35]">
            {selectedProductType || selectedSubcategory || selectedCategory}
          </h2>
        ) : (
          <h2 className="whitespace-nowrap overflow-visible text-[clamp(1.35rem,3vw,2.1rem)] font-mea-culpa text-[#0F2C59] leading-[1.35]">
            Catálogo Completo
          </h2>
        )}

        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-poppins text-[#1B2537]/65">
          {breadcrumbParts.length > 1 && (
            <>
              <span className="text-[#A88334] font-medium">
                {breadcrumbParts.join(" › ")}
              </span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span className="tabular-nums">
            {totalResults} {totalResults === 1 ? "produto" : "produtos"}
          </span>
          {searchQuery && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-[#0F2C59]">
                Busca: &ldquo;{searchQuery}&rdquo;
                {onClearSearch && (
                  <button
                    type="button"
                    onClick={onClearSearch}
                    className="text-[#1B2537]/50 hover:text-[#0F2C59] cursor-pointer"
                    title="Limpar busca"
                    aria-label="Limpar busca"
                  >
                    <X size={12} />
                  </button>
                )}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Right side: Sort select & Clear action */}
      <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
        <div className="relative flex items-center bg-white border border-[#DFD5C5] hover:border-[#0F2C59]/40 rounded-xl h-9 px-3 transition-colors">
          <select
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value)}
            aria-label="Ordenar produtos"
            className="appearance-none text-xs font-poppins font-medium bg-transparent border-none focus:ring-0 cursor-pointer text-[#0F2C59] pr-5 outline-none"
          >
            <option value="latest">Mais recentes</option>
            <option value="bestselling">Mais vendidos</option>
            <option value="price_asc">Menor preço</option>
            <option value="price_desc">Maior preço</option>
            <option value="alphabetical">A–Z</option>
          </select>
          <ChevronDown size={13} className="absolute right-2.5 text-[#0F2C59]/60 pointer-events-none" />
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onClearFilters}
            className="inline-flex items-center gap-1 h-9 px-3 text-xs font-poppins font-medium text-[#0F2C59] bg-[#FAF8F5] hover:bg-[#F3ECDF] border border-[#D4AF37]/50 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
          >
            <X size={12} />
            <span>Limpar</span>
          </button>
        )}
      </div>
    </div>
  );
};
