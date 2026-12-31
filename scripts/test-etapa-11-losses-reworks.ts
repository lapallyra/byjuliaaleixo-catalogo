import assert from "node:assert/strict";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../apps/api/src/db/schema.js";
import {
  listProductionLosses,
  registerProductionLossesBatch,
  reverseProductionLoss,
  type RegisterLossEntryInput,
} from "../apps/api/src/services/productionLossService.js";
import {
  computeLossesSummary,
  resolveLossUnitConversion,
  resolveUnitCostForLossItem,
} from "../packages/domain-rules/src/index.js";
import { hasPermission } from "../packages/contracts/src/rbac.js";

/**
 * Minimal isolated in-memory Firestore-compatible adapter for dual-mode tests.
 */
function createMemoryFirestore() {
  const store = new Map<string, Map<string, Record<string, any>>>();
  const getCol = (name: string) => {
    let col = store.get(name);
    if (!col) {
      col = new Map();
      store.set(name, col);
    }
    return col;
  };
  const makeSnap = (id: string, data: Record<string, any> | undefined) => ({
    id,
    exists: data !== undefined,
    data: () => (data ? structuredClone(data) : undefined),
  });
  return {
    _store: store,
    collection(name: string) {
      const col = getCol(name);
      return {
        doc(id: string) {
          return {
            id,
            async get() {
              return makeSnap(id, col.get(id));
            },
            async set(data: Record<string, any>, opts?: { merge?: boolean }) {
              if (opts?.merge && col.has(id)) {
                col.set(id, { ...col.get(id), ...structuredClone(data) });
              } else {
                col.set(id, structuredClone(data));
              }
            },
          };
        },
        where(field: string, op: string, value: any) {
          let maxResults = Infinity;
          const queryObj = {
            limit(n: number) {
              maxResults = n;
              return queryObj;
            },
            async get() {
              const matched: Array<ReturnType<typeof makeSnap>> = [];
              for (const [id, data] of col.entries()) {
                if (op === "==" && data[field] === value) {
                  matched.push(makeSnap(id, data));
                  if (matched.length >= maxResults) break;
                }
              }
              return { empty: matched.length === 0, docs: matched };
            },
          };
          return queryObj;
        },
        limit(n: number) {
          return {
            async get() {
              const docs = Array.from(col.entries())
                .slice(0, n)
                .map(([id, data]) => makeSnap(id, data));
              return { empty: docs.length === 0, docs };
            },
          };
        },
      };
    },
  };
}

function buildMandatoryEntries(params: {
  stickerId: string;
  boppId: string;
  inkId: string;
  laminatorId: string;
  laborRatePerMinute: number;
}): RegisterLossEntryInput[] {
  return [
    {
      idempotencyKey: "e11_sticker_2pct",
      lossType: "material_loss",
      itemId: params.stickerId,
      itemName: "Folha Adesiva Fotográfica A4",
      quantity: 2,
      unit: "pct",
      packageMultiplier: 50,
      stockUnit: "folha",
      reason: "2 pacotes danificados na impressão das 12 agendas",
      occurredDate: "2026-12-29",
    },
    {
      idempotencyKey: "e11_bopp_150cm",
      lossType: "material_loss",
      itemId: params.boppId,
      itemName: "BOPP Fosco 32cm",
      quantity: 150,
      unit: "cm",
      stockUnit: "m",
      reason: "BOPP perdido no ajuste de tensão da laminação",
      occurredDate: "2026-12-30",
    },
    {
      idempotencyKey: "e11_ink_30ml",
      lossType: "material_loss",
      itemId: params.inkId,
      itemName: "Tinta Pigmentada Magenta",
      quantity: 30,
      unit: "ml",
      stockUnit: "l",
      reason: "Limpeza de cabeçote e reimpressão das capas",
      occurredDate: "2026-12-30",
    },
    {
      idempotencyKey: "e11_labor_90min",
      lossType: "additional_time",
      itemName: "Tempo adicional acabamento",
      quantity: 1.5,
      unit: "horas",
      laborRatePerMinute: params.laborRatePerMinute,
      reason: "Retrabalho manual de refilação e montagem",
      occurredDate: "2026-12-31",
    },
    {
      idempotencyKey: "e11_laminator_damage",
      lossType: "machine_damage",
      itemId: params.laminatorId,
      itemName: "Plastificadora A3 Profissional",
      quantity: 1,
      unit: "unid",
      unitCost: 120,
      damageCategory: "reparo",
      setEquipmentStatus: "em_manutencao",
      reason: "Falha no rolo aquecedor durante laminação das agendas",
      occurredDate: "2026-12-31",
    },
  ];
}

async function runTests() {
  console.log("=== ETAPA 11 | CONTROLE DE PERDAS E RETRABALHOS — VALIDAÇÃO ===");

  // 1) Unit conversions & cost calculations
  const convPct = resolveLossUnitConversion({
    lossType: "material_loss",
    quantity: 2,
    entryUnit: "pct",
    stockUnit: "folha",
    packageMultiplier: 50,
  });
  assert.equal(convPct.stockQty, 100);
  const convCm = resolveLossUnitConversion({
    lossType: "material_loss",
    quantity: 150,
    entryUnit: "cm",
    stockUnit: "m",
  });
  assert.equal(convCm.stockQty, 1.5);
  const convMl = resolveLossUnitConversion({
    lossType: "material_loss",
    quantity: 30,
    entryUnit: "ml",
    stockUnit: "l",
  });
  assert.equal(convMl.stockQty, 0.03);
  const convHrs = resolveLossUnitConversion({
    lossType: "additional_time",
    quantity: 1.5,
    entryUnit: "horas",
  });
  assert.equal(convHrs.additionalMinutes, 90);
  const laborCost = resolveUnitCostForLossItem({
    lossType: "additional_time",
    entryUnit: "horas",
    laborRatePerMinute: 0.5,
  });
  assert.equal(laborCost.unitCost, 30);

  // 2) RBAC checks
  assert.equal(hasPermission("ADMINISTRADOR", "losses_reworks", "create"), true);
  assert.equal(hasPermission("ADMINISTRADOR", "losses_reworks", "soft_delete"), true);
  assert.equal(hasPermission("PRODUCAO", "losses_reworks", "read"), true);
  assert.equal(hasPermission("PRODUCAO", "losses_reworks", "create"), true);
  assert.equal(hasPermission("PRODUCAO", "losses_reworks", "update"), true);
  assert.equal(hasPermission("FINANCEIRO", "losses_reworks", "read"), true);
  assert.equal(hasPermission("FINANCEIRO", "losses_reworks", "create"), false);
  assert.equal(hasPermission("ATENDIMENTO", "losses_reworks", "read"), false);
  assert.equal(hasPermission("ATENDIMENTO", "losses_reworks", "create"), false);
  console.log("[OK] Conversões de unidades, custos e permissões RBAC validados.");

  // 3) MODO FIREBASE (in-memory Firestore)
  const fb = createMemoryFirestore();
  await fb.collection("settings").doc("global").set({ laborRatePerMinute: 0.5 });
  await fb.collection("orders").doc("ord_12_agendas").set({
    id: "ord_12_agendas",
    code: "LP-2026-1100",
    companyId: "madrinha",
    customerName: "Escola Horizonte",
    subtotal: 504,
    total: 504,
    paidAmount: 252,
    payments: [{ id: "p1", amount: 252 }],
  });
  await fb.collection("insumos").doc("ins_sticker").set({
    id: "ins_sticker",
    code: "ADH-01",
    name: "Folha Adesiva Fotográfica A4",
    unit: "folha",
    quantity: 300,
    unitCost: 0.4, // 100 folhas = R$ 40,00
    quantityPerPackage: 50,
  });
  await fb.collection("insumos").doc("ins_bopp").set({
    id: "ins_bopp",
    code: "BOPP-32",
    name: "BOPP Fosco 32cm",
    unit: "m",
    quantity: 20,
    unitCost: 6.0, // 1.5 m = R$ 9,00
  });
  await fb.collection("insumos").doc("ins_ink").set({
    id: "ins_ink",
    code: "INK-MG",
    name: "Tinta Pigmentada Magenta",
    unit: "l",
    quantity: 1,
    unitCost: 100.0, // 0.03 L = R$ 3,00
  });
  await fb.collection("equipamentos").doc("eq_laminator").set({
    id: "eq_laminator",
    code: "PLAST-01",
    name: "Plastificadora A3 Profissional",
    acquisitionValue: 2500,
    residualValue: 300,
    estimatedUsefulLife: 1000,
    accumulatedUsage: 200,
    usageUnit: "horas",
    maintenanceEstimatedCost: 150,
    maintenanceInterval: 200,
    status: "disponivel",
    maintenanceHistory: [],
  });

  const fbEntries = buildMandatoryEntries({
    stickerId: "ins_sticker",
    boppId: "ins_bopp",
    inkId: "ins_ink",
    laminatorId: "eq_laminator",
    laborRatePerMinute: 0.5,
  });
  const fbRes = await registerProductionLossesBatch({
    overrideFirebaseDb: fb,
    orderId: "ord_12_agendas",
    entries: fbEntries,
    actorName: "Juliana Aleixo",
    actorUserId: "uid_ju",
  });
  assert.equal(fbRes.createdCount, 5);
  assert.equal(fbRes.stockMovementsCreated, 3);
  assert.equal(fbRes.maintenanceRecordsCreated, 1);
  assert.equal(fbRes.totalAddedCost, 217); // 40 + 9 + 3 + 45 + 120

  // Check exact stock deductions after unit conversions
  assert.equal((await fb.collection("insumos").doc("ins_sticker").get()).data()?.quantity, 200);
  assert.equal((await fb.collection("insumos").doc("ins_bopp").get()).data()?.quantity, 18.5);
  assert.equal((await fb.collection("insumos").doc("ins_ink").get()).data()?.quantity, 0.97);
  // Check equipment maintenance history & status
  const fbEq = (await fb.collection("equipamentos").doc("eq_laminator").get()).data()!;
  assert.equal(fbEq.status, "em_manutencao");
  assert.equal(fbEq.maintenanceHistory.length, 1);
  assert.equal(fbEq.maintenanceHistory[0].cost, 120);
  assert.equal(fbEq.maintenanceHistory[0].damageCategory, "reparo");

  // Idempotent replay — ZERO double deduction or duplicate maintenance!
  const fbReplay = await registerProductionLossesBatch({
    overrideFirebaseDb: fb,
    orderId: "ord_12_agendas",
    entries: fbEntries,
    actorName: "Juliana Aleixo",
    actorUserId: "uid_ju",
  });
  assert.equal(fbReplay.createdCount, 0);
  assert.equal(fbReplay.alreadyAccountedCount, 5);
  assert.equal(fbReplay.stockMovementsCreated, 0);
  assert.equal(fbReplay.maintenanceRecordsCreated, 0);
  assert.equal((await fb.collection("insumos").doc("ins_sticker").get()).data()?.quantity, 200);

  // Link already-accounted movement — zero extra stock deduction!
  const fbLinked = await registerProductionLossesBatch({
    overrideFirebaseDb: fb,
    orderId: "ord_12_agendas",
    entries: [
      {
        idempotencyKey: "e11_linked_bopp",
        lossType: "material_loss",
        itemId: "ins_bopp",
        quantity: 1,
        unit: "m",
        reason: "Perda já baixada manualmente no estoque",
        linkExistingMovementId: "mv_existing_123",
      },
    ],
    actorName: "Juliana Aleixo",
  });
  assert.equal(fbLinked.stockMovementsCreated, 0);
  assert.equal((await fb.collection("insumos").doc("ins_bopp").get()).data()?.quantity, 18.5);

  // Order total, subtotal & payments untouched!
  const fbOrdAfter = (await fb.collection("orders").doc("ord_12_agendas").get()).data()!;
  assert.equal(fbOrdAfter.total, 504);
  assert.equal(fbOrdAfter.subtotal, 504);
  assert.equal(fbOrdAfter.paidAmount, 252);
  assert.equal(fbOrdAfter.payments.length, 1);

  // Compensatory reversal preserves history & restores sticker stock once!
  const stickerRec = fbRes.records.find((r) => r.idempotencyKey === "e11_sticker_2pct")!;
  const fbRev = await reverseProductionLoss({
    overrideFirebaseDb: fb,
    lossId: stickerRec.id,
    reason: "Pacotes recuperados sem avaria",
    actorName: "Juliana Aleixo",
    restoreStock: true,
  });
  assert.equal(fbRev.stockRestored, true);
  assert.equal((await fb.collection("insumos").doc("ins_sticker").get()).data()?.quantity, 300);
  const fbRevReplay = await reverseProductionLoss({
    overrideFirebaseDb: fb,
    lossId: stickerRec.id,
    reason: "Replay estorno",
    actorName: "Juliana Aleixo",
    restoreStock: true,
  });
  assert.equal(fbRevReplay.alreadyReversed, true);
  assert.equal((await fb.collection("insumos").doc("ins_sticker").get()).data()?.quantity, 300);

  const fbAllLosses = await listProductionLosses({
    overrideFirebaseDb: fb,
    orderId: "ord_12_agendas",
  });
  const fbSummary = computeLossesSummary(fbAllLosses);
  // 217 + 6 (linked BOPP) - 40 (sticker reversed) = 183
  assert.equal(fbSummary.netMonetaryImpact, 183);
  assert.equal(fbSummary.reversedRecords, 1);
  assert.equal(fbSummary.reversalRecords, 1);
  console.log("[OK] Modo Firebase: 12 agendas, conversões, idempotência, vínculo sem dupla baixa, manutenção e estorno = R$ 183,00 líquidos.");

  // 4) MODO POSTGRESQL REAL (PGlite + ./drizzle)
  const pglite = new PGlite();
  const db = drizzle(pglite, { schema });
  await migrate(db, { migrationsFolder: path.resolve(process.cwd(), "drizzle") });

  // Seed company (already seeded by 0003 migration), customer, order, snapshot, insumos, equipment
  await db
    .insert(schema.companies)
    .values({ id: "madrinha", displayName: "Madrinha", shortName: "Madrinha" })
    .onConflictDoNothing();
  const [pgCust] = await db
    .insert(schema.customers)
    .values({ companyId: "madrinha", code: "CLI-1100", name: "Escola Horizonte" })
    .returning();
  const [pgOrder] = await db
    .insert(schema.orders)
    .values({
      companyId: "madrinha",
      orderCode: "LP-2026-1100",
      customerId: pgCust.id,
      customerSnapshot: { name: "Escola Horizonte", personType: "PJ" },
      status: "production",
      subtotal: "504.00",
      total: "504.00",
      paidAmount: "252.00",
    })
    .returning();
  await db.insert(schema.orderCostSnapshots).values({
    companyId: "madrinha",
    orderId: pgOrder.id,
    grossRevenue: "504.00",
    netRevenue: "504.00",
    estimatedInsumosCost: "150.000000",
    actualInsumosCost: "150.000000",
    actualTotalCost: "150.000000",
    realizedProfit: "354.00",
    profitMarginPercent: "70.24",
  });
  const [pgSticker] = await db
    .insert(schema.insumos)
    .values({
      companyId: "madrinha",
      code: "ADH-01",
      name: "Folha Adesiva Fotográfica A4",
      unit: "folha",
      quantity: "300.000000",
      unitCost: "0.400000",
    })
    .returning();
  const [pgBopp] = await db
    .insert(schema.insumos)
    .values({
      companyId: "madrinha",
      code: "BOPP-32",
      name: "BOPP Fosco 32cm",
      unit: "m",
      quantity: "20.000000",
      unitCost: "6.000000",
    })
    .returning();
  const [pgInk] = await db
    .insert(schema.insumos)
    .values({
      companyId: "madrinha",
      code: "INK-MG",
      name: "Tinta Pigmentada Magenta",
      unit: "l",
      quantity: "1.000000",
      unitCost: "100.000000",
    })
    .returning();
  const [pgEq] = await db
    .insert(schema.equipments)
    .values({
      companyId: "madrinha",
      code: "PLAST-01",
      name: "Plastificadora A3 Profissional",
      acquisitionValue: "2500.00",
      residualValue: "300.00",
      estimatedUsefulLife: "1000.000000",
      accumulatedUsage: "200.000000",
      usageUnit: "horas",
      maintenanceEstimatedCost: "150.00",
      maintenanceInterval: "200.000000",
      status: "disponivel",
    })
    .returning();

  const pgEntries = [
    ...buildMandatoryEntries({
      stickerId: pgSticker.id,
      boppId: pgBopp.id,
      inkId: pgInk.id,
      laminatorId: pgEq.id,
      laborRatePerMinute: 0.5,
    }),
    {
      idempotencyKey: "e11_other_cost_motoboy",
      lossType: "other_cost" as const,
      itemName: "Frete reposição urgente",
      quantity: 1,
      unit: "unid",
      unitCost: 25,
      reason: "Motoboy para reposição rápida de papel",
      occurredDate: "2026-12-31",
    },
  ];

  const pgRes = await registerProductionLossesBatch({
    overridePostgresDb: db as any,
    orderId: pgOrder.id,
    entries: pgEntries,
    actorName: "Juliana Aleixo",
    actorUserId: "uid_ju",
  });
  assert.equal(pgRes.createdCount, 6);
  assert.equal(pgRes.stockMovementsCreated, 3);
  assert.equal(pgRes.maintenanceRecordsCreated, 1);
  assert.equal(pgRes.totalAddedCost, 242); // 217 + 25 other_cost

  // Verify PostgreSQL stock deductions + maintenance + snapshot + other_cost decoding
  const [stRow] = await db.select().from(schema.insumos).where(eq(schema.insumos.id, pgSticker.id));
  const [bpRow] = await db.select().from(schema.insumos).where(eq(schema.insumos.id, pgBopp.id));
  const [ikRow] = await db.select().from(schema.insumos).where(eq(schema.insumos.id, pgInk.id));
  assert.equal(Number(stRow.quantity), 200);
  assert.equal(Number(bpRow.quantity), 18.5);
  assert.equal(Number(ikRow.quantity), 0.97);

  const maintRows = await db
    .select()
    .from(schema.equipmentMaintenances)
    .where(eq(schema.equipmentMaintenances.equipmentId, pgEq.id));
  assert.equal(maintRows.length, 1);
  assert.equal(Number(maintRows[0].cost), 120);
  assert.equal(maintRows[0].maintenanceType, "corretiva");

  const [eqRowAfter] = await db.select().from(schema.equipments).where(eq(schema.equipments.id, pgEq.id));
  assert.equal(eqRowAfter.status, "em_manutencao");

  const [snapAfter] = await db
    .select()
    .from(schema.orderCostSnapshots)
    .where(eq(schema.orderCostSnapshots.orderId, pgOrder.id));
  assert.equal(Number(snapAfter.lossesReworksCost), 242);
  assert.equal(Number(snapAfter.actualTotalCost), 392); // 150 + 242
  assert.equal(Number(snapAfter.realizedProfit), 112); // 504 - 392

  // Check idempotency replay in PG
  const pgReplay = await registerProductionLossesBatch({
    overridePostgresDb: db as any,
    orderId: pgOrder.id,
    entries: pgEntries,
    actorName: "Juliana Aleixo",
  });
  assert.equal(pgReplay.createdCount, 0);
  assert.equal(pgReplay.alreadyAccountedCount, 6);
  assert.equal(pgReplay.stockMovementsCreated, 0);

  // Check reversal in PG (preserves row, creates compensatory row, updates snapshot)
  const pgStickerLoss = pgRes.records.find((r) => r.idempotencyKey === "e11_sticker_2pct")!;
  const pgRev = await reverseProductionLoss({
    overridePostgresDb: db as any,
    lossId: pgStickerLoss.id,
    reason: "Estorno de teste",
    actorName: "Juliana Aleixo",
    restoreStock: true,
  });
  assert.equal(pgRev.stockRestored, true);
  const [stAfterRev] = await db.select().from(schema.insumos).where(eq(schema.insumos.id, pgSticker.id));
  assert.equal(Number(stAfterRev.quantity), 300);

  const [snapAfterRev] = await db
    .select()
    .from(schema.orderCostSnapshots)
    .where(eq(schema.orderCostSnapshots.orderId, pgOrder.id));
  assert.equal(Number(snapAfterRev.lossesReworksCost), 202); // 242 - 40

  // Verify order financial fields untouched
  const [ordCheck] = await db.select().from(schema.orders).where(eq(schema.orders.id, pgOrder.id));
  assert.equal(Number(ordCheck.total), 504);
  assert.equal(Number(ordCheck.subtotal), 504);
  assert.equal(Number(ordCheck.paidAmount), 252);

  // Verify other_cost roundtrip decoding
  const pgListed = await listProductionLosses({ overridePostgresDb: db as any, orderId: pgOrder.id });
  assert.ok(pgListed.some((r) => r.lossType === "other_cost" && r.monetaryImpact === 25));

  await pglite.close();
  console.log("[OK] Modo PostgreSQL (PGlite): 6 perdas (R$ 242,00), conversões exatas, manutenção corretiva, snapshot financeiro, estorno (R$ 202,00) e pedido preservado.");
  console.log("=== TODAS AS VALIDAÇÕES DA ETAPA 11 PASSARAM COM SUCESSO ===");
}

runTests().catch((err) => {
  console.error("[ERRO] Etapa 11 falhou:", err);
  process.exit(1);
});
