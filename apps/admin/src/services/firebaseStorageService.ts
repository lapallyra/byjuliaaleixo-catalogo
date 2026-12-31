import { buildApiUrl } from "@lapallyra/api-client";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  IMAGE_PURPOSE_LIMITS_BYTES,
  processImageForUpload,
  validateImageFileLimits,
  type ImageUploadPurpose,
  type ProcessedImageResult,
} from "@lapallyra/domain-rules";
import { getAdminAuthHeaders } from '../utils/adminAuthHeader';

export interface UploadProgress {
  progress: number;
  url: string | null;
  error: string | null;
}

export interface UploadTaskResult {
  promise: Promise<string>;
  task: { cancel: () => void };
}

export const ALLOWED_IMAGE_TYPES = ALLOWED_IMAGE_MIME_TYPES;
export const MAX_UPLOAD_IMAGE_BYTES = IMAGE_PURPOSE_LIMITS_BYTES.general_media; // 20 MB
export const MAX_PERSONALIZATION_IMAGE_BYTES = IMAGE_PURPOSE_LIMITS_BYTES.personalization; // 5 MB
export const MAX_THERMAL_PIX_QR_BYTES = IMAGE_PURPOSE_LIMITS_BYTES.thermal_pix_qr; // 2 MB

/**
 * Centralized, transparency-safe image optimizer for Admin uploads.
 * Never flattens PNG/WebP alpha channels and never converts transparent PNGs to WebP.
 */
export const processAdminImage = async (
  file: File,
  options: {
    purpose?: ImageUploadPurpose;
    maxWidthOrHeight?: number;
    allowWebpConversion?: boolean;
  } = {}
): Promise<ProcessedImageResult> => {
  return processImageForUpload(file, {
    purpose: options.purpose ?? "general_media",
    maxWidthOrHeight: options.maxWidthOrHeight ?? 1800,
    allowWebpConversion: options.allowWebpConversion ?? false,
  });
};

/**
 * Backwards-compatible wrapper used by existing Admin upload callers.
 * Delegates strictly to the centralized transparency-safe processor.
 */
export const compressImage = async (
  file: File,
  options?: { purpose?: ImageUploadPurpose; maxWidthOrHeight?: number; allowWebpConversion?: boolean }
): Promise<File> => {
  const result = await processAdminImage(file, options);
  return result.file;
};

export const uploadImage = (
  file: File,
  path: string,
  onProgress?: (progress: number) => void,
  purpose: ImageUploadPurpose = "general_media"
): UploadTaskResult => {
  let isCancelled = false;
  const cleanPath = path.replace(/^\/+|\/+$/g, '');

  const promise = (async () => {
    const isPdf = file.type === 'application/pdf';
    if (isPdf) {
      if (file.size <= 0 || file.size > MAX_UPLOAD_IMAGE_BYTES) {
        throw new Error('O arquivo PDF deve ter entre 1 byte e 20 MB.');
      }
    } else {
      const limitCheck = validateImageFileLimits(file.size, file.type, purpose);
      if (limitCheck.ok === false) {
        throw new Error(limitCheck.error);
      }
    }

    if (onProgress) onProgress(20);
    const headers = await getAdminAuthHeaders(true);
    if (onProgress) onProgress(50);

    const res = await fetch(buildApiUrl('/api/admin/storage/upload'), {
      method: 'POST',
      headers: {
        ...headers,
        'X-Storage-Path': cleanPath,
        'X-Upload-Purpose': purpose,
        'Content-Type': file.type || 'application/octet-stream',
      },
      body: file,
    });

    if (isCancelled) throw new Error('storage/canceled');

    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Erro ao enviar arquivo.');
    }

    if (onProgress) onProgress(100);
    return data.url as string;
  })();

  const task = {
    cancel: () => {
      isCancelled = true;
    },
  };

  return { promise, task };
};

export const uploadThermalPixQrPng = (
  file: File,
  onProgress?: (progress: number) => void
): { promise: Promise<{ url: string; storagePath: string }>; task: { cancel: () => void } } => {
  let isCancelled = false;
  const storagePath = `pix/thermal/qr_${Date.now()}.png`;

  const promise = (async () => {
    const limitCheck = validateImageFileLimits(file.size, file.type || 'image/png', 'thermal_pix_qr');
    if (limitCheck.ok === false) {
      throw new Error(limitCheck.error);
    }

    if (onProgress) onProgress(25);
    const headers = await getAdminAuthHeaders(true);
    if (onProgress) onProgress(50);

    const res = await fetch(buildApiUrl('/api/admin/storage/upload'), {
      method: 'POST',
      headers: {
        ...headers,
        'X-Storage-Path': storagePath,
        'X-Upload-Purpose': 'thermal_pix_qr',
        'Content-Type': 'image/png',
      },
      body: file,
    });

    if (isCancelled) throw new Error('storage/canceled');

    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Erro ao enviar QR Code PIX.');
    }

    if (onProgress) onProgress(100);
    return { url: data.url as string, storagePath: data.storagePath as string };
  })();

  const task = {
    cancel: () => {
      isCancelled = true;
    },
  };

  return { promise, task };
};

export const deleteStorageByPath = async (storagePath: string) => {
  const clean = String(storagePath || '').trim();
  if (!clean) return;
  try {
    const headers = await getAdminAuthHeaders(true);
    await fetch(buildApiUrl('/api/admin/storage/delete'), {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ storagePath: clean }),
    });
  } catch (error) {
    console.warn('Could not delete storage object:', error);
  }
};

export const deleteImage = async (url: string) => {
  try {
    const headers = await getAdminAuthHeaders(true);
    await fetch(buildApiUrl('/api/admin/storage/delete'), {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ storagePath: url }),
    });
  } catch (error) {
    console.error('Error deleting image:', error);
  }
};
