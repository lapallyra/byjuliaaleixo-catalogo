import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from "./backendDataStore";
import { auth, db } from "../lib/firebase";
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

enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const CATEGORIES_COL = "product_categories";
const SUBCATEGORIES_COL = "product_subcategories";
const TYPES_COL = "product_types";

function generateDocId(prefix: string): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  const timePart = Date.now().toString(36);
  return `${prefix}_${timePart}_${randomPart}`;
}

function mapCategoryDoc(id: string, data: Record<string, any>): ProductCategory {
  const name = cleanTaxonomyName(data?.name);
  return {
    id,
    name,
    normalizedName: normalizeTaxonomyName(data?.normalizedName || name),
    active: data?.active !== false,
    order: typeof data?.order === "number" ? data.order : 0,
    companyId: data?.companyId || OFFICIAL_COMPANY_ID,
    createdAt: data?.createdAt,
    updatedAt: data?.updatedAt,
  };
}

function mapSubcategoryDoc(id: string, data: Record<string, any>): ProductSubcategory {
  const name = cleanTaxonomyName(data?.name);
  return {
    id,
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

function mapTypeDoc(id: string, data: Record<string, any>): ProductType {
  const name = cleanTaxonomyName(data?.name);
  return {
    id,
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

// Shared multiplexed cache so Admin & Store share a single set of bounded listeners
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

  const catQuery = query(collection(db, CATEGORIES_COL), limit(500));
  const subQuery = query(collection(db, SUBCATEGORIES_COL), limit(1000));
  const typeQuery = query(collection(db, TYPES_COL), limit(1500));

  const unsubCat = onSnapshot(
    catQuery,
    (snap) => {
      cachedTaxonomy.categories = snap.docs
        .map((d) => mapCategoryDoc(d.id, d.data() as Record<string, any>))
        .filter((c) => Boolean(c.name));
      notifySubscribers();
    },
    (error) => {
      console.error("[ProductTaxonomy] categories listener error:", error);
    }
  );

  const unsubSub = onSnapshot(
    subQuery,
    (snap) => {
      cachedTaxonomy.subcategories = snap.docs
        .map((d) => mapSubcategoryDoc(d.id, d.data() as Record<string, any>))
        .filter((s) => Boolean(s.name) && Boolean(s.categoryId));
      notifySubscribers();
    },
    (error) => {
      console.error("[ProductTaxonomy] subcategories listener error:", error);
    }
  );

  const unsubType = onSnapshot(
    typeQuery,
    (snap) => {
      cachedTaxonomy.types = snap.docs
        .map((d) => mapTypeDoc(d.id, d.data() as Record<string, any>))
        .filter((t) => Boolean(t.name) && Boolean(t.subcategoryId));
      notifySubscribers();
    },
    (error) => {
      console.error("[ProductTaxonomy] types listener error:", error);
    }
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
  try {
    const [catSnap, subSnap, typeSnap] = await Promise.all([
      getDocs(query(collection(db, CATEGORIES_COL), limit(500))),
      getDocs(query(collection(db, SUBCATEGORIES_COL), limit(1000))),
      getDocs(query(collection(db, TYPES_COL), limit(1500))),
    ]);

    const taxonomy: ProductTaxonomy = {
      categories: catSnap.docs
        .map((d) => mapCategoryDoc(d.id, d.data() as Record<string, any>))
        .filter((c) => Boolean(c.name)),
      subcategories: subSnap.docs
        .map((d) => mapSubcategoryDoc(d.id, d.data() as Record<string, any>))
        .filter((s) => Boolean(s.name) && Boolean(s.categoryId)),
      types: typeSnap.docs
        .map((d) => mapTypeDoc(d.id, d.data() as Record<string, any>))
        .filter((t) => Boolean(t.name) && Boolean(t.subcategoryId)),
    };

    cachedTaxonomy = taxonomy;
    notifySubscribers();
    return taxonomy;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, CATEGORIES_COL);
  }
}

/**
 * Propagates renamed category/subcategory/type label to linked products in Firestore
 * without altering product prices, stock, visibility, or operational classification.
 */
async function syncLinkedProductLabels(
  linkedProducts: Product[],
  fieldPatch: Partial<Pick<Product, "category" | "subcategory" | "productType" | "categoryId" | "subcategoryId" | "productTypeId">>
): Promise<void> {
  if (!linkedProducts.length) return;
  const CHUNK_SIZE = 400;
  for (let i = 0; i < linkedProducts.length; i += CHUNK_SIZE) {
    const chunk = linkedProducts.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const product of chunk) {
      if (!product.id) continue;
      const productRef = doc(db, "products", product.id);
      batch.update(productRef, {
        ...fieldPatch,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  }
}

export async function createProductCategory(
  rawName: string,
  currentTaxonomy?: ProductTaxonomy
): Promise<ProductCategory> {
  const name = cleanTaxonomyName(rawName);
  const normalizedName = normalizeTaxonomyName(name);
  if (!name || !normalizedName) {
    throw new Error("Informe o nome da categoria.");
  }

  const latest = currentTaxonomy || cachedTaxonomy;
  if (isDuplicateCategoryName(latest.categories, name)) {
    throw new Error(`Já existe uma categoria chamada "${name}".`);
  }

  const id = generateDocId("cat");
  const path = `${CATEGORIES_COL}/${id}`;
  const order = latest.categories.length;

  try {
    await setDoc(doc(db, CATEGORIES_COL, id), {
      name,
      normalizedName,
      active: true,
      order,
      companyId: OFFICIAL_COMPANY_ID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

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
  if (!categoryId) {
    throw new Error("Selecione uma categoria antes de criar uma subcategoria.");
  }
  if (!name || !normalizedName) {
    throw new Error("Informe o nome da subcategoria.");
  }

  const latest = currentTaxonomy || cachedTaxonomy;
  if (isDuplicateSubcategoryName(latest.subcategories, categoryId, name)) {
    throw new Error(`Já existe uma subcategoria chamada "${name}" nesta categoria.`);
  }

  const id = generateDocId("sub");
  const path = `${SUBCATEGORIES_COL}/${id}`;
  const order = latest.subcategories.filter((s) => s.categoryId === categoryId).length;

  try {
    await setDoc(doc(db, SUBCATEGORIES_COL, id), {
      categoryId,
      name,
      normalizedName,
      active: true,
      order,
      companyId: OFFICIAL_COMPANY_ID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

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
  if (!name || !normalizedName) {
    throw new Error("Informe o nome do tipo.");
  }

  const latest = currentTaxonomy || cachedTaxonomy;
  if (isDuplicateTypeName(latest.types, subcategoryId, name)) {
    throw new Error(`Já existe um tipo chamado "${name}" nesta subcategoria.`);
  }

  const id = generateDocId("typ");
  const path = `${TYPES_COL}/${id}`;
  const order = latest.types.filter((t) => t.subcategoryId === subcategoryId).length;

  try {
    await setDoc(doc(db, TYPES_COL, id), {
      categoryId,
      subcategoryId,
      name,
      normalizedName,
      active: true,
      order,
      companyId: OFFICIAL_COMPANY_ID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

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
  if (!name || !normalizedName) {
    throw new Error("Informe um nome válido para a categoria.");
  }
  if (isDuplicateCategoryName(taxonomy.categories, name, category.id)) {
    throw new Error(`Já existe uma categoria chamada "${name}".`);
  }

  const path = `${CATEGORIES_COL}/${category.id}`;
  try {
    await updateDoc(doc(db, CATEGORIES_COL, category.id), {
      name,
      normalizedName,
      updatedAt: serverTimestamp(),
    });

    const linked = getLinkedProductsForCategory(products, category, taxonomy);
    await syncLinkedProductLabels(linked, { category: name, categoryId: category.id });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function renameProductSubcategory(
  subcategory: ProductSubcategory,
  rawNewName: string,
  products: Product[],
  taxonomy: ProductTaxonomy
): Promise<void> {
  const name = cleanTaxonomyName(rawNewName);
  const normalizedName = normalizeTaxonomyName(name);
  if (!name || !normalizedName) {
    throw new Error("Informe um nome válido para a subcategoria.");
  }
  if (
    isDuplicateSubcategoryName(
      taxonomy.subcategories,
      subcategory.categoryId,
      name,
      subcategory.id
    )
  ) {
    throw new Error(`Já existe uma subcategoria chamada "${name}" nesta categoria.`);
  }

  const path = `${SUBCATEGORIES_COL}/${subcategory.id}`;
  try {
    await updateDoc(doc(db, SUBCATEGORIES_COL, subcategory.id), {
      name,
      normalizedName,
      updatedAt: serverTimestamp(),
    });

    const linked = getLinkedProductsForSubcategory(products, subcategory, taxonomy);
    await syncLinkedProductLabels(linked, {
      subcategory: name,
      subcategoryId: subcategory.id,
      categoryId: subcategory.categoryId,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function renameProductType(
  typeItem: ProductType,
  rawNewName: string,
  products: Product[],
  taxonomy: ProductTaxonomy
): Promise<void> {
  const name = cleanTaxonomyName(rawNewName);
  const normalizedName = normalizeTaxonomyName(name);
  if (!name || !normalizedName) {
    throw new Error("Informe um nome válido para o tipo.");
  }
  if (
    isDuplicateTypeName(taxonomy.types, typeItem.subcategoryId, name, typeItem.id)
  ) {
    throw new Error(`Já existe um tipo chamado "${name}" nesta subcategoria.`);
  }

  const path = `${TYPES_COL}/${typeItem.id}`;
  try {
    await updateDoc(doc(db, TYPES_COL, typeItem.id), {
      name,
      normalizedName,
      updatedAt: serverTimestamp(),
    });

    const linked = getLinkedProductsForType(products, typeItem, taxonomy);
    await syncLinkedProductLabels(linked, {
      productType: name,
      productTypeId: typeItem.id,
      subcategoryId: typeItem.subcategoryId,
      categoryId: typeItem.categoryId,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleProductCategoryActive(
  categoryId: string,
  active: boolean
): Promise<void> {
  const path = `${CATEGORIES_COL}/${categoryId}`;
  try {
    await updateDoc(doc(db, CATEGORIES_COL, categoryId), {
      active: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleProductSubcategoryActive(
  subcategoryId: string,
  active: boolean
): Promise<void> {
  const path = `${SUBCATEGORIES_COL}/${subcategoryId}`;
  try {
    await updateDoc(doc(db, SUBCATEGORIES_COL, subcategoryId), {
      active: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleProductTypeActive(
  typeId: string,
  active: boolean
): Promise<void> {
  const path = `${TYPES_COL}/${typeId}`;
  try {
    await updateDoc(doc(db, TYPES_COL, typeId), {
      active: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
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

  const path = `${CATEGORIES_COL}/${category.id}`;
  try {
    await deleteDoc(doc(db, CATEGORIES_COL, category.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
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

  const path = `${SUBCATEGORIES_COL}/${subcategory.id}`;
  try {
    await deleteDoc(doc(db, SUBCATEGORIES_COL, subcategory.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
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

  const path = `${TYPES_COL}/${typeItem.id}`;
  try {
    await deleteDoc(doc(db, TYPES_COL, typeItem.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
