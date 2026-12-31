import type { Product } from "@lapallyra/contracts";
import { asArray, asNumber, asString } from "./safeData";
import { roundDecimalPrecision } from "./insumoPricing";

export const MAX_PRODUCT_DETAIL_IMAGES = 5;
export const PRODUCT_SKU_PREFIX = "PRD" as const;

export interface ProductGalleryState {
  mainImage: string;
  detailImages: string[];
}

export interface ProductGallerySavePayload {
  image: string;
  main_image: string;
  images: string[];
  image_hover: string;
}

/**
 * Checks whether a stored image value looks like an actual URL or path
 * (filtering out legacy emoji placeholders such as "✨").
 */
export function isValidProductImageUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length < 5) return false;
  return (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("data:image/") ||
    trimmed.startsWith("blob:") ||
    trimmed.startsWith("/")
  );
}

/**
 * Hydrates a product's main showcase photo and detail gallery from legacy or new fields,
 * deduplicating identical URLs while preserving all previously saved valid images.
 */
export function hydrateProductGallery(
  product?: Partial<Product> | null
): ProductGalleryState {
  if (!product) {
    return { mainImage: "", detailImages: [] };
  }

  const candidates = [
    product.image,
    product.main_image,
    ...asArray<string>(product.images),
    product.image_hover,
  ]
    .filter(isValidProductImageUrl)
    .map((url) => url.trim());

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const url of candidates) {
    if (!seen.has(url)) {
      seen.add(url);
      unique.push(url);
    }
  }

  if (unique.length === 0) {
    return { mainImage: "", detailImages: [] };
  }

  return {
    mainImage: unique[0],
    detailImages: unique.slice(1),
  };
}

/**
 * Normalizes gallery state into the Firestore product document fields.
 * Keeps `main_image` and `image_hover` synchronized so removed/replaced images
 * never reappear in public product galleries.
 */
export function normalizeProductGalleryForSave(
  mainImage: string,
  detailImages: string[]
): ProductGallerySavePayload {
  const cleanMain = isValidProductImageUrl(mainImage) ? mainImage.trim() : "";
  const seen = new Set<string>();
  if (cleanMain) seen.add(cleanMain);

  const cleanDetails: string[] = [];
  for (const raw of asArray<string>(detailImages)) {
    if (!isValidProductImageUrl(raw)) continue;
    const url = raw.trim();
    if (seen.has(url)) continue;
    seen.add(url);
    cleanDetails.push(url);
  }

  return {
    image: cleanMain,
    main_image: cleanMain,
    images: cleanDetails,
    image_hover: cleanDetails[0] || "",
  };
}

/**
 * Promotes a detail image to the main showcase photo.
 * If a previous main photo existed, it moves to the front of the detail gallery
 * (swapping positions cleanly with zero image loss).
 */
export function promoteDetailImageToMain(
  state: ProductGalleryState,
  detailIndex: number
): ProductGalleryState {
  if (detailIndex < 0 || detailIndex >= state.detailImages.length) {
    return state;
  }

  const nextMain = state.detailImages[detailIndex];
  const nextDetails = [...state.detailImages];

  if (state.mainImage) {
    nextDetails[detailIndex] = state.mainImage;
  } else {
    nextDetails.splice(detailIndex, 1);
  }

  return {
    mainImage: nextMain,
    detailImages: nextDetails,
  };
}

/**
 * Reorders a detail image from `fromIndex` to `toIndex`.
 */
export function reorderDetailImages(
  detailImages: string[],
  fromIndex: number,
  toIndex: number
): string[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= detailImages.length ||
    toIndex >= detailImages.length
  ) {
    return detailImages;
  }

  const next = [...detailImages];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * Removes the main image. When `promoteFirstDetail` is true (default),
 * automatically promotes the first detail photo so the storefront keeps a cover.
 */
export function removeMainImage(
  state: ProductGalleryState,
  promoteFirstDetail = false
): ProductGalleryState {
  if (promoteFirstDetail && state.detailImages.length > 0) {
    return {
      mainImage: state.detailImages[0],
      detailImages: state.detailImages.slice(1),
    };
  }
  return {
    ...state,
    mainImage: "",
  };
}

export function getTotalGalleryCount(state: ProductGalleryState): number {
  return (state.mainImage ? 1 : 0) + state.detailImages.length;
}

export interface ProductPricingInput {
  manufacturingCost: number;
  insumosCost?: number;
  componentesCost?: number;
  equipmentWearCost?: number;
  equipmentMaintenanceCost?: number;
  additionalCosts: number;
  laborCost: number;
  salePrice: number;
  targetMarginPercent?: number | null;
}

export interface ProductPricingResult {
  insumosCost: number;
  componentesCost: number;
  manufacturingCost: number;
  equipmentWearCost: number;
  equipmentMaintenanceCost: number;
  additionalCosts: number;
  laborCost: number;
  totalCost: number;
  salePrice: number;
  profit: number;
  /** Realized margin over the current sale price: ((salePrice - totalCost) / salePrice) * 100 */
  actualMarginPercent: number;
  /** Suggested sale price from `totalCost / (1 - targetMarginPercent / 100)` when target margin is valid (0 <= m < 100) */
  suggestedPrice: number | null;
  markupFactor: number;
  isBelowCost: boolean;
}

/**
 * Pure real-time pricing calculator for products.
 * Never mutates the product's published `salePrice` automatically.
 */
export function calculateProductPricing(
  input: ProductPricingInput
): ProductPricingResult {
  const hasSplit =
    input.insumosCost !== undefined || input.componentesCost !== undefined;
  const insumosCost = hasSplit
    ? Math.max(0, roundDecimalPrecision(asNumber(input.insumosCost, 0), 4))
    : Math.max(0, roundDecimalPrecision(asNumber(input.manufacturingCost, 0), 4));
  const componentesCost = hasSplit
    ? Math.max(0, roundDecimalPrecision(asNumber(input.componentesCost, 0), 4))
    : 0;
  const manufacturingCost = hasSplit
    ? roundDecimalPrecision(insumosCost + componentesCost, 4)
    : Math.max(0, roundDecimalPrecision(asNumber(input.manufacturingCost, 0), 4));
  const equipmentWearCost = Math.max(
    0,
    roundDecimalPrecision(asNumber(input.equipmentWearCost, 0), 4)
  );
  const equipmentMaintenanceCost = Math.max(
    0,
    roundDecimalPrecision(asNumber(input.equipmentMaintenanceCost, 0), 4)
  );
  const additionalCosts = Math.max(
    0,
    roundDecimalPrecision(asNumber(input.additionalCosts, 0), 2)
  );
  const laborCost = Math.max(
    0,
    roundDecimalPrecision(asNumber(input.laborCost, 0), 4)
  );
  const totalCost = roundDecimalPrecision(
    manufacturingCost +
      equipmentWearCost +
      equipmentMaintenanceCost +
      additionalCosts +
      laborCost,
    4
  );
  const salePrice = Math.max(
    0,
    roundDecimalPrecision(asNumber(input.salePrice, 0), 2)
  );
  const profit = roundDecimalPrecision(salePrice - totalCost, 2);
  const actualMarginPercent =
    salePrice > 0 ? roundDecimalPrecision((profit / salePrice) * 100, 2) : 0;

  const target = input.targetMarginPercent;
  let suggestedPrice: number | null = null;
  if (typeof target === "number" && Number.isFinite(target) && target >= 0 && target < 100) {
    suggestedPrice =
      totalCost > 0
        ? roundDecimalPrecision(totalCost / (1 - target / 100), 2)
        : 0;
  }

  const markupFactor =
    totalCost > 0 ? roundDecimalPrecision(salePrice / totalCost, 2) : 0;

  return {
    insumosCost,
    componentesCost,
    manufacturingCost,
    equipmentWearCost,
    equipmentMaintenanceCost,
    additionalCosts,
    laborCost,
    totalCost,
    salePrice,
    profit,
    actualMarginPercent,
    suggestedPrice,
    markupFactor,
    isBelowCost: salePrice > 0 && profit < 0,
  };
}

/**
 * Returns the effective unit cost of a product (composition + equipment wear/maintenance + complementary costs + labor).
 */
export function getProductTotalCost(
  product: Partial<Product> | null | undefined,
  manufacturingCost: number,
  options?: {
    equipmentWearCost?: number;
    equipmentMaintenanceCost?: number;
    laborCostOverride?: number;
  }
): number {
  const wear =
    options?.equipmentWearCost !== undefined
      ? Math.max(0, asNumber(options.equipmentWearCost, 0))
      : Math.max(0, asNumber(product?.equipmentWearCost, 0));
  const maint =
    options?.equipmentMaintenanceCost !== undefined
      ? Math.max(0, asNumber(options.equipmentMaintenanceCost, 0))
      : Math.max(0, asNumber(product?.equipmentMaintenanceCost, 0));
  const labor =
    options?.laborCostOverride !== undefined
      ? Math.max(0, asNumber(options.laborCostOverride, 0))
      : Math.max(0, asNumber(product?.laborCost, 0));

  return roundDecimalPrecision(
    Math.max(0, asNumber(manufacturingCost, 0)) +
      wear +
      maint +
      Math.max(0, asNumber(product?.additionalCosts, 0)) +
      labor,
    4
  );
}

/**
 * Builds a clean SKU display label for read-only product SKU inputs.
 */
export function getProductSkuDisplay(code: unknown): string {
  const clean = asString(code).trim();
  return clean || "Gerado automaticamente ao salvar (PRD-XXXX)";
}
