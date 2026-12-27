import { getAdminAuthHeaders } from '../utils/adminAuthHeader';
import imageCompression from 'browser-image-compression';

export interface UploadProgress {
  progress: number;
  url: string | null;
  error: string | null;
}

export const compressImage = async (file: File): Promise<File> => {
  console.log('Starting compression for:', file.name, file.size);
  const options = {
    maxSizeMB: 0.5,
    maxWidthOrHeight: 1200,
    useWebWorker: true,
    fileType: 'image/webp',
  };
  try {
    const compressed = await imageCompression(file, options);
    console.log('Compression finished, new size:', compressed.size);
    return new File([compressed], file.name.replace(/\.[^/.]+$/, ".webp"), {
      type: 'image/webp',
    });
  } catch (error) {
    console.error('Error compressing image:', error);
    return file;
  }
};

export interface UploadTaskResult {
  promise: Promise<string>;
  task: { cancel: () => void };
}

export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const MAX_UPLOAD_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB

export const uploadImage = (
  file: File,
  path: string,
  onProgress?: (progress: number) => void
): UploadTaskResult => {
  let isCancelled = false;
  const cleanPath = path.replace(/^\/+|\/+$/g, '');

  const promise = (async () => {
    if (onProgress) onProgress(20);
    const headers = await getAdminAuthHeaders(true);
    if (onProgress) onProgress(50);

    const res = await fetch('/api/admin/storage/upload', {
      method: 'POST',
      headers: {
        ...headers,
        'X-Storage-Path': cleanPath,
        'Content-Type': file.type || 'image/webp',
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
    if (onProgress) onProgress(25);
    const headers = await getAdminAuthHeaders(true);
    if (onProgress) onProgress(50);

    const res = await fetch('/api/admin/storage/upload', {
      method: 'POST',
      headers: {
        ...headers,
        'X-Storage-Path': storagePath,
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
    await fetch('/api/admin/storage/delete', {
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
    await fetch('/api/admin/storage/delete', {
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
