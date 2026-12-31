import {
  IMAGE_PURPOSE_LIMITS_BYTES,
  processImageForUpload,
  type ImageUploadPurpose,
} from "@lapallyra/domain-rules";

/**
 * Centralized, transparency-safe image compression helper for the public storefront.
 * Preserves PNG/WebP format, alpha channel, and anti-aliased edges for customer uploads.
 */
export async function compressImage(
  file: File,
  options: {
    maxSizeMB?: number;
    maxWidthOrHeight?: number;
    fileType?: string;
    purpose?: ImageUploadPurpose;
    allowWebpConversion?: boolean;
  } = {}
): Promise<File> {
  const purpose: ImageUploadPurpose = options.purpose ?? "personalization";
  const maxSizeBytes =
    typeof options.maxSizeMB === "number" && options.maxSizeMB > 0
      ? Math.min(IMAGE_PURPOSE_LIMITS_BYTES[purpose], Math.round(options.maxSizeMB * 1024 * 1024))
      : IMAGE_PURPOSE_LIMITS_BYTES[purpose];

  const result = await processImageForUpload(file, {
    purpose,
    maxSizeBytes,
    maxWidthOrHeight: options.maxWidthOrHeight ?? 2000,
    allowWebpConversion: options.allowWebpConversion ?? false,
  });

  return result.file;
}
