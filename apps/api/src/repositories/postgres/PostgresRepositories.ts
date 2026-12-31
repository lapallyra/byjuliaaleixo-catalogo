import crypto from "node:crypto";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { PostgresDatabase } from "../../db/index.js";
import { isSuperAdminEmail, normalizeStaffRole } from "@lapallyra/contracts";
import {
  adminUsers,
  appearanceStatusSettings,
  auditLogs,
  companies,
  componentCompositionItems,
  customerAddresses,
  customerContacts,
  customers,
  equipments,
  financeEntries,
  insumos,
  legacyFirebaseMappings,
  legacyIdentityMap,
  measurementUnits,
  orderCostSnapshots,
  orderItemPersonalizations,
  orderItems,
  orderItemUnits,
  orderPayments,
  orderPersonalizationUnitLinks,
  orders,
  orderVersions,
  paymentReconciliationPending,
  paymentSettlements,
  personalizationFiles,
  productAvailableAddons,
  productionLossesReworks,
  productKitItems,
  products,
  productVariationGroups,
  productVariationOptions,
  productWholesaleTiers,
  purchaseOrderItems,
  purchaseOrders,
  skuCounters,
  stockMovements,
  telegramDedup,
  telegramLogs,
  trackableLinkDailyUniques,
  trackableLinkEvents,
  trackableLinks,
  unitConversions,
} from "../../db/schema.js";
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

function toMoneyString(value: string | number | undefined | null): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "0.00";
  return num.toFixed(2);
}

function toQtyString(value: string | number | undefined | null): string {
  const num = Number(value ?? 1);
  if (!Number.isFinite(num)) return "1.000";
  return num.toFixed(3);
}

function toCostDecimalString(value: string | number | undefined | null): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "0.000000";
  return num.toFixed(6);
}

export function normalizeDocumentDigits(doc?: string | null): string | null {
  if (!doc) return null;
  const digits = doc.replace(/\D/g, "");
  return digits.length > 0 ? digits : null;
}

export function normalizeDepartmentKey(department?: string | null): string | null {
  if (!department) return null;
  const normalized = department.trim().toLowerCase().replace(/\s+/g, " ");
  return normalized.length > 0 ? normalized : null;
}

export class PostgresCompanyRepository implements ICompanyRepository {
  constructor(private readonly db: PostgresDatabase) {}

  async listAll(): Promise<CompanyRecord[]> {
    const rows = await this.db.select().from(companies).orderBy(asc(companies.id));
    return rows.map((row) => ({
      id: row.id,
      displayName: row.displayName,
      shortName: row.shortName,
      orderPrefix: row.orderPrefix,
      isPrimary: row.isPrimary,
      isHistorical: row.isHistorical,
      active: row.active,
    }));
  }

  async findById(id: string): Promise<CompanyRecord | null> {
    const [row] = await this.db.select().from(companies).where(eq(companies.id, id)).limit(1);
    if (!row) return null;
    return {
      id: row.id,
      displayName: row.displayName,
      shortName: row.shortName,
      orderPrefix: row.orderPrefix,
      isPrimary: row.isPrimary,
      isHistorical: row.isHistorical,
      active: row.active,
    };
  }
}

export class PostgresLegacyMappingRepository implements ILegacyMappingRepository {
  constructor(private readonly db: PostgresDatabase) {}

  async registerMapping(input: LegacyMappingInput): Promise<LegacyMappingRecord> {
    const [row] = await this.db
      .insert(legacyFirebaseMappings)
      .values({
        firebaseCollection: input.firebaseCollection,
        firebaseDocId: input.firebaseDocId,
        postgresTable: input.postgresTable,
        postgresRecordId: input.postgresRecordId,
        companyId: input.companyId ?? null,
        legacyCode: input.legacyCode ?? null,
        metadata: input.metadata ?? null,
      })
      .onConflictDoUpdate({
        target: [legacyFirebaseMappings.firebaseCollection, legacyFirebaseMappings.firebaseDocId],
        set: {
          postgresTable: input.postgresTable,
          postgresRecordId: input.postgresRecordId,
          companyId: input.companyId ?? null,
          legacyCode: input.legacyCode ?? null,
          metadata: input.metadata ?? null,
        },
      })
      .returning();

    return {
      id: row.id,
      firebaseCollection: row.firebaseCollection,
      firebaseDocId: row.firebaseDocId,
      postgresTable: row.postgresTable,
      postgresRecordId: row.postgresRecordId,
      companyId: row.companyId,
      legacyCode: row.legacyCode,
      metadata: row.metadata ?? null,
      migratedAt: row.migratedAt,
    };
  }

  async findByFirebaseId(
    firebaseCollection: string,
    firebaseDocId: string
  ): Promise<LegacyMappingRecord | null> {
    const [row] = await this.db
      .select()
      .from(legacyFirebaseMappings)
      .where(
        and(
          eq(legacyFirebaseMappings.firebaseCollection, firebaseCollection),
          eq(legacyFirebaseMappings.firebaseDocId, firebaseDocId)
        )
      )
      .limit(1);

    if (!row) return null;
    return {
      id: row.id,
      firebaseCollection: row.firebaseCollection,
      firebaseDocId: row.firebaseDocId,
      postgresTable: row.postgresTable,
      postgresRecordId: row.postgresRecordId,
      companyId: row.companyId,
      legacyCode: row.legacyCode,
      metadata: row.metadata ?? null,
      migratedAt: row.migratedAt,
    };
  }
}

export class PostgresCustomerRepository implements ICustomerRepository {
  constructor(private readonly db: PostgresDatabase) {}

  async upsertFromLegacy(input: CustomerUpsertInput): Promise<CustomerRecordWithRelations> {
    const normalizedDoc = normalizeDocumentDigits(input.cpfCnpj);
    const deptKey = input.personType === "PJ" ? normalizeDepartmentKey(input.department) : null;
    const companyId = input.companyId || "madrinha";

    const customerId = await this.db.transaction(async (tx) => {
      let existingId: string | null = null;
      if (input.legacyFirebaseId) {
        const [existing] = await tx
          .select({ id: customers.id })
          .from(customers)
          .where(eq(customers.legacyFirebaseId, input.legacyFirebaseId))
          .limit(1);
        existingId = existing?.id ?? null;
      }

      let resolvedId: string;
      if (existingId) {
        const [updated] = await tx
          .update(customers)
          .set({
            code: input.code,
            companyId,
            authUid: input.authUid ?? null,
            personType: input.personType,
            name: input.name,
            legalName: input.legalName ?? null,
            tradeName: input.tradeName ?? null,
            cpfCnpj: normalizedDoc,
            department: input.department ?? null,
            departmentKey: deptKey,
            parentCnpj: normalizeDocumentDigits(input.parentCnpj) ?? normalizedDoc,
            responsibleName: input.responsibleName ?? null,
            phone: input.phone ?? null,
            email: input.email ?? null,
            birthDate: input.birthDate ?? null,
            status: input.status ?? "Ativo",
            notes: input.notes ?? null,
          })
          .where(eq(customers.id, existingId))
          .returning({ id: customers.id });
        resolvedId = updated.id;
      } else {
        const [inserted] = await tx
          .insert(customers)
          .values({
            legacyFirebaseId: input.legacyFirebaseId ?? null,
            code: input.code,
            companyId,
            authUid: input.authUid ?? null,
            personType: input.personType,
            name: input.name,
            legalName: input.legalName ?? null,
            tradeName: input.tradeName ?? null,
            cpfCnpj: normalizedDoc,
            department: input.department ?? null,
            departmentKey: deptKey,
            parentCnpj: normalizeDocumentDigits(input.parentCnpj) ?? normalizedDoc,
            responsibleName: input.responsibleName ?? null,
            phone: input.phone ?? null,
            email: input.email ?? null,
            birthDate: input.birthDate ?? null,
            status: input.status ?? "Ativo",
            notes: input.notes ?? null,
          })
          .returning({ id: customers.id });
        resolvedId = inserted.id;
      }

      if (input.contacts && input.contacts.length > 0) {
        await tx.delete(customerContacts).where(eq(customerContacts.customerId, resolvedId));
        await tx.insert(customerContacts).values(
          input.contacts.map((c) => ({
            customerId: resolvedId,
            legacyContactId: c.legacyContactId ?? null,
            name: c.name ?? null,
            phone: c.phone,
            email: c.email ?? null,
            contactType: c.contactType ?? "Principal",
            isMain: Boolean(c.isMain),
          }))
        );
      }

      if (input.addresses && input.addresses.length > 0) {
        await tx.delete(customerAddresses).where(eq(customerAddresses.customerId, resolvedId));
        await tx.insert(customerAddresses).values(
          input.addresses.map((a) => ({
            customerId: resolvedId,
            legacyAddressId: a.legacyAddressId ?? null,
            alias: a.alias ?? null,
            zipCode: a.zipCode,
            street: a.street,
            number: a.number,
            complement: a.complement ?? null,
            neighborhood: a.neighborhood,
            city: a.city,
            state: a.state,
            isMain: Boolean(a.isMain),
          }))
        );
      }

      if (input.legacyFirebaseId) {
        await tx
          .insert(legacyFirebaseMappings)
          .values({
            firebaseCollection: "clientes",
            firebaseDocId: input.legacyFirebaseId,
            postgresTable: "customers",
            postgresRecordId: resolvedId,
            companyId,
            legacyCode: input.code,
          })
          .onConflictDoUpdate({
            target: [legacyFirebaseMappings.firebaseCollection, legacyFirebaseMappings.firebaseDocId],
            set: {
              postgresTable: "customers",
              postgresRecordId: resolvedId,
              companyId,
              legacyCode: input.code,
            },
          });
      }

      return resolvedId;
    });

    const record = await this.findByIdWithRelations(customerId);
    if (!record) {
      throw new Error("Falha ao recuperar cliente após persistência em PostgreSQL.");
    }
    return record;
  }

  async createPjDepartment(input: PjDepartmentInput): Promise<CustomerRecordWithRelations> {
    const normalizedCnpj = normalizeDocumentDigits(input.cpfCnpj);
    const deptKey = normalizeDepartmentKey(input.department);
    if (!normalizedCnpj) {
      throw new Error("CNPJ inválido ao criar departamento PJ isolado.");
    }
    if (!deptKey) {
      throw new Error("Departamento obrigatório para isolamento de cliente PJ.");
    }

    return this.upsertFromLegacy({
      legacyFirebaseId: input.legacyFirebaseId ?? null,
      code: input.code,
      companyId: input.companyId || "madrinha",
      personType: "PJ",
      name: input.name,
      legalName: input.legalName ?? null,
      tradeName: input.tradeName ?? null,
      cpfCnpj: normalizedCnpj,
      department: input.department.trim(),
      parentCnpj: normalizedCnpj,
      responsibleName: input.responsibleName ?? null,
      phone: input.phone ?? null,
      email: input.email ?? null,
      status: input.status ?? "Ativo",
      contacts: input.contacts,
      addresses: input.addresses,
    });
  }

  async findByCnpj(cpfCnpj: string): Promise<CustomerRecordWithRelations[]> {
    const normalized = normalizeDocumentDigits(cpfCnpj);
    if (!normalized) return [];

    const rows = await this.db
      .select()
      .from(customers)
      .where(eq(customers.cpfCnpj, normalized))
      .orderBy(asc(customers.departmentKey), asc(customers.createdAt));

    const results: CustomerRecordWithRelations[] = [];
    for (const row of rows) {
      const full = await this.findByIdWithRelations(row.id);
      if (full) results.push(full);
    }
    return results;
  }

  async findByIdWithRelations(id: string): Promise<CustomerRecordWithRelations | null> {
    const [row] = await this.db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!row) return null;

    const contacts = await this.db
      .select()
      .from(customerContacts)
      .where(eq(customerContacts.customerId, id));

    const addresses = await this.db
      .select()
      .from(customerAddresses)
      .where(eq(customerAddresses.customerId, id));

    return {
      id: row.id,
      legacyFirebaseId: row.legacyFirebaseId,
      code: row.code,
      companyId: row.companyId,
      personType: row.personType,
      name: row.name,
      legalName: row.legalName,
      tradeName: row.tradeName,
      cpfCnpj: row.cpfCnpj,
      department: row.department,
      departmentKey: row.departmentKey,
      responsibleName: row.responsibleName,
      phone: row.phone,
      email: row.email,
      status: row.status,
      totalSpent: row.totalSpent,
      ordersCount: row.ordersCount,
      pendingBalance: row.pendingBalance,
      contacts: contacts.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
        contactType: c.contactType,
        isMain: c.isMain,
      })),
      addresses: addresses.map((a) => ({
        id: a.id,
        alias: a.alias,
        zipCode: a.zipCode,
        street: a.street,
        number: a.number,
        neighborhood: a.neighborhood,
        city: a.city,
        state: a.state,
        isMain: a.isMain,
      })),
    };
  }
}

export class PostgresProductRepository implements IProductRepository {
  constructor(private readonly db: PostgresDatabase) {}

  async upsertProductGraph(input: ProductUpsertGraphInput): Promise<ProductRecordWithDetails> {
    const companyId = input.companyId || "madrinha";

    const productId = await this.db.transaction(async (tx) => {
      let existingId: string | null = null;
      if (input.legacyFirebaseId) {
        const [existing] = await tx
          .select({ id: products.id })
          .from(products)
          .where(eq(products.legacyFirebaseId, input.legacyFirebaseId))
          .limit(1);
        existingId = existing?.id ?? null;
      }

      const baseValues = {
        legacyFirebaseId: input.legacyFirebaseId ?? null,
        code: input.code,
        companyId,
        productName: input.productName,
        slug: input.slug ?? null,
        description: input.description ?? "",
        productTypeKind: input.productTypeKind ?? "fabricado",
        saleMode: input.saleMode ?? "varejo",
        isWholesaleEnabled: Boolean(input.isWholesaleEnabled),
        retailPrice: toMoneyString(input.retailPrice),
        wholesalePrice: toMoneyString(input.wholesalePrice ?? 0),
        wholesaleMinQty: input.wholesaleMinQty ?? 1,
        originalPrice: toMoneyString(input.originalPrice ?? input.currentPrice),
        currentPrice: toMoneyString(input.currentPrice),
        categoryId: input.categoryId ?? null,
        subcategoryId: input.subcategoryId ?? null,
        productTypeId: input.productTypeId ?? null,
        legacyCategory: input.legacyCategory ?? "",
        legacySubcategory: input.legacySubcategory ?? "",
        legacyProductType: input.legacyProductType ?? null,
        isKit: Boolean(input.isKit),
        kitType: input.kitType ?? null,
        stock: input.stock ?? 0,
      };

      let resolvedId: string;
      if (existingId) {
        const [updated] = await tx
          .update(products)
          .set(baseValues)
          .where(eq(products.id, existingId))
          .returning({ id: products.id });
        resolvedId = updated.id;
      } else {
        const [inserted] = await tx
          .insert(products)
          .values(baseValues)
          .returning({ id: products.id });
        resolvedId = inserted.id;
      }

      if (input.variationGroups !== undefined) {
        await tx
          .delete(productVariationGroups)
          .where(eq(productVariationGroups.productId, resolvedId));

        for (let gIdx = 0; gIdx < input.variationGroups.length; gIdx++) {
          const group = input.variationGroups[gIdx];
          const [insertedGroup] = await tx
            .insert(productVariationGroups)
            .values({
              productId: resolvedId,
              legacyVariationId: group.legacyVariationId ?? null,
              name: group.name,
              unit: group.unit ?? null,
              selectionType: group.selectionType ?? "single",
              isBasePriceGroup: Boolean(group.isBasePriceGroup),
              displayOrder: group.displayOrder ?? gIdx,
            })
            .returning({ id: productVariationGroups.id });

          if (group.options.length > 0) {
            await tx.insert(productVariationOptions).values(
              group.options.map((opt, oIdx) => ({
                groupId: insertedGroup.id,
                productId: resolvedId,
                legacyOptionId: opt.legacyOptionId ?? null,
                name: opt.name,
                description: opt.description ?? null,
                priceMode: opt.priceMode ?? "none",
                priceDelta: toMoneyString(opt.priceDelta ?? 0),
                ownPrice: opt.ownPrice != null ? toMoneyString(opt.ownPrice) : null,
                stockControlled: Boolean(opt.stockControlled),
                stock: opt.stock ?? 0,
                sku: opt.sku ?? null,
                displayOrder: opt.displayOrder ?? oIdx,
              }))
            );
          }
        }
      }

      if (input.wholesaleTiers !== undefined) {
        await tx
          .delete(productWholesaleTiers)
          .where(eq(productWholesaleTiers.productId, resolvedId));

        if (input.wholesaleTiers.length > 0) {
          await tx.insert(productWholesaleTiers).values(
            input.wholesaleTiers.map((tier) => ({
              productId: resolvedId,
              legacyTierId: tier.legacyTierId ?? null,
              minQty: tier.minQty,
              maxQty: tier.maxQty ?? null,
              unitPrice: toMoneyString(tier.unitPrice),
              productionDays: tier.productionDays ?? null,
            }))
          );
        }
      }

      if (input.addonIds !== undefined) {
        await tx
          .delete(productAvailableAddons)
          .where(eq(productAvailableAddons.productId, resolvedId));

        if (input.addonIds.length > 0) {
          await tx.insert(productAvailableAddons).values(
            input.addonIds.map((addonId, idx) => ({
              productId: resolvedId,
              addonId,
              displayOrder: idx,
            }))
          );
        }
      }

      if (input.kitItems !== undefined) {
        await tx.delete(productKitItems).where(eq(productKitItems.kitProductId, resolvedId));

        if (input.kitItems.length > 0) {
          await tx.insert(productKitItems).values(
            input.kitItems.map((kitItem, idx) => ({
              kitProductId: resolvedId,
              componentKind: kitItem.componentKind,
              targetProductId: kitItem.targetProductId ?? null,
              targetAddonId: kitItem.targetAddonId ?? null,
              targetLegacyId: kitItem.targetLegacyId,
              quantity: toQtyString(kitItem.quantity),
              isOptional: Boolean(kitItem.isOptional),
              displayOrder: kitItem.displayOrder ?? idx,
            }))
          );
        }
      }

      if (input.legacyFirebaseId) {
        await tx
          .insert(legacyFirebaseMappings)
          .values({
            firebaseCollection: "produtos",
            firebaseDocId: input.legacyFirebaseId,
            postgresTable: "products",
            postgresRecordId: resolvedId,
            companyId,
            legacyCode: input.code,
          })
          .onConflictDoUpdate({
            target: [legacyFirebaseMappings.firebaseCollection, legacyFirebaseMappings.firebaseDocId],
            set: {
              postgresTable: "products",
              postgresRecordId: resolvedId,
              companyId,
              legacyCode: input.code,
            },
          });
      }

      return resolvedId;
    });

    const record = await this.findByIdWithDetails(productId);
    if (!record) {
      throw new Error("Falha ao recuperar produto após persistência em PostgreSQL.");
    }
    return record;
  }

  async findByIdWithDetails(id: string): Promise<ProductRecordWithDetails | null> {
    const [row] = await this.db.select().from(products).where(eq(products.id, id)).limit(1);
    if (!row) return null;

    const groups = await this.db
      .select()
      .from(productVariationGroups)
      .where(eq(productVariationGroups.productId, id))
      .orderBy(asc(productVariationGroups.displayOrder));

    const options = await this.db
      .select()
      .from(productVariationOptions)
      .where(eq(productVariationOptions.productId, id))
      .orderBy(asc(productVariationOptions.displayOrder));

    const tiers = await this.db
      .select()
      .from(productWholesaleTiers)
      .where(eq(productWholesaleTiers.productId, id))
      .orderBy(asc(productWholesaleTiers.minQty));

    const availableAddons = await this.db
      .select()
      .from(productAvailableAddons)
      .where(eq(productAvailableAddons.productId, id))
      .orderBy(asc(productAvailableAddons.displayOrder));

    const kitItems = await this.db
      .select()
      .from(productKitItems)
      .where(eq(productKitItems.kitProductId, id))
      .orderBy(asc(productKitItems.displayOrder));

    return {
      id: row.id,
      legacyFirebaseId: row.legacyFirebaseId,
      code: row.code,
      companyId: row.companyId,
      productName: row.productName,
      saleMode: row.saleMode,
      retailPrice: row.retailPrice,
      wholesalePrice: row.wholesalePrice,
      currentPrice: row.currentPrice,
      isKit: row.isKit,
      kitType: row.kitType,
      variationGroups: groups.map((g) => ({
        id: g.id,
        name: g.name,
        selectionType: g.selectionType,
        options: options
          .filter((o) => o.groupId === g.id)
          .map((o) => ({
            id: o.id,
            name: o.name,
            priceMode: o.priceMode,
            priceDelta: o.priceDelta,
            ownPrice: o.ownPrice,
            stock: o.stock,
          })),
      })),
      wholesaleTiers: tiers.map((t) => ({
        id: t.id,
        minQty: t.minQty,
        maxQty: t.maxQty,
        unitPrice: t.unitPrice,
        productionDays: t.productionDays,
      })),
      addonIds: availableAddons.map((a) => a.addonId),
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
}

export class PostgresOrderRepository implements IOrderRepository {
  constructor(private readonly db: PostgresDatabase) {}

  async createOrderWithUnitsAndPersonalizations(
    input: OrderCreateInput
  ): Promise<OrderRecordWithDetails> {
    if (!input.items || input.items.length === 0) {
      throw new Error("Pedido deve conter ao menos 1 item.");
    }

    const companyId = input.companyId || "madrinha";

    const createdOrderId = await this.db.transaction(async (tx) => {
      const subtotalStr = toMoneyString(input.subtotal);
      const discountStr = toMoneyString(input.discount ?? 0);
      const shippingStr = toMoneyString(input.shippingCost ?? 0);
      const totalStr = toMoneyString(input.total);
      const paidStr = toMoneyString(input.paidAmount ?? 0);
      const remainingStr =
        input.remainingAmount !== undefined
          ? toMoneyString(input.remainingAmount)
          : toMoneyString(Math.max(0, Number(totalStr) - Number(paidStr)));

      const [insertedOrder] = await tx
        .insert(orders)
        .values({
          legacyFirebaseId: input.legacyFirebaseId ?? null,
          orderCode: input.orderCode,
          companyId,
          customerId: input.customerId,
          operationType: input.operationType ?? "sale",
          source: input.source ?? "catalog",
          status: input.status ?? "novo pedido",
          paymentStatus: input.paymentStatus ?? "pending",
          paymentMethod: input.paymentMethod ?? null,
          deliveryType: input.deliveryType ?? "retirada",
          subtotal: subtotalStr,
          discount: discountStr,
          shippingCost: shippingStr,
          total: totalStr,
          paidAmount: paidStr,
          remainingAmount: remainingStr,
          consolidatedTotal: totalStr,
          deliveryDate: input.deliveryDate ?? "",
          customerSnapshot: input.customerSnapshot,
          observations: input.observations ?? "",
          idempotencyKeyHash: input.idempotencyKeyHash ?? null,
        })
        .returning({ id: orders.id });

      await tx.insert(orderVersions).values({
        orderId: insertedOrder.id,
        versionNumber: 1,
        author: input.source === "admin" ? "admin" : "customer",
        comment: "Versão inicial do pedido",
        snapshotData: {
          orderCode: input.orderCode,
          customerSnapshot: input.customerSnapshot,
          subtotal: subtotalStr,
          discount: discountStr,
          shippingCost: shippingStr,
          total: totalStr,
          itemsCount: input.items.length,
        },
      });

      for (let lineIdx = 0; lineIdx < input.items.length; lineIdx++) {
        const itemInput = input.items[lineIdx];
        if (itemInput.quantity < 1) {
          throw new Error(`Quantidade inválida no item ${itemInput.productNameSnapshot}.`);
        }

        const [insertedItem] = await tx
          .insert(orderItems)
          .values({
            orderId: insertedOrder.id,
            productId: itemInput.productId ?? null,
            legacyProductId: itemInput.legacyProductId ?? null,
            lineIndex: itemInput.lineIndex ?? lineIdx,
            productCodeSnapshot: itemInput.productCodeSnapshot ?? "",
            productNameSnapshot: itemInput.productNameSnapshot,
            productTypeSnapshot: itemInput.productTypeSnapshot ?? null,
            productSnapshot: itemInput.productSnapshot,
            quantity: itemInput.quantity,
            baseUnitPrice: toMoneyString(itemInput.baseUnitPrice),
            addonsTotal: toMoneyString(itemInput.addonsTotal ?? 0),
            totalItem: toMoneyString(itemInput.totalItem),
            appliedWholesaleTierLabel: itemInput.appliedWholesaleTierLabel ?? null,
            variationKey: itemInput.variationKey ?? null,
            selectedVariationsSnapshot: itemInput.selectedVariationsSnapshot ?? null,
            selectedAddonsSnapshot: itemInput.selectedAddonsSnapshot ?? null,
            observations: itemInput.observations ?? null,
          })
          .returning({ id: orderItems.id });

        const overrideByIndex = new Map<number, NonNullable<typeof itemInput.units>[number]>();
        for (const u of itemInput.units ?? []) {
          overrideByIndex.set(u.unitIndex, u);
        }

        const unitIdByIndex = new Map<number, string>();
        for (let unitIndex = 1; unitIndex <= itemInput.quantity; unitIndex++) {
          const override = overrideByIndex.get(unitIndex);
          const [insertedUnit] = await tx
            .insert(orderItemUnits)
            .values({
              orderId: insertedOrder.id,
              orderItemId: insertedItem.id,
              unitIndex,
              unitCode: override?.unitCode ?? `${input.orderCode}-I${lineIdx + 1}-U${unitIndex}`,
              label:
                override?.label ?? `${itemInput.productNameSnapshot} #${unitIndex}/${itemInput.quantity}`,
              gender: override?.gender ?? "unclassified",
              genderConfirmed: Boolean(override?.genderConfirmed),
              variationLabel: override?.variationLabel ?? null,
              notes: override?.notes ?? null,
            })
            .returning({ id: orderItemUnits.id });

          unitIdByIndex.set(unitIndex, insertedUnit.id);
        }

        for (let pIdx = 0; pIdx < (itemInput.personalizations ?? []).length; pIdx++) {
          const pers = itemInput.personalizations![pIdx];

          const [insertedPers] = await tx
            .insert(orderItemPersonalizations)
            .values({
              orderId: insertedOrder.id,
              orderItemId: insertedItem.id,
              applicationScope: pers.applicationScope,
              groupTitle: pers.groupTitle ?? null,
              fieldKey: pers.fieldKey,
              fieldType: pers.fieldType ?? "text",
              label: pers.label,
              textValue: pers.textValue ?? null,
              fileId: pers.fileId ?? null,
              fileUrlSnapshot: pers.fileUrlSnapshot ?? null,
              notes: pers.notes ?? null,
              displayOrder: pers.displayOrder ?? pIdx,
            })
            .returning({ id: orderItemPersonalizations.id });

          if (pers.fileId) {
            await tx
              .update(personalizationFiles)
              .set({ status: "attached" })
              .where(eq(personalizationFiles.id, pers.fileId));
          }

          let targetIndices: number[] = [];
          if (pers.applicationScope === "collective") {
            targetIndices =
              pers.targetUnitIndices && pers.targetUnitIndices.length > 0
                ? pers.targetUnitIndices
                : Array.from(unitIdByIndex.keys());
          } else {
            if (!pers.targetUnitIndices || pers.targetUnitIndices.length === 0) {
              throw new Error(
                `Personalização '${pers.label}' com escopo '${pers.applicationScope}' exige targetUnitIndices.`
              );
            }
            targetIndices = pers.targetUnitIndices;
          }

          for (const targetIndex of targetIndices) {
            const unitId = unitIdByIndex.get(targetIndex);
            if (!unitId) {
              throw new Error(
                `Unidade #${targetIndex} não existe no item '${itemInput.productNameSnapshot}'.`
              );
            }
            await tx.insert(orderPersonalizationUnitLinks).values({
              personalizationId: insertedPers.id,
              orderItemUnitId: unitId,
              customValueOverride: pers.unitOverrides?.[targetIndex] ?? null,
            });
          }
        }
      }

      if (input.legacyFirebaseId) {
        await tx
          .insert(legacyFirebaseMappings)
          .values({
            firebaseCollection: "pedidos",
            firebaseDocId: input.legacyFirebaseId,
            postgresTable: "orders",
            postgresRecordId: insertedOrder.id,
            companyId,
            legacyCode: input.orderCode,
          })
          .onConflictDoUpdate({
            target: [legacyFirebaseMappings.firebaseCollection, legacyFirebaseMappings.firebaseDocId],
            set: {
              postgresTable: "orders",
              postgresRecordId: insertedOrder.id,
              companyId,
              legacyCode: input.orderCode,
            },
          });
      }

      return insertedOrder.id;
    });

    const details = await this.findOrderDetails(createdOrderId);
    if (!details) {
      throw new Error("Falha ao recuperar pedido após persistência em PostgreSQL.");
    }
    return details;
  }

  async findOrderDetails(orderId: string): Promise<OrderRecordWithDetails | null> {
    const [orderRow] = await this.db
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    if (!orderRow) return null;

    const versions = await this.db
      .select()
      .from(orderVersions)
      .where(eq(orderVersions.orderId, orderId))
      .orderBy(asc(orderVersions.versionNumber));

    const items = await this.db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .orderBy(asc(orderItems.lineIndex));

    const units = await this.db
      .select()
      .from(orderItemUnits)
      .where(eq(orderItemUnits.orderId, orderId))
      .orderBy(asc(orderItemUnits.unitIndex));

    const unitIndexMap = new Map(units.map((u) => [u.id, u.unitIndex]));

    const persRows = await this.db
      .select()
      .from(orderItemPersonalizations)
      .where(eq(orderItemPersonalizations.orderId, orderId))
      .orderBy(asc(orderItemPersonalizations.displayOrder));

    const linksByPers = new Map<
      string,
      Array<{ orderItemUnitId: string; unitIndex: number; customValueOverride: string | null }>
    >();

    for (const p of persRows) {
      const links = await this.db
        .select()
        .from(orderPersonalizationUnitLinks)
        .where(eq(orderPersonalizationUnitLinks.personalizationId, p.id));

      linksByPers.set(
        p.id,
        links
          .map((l) => ({
            orderItemUnitId: l.orderItemUnitId,
            unitIndex: unitIndexMap.get(l.orderItemUnitId) ?? 0,
            customValueOverride: l.customValueOverride,
          }))
          .sort((a, b) => a.unitIndex - b.unitIndex)
      );
    }

    return {
      order: {
        id: orderRow.id,
        legacyFirebaseId: orderRow.legacyFirebaseId,
        orderCode: orderRow.orderCode,
        companyId: orderRow.companyId,
        customerId: orderRow.customerId,
        status: orderRow.status,
        subtotal: orderRow.subtotal,
        discount: orderRow.discount,
        shippingCost: orderRow.shippingCost,
        total: orderRow.total,
        paidAmount: orderRow.paidAmount,
        remainingAmount: orderRow.remainingAmount,
        currentVersion: orderRow.currentVersion,
        customerSnapshot: orderRow.customerSnapshot,
        createdAt: orderRow.createdAt,
      },
      versions: versions.map((v) => ({
        id: v.id,
        versionNumber: v.versionNumber,
        author: v.author,
        comment: v.comment,
      })),
      items: items.map((i) => ({
        id: i.id,
        productId: i.productId,
        productNameSnapshot: i.productNameSnapshot,
        productSnapshot: i.productSnapshot,
        quantity: i.quantity,
        baseUnitPrice: i.baseUnitPrice,
        addonsTotal: i.addonsTotal,
        totalItem: i.totalItem,
      })),
      units: units.map((u) => ({
        id: u.id,
        orderItemId: u.orderItemId,
        unitIndex: u.unitIndex,
        unitCode: u.unitCode,
        label: u.label,
        gender: u.gender,
        checklistCompleted: u.checklistCompleted,
      })),
      personalizations: persRows.map((p) => ({
        id: p.id,
        orderItemId: p.orderItemId,
        applicationScope: p.applicationScope,
        fieldKey: p.fieldKey,
        fieldType: p.fieldType,
        label: p.label,
        textValue: p.textValue,
        fileId: p.fileId,
        linkedUnits: linksByPers.get(p.id) ?? [],
      })),
    };
  }
}

const LEGACY_UNIT_ALIASES: Record<string, string> = {
  un: "unid",
  "un.": "unid",
  und: "unid",
  unid: "unid",
  unidade: "unid",
  unidades: "unid",
  pc: "unid",
  "pç": "unid",
  peca: "unid",
  "peça": "unid",
  gr: "g",
  grama: "g",
  gramas: "g",
  metro: "m",
  metros: "m",
  litro: "l",
  litros: "l",
  min: "minutos",
  minuto: "minutos",
  h: "horas",
  hr: "horas",
  hora: "horas",
};

function normalizeUnitCode(raw?: string | null): string {
  const cleaned = (raw || "unid").trim().toLowerCase();
  return LEGACY_UNIT_ALIASES[cleaned] || cleaned || "unid";
}

export class PostgresInventoryRepository implements IInventoryRepository {
  constructor(private readonly db: PostgresDatabase) {}

  private async resolveConversionFactor(
    executor: Pick<PostgresDatabase, "select">,
    fromUnitRaw: string,
    toUnitRaw: string
  ): Promise<number> {
    const fromUnit = normalizeUnitCode(fromUnitRaw);
    const toUnit = normalizeUnitCode(toUnitRaw);
    if (fromUnit === toUnit) return 1;

    const [direct] = await executor
      .select()
      .from(unitConversions)
      .where(and(eq(unitConversions.fromUnit, fromUnit), eq(unitConversions.toUnit, toUnit)))
      .limit(1);
    if (direct) {
      return Number(direct.factor);
    }

    const [fromMeta] = await executor
      .select()
      .from(measurementUnits)
      .where(eq(measurementUnits.code, fromUnit))
      .limit(1);
    const [toMeta] = await executor
      .select()
      .from(measurementUnits)
      .where(eq(measurementUnits.code, toUnit))
      .limit(1);

    if (!fromMeta || !toMeta) {
      throw new Error(`Unidade de medida desconhecida na conversão: '${fromUnit}' -> '${toUnit}'.`);
    }
    if (fromMeta.dimension !== toMeta.dimension || fromMeta.baseUnitCode !== toMeta.baseUnitCode) {
      throw new Error(
        `Conversão incompatível entre '${fromUnit}' (${fromMeta.dimension}) e '${toUnit}' (${toMeta.dimension}).`
      );
    }

    return Number(fromMeta.toBaseFactor) / Number(toMeta.toBaseFactor);
  }

  async convertQuantity(
    quantity: string | number,
    fromUnit: string,
    toUnit: string
  ): Promise<UnitConversionResult> {
    const qtyNum = Number(quantity);
    if (!Number.isFinite(qtyNum)) {
      throw new Error("Quantidade inválida para conversão de unidade.");
    }
    const factor = await this.resolveConversionFactor(this.db, fromUnit, toUnit);
    const converted = qtyNum * factor;
    return {
      fromUnit: fromUnit.trim().toLowerCase(),
      toUnit: toUnit.trim().toLowerCase(),
      factor: toCostDecimalString(factor),
      inputQuantity: toCostDecimalString(qtyNum),
      convertedQuantity: toCostDecimalString(converted),
    };
  }

  async upsertInsumo(input: InsumoUpsertInput): Promise<InsumoRecord> {
    const companyId = input.companyId || "madrinha";
    const unit = normalizeUnitCode(input.unit);
    const costStr = toCostDecimalString(input.unitCost ?? 0);

    const row = await this.db.transaction(async (tx) => {
      let existingId: string | null = null;
      if (input.legacyFirebaseId) {
        const [existing] = await tx
          .select({ id: insumos.id })
          .from(insumos)
          .where(eq(insumos.legacyFirebaseId, input.legacyFirebaseId))
          .limit(1);
        existingId = existing?.id ?? null;
      }

      const payload = {
        legacyFirebaseId: input.legacyFirebaseId ?? null,
        code: input.code,
        companyId,
        name: input.name,
        classification: input.classification ?? "insumo",
        isManufactured: Boolean(input.isManufactured),
        productionMode: input.productionMode ?? "estoque",
        recipeYield: toCostDecimalString(input.recipeYield ?? 1),
        unit,
        quantity: toCostDecimalString(input.quantity ?? 0),
        minQuantity: toCostDecimalString(input.minQuantity ?? 0),
        criticalLimit: toCostDecimalString(input.criticalLimit ?? 0),
        unitCost: costStr,
        costPrice: costStr,
        unitValue: costStr,
        supplierId: input.supplierId ?? null,
        supplierName: input.supplierName ?? null,
        brand: input.brand ?? null,
        description: input.description ?? null,
      };

      if (existingId) {
        const [updated] = await tx
          .update(insumos)
          .set(payload)
          .where(eq(insumos.id, existingId))
          .returning();
        return updated;
      }

      const [inserted] = await tx.insert(insumos).values(payload).returning();
      return inserted;
    });

    return {
      id: row.id,
      legacyFirebaseId: row.legacyFirebaseId,
      code: row.code,
      companyId: row.companyId,
      name: row.name,
      classification: row.classification,
      isManufactured: row.isManufactured,
      unit: row.unit,
      quantity: row.quantity,
      unitCost: row.unitCost,
      computedRecipeTotalCost: row.computedRecipeTotalCost,
    };
  }

  async setComponentComposition(
    parentComponentId: string,
    items: ComponentCompositionItemInput[]
  ): Promise<{ computedRecipeTotalCost: string; unitCost: string }> {
    return this.db.transaction(async (tx) => {
      const [parent] = await tx
        .select()
        .from(insumos)
        .where(eq(insumos.id, parentComponentId))
        .limit(1);
      if (!parent) {
        throw new Error(`Componente pai '${parentComponentId}' não encontrado.`);
      }

      // Verificação de referência circular direta ou indireta em composição multinível
      const visited = new Set<string>([parentComponentId]);
      const queue = items.map((i) => i.childInsumoId);
      while (queue.length > 0) {
        const candidateId = queue.shift()!;
        if (candidateId === parentComponentId) {
          throw new Error(
            "Referência circular detectada na composição do componente fabricado."
          );
        }
        if (visited.has(candidateId)) continue;
        visited.add(candidateId);
        const childLinks = await tx
          .select({ childInsumoId: componentCompositionItems.childInsumoId })
          .from(componentCompositionItems)
          .where(eq(componentCompositionItems.parentComponentId, candidateId));
        for (const link of childLinks) {
          if (link.childInsumoId === parentComponentId) {
            throw new Error(
              "Referência circular indireta detectada na composição do componente fabricado."
            );
          }
          if (!visited.has(link.childInsumoId)) {
            queue.push(link.childInsumoId);
          }
        }
      }

      await tx
        .delete(componentCompositionItems)
        .where(eq(componentCompositionItems.parentComponentId, parentComponentId));

      let totalRecipeCost = 0;
      for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        const [child] = await tx
          .select()
          .from(insumos)
          .where(eq(insumos.id, item.childInsumoId))
          .limit(1);
        if (!child) {
          throw new Error(`Insumo/componente filho '${item.childInsumoId}' não encontrado.`);
        }

        const itemUnit = normalizeUnitCode(item.unit);
        const factor = await this.resolveConversionFactor(tx, itemUnit, child.unit);
        const qtyInChildUnit = Number(item.quantity) * factor;
        totalRecipeCost += qtyInChildUnit * Number(child.unitCost);

        await tx.insert(componentCompositionItems).values({
          parentComponentId,
          childInsumoId: item.childInsumoId,
          quantity: toCostDecimalString(item.quantity),
          unit: itemUnit,
          displayOrder: item.displayOrder ?? idx,
        });
      }

      const recipeYieldNum = Math.max(0.000001, Number(parent.recipeYield || 1));
      const unitCostNum = totalRecipeCost / recipeYieldNum;
      const computedRecipeTotalCostStr = toCostDecimalString(totalRecipeCost);
      const unitCostStr = toCostDecimalString(unitCostNum);

      await tx
        .update(insumos)
        .set({
          isManufactured: true,
          computedRecipeTotalCost: computedRecipeTotalCostStr,
          unitCost: unitCostStr,
          costPrice: unitCostStr,
          unitValue: unitCostStr,
        })
        .where(eq(insumos.id, parentComponentId));

      return {
        computedRecipeTotalCost: computedRecipeTotalCostStr,
        unitCost: unitCostStr,
      };
    });
  }

  async recordStockMovement(
    input: StockMovementCreateInput
  ): Promise<{ movement: StockMovementRecord; alreadyExisted: boolean }> {
    return this.db.transaction(async (tx) => {
      if (input.idempotencyKey) {
        const [existing] = await tx
          .select()
          .from(stockMovements)
          .where(eq(stockMovements.idempotencyKey, input.idempotencyKey))
          .limit(1);
        if (existing) {
          return {
            alreadyExisted: true,
            movement: {
              id: existing.id,
              insumoId: existing.insumoId,
              orderId: existing.orderId,
              type: existing.type,
              movementCategory: existing.movementCategory,
              quantity: existing.quantity,
              previousQuantity: existing.previousQuantity,
              newQuantity: existing.newQuantity,
              unit: existing.unit,
              unitCostSnapshot: existing.unitCostSnapshot,
              totalCostSnapshot: existing.totalCostSnapshot,
              idempotencyKey: existing.idempotencyKey,
              occurredAt: existing.occurredAt,
            },
          };
        }
      }

      const [insumo] = await tx
        .select()
        .from(insumos)
        .where(eq(insumos.id, input.insumoId))
        .limit(1);
      if (!insumo) {
        throw new Error(`Insumo '${input.insumoId}' não encontrado para movimentação.`);
      }

      const movementUnit = (input.unit || insumo.unit).trim().toLowerCase();
      const factor = await this.resolveConversionFactor(tx, movementUnit, insumo.unit);
      const qtyInStockUnit = Number(input.quantity) * factor;
      const prevQty = Number(insumo.quantity);

      let nextQty = prevQty;
      if (input.type === "entrada") {
        nextQty = prevQty + qtyInStockUnit;
      } else if (input.type === "saida") {
        nextQty = Math.max(0, prevQty - qtyInStockUnit);
      } else {
        nextQty = qtyInStockUnit;
      }

      const unitCost =
        input.unitCostSnapshot !== undefined
          ? Number(input.unitCostSnapshot)
          : Number(insumo.unitCost);
      const totalCost = qtyInStockUnit * unitCost;

      await tx
        .update(insumos)
        .set({
          quantity: toCostDecimalString(nextQty),
        })
        .where(eq(insumos.id, insumo.id));

      const [inserted] = await tx
        .insert(stockMovements)
        .values({
          legacyFirebaseId: input.legacyFirebaseId ?? null,
          legacyCollection: input.legacyCollection ?? null,
          companyId: input.companyId || insumo.companyId,
          insumoId: insumo.id,
          orderId: input.orderId ?? null,
          purchaseOrderId: input.purchaseOrderId ?? null,
          type: input.type,
          movementCategory: input.movementCategory ?? input.type,
          quantity: toCostDecimalString(qtyInStockUnit),
          previousQuantity: toCostDecimalString(prevQty),
          newQuantity: toCostDecimalString(nextQty),
          unit: insumo.unit,
          unitCostSnapshot: toCostDecimalString(unitCost),
          totalCostSnapshot: toCostDecimalString(totalCost),
          origin: input.origin ?? null,
          description: input.description ?? null,
          reason: input.reason ?? null,
          idempotencyKey: input.idempotencyKey ?? null,
          actorUserId: input.actorUserId ?? "system",
        })
        .returning();

      return {
        alreadyExisted: false,
        movement: {
          id: inserted.id,
          insumoId: inserted.insumoId,
          orderId: inserted.orderId,
          type: inserted.type,
          movementCategory: inserted.movementCategory,
          quantity: inserted.quantity,
          previousQuantity: inserted.previousQuantity,
          newQuantity: inserted.newQuantity,
          unit: inserted.unit,
          unitCostSnapshot: inserted.unitCostSnapshot,
          totalCostSnapshot: inserted.totalCostSnapshot,
          idempotencyKey: inserted.idempotencyKey,
          occurredAt: inserted.occurredAt,
        },
      };
    });
  }

  async upsertEquipment(input: EquipmentUpsertInput): Promise<EquipmentRecord> {
    const companyId = input.companyId || "madrinha";
    const acq = Number(input.acquisitionValue || 0);
    const res = Number(input.residualValue || 0);
    const life = Number(input.estimatedUsefulLife || 0);
    const wearRate = life > 0 ? Math.max(0, (acq - res) / life) : 0;

    const maintCost = Number(input.maintenanceEstimatedCost || 0);
    const maintInterval = Number(input.maintenanceInterval || 0);
    const maintRate = maintInterval > 0 ? Math.max(0, maintCost / maintInterval) : 0;

    const [inserted] = await this.db
      .insert(equipments)
      .values({
        legacyFirebaseId: input.legacyFirebaseId ?? null,
        code: input.code,
        companyId,
        name: input.name,
        brand: input.brand ?? "",
        model: input.model ?? "",
        acquisitionValue: toMoneyString(acq),
        residualValue: toMoneyString(res),
        estimatedUsefulLife: toCostDecimalString(life),
        usageUnit: input.usageUnit ?? "minutos",
        wearRatePerUnit: toCostDecimalString(wearRate),
        maintenanceEstimatedCost: toMoneyString(maintCost),
        maintenanceInterval: toCostDecimalString(maintInterval),
        maintenanceRatePerUnit: toCostDecimalString(maintRate),
        status: input.status ?? "disponivel",
        notes: input.notes ?? null,
      })
      .returning();

    return {
      id: inserted.id,
      code: inserted.code,
      companyId: inserted.companyId,
      name: inserted.name,
      usageUnit: inserted.usageUnit,
      wearRatePerUnit: inserted.wearRatePerUnit,
      maintenanceRatePerUnit: inserted.maintenanceRatePerUnit,
      accumulatedUsage: inserted.accumulatedUsage,
      status: inserted.status,
    };
  }

  async recordPurchaseOrderAndReceive(
    input: PurchaseOrderReceiveInput
  ): Promise<{ purchaseOrderId: string; movementsCreated: number }> {
    return this.db.transaction(async (tx) => {
      const companyId = input.companyId || "madrinha";
      const totalVal = input.items.reduce((acc, item) => acc + Number(item.totalPrice || 0), 0);

      const [po] = await tx
        .insert(purchaseOrders)
        .values({
          legacyFirebaseId: input.legacyFirebaseId ?? null,
          code: input.code,
          companyId,
          supplierId: input.supplierId ?? null,
          supplierName: input.supplierName,
          totalValue: toMoneyString(totalVal),
          status: "recebido",
          notes: input.notes ?? null,
          receivedAt: new Date(),
        })
        .returning();

      let movementsCreated = 0;
      for (const item of input.items) {
        const normalizedItemUnit = normalizeUnitCode(item.unit);
        await tx.insert(purchaseOrderItems).values({
          purchaseOrderId: po.id,
          insumoId: item.insumoId,
          nameSnapshot: item.nameSnapshot,
          quantity: toCostDecimalString(item.quantity),
          unit: normalizedItemUnit,
          unitPrice: toCostDecimalString(item.unitPrice),
          totalPrice: toMoneyString(item.totalPrice),
        });

        const [insumo] = await tx
          .select()
          .from(insumos)
          .where(eq(insumos.id, item.insumoId))
          .limit(1);
        if (!insumo) {
          throw new Error(`Insumo '${item.insumoId}' não encontrado ao receber compra.`);
        }

        const factor = await this.resolveConversionFactor(
          tx,
          normalizedItemUnit,
          insumo.unit
        );
        const addedQty = Number(item.quantity) * factor;
        const prevQty = Number(insumo.quantity);
        const newQty = prevQty + addedQty;

        // Custo médio ponderado com 6 casas decimais
        const unitCostInStockUnit = Number(item.totalPrice) / Math.max(0.000001, addedQty);
        const weightedCost =
          newQty > 0
            ? (prevQty * Number(insumo.unitCost) + addedQty * unitCostInStockUnit) / newQty
            : unitCostInStockUnit;

        await tx
          .update(insumos)
          .set({
            quantity: toCostDecimalString(newQty),
            unitCost: toCostDecimalString(weightedCost),
            costPrice: toCostDecimalString(weightedCost),
            unitValue: toCostDecimalString(weightedCost),
          })
          .where(eq(insumos.id, insumo.id));

        await tx.insert(stockMovements).values({
          companyId,
          insumoId: insumo.id,
          purchaseOrderId: po.id,
          type: "entrada",
          movementCategory: "entrada",
          quantity: toCostDecimalString(addedQty),
          previousQuantity: toCostDecimalString(prevQty),
          newQuantity: toCostDecimalString(newQty),
          unit: insumo.unit,
          unitCostSnapshot: toCostDecimalString(unitCostInStockUnit),
          totalCostSnapshot: toCostDecimalString(Number(item.totalPrice)),
          origin: `compra:${input.code}`,
          description: `Recebimento pedido de compra ${input.code}`,
          idempotencyKey: `po_rcv:${po.id}:${insumo.id}`,
        });
        movementsCreated += 1;
      }

      return { purchaseOrderId: po.id, movementsCreated };
    });
  }
}

export class PostgresProductionLossRepository implements IProductionLossRepository {
  constructor(private readonly db: PostgresDatabase) {}

  private mapLossRow(row: typeof productionLossesReworks.$inferSelect): ProductionLossRecord {
    return {
      id: row.id,
      companyId: row.companyId,
      orderId: row.orderId,
      orderItemId: row.orderItemId,
      orderItemUnitId: row.orderItemUnitId,
      recordKind: row.recordKind,
      insumoId: row.insumoId,
      equipmentId: row.equipmentId,
      stockMovementId: row.stockMovementId,
      quantity: row.quantity,
      unit: row.unit,
      additionalMinutes: row.additionalMinutes,
      unitCostSnapshot: row.unitCostSnapshot,
      totalCost: row.totalCost,
      monetaryImpact: row.monetaryImpact,
      reason: row.reason,
      responsibleName: row.responsibleName,
      idempotencyKey: row.idempotencyKey,
      isAccounted: row.isAccounted,
      occurredAt: row.occurredAt,
    };
  }

  private async resolveFactor(
    executor: Pick<PostgresDatabase, "select">,
    fromUnitRaw: string,
    toUnitRaw: string
  ): Promise<number> {
    const fromUnit = fromUnitRaw.trim().toLowerCase();
    const toUnit = toUnitRaw.trim().toLowerCase();
    if (fromUnit === toUnit) return 1;

    const [direct] = await executor
      .select()
      .from(unitConversions)
      .where(and(eq(unitConversions.fromUnit, fromUnit), eq(unitConversions.toUnit, toUnit)))
      .limit(1);
    if (direct) return Number(direct.factor);

    const [fromMeta] = await executor
      .select()
      .from(measurementUnits)
      .where(eq(measurementUnits.code, fromUnit))
      .limit(1);
    const [toMeta] = await executor
      .select()
      .from(measurementUnits)
      .where(eq(measurementUnits.code, toUnit))
      .limit(1);

    if (!fromMeta || !toMeta || fromMeta.baseUnitCode !== toMeta.baseUnitCode) {
      throw new Error(`Conversão incompatível entre '${fromUnit}' e '${toUnit}'.`);
    }
    return Number(fromMeta.toBaseFactor) / Number(toMeta.toBaseFactor);
  }

  async recordLossOrRework(input: ProductionLossCreateInput): Promise<{
    record: ProductionLossRecord;
    alreadyAccounted: boolean;
    stockMovementId: string | null;
  }> {
    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(productionLossesReworks)
        .where(eq(productionLossesReworks.idempotencyKey, input.idempotencyKey))
        .limit(1);

      if (existing) {
        return {
          record: this.mapLossRow(existing),
          alreadyAccounted: true,
          stockMovementId: existing.stockMovementId,
        };
      }

      const [orderRow] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.orderId))
        .limit(1);
      if (!orderRow) {
        throw new Error(`Pedido '${input.orderId}' não encontrado para registro de perda.`);
      }

      const companyId = input.companyId || orderRow.companyId;
      const lossUnit = normalizeUnitCode(input.unit);
      const qtyNum = Number(input.quantity ?? 0);
      let unitCostNum = Number(input.unitCostSnapshot ?? 0);
      let totalCostNum = Number(input.totalCost ?? 0);
      let stockMovementId: string | null = null;

      if (input.insumoId && qtyNum > 0) {
        const [insumo] = await tx
          .select()
          .from(insumos)
          .where(eq(insumos.id, input.insumoId))
          .limit(1);
        if (!insumo) {
          throw new Error(`Insumo/componente '${input.insumoId}' não encontrado.`);
        }

        const factorToStock = await this.resolveFactor(tx, lossUnit, insumo.unit);
        const qtyToDeduct = qtyNum * factorToStock;
        const prevQty = Number(insumo.quantity);
        const nextQty = Math.max(0, prevQty - qtyToDeduct);

        if (input.unitCostSnapshot === undefined) {
          unitCostNum = Number(insumo.unitCost) * factorToStock;
        }
        if (input.totalCost === undefined) {
          totalCostNum = qtyNum * unitCostNum;
        }

        await tx
          .update(insumos)
          .set({ quantity: toCostDecimalString(nextQty) })
          .where(eq(insumos.id, insumo.id));

        const [mv] = await tx
          .insert(stockMovements)
          .values({
            companyId,
            insumoId: insumo.id,
            orderId: input.orderId,
            type: "saida",
            movementCategory: "perda",
            quantity: toCostDecimalString(qtyToDeduct),
            previousQuantity: toCostDecimalString(prevQty),
            newQuantity: toCostDecimalString(nextQty),
            unit: insumo.unit,
            unitCostSnapshot: toCostDecimalString(insumo.unitCost),
            totalCostSnapshot: toCostDecimalString(totalCostNum),
            origin: `perda:${input.recordKind}`,
            description: `Perda de produção (${input.recordKind}) no pedido ${orderRow.orderCode}`,
            reason: input.reason,
            idempotencyKey: `loss_mv:${input.idempotencyKey}`,
            actorUserId: input.responsibleUserId ?? input.responsibleName,
          })
          .returning({ id: stockMovements.id });
        stockMovementId = mv.id;
      } else if (input.equipmentId) {
        const [eqRow] = await tx
          .select()
          .from(equipments)
          .where(eq(equipments.id, input.equipmentId))
          .limit(1);
        if (!eqRow) {
          throw new Error(`Equipamento '${input.equipmentId}' não encontrado.`);
        }
        if (input.unitCostSnapshot === undefined && input.recordKind === "equipment_usage") {
          unitCostNum = Number(eqRow.wearRatePerUnit) + Number(eqRow.maintenanceRatePerUnit);
        }
        if (input.totalCost === undefined) {
          totalCostNum = qtyNum * unitCostNum;
        }
      } else if (input.totalCost === undefined) {
        totalCostNum = qtyNum * unitCostNum;
      }

      const [inserted] = await tx
        .insert(productionLossesReworks)
        .values({
          companyId,
          orderId: input.orderId,
          orderItemId: input.orderItemId ?? null,
          orderItemUnitId: input.orderItemUnitId ?? null,
          recordKind: input.recordKind,
          insumoId: input.insumoId ?? null,
          equipmentId: input.equipmentId ?? null,
          stockMovementId,
          quantity: toCostDecimalString(qtyNum),
          unit: lossUnit,
          additionalMinutes: toCostDecimalString(input.additionalMinutes ?? 0),
          unitCostSnapshot: toCostDecimalString(unitCostNum),
          totalCost: toCostDecimalString(totalCostNum),
          monetaryImpact: toMoneyString(totalCostNum),
          reason: input.reason,
          responsibleName: input.responsibleName,
          responsibleUserId: input.responsibleUserId ?? null,
          idempotencyKey: input.idempotencyKey,
          isAccounted: true,
          notes: input.notes ?? null,
        })
        .returning();

      // Recalcula snapshot de custos caso o pedido já possua um snapshot financeiro
      const [snapshot] = await tx
        .select()
        .from(orderCostSnapshots)
        .where(eq(orderCostSnapshots.orderId, input.orderId))
        .limit(1);
      if (snapshot) {
        const allLosses = await tx
          .select({ totalCost: productionLossesReworks.totalCost })
          .from(productionLossesReworks)
          .where(eq(productionLossesReworks.orderId, input.orderId));
        const lossesSum = allLosses.reduce((acc, r) => acc + Number(r.totalCost), 0);
        const actualTotal =
          Number(snapshot.actualInsumosCost) +
          Number(snapshot.actualComponentsCost) +
          Number(snapshot.actualEquipmentCost) +
          Number(snapshot.actualLaborCost) +
          lossesSum;
        const netRev = Number(snapshot.netRevenue);
        const realizedProfit = netRev - actualTotal;
        const margin = netRev > 0 ? (realizedProfit / netRev) * 100 : 0;

        await tx
          .update(orderCostSnapshots)
          .set({
            lossesReworksCost: toCostDecimalString(lossesSum),
            actualTotalCost: toCostDecimalString(actualTotal),
            realizedProfit: toMoneyString(realizedProfit),
            profitMarginPercent: toMoneyString(margin),
            calculatedAt: new Date(),
          })
          .where(eq(orderCostSnapshots.id, snapshot.id));
      }

      return {
        record: this.mapLossRow(inserted),
        alreadyAccounted: false,
        stockMovementId,
      };
    });
  }

  async listLossesByOrder(orderId: string): Promise<ProductionLossRecord[]> {
    const rows = await this.db
      .select()
      .from(productionLossesReworks)
      .where(eq(productionLossesReworks.orderId, orderId))
      .orderBy(asc(productionLossesReworks.occurredAt));
    return rows.map((r) => this.mapLossRow(r));
  }
}

export class PostgresFinanceRepository implements IFinanceRepository {
  constructor(private readonly db: PostgresDatabase) {}

  private mapPayment(row: typeof orderPayments.$inferSelect): OrderPaymentRecord {
    return {
      id: row.id,
      orderId: row.orderId,
      companyId: row.companyId,
      paymentPhase: row.paymentPhase,
      paymentMethod: row.paymentMethod,
      amount: row.amount,
      discountApplied: row.discountApplied,
      feeAmount: row.feeAmount,
      status: row.status,
      paymentDate: row.paymentDate,
      mpPaymentId: row.mpPaymentId,
      idempotencyKey: row.idempotencyKey,
    };
  }

  private async recalculateOrderPaidTotals(
    tx: Parameters<Parameters<PostgresDatabase["transaction"]>[0]>[0],
    orderId: string
  ): Promise<void> {
    const [orderRow] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!orderRow) return;

    const payments = await tx
      .select()
      .from(orderPayments)
      .where(eq(orderPayments.orderId, orderId));

    const paidTotal = payments.reduce((acc, p) => {
      if (p.status === "paid" && p.paymentPhase !== "refund") {
        return acc + Number(p.amount);
      }
      if (p.paymentPhase === "refund" && p.status === "refunded") {
        return acc - Number(p.amount);
      }
      return acc;
    }, 0);

    const total = Number(orderRow.total);
    const remaining = Math.max(0, total - paidTotal);
    const paymentStatus =
      paidTotal <= 0 ? "pending" : remaining <= 0.01 ? "paid" : "partial";

    await tx
      .update(orders)
      .set({
        paidAmount: toMoneyString(Math.max(0, paidTotal)),
        remainingAmount: toMoneyString(remaining),
        paymentStatus,
      })
      .where(eq(orders.id, orderId));
  }

  async recordOrderPayment(
    input: OrderPaymentCreateInput
  ): Promise<{ payment: OrderPaymentRecord; alreadyExisted: boolean }> {
    return this.db.transaction(async (tx) => {
      if (input.idempotencyKey) {
        const [existing] = await tx
          .select()
          .from(orderPayments)
          .where(eq(orderPayments.idempotencyKey, input.idempotencyKey))
          .limit(1);
        if (existing) {
          return { payment: this.mapPayment(existing), alreadyExisted: true };
        }
      }

      const [orderRow] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.orderId))
        .limit(1);
      if (!orderRow) {
        throw new Error(`Pedido '${input.orderId}' não encontrado para pagamento.`);
      }

      const companyId = input.companyId || orderRow.companyId;
      const [inserted] = await tx
        .insert(orderPayments)
        .values({
          legacyPaymentId: input.legacyPaymentId ?? null,
          orderId: input.orderId,
          companyId,
          paymentPhase: input.paymentPhase ?? "full",
          paymentMethod: input.paymentMethod,
          amount: toMoneyString(input.amount),
          discountApplied: toMoneyString(input.discountApplied ?? 0),
          feeAmount: toMoneyString(input.feeAmount ?? 0),
          status: input.status ?? "paid",
          paymentDate: input.paymentDate,
          mpPaymentId: input.mpPaymentId ?? null,
          idempotencyKey: input.idempotencyKey ?? null,
          description: input.description ?? null,
        })
        .returning();

      if (input.createFinanceEntry !== false) {
        await tx.insert(financeEntries).values({
          companyId,
          orderId: input.orderId,
          entryType: input.paymentPhase === "refund" ? "refund" : "revenue",
          category: "Vendas",
          description:
            input.description ??
            `Pagamento (${input.paymentPhase ?? "full"}) pedido ${orderRow.orderCode}`,
          amount: toMoneyString(input.amount),
          discountAmount: toMoneyString(input.discountApplied ?? 0),
          paidAmount: input.status === "pending" ? "0.00" : toMoneyString(input.amount),
          entryDate: input.paymentDate,
          status: input.status === "pending" ? "pending" : "paid",
          paymentMethod: input.paymentMethod,
          marketplaceTax: toMoneyString(input.feeAmount ?? 0),
          idempotencyKey: input.idempotencyKey ? `fin:${input.idempotencyKey}` : null,
        });
      }

      await this.recalculateOrderPaidTotals(tx, input.orderId);
      return { payment: this.mapPayment(inserted), alreadyExisted: false };
    });
  }

  async upsertOrderCostSnapshot(
    input: OrderCostSnapshotUpsertInput
  ): Promise<OrderCostSnapshotRecord> {
    return this.db.transaction(async (tx) => {
      const [orderRow] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.orderId))
        .limit(1);
      if (!orderRow) {
        throw new Error(`Pedido '${input.orderId}' não encontrado para snapshot financeiro.`);
      }

      const companyId = input.companyId || orderRow.companyId;
      const losses = await tx
        .select({ totalCost: productionLossesReworks.totalCost })
        .from(productionLossesReworks)
        .where(eq(productionLossesReworks.orderId, input.orderId));
      const lossesSum = losses.reduce((acc, row) => acc + Number(row.totalCost), 0);

      const estInsumos = Number(input.estimatedInsumosCost ?? 0);
      const estComp = Number(input.estimatedComponentsCost ?? 0);
      const estEq = Number(input.estimatedEquipmentCost ?? 0);
      const estLabor = Number(input.estimatedLaborCost ?? 0);
      const estOverhead = Number(input.estimatedOverheadCost ?? 0);
      const estTotal = estInsumos + estComp + estEq + estLabor + estOverhead;

      const actInsumos = Number(input.actualInsumosCost ?? estInsumos);
      const actComp = Number(input.actualComponentsCost ?? estComp);
      const actEq = Number(input.actualEquipmentCost ?? estEq);
      const actLabor = Number(input.actualLaborCost ?? estLabor);
      const actTotal = actInsumos + actComp + actEq + actLabor + lossesSum;

      const grossRev = Number(input.grossRevenue);
      const discounts = Number(input.discountsTotal ?? 0);
      const taxes = Number(input.marketplaceTaxesTotal ?? 0);
      const netRev = Math.max(0, grossRev - discounts - taxes);

      const estProfit = netRev - estTotal;
      const realizedProfit = netRev - actTotal;
      const margin = netRev > 0 ? (realizedProfit / netRev) * 100 : 0;

      const values = {
        orderId: input.orderId,
        companyId,
        estimatedInsumosCost: toCostDecimalString(estInsumos),
        estimatedComponentsCost: toCostDecimalString(estComp),
        estimatedEquipmentCost: toCostDecimalString(estEq),
        estimatedLaborCost: toCostDecimalString(estLabor),
        estimatedOverheadCost: toCostDecimalString(estOverhead),
        estimatedTotalCost: toCostDecimalString(estTotal),
        actualInsumosCost: toCostDecimalString(actInsumos),
        actualComponentsCost: toCostDecimalString(actComp),
        actualEquipmentCost: toCostDecimalString(actEq),
        actualLaborCost: toCostDecimalString(actLabor),
        lossesReworksCost: toCostDecimalString(lossesSum),
        actualTotalCost: toCostDecimalString(actTotal),
        grossRevenue: toMoneyString(grossRev),
        discountsTotal: toMoneyString(discounts),
        marketplaceTaxesTotal: toMoneyString(taxes),
        netRevenue: toMoneyString(netRev),
        estimatedProfit: toMoneyString(estProfit),
        realizedProfit: toMoneyString(realizedProfit),
        profitMarginPercent: toMoneyString(margin),
        calculatedAt: new Date(),
      };

      const [row] = await tx
        .insert(orderCostSnapshots)
        .values(values)
        .onConflictDoUpdate({
          target: orderCostSnapshots.orderId,
          set: values,
        })
        .returning();

      return {
        id: row.id,
        orderId: row.orderId,
        companyId: row.companyId,
        estimatedInsumosCost: row.estimatedInsumosCost,
        estimatedComponentsCost: row.estimatedComponentsCost,
        estimatedEquipmentCost: row.estimatedEquipmentCost,
        estimatedLaborCost: row.estimatedLaborCost,
        estimatedOverheadCost: row.estimatedOverheadCost,
        estimatedTotalCost: row.estimatedTotalCost,
        actualInsumosCost: row.actualInsumosCost,
        actualComponentsCost: row.actualComponentsCost,
        actualEquipmentCost: row.actualEquipmentCost,
        actualLaborCost: row.actualLaborCost,
        lossesReworksCost: row.lossesReworksCost,
        actualTotalCost: row.actualTotalCost,
        grossRevenue: row.grossRevenue,
        discountsTotal: row.discountsTotal,
        marketplaceTaxesTotal: row.marketplaceTaxesTotal,
        netRevenue: row.netRevenue,
        estimatedProfit: row.estimatedProfit,
        realizedProfit: row.realizedProfit,
        profitMarginPercent: row.profitMarginPercent,
      };
    });
  }

  async applyIdempotentMercadoPagoSettlement(
    input: MercadoPagoSettlementInput
  ): Promise<MercadoPagoSettlementResult> {
    const settlementKey = `mp_${input.mpPaymentId}`;

    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(paymentSettlements)
        .where(eq(paymentSettlements.settlementKey, settlementKey))
        .limit(1);

      if (existing) {
        const [reconcil] = await tx
          .select({ id: paymentReconciliationPending.id })
          .from(paymentReconciliationPending)
          .where(eq(paymentReconciliationPending.reconciliationKey, settlementKey))
          .limit(1);
        const [payment] = await tx
          .select({ id: orderPayments.id })
          .from(orderPayments)
          .where(eq(orderPayments.idempotencyKey, settlementKey))
          .limit(1);

        return {
          settlementId: existing.id,
          settlementKey,
          status: existing.status as "settled" | "divergent_pending_review",
          alreadyProcessed: true,
          reconciliationPendingId: reconcil?.id ?? null,
          orderPaymentId: payment?.id ?? null,
        };
      }

      const [orderRow] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.orderId))
        .limit(1);
      if (!orderRow) {
        throw new Error(`Pedido '${input.orderId}' não encontrado para liquidação MP.`);
      }

      const companyId = input.companyId || orderRow.companyId;
      const amountPaid = Number(input.amountPaid);
      const expectedAmount = Number(input.expectedAmount);
      const collectorMismatch = Boolean(
        input.expectedCollectorId &&
          input.collectorId &&
          input.expectedCollectorId !== input.collectorId
      );
      const amountMismatch = Math.abs(amountPaid - expectedAmount) > 0.01;
      const isDivergent = collectorMismatch || amountMismatch;

      if (isDivergent) {
        const reason = collectorMismatch
          ? "Conta recebedora (collector_id) divergente da esperada."
          : `Valor pago (R$ ${amountPaid.toFixed(2)}) diverge do esperado (R$ ${expectedAmount.toFixed(2)}).`;

        const [settlement] = await tx
          .insert(paymentSettlements)
          .values({
            settlementKey,
            mpPaymentId: input.mpPaymentId,
            orderId: input.orderId,
            companyId,
            paymentPhase: input.paymentPhase ?? "full",
            status: "divergent_pending_review",
            code: input.orderCode,
            amount: toMoneyString(amountPaid),
            expectedAmount: toMoneyString(expectedAmount),
            currencyId: input.currencyId ?? "BRL",
            collectorId: input.collectorId ?? null,
            sourceChannel: input.sourceChannel ?? "Webhook",
            reason,
          })
          .returning();

        const [reconcil] = await tx
          .insert(paymentReconciliationPending)
          .values({
            reconciliationKey: settlementKey,
            mpPaymentId: input.mpPaymentId,
            orderId: input.orderId,
            orderCode: input.orderCode,
            companyId,
            status: "pending_review",
            divergenceType: collectorMismatch ? "collector_mismatch" : "amount_mismatch",
            amountPaid: toMoneyString(amountPaid),
            expectedAmount: toMoneyString(expectedAmount),
            difference: toMoneyString(amountPaid - expectedAmount),
            currencyId: input.currencyId ?? "BRL",
            collectorId: input.collectorId ?? null,
            expectedCollectorId: input.expectedCollectorId ?? null,
            preferenceId: input.preferenceId ?? null,
            paymentMethodId: input.paymentMethodId ?? null,
            reason,
            sourceChannel: input.sourceChannel ?? "Webhook",
          })
          .returning();

        return {
          settlementId: settlement.id,
          settlementKey,
          status: "divergent_pending_review",
          alreadyProcessed: false,
          reconciliationPendingId: reconcil.id,
          orderPaymentId: null,
        };
      }

      const [settlement] = await tx
        .insert(paymentSettlements)
        .values({
          settlementKey,
          mpPaymentId: input.mpPaymentId,
          orderId: input.orderId,
          companyId,
          paymentPhase: input.paymentPhase ?? "full",
          status: "settled",
          code: input.orderCode,
          amount: toMoneyString(amountPaid),
          expectedAmount: toMoneyString(expectedAmount),
          currencyId: input.currencyId ?? "BRL",
          collectorId: input.collectorId ?? null,
          sourceChannel: input.sourceChannel ?? "Webhook",
        })
        .returning();

      const [payment] = await tx
        .insert(orderPayments)
        .values({
          orderId: input.orderId,
          companyId,
          paymentPhase: input.paymentPhase ?? "full",
          paymentMethod: input.paymentMethodId || "mercadopago",
          amount: toMoneyString(amountPaid),
          status: "paid",
          paymentDate: input.paymentDate,
          mpPaymentId: input.mpPaymentId,
          idempotencyKey: settlementKey,
          description: `Liquidação Mercado Pago #${input.mpPaymentId}`,
        })
        .returning();

      await tx.insert(financeEntries).values({
        companyId,
        orderId: input.orderId,
        entryType: "revenue",
        category: "Mercado Pago",
        description: `Recebimento MP ${input.mpPaymentId} - Pedido ${input.orderCode}`,
        amount: toMoneyString(amountPaid),
        paidAmount: toMoneyString(amountPaid),
        entryDate: input.paymentDate,
        status: "paid",
        paymentMethod: input.paymentMethodId || "mercadopago",
        isReconciled: true,
        idempotencyKey: `fin:${settlementKey}`,
      });

      await this.recalculateOrderPaidTotals(tx, input.orderId);

      return {
        settlementId: settlement.id,
        settlementKey,
        status: "settled",
        alreadyProcessed: false,
        reconciliationPendingId: null,
        orderPaymentId: payment.id,
      };
    });
  }
}

export class PostgresIntegrationRepository implements IIntegrationRepository {
  constructor(private readonly db: PostgresDatabase) {}

  async acquireTelegramDedup(input: {
    dedupKey: string;
    eventType: string;
    orderId?: string | null;
    lockSeconds?: number;
  }): Promise<{ acquired: boolean; status: string }> {
    return this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(telegramDedup)
        .where(eq(telegramDedup.dedupKey, input.dedupKey))
        .limit(1);

      const lockUntil = new Date(Date.now() + (input.lockSeconds ?? 120) * 1000);
      if (existing) {
        if (existing.status === "sent") {
          return { acquired: false, status: "sent" };
        }
        if (
          existing.status === "sending" &&
          existing.lockedUntil &&
          existing.lockedUntil.getTime() > Date.now()
        ) {
          return { acquired: false, status: "sending" };
        }
        await tx
          .update(telegramDedup)
          .set({ status: "sending", lockedUntil: lockUntil })
          .where(eq(telegramDedup.dedupKey, input.dedupKey));
        return { acquired: true, status: "sending" };
      }

      await tx.insert(telegramDedup).values({
        dedupKey: input.dedupKey,
        eventType: input.eventType,
        orderId: input.orderId ?? null,
        status: "sending",
        lockedUntil: lockUntil,
      });
      return { acquired: true, status: "sending" };
    });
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
    await this.db.transaction(async (tx) => {
      await tx
        .update(telegramDedup)
        .set({ status: "sent", sentAt: new Date(), lockedUntil: null })
        .where(eq(telegramDedup.dedupKey, dedupKey));

      if (logInput) {
        await tx.insert(telegramLogs).values({
          eventType: logInput.eventType,
          orderId: logInput.orderId ?? null,
          dedupKey,
          message: logInput.message,
          status: "success",
          httpStatus: 200,
          telegramMessageId: logInput.telegramMessageId ?? null,
          source: logInput.source ?? "server",
        });
      }
    });
  }

  async nextSkuCode(
    prefix: string,
    padLength = 4
  ): Promise<{ prefix: string; sequence: number; formattedCode: string }> {
    const cleanPrefix = prefix.trim().toUpperCase();
    const [row] = await this.db
      .insert(skuCounters)
      .values({ prefix: cleanPrefix, lastSequence: 1 })
      .onConflictDoUpdate({
        target: skuCounters.prefix,
        set: {
          lastSequence: sql`${skuCounters.lastSequence} + 1`,
          updatedAt: new Date(),
        },
      })
      .returning();

    const seqStr = String(row.lastSequence).padStart(padLength, "0");
    return {
      prefix: cleanPrefix,
      sequence: row.lastSequence,
      formattedCode: `${cleanPrefix}-${seqStr}`,
    };
  }

  async recordTrackableLinkHit(input: TrackableLinkHitInput): Promise<{
    totalClicks: number;
    uniqueVisitorsEstimate: number;
    countedAsUnique: boolean;
  }> {
    return this.db.transaction(async (tx) => {
      const [link] = await tx
        .select()
        .from(trackableLinks)
        .where(eq(trackableLinks.id, input.linkId))
        .limit(1);
      if (!link) {
        throw new Error(`Link rastreável '${input.linkId}' não encontrado.`);
      }

      await tx.insert(trackableLinkEvents).values({
        linkId: link.id,
        code: link.code,
        deviceType: input.deviceType ?? "unknown",
        os: input.os ?? "Desconhecido",
        browser: input.browser ?? "Desconhecido",
        referrerDomain: input.referrerDomain ?? null,
        visitorDailyHash: input.visitorDailyHash,
      });

      const insertedUnique = await tx
        .insert(trackableLinkDailyUniques)
        .values({
          linkId: link.id,
          visitDate: input.visitDate,
          visitorDailyHash: input.visitorDailyHash,
          hitsCount: 1,
        })
        .onConflictDoNothing({
          target: [
            trackableLinkDailyUniques.linkId,
            trackableLinkDailyUniques.visitDate,
            trackableLinkDailyUniques.visitorDailyHash,
          ],
        })
        .returning({ id: trackableLinkDailyUniques.id });

      const countedAsUnique = insertedUnique.length > 0;
      if (!countedAsUnique) {
        await tx
          .update(trackableLinkDailyUniques)
          .set({ hitsCount: sql`${trackableLinkDailyUniques.hitsCount} + 1` })
          .where(
            and(
              eq(trackableLinkDailyUniques.linkId, link.id),
              eq(trackableLinkDailyUniques.visitDate, input.visitDate),
              eq(trackableLinkDailyUniques.visitorDailyHash, input.visitorDailyHash)
            )
          );
      }

      const [updatedLink] = await tx
        .update(trackableLinks)
        .set({
          totalClicks: sql`${trackableLinks.totalClicks} + 1`,
          uniqueVisitorsEstimate: countedAsUnique
            ? sql`${trackableLinks.uniqueVisitorsEstimate} + 1`
            : trackableLinks.uniqueVisitorsEstimate,
          lastAccessedAt: new Date(),
        })
        .where(eq(trackableLinks.id, link.id))
        .returning({
          totalClicks: trackableLinks.totalClicks,
          uniqueVisitorsEstimate: trackableLinks.uniqueVisitorsEstimate,
        });

      return {
        totalClicks: updatedLink.totalClicks,
        uniqueVisitorsEstimate: updatedLink.uniqueVisitorsEstimate,
        countedAsUnique,
      };
    });
  }

  async appendAuditLog(input: AuditLogInput): Promise<{ id: string }> {
    const [inserted] = await this.db
      .insert(auditLogs)
      .values({
        correlationId: input.correlationId,
        companyId: input.companyId ?? null,
        actorUid: input.actorUid,
        actorEmail: input.actorEmail,
        actorName: input.actorName ?? null,
        actorRole: input.actorRole,
        module: input.module,
        action: input.action,
        resourceId: input.resourceId,
        resourceName: input.resourceName,
        oldData: input.oldData ?? null,
        newData: input.newData ?? null,
        origin: input.origin ?? "API",
        details: input.details ?? null,
      })
      .returning({ id: auditLogs.id });
    return { id: inserted.id };
  }

  async upsertAppearanceStatusSettings(
    input: AppearanceSettingsInput
  ): Promise<AppearanceSettingsRecord> {
    const companyId = input.companyId || "madrinha";
    const defaultPalette = {
      royalBlue: "#0F2C59",
      gold: "#D4AF37",
      goldDark: "#A88334",
      cream: "#FAF8F5",
      white: "#FFFFFF",
    };

    const [row] = await this.db
      .insert(appearanceStatusSettings)
      .values({
        companyId,
        userIdentityKey: input.userIdentityKey ?? null,
        settingKey: input.settingKey,
        adminTheme: input.adminTheme,
        colorPalette: input.colorPalette ?? defaultPalette,
        priorityRules: input.priorityRules ?? [],
        statusConfigs: input.statusConfigs ?? [],
        isDefault: Boolean(input.isDefault),
      })
      .onConflictDoUpdate({
        target: [appearanceStatusSettings.companyId, appearanceStatusSettings.settingKey],
        set: {
          adminTheme: input.adminTheme,
          userIdentityKey: input.userIdentityKey ?? null,
          colorPalette: input.colorPalette ?? defaultPalette,
          priorityRules: input.priorityRules ?? [],
          statusConfigs: input.statusConfigs ?? [],
          isDefault: Boolean(input.isDefault),
        },
      })
      .returning();

    return {
      id: row.id,
      companyId: row.companyId,
      settingKey: row.settingKey,
      adminTheme: row.adminTheme,
      colorPalette: row.colorPalette,
      priorityRules: row.priorityRules,
      statusConfigs: row.statusConfigs,
    };
  }
}

export function computeLegacyVaultScopeHashServer(userId: string): string {
  const normalized = String(userId || "").trim().toLowerCase();
  return crypto
    .createHash("sha256")
    .update(`madrinha_scope:${normalized}`)
    .digest()
    .subarray(0, 12)
    .toString("hex");
}

export class PostgresAuthRepository implements IAuthRepository {
  constructor(private readonly db: PostgresDatabase) {}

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

    let linkedIdentityMapId: string | null = null;
    let resolvedFirebaseUid = firebaseUid;
    let resolvedSupabaseUid = supabaseUid;

    const uidCandidates = Array.from(
      new Set([authUid, firebaseUid, supabaseUid].filter((v): v is string => Boolean(v)))
    );

    if (uidCandidates.length > 0) {
      const mapRows = await this.db
        .select()
        .from(legacyIdentityMap)
        .where(
          or(
            inArray(legacyIdentityMap.firebaseUid, uidCandidates),
            inArray(legacyIdentityMap.supabaseUid, uidCandidates)
          )
        )
        .limit(1);
      if (mapRows[0]) {
        linkedIdentityMapId = mapRows[0].id;
        resolvedFirebaseUid = resolvedFirebaseUid || mapRows[0].firebaseUid;
        resolvedSupabaseUid = resolvedSupabaseUid || mapRows[0].supabaseUid;
        if (!mapRows[0].isActive) {
          return {
            id: mapRows[0].id,
            legacyFirebaseId: mapRows[0].firebaseUid,
            authUid: mapRows[0].supabaseUid || authUid,
            identityMapId: mapRows[0].id,
            name: normalizedEmail || mapRows[0].sourceEmail,
            email: normalizedEmail || mapRows[0].sourceEmail.toLowerCase(),
            role: normalizeStaffRole(mapRows[0].role) || "ATENDIMENTO",
            active: false,
            lastLoginAt: null,
            source: "database",
          };
        }
      }
    }

    const matchPredicates = [];
    if (normalizedEmail) {
      matchPredicates.push(sql`LOWER(${adminUsers.email}) = ${normalizedEmail}`);
    }
    if (linkedIdentityMapId) {
      matchPredicates.push(eq(adminUsers.identityMapId, linkedIdentityMapId));
    }
    const adminUidLookups = Array.from(
      new Set(
        [authUid, resolvedFirebaseUid, resolvedSupabaseUid].filter((v): v is string =>
          Boolean(v)
        )
      )
    );
    if (adminUidLookups.length > 0) {
      matchPredicates.push(inArray(adminUsers.authUid, adminUidLookups));
      matchPredicates.push(inArray(adminUsers.legacyFirebaseId, adminUidLookups));
    }

    if (matchPredicates.length > 0) {
      const [row] = await this.db
        .select()
        .from(adminUsers)
        .where(or(...matchPredicates))
        .limit(1);

      if (row) {
        const normalizedRole = normalizeStaffRole(row.role) || "ATENDIMENTO";
        let lastLoginAt = row.lastLoginAt ?? null;
        if (row.active && input.touchLastLogin) {
          const now = new Date();
          await this.db
            .update(adminUsers)
            .set({ lastLoginAt: now, updatedAt: now })
            .where(eq(adminUsers.id, row.id));
          lastLoginAt = now;
        }
        return {
          id: row.id,
          legacyFirebaseId: row.legacyFirebaseId,
          authUid: row.authUid,
          identityMapId: row.identityMapId ?? linkedIdentityMapId,
          name: row.name,
          email: row.email.trim().toLowerCase(),
          role: normalizedRole,
          active: Boolean(row.active),
          lastLoginAt,
          source: "database",
        };
      }
    }

    if (normalizedEmail && isSuperAdminEmail(normalizedEmail)) {
      return {
        id: `superadmin:${normalizedEmail}`,
        legacyFirebaseId: resolvedFirebaseUid,
        authUid: resolvedSupabaseUid || authUid,
        identityMapId: linkedIdentityMapId,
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

    if (!firebaseUid || !supabaseUid) {
      const err = new Error("UIDs Firebase e Supabase são obrigatórios para vinculação.") as Error & {
        code?: string;
      };
      err.code = "IDENTITY_INVALID_INPUT";
      throw err;
    }

    if (!input.emailVerifiedOnBoth || !firebaseEmail || firebaseEmail !== supabaseEmail) {
      const err = new Error(
        "Vinculação bloqueada: ambos os provedores precisam confirmar o mesmo e-mail verificado."
      ) as Error & { code?: string };
      err.code = "IDENTITY_EMAIL_MISMATCH";
      throw err;
    }

    const legacyVaultScopeHash = computeLegacyVaultScopeHashServer(firebaseUid);

    return this.db.transaction(async (tx) => {
      const [existingBySupabase] = await tx
        .select()
        .from(legacyIdentityMap)
        .where(eq(legacyIdentityMap.supabaseUid, supabaseUid))
        .limit(1);

      if (existingBySupabase && existingBySupabase.firebaseUid !== firebaseUid) {
        const err = new Error(
          "Conflito de titularidade: este usuário Supabase já está vinculado a outro UID Firebase."
        ) as Error & { code?: string };
        err.code = "IDENTITY_CONFLICT";
        throw err;
      }

      const [existingByFirebase] = await tx
        .select()
        .from(legacyIdentityMap)
        .where(eq(legacyIdentityMap.firebaseUid, firebaseUid))
        .limit(1);

      if (
        existingByFirebase &&
        existingByFirebase.supabaseUid &&
        existingByFirebase.supabaseUid !== supabaseUid
      ) {
        const err = new Error(
          "Conflito de titularidade: este UID Firebase já possui vínculo com outro usuário Supabase."
        ) as Error & { code?: string };
        err.code = "IDENTITY_CONFLICT";
        throw err;
      }

      const mergedMetadata: Record<string, unknown> = {
        ...(existingByFirebase?.metadata || {}),
        ...(input.metadata || {}),
        legacyVaultScopeHash,
        ownershipVerified: true,
        linkedEmail: firebaseEmail,
        linkedAt: new Date().toISOString(),
      };

      const resolvedRole = input.role?.trim() || existingByFirebase?.role || "CUSTOMER";

      let mapRow: typeof legacyIdentityMap.$inferSelect;
      if (existingByFirebase) {
        const [updated] = await tx
          .update(legacyIdentityMap)
          .set({
            supabaseUid,
            sourceEmail: firebaseEmail,
            role: resolvedRole,
            metadata: mergedMetadata,
            updatedAt: new Date(),
          })
          .where(eq(legacyIdentityMap.id, existingByFirebase.id))
          .returning();
        mapRow = updated;
      } else {
        const [inserted] = await tx
          .insert(legacyIdentityMap)
          .values({
            firebaseUid,
            supabaseUid,
            sourceEmail: firebaseEmail,
            role: resolvedRole,
            isActive: true,
            metadata: mergedMetadata,
          })
          .returning();
        mapRow = inserted;
      }

      // Preserve linkage on admin_users if this admin account exists
      await tx
        .update(adminUsers)
        .set({
          identityMapId: mapRow.id,
          authUid: supabaseUid,
          legacyFirebaseId: firebaseUid,
          updatedAt: new Date(),
        })
        .where(
          or(
            eq(adminUsers.legacyFirebaseId, firebaseUid),
            eq(adminUsers.authUid, firebaseUid),
            sql`LOWER(${adminUsers.email}) = ${firebaseEmail}`
          )
        );

      // Update customers owned by this exact Firebase UID (never hijack records belonging to other UIDs)
      await tx
        .update(customers)
        .set({
          authUid: supabaseUid,
          updatedAt: new Date(),
        })
        .where(eq(customers.authUid, firebaseUid));

      return {
        id: mapRow.id,
        firebaseUid: mapRow.firebaseUid,
        supabaseUid: mapRow.supabaseUid,
        sourceEmail: mapRow.sourceEmail,
        role: mapRow.role,
        isActive: mapRow.isActive,
        legacyVaultScopeHash,
        metadata: mapRow.metadata || {},
      };
    });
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
    let legacyVaultScopeHash: string | null = null;

    if (authUid) {
      const [mapRow] = await this.db
        .select()
        .from(legacyIdentityMap)
        .where(
          or(
            eq(legacyIdentityMap.firebaseUid, authUid),
            eq(legacyIdentityMap.supabaseUid, authUid)
          )
        )
        .limit(1);

      if (mapRow) {
        identityMapId = mapRow.id;
        linkedUids.add(mapRow.firebaseUid);
        if (mapRow.supabaseUid) linkedUids.add(mapRow.supabaseUid);
        const metaHash = mapRow.metadata?.legacyVaultScopeHash;
        legacyVaultScopeHash =
          typeof metaHash === "string"
            ? metaHash
            : computeLegacyVaultScopeHashServer(mapRow.firebaseUid);
      }
    }

    const uidList = Array.from(linkedUids);
    const predicates = [];
    if (uidList.length > 0) {
      predicates.push(inArray(customers.authUid, uidList));
    }
    if (normalizedEmail) {
      // Email-based match ONLY for unowned legacy customer records (authUid IS NULL)
      predicates.push(
        and(sql`LOWER(${customers.email}) = ${normalizedEmail}`, isNull(customers.authUid))
      );
    }

    if (predicates.length === 0) {
      return {
        customerIds: [],
        primaryCustomerId: null,
        linkedAuthUids: uidList,
        email: normalizedEmail,
        identityMapId,
        legacyVaultScopeHash,
      };
    }

    const matchedCustomers = await this.db
      .select({ id: customers.id })
      .from(customers)
      .where(or(...predicates))
      .orderBy(asc(customers.createdAt));

    const customerIds = matchedCustomers.map((c) => c.id);
    return {
      customerIds,
      primaryCustomerId: customerIds[0] ?? null,
      linkedAuthUids: uidList,
      email: normalizedEmail,
      identityMapId,
      legacyVaultScopeHash,
    };
  }
}

export function createPostgresRepositoryRegistry(db: PostgresDatabase): IRepositoryRegistry {
  return {
    mode: "postgres",
    companies: new PostgresCompanyRepository(db),
    legacyMappings: new PostgresLegacyMappingRepository(db),
    customers: new PostgresCustomerRepository(db),
    products: new PostgresProductRepository(db),
    orders: new PostgresOrderRepository(db),
    inventory: new PostgresInventoryRepository(db),
    productionLosses: new PostgresProductionLossRepository(db),
    finance: new PostgresFinanceRepository(db),
    integrations: new PostgresIntegrationRepository(db),
    auth: new PostgresAuthRepository(db),
  };
}
