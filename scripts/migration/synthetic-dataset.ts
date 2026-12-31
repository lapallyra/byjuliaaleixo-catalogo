import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  ALL_KNOWN_ROOT_COLLECTIONS,
  OFFICIAL_FIREBASE_CONFIG,
} from "../backup/collections.js";
import type { BackupArtifactEntry, BackupManifest } from "../backup/export-firebase.js";
import {
  serializeFirestoreValue,
  type SerializedDocRecord,
} from "../backup/serializer.js";

function makeDoc(
  collection: string,
  id: string,
  data: Record<string, unknown>,
  ts = "2026-04-10T14:00:00.000Z"
): SerializedDocRecord {
  return {
    path: `${collection}/${id}`,
    collection,
    id,
    parentPath: null,
    subcollection: null,
    createTime: ts,
    updateTime: ts,
    data: serializeFirestoreValue(data) as Record<string, unknown>,
  };
}

function makeSubDoc(
  parentCollection: string,
  parentId: string,
  subcollection: string,
  id: string,
  data: Record<string, unknown>,
  ts = "2026-04-10T15:00:00.000Z"
): SerializedDocRecord {
  return {
    path: `${parentCollection}/${parentId}/${subcollection}/${id}`,
    collection: `${parentCollection}/${subcollection}`,
    parentPath: `${parentCollection}/${parentId}`,
    subcollection,
    id,
    createTime: ts,
    updateTime: ts,
    data: serializeFirestoreValue(data) as Record<string, unknown>,
  };
}

function writeNdjson(filePath: string, rows: unknown[]): { sizeBytes: number; sha256: string } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const content = rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length > 0 ? "\n" : "");
  const buf = Buffer.from(content, "utf8");
  fs.writeFileSync(filePath, buf);
  return {
    sizeBytes: buf.length,
    sha256: crypto.createHash("sha256").update(buf).digest("hex"),
  };
}

export async function generateSyntheticBackup(
  outputDir: string,
  options?: { backupId?: string; mode?: "full" | "incremental"; incrementalSinceUtc?: string | null }
): Promise<{ backupDir: string; manifest: BackupManifest }> {
  const backupDir = path.resolve(outputDir);
  fs.mkdirSync(backupDir, { recursive: true });

  const backupId = options?.backupId ?? "synthetic-etapa07a-full-001";
  const baseTs = "2026-04-10T14:00:00.000Z";
  const artifacts: BackupArtifactEntry[] = [];

  // 1. Storage sample objects + metadata
  const storageObjects: Array<{ name: string; contentType: string; content: Buffer }> = [
    {
      name: "media_center/banner-lapallyra.webp",
      contentType: "image/webp",
      content: Buffer.from("RIFFsynthetic-banner-webp-data", "utf8"),
    },
    {
      name: "sales_personalization/pf_a1b2c3d4e5f60708090a0b0c0d0e0f10.png",
      contentType: "image/png",
      content: Buffer.from("PNGsynthetic-client-artwork-data", "utf8"),
    },
  ];

  const storageMetadataRows: Array<Record<string, unknown>> = [];
  let storageTotalBytes = 0;

  for (const obj of storageObjects) {
    const relPath = path.posix.join("storage", "objects", obj.name);
    const fullPath = path.join(backupDir, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, obj.content);
    const hash = crypto.createHash("sha256").update(obj.content).digest("hex");
    storageTotalBytes += obj.content.length;

    artifacts.push({
      relativePath: relPath,
      kind: "storage_object",
      sizeBytes: obj.content.length,
      sha256: hash,
    });
    storageMetadataRows.push({
      name: obj.name,
      localRelativePath: relPath,
      sizeBytes: obj.content.length,
      contentType: obj.contentType,
      sha256: hash,
      customMetadata: { source: "synthetic-07a" },
    });
  }

  const storageMetaPath = path.join(backupDir, "storage", "metadata.ndjson");
  const storageMetaStat = writeNdjson(storageMetaPath, storageMetadataRows);
  artifacts.push({
    relativePath: "storage/metadata.ndjson",
    kind: "storage_metadata",
    count: storageMetadataRows.length,
    sizeBytes: storageMetaStat.sizeBytes,
    sha256: storageMetaStat.sha256,
  });

  // 2. Auth Users
  const authUsers = [
    {
      uid: "fb-uid-admin-julia",
      email: "julia.admin@lapallyra.test",
      displayName: "Julia Aleixo",
      phoneNumber: "+5511999990001",
      disabled: false,
      emailVerified: true,
      customClaims: { role: "ADMINISTRADOR" },
      providers: ["google.com"],
      creationTime: "2025-01-15T10:00:00.000Z",
      lastSignInTime: baseTs,
    },
    {
      uid: "fb-uid-prod-lucas",
      email: "lucas.prod@lapallyra.test",
      displayName: "Lucas Produção",
      phoneNumber: "+5511999990002",
      disabled: false,
      emailVerified: true,
      customClaims: { role: "PRODUCAO" },
      providers: ["google.com"],
      creationTime: "2025-02-01T10:00:00.000Z",
      lastSignInTime: baseTs,
    },
    {
      uid: "fb-uid-cust-ana",
      email: "ana.cliente@example.test",
      displayName: "Ana Clara Mendes",
      phoneNumber: "+5511988881111",
      disabled: false,
      emailVerified: true,
      customClaims: { role: "CUSTOMER" },
      providers: ["google.com"],
      creationTime: "2025-05-01T10:00:00.000Z",
      lastSignInTime: baseTs,
    },
  ];
  const authPath = path.join(backupDir, "auth", "users.ndjson");
  const authStat = writeNdjson(authPath, authUsers);
  artifacts.push({
    relativePath: "auth/users.ndjson",
    kind: "auth",
    count: authUsers.length,
    sizeBytes: authStat.sizeBytes,
    sha256: authStat.sha256,
  });

  // 3. Todas as 51 coleções raiz (100% cobertura)
  const collectionsData: Record<string, SerializedDocRecord[]> = {
    admin_users: [
      makeDoc("admin_users", "adm-julia", {
        uid: "fb-uid-admin-julia",
        name: "Julia Aleixo",
        email: "julia.admin@lapallyra.test",
        role: "ADMINISTRADOR",
        active: true,
      }),
      makeDoc("admin_users", "adm-lucas", {
        uid: "fb-uid-prod-lucas",
        name: "Lucas Produção",
        email: "lucas.prod@lapallyra.test",
        role: "PRODUCAO",
        active: true,
      }),
    ],

    sku_counters: [
      makeDoc("sku_counters", "PRD", { prefix: "PRD", lastSequence: 145 }),
      makeDoc("sku_counters", "MD", { prefix: "MD", lastSequence: 1208 }),
      makeDoc("sku_counters", "INS", { prefix: "INS", lastSequence: 88 }),
    ],

    public_settings: [
      makeDoc("public_settings", "default", {
        companyId: "lapallyra",
        storeName: "LA PALLYRA",
        storeSlogan: "Presentes & Personalizados de Luxo",
        orderPrefix: "MD",
      }),
    ],
    appConfig: [
      makeDoc("appConfig", "main", {
        companyId: "madrinha",
        storeName: "Madrinha dos Personalizados",
        orderPrefix: "MD",
        features: { mockupStudio: true },
      }),
    ],
    settings: [
      makeDoc("settings", "appearance", {
        companyId: "lapallyra",
        storeName: "LA PALLYRA",
        adminTheme: "clean",
        priorityRules: [{ key: "urgente", label: "Urgente", weight: 4 }],
        statusConfigs: [{ stage: "em_producao", label: "Em Produção" }],
      }),
    ],
    crmSettings: [
      makeDoc("crmSettings", "default", {
        companyId: "madrinha",
        storeName: "LA PALLYRA CRM",
        reactivationDays: 60,
      }),
    ],

    media_folders: [
      makeDoc("media_folders", "fld-root", { companyId: "lapallyra", name: "Campanhas 2026" }),
      makeDoc("media_folders", "fld-child", {
        companyId: "lapallyra",
        parentFolderId: "fld-root",
        name: "Banners Home",
      }),
    ],
    media_files: [
      makeDoc("media_files", "mf-001", {
        folderId: "fld-child",
        name: "banner-lapallyra.webp",
        url: "https://storage.googleapis.com/bucket/media_center/banner-lapallyra.webp",
        storagePath: "media_center/banner-lapallyra.webp",
        format: "image/webp",
        dimensions: "1920x640",
      }),
    ],

    product_categories: [
      makeDoc("product_categories", "cat-canecas", {
        companyId: "madrinha",
        name: "Canecas Personalizadas",
        displayOrder: 1,
      }),
      makeDoc("product_categories", "cat-kits", {
        companyId: "lapallyra",
        name: "Kits Corporativos",
        displayOrder: 2,
      }),
    ],
    product_subcategories: [
      makeDoc("product_subcategories", "sub-porcelana", {
        companyId: "madrinha",
        categoryId: "cat-canecas",
        name: "Porcelana Premium",
        displayOrder: 1,
      }),
    ],
    product_types: [
      makeDoc("product_types", "type-sublimacao", {
        companyId: "madrinha",
        categoryId: "cat-canecas",
        subcategoryId: "sub-porcelana",
        name: "Sublimação 325ml",
      }),
    ],

    insumo_categories: [
      makeDoc("insumo_categories", "icat-ceramica", {
        companyId: "madrinha",
        scope: "insumo",
        name: "Cerâmica & Louças",
      }),
      makeDoc("insumo_categories", "icat-embalagem", {
        companyId: "lapallyra",
        scope: "componente",
        name: "Embalagens Cartonadas",
      }),
    ],
    insumo_subcategories: [
      makeDoc("insumo_subcategories", "isub-canecas-brancas", {
        companyId: "madrinha",
        categoryId: "icat-ceramica",
        scope: "insumo",
        name: "Canecas AAA",
      }),
    ],
    suppliers: [
      makeDoc("suppliers", "sup-001", {
        companyId: "madrinha",
        name: "Distribuidora Sul Sublimação",
        contactName: "Marcos Silva",
        phone: "11977770000",
        email: "vendas@sulsublimacao.test",
        cnpj: "44.555.666/0001-77",
        rating: 4.9,
        tags: ["sublimacao", "entrega-rapida"],
      }),
    ],
    equipamentos: [
      makeDoc("equipamentos", "eqp-prensa-01", {
        companyId: "madrinha",
        code: "EQP-001",
        name: "Prensa Térmica Cilíndrica Pro",
        brand: "LiveSub",
        model: "LS-325",
        acquisitionValue: 1850.0,
        residualValue: 350.0,
        acquisitionDate: "2024-06-15",
        estimatedUsefulLife: 120000,
        usageUnit: "minutos",
        wearRatePerUnit: 0.0125,
        accumulatedUsage: 4250.5,
        maintenanceEstimatedCost: 240.0,
        maintenanceInterval: 10000,
        maintenanceRatePerUnit: 0.024,
        status: "disponivel",
        maintenances: [
          {
            id: "m-001",
            maintenanceType: "preventiva",
            maintenanceDate: "2026-01-20",
            usageAtMaintenance: 3500,
            cost: 180.5,
            performedBy: "Técnico Autorizado",
            notes: "Troca de resistência cilíndrica",
          },
        ],
      }),
    ],

    insumos: [
      makeDoc("insumos", "ins-caneca-aaa", {
        companyId: "madrinha",
        code: "INS-0001",
        name: "Caneca Porcelana Branca AAA 325ml",
        categoryId: "icat-ceramica",
        subcategoryId: "isub-canecas-brancas",
        supplierId: "sup-001",
        unit: "unid",
        quantity: 250.0,
        minQuantity: 40.0,
        unitCost: 8.456789,
        costPrice: 8.456789,
        unitValue: 8.456789,
      }),
      makeDoc("insumos", "ins-fita-cetim", {
        companyId: "lapallyra",
        code: "INS-0002",
        name: "Fita de Cetim Dourado 22mm",
        categoryId: "icat-embalagem",
        supplierId: "sup-001",
        unit: "cm",
        quantity: 5000.0,
        minQuantity: 500.0,
        unitCost: 0.004525,
        costPrice: 0.004525,
        unitValue: 0.004525,
      }),
    ],
    componentes: [
      makeDoc("componentes", "cmp-caixa-presente", {
        companyId: "lapallyra",
        code: "CMP-0001",
        name: "Caixa Presente LA PALLYRA com Laço Dourado",
        categoryId: "icat-embalagem",
        unit: "unid",
        quantity: 80.0,
        recipeYield: 1,
        unitCost: 4.181,
        computedRecipeTotalCost: 4.181,
        compositionItems: [
          { insumoId: "ins-fita-cetim", quantity: 40, unit: "cm" },
        ],
      }),
    ],

    addons: [
      makeDoc("addons", "add-tag-dourada", {
        companyId: "lapallyra",
        name: "Tag Personalizada com Hot Stamping",
        price: 4.5,
        active: true,
        sourceType: "service",
        chargeMode: "per_unit",
      }),
    ],

    products: [
      makeDoc("products", "prd-caneca-luxo", {
        companyId: "madrinha",
        code: "PRD-001",
        productName: "Caneca Porcelana Royal Gold",
        saleMode: "ambos",
        isWholesaleEnabled: true,
        retailPrice: 49.9,
        wholesalePrice: 36.5,
        currentPrice: 49.9,
        originalPrice: 54.9,
        estimatedCost: 14.2,
        categoryId: "cat-canecas",
        subcategoryId: "sub-porcelana",
        productTypeId: "type-sublimacao",
        stock: 120,
        variations: [
          {
            id: "var-cor",
            name: "Alça e Interior",
            options: [
              { id: "opt-dourada", name: "Dourada", priceMode: "delta", priceDelta: 6.0, stock: 60 },
              { id: "opt-azul", name: "Azul Royal", priceMode: "none", priceDelta: 0, stock: 60 },
            ],
          },
        ],
        variationCombinations: [
          {
            id: "comb-1",
            combinationKey: "alca:dourada",
            label: "Alça Dourada",
            selections: { "Alça e Interior": "Dourada" },
            stock: 60,
          },
        ],
        wholesaleTiers: [
          { id: "t1", minQty: 10, maxQty: 49, unitPrice: 39.9, productionDays: 5 },
          { id: "t2", minQty: 50, unitPrice: 36.5, productionDays: 8 },
        ],
        availableAddonIds: ["add-tag-dourada"],
        recipeInsumos: [
          { insumoId: "ins-caneca-aaa", quantity: 1, unit: "unid" },
          { insumoId: "cmp-caixa-presente", quantity: 1, unit: "unid" },
        ],
        productEquipments: [
          { equipmentId: "eqp-prensa-01", usageQuantity: 3.5, usageUnit: "minutos", usageMode: "per_unit" },
        ],
      }),
      makeDoc("products", "prd-kit-madrinha", {
        companyId: "lapallyra",
        code: "PRD-002",
        productName: "Kit Luxo Corporativo LA PALLYRA",
        saleMode: "ambos",
        retailPrice: 119.9,
        wholesalePrice: 94.9,
        currentPrice: 119.9,
        originalPrice: 129.9,
        categoryId: "cat-kits",
        isKit: true,
        kitType: "kit_pronto",
        kitItems: [
          { componentKind: "product", productId: "prd-caneca-luxo", quantity: 2 },
          { componentKind: "addon", addonId: "add-tag-dourada", quantity: 2 },
        ],
      }),
    ],

    product_collections: [
      makeDoc("product_collections", "col-vip", {
        companyId: "lapallyra",
        name: "Coleção Royal 2026",
        slug: "colecao-royal-2026",
        productIds: ["prd-caneca-luxo", "prd-kit-madrinha"],
      }),
    ],
    campaigns: [
      makeDoc("campaigns", "camp-maes", {
        companyId: "lapallyra",
        title: "Dia das Mães 2026",
        productIds: ["prd-caneca-luxo"],
      }),
    ],
    product_campaigns: [
      makeDoc("product_campaigns", "pcamp-corp", {
        companyId: "pallyra",
        title: "Destaque Corporativo Pallyra",
        highlightProductId: "prd-kit-madrinha",
        productIds: ["prd-kit-madrinha"],
      }),
    ],
    promotional_campaigns: [
      makeDoc("promotional_campaigns", "promo-pascoa", {
        slug: "pascoa-2026",
        name: "Páscoa Dourada 2026",
        editionYear: 2026,
        productIds: ["prd-caneca-luxo"],
      }),
    ],
    datas_comemorativas: [
      makeDoc("datas_comemorativas", "dc-dia-mulher", {
        name: "Dia Internacional da Mulher",
        category: "comercial",
        day: 8,
        month: 3,
        exclusiveProductId: "prd-caneca-luxo",
      }),
    ],
    coupons: [
      makeDoc("coupons", "cup-royal10", {
        companyId: "lapallyra",
        name: "Boas-vindas 10%",
        code: "ROYAL10",
        discountType: "percentage",
        discountValue: 10,
        minOrderValue: 100,
      }),
    ],
    prizes: [
      makeDoc("prizes", "prz-frete", {
        companyId: "madrinha",
        name: "Frete Grátis Local",
        weight: 3,
        active: true,
      }),
    ],

    // Clientes: PF + 2 PJ compartilhando MESMO CNPJ com departamentos isolados + 1 colisão PJ proposital para testar warning!
    customers: [
      makeDoc("customers", "cust-pf-ana", {
        companyId: "madrinha",
        code: "CLI-001",
        authUid: "fb-uid-cust-ana",
        personType: "PF",
        name: "Ana Clara Mendes",
        cpfCnpj: "111.222.333-44",
        phone: "11988881111",
        email: "ana.cliente@example.test",
        totalSpent: 349.8,
        ordersCount: 1,
        pendingBalance: 149.8,
        contacts: [{ id: "c1", name: "Ana", phone: "11988881111", isMain: true }],
        addresses: [
          {
            id: "a1",
            alias: "Casa",
            zipCode: "01310-100",
            street: "Av. Paulista",
            number: "1000",
            neighborhood: "Bela Vista",
            city: "São Paulo",
            state: "SP",
            isMain: true,
          },
        ],
        notesList: [{ id: "n1", content: "Prefere laço dourado", authorName: "Julia" }],
        favorites: ["prd-caneca-luxo"],
        cart: {
          status: "active",
          items: [{ productId: "prd-caneca-luxo", quantity: 2, unitPrice: 49.9 }],
        },
      }),
      makeDoc("customers", "cust-pj-rh", {
        companyId: "lapallyra",
        code: "CLI-PJ-001",
        personType: "PJ",
        name: "Grupo Horizonte S/A - RH",
        legalName: "Grupo Horizonte Participações S/A",
        tradeName: "Grupo Horizonte",
        cpfCnpj: "12.345.678/0001-99",
        department: "Recursos Humanos",
        responsibleName: "Fernanda Costa",
        phone: "11977772222",
        email: "rh@horizonte.test",
        totalSpent: 1200.0,
        ordersCount: 1,
      }),
      makeDoc("customers", "cust-pj-mkt", {
        companyId: "lapallyra",
        code: "CLI-PJ-002",
        personType: "PJ",
        name: "Grupo Horizonte S/A - Marketing",
        legalName: "Grupo Horizonte Participações S/A",
        tradeName: "Grupo Horizonte",
        cpfCnpj: "12.345.678/0001-99",
        department: "Marketing Institucional",
        responsibleName: "Ricardo Lima",
        phone: "11977773333",
        email: "mkt@horizonte.test",
        totalSpent: 0,
        ordersCount: 0,
      }),
      // Inconsistência proposital (warning): duplicação de CNPJ + mesmo departamento no legado Firebase
      makeDoc("customers", "cust-pj-rh-dup", {
        companyId: "guennita",
        code: "CLI-PJ-003",
        personType: "PJ",
        name: "Grupo Horizonte S/A - RH (Cadastro Legado Guennita)",
        cpfCnpj: "12.345.678/0001-99",
        department: "Recursos Humanos",
        phone: "11977774444",
      }),
    ],

    memories: [
      makeDoc("memories", "mem-001", {
        customerId: "cust-pf-ana",
        personName: "Mãe Helena",
        eventDate: "2026-05-10",
        eventType: "dia_das_maes",
        themeOrColors: "Azul Royal e Dourado",
      }),
    ],

    pending_ownership_challenges: [
      makeDoc("pending_ownership_challenges", "chal-001", {
        companyId: "madrinha",
        customerId: "cust-pf-ana",
        channel: "email",
        codeHash: "hash-chal-001",
        status: "verified",
      }),
    ],

    personalization_files: [
      makeDoc("personalization_files", "pf_a1b2c3d4e5f60708090a0b0c0d0e0f10", {
        fileId: "pf_a1b2c3d4e5f60708090a0b0c0d0e0f10",
        storageBucket: "private-personalization",
        storagePath: "sales_personalization/pf_a1b2c3d4e5f60708090a0b0c0d0e0f10.png",
        contentType: "image/png",
        ext: "png",
        sizeBytes: 32,
        status: "attached",
      }),
    ],

    orders: [
      makeDoc("orders", "ord-001", {
        companyId: "madrinha",
        orderCode: "MD2026001",
        customerId: "cust-pf-ana",
        status: "em_producao",
        paymentStatus: "partial",
        paymentMethod: "pix",
        subtotal: 359.8,
        discount: 10.0,
        shippingCost: 0,
        total: 349.8,
        paidAmount: 200.0,
        remainingAmount: 149.8,
        deliveryDate: "2026-04-20",
        originalDeliveryDate: "2026-04-18",
        isDeliveryRescheduled: true,
        deliveryRescheduledCount: 1,
        currentVersion: 2,
        idempotencyKey: "checkout-ord-001",
        items: [
          {
            productId: "prd-caneca-luxo",
            productCode: "PRD-001",
            productName: "Caneca Porcelana Royal Gold",
            quantity: 3,
            baseUnitPrice: 49.9,
            addonsTotal: 13.5,
            totalItem: 163.2,
            units: [
              { unitIndex: 1, label: "Caneca 1 - Ana", gender: "feminino", genderConfirmed: true },
              { unitIndex: 2, label: "Caneca 2 - Pedro", gender: "masculino", genderConfirmed: true },
              { unitIndex: 3, label: "Caneca 3 - Helena", gender: "feminino", genderConfirmed: true },
            ],
            personalizations: [
              {
                applicationScope: "collective",
                fieldKey: "logo_arte",
                fieldType: "image",
                label: "Brasão da Família",
                fileId: "pf_a1b2c3d4e5f60708090a0b0c0d0e0f10",
                unitIndices: [1, 2, 3],
              },
              {
                applicationScope: "selected_units",
                fieldKey: "nome_dourado",
                fieldType: "text",
                label: "Nome gravado em dourado",
                textValue: "Família Mendes",
                unitLinks: [
                  { unitIndex: 1, customValueOverride: "Ana" },
                  { unitIndex: 3, customValueOverride: "Helena" },
                ],
              },
            ],
          },
          {
            productId: "prd-kit-madrinha",
            productCode: "PRD-002",
            productName: "Kit Luxo Corporativo LA PALLYRA",
            quantity: 1,
            baseUnitPrice: 186.6,
            addonsTotal: 0,
            totalItem: 186.6,
          },
        ],
        productionStages: [
          {
            stage: "aguardando_producao",
            label: "Aguardando Produção",
            assigneeName: "Julia",
            eventDate: "2026-04-10",
          },
          {
            stage: "em_producao",
            label: "Em Produção",
            assigneeName: "Lucas",
            eventDate: "2026-04-11",
          },
        ],
        deliveryReschedules: [
          {
            id: "res-1",
            previousDate: "2026-04-18",
            newDate: "2026-04-20",
            reason: "Cliente solicitou entrega na segunda-feira",
            changedBy: "Julia Aleixo",
            changedByEmail: "julia.admin@lapallyra.test",
          },
        ],
        equipmentUsages: [
          {
            equipmentId: "eqp-prensa-01",
            usageUnit: "minutos",
            estimatedQuantity: 10.5,
            actualQuantity: 12.0,
            appliedQuantity: 12.0,
            wearRateSnapshot: 0.0125,
            maintenanceRateSnapshot: 0.024,
            totalCostSnapshot: 0.438,
            idempotencyKey: "eq-ord-001-prensa",
          },
        ],
        payments: [
          {
            id: "pay-sinal-001",
            paymentPhase: "signal",
            paymentMethod: "pix",
            amount: 200.0,
            status: "paid",
            paymentDate: "2026-04-10",
            mpPaymentId: "mp-90001",
          },
        ],
        lossesReworks: [
          {
            recordKind: "material_loss",
            itemIndex: 0,
            unitIndex: 2,
            insumoId: "ins-caneca-aaa",
            quantity: 1,
            unit: "unid",
            unitCostSnapshot: 8.456789,
            totalCost: 8.456789,
            monetaryImpact: 8.46,
            reason: "Falha de transferência térmica na alça",
            responsibleName: "Lucas Produção",
            idempotencyKey: "loss-ord-001-u2",
          },
        ],
        costSnapshot: {
          estimatedInsumosCost: 25.370367,
          estimatedComponentsCost: 12.543,
          estimatedEquipmentCost: 0.38325,
          estimatedTotalCost: 38.296617,
          actualInsumosCost: 33.827156,
          actualComponentsCost: 12.543,
          actualEquipmentCost: 0.438,
          lossesReworksCost: 8.456789,
          actualTotalCost: 55.264945,
          grossRevenue: 359.8,
          discountsTotal: 10.0,
          netRevenue: 349.8,
          estimatedProfit: 311.5,
          realizedProfit: 294.54,
          profitMarginPercent: 84.2,
        },
      }),
      makeDoc("orders", "ord-002-pj", {
        companyId: "lapallyra",
        orderCode: "MD2026002",
        customerId: "cust-pj-rh",
        status: "concluido",
        paymentStatus: "paid",
        paymentMethod: "pix",
        subtotal: 1200.0,
        discount: 0,
        total: 1200.0,
        paidAmount: 1200.0,
        remainingAmount: 0,
        deliveryDate: "2026-04-15",
        items: [
          {
            productId: "prd-kit-madrinha",
            productCode: "PRD-002",
            productName: "Kit Luxo Corporativo LA PALLYRA",
            quantity: 10,
            baseUnitPrice: 120.0,
            totalItem: 1200.0,
          },
        ],
        payments: [
          {
            id: "pay-full-002",
            paymentPhase: "full",
            paymentMethod: "pix",
            amount: 1200.0,
            status: "paid",
            paymentDate: "2026-04-10",
            mpPaymentId: "mp-90002",
          },
        ],
      }),
      // Inconsistência proposital (quarentena): pedido órfão sem cliente existente
      makeDoc("orders", "ord-orphan-999", {
        companyId: "mimada",
        orderCode: "MD-ORPHAN-999",
        customerId: "cust-nao-existe-999",
        total: 150.0,
        paidAmount: 0,
      }),
    ],

    customer_completion_tokens: [
      makeDoc("customer_completion_tokens", "tok-001", {
        customerId: "cust-pf-ana",
        orderId: "ord-001",
        status: "active",
      }),
    ],

    productionBatches: [
      makeDoc("productionBatches", "batch-001", {
        companyId: "lapallyra",
        code: "LOTE-2026-01",
        status: "em_producao",
        totalQuantity: 14,
        orderIds: ["ord-001", "ord-002-pj"],
      }),
    ],

    checklist: [
      makeDoc("checklist", "chk-001", {
        companyId: "madrinha",
        orderId: "ord-001",
        title: "Conferir arte aprovada do brasão",
        completed: true,
        completedBy: "Lucas Produção",
      }),
    ],

    purchase_orders: [
      makeDoc("purchase_orders", "po-001", {
        companyId: "madrinha",
        code: "OC-2026-01",
        supplierId: "sup-001",
        supplierName: "Distribuidora Sul Sublimação",
        totalValue: 845.68,
        status: "recebido",
        items: [
          {
            insumoId: "ins-caneca-aaa",
            nameSnapshot: "Caneca Porcelana Branca AAA 325ml",
            quantity: 100,
            unit: "unid",
            unitPrice: 8.456789,
            totalPrice: 845.68,
          },
        ],
      }),
    ],

    insumo_movements: [
      makeDoc("insumo_movements", "imv-001", {
        companyId: "madrinha",
        insumoId: "ins-caneca-aaa",
        orderId: "ord-001",
        type: "saida",
        movementCategory: "consumo",
        quantity: 3,
        previousQuantity: 253,
        newQuantity: 250,
        unit: "unid",
        unitCostSnapshot: 8.456789,
        totalCostSnapshot: 25.370367,
      }),
    ],

    componente_movements: [
      makeDoc("componente_movements", "cmv-001", {
        companyId: "lapallyra",
        componenteId: "cmp-caixa-presente",
        orderId: "ord-001",
        type: "saida",
        movementCategory: "consumo",
        quantity: 3,
        previousQuantity: 83,
        newQuantity: 80,
        unit: "unid",
        unitCostSnapshot: 4.181,
        totalCostSnapshot: 12.543,
      }),
    ],

    finance: [
      makeDoc("finance", "fin-rev-001", {
        companyId: "madrinha",
        orderId: "ord-001",
        entryType: "revenue",
        category: "Vendas",
        description: "Sinal Pedido MD2026001",
        amount: 200.0,
        status: "paid",
        entryDate: "2026-04-10",
      }),
      makeDoc("finance", "fin-rev-002", {
        companyId: "lapallyra",
        orderId: "ord-002-pj",
        entryType: "revenue",
        category: "Vendas Corporativas",
        description: "Pagamento integral MD2026002",
        amount: 1200.0,
        status: "paid",
        entryDate: "2026-04-10",
      }),
      makeDoc("finance", "fin-exp-001", {
        companyId: "madrinha",
        purchaseOrderId: "po-001",
        entryType: "expense",
        category: "Compras de Insumos",
        description: "Ordem de Compra OC-2026-01",
        amount: 845.68,
        status: "paid",
        entryDate: "2026-04-09",
      }),
      // Inconsistência proposital (quarentena): valor financeiro negativo
      makeDoc("finance", "fin-invalid-neg", {
        companyId: "madrinha",
        entryType: "expense",
        category: "Erro Legado",
        description: "Registro corrompido negativo",
        amount: -50.0,
      }),
    ],

    monthly_profit_history: [
      makeDoc("monthly_profit_history", "mph-2026-03", {
        companyId: "lapallyra",
        yearMonth: "2026-03",
        totalRevenue: 18500.0,
        totalExpenses: 6200.5,
        totalLosses: 140.25,
        netProfit: 12159.25,
        ordersCount: 42,
      }),
    ],

    payment_settlements: [
      makeDoc("payment_settlements", "mp_90001", {
        companyId: "madrinha",
        orderId: "ord-001",
        settlementKey: "mp_90001",
        mpPaymentId: "90001",
        paymentPhase: "signal",
        status: "settled",
        code: "MD2026001",
        amount: 200.0,
        expectedAmount: 200.0,
      }),
      makeDoc("payment_settlements", "mp_90002", {
        companyId: "lapallyra",
        orderId: "ord-002-pj",
        settlementKey: "mp_90002",
        mpPaymentId: "90002",
        paymentPhase: "full",
        status: "settled",
        code: "MD2026002",
        amount: 1200.0,
        expectedAmount: 1200.0,
      }),
    ],

    payment_reconciliation_pending: [
      makeDoc("payment_reconciliation_pending", "mp_90099", {
        companyId: "madrinha",
        orderId: "ord-001",
        orderCode: "MD2026001",
        reconciliationKey: "mp_90099",
        mpPaymentId: "90099",
        status: "pending_review",
        divergenceType: "amount_mismatch",
        amountPaid: 149.0,
        expectedAmount: 149.8,
        difference: -0.8,
        reason: "Diferença de R$ 0,80 aguardando conferência manual",
      }),
    ],

    pending_debt_review_alerts: [
      makeDoc("pending_debt_review_alerts", "debt-001", {
        companyId: "madrinha",
        status: "pending_review",
        checkoutOrderId: "ord-001",
        checkoutOrderCode: "MD2026001",
        checkoutCustomerName: "Ana Clara Mendes",
        checkoutCustomerCpfCnpj: "11122233344",
        checkoutCustomerPhone: "11988881111",
        matchedCustomerId: "cust-pf-ana",
        matchedCustomerName: "Ana Clara Mendes",
        matchedBy: "cpf_cnpj",
        reason: "Saldo restante em aberto em pedido anterior",
        pendingOrders: [{ orderCode: "MD2026001", remaining: 149.8 }],
        pendingTotalAmount: 149.8,
      }),
    ],

    giftLists: [
      makeDoc("giftLists", "gl-001", {
        companyId: "lapallyra",
        code: "CASAMENTO-ANA-2026",
        ownerCustomerId: "cust-pf-ana",
        listName: "Chá de Casa Nova da Ana",
        hostName: "Ana Clara",
        eventType: "cha_casa_nova",
        items: [
          {
            id: "gli-1",
            productId: "prd-caneca-luxo",
            productName: "Caneca Porcelana Royal Gold",
            price: 49.9,
            quantity: 4,
          },
        ],
      }),
    ],

    reviews: [
      makeDoc("reviews", "rev-001", {
        productId: "prd-caneca-luxo",
        customerId: "cust-pf-ana",
        authUid: "fb-uid-cust-ana",
        userName: "Ana Clara",
        rating: 5,
        comment: "Acabamento dourado impecável!",
      }),
      // Inconsistência proposital (quarentena): nota fora do intervalo 1..5
      makeDoc("reviews", "rev-invalid-rating", {
        productId: "prd-caneca-luxo",
        authUid: "fb-uid-cust-ana",
        userName: "Teste Inválido",
        rating: 9,
        comment: "Rating corrompido no legado",
      }),
    ],

    feedbacks: [
      makeDoc("feedbacks", "fb-001", {
        companyId: "lapallyra",
        customerName: "Fernanda Costa",
        text: "Entrega pontual para todo o RH!",
        stars: 5,
        status: "approved",
      }),
    ],

    suggestions: [
      makeDoc("suggestions", "sug-001", {
        companyId: "tuttymimo",
        message: "Adicionar opção de caixa com visor acetato",
        read: false,
      }),
      // Inconsistência proposital (warning): companyId desconhecido normalizado para madrinha
      makeDoc("suggestions", "sug-unknown-brand", {
        companyId: "marca_inexistente_xyz",
        message: "Sugestão vinda de teste antigo",
        read: true,
      }),
    ],

    checkout_funnel_logs: [
      makeDoc("checkout_funnel_logs", "cfl-001", {
        companyId: "lapallyra",
        sessionIdHash: "sess-hash-001",
        step: "payment_initiated",
        status: "ok",
      }),
    ],

    trackable_links: [
      makeDoc("trackable_links", "lnk-insta-royal", {
        companyId: "lapallyra",
        code: "insta-royal-2026",
        name: "Bio Instagram Royal",
        destinationUrl: "https://www.byjuliaaleixo.online/colecao/colecao-royal-2026",
        campaign: "lancamento-2026",
        totalClicks: 2,
        uniqueVisitorsEstimate: 1,
      }),
    ],

    system_notifications: [
      makeDoc("system_notifications", "notif-default", {
        companyId: "lapallyra",
        telegramEnabled: true,
        botUsername: "lapallyra_bot",
        chatTitle: "Operação LA PALLYRA",
      }),
    ],

    telegram_dedup: [
      makeDoc("telegram_dedup", "new_order:MD2026001", {
        dedupKey: "new_order:MD2026001",
        eventType: "new_order",
        orderId: "ord-001",
        status: "sent",
      }),
    ],

    telegram_logs: [
      makeDoc("telegram_logs", "tglog-001", {
        eventType: "new_order",
        orderId: "ord-001",
        dedupKey: "new_order:MD2026001",
        message: "Novo pedido MD2026001 recebido",
        status: "success",
        httpStatus: 200,
      }),
    ],

    events: [
      makeDoc("events", "evt-001", {
        companyId: "lapallyra",
        eventType: "production_start",
        title: "Início do lote LOTE-2026-01",
        orderId: "ord-001",
      }),
    ],

    audit_logs: [
      makeDoc("audit_logs", "aud-001", {
        correlationId: "corr-001",
        companyId: "lapallyra",
        actorUid: "fb-uid-admin-julia",
        actorEmail: "julia.admin@lapallyra.test",
        actorName: "Julia Aleixo",
        actorRole: "ADMINISTRADOR",
        module: "orders",
        action: "create",
        resourceId: "ord-001",
        resourceName: "MD2026001",
        origin: "ADMIN_PANEL",
      }),
    ],
  };

  // Garantir presença de 100% das 51 coleções raiz
  const collectionCounts: Record<string, number> = {};
  let firestoreDocumentsTotal = 0;

  for (const colName of ALL_KNOWN_ROOT_COLLECTIONS) {
    const docs = collectionsData[colName] ?? [];
    const relPath = path.posix.join("firestore", `${colName}.ndjson`);
    const stat = writeNdjson(path.join(backupDir, relPath), docs);
    collectionCounts[colName] = docs.length;
    firestoreDocumentsTotal += docs.length;
    artifacts.push({
      relativePath: relPath,
      kind: "firestore",
      count: docs.length,
      sizeBytes: stat.sizeBytes,
      sha256: stat.sha256,
    });
  }

  // 4. Todas as 3 subcoleções conhecidas
  const subcollectionsData: Record<string, SerializedDocRecord[]> = {
    orders__versions: [
      makeSubDoc("orders", "ord-001", "versions", "v1", {
        versionNumber: 1,
        author: "customer",
        comment: "Pedido inicial pelo catálogo",
        snapshotData: { total: 349.8 },
      }),
      makeSubDoc("orders", "ord-001", "versions", "v2", {
        versionNumber: 2,
        author: "admin",
        comment: "Reagendamento de entrega aprovado",
        snapshotData: { total: 349.8, deliveryDate: "2026-04-20" },
      }),
    ],
    trackable_links__events: [
      makeSubDoc("trackable_links", "lnk-insta-royal", "events", "ev-1", {
        code: "insta-royal-2026",
        deviceType: "mobile",
        os: "iOS",
        browser: "Safari",
        visitorDailyHash: "vis-hash-01",
      }),
      makeSubDoc("trackable_links", "lnk-insta-royal", "events", "ev-2", {
        code: "insta-royal-2026",
        deviceType: "desktop",
        os: "Windows",
        browser: "Chrome",
        visitorDailyHash: "vis-hash-01",
      }),
    ],
    trackable_links__daily_uniques: [
      makeSubDoc("trackable_links", "lnk-insta-royal", "daily_uniques", "2026-04-10_vis-hash-01", {
        visitDate: "2026-04-10",
        visitorDailyHash: "vis-hash-01",
        hitsCount: 2,
      }),
    ],
  };

  const subcollectionCounts: Record<string, number> = {};
  let firestoreSubdocumentsTotal = 0;
  for (const [subKey, docs] of Object.entries(subcollectionsData)) {
    const relPath = path.posix.join("firestore_subcollections", `${subKey}.ndjson`);
    const stat = writeNdjson(path.join(backupDir, relPath), docs);
    subcollectionCounts[subKey] = docs.length;
    firestoreSubdocumentsTotal += docs.length;
    artifacts.push({
      relativePath: relPath,
      kind: "firestore_subcollection",
      count: docs.length,
      sizeBytes: stat.sizeBytes,
      sha256: stat.sha256,
    });
  }

  const manifest: BackupManifest = {
    schemaVersion: 1,
    backupId,
    mode: options?.mode ?? "full",
    referenceTimestampUtc: baseTs,
    completedAtUtc: new Date().toISOString(),
    incrementalSinceUtc: options?.incrementalSinceUtc ?? null,
    source: { ...OFFICIAL_FIREBASE_CONFIG },
    git: { available: false },
    summary: {
      firestoreCollectionsCount: ALL_KNOWN_ROOT_COLLECTIONS.length,
      firestoreDocumentsTotal,
      firestoreSubcollectionsCount: Object.keys(subcollectionsData).length,
      firestoreSubdocumentsTotal,
      storageObjectsCount: storageObjects.length,
      storageTotalBytes,
      authUsersCount: authUsers.length,
      configFilesCount: 0,
      errorsCount: 0,
    },
    collectionCounts,
    subcollectionCounts,
    artifacts,
    warnings: [],
  };

  fs.writeFileSync(path.join(backupDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  return { backupDir, manifest };
}

/**
 * Gera um backup incremental sintético (delta posterior a 2026-04-10T18:00:00Z)
 * contendo 1 pedido atualizado (ord-001 agora pago integralmente), 1 cliente novo e 1 lançamento financeiro novo,
 * mantendo documentos antigos com timestamp anterior para validar filtragem incremental (--since).
 */
export async function generateSyntheticIncrementalDeltaBackup(
  outputDir: string
): Promise<{ backupDir: string; sinceUtc: string }> {
  const { backupDir, manifest } = await generateSyntheticBackup(outputDir, {
    backupId: "synthetic-etapa07a-delta-002",
    mode: "incremental",
    incrementalSinceUtc: "2026-04-10T18:00:00.000Z",
  });

  const deltaTs = "2026-04-11T10:30:00.000Z";

  // Adicionar cliente novo com timestamp delta
  const custPath = path.join(backupDir, "firestore", "customers.ndjson");
  const existingCustLines = fs.readFileSync(custPath, "utf8").trim().split("\n").filter(Boolean);
  const newCustomer = makeDoc(
    "customers",
    "cust-pf-bruno-delta",
    {
      companyId: "lapallyra",
      code: "CLI-DELTA-004",
      personType: "PF",
      name: "Bruno Oliveira Delta",
      cpfCnpj: "555.666.777-88",
      phone: "11966665555",
      email: "bruno.delta@example.test",
    },
    deltaTs
  );
  existingCustLines.push(JSON.stringify(newCustomer));
  fs.writeFileSync(custPath, existingCustLines.join("\n") + "\n", "utf8");

  // Atualizar ord-001 para status pago integralmente com timestamp delta
  const ordersPath = path.join(backupDir, "firestore", "orders.ndjson");
  const orderRecords = fs
    .readFileSync(ordersPath, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as SerializedDocRecord);

  const updatedOrders = orderRecords.map((rec) => {
    if (rec.id !== "ord-001") return rec;
    const rawData = rec.data as Record<string, unknown>;
    return {
      ...rec,
      updateTime: deltaTs,
      data: {
        ...rawData,
        status: "pronto",
        paymentStatus: "paid",
        paidAmount: 349.8,
        remainingAmount: 0,
      },
    };
  });
  fs.writeFileSync(
    ordersPath,
    updatedOrders.map((r) => JSON.stringify(r)).join("\n") + "\n",
    "utf8"
  );

  // Adicionar lançamento financeiro restante pago
  const finPath = path.join(backupDir, "firestore", "finance.ndjson");
  const existingFinLines = fs.readFileSync(finPath, "utf8").trim().split("\n").filter(Boolean);
  existingFinLines.push(
    JSON.stringify(
      makeDoc(
        "finance",
        "fin-rev-delta-003",
        {
          companyId: "madrinha",
          orderId: "ord-001",
          entryType: "revenue",
          category: "Vendas",
          description: "Saldo Restante Pedido MD2026001",
          amount: 149.8,
          status: "paid",
          entryDate: "2026-04-11",
        },
        deltaTs
      )
    )
  );
  fs.writeFileSync(finPath, existingFinLines.join("\n") + "\n", "utf8");

  // Recalcular checksums no manifest.json para passar verifyBackupDirectory()
  for (const art of manifest.artifacts) {
    const fullPath = path.join(backupDir, art.relativePath);
    if (!fs.existsSync(fullPath)) continue;
    const buf = fs.readFileSync(fullPath);
    art.sizeBytes = buf.length;
    art.sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    if (art.kind === "firestore") {
      const colName = path.basename(art.relativePath, ".ndjson");
      const lineCount = buf.toString("utf8").split(/\r?\n/).filter((l) => l.trim().length > 0).length;
      art.count = lineCount;
      manifest.collectionCounts[colName] = lineCount;
    }
  }
  fs.writeFileSync(path.join(backupDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

  return { backupDir, sinceUtc: "2026-04-10T18:00:00.000Z" };
}
