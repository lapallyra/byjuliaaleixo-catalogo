import {
  fetchPublicCollection,
  subscribePublicCollection,
  createAdminRecord,
  updateAdminRecord,
  deleteAdminRecord,
  executeAdminBatch,
} from "@lapallyra/api-client";
import { auth } from "../lib/firebase";
import { OFFICIAL_COMPANY_ID } from "@lapallyra/brand-tokens";
import type {
  Product,
  ProductCategory,
  ProductSubcategory,
  ProductTaxonomy,
  ProductType,
} from "@lapallyra/contracts";
import {
  canDeleteCategory,
  canDeleteSubcategory,
  canDeleteType,
  cleanTaxonomyName,
  EMPTY_PRODUCT_TAXONOMY,
  getLinkedProductsForCategory,
  getLinkedProductsForSubcategory,
  getLinkedProductsForType,
  isDuplicateCategoryName,
  isDuplicateSubcategoryName,
  isDuplicateTypeName,
  normalizeTaxonomyName,
} from "@lapallyra/domain-rules";

const CATEGORIES_COL = "product_categories";
const SUBCATEGORIES_COL = "product_subcategories";
const TYPES_COL = "product_types";

function generateDocId(prefix: string): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  const timePart = Date.now().toString(36);
  return `${prefix}_${timePart}_${randomPart}`;
}

async function getOptionalAuthToken(): Promise<string | null> {
  try {
    return auth.currentUser ? await auth.currentUser.getIdToken() : null;
  } catch {
    return null;
  }
}

function mapCategoryDoc(data: Record<string, any>): ProductCategory {
  const name = cleanTaxonomyName(data?.name);
  return {
    id: String(data?.id || ""),
    name,
    normalizedName: normalizeTaxonomyName(data?.normalizedName || name),
    active: data?.active !== false,
    order: typeof data?.order === "number" ? data.order : 0,
    companyId: data?.companyId || OFFICIAL_COMPANY_ID,
    createdAt: data?.createdAt,
    updatedAt: data?.updatedAt,
  };
}

function mapSubcategoryDoc(data: Record<string, any>): ProductSubcategory {
  const name = cleanTaxonomyName(data?.name);
  return {
    id: String(data?.id || ""),
    categoryId: String(data?.categoryId || ""),
    name,
    normalizedName: normalizeTaxonomyName(data?.normalizedName || name),
    active: data?.active !== false,
    order: typeof data?.order === "number" ? data.order : 0,
    companyId: data?.companyId || OFFICIAL_COMPANY_ID,
    createdAt: data?.createdAt,
    updatedAt: data?.updatedAt,
  };
}

function mapTypeDoc(data: Record<string, any>): ProductType {
  const name = cleanTaxonomyName(data?.name);
  return {
    id: String(data?.id || ""),
    categoryId: String(data?.categoryId || ""),
    subcategoryId: String(data?.subcategoryId || ""),
    name,
    normalizedName: normalizeTaxonomyName(data?.normalizedName || name),
    active: data?.active !== false,
    order: typeof data?.order === "number" ? data.order : 0,
    companyId: data?.companyId || OFFICIAL_COMPANY_ID,
    createdAt: data?.createdAt,
    updatedAt: data?.updatedAt,
  };
}

let cachedTaxonomy: ProductTaxonomy = { ...EMPTY_PRODUCT_TAXONOMY };
let hasInitializedListeners = false;
const subscribers = new Set<(taxonomy: ProductTaxonomy) => void>();
let unsubs: Array<() => void> = [];

function notifySubscribers() {
  const snapshot: ProductTaxonomy = {
    categories: [...cachedTaxonomy.categories],
    subcategories: [...cachedTaxonomy.subcategories],
    types: [...cachedTaxonomy.types],
  };
  subscribers.forEach((cb) => {
    try {
      cb(snapshot);
    } catch (err) {
      console.error("[ProductTaxonomy] subscriber notification error:", err);
    }
  });
}

function ensureListeners() {
  if (hasInitializedListeners) return;
  hasInitializedListeners = true;

  const unsubCat = subscribePublicCollection<Record<string, any>>(
    CATEGORIES_COL,
    (items) => {
      cachedTaxonomy.categories = items.map(mapCategoryDoc).filter((c) => Boolean(c.name));
      notifySubscribers();
    },
    { limit: 500 }
  );

  const unsubSub = subscribePublicCollection<Record<string, any>>(
    SUBCATEGORIES_COL,
    (items) => {
      cachedTaxonomy.subcategories = items
        .map(mapSubcategoryDoc)
        .filter((s) => Boolean(s.name) && Boolean(s.categoryId));
      notifySubscribers();
    },
    { limit: 1000 }
  );

  const unsubType = subscribePublicCollection<Record<string, any>>(
    TYPES_COL,
    (items) => {
      cachedTaxonomy.types = items
        .map(mapTypeDoc)
        .filter((t) => Boolean(t.name) && Boolean(t.subcategoryId));
      notifySubscribers();
    },
    { limit: 1500 }
  );

  unsubs = [unsubCat, unsubSub, unsubType];
}

export function subscribeToProductTaxonomy(
  callback: (taxonomy: ProductTaxonomy) => void
): () => void {
  subscribers.add(callback);
  callback({
    categories: [...cachedTaxonomy.categories],
    subcategories: [...cachedTaxonomy.subcategories],
    types: [...cachedTaxonomy.types],
  });
  ensureListeners();

  return () => {
    subscribers.delete(callback);
    if (subscribers.size === 0) {
      unsubs.forEach((fn) => fn());
      unsubs = [];
      hasInitializedListeners = false;
    }
  };
}

export async function fetchProductTaxonomy(): Promise<ProductTaxonomy> {
  const [cats, subs, types] = await Promise.all([
    fetchPublicCollection<Record<string, any>>(CATEGORIES_COL, { limit: 500 }),
    fetchPublicCollection<Record<string, any>>(SUBCATEGORIES_COL, { limit: 1000 }),
    fetchPublicCollection<Record<string, any>>(TYPES_COL, { limit: 1500 }),
  ]);

  const taxonomy: ProductTaxonomy = {
    categories: cats.map(mapCategoryDoc).filter((c) => Boolean(c.name)),
    subcategories: subs.map(mapSubcategoryDoc).filter((s) => Boolean(s.name) && Boolean(s.categoryId)),
    types: types.map(mapTypeDoc).filter((t) => Boolean(t.name) && Boolean(t.subcategoryId)),
  };

  cachedTaxonomy = taxonomy;
  notifySubscribers();
  return taxonomy;
}

async function syncLinkedProductLabels(
  linkedProducts: Product[],
  fieldPatch: Partial<
    Pick<
      Product,
      "category" | "subcategory" | "productType" | "categoryId" | "subcategoryId" | "productTypeId"
    >
  >
): Promise<void> {
  if (!linkedProducts.length) return;
  const bearerToken = await getOptionalAuthToken();
  const CHUNK_SIZE = 300;
  for (let i = 0; i < linkedProducts.length; i += CHUNK_SIZE) {
    const chunk = linkedProducts.slice(i, i + CHUNK_SIZE).filter((p) => Boolean(p.id));
    if (!chunk.length) continue;
    await executeAdminBatch(
      chunk.map((p) => ({
        op: "update",
        collection: "products",
        id: p.id,
        data: { ...fieldPatch },
      })),
      { bearerToken }
    );
  }
}

export async function createProductCategory(
  rawName: string,
  currentTaxonomy?: ProductTaxonomy
): Promise<ProductCategory> {
  const name = cleanTaxonomyName(rawName);
  const normalizedName = normalizeTaxonomyName(name);
  if (!name || !normalizedName) throw new Error("Informe o nome da categoria.");

  const latest = currentTaxonomy || cachedTaxonomy;
  if (isDuplicateCategoryName(latest.categories, name)) {
    throw new Error(`Já existe uma categoria chamada "${name}".`);
  }

  const id = generateDocId("cat");
  const order = latest.categories.length;
  const bearerToken = await getOptionalAuthToken();

  await createAdminRecord(
    CATEGORIES_COL,
    { name, normalizedName, active: true, order, companyId: OFFICIAL_COMPANY_ID },
    { id, bearerToken }
  );

  const created: ProductCategory = {
    id,
    name,
    normalizedName,
    active: true,
    order,
    companyId: OFFICIAL_COMPANY_ID,
  };
  if (!cachedTaxonomy.categories.some((c) => c.id === id)) {
    cachedTaxonomy.categories = [...cachedTaxonomy.categories, created];
    notifySubscribers();
  }
  return created;
}

export async function createProductSubcategory(
  categoryId: string,
  rawName: string,
  currentTaxonomy?: ProductTaxonomy
): Promise<ProductSubcategory> {
  const name = cleanTaxonomyName(rawName);
  const normalizedName = normalizeTaxonomyName(name);
  if (!categoryId) throw new Error("Selecione uma categoria antes de criar uma subcategoria.");
  if (!name || !normalizedName) throw new Error("Informe o nome da subcategoria.");

  const latest = currentTaxonomy || cachedTaxonomy;
  if (isDuplicateSubcategoryName(latest.subcategories, categoryId, name)) {
    throw new Error(`Já existe uma subcategoria chamada "${name}" nesta categoria.`);
  }

  const id = generateDocId("sub");
  const order = latest.subcategories.filter((s) => s.categoryId === categoryId).length;
  const bearerToken = await getOptionalAuthToken();

  await createAdminRecord(
    SUBCATEGORIES_COL,
    { categoryId, name, normalizedName, active: true, order, companyId: OFFICIAL_COMPANY_ID },
    { id, bearerToken }
  );

  const created: ProductSubcategory = {
    id,
    categoryId,
    name,
    normalizedName,
    active: true,
    order,
    companyId: OFFICIAL_COMPANY_ID,
  };
  if (!cachedTaxonomy.subcategories.some((s) => s.id === id)) {
    cachedTaxonomy.subcategories = [...cachedTaxonomy.subcategories, created];
    notifySubscribers();
  }
  return created;
}

export async function createProductType(
  categoryId: string,
  subcategoryId: string,
  rawName: string,
  currentTaxonomy?: ProductTaxonomy
): Promise<ProductType> {
  const name = cleanTaxonomyName(rawName);
  const normalizedName = normalizeTaxonomyName(name);
  if (!categoryId || !subcategoryId) {
    throw new Error("Selecione categoria e subcategoria antes de criar um tipo.");
  }
  if (!name || !normalizedName) throw new Error("Informe o nome do tipo.");

  const latest = currentTaxonomy || cachedTaxonomy;
  if (isDuplicateTypeName(latest.types, subcategoryId, name)) {
    throw new Error(`Já existe um tipo chamado "${name}" nesta subcategoria.`);
  }

  const id = generateDocId("typ");
  const order = latest.types.filter((t) => t.subcategoryId === subcategoryId).length;
  const bearerToken = await getOptionalAuthToken();

  await createAdminRecord(
    TYPES_COL,
    {
      categoryId,
      subcategoryId,
      name,
      normalizedName,
      active: true,
      order,
      companyId: OFFICIAL_COMPANY_ID,
    },
    { id, bearerToken }
  );

  const created: ProductType = {
    id,
    categoryId,
    subcategoryId,
    name,
    normalizedName,
    active: true,
    order,
    companyId: OFFICIAL_COMPANY_ID,
  };
  if (!cachedTaxonomy.types.some((t) => t.id === id)) {
    cachedTaxonomy.types = [...cachedTaxonomy.types, created];
    notifySubscribers();
  }
  return created;
}

export async function renameProductCategory(
  category: ProductCategory,
  rawNewName: string,
  products: Product[],
  taxonomy: ProductTaxonomy
): Promise<void> {
  const name = cleanTaxonomyName(rawNewName);
  const normalizedName = normalizeTaxonomyName(name);
  if (!name || !normalizedName) throw new Error("Informe um nome válido para a categoria.");
  if (isDuplicateCategoryName(taxonomy.categories, name, category.id)) {
    throw new Error(`Já existe uma categoria chamada "${name}".`);
  }
  const bearerToken = await getOptionalAuthToken();
  await updateAdminRecord(CATEGORIES_COL, category.id, { name, normalizedName }, { bearerToken });
  const linked = getLinkedProductsForCategory(products, category, taxonomy);
  await syncLinkedProductLabels(linked, { category: name, categoryId: category.id });
}

export async function renameProductSubcategory(
  subcategory: ProductSubcategory,
  rawNewName: string,
  products: Product[],
  taxonomy: ProductTaxonomy
): Promise<void> {
  const name = cleanTaxonomyName(rawNewName);
  const normalizedName = normalizeTaxonomyName(name);
  if (!name || !normalizedName) throw new Error("Informe um nome válido para a subcategoria.");
  if (isDuplicateSubcategoryName(taxonomy.subcategories, subcategory.categoryId, name, subcategory.id)) {
    throw new Error(`Já existe uma subcategoria chamada "${name}" nesta categoria.`);
  }
  const bearerToken = await getOptionalAuthToken();
  await updateAdminRecord(SUBCATEGORIES_COL, subcategory.id, { name, normalizedName }, { bearerToken });
  const linked = getLinkedProductsForSubcategory(products, subcategory, taxonomy);
  await syncLinkedProductLabels(linked, {
    subcategory: name,
    subcategoryId: subcategory.id,
    categoryId: subcategory.categoryId,
  });
}

export async function renameProductType(
  typeItem: ProductType,
  rawNewName: string,
  products: Product[],
  taxonomy: ProductTaxonomy
): Promise<void> {
  const name = cleanTaxonomyName(rawNewName);
  const normalizedName = normalizeTaxonomyName(name);
  if (!name || !normalizedName) throw new Error("Informe um nome válido para o tipo.");
  if (isDuplicateTypeName(taxonomy.types, typeItem.subcategoryId, name, typeItem.id)) {
    throw new Error(`Já existe um tipo chamado "${name}" nesta subcategoria.`);
  }
  const bearerToken = await getOptionalAuthToken();
  await updateAdminRecord(TYPES_COL, typeItem.id, { name, normalizedName }, { bearerToken });
  const linked = getLinkedProductsForType(products, typeItem, taxonomy);
  await syncLinkedProductLabels(linked, {
    productType: name,
    productTypeId: typeItem.id,
    subcategoryId: typeItem.subcategoryId,
    categoryId: typeItem.categoryId,
  });
}

export async function toggleProductCategoryActive(categoryId: string, active: boolean): Promise<void> {
  const bearerToken = await getOptionalAuthToken();
  await updateAdminRecord(CATEGORIES_COL, categoryId, { active: Boolean(active) }, { bearerToken });
}

export async function toggleProductSubcategoryActive(
  subcategoryId: string,
  active: boolean
): Promise<void> {
  const bearerToken = await getOptionalAuthToken();
  await updateAdminRecord(SUBCATEGORIES_COL, subcategoryId, { active: Boolean(active) }, { bearerToken });
}

export async function toggleProductTypeActive(typeId: string, active: boolean): Promise<void> {
  const bearerToken = await getOptionalAuthToken();
  await updateAdminRecord(TYPES_COL, typeId, { active: Boolean(active) }, { bearerToken });
}

export async function deleteProductCategory(
  category: ProductCategory,
  products: Product[],
  taxonomy: ProductTaxonomy
): Promise<void> {
  const guard = canDeleteCategory(category, products, taxonomy);
  if (!guard.allowed) {
    throw new Error(guard.reason || "Esta categoria possui vínculos e não pode ser excluída.");
  }
  const bearerToken = await getOptionalAuthToken();
  await deleteAdminRecord(CATEGORIES_COL, category.id, { bearerToken });
}

export async function deleteProductSubcategory(
  subcategory: ProductSubcategory,
  products: Product[],
  taxonomy: ProductTaxonomy
): Promise<void> {
  const guard = canDeleteSubcategory(subcategory, products, taxonomy);
  if (!guard.allowed) {
    throw new Error(guard.reason || "Esta subcategoria possui vínculos e não pode ser excluída.");
  }
  const bearerToken = await getOptionalAuthToken();
  await deleteAdminRecord(SUBCATEGORIES_COL, subcategory.id, { bearerToken });
}

export async function deleteProductType(
  typeItem: ProductType,
  products: Product[],
  taxonomy: ProductTaxonomy
): Promise<void> {
  const guard = canDeleteType(typeItem, products, taxonomy);
  if (!guard.allowed) {
    throw new Error(guard.reason || "Este tipo possui produtos vinculados e não pode ser excluído.");
  }
  const bearerToken = await getOptionalAuthToken();
  await deleteAdminRecord(TYPES_COL, typeItem.id, { bearerToken });
}
