import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  integer,
  doublePrecision,
  index,
  uniqueIndex,
  pgEnum,
} from "drizzle-orm/pg-core";

export const onboardingStepEnum = pgEnum("onboarding_step", [
  "account_created",
  "profile_completed",
  "identity_verified",
  "payment_setup",
  "complete",
]);

export const transactionStatusEnum = pgEnum("transaction_status", [
  "pending",
  "success",
  "failed",
]);

export const mobileProviderEnum = pgEnum("mobile_provider", [
  "mtn",
  "vod",
  "atl",
]);

export const settlementStatusEnum = pgEnum("settlement_status", [
  "pending",
  "settled",
  "failed",
]);

export const userRoleEnum = pgEnum("user_role", ["owner", "cashier"]);

// ─── Owners (person-level identity) ─────────────────────────

export const owners = pgTable("owners", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().unique(),
  email: text("email"),
  fullName: text("full_name"),
  phone: text("phone"),
  ghanaCardNumber: text("ghana_card_number"),
  smileIdJobId: text("smile_id_job_id"),
  identityVerified: boolean("identity_verified").default(false).notNull(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// ─── Merchants (businesses) ─────────────────────────────────

export const merchants = pgTable(
  "merchants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id),
    businessCode: text("business_code").notNull().unique(),
    businessName: text("business_name"),
    businessCategory: text("business_category"),
    businessLocationLat: doublePrecision("business_location_lat"),
    businessLocationLng: doublePrecision("business_location_lng"),
    businessLocationAddress: text("business_location_address"),
    paystackSubaccountCode: text("paystack_subaccount_code"),
    settlementBankCode: text("settlement_bank_code"),
    settlementAccountNumber: text("settlement_account_number"),
    settlementAccountName: text("settlement_account_name"),
    onboardingStep: onboardingStepEnum("onboarding_step")
      .default("account_created")
      .notNull(),
    businessVerified: boolean("business_verified").default(false).notNull(),
    businessVerifiedAt: timestamp("business_verified_at", { withTimezone: true }),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_merchants_owner").on(table.ownerId)],
);

// ─── Staff (cashiers) ───────────────────────────────────────

export const staff = pgTable(
  "staff",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().unique(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => owners.id),
    username: text("username").notNull(),
    role: userRoleEnum("role").default("cashier").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("idx_staff_merchant_username").on(table.merchantId, table.username),
    index("idx_staff_merchant").on(table.merchantId),
    index("idx_staff_owner").on(table.ownerId),
  ],
);

// ─── Transactions ────────────────────────────────────────────

export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    staffId: uuid("staff_id").references(() => staff.id),
    paystackReference: text("paystack_reference").notNull().unique(),
    amountPesewas: integer("amount_pesewas").notNull(),
    currency: text("currency").default("GHS").notNull(),
    channel: text("channel"),
    provider: mobileProviderEnum("provider"),
    status: transactionStatusEnum("status").default("pending").notNull(),
    failureReason: text("failure_reason"),
    customerEmail: text("customer_email"),
    customerPhone: text("customer_phone"),
    customerName: text("customer_name"),
    paystackFeesPesewas: integer("paystack_fees_pesewas"),
    platformFeesPesewas: integer("platform_fees_pesewas"),
    merchantSettlementPesewas: integer("merchant_settlement_pesewas"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_transactions_merchant_created").on(table.merchantId, table.createdAt),
    index("idx_transactions_merchant_status").on(table.merchantId, table.status),
    index("idx_transactions_staff").on(table.staffId),
  ],
);

// ─── Settlements ─────────────────────────────────────────────

export const settlements = pgTable(
  "settlements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    paystackSettlementId: text("paystack_settlement_id"),
    totalAmountPesewas: integer("total_amount_pesewas").notNull(),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    status: settlementStatusEnum("status").default("pending").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_settlements_merchant").on(table.merchantId)],
);
