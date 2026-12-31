import crypto from "node:crypto";
import { dbAdmin, hasAdminCredentials } from "../../config/firebaseAdmin.js";
import { isSuperAdminEmail, normalizeStaffRole } from "@lapallyra/contracts";
import type {
  AdminUserIdentityRecord,
  AppearanceSettingsInput,
  AppearanceSettingsRecord,
  AuditLogInput,
  CompanyRecord,
  ComponentCompositionItemInput,
  CustomerIdentityResolution,
  CustomerRecordWithRelations,
  CustomerUpsertInput,
  EquipmentRecord,
  EquipmentUpsertInput,
  IAuthRepository,
  ICompanyRepository,
  ICustomerRepository,
  IFinanceRepository,
  IIntegrationRepository,
  IInventoryRepository,
  ILegacyMappingRepository,
  IOrderRepository,
  IProductRepository,
  IProductionLossRepository,
  IRepositoryRegistry,
  InsumoRecord,
  InsumoUpsertInput,
  LegacyIdentityLinkInput,
  LegacyIdentityLinkRecord,
  LegacyMappingInput,
  LegacyMappingRecord,
  MercadoPagoSettlementInput,
  MercadoPagoSettlementResult,
  OrderCostSnapshotRecord,
  OrderCostSnapshotUpsertInput,
  OrderCreateInput,
  OrderPaymentCreateInput,
  OrderPaymentRecord,
  OrderRecordWithDetails,
  PjDepartmentInput,
  ProductRecordWithDetails,
  ProductUpsertGraphInput,
  ProductionLossCreateInput,
  ProductionLossRecord,
  PurchaseOrderReceiveInput,
  StockMovementCreateInput,
  StockMovementRecord,
  TrackableLinkHitInput,
  UnitConversionResult,
} from "../types.js";

const HISTORICAL_COMPANIES_FALLBACK: CompanyRecord[] = [
  {
    id: "madrinha",
    displayName: "Madrinha dos Personalizados",
    shortName: "Madrinha",
    orderPrefix: "MD",
    isPrimary: true,
    isHistorical: true,
    active: true,
  },
  {
    id: "lapallyra",
    displayName: "LA PALLYRA",
    shortName: "LA PALLYRA",
    orderPrefix: "MD",
    isPrimary: false,
    isHistorical: false,
    active: true,
  },
  {
    id: "pallyra",
    displayName: "Pallyra",
    shortName: "Pallyra",
    orderPrefix: "MD",
    isPrimary: false,
    isHistorical: true,
    active: true,
  },
  {
    id: "guennita",
    displayName: "Guennita",
    shortName: "Guennita",
    orderPrefix: "MD",
    isPrimary: false,
    isHistorical: true,
    active: true,
  },
  {
    id: "mimada",
    displayName: "Mimada",
    shortName: "Mimada",
    orderPrefix: "MD",
    isPrimary: false,
    isHistorical: true,
    active: true,
  },
  {
    id: "tuttymimo",
    displayName: "Tutty Mimo",
    shortName: "Tutty Mimo",
    orderPrefix: "MD",
    isPrimary: false,
    isHistorical: true,
    active: true,
  },
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FirestoreLikeDb = any;

function toMoney(val: string | number | null | undefined): string {
  const num = Number(val ?? 0);
  return (Number.isFinite(num) ? num : 0).toFixed(2);
}

function toCost6(val: string | number | null | undefined): string {
  const num = Number(val ?? 0);
  return (Number.isFinite(num) ? num : 0).toFixed(6);
}

function toQty3(val: string | number | null | undefined): string {
  const num = Number(val ?? 0);
  return (Number.isFinite(num) ? num : 0).toFixed(3);
}

function normalizeDocDigits(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, "");
  return digits.length > 0 ? digits : null;
}

function normalizeDeptKey(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

const STANDARD_UNIT_CONVERSIONS: Record<string, number> = {
  "m->cm": 100,
  "cm->m": 0.01,
  "m->mm": 1000,
  "mm->m": 0.001,
  "cm->mm": 10,
  "mm->cm": 0.1,
  "kg->g": 1000,
  "g->kg": 0.001,
  "l->ml": 1000,
  "ml->l": 0.001,
  "h->min": 60,
  "min->h": 1 / 60,
  "horas->minutos": 60,
  "minutos->horas": 1 / 60,
  "dz->un": 12,
  "un->dz": 1 / 12,
  "cx->un": 1,
};

function mapFirestoreCustomer(id: string, data: Record<string, any>): CustomerRecordWithRelations {
  const contacts = Array.isArray(data.contacts) ? data.contacts : [];
  const addresses = Array.isArray(data.addresses) ? data.addresses : [];
  const dept = typeof data.department === "string" ? data.department : null;
  return {
    id,
    legacyFirebaseId: id,
    code: String(data.code || id),
    companyId: String(data.companyId || "madrinha"),
    personType: data.personType === "PJ" || data.tipo === "PJ" ? "PJ" : "PF",
    name: String(data.name || data.nome || ""),
    legalName: data.legalName || data.razaoSocial || null,
    tradeName: data.tradeName || data.nomeFantasia || null,
    cpfCnpj: data.cpfCnpj || data.cpf || data.cnpj || null,
    department: dept,
    departmentKey: data.departmentKey || normalizeDeptKey(dept),
    responsibleName: data.responsibleName || null,
    phone: data.phone || data.telefone || null,
    email: data.email || null,
    status: String(data.status || "Ativo"),
    totalSpent: toMoney(data.totalSpent),
    ordersCount: Number(data.ordersCount || 0),
    pendingBalance: toMoney(data.pendingBalance),
    contacts: contacts.map((c: any, idx: number) => ({
      id: String(c?.id || `${id}_c_${idx}`),
      name: c?.name ?? null,
      phone: String(c?.phone || ""),
      email: c?.email ?? null,
      contactType: String(c?.type || c?.contactType || "Principal"),
      isMain: Boolean(c?.isMain),
    })),
    addresses: addresses.map((a: any, idx: number) => ({
      id: String(a?.id || `${id}_a_${idx}`),
      alias: a?.alias ?? null,
      zipCode: String(a?.zipCode || a?.cep || ""),
      street: String(a?.street || a?.logradouro || ""),
      number: String(a?.number || a?.numero || ""),
      neighborhood: String(a?.neighborhood || a?.bairro || ""),
      city: String(a?.city || a?.cidade || ""),
      state: String(a?.state || a?.uf || ""),
      isMain: Boolean(a?.isMain),
    })),
  };
}

class FirebaseCompanyRepository implements ICompanyRepository {
  async listAll(): Promise<CompanyRecord[]> {
    return HISTORICAL_COMPANIES_FALLBACK;
  }

  async findById(id: string): Promise<CompanyRecord | null> {
    return HISTORICAL_COMPANIES_FALLBACK.find((c) => c.id === id) ?? null;
  }
}

class FirebaseLegacyMappingRepository implements ILegacyMappingRepository {
  constructor(private readonly db: FirestoreLikeDb) {}

  async registerMapping(input: LegacyMappingInput): Promise<LegacyMappingRecord> {
    const docId = `${input.firebaseCollection.replace(/\//g, "__")}::${input.firebaseDocId.replace(/\//g, "__")}`;
    const migratedAt = new Date();
    const payload = {
      firebaseCollection: input.firebaseCollection,
      firebaseDocId: input.firebaseDocId,
      postgresTable: input.postgresTable,
      postgresRecordId: input.postgresRecordId,
      companyId: input.companyId ?? null,
      legacyCode: input.legacyCode ?? null,
      metadata: input.metadata ?? null,
      migratedAt: migratedAt.toISOString(),
    };
    await this.db.collection("legacy_firebase_mappings").doc(docId).set(payload, { merge: true });
    return {
      id: docId,
      firebaseCollection: input.firebaseCollection,
      firebaseDocId: input.firebaseDocId,
      postgresTable: input.postgresTable,
      postgresRecordId: input.postgresRecordId,
      companyId: input.companyId ?? null,
      legacyCode: input.legacyCode ?? null,
      metadata: input.metadata ?? null,
      migratedAt,
    };
  }

  async findByFirebaseId(
    firebaseCollection: string,
    firebaseDocId: string
  ): Promise<LegacyMappingRecord | null> {
    const docId = `${firebaseCollection.replace(/\//g, "__")}::${firebaseDocId.replace(/\//g, "__")}`;
    const snap = await this.db.collection("legacy_firebase_mappings").doc(docId).get();
    if (!snap.exists) return null;
    const d = snap.data() || {};
    return {
      id: snap.id,
      firebaseCollection: String(d.firebaseCollection || firebaseCollection),
      firebaseDocId: String(d.firebaseDocId || firebaseDocId),
      postgresTable: String(d.postgresTable || ""),
      postgresRecordId: String(d.postgresRecordId || ""),
      companyId: d.companyId ?? null,
      legacyCode: d.legacyCode ?? null,
      metadata: (d.metadata as Record<string, unknown>) ?? null,
      migratedAt: d.migratedAt ? new Date(String(d.migratedAt)) : new Date(),
    };
  }
}

class FirebaseCustomerRepository implements ICustomerRepository {
  constructor(private readonly db: FirestoreLikeDb) {}

  async upsertFromLegacy(input: CustomerUpsertInput): Promise<CustomerRecordWithRelations> {
    const cleanDoc = normalizeDocDigits(input.cpfCnpj);
    const deptKey = normalizeDeptKey(input.department);
    const id = input.legacyFirebaseId?.trim() || `cust_${crypto.randomBytes(8).toString("hex")}`;
    const nowIso = new Date().toISOString();

    const payload: Record<string, any> = {
      code: input.code,
      companyId: input.companyId || "madrinha",
      authUid: input.authUid ?? null,
      personType: input.personType,
      name: input.name,
      legalName: input.legalName ?? null,
      tradeName: input.tradeName ?? null,
      cpfCnpj: cleanDoc,
      department: input.department ?? null,
      departmentKey: deptKey,
      parentCnpj: normalizeDocDigits(input.parentCnpj) ?? (input.personType === "PJ" ? cleanDoc : null),
      responsibleName: input.responsibleName ?? null,
      phone: input.phone ?? null,
      email: input.email ? input.email.trim().toLowerCase() : null,
      birthDate: input.birthDate ?? null,
      status: input.status || "Ativo",
      notes: input.notes ?? null,
      contacts: (input.contacts || []).map((c, idx) => ({
        id: c.legacyContactId || `${id}_c_${idx}`,
        name: c.name ?? null,
        phone: c.phone,
        email: c.email ?? null,
        contactType: c.contactType || "Principal",
        isMain: Boolean(c.isMain),
      })),
      addresses: (input.addresses || []).map((a, idx) => ({
        id: a.legacyAddressId || `${id}_a_${idx}`,
        alias: a.alias ?? null,
        zipCode: a.zipCode,
        street: a.street,
        number: a.number,
        complement: a.complement ?? null,
        neighborhood: a.neighborhood,
        city: a.city,
        state: a.state,
        isMain: Boolean(a.isMain),
      })),
      updatedAt: nowIso,
    };

    const ref = this.db.collection("customers").doc(id);
    const existing = await ref.get();
    if (!existing.exists) {
      payload.totalSpent = 0;
      payload.ordersCount = 0;
      payload.pendingBalance = 0;
      payload.createdAt = nowIso;
    }
    await ref.set(payload, { merge: true });
    const after = await ref.get();
    return mapFirestoreCustomer(after.id, after.data() || payload);
  }

  async createPjDepartment(input: PjDepartmentInput): Promise<CustomerRecordWithRelations> {
    const cleanCnpj = normalizeDocDigits(input.cpfCnpj);
    const deptKey = normalizeDeptKey(input.department);
    if (!cleanCnpj || !deptKey) {
      throw new Error("Departamento PJ exige CNPJ e nome do departamento válidos.");
    }

    // Garante isolamento e unicidade por (cpfCnpj, departmentKey)
    const existingByCnpj = await this.db
      .collection("customers")
      .where("cpfCnpj", "==", cleanCnpj)
      .get();
    const conflict = existingByCnpj.docs.find((d: any) => {
      const data = d.data() || {};
      const existingDeptKey = data.departmentKey || normalizeDeptKey(data.department);
      return data.personType === "PJ" && existingDeptKey === deptKey;
    });
    if (conflict) {
      throw new Error(
        `Departamento PJ '${input.department}' já cadastrado para o CNPJ ${cleanCnpj}.`
      );
    }

    return this.upsertFromLegacy({
      legacyFirebaseId: input.legacyFirebaseId,
      code: input.code,
      companyId: input.companyId || "madrinha",
      personType: "PJ",
      name: input.name,
      legalName: input.legalName,
      tradeName: input.tradeName,
      cpfCnpj: cleanCnpj,
      department: input.department,
      parentCnpj: cleanCnpj,
      responsibleName: input.responsibleName,
      phone: input.phone,
      email: input.email,
      status: input.status || "Ativo",
      contacts: input.contacts,
      addresses: input.addresses,
    });
  }

  async findByCnpj(cpfCnpj: string): Promise<CustomerRecordWithRelations[]> {
    const clean = normalizeDocDigits(cpfCnpj) || cpfCnpj;
    const snap = await this.db.collection("customers").where("cpfCnpj", "==", clean).get();
    return snap.docs.map((doc: any) => mapFirestoreCustomer(doc.id, doc.data() || {}));
  }

  async findByIdWithRelations(id: string): Promise<CustomerRecordWithRelations | null> {
    const snap = await this.db.collection("customers").doc(id).get();
    if (!snap.exists) return null;
    return mapFirestoreCustomer(snap.id, snap.data() || {});
  }
}

class FirebaseProductRepository implements IProductRepository {
  constructor(private readonly db: FirestoreLikeDb) {}

  async upsertProductGraph(input: ProductUpsertGraphInput): Promise<ProductRecordWithDetails> {
    const id = input.legacyFirebaseId?.trim() || `prod_${crypto.randomBytes(8).toString("hex")}`;
    const nowIso = new Date().toISOString();

    const variationGroups = (input.variationGroups || []).map((vg, gIdx) => ({
      id: vg.legacyVariationId || `${id}_vg_${gIdx}`,
      name: vg.name,
      unit: vg.unit ?? null,
      selectionType: vg.selectionType || "single",
      isBasePriceGroup: Boolean(vg.isBasePriceGroup),
      displayOrder: vg.displayOrder ?? gIdx,
      options: (vg.options || []).map((opt, oIdx) => ({
        id: opt.legacyOptionId || `${id}_vg_${gIdx}_opt_${oIdx}`,
        name: opt.name,
        description: opt.description ?? null,
        priceMode: opt.priceMode || "none",
        priceDelta: toMoney(opt.priceDelta),
        ownPrice: opt.ownPrice !== undefined && opt.ownPrice !== null ? toMoney(opt.ownPrice) : null,
        stockControlled: Boolean(opt.stockControlled),
        stock: Number(opt.stock || 0),
        sku: opt.sku ?? null,
        displayOrder: opt.displayOrder ?? oIdx,
      })),
    }));

    const wholesaleTiers = (input.wholesaleTiers || []).map((t, idx) => ({
      id: t.legacyTierId || `${id}_wt_${idx}`,
      minQty: t.minQty,
      maxQty: t.maxQty ?? null,
      unitPrice: toMoney(t.unitPrice),
      productionDays: t.productionDays ?? null,
    }));

    const kitItems = (input.kitItems || []).map((k, idx) => ({
      id: `${id}_kit_${idx}`,
      componentKind: k.componentKind,
      targetProductId: k.targetProductId ?? null,
      targetAddonId: k.targetAddonId ?? null,
      targetLegacyId: k.targetLegacyId,
      quantity: toQty3(k.quantity),
      isOptional: Boolean(k.isOptional),
      displayOrder: k.displayOrder ?? idx,
    }));

    const payload = {
      code: input.code,
      companyId: input.companyId || "madrinha",
      productName: input.productName,
      slug: input.slug ?? null,
      description: input.description || "",
      productTypeKind: input.productTypeKind || "fabricado",
      saleMode: input.saleMode || "varejo",
      isWholesaleEnabled: Boolean(input.isWholesaleEnabled),
      retailPrice: Number(toMoney(input.retailPrice)),
      wholesalePrice: Number(toMoney(input.wholesalePrice)),
      wholesaleMinQty: input.wholesaleMinQty ?? 1,
      currentPrice: Number(toMoney(input.currentPrice)),
      originalPrice: Number(toMoney(input.originalPrice ?? input.currentPrice)),
      categoryId: input.categoryId ?? null,
      subcategoryId: input.subcategoryId ?? null,
      productTypeId: input.productTypeId ?? null,
      category: input.legacyCategory || "",
      subcategory: input.legacySubcategory || "",
      productType: input.legacyProductType ?? null,
      isKit: Boolean(input.isKit),
      kitType: input.kitType ?? null,
      stock: Number(input.stock || 0),
      variations: variationGroups,
      wholesaleTiers,
      availableAddonIds: input.addonIds || [],
      kitItems,
      updatedAt: nowIso,
    };

    const ref = this.db.collection("products").doc(id);
    const snap = await ref.get();
    await ref.set(snap.exists ? payload : { ...payload, createdAt: nowIso }, { merge: true });

    return {
      id,
      legacyFirebaseId: id,
      code: input.code,
      companyId: payload.companyId,
      productName: input.productName,
      saleMode: payload.saleMode,
      retailPrice: toMoney(input.retailPrice),
      wholesalePrice: toMoney(input.wholesalePrice),
      currentPrice: toMoney(input.currentPrice),
      isKit: payload.isKit,
      kitType: payload.kitType,
      variationGroups: variationGroups.map((g) => ({
        id: g.id,
        name: g.name,
        selectionType: g.selectionType,
        options: g.options.map((o) => ({
          id: o.id,
          name: o.name,
          priceMode: o.priceMode,
          priceDelta: o.priceDelta,
          ownPrice: o.ownPrice,
          stock: o.stock,
        })),
      })),
      wholesaleTiers,
      addonIds: payload.availableAddonIds,
      kitItems: kitItems.map((k) => ({
        id: k.id,
        componentKind: k.componentKind,
        targetProductId: k.targetProductId,
        targetAddonId: k.targetAddonId,
        targetLegacyId: k.targetLegacyId,
        quantity: k.quantity,
      })),
    };
  }

  async findByIdWithDetails(id: string): Promise<ProductRecordWithDetails | null> {
    const snap = await this.db.collection("products").doc(id).get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    const rawVars = Array.isArray(data.variations) ? data.variations : [];
    const rawTiers = Array.isArray(data.wholesaleTiers) ? data.wholesaleTiers : [];
    const rawKits = Array.isArray(data.kitItems) ? data.kitItems : [];
    return {
      id: snap.id,
      legacyFirebaseId: snap.id,
      code: String(data.code || snap.id),
      companyId: String(data.companyId || "madrinha"),
      productName: String(data.productName || data.name || ""),
      saleMode: String(data.saleMode || "varejo"),
      retailPrice: toMoney(data.retailPrice ?? data.currentPrice),
      wholesalePrice: toMoney(data.wholesalePrice),
      currentPrice: toMoney(data.currentPrice),
      isKit: Boolean(data.isKit),
      kitType: data.kitType || null,
      variationGroups: rawVars.map((g: any, gIdx: number) => ({
        id: String(g.id || `${snap.id}_vg_${gIdx}`),
        name: String(g.name || ""),
        selectionType: String(g.selectionType || "single"),
        options: (Array.isArray(g.options) ? g.options : []).map((o: any, oIdx: number) => ({
          id: String(o.id || `${snap.id}_opt_${gIdx}_${oIdx}`),
          name: String(o.name || ""),
          priceMode: String(o.priceMode || "none"),
          priceDelta: toMoney(o.priceDelta),
          ownPrice: o.ownPrice !== undefined && o.ownPrice !== null ? toMoney(o.ownPrice) : null,
          stock: Number(o.stock || 0),
        })),
      })),
      wholesaleTiers: rawTiers.map((t: any, idx: number) => ({
        id: String(t.id || `${snap.id}_wt_${idx}`),
        minQty: Number(t.minQty || 1),
        maxQty: t.maxQty !== undefined && t.maxQty !== null ? Number(t.maxQty) : null,
        unitPrice: toMoney(t.unitPrice),
        productionDays: t.productionDays ?? null,
      })),
      addonIds: Array.isArray(data.availableAddonIds) ? data.availableAddonIds : [],
      kitItems: rawKits.map((k: any, idx: number) => ({
        id: String(k.id || `${snap.id}_kit_${idx}`),
        componentKind: String(k.componentKind || "product"),
        targetProductId: k.targetProductId ?? null,
        targetAddonId: k.targetAddonId ?? null,
        targetLegacyId: String(k.targetLegacyId || ""),
        quantity: toQty3(k.quantity ?? 1),
      })),
    };
  }
}

class FirebaseOrderRepository implements IOrderRepository {
  constructor(private readonly db: FirestoreLikeDb) {}

  async createOrderWithUnitsAndPersonalizations(
    input: OrderCreateInput
  ): Promise<OrderRecordWithDetails> {
    if (input.idempotencyKeyHash) {
      const existingByIdem = await this.db
        .collection("orders")
        .where("idempotencyKeyHash", "==", input.idempotencyKeyHash)
        .limit(1)
        .get();
      if (!existingByIdem.empty) {
        const found = await this.findOrderDetails(existingByIdem.docs[0].id);
        if (found) return found;
      }
    }

    const orderId = input.legacyFirebaseId?.trim() || `ord_${crypto.randomBytes(8).toString("hex")}`;
    const createdAt = new Date();
    const subtotalStr = toMoney(input.subtotal);
    const discountStr = toMoney(input.discount);
    const shippingStr = toMoney(input.shippingCost);
    const totalStr = toMoney(input.total);
    const paidStr = toMoney(input.paidAmount);
    const remainingStr =
      input.remainingAmount !== undefined
        ? toMoney(input.remainingAmount)
        : toMoney(Math.max(0, Number(totalStr) - Number(paidStr)));

    const itemsOut: OrderRecordWithDetails["items"] = [];
    const unitsOut: OrderRecordWithDetails["units"] = [];
    const persOut: OrderRecordWithDetails["personalizations"] = [];

    input.items.forEach((item, lineIdx) => {
      const itemId = `${orderId}_item_${lineIdx}`;
      itemsOut.push({
        id: itemId,
        productId: item.productId ?? null,
        productNameSnapshot: item.productNameSnapshot,
        productSnapshot: item.productSnapshot,
        quantity: item.quantity,
        baseUnitPrice: toMoney(item.baseUnitPrice),
        addonsTotal: toMoney(item.addonsTotal),
        totalItem: toMoney(item.totalItem),
      });

      const itemUnits: Array<{ id: string; unitIndex: number }> = [];
      for (let u = 1; u <= item.quantity; u++) {
        const override = item.units?.find((x) => x.unitIndex === u);
        const unitId = `${itemId}_u_${u}`;
        unitsOut.push({
          id: unitId,
          orderItemId: itemId,
          unitIndex: u,
          unitCode: override?.unitCode ?? `${input.orderCode}-${lineIdx + 1}-${u}`,
          label: override?.label || `Unidade ${u}`,
          gender: override?.gender || "unclassified",
          checklistCompleted: false,
        });
        itemUnits.push({ id: unitId, unitIndex: u });
      }

      (item.personalizations || []).forEach((p, pIdx) => {
        const persId = `${itemId}_pers_${pIdx}`;
        const targetIndices =
          p.applicationScope === "collective"
            ? itemUnits.map((u) => u.unitIndex)
            : p.targetUnitIndices && p.targetUnitIndices.length > 0
              ? p.targetUnitIndices
              : itemUnits.map((u) => u.unitIndex);

        const linkedUnits = targetIndices
          .map((uIdx) => {
            const match = itemUnits.find((u) => u.unitIndex === uIdx);
            if (!match) return null;
            return {
              orderItemUnitId: match.id,
              unitIndex: match.unitIndex,
              customValueOverride: p.unitOverrides?.[uIdx] ?? null,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        persOut.push({
          id: persId,
          orderItemId: itemId,
          applicationScope: p.applicationScope,
          fieldKey: p.fieldKey,
          fieldType: p.fieldType || "text",
          label: p.label,
          textValue: p.textValue ?? null,
          fileId: p.fileId ?? null,
          linkedUnits,
        });
      });
    });

    const versionId = `${orderId}_v1`;
    const versionsOut = [
      {
        id: versionId,
        versionNumber: 1,
        author: input.source === "admin" ? "Admin" : "Cliente",
        comment: "Versão inicial do pedido",
      },
    ];

    const orderDoc = {
      orderCode: input.orderCode,
      companyId: input.companyId || "madrinha",
      customerId: input.customerId,
      operationType: input.operationType || "sale",
      source: input.source || "catalog",
      status: input.status || "novo pedido",
      paymentStatus: input.paymentStatus || "pending",
      paymentMethod: input.paymentMethod ?? null,
      deliveryType: input.deliveryType || "retirada",
      subtotal: Number(subtotalStr),
      discount: Number(discountStr),
      shippingCost: Number(shippingStr),
      total: Number(totalStr),
      paidAmount: Number(paidStr),
      remainingAmount: Number(remainingStr),
      deliveryDate: input.deliveryDate || "",
      currentVersion: 1,
      customerSnapshot: input.customerSnapshot,
      observations: input.observations || "",
      idempotencyKeyHash: input.idempotencyKeyHash ?? null,
      items: itemsOut,
      units: unitsOut,
      personalizations: persOut,
      createdAt: createdAt.toISOString(),
      updatedAt: createdAt.toISOString(),
    };

    const ref = this.db.collection("orders").doc(orderId);
    await ref.set(orderDoc);
    await ref.collection("versions").doc(versionId).set({
      versionNumber: 1,
      author: versionsOut[0].author,
      comment: versionsOut[0].comment,
      snapshot: orderDoc,
      createdAt: createdAt.toISOString(),
    });

    return {
      order: {
        id: orderId,
        legacyFirebaseId: orderId,
        orderCode: input.orderCode,
        companyId: orderDoc.companyId,
        customerId: input.customerId,
        status: orderDoc.status,
        subtotal: subtotalStr,
        discount: discountStr,
        shippingCost: shippingStr,
        total: totalStr,
        paidAmount: paidStr,
        remainingAmount: remainingStr,
        currentVersion: 1,
        customerSnapshot: input.customerSnapshot,
        createdAt,
      },
      versions: versionsOut,
      items: itemsOut,
      units: unitsOut,
      personalizations: persOut,
    };
  }

  async findOrderDetails(orderId: string): Promise<OrderRecordWithDetails | null> {
    const ref = this.db.collection("orders").doc(orderId);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    const vSnap = await ref.collection("versions").get();
    const versions = vSnap.docs.map((d: any) => {
      const vd = d.data() || {};
      return {
        id: d.id,
        versionNumber: Number(vd.versionNumber || 1),
        author: String(vd.author || "Sistema"),
        comment: vd.comment ?? null,
      };
    });

    return {
      order: {
        id: snap.id,
        legacyFirebaseId: snap.id,
        orderCode: String(data.orderCode || data.code || snap.id),
        companyId: String(data.companyId || "madrinha"),
        customerId: String(data.customerId || ""),
        status: String(data.status || "novo pedido"),
        subtotal: toMoney(data.subtotal),
        discount: toMoney(data.discount),
        shippingCost: toMoney(data.shippingCost),
        total: toMoney(data.total),
        paidAmount: toMoney(data.paidAmount),
        remainingAmount: toMoney(data.remainingAmount),
        currentVersion: Number(data.currentVersion || 1),
        customerSnapshot: (data.customerSnapshot || {}) as Record<string, unknown>,
        createdAt: data.createdAt?.toDate
          ? data.createdAt.toDate()
          : data.createdAt
            ? new Date(String(data.createdAt))
            : new Date(),
      },
      versions,
      items: Array.isArray(data.items) ? data.items : [],
      units: Array.isArray(data.units) ? data.units : [],
      personalizations: Array.isArray(data.personalizations) ? data.personalizations : [],
    };
  }
}

class FirebaseInventoryRepository implements IInventoryRepository {
  constructor(private readonly db: FirestoreLikeDb) {}

  async convertQuantity(
    quantity: string | number,
    fromUnit: string,
    toUnit: string
  ): Promise<UnitConversionResult> {
    const qty = Number(quantity);
    const from = fromUnit.trim().toLowerCase();
    const to = toUnit.trim().toLowerCase();
    if (from === to) {
      return {
        fromUnit,
        toUnit,
        factor: toCost6(1),
        inputQuantity: toCost6(qty),
        convertedQuantity: toCost6(qty),
      };
    }
    const factor = STANDARD_UNIT_CONVERSIONS[`${from}->${to}`];
    if (factor === undefined) {
      throw new Error(`Conversão de unidade não cadastrada: ${fromUnit} -> ${toUnit}`);
    }
    return {
      fromUnit,
      toUnit,
      factor: toCost6(factor),
      inputQuantity: toCost6(qty),
      convertedQuantity: toCost6(qty * factor),
    };
  }

  async upsertInsumo(input: InsumoUpsertInput): Promise<InsumoRecord> {
    const classification = input.classification || "insumo";
    const colName = classification === "componente" ? "componentes" : "insumos";
    const id = input.legacyFirebaseId?.trim() || `ins_${crypto.randomBytes(8).toString("hex")}`;
    const nowIso = new Date().toISOString();

    const payload = {
      code: input.code,
      companyId: input.companyId || "madrinha",
      name: input.name,
      classification,
      isManufactured: Boolean(input.isManufactured || classification === "componente"),
      productionMode: input.productionMode || "estoque",
      recipeYield: Number(input.recipeYield ?? 1),
      unit: input.unit || "un",
      quantity: Number(input.quantity ?? 0),
      minQuantity: Number(input.minQuantity ?? 0),
      criticalLimit: Number(input.criticalLimit ?? 0),
      unitCost: Number(toCost6(input.unitCost ?? 0)),
      computedRecipeTotalCost: Number(toCost6(0)),
      supplierId: input.supplierId ?? null,
      supplierName: input.supplierName ?? null,
      brand: input.brand ?? null,
      description: input.description ?? null,
      updatedAt: nowIso,
    };

    const ref = this.db.collection(colName).doc(id);
    const snap = await ref.get();
    await ref.set(snap.exists ? payload : { ...payload, createdAt: nowIso }, { merge: true });

    return {
      id,
      legacyFirebaseId: id,
      code: payload.code,
      companyId: payload.companyId,
      name: payload.name,
      classification: payload.classification,
      isManufactured: payload.isManufactured,
      unit: payload.unit,
      quantity: toCost6(payload.quantity),
      unitCost: toCost6(payload.unitCost),
      computedRecipeTotalCost: toCost6(payload.computedRecipeTotalCost),
    };
  }

  private async findInsumoDocRef(id: string) {
    for (const col of ["insumos", "componentes"]) {
      const ref = this.db.collection(col).doc(id);
      const snap = await ref.get();
      if (snap.exists) return { ref, snap, col };
    }
    return null;
  }

  async setComponentComposition(
    parentComponentId: string,
    items: ComponentCompositionItemInput[]
  ): Promise<{ computedRecipeTotalCost: string; unitCost: string }> {
    const parent = await this.findInsumoDocRef(parentComponentId);
    if (!parent) {
      throw new Error(`Componente não encontrado: ${parentComponentId}`);
    }
    if (items.some((i) => i.childInsumoId === parentComponentId)) {
      throw new Error("Composição circular detectada: um componente não pode depender de si mesmo.");
    }

    let totalCost = 0;
    const normalizedItems = [];
    for (const item of items) {
      const child = await this.findInsumoDocRef(item.childInsumoId);
      if (!child) throw new Error(`Insumo filho não encontrado: ${item.childInsumoId}`);
      const childData = child.snap.data() || {};
      const childComps = Array.isArray(childData.composition) ? childData.composition : [];
      if (childComps.some((c: any) => c.childInsumoId === parentComponentId)) {
        throw new Error("Ciclo detectado na árvore de composição de componentes.");
      }

      const conv = await this.convertQuantity(
        item.quantity,
        item.unit,
        String(childData.unit || item.unit)
      );
      const lineCost = Number(conv.convertedQuantity) * Number(childData.unitCost || 0);
      totalCost += lineCost;
      normalizedItems.push({
        childInsumoId: item.childInsumoId,
        quantity: Number(item.quantity),
        unit: item.unit,
        convertedQuantity: Number(conv.convertedQuantity),
        lineCost: Number(toCost6(lineCost)),
        displayOrder: item.displayOrder ?? 0,
      });
    }

    const parentData = parent.snap.data() || {};
    const recipeYield = Math.max(0.000001, Number(parentData.recipeYield || 1));
    const computedRecipeTotalCost = toCost6(totalCost);
    const unitCost = toCost6(totalCost / recipeYield);

    await parent.ref.set(
      {
        composition: normalizedItems,
        computedRecipeTotalCost: Number(computedRecipeTotalCost),
        unitCost: Number(unitCost),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    return { computedRecipeTotalCost, unitCost };
  }

  async recordStockMovement(
    input: StockMovementCreateInput
  ): Promise<{ movement: StockMovementRecord; alreadyExisted: boolean }> {
    const movCol = input.legacyCollection || "insumo_movements";
    if (input.idempotencyKey) {
      const existing = await this.db
        .collection(movCol)
        .where("idempotencyKey", "==", input.idempotencyKey)
        .limit(1)
        .get();
      if (!existing.empty) {
        const d = existing.docs[0].data() || {};
        return {
          alreadyExisted: true,
          movement: {
            id: existing.docs[0].id,
            insumoId: String(d.insumoId || input.insumoId),
            orderId: d.orderId ?? null,
            type: String(d.type || input.type),
            movementCategory: String(d.movementCategory || input.type),
            quantity: toCost6(d.quantity),
            previousQuantity: toCost6(d.previousQuantity),
            newQuantity: toCost6(d.newQuantity),
            unit: String(d.unit || "un"),
            unitCostSnapshot: toCost6(d.unitCostSnapshot),
            totalCostSnapshot: toCost6(d.totalCostSnapshot),
            idempotencyKey: d.idempotencyKey ?? null,
            occurredAt: d.occurredAt ? new Date(String(d.occurredAt)) : new Date(),
          },
        };
      }
    }

    const found = await this.findInsumoDocRef(input.insumoId);
    if (!found) {
      throw new Error(`Insumo não encontrado para movimentação: ${input.insumoId}`);
    }

    const curData = found.snap.data() || {};
    const prevQty = Number(curData.quantity || 0);
    const delta = Number(input.quantity || 0);
    const nextQty =
      input.type === "entrada"
        ? prevQty + delta
        : input.type === "saida"
          ? Math.max(0, prevQty - delta)
          : delta;
    const unitCost = Number(input.unitCostSnapshot ?? curData.unitCost ?? 0);
    const totalCost = Math.abs(delta) * unitCost;
    const occurredAt = new Date();
    const movId = input.legacyFirebaseId?.trim() || `mov_${crypto.randomBytes(8).toString("hex")}`;

    await found.ref.set(
      { quantity: Number(toCost6(nextQty)), updatedAt: occurredAt.toISOString() },
      { merge: true }
    );

    const movDoc = {
      companyId: input.companyId || "madrinha",
      insumoId: input.insumoId,
      orderId: input.orderId ?? null,
      purchaseOrderId: input.purchaseOrderId ?? null,
      type: input.type,
      movementCategory: input.movementCategory || input.type,
      quantity: Number(toCost6(delta)),
      previousQuantity: Number(toCost6(prevQty)),
      newQuantity: Number(toCost6(nextQty)),
      unit: input.unit || String(curData.unit || "un"),
      unitCostSnapshot: Number(toCost6(unitCost)),
      totalCostSnapshot: Number(toCost6(totalCost)),
      origin: input.origin ?? null,
      description: input.description ?? null,
      reason: input.reason ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
      actorUserId: input.actorUserId || "system",
      occurredAt: occurredAt.toISOString(),
    };
    await this.db.collection(movCol).doc(movId).set(movDoc);

    return {
      alreadyExisted: false,
      movement: {
        id: movId,
        insumoId: input.insumoId,
        orderId: movDoc.orderId,
        type: movDoc.type,
        movementCategory: movDoc.movementCategory,
        quantity: toCost6(delta),
        previousQuantity: toCost6(prevQty),
        newQuantity: toCost6(nextQty),
        unit: movDoc.unit,
        unitCostSnapshot: toCost6(unitCost),
        totalCostSnapshot: toCost6(totalCost),
        idempotencyKey: movDoc.idempotencyKey,
        occurredAt,
      },
    };
  }

  async upsertEquipment(input: EquipmentUpsertInput): Promise<EquipmentRecord> {
    const id = input.legacyFirebaseId?.trim() || `eq_${crypto.randomBytes(8).toString("hex")}`;
    const acq = Number(input.acquisitionValue || 0);
    const res = Number(input.residualValue || 0);
    const life = Math.max(0.000001, Number(input.estimatedUsefulLife || 1));
    const wearRate = Math.max(0, acq - res) / life;
    const maintCost = Number(input.maintenanceEstimatedCost || 0);
    const maintInt = Number(input.maintenanceInterval || 0);
    const maintRate = maintInt > 0 ? maintCost / maintInt : 0;

    const payload = {
      code: input.code,
      companyId: input.companyId || "madrinha",
      name: input.name,
      brand: input.brand || "",
      model: input.model || "",
      acquisitionValue: Number(toMoney(acq)),
      residualValue: Number(toMoney(res)),
      estimatedUsefulLife: Number(toCost6(life)),
      usageUnit: input.usageUnit || "minutos",
      wearRatePerUnit: Number(toCost6(wearRate)),
      maintenanceRatePerUnit: Number(toCost6(maintRate)),
      accumulatedUsage: 0,
      status: input.status || "disponivel",
      notes: input.notes ?? null,
      updatedAt: new Date().toISOString(),
    };
    await this.db.collection("equipamentos").doc(id).set(payload, { merge: true });

    return {
      id,
      code: payload.code,
      companyId: payload.companyId,
      name: payload.name,
      usageUnit: payload.usageUnit,
      wearRatePerUnit: toCost6(wearRate),
      maintenanceRatePerUnit: toCost6(maintRate),
      accumulatedUsage: toCost6(0),
      status: payload.status,
    };
  }

  async recordPurchaseOrderAndReceive(
    input: PurchaseOrderReceiveInput
  ): Promise<{ purchaseOrderId: string; movementsCreated: number }> {
    const purchaseOrderId =
      input.legacyFirebaseId?.trim() || `po_${crypto.randomBytes(8).toString("hex")}`;
    const totalValue = input.items.reduce((acc, i) => acc + Number(i.totalPrice || 0), 0);
    await this.db
      .collection("purchase_orders")
      .doc(purchaseOrderId)
      .set(
        {
          code: input.code,
          companyId: input.companyId || "madrinha",
          supplierId: input.supplierId ?? null,
          supplierName: input.supplierName,
          status: "recebido",
          totalValue: Number(toMoney(totalValue)),
          notes: input.notes ?? null,
          items: input.items,
          receivedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );

    let movementsCreated = 0;
    for (let idx = 0; idx < input.items.length; idx++) {
      const item = input.items[idx];
      const res = await this.recordStockMovement({
        companyId: input.companyId || "madrinha",
        insumoId: item.insumoId,
        purchaseOrderId,
        type: "entrada",
        movementCategory: "entrada",
        quantity: item.quantity,
        unit: item.unit,
        unitCostSnapshot: item.unitPrice,
        origin: "purchase_order",
        description: `Recebimento compra ${input.code}: ${item.nameSnapshot}`,
        idempotencyKey: `po:${purchaseOrderId}:item:${idx}`,
      });
      if (!res.alreadyExisted) movementsCreated += 1;
    }

    return { purchaseOrderId, movementsCreated };
  }
}

class FirebaseProductionLossRepository implements IProductionLossRepository {
  constructor(
    private readonly db: FirestoreLikeDb,
    private readonly inventoryRepo: FirebaseInventoryRepository
  ) {}

  async recordLossOrRework(input: ProductionLossCreateInput): Promise<{
    record: ProductionLossRecord;
    alreadyAccounted: boolean;
    stockMovementId: string | null;
  }> {
    const existing = await this.db
      .collection("production_losses_reworks")
      .where("idempotencyKey", "==", input.idempotencyKey)
      .limit(1)
      .get();
    if (!existing.empty) {
      const d = existing.docs[0].data() || {};
      return {
        alreadyAccounted: true,
        stockMovementId: d.stockMovementId ?? null,
        record: {
          id: existing.docs[0].id,
          companyId: String(d.companyId || "madrinha"),
          orderId: String(d.orderId || input.orderId),
          orderItemId: d.orderItemId ?? null,
          orderItemUnitId: d.orderItemUnitId ?? null,
          recordKind: String(d.recordKind || input.recordKind),
          insumoId: d.insumoId ?? null,
          equipmentId: d.equipmentId ?? null,
          stockMovementId: d.stockMovementId ?? null,
          quantity: toCost6(d.quantity),
          unit: String(d.unit || "un"),
          additionalMinutes: toCost6(d.additionalMinutes),
          unitCostSnapshot: toCost6(d.unitCostSnapshot),
          totalCost: toCost6(d.totalCost),
          monetaryImpact: toMoney(d.monetaryImpact),
          reason: String(d.reason || input.reason),
          responsibleName: String(d.responsibleName || input.responsibleName),
          idempotencyKey: String(d.idempotencyKey || input.idempotencyKey),
          isAccounted: true,
          occurredAt: d.occurredAt ? new Date(String(d.occurredAt)) : new Date(),
        },
      };
    }

    let stockMovementId: string | null = null;
    const qty = Number(input.quantity ?? 0);
    const unitCost = Number(input.unitCostSnapshot ?? 0);
    const totalCostNum =
      input.totalCost !== undefined ? Number(input.totalCost) : qty * unitCost;

    if (
      input.insumoId &&
      qty > 0 &&
      (input.recordKind === "material_loss" ||
        input.recordKind === "component_loss" ||
        input.recordKind === "rework")
    ) {
      const movRes = await this.inventoryRepo.recordStockMovement({
        companyId: input.companyId || "madrinha",
        insumoId: input.insumoId,
        orderId: input.orderId,
        type: "saida",
        movementCategory: "perda",
        quantity: qty,
        unit: input.unit || "un",
        unitCostSnapshot: unitCost,
        reason: input.reason,
        idempotencyKey: `loss:${input.idempotencyKey}`,
        actorUserId: input.responsibleUserId || input.responsibleName,
      });
      stockMovementId = movRes.movement.id;
    }

    const id = `loss_${crypto.randomBytes(8).toString("hex")}`;
    const occurredAt = new Date();
    const docData = {
      companyId: input.companyId || "madrinha",
      orderId: input.orderId,
      orderItemId: input.orderItemId ?? null,
      orderItemUnitId: input.orderItemUnitId ?? null,
      recordKind: input.recordKind,
      insumoId: input.insumoId ?? null,
      equipmentId: input.equipmentId ?? null,
      stockMovementId,
      quantity: Number(toCost6(qty)),
      unit: input.unit || "un",
      additionalMinutes: Number(toCost6(input.additionalMinutes ?? 0)),
      unitCostSnapshot: Number(toCost6(unitCost)),
      totalCost: Number(toCost6(totalCostNum)),
      monetaryImpact: Number(toMoney(totalCostNum)),
      reason: input.reason,
      responsibleName: input.responsibleName,
      responsibleUserId: input.responsibleUserId ?? null,
      idempotencyKey: input.idempotencyKey,
      isAccounted: true,
      notes: input.notes ?? null,
      occurredAt: occurredAt.toISOString(),
    };
    await this.db.collection("production_losses_reworks").doc(id).set(docData);

    return {
      alreadyAccounted: false,
      stockMovementId,
      record: {
        id,
        companyId: docData.companyId,
        orderId: docData.orderId,
        orderItemId: docData.orderItemId,
        orderItemUnitId: docData.orderItemUnitId,
        recordKind: docData.recordKind,
        insumoId: docData.insumoId,
        equipmentId: docData.equipmentId,
        stockMovementId,
        quantity: toCost6(qty),
        unit: docData.unit,
        additionalMinutes: toCost6(input.additionalMinutes ?? 0),
        unitCostSnapshot: toCost6(unitCost),
        totalCost: toCost6(totalCostNum),
        monetaryImpact: toMoney(totalCostNum),
        reason: docData.reason,
        responsibleName: docData.responsibleName,
        idempotencyKey: docData.idempotencyKey,
        isAccounted: true,
        occurredAt,
      },
    };
  }

  async listLossesByOrder(orderId: string): Promise<ProductionLossRecord[]> {
    const snap = await this.db
      .collection("production_losses_reworks")
      .where("orderId", "==", orderId)
      .get();
    return snap.docs.map((doc: any) => {
      const d = doc.data() || {};
      return {
        id: doc.id,
        companyId: String(d.companyId || "madrinha"),
        orderId: String(d.orderId || orderId),
        orderItemId: d.orderItemId ?? null,
        orderItemUnitId: d.orderItemUnitId ?? null,
        recordKind: String(d.recordKind || "material_loss"),
        insumoId: d.insumoId ?? null,
        equipmentId: d.equipmentId ?? null,
        stockMovementId: d.stockMovementId ?? null,
        quantity: toCost6(d.quantity),
        unit: String(d.unit || "un"),
        additionalMinutes: toCost6(d.additionalMinutes),
        unitCostSnapshot: toCost6(d.unitCostSnapshot),
        totalCost: toCost6(d.totalCost),
        monetaryImpact: toMoney(d.monetaryImpact),
        reason: String(d.reason || ""),
        responsibleName: String(d.responsibleName || ""),
        idempotencyKey: String(d.idempotencyKey || doc.id),
        isAccounted: d.isAccounted !== false,
        occurredAt: d.occurredAt ? new Date(String(d.occurredAt)) : new Date(),
      };
    });
  }
}

class FirebaseFinanceRepository implements IFinanceRepository {
  constructor(private readonly db: FirestoreLikeDb) {}

  async recordOrderPayment(
    input: OrderPaymentCreateInput
  ): Promise<{ payment: OrderPaymentRecord; alreadyExisted: boolean }> {
    if (input.idempotencyKey) {
      const existing = await this.db
        .collection("order_payments")
        .where("idempotencyKey", "==", input.idempotencyKey)
        .limit(1)
        .get();
      if (!existing.empty) {
        const d = existing.docs[0].data() || {};
        return {
          alreadyExisted: true,
          payment: {
            id: existing.docs[0].id,
            orderId: String(d.orderId || input.orderId),
            companyId: String(d.companyId || "madrinha"),
            paymentPhase: String(d.paymentPhase || "full"),
            paymentMethod: String(d.paymentMethod || input.paymentMethod),
            amount: toMoney(d.amount),
            discountApplied: toMoney(d.discountApplied),
            feeAmount: toMoney(d.feeAmount),
            status: String(d.status || "paid"),
            paymentDate: String(d.paymentDate || input.paymentDate),
            mpPaymentId: d.mpPaymentId ?? null,
            idempotencyKey: d.idempotencyKey ?? null,
          },
        };
      }
    }

    const id = input.legacyPaymentId?.trim() || `pay_${crypto.randomBytes(8).toString("hex")}`;
    const amountStr = toMoney(input.amount);
    const discountStr = toMoney(input.discountApplied);
    const feeStr = toMoney(input.feeAmount);
    const docData = {
      orderId: input.orderId,
      companyId: input.companyId || "madrinha",
      paymentPhase: input.paymentPhase || "full",
      paymentMethod: input.paymentMethod,
      amount: Number(amountStr),
      discountApplied: Number(discountStr),
      feeAmount: Number(feeStr),
      status: input.status || "paid",
      paymentDate: input.paymentDate,
      mpPaymentId: input.mpPaymentId ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
      description: input.description ?? null,
      createdAt: new Date().toISOString(),
    };

    await this.db.collection("order_payments").doc(id).set(docData);

    // Atualiza saldos do pedido
    const orderRef = this.db.collection("orders").doc(input.orderId);
    const orderSnap = await orderRef.get();
    if (orderSnap.exists && docData.status === "paid") {
      const od = orderSnap.data() || {};
      const nextPaid = Number(od.paidAmount || 0) + Number(amountStr);
      const total = Number(od.total || 0);
      const nextRemaining = Math.max(0, total - nextPaid);
      await orderRef.set(
        {
          paidAmount: Number(toMoney(nextPaid)),
          remainingAmount: Number(toMoney(nextRemaining)),
          paymentStatus: nextRemaining <= 0.01 ? "paid" : "partial",
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    }

    if (input.createFinanceEntry !== false && docData.status === "paid") {
      await this.db.collection("finance").doc(`fin_${id}`).set({
        companyId: docData.companyId,
        orderId: docData.orderId,
        type: "receita",
        amount: Number(amountStr),
        paymentMethod: docData.paymentMethod,
        date: docData.paymentDate,
        description: docData.description || `Pagamento pedido ${docData.orderId}`,
        status: "pago",
        createdAt: new Date().toISOString(),
      });
    }

    return {
      alreadyExisted: false,
      payment: {
        id,
        orderId: docData.orderId,
        companyId: docData.companyId,
        paymentPhase: docData.paymentPhase,
        paymentMethod: docData.paymentMethod,
        amount: amountStr,
        discountApplied: discountStr,
        feeAmount: feeStr,
        status: docData.status,
        paymentDate: docData.paymentDate,
        mpPaymentId: docData.mpPaymentId,
        idempotencyKey: docData.idempotencyKey,
      },
    };
  }

  async upsertOrderCostSnapshot(
    input: OrderCostSnapshotUpsertInput
  ): Promise<OrderCostSnapshotRecord> {
    const lossesSnap = await this.db
      .collection("production_losses_reworks")
      .where("orderId", "==", input.orderId)
      .get();
    const lossesCost = lossesSnap.docs.reduce(
      (acc: number, d: any) => acc + Number(d.data()?.totalCost || 0),
      0
    );

    const estIns = Number(input.estimatedInsumosCost ?? 0);
    const estComp = Number(input.estimatedComponentsCost ?? 0);
    const estEq = Number(input.estimatedEquipmentCost ?? 0);
    const estLab = Number(input.estimatedLaborCost ?? 0);
    const estOv = Number(input.estimatedOverheadCost ?? 0);
    const estTotal = estIns + estComp + estEq + estLab + estOv;

    const actIns = Number(input.actualInsumosCost ?? estIns);
    const actComp = Number(input.actualComponentsCost ?? estComp);
    const actEq = Number(input.actualEquipmentCost ?? estEq);
    const actLab = Number(input.actualLaborCost ?? estLab);
    const actTotal = actIns + actComp + actEq + actLab + lossesCost;

    const gross = Number(input.grossRevenue ?? 0);
    const disc = Number(input.discountsTotal ?? 0);
    const tax = Number(input.marketplaceTaxesTotal ?? 0);
    const net = Math.max(0, gross - disc - tax);
    const estProfit = net - estTotal;
    const realProfit = net - actTotal;
    const marginPct = net > 0 ? (realProfit / net) * 100 : 0;

    const id = `cost_${input.orderId}`;
    const record: OrderCostSnapshotRecord = {
      id,
      orderId: input.orderId,
      companyId: input.companyId || "madrinha",
      estimatedInsumosCost: toCost6(estIns),
      estimatedComponentsCost: toCost6(estComp),
      estimatedEquipmentCost: toCost6(estEq),
      estimatedLaborCost: toCost6(estLab),
      estimatedOverheadCost: toCost6(estOv),
      estimatedTotalCost: toCost6(estTotal),
      actualInsumosCost: toCost6(actIns),
      actualComponentsCost: toCost6(actComp),
      actualEquipmentCost: toCost6(actEq),
      actualLaborCost: toCost6(actLab),
      lossesReworksCost: toCost6(lossesCost),
      actualTotalCost: toCost6(actTotal),
      grossRevenue: toMoney(gross),
      discountsTotal: toMoney(disc),
      marketplaceTaxesTotal: toMoney(tax),
      netRevenue: toMoney(net),
      estimatedProfit: toMoney(estProfit),
      realizedProfit: toMoney(realProfit),
      profitMarginPercent: toMoney(marginPct),
    };

    await this.db.collection("order_cost_snapshots").doc(id).set(record, { merge: true });
    return record;
  }

  async applyIdempotentMercadoPagoSettlement(
    input: MercadoPagoSettlementInput
  ): Promise<MercadoPagoSettlementResult> {
    const settlementKey = `mp:${input.mpPaymentId}:${input.orderId}`;
    const ref = this.db.collection("payment_settlements").doc(settlementKey);
    const existing = await ref.get();
    if (existing.exists) {
      const d = existing.data() || {};
      return {
        settlementId: existing.id,
        settlementKey,
        status: d.status === "divergent_pending_review" ? "divergent_pending_review" : "settled",
        alreadyProcessed: true,
        reconciliationPendingId: d.reconciliationPendingId ?? null,
        orderPaymentId: d.orderPaymentId ?? null,
      };
    }

    const amountPaid = Number(input.amountPaid);
    const expectedAmount = Number(input.expectedAmount);
    const currencyMismatch = (input.currencyId || "BRL").toUpperCase() !== "BRL";
    const collectorMismatch =
      Boolean(input.expectedCollectorId) &&
      String(input.collectorId || "") !== String(input.expectedCollectorId);
    const amountMismatch = Math.abs(amountPaid - expectedAmount) > 0.05;

    if (currencyMismatch || collectorMismatch || amountMismatch) {
      const recId = `rec_${crypto.randomBytes(6).toString("hex")}`;
      await this.db.collection("payment_reconciliation_pending").doc(recId).set({
        companyId: input.companyId || "madrinha",
        orderId: input.orderId,
        orderCode: input.orderCode,
        mpPaymentId: input.mpPaymentId,
        amountPaid: Number(toMoney(amountPaid)),
        expectedAmount: Number(toMoney(expectedAmount)),
        currencyId: input.currencyId || "BRL",
        collectorId: input.collectorId ?? null,
        reason: currencyMismatch
          ? "Moeda divergente"
          : collectorMismatch
            ? "Collector ID divergente"
            : "Valor pago diverge do esperado",
        status: "pending_review",
        createdAt: new Date().toISOString(),
      });
      await ref.set({
        settlementKey,
        mpPaymentId: input.mpPaymentId,
        orderId: input.orderId,
        status: "divergent_pending_review",
        reconciliationPendingId: recId,
        orderPaymentId: null,
        createdAt: new Date().toISOString(),
      });
      return {
        settlementId: settlementKey,
        settlementKey,
        status: "divergent_pending_review",
        alreadyProcessed: false,
        reconciliationPendingId: recId,
        orderPaymentId: null,
      };
    }

    const paymentRes = await this.recordOrderPayment({
      orderId: input.orderId,
      companyId: input.companyId || "madrinha",
      paymentPhase: input.paymentPhase || "full",
      paymentMethod: input.paymentMethodId || "mercado_pago",
      amount: amountPaid,
      status: "paid",
      paymentDate: input.paymentDate,
      mpPaymentId: input.mpPaymentId,
      idempotencyKey: settlementKey,
      description: `Liquidação Mercado Pago #${input.mpPaymentId} (${input.orderCode})`,
    });

    await ref.set({
      settlementKey,
      mpPaymentId: input.mpPaymentId,
      orderId: input.orderId,
      orderCode: input.orderCode,
      amountPaid: Number(toMoney(amountPaid)),
      status: "settled",
      reconciliationPendingId: null,
      orderPaymentId: paymentRes.payment.id,
      createdAt: new Date().toISOString(),
    });

    return {
      settlementId: settlementKey,
      settlementKey,
      status: "settled",
      alreadyProcessed: false,
      reconciliationPendingId: null,
      orderPaymentId: paymentRes.payment.id,
    };
  }
}

class FirebaseIntegrationRepository implements IIntegrationRepository {
  constructor(private readonly db: FirestoreLikeDb) {}

  async acquireTelegramDedup(input: {
    dedupKey: string;
    eventType: string;
    orderId?: string | null;
    lockSeconds?: number;
  }): Promise<{ acquired: boolean; status: string }> {
    const ref = this.db.collection("telegram_dedup").doc(input.dedupKey);
    const snap = await ref.get();
    if (snap.exists) {
      const d = snap.data() || {};
      if (d.status === "sent") {
        return { acquired: false, status: "sent" };
      }
      const lockUntil = d.lockUntil ? Date.parse(String(d.lockUntil)) : 0;
      if (lockUntil > Date.now()) {
        return { acquired: false, status: String(d.status || "processing") };
      }
    }
    const lockUntil = new Date(Date.now() + (input.lockSeconds || 120) * 1000).toISOString();
    await ref.set(
      {
        dedupKey: input.dedupKey,
        eventType: input.eventType,
        orderId: input.orderId ?? null,
        status: "processing",
        lockUntil,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    return { acquired: true, status: "processing" };
  }

  async markTelegramDedupSent(
    dedupKey: string,
    logInput?: {
      eventType: string;
      orderId?: string | null;
      message: string;
      telegramMessageId?: number | null;
      source?: string;
    }
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    await this.db
      .collection("telegram_dedup")
      .doc(dedupKey)
      .set({ status: "sent", sentAt: nowIso, updatedAt: nowIso }, { merge: true });

    if (logInput) {
      await this.db.collection("telegram_logs").add({
        dedupKey,
        eventType: logInput.eventType,
        orderId: logInput.orderId ?? null,
        message: logInput.message,
        telegramMessageId: logInput.telegramMessageId ?? null,
        source: logInput.source || "backend",
        status: "sent",
        createdAt: nowIso,
      });
    }
  }

  async nextSkuCode(
    prefix: string,
    padLength = 4
  ): Promise<{ prefix: string; sequence: number; formattedCode: string }> {
    const cleanPrefix = prefix.trim().toUpperCase();
    const ref = this.db.collection("sku_counters").doc(cleanPrefix);
    const nextSeq = await this.db.runTransaction(async (tx: any) => {
      const snap = await tx.get(ref);
      const current = snap.exists ? Number(snap.data()?.sequence || snap.data()?.lastNumber || 0) : 0;
      const next = current + 1;
      tx.set(ref, { prefix: cleanPrefix, sequence: next, lastNumber: next, updatedAt: new Date().toISOString() }, { merge: true });
      return next;
    });
    return {
      prefix: cleanPrefix,
      sequence: nextSeq,
      formattedCode: `${cleanPrefix}${String(nextSeq).padStart(padLength, "0")}`,
    };
  }

  async recordTrackableLinkHit(input: TrackableLinkHitInput): Promise<{
    totalClicks: number;
    uniqueVisitorsEstimate: number;
    countedAsUnique: boolean;
  }> {
    const linkRef = this.db.collection("trackable_links").doc(input.linkId);
    const uniqueId = `${input.visitDate}_${input.visitorDailyHash}`;
    const uniqueRef = linkRef.collection("daily_uniques").doc(uniqueId);
    const uniqueSnap = await uniqueRef.get();
    const countedAsUnique = !uniqueSnap.exists;

    if (countedAsUnique) {
      await uniqueRef.set({
        visitDate: input.visitDate,
        visitorDailyHash: input.visitorDailyHash,
        createdAt: new Date().toISOString(),
      });
    }

    await linkRef.collection("events").add({
      visitDate: input.visitDate,
      visitorDailyHash: input.visitorDailyHash,
      deviceType: input.deviceType || "unknown",
      os: input.os || "unknown",
      browser: input.browser || "unknown",
      referrerDomain: input.referrerDomain ?? null,
      createdAt: new Date().toISOString(),
    });

    const linkSnap = await linkRef.get();
    const d = linkSnap.exists ? linkSnap.data() || {} : {};
    const totalClicks = Number(d.totalClicks || 0) + 1;
    const uniqueVisitorsEstimate =
      Number(d.uniqueVisitorsEstimate || 0) + (countedAsUnique ? 1 : 0);

    await linkRef.set(
      {
        totalClicks,
        uniqueVisitorsEstimate,
        lastClickedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    return { totalClicks, uniqueVisitorsEstimate, countedAsUnique };
  }

  async appendAuditLog(input: AuditLogInput): Promise<{ id: string }> {
    const id = `aud_${crypto.randomBytes(8).toString("hex")}`;
    await this.db.collection("audit_logs").doc(id).set({
      correlationId: input.correlationId,
      companyId: input.companyId ?? "madrinha",
      actorUid: input.actorUid,
      actorEmail: input.actorEmail,
      actorName: input.actorName ?? input.actorEmail,
      actorRole: input.actorRole,
      module: input.module,
      action: input.action,
      resourceId: input.resourceId,
      resourceName: input.resourceName,
      oldData: input.oldData ?? null,
      newData: input.newData ?? null,
      origin: input.origin || "api",
      details: input.details ?? null,
      createdAt: new Date().toISOString(),
    });
    return { id };
  }

  async upsertAppearanceStatusSettings(
    input: AppearanceSettingsInput
  ): Promise<AppearanceSettingsRecord> {
    const id = `appearance_${input.settingKey}`;
    const record: AppearanceSettingsRecord = {
      id,
      companyId: input.companyId || "madrinha",
      settingKey: input.settingKey,
      adminTheme: input.adminTheme,
      colorPalette: input.colorPalette || {},
      priorityRules: input.priorityRules || [],
      statusConfigs: input.statusConfigs || [],
    };
    await this.db
      .collection("settings")
      .doc(id)
      .set({ ...record, updatedAt: new Date().toISOString() }, { merge: true });
    return record;
  }
}

function computeFirebaseVaultScopeHash(userId: string): string {
  const normalized = String(userId || "").trim().toLowerCase();
  return crypto
    .createHash("sha256")
    .update(`madrinha_scope:${normalized}`)
    .digest()
    .subarray(0, 12)
    .toString("hex");
}

class FirebaseAuthRepository implements IAuthRepository {
  constructor(private readonly db: FirestoreLikeDb, private readonly isMockDb = false) {}

  async resolveAdminUserByIdentity(input: {
    email?: string | null;
    authUid?: string | null;
    firebaseUid?: string | null;
    supabaseUid?: string | null;
    touchLastLogin?: boolean;
  }): Promise<AdminUserIdentityRecord | null> {
    const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;
    const authUid = input.authUid?.trim() || null;
    const firebaseUid = input.firebaseUid?.trim() || null;
    const supabaseUid = input.supabaseUid?.trim() || null;

    if (!this.isMockDb && !hasAdminCredentials) {
      if (normalizedEmail && isSuperAdminEmail(normalizedEmail)) {
        return {
          id: `superadmin:${normalizedEmail}`,
          legacyFirebaseId: firebaseUid,
          authUid: authUid || supabaseUid,
          identityMapId: null,
          name: "Administrador",
          email: normalizedEmail,
          role: "ADMINISTRADOR",
          active: true,
          lastLoginAt: new Date(),
          source: "superadmin_fallback",
        };
      }
      return null;
    }

    try {
      if (normalizedEmail) {
        const snap = await this.db
          .collection("admin_users")
          .where("email", "==", normalizedEmail)
          .limit(1)
          .get();

        let matchedDoc = snap.docs[0];
        if (!matchedDoc) {
          const directDoc = await this.db.collection("admin_users").doc(normalizedEmail).get();
          if (directDoc.exists) {
            matchedDoc = directDoc;
          }
        }

        if (matchedDoc && matchedDoc.exists) {
          const data = (matchedDoc.data() || {}) as Record<string, any>;
          const active = data.active !== false;
          const role = normalizeStaffRole(data.role) || "ATENDIMENTO";
          if (active && input.touchLastLogin) {
            await this.db
              .collection("admin_users")
              .doc(matchedDoc.id)
              .set({ lastLoginAt: new Date().toISOString() }, { merge: true });
          }
          return {
            id: matchedDoc.id,
            legacyFirebaseId: typeof data.legacyFirebaseId === "string" ? data.legacyFirebaseId : firebaseUid,
            authUid: typeof data.authUid === "string" ? data.authUid : authUid,
            identityMapId: typeof data.identityMapId === "string" ? data.identityMapId : null,
            name: String(data.name || normalizedEmail),
            email: normalizedEmail,
            role,
            active,
            lastLoginAt: data.lastLoginAt ? new Date(String(data.lastLoginAt)) : null,
            source: "database",
          };
        }
      }
    } catch (err) {
      console.warn("[FirebaseAuthRepository] Erro ao consultar admin_users:", err);
    }

    if (normalizedEmail && isSuperAdminEmail(normalizedEmail)) {
      return {
        id: `superadmin:${normalizedEmail}`,
        legacyFirebaseId: firebaseUid,
        authUid: authUid || supabaseUid,
        identityMapId: null,
        name: "Administrador",
        email: normalizedEmail,
        role: "ADMINISTRADOR",
        active: true,
        lastLoginAt: new Date(),
        source: "superadmin_fallback",
      };
    }

    return null;
  }

  async linkFirebaseToSupabaseIdentity(
    input: LegacyIdentityLinkInput
  ): Promise<LegacyIdentityLinkRecord> {
    const firebaseUid = input.firebaseUid.trim();
    const supabaseUid = input.supabaseUid.trim();
    const firebaseEmail = input.firebaseEmail.trim().toLowerCase();
    const supabaseEmail = input.supabaseEmail.trim().toLowerCase();

    if (!input.emailVerifiedOnBoth || !firebaseEmail || firebaseEmail !== supabaseEmail) {
      const err = new Error(
        "Vinculação bloqueada: ambos os provedores precisam confirmar o mesmo e-mail verificado."
      ) as Error & { code?: string };
      err.code = "IDENTITY_EMAIL_MISMATCH";
      throw err;
    }

    const legacyVaultScopeHash = computeFirebaseVaultScopeHash(firebaseUid);
    const ref = this.db.collection("legacy_identity_map").doc(firebaseUid);
    const snap = await ref.get();
    const existing = snap.exists ? (snap.data() as Record<string, any>) : null;
    if (existing?.supabaseUid && existing.supabaseUid !== supabaseUid) {
      const err = new Error(
        "Conflito de titularidade: este UID Firebase já possui vínculo com outro usuário Supabase."
      ) as Error & { code?: string };
      err.code = "IDENTITY_CONFLICT";
      throw err;
    }

    const existingSupa = await this.db
      .collection("legacy_identity_map")
      .where("supabaseUid", "==", supabaseUid)
      .limit(1)
      .get();
    if (!existingSupa.empty && existingSupa.docs[0].id !== firebaseUid) {
      const err = new Error(
        "Conflito de titularidade: este usuário Supabase já está vinculado a outro UID Firebase."
      ) as Error & { code?: string };
      err.code = "IDENTITY_CONFLICT";
      throw err;
    }

    const metadata = {
      ...(existing?.metadata || {}),
      ...(input.metadata || {}),
      legacyVaultScopeHash,
      ownershipVerified: true,
      linkedEmail: firebaseEmail,
      linkedAt: new Date().toISOString(),
    };
    const role = input.role || existing?.role || "CUSTOMER";
    await ref.set(
      {
        firebaseUid,
        supabaseUid,
        sourceEmail: firebaseEmail,
        role,
        isActive: true,
        metadata,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    return {
      id: firebaseUid,
      firebaseUid,
      supabaseUid,
      sourceEmail: firebaseEmail,
      role,
      isActive: true,
      legacyVaultScopeHash,
      metadata,
    };
  }

  async resolveCustomerIdentity(input: {
    authUid?: string | null;
    email?: string | null;
  }): Promise<CustomerIdentityResolution> {
    const authUid = input.authUid?.trim() || null;
    const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;
    const linkedUids = new Set<string>();
    if (authUid) linkedUids.add(authUid);

    let identityMapId: string | null = null;
    let legacyVaultScopeHash = authUid ? computeFirebaseVaultScopeHash(authUid) : null;

    if ((this.isMockDb || hasAdminCredentials) && authUid) {
      try {
        const directSnap = await this.db.collection("legacy_identity_map").doc(authUid).get();
        let mapData: Record<string, any> | null = directSnap.exists
          ? ((directSnap.data() || {}) as Record<string, any>)
          : null;
        if (directSnap.exists) identityMapId = directSnap.id;

        if (!mapData) {
          const bySupa = await this.db
            .collection("legacy_identity_map")
            .where("supabaseUid", "==", authUid)
            .limit(1)
            .get();
          if (!bySupa.empty) {
            identityMapId = bySupa.docs[0].id;
            mapData = (bySupa.docs[0].data() || {}) as Record<string, any>;
          }
        }

        if (mapData) {
          if (typeof mapData.firebaseUid === "string" && mapData.firebaseUid) {
            linkedUids.add(mapData.firebaseUid);
            legacyVaultScopeHash = computeFirebaseVaultScopeHash(mapData.firebaseUid);
          }
          if (typeof mapData.supabaseUid === "string" && mapData.supabaseUid) {
            linkedUids.add(mapData.supabaseUid);
          }
        }
      } catch {
        // Fallback silently to direct authUid
      }
    }

    return {
      customerIds: [],
      primaryCustomerId: null,
      linkedAuthUids: Array.from(linkedUids),
      email: normalizedEmail,
      identityMapId,
      legacyVaultScopeHash,
    };
  }
}

export function createFirebaseRepositoryRegistry(
  customDb?: FirestoreLikeDb
): IRepositoryRegistry {
  const db = customDb ?? dbAdmin;
  const isMock = Boolean(customDb);
  const inventory = new FirebaseInventoryRepository(db);
  return {
    mode: "firebase",
    companies: new FirebaseCompanyRepository(),
    legacyMappings: new FirebaseLegacyMappingRepository(db),
    customers: new FirebaseCustomerRepository(db),
    products: new FirebaseProductRepository(db),
    orders: new FirebaseOrderRepository(db),
    inventory,
    productionLosses: new FirebaseProductionLossRepository(db, inventory),
    finance: new FirebaseFinanceRepository(db),
    integrations: new FirebaseIntegrationRepository(db),
    auth: new FirebaseAuthRepository(db, isMock),
  };
}
