import type {
  Product,
  ProductCategory,
  ProductSubcategory,
  ProductType,
  ProductTaxonomy,
} from "@lapallyra/contracts";
import { asArray, asString } from "./safeData";

export const EMPTY_PRODUCT_TAXONOMY: ProductTaxonomy = {
  categories: [],
  subcategories: [],
  types: [],
};

export const MAX_TAXONOMY_NAME_LENGTH = 80;

/**
 * Normalizes a taxonomy label for case-insensitive, accent-insensitive duplicate checks
 * and resilient matching against legacy free-text fields.
 */
export function normalizeTaxonomyName(value: unknown): string {
  return asString(value)
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function cleanTaxonomyName(value: unknown): string {
  return asString(value).trim().replace(/\s+/g, " ").slice(0, MAX_TAXONOMY_NAME_LENGTH);
}

export function isDuplicateCategoryName(
  categories: ProductCategory[],
  name: string,
  excludeId?: string
): boolean {
  const normalized = normalizeTaxonomyName(name);
  if (!normalized) return false;
  return asArray<ProductCategory>(categories).some(
    (c) =>
      c.id !== excludeId &&
      normalizeTaxonomyName(c.normalizedName || c.name) === normalized
  );
}

export function isDuplicateSubcategoryName(
  subcategories: ProductSubcategory[],
  categoryId: string,
  name: string,
  excludeId?: string
): boolean {
  const normalized = normalizeTaxonomyName(name);
  if (!normalized || !categoryId) return false;
  return asArray<ProductSubcategory>(subcategories).some(
    (s) =>
      s.id !== excludeId &&
      s.categoryId === categoryId &&
      normalizeTaxonomyName(s.normalizedName || s.name) === normalized
  );
}

export function isDuplicateTypeName(
  types: ProductType[],
  subcategoryId: string,
  name: string,
  excludeId?: string
): boolean {
  const normalized = normalizeTaxonomyName(name);
  if (!normalized || !subcategoryId) return false;
  return asArray<ProductType>(types).some(
    (t) =>
      t.id !== excludeId &&
      t.subcategoryId === subcategoryId &&
      normalizeTaxonomyName(t.normalizedName || t.name) === normalized
  );
}

export interface ResolvedProductClassification {
  categoryId: string | null;
  categoryName: string;
  subcategoryId: string | null;
  subcategoryName: string;
  productTypeId: string | null;
  productTypeName: string;
  isCategoryActive: boolean;
  isSubcategoryActive: boolean;
  isTypeActive: boolean;
  isLegacyCategory: boolean;
  isLegacySubcategory: boolean;
  isLegacyType: boolean;
  breadcrumb: string[];
  formattedPath: string;
}

/**
 * Resolves a product's effective 3-level classification (Categoria > Subcategoria > Tipo).
 * Prefers explicit Firestore IDs, falls back gracefully to normalized legacy text matching,
 * and preserves legacy free-text values without mutating or hiding historical products.
 */
export function resolveProductClassification(
  product: Partial<Product> | null | undefined,
  taxonomy: ProductTaxonomy = EMPTY_PRODUCT_TAXONOMY
): ResolvedProductClassification {
  const categories = asArray<ProductCategory>(taxonomy.categories);
  const subcategories = asArray<ProductSubcategory>(taxonomy.subcategories);
  const types = asArray<ProductType>(taxonomy.types);

  const rawCategory = cleanTaxonomyName(product?.category);
  const rawSubcategory = cleanTaxonomyName(product?.subcategory);
  const rawType = cleanTaxonomyName(product?.productType);

  const normCategory = normalizeTaxonomyName(rawCategory);
  const normSubcategory = normalizeTaxonomyName(rawSubcategory);
  const normType = normalizeTaxonomyName(rawType);

  const matchedCategory =
    (product?.categoryId
      ? categories.find((c) => c.id === product.categoryId)
      : undefined) ||
    (normCategory
      ? categories.find(
          (c) => normalizeTaxonomyName(c.normalizedName || c.name) === normCategory
        )
      : undefined) ||
    null;

  const matchedSubcategory =
    (product?.subcategoryId
      ? subcategories.find(
          (s) =>
            s.id === product.subcategoryId &&
            (!matchedCategory || s.categoryId === matchedCategory.id)
        )
      : undefined) ||
    (matchedCategory && normSubcategory
      ? subcategories.find(
          (s) =>
            s.categoryId === matchedCategory.id &&
            normalizeTaxonomyName(s.normalizedName || s.name) === normSubcategory
        )
      : undefined) ||
    null;

  const matchedType =
    (product?.productTypeId
      ? types.find(
          (t) =>
            t.id === product.productTypeId &&
            (!matchedSubcategory || t.subcategoryId === matchedSubcategory.id)
        )
      : undefined) ||
    (matchedSubcategory && normType
      ? types.find(
          (t) =>
            t.subcategoryId === matchedSubcategory.id &&
            normalizeTaxonomyName(t.normalizedName || t.name) === normType
        )
      : undefined) ||
    null;

  const categoryName = matchedCategory?.name || rawCategory;
  const subcategoryName = matchedSubcategory?.name || rawSubcategory;
  const productTypeName = matchedType?.name || rawType;

  const breadcrumb = [categoryName, subcategoryName, productTypeName].filter(Boolean);

  return {
    categoryId: matchedCategory?.id || null,
    categoryName,
    subcategoryId: matchedSubcategory?.id || null,
    subcategoryName,
    productTypeId: matchedType?.id || null,
    productTypeName,
    isCategoryActive: matchedCategory ? matchedCategory.active !== false : true,
    isSubcategoryActive: matchedSubcategory ? matchedSubcategory.active !== false : true,
    isTypeActive: matchedType ? matchedType.active !== false : true,
    isLegacyCategory: Boolean(rawCategory) && !matchedCategory,
    isLegacySubcategory: Boolean(rawSubcategory) && !matchedSubcategory,
    isLegacyType: Boolean(rawType) && !matchedType,
    breadcrumb,
    formattedPath: breadcrumb.join(" > "),
  };
}

export function getLinkedProductsForCategory(
  products: Product[],
  category: ProductCategory,
  taxonomy: ProductTaxonomy
): Product[] {
  const targetNorm = normalizeTaxonomyName(category.normalizedName || category.name);
  return asArray<Product>(products).filter((product) => {
    const resolved = resolveProductClassification(product, taxonomy);
    if (resolved.categoryId === category.id) return true;
    return Boolean(targetNorm) && normalizeTaxonomyName(product.category) === targetNorm;
  });
}

export function getLinkedProductsForSubcategory(
  products: Product[],
  subcategory: ProductSubcategory,
  taxonomy: ProductTaxonomy
): Product[] {
  const targetNorm = normalizeTaxonomyName(subcategory.normalizedName || subcategory.name);
  return asArray<Product>(products).filter((product) => {
    const resolved = resolveProductClassification(product, taxonomy);
    if (resolved.subcategoryId === subcategory.id) return true;
    if (resolved.categoryId !== subcategory.categoryId) return false;
    return Boolean(targetNorm) && normalizeTaxonomyName(product.subcategory) === targetNorm;
  });
}

export function getLinkedProductsForType(
  products: Product[],
  typeItem: ProductType,
  taxonomy: ProductTaxonomy
): Product[] {
  const targetNorm = normalizeTaxonomyName(typeItem.normalizedName || typeItem.name);
  return asArray<Product>(products).filter((product) => {
    const resolved = resolveProductClassification(product, taxonomy);
    if (resolved.productTypeId === typeItem.id) return true;
    if (resolved.subcategoryId !== typeItem.subcategoryId) return false;
    return Boolean(targetNorm) && normalizeTaxonomyName(product.productType) === targetNorm;
  });
}

export function getSubcategoriesForCategory(
  taxonomy: ProductTaxonomy,
  categoryId: string | null | undefined,
  options?: { onlyActive?: boolean; includeId?: string | null }
): ProductSubcategory[] {
  if (!categoryId) return [];
  const onlyActive = options?.onlyActive ?? false;
  const includeId = options?.includeId || null;
  return asArray<ProductSubcategory>(taxonomy.subcategories)
    .filter((s) => s.categoryId === categoryId && (!onlyActive || s.active !== false || s.id === includeId))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, "pt-BR"));
}

export function getTypesForSubcategory(
  taxonomy: ProductTaxonomy,
  subcategoryId: string | null | undefined,
  options?: { onlyActive?: boolean; includeId?: string | null }
): ProductType[] {
  if (!subcategoryId) return [];
  const onlyActive = options?.onlyActive ?? false;
  const includeId = options?.includeId || null;
  return asArray<ProductType>(taxonomy.types)
    .filter((t) => t.subcategoryId === subcategoryId && (!onlyActive || t.active !== false || t.id === includeId))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, "pt-BR"));
}

export function getSortedCategories(
  taxonomy: ProductTaxonomy,
  options?: { onlyActive?: boolean; includeId?: string | null }
): ProductCategory[] {
  const onlyActive = options?.onlyActive ?? false;
  const includeId = options?.includeId || null;
  return asArray<ProductCategory>(taxonomy.categories)
    .filter((c) => !onlyActive || c.active !== false || c.id === includeId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, "pt-BR"));
}

export interface ProductHierarchyFilter {
  categoryKey?: string | null; // either categoryId or `legacy:<normalizedName>`
  subcategoryId?: string | null;
  productTypeId?: string | null;
}

export function makeLegacyCategoryKey(categoryName: string): string {
  return `legacy:${normalizeTaxonomyName(categoryName)}`;
}

export function isLegacyCategoryKey(key: string | null | undefined): boolean {
  return Boolean(key && key.startsWith("legacy:"));
}

export function matchesProductHierarchyFilter(
  product: Product,
  filter: ProductHierarchyFilter,
  taxonomy: ProductTaxonomy
): boolean {
  const resolved = resolveProductClassification(product, taxonomy);

  if (filter.categoryKey) {
    if (isLegacyCategoryKey(filter.categoryKey)) {
      const legacyNorm = filter.categoryKey.slice("legacy:".length);
      if (resolved.categoryId !== null) return false;
      if (normalizeTaxonomyName(resolved.categoryName) !== legacyNorm) return false;
    } else if (resolved.categoryId !== filter.categoryKey) {
      return false;
    }
  }

  if (filter.subcategoryId) {
    if (resolved.subcategoryId !== filter.subcategoryId) return false;
  }

  if (filter.productTypeId) {
    if (resolved.productTypeId !== filter.productTypeId) return false;
  }

  return true;
}

export function matchesProductTaxonomySearch(
  product: Product,
  rawQuery: string,
  taxonomy: ProductTaxonomy
): boolean {
  const q = normalizeTaxonomyName(rawQuery);
  if (!q) return true;

  const resolved = resolveProductClassification(product, taxonomy);
  const haystackParts = [
    product.product_name,
    product.code,
    product.description,
    product.category,
    product.subcategory,
    product.productType,
    resolved.categoryName,
    resolved.subcategoryName,
    resolved.productTypeName,
    ...asArray<string>(product.tags),
  ];

  return haystackParts.some((part) => normalizeTaxonomyName(part).includes(q));
}

export interface StoreTypeNode {
  id: string;
  name: string;
  categoryId: string;
  subcategoryId: string;
  productCount: number;
}

export interface StoreSubcategoryNode {
  id: string;
  name: string;
  categoryId: string;
  productCount: number;
  types: StoreTypeNode[];
}

export interface StoreCategoryNode {
  key: string; // Firestore id or legacy:<norm>
  id: string | null;
  name: string;
  isLegacy: boolean;
  productCount: number;
  subcategories: StoreSubcategoryNode[];
}

/**
 * Builds the public Store navigation tree:
 * - Exposes ONLY active categories, active subcategories, and active types
 *   that currently have at least one available/visible product.
 * - Explicitly hides any deactivated category, subcategory, or type.
 * - Preserves unmigrated legacy categories (not yet created in product_categories)
 *   so existing products remain browsable during gradual migration.
 */
export function buildPublicStoreTaxonomyTree(
  availableProducts: Product[],
  taxonomy: ProductTaxonomy
): StoreCategoryNode[] {
  const visibleProducts = asArray<Product>(availableProducts).filter((p) => p && p.isVisible !== false);
  const categories = getSortedCategories(taxonomy, { onlyActive: true });

  // Track normalized names of ALL managed categories (including inactive) so deactivated
  // categories never leak back as "legacy" nodes.
  const allManagedCategoryNorms = new Set(
    asArray<ProductCategory>(taxonomy.categories).map((c) => normalizeTaxonomyName(c.normalizedName || c.name))
  );

  const nodes: StoreCategoryNode[] = [];

  for (const cat of categories) {
    const catProducts = visibleProducts.filter(
      (p) => resolveProductClassification(p, taxonomy).categoryId === cat.id
    );
    if (catProducts.length === 0) continue;

    const activeSubs = getSubcategoriesForCategory(taxonomy, cat.id, { onlyActive: true });
    const subNodes: StoreSubcategoryNode[] = [];

    for (const sub of activeSubs) {
      const subProducts = catProducts.filter(
        (p) => resolveProductClassification(p, taxonomy).subcategoryId === sub.id
      );
      if (subProducts.length === 0) continue;

      const activeTypes = getTypesForSubcategory(taxonomy, sub.id, { onlyActive: true });
      const typeNodes: StoreTypeNode[] = [];

      for (const typ of activeTypes) {
        const typProducts = subProducts.filter(
          (p) => resolveProductClassification(p, taxonomy).productTypeId === typ.id
        );
        if (typProducts.length === 0) continue;
        typeNodes.push({
          id: typ.id,
          name: typ.name,
          categoryId: cat.id,
          subcategoryId: sub.id,
          productCount: typProducts.length,
        });
      }

      subNodes.push({
        id: sub.id,
        name: sub.name,
        categoryId: cat.id,
        productCount: subProducts.length,
        types: typeNodes,
      });
    }

    nodes.push({
      key: cat.id,
      id: cat.id,
      name: cat.name,
      isLegacy: false,
      productCount: catProducts.length,
      subcategories: subNodes,
    });
  }

  // Fallback nodes for unmigrated legacy products whose category isn't in product_categories yet
  const legacyMap = new Map<string, { name: string; count: number }>();
  for (const product of visibleProducts) {
    const resolved = resolveProductClassification(product, taxonomy);
    if (resolved.categoryId !== null) continue;
    const rawCat = cleanTaxonomyName(product.category);
    if (!rawCat) continue;
    const norm = normalizeTaxonomyName(rawCat);
    if (!norm || allManagedCategoryNorms.has(norm)) continue;

    const existing = legacyMap.get(norm);
    if (existing) {
      existing.count += 1;
    } else {
      legacyMap.set(norm, { name: rawCat, count: 1 });
    }
  }

  const legacyNodes: StoreCategoryNode[] = Array.from(legacyMap.entries())
    .sort((a, b) => a[1].name.localeCompare(b[1].name, "pt-BR"))
    .map(([norm, info]) => ({
      key: `legacy:${norm}`,
      id: null,
      name: info.name,
      isLegacy: true,
      productCount: info.count,
      subcategories: [],
    }));

  return [...nodes, ...legacyNodes];
}

export function getUnmigratedLegacyProducts(
  products: Product[],
  taxonomy: ProductTaxonomy
): Product[] {
  return asArray<Product>(products).filter((product) => {
    const resolved = resolveProductClassification(product, taxonomy);
    return (
      !resolved.categoryId ||
      resolved.isLegacyCategory ||
      resolved.isLegacySubcategory ||
      resolved.isLegacyType
    );
  });
}

/**
 * Checks whether a product is visible and belongs only to active managed taxonomy levels.
 * Unmigrated legacy products (no Firestore taxonomy ID match) remain visible until migrated.
 */
export function isProductActiveInTaxonomy(
  product: Partial<Product> | null | undefined,
  taxonomy: ProductTaxonomy = EMPTY_PRODUCT_TAXONOMY
): boolean {
  if (!product || product.isVisible === false) return false;
  const resolved = resolveProductClassification(product, taxonomy);
  return (
    resolved.isCategoryActive &&
    resolved.isSubcategoryActive &&
    resolved.isTypeActive
  );
}

export interface DeleteGuardResult {
  allowed: boolean;
  reason?: string;
  linkedProductsCount: number;
  linkedChildrenCount: number;
}

export function canDeleteCategory(
  category: ProductCategory,
  products: Product[],
  taxonomy: ProductTaxonomy
): DeleteGuardResult {
  const linkedSubs = asArray<ProductSubcategory>(taxonomy.subcategories).filter(
    (s) => s.categoryId === category.id
  );
  const linkedProducts = getLinkedProductsForCategory(products, category, taxonomy);

  if (linkedProducts.length > 0) {
    return {
      allowed: false,
      linkedProductsCount: linkedProducts.length,
      linkedChildrenCount: linkedSubs.length,
      reason: `Não é possível excluir "${category.name}" pois existem ${linkedProducts.length} ${
        linkedProducts.length === 1 ? "produto vinculado" : "produtos vinculados"
      }. Desative a categoria ou reclassifique os produtos primeiro.`,
    };
  }

  if (linkedSubs.length > 0) {
    return {
      allowed: false,
      linkedProductsCount: 0,
      linkedChildrenCount: linkedSubs.length,
      reason: `Não é possível excluir "${category.name}" pois ela possui ${linkedSubs.length} ${
        linkedSubs.length === 1 ? "subcategoria vinculada" : "subcategorias vinculadas"
      }. Remova ou desative as subcategorias primeiro.`,
    };
  }

  return { allowed: true, linkedProductsCount: 0, linkedChildrenCount: 0 };
}

export function canDeleteSubcategory(
  subcategory: ProductSubcategory,
  products: Product[],
  taxonomy: ProductTaxonomy
): DeleteGuardResult {
  const linkedTypes = asArray<ProductType>(taxonomy.types).filter(
    (t) => t.subcategoryId === subcategory.id
  );
  const linkedProducts = getLinkedProductsForSubcategory(products, subcategory, taxonomy);

  if (linkedProducts.length > 0) {
    return {
      allowed: false,
      linkedProductsCount: linkedProducts.length,
      linkedChildrenCount: linkedTypes.length,
      reason: `Não é possível excluir "${subcategory.name}" pois existem ${linkedProducts.length} ${
        linkedProducts.length === 1 ? "produto vinculado" : "produtos vinculados"
      }. Desative a subcategoria ou reclassifique os produtos primeiro.`,
    };
  }

  if (linkedTypes.length > 0) {
    return {
      allowed: false,
      linkedProductsCount: 0,
      linkedChildrenCount: linkedTypes.length,
      reason: `Não é possível excluir "${subcategory.name}" pois ela possui ${linkedTypes.length} ${
        linkedTypes.length === 1 ? "tipo vinculado" : "tipos vinculados"
      }. Remova ou desative os tipos primeiro.`,
    };
  }

  return { allowed: true, linkedProductsCount: 0, linkedChildrenCount: 0 };
}

export function canDeleteType(
  typeItem: ProductType,
  products: Product[],
  taxonomy: ProductTaxonomy
): DeleteGuardResult {
  const linkedProducts = getLinkedProductsForType(products, typeItem, taxonomy);

  if (linkedProducts.length > 0) {
    return {
      allowed: false,
      linkedProductsCount: linkedProducts.length,
      linkedChildrenCount: 0,
      reason: `Não é possível excluir "${typeItem.name}" pois existem ${linkedProducts.length} ${
        linkedProducts.length === 1 ? "produto vinculado" : "produtos vinculados"
      }. Desative o tipo ou reclassifique os produtos primeiro.`,
    };
  }

  return { allowed: true, linkedProductsCount: 0, linkedChildrenCount: 0 };
}
