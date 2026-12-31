export type StaffRole = "ADMINISTRADOR" | "ATENDIMENTO" | "PRODUCAO" | "FINANCEIRO";

export type RbacRole = StaffRole | "CUSTOMER";

export type PermissionAction =
  | "read"
  | "create"
  | "update"
  | "soft_delete"
  | "financial";

export type AdminModule =
  | "dashboard"
  | "orders"
  | "customers"
  | "products"
  | "kits"
  | "addons"
  | "inventory"
  | "components"
  | "purchases"
  | "production"
  | "efficiency"
  | "deliveries"
  | "losses_reworks"
  | "finance"
  | "reports"
  | "campaigns"
  | "promotional_campaigns"
  | "commemorative_dates"
  | "collections"
  | "coupons"
  | "gift_lists"
  | "prizes"
  | "feedbacks"
  | "trackable_links"
  | "media"
  | "notifications"
  | "integrations"
  | "storage"
  | "audit"
  | "settings"
  | "users"
  | "backup"
  | "migration";

export const STAFF_ROLES: readonly StaffRole[] = [
  "ADMINISTRADOR",
  "ATENDIMENTO",
  "PRODUCAO",
  "FINANCEIRO",
] as const;

export const SUPER_ADMIN_EMAILS = [
  "juualleixo@gmail.com",
  "lapallyra@gmail.com",
] as const;

export const ROLE_LABELS: Record<StaffRole, string> = {
  ADMINISTRADOR: "Administrador",
  ATENDIMENTO: "Atendimento",
  PRODUCAO: "Produção",
  FINANCEIRO: "Financeiro",
};

const ALL_ACTIONS: readonly PermissionAction[] = [
  "read",
  "create",
  "update",
  "soft_delete",
  "financial",
];

function fullAccess(): PermissionAction[] {
  return [...ALL_ACTIONS];
}

export const PERMISSION_MATRIX: Record<
  StaffRole,
  Partial<Record<AdminModule, readonly PermissionAction[]>>
> = {
  ADMINISTRADOR: {
    dashboard: fullAccess(),
    orders: fullAccess(),
    customers: fullAccess(),
    products: fullAccess(),
    kits: fullAccess(),
    addons: fullAccess(),
    inventory: fullAccess(),
    components: fullAccess(),
    purchases: fullAccess(),
    production: fullAccess(),
    efficiency: fullAccess(),
    deliveries: fullAccess(),
    losses_reworks: fullAccess(),
    finance: fullAccess(),
    reports: fullAccess(),
    campaigns: fullAccess(),
    promotional_campaigns: fullAccess(),
    commemorative_dates: fullAccess(),
    collections: fullAccess(),
    coupons: fullAccess(),
    gift_lists: fullAccess(),
    prizes: fullAccess(),
    feedbacks: fullAccess(),
    trackable_links: fullAccess(),
    media: fullAccess(),
    notifications: fullAccess(),
    integrations: fullAccess(),
    storage: fullAccess(),
    audit: fullAccess(),
    settings: fullAccess(),
    users: fullAccess(),
    backup: fullAccess(),
    migration: fullAccess(),
  },

  ATENDIMENTO: {
    dashboard: ["read"],
    orders: ["read", "create", "update"],
    customers: ["read", "create", "update"],
    products: ["read"],
    kits: ["read"],
    addons: ["read"],
    collections: ["read"],
    campaigns: ["read"],
    promotional_campaigns: ["read"],
    commemorative_dates: ["read"],
    coupons: ["read"],
    gift_lists: ["read", "create", "update"],
    prizes: ["read"],
    feedbacks: ["read", "update"],
    deliveries: ["read", "update"],
    trackable_links: ["read"],
    media: ["read"],
    notifications: ["read", "create"],
    storage: ["read", "create"],
  },

  PRODUCAO: {
    dashboard: ["read"],
    orders: ["read", "update"],
    products: ["read", "create", "update"],
    kits: ["read", "create", "update"],
    addons: ["read", "create", "update"],
    inventory: ["read", "create", "update"],
    components: ["read", "create", "update"],
    purchases: ["read", "create", "update"],
    production: ["read", "create", "update"],
    efficiency: ["read"],
    deliveries: ["read", "update"],
    losses_reworks: ["read", "create", "update"],
    media: ["read"],
    storage: ["read", "create"],
  },

  FINANCEIRO: {
    dashboard: ["read"],
    orders: ["read", "financial"],
    customers: ["read", "update"],
    products: ["read"],
    inventory: ["read"],
    losses_reworks: ["read"],
    finance: ["read", "create", "update", "financial"],
    reports: ["read", "financial"],
    audit: ["read"],
  },
};

export function isStaffRole(role: unknown): role is StaffRole {
  return typeof role === "string" && (STAFF_ROLES as readonly string[]).includes(role);
}

export function normalizeStaffRole(role: unknown): StaffRole | null {
  if (typeof role !== "string") return null;
  const upper = role.trim().toUpperCase();
  if (isStaffRole(upper)) return upper;
  return null;
}

export function isSuperAdminEmail(email?: string | null): boolean {
  if (!email || typeof email !== "string") return false;
  return (SUPER_ADMIN_EMAILS as readonly string[]).includes(email.trim().toLowerCase());
}

export function hasPermission(
  role: StaffRole | null | undefined,
  module: AdminModule,
  action: PermissionAction
): boolean {
  if (!role || !isStaffRole(role)) return false;
  const modulePerms = PERMISSION_MATRIX[role]?.[module];
  if (!modulePerms) return false;
  return modulePerms.includes(action);
}

export function getEffectivePermissions(
  role: StaffRole | null | undefined
): Partial<Record<AdminModule, PermissionAction[]>> {
  if (!role || !isStaffRole(role)) return {};
  const matrix = PERMISSION_MATRIX[role];
  const out: Partial<Record<AdminModule, PermissionAction[]>> = {};
  for (const [mod, actions] of Object.entries(matrix)) {
    if (actions && actions.length > 0) {
      out[mod as AdminModule] = [...actions];
    }
  }
  return out;
}

export const TAB_TO_ADMIN_MODULE: Record<string, AdminModule> = {
  dashboard: "dashboard",
  orders: "orders",
  "novo-pedido": "orders",
  clients: "customers",
  "novo-cliente": "customers",
  products: "products",
  kits: "kits",
  addons: "addons",
  inventory: "inventory",
  "novo-insumo": "inventory",
  componentes: "components",
  purchases: "purchases",
  "nova-compra": "purchases",
  control_center: "production",
  efficiency: "efficiency",
  deliveries: "deliveries",
  auditoria: "losses_reworks",
  financeiro: "finance",
  funnel: "finance",
  reports: "reports",
  campaigns: "campaigns",
  "promotional-campaigns": "promotional_campaigns",
  "commemorative-dates": "commemorative_dates",
  collections: "collections",
  coupons: "coupons",
  "gift-lists": "gift_lists",
  prizes: "prizes",
  feedbacks: "feedbacks",
  "trackable-links": "trackable_links",
  "media-center": "media",
  notifications: "notifications",
  integrations: "integrations",
  "activity-logs": "audit",
  settings: "settings",
  users: "users",
  backup: "backup",
  migration: "migration",
};

export function canAccessAdminTab(
  role: StaffRole | null | undefined,
  tabId: string
): boolean {
  const mod = TAB_TO_ADMIN_MODULE[tabId];
  if (!mod) return role === "ADMINISTRADOR";
  return hasPermission(role, mod, "read");
}
