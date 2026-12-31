import type { AdminModule, PermissionAction, StaffRole } from "./rbac.js";

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  code?: string;
}

export type AuthProviderKind = "firebase" | "supabase";

export interface AdminSessionPayload {
  success: boolean;
  token?: string;
  expiresAt?: number;
  role?: StaffRole;
  email?: string;
  name?: string;
  provider?: AuthProviderKind;
  identityMapId?: string | null;
  pinConfigured?: boolean;
  pinVerified?: boolean;
  permissions?: Partial<Record<AdminModule, PermissionAction[]>>;
  code?: string;
  error?: string;
}

export interface StorageSignedUploadIntentRequest {
  bucketId: "public-catalog" | "public-media" | "private-personalization" | "private-documents";
  objectPath: string;
  declaredMime: string;
  expectedSizeBytes: number;
}

export interface StorageSignedUploadIntentResponse {
  mode: "supabase-signed" | "isolated-local";
  uploadId: string;
  bucketId: string;
  objectPath: string;
  stagingBucketId: string;
  stagingObjectPath: string;
  quarantined: boolean;
  maxBytes: number;
  uploadUrl?: string;
  token?: string;
  confirmToken: string;
  expiresAt: string;
}

export interface ApiHealthResponse {
  ok: boolean;
  service?: string;
  dataSourceMode?: string;
}
