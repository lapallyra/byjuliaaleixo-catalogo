import { ref, uploadBytesResumable, getDownloadURL, deleteObject } from 'firebase/storage';
import { storage } from '../lib/firebase';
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
    // Ensure the file is returned as a proper File object with correct type if needed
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
  task: ReturnType<typeof uploadBytesResumable>;
}

export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const MAX_UPLOAD_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB

const generateUniqueUploadSuffix = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  }
  return Math.random().toString(36).slice(2, 14);
};

const getSafeImageExtension = (file: File): string => {
  if (file.type === 'image/webp') return 'webp';
  if (file.type === 'image/png') return 'png';
  if (file.type === 'image/jpeg') return 'jpg';
  const raw = file.name.split('.').pop()?.toLowerCase() || '';
  if (['webp', 'png', 'jpg', 'jpeg'].includes(raw)) return raw === 'jpeg' ? 'jpg' : raw;
  return 'webp';
};

export const uploadImage = (
  file: File,
  path: string,
  onProgress?: (progress: number) => void
): UploadTaskResult => {
  const cleanPath = path.replace(/^\/+|\/+$/g, '');
  const fileExtension = getSafeImageExtension(file);
  const fullPath = `${cleanPath}/${Date.now()}_${generateUniqueUploadSuffix()}.${fileExtension}`;
  console.log('Firebase Storage: Starting upload to path:', fullPath);
  
  const storageRef = ref(storage, fullPath);
  const metadata = {
    contentType: file.type || 'image/webp',
    cacheControl: 'public,max-age=31536000',
  };
  
  const uploadTask = uploadBytesResumable(storageRef, file, metadata);

  const promise = new Promise<string>((resolve, reject) => {
    uploadTask.on(
      'state_changed',
      (snapshot) => {
        const progress =
          snapshot.totalBytes > 0
            ? (snapshot.bytesTransferred / snapshot.totalBytes) * 100
            : 0;
        if (onProgress) onProgress(progress);
      },
      (error) => {
        console.error('Firebase Storage: Upload error:', error.code, error.message, error);
        reject(error);
      },
      async () => {
        try {
          const downloadURL = await getDownloadURL(uploadTask.snapshot.ref);
          resolve(downloadURL);
        } catch (error) {
          console.error('Firebase Storage: Error getting download URL:', error);
          reject(error);
        }
      }
    );
  });

  return { promise, task: uploadTask };
};


export const uploadThermalPixQrPng = (
  file: File,
  onProgress?: (progress: number) => void
): { promise: Promise<{ url: string; storagePath: string }>; task: ReturnType<typeof uploadBytesResumable> } => {
  const storagePath = `pix/thermal/qr_${Date.now()}_${generateUniqueUploadSuffix()}.png`;
  const storageRef = ref(storage, storagePath);
  const metadata = {
    contentType: 'image/png',
    cacheControl: 'public,max-age=31536000',
  };

  const uploadTask = uploadBytesResumable(storageRef, file, metadata);

  const promise = new Promise<{ url: string; storagePath: string }>((resolve, reject) => {
    uploadTask.on(
      'state_changed',
      (snapshot) => {
        const progress =
          snapshot.totalBytes > 0
            ? (snapshot.bytesTransferred / snapshot.totalBytes) * 100
            : 0;
        if (onProgress) onProgress(progress);
      },
      (error) => reject(error),
      async () => {
        try {
          const url = await getDownloadURL(uploadTask.snapshot.ref);
          resolve({ url, storagePath });
        } catch (error) {
          reject(error);
        }
      }
    );
  });

  return { promise, task: uploadTask };
};

export const deleteStorageByPath = async (storagePath: string) => {
  const clean = String(storagePath || '').trim();
  if (!clean || !clean.startsWith('pix/thermal/')) return;
  try {
    await deleteObject(ref(storage, clean));
  } catch (error) {
    console.warn('Could not delete previous thermal PIX QR object:', error);
  }
};

export const deleteImage = async (url: string) => {
  try {
    const imageRef = ref(storage, url);
    await deleteObject(imageRef);
  } catch (error) {
    console.error('Error deleting image:', error);
  }
};
