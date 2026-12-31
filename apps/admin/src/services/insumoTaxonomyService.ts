import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
} from "./backendDataStore";
import { auth, db } from "../lib/firebase";
import { OFFICIAL_COMPANY_ID } from "@lapallyra/brand-tokens";
import type {
  InsumoCategory,
  InsumoSubcategory,
  InsumoTaxonomy,
  InsumoTaxonomyScope,
} from "@lapallyra/contracts";
import {
  cleanInsumoTaxonomyName,
  EMPTY_INSUMO_TAXONOMY,
  isDuplicateInsumoCategoryName,
  isDuplicateInsumoSubcategoryName,
  normalizeInsumoTaxonomyName,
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

const INSUMO_CATEGORIES_COL = "insumo_categories";
const INSUMO_SUBCATEGORIES_COL = "insumo_subcategories";

function generateDocId(prefix: string): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  const timePart = Date.now().toString(36);
  return `${prefix}_${timePart}_${randomPart}`;
}

function parseScope(value: unknown): InsumoTaxonomyScope | undefined {
  return value === "componente" || value === "insumo" || value === "equipamento"
    ? value
    : undefined;
}

function mapCategoryDoc(id: string, data: Record<string, any>): InsumoCategory {
  const name = cleanInsumoTaxonomyName(data?.name);
  const scope = parseScope(data?.scope);
  return {
    id,
    name,
    normalizedName: normalizeInsumoTaxonomyName(data?.normalizedName || name),
    ...(scope ? { scope } : {}),
    active: data?.active !== false,
    order: typeof data?.order === "number" ? data.order : 0,
    companyId: data?.companyId || OFFICIAL_COMPANY_ID,
    createdAt: data?.createdAt,
    updatedAt: data?.updatedAt,
  };
}

function mapSubcategoryDoc(id: string, data: Record<string, any>): InsumoSubcategory {
  const name = cleanInsumoTaxonomyName(data?.name);
  const scope = parseScope(data?.scope);
  return {
    id,
    categoryId: String(data?.categoryId || ""),
    name,
    normalizedName: normalizeInsumoTaxonomyName(data?.normalizedName || name),
    ...(scope ? { scope } : {}),
    active: data?.active !== false,
    order: typeof data?.order === "number" ? data.order : 0,
    companyId: data?.companyId || OFFICIAL_COMPANY_ID,
    createdAt: data?.createdAt,
    updatedAt: data?.updatedAt,
  };
}

let cachedTaxonomy: InsumoTaxonomy = { ...EMPTY_INSUMO_TAXONOMY };
let hasInitializedListeners = false;
const subscribers = new Set<(taxonomy: InsumoTaxonomy) => void>();
let unsubs: Array<() => void> = [];

function notifySubscribers() {
  const snapshot: InsumoTaxonomy = {
    categories: [...cachedTaxonomy.categories],
    subcategories: [...cachedTaxonomy.subcategories],
  };
  subscribers.forEach((cb) => {
    try {
      cb(snapshot);
    } catch (err) {
      console.error("[insumoTaxonomyService] Subscriber error:", err);
    }
  });
}

function startListenersIfNeeded() {
  if (hasInitializedListeners || !auth.currentUser) return;
  hasInitializedListeners = true;

  const unsubCats = onSnapshot(
    query(collection(db, INSUMO_CATEGORIES_COL), limit(300)),
    (snap) => {
      cachedTaxonomy = {
        ...cachedTaxonomy,
        categories: snap.docs.map((d) => mapCategoryDoc(d.id, d.data())),
      };
      notifySubscribers();
    },
    (error) => {
      console.error("[insumoTaxonomyService] Categories listener error:", error);
    }
  );

  const unsubSubs = onSnapshot(
    query(collection(db, INSUMO_SUBCATEGORIES_COL), limit(500)),
    (snap) => {
      cachedTaxonomy = {
        ...cachedTaxonomy,
        subcategories: snap.docs.map((d) => mapSubcategoryDoc(d.id, d.data())),
      };
      notifySubscribers();
    },
    (error) => {
      console.error("[insumoTaxonomyService] Subcategories listener error:", error);
    }
  );

  unsubs = [unsubCats, unsubSubs];
}

function stopListenersIfIdle() {
  if (subscribers.size > 0 || !hasInitializedListeners) return;
  unsubs.forEach((u) => {
    try {
      u();
    } catch {
      // ignore cleanup errors
    }
  });
  unsubs = [];
  hasInitializedListeners = false;
}

export function subscribeToInsumoTaxonomy(
  callback: (taxonomy: InsumoTaxonomy) => void
): () => void {
  subscribers.add(callback);
  callback({
    categories: [...cachedTaxonomy.categories],
    subcategories: [...cachedTaxonomy.subcategories],
  });
  startListenersIfNeeded();

  return () => {
    subscribers.delete(callback);
    stopListenersIfIdle();
  };
}

export async function createInsumoCategory(
  rawName: string,
  currentTaxonomy: InsumoTaxonomy = cachedTaxonomy,
  scope: InsumoTaxonomyScope = "insumo"
): Promise<InsumoCategory> {
  const name = cleanInsumoTaxonomyName(rawName);
  const normalizedName = normalizeInsumoTaxonomyName(name);
  const scopeLabel =
    scope === "equipamento"
      ? "equipamento"
      : scope === "componente"
      ? "componente"
      : "insumo";
  if (!name || !normalizedName) {
    throw new Error(`Informe o nome da categoria do ${scopeLabel}.`);
  }

  const existingCategories =
    currentTaxonomy.categories.length > 0
      ? currentTaxonomy.categories
      : cachedTaxonomy.categories;

  if (isDuplicateInsumoCategoryName(existingCategories, name, undefined, scope)) {
    throw new Error(`Já existe uma categoria de ${scopeLabel} chamada "${name}".`);
  }

  const id = generateDocId("icat");
  const path = `${INSUMO_CATEGORIES_COL}/${id}`;
  const order = existingCategories.length;

  try {
    await setDoc(doc(db, INSUMO_CATEGORIES_COL, id), {
      name,
      normalizedName,
      scope,
      active: true,
      order,
      companyId: OFFICIAL_COMPANY_ID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const created: InsumoCategory = {
      id,
      name,
      normalizedName,
      scope,
      active: true,
      order,
      companyId: OFFICIAL_COMPANY_ID,
    };

    if (!cachedTaxonomy.categories.some((c) => c.id === id)) {
      cachedTaxonomy = {
        ...cachedTaxonomy,
        categories: [...cachedTaxonomy.categories, created],
      };
      notifySubscribers();
    }

    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createInsumoSubcategory(
  categoryId: string,
  rawName: string,
  currentTaxonomy: InsumoTaxonomy = cachedTaxonomy,
  scope?: InsumoTaxonomyScope
): Promise<InsumoSubcategory> {
  if (!categoryId) {
    throw new Error("Selecione ou crie uma categoria antes de cadastrar uma subcategoria.");
  }
  const existingCategories =
    currentTaxonomy.categories.length > 0
      ? currentTaxonomy.categories
      : cachedTaxonomy.categories;
  const parentCategory = existingCategories.find((c) => c.id === categoryId);
  const resolvedScope: InsumoTaxonomyScope =
    scope || parentCategory?.scope || "insumo";
  if (parentCategory?.scope && parentCategory.scope !== resolvedScope) {
    throw new Error("A subcategoria deve pertencer ao mesmo tipo da categoria selecionada.");
  }

  const name = cleanInsumoTaxonomyName(rawName);
  const normalizedName = normalizeInsumoTaxonomyName(name);
  const scopeLabel =
    resolvedScope === "equipamento"
      ? "equipamento"
      : resolvedScope === "componente"
      ? "componente"
      : "insumo";
  if (!name || !normalizedName) {
    throw new Error(`Informe o nome da subcategoria do ${scopeLabel}.`);
  }

  const existingSubcategories =
    currentTaxonomy.subcategories.length > 0
      ? currentTaxonomy.subcategories
      : cachedTaxonomy.subcategories;

  if (
    isDuplicateInsumoSubcategoryName(
      existingSubcategories,
      categoryId,
      name,
      undefined,
      resolvedScope
    )
  ) {
    throw new Error(`Já existe uma subcategoria "${name}" nesta categoria.`);
  }

  const id = generateDocId("isub");
  const path = `${INSUMO_SUBCATEGORIES_COL}/${id}`;
  const order = existingSubcategories.filter((s) => s.categoryId === categoryId).length;

  try {
    await setDoc(doc(db, INSUMO_SUBCATEGORIES_COL, id), {
      categoryId,
      name,
      normalizedName,
      scope: resolvedScope,
      active: true,
      order,
      companyId: OFFICIAL_COMPANY_ID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const created: InsumoSubcategory = {
      id,
      categoryId,
      name,
      normalizedName,
      scope: resolvedScope,
      active: true,
      order,
      companyId: OFFICIAL_COMPANY_ID,
    };

    if (!cachedTaxonomy.subcategories.some((s) => s.id === id)) {
      cachedTaxonomy = {
        ...cachedTaxonomy,
        subcategories: [...cachedTaxonomy.subcategories, created],
      };
      notifySubscribers();
    }

    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
