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

// ─── Merchants ───────────────────────────────────────────────

export const merchants = pgTable("merchants", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().unique(),
  email: text("email"),
  fullName: text("full_name"),
  phone: text("phone"),
  businessName: text("business_name"),
  businessCategory: text("business_category"),
  businessLocationLat: doublePrecision("business_location_lat"),
  businessLocationLng: doublePrecision("business_location_lng"),
  businessLocationAddress: text("business_location_address"),
  ghanaCardNumber: text("ghana_card_number"),
  smileIdJobId: text("smile_id_job_id"),
  identityVerified: boolean("identity_verified").default(false).notNull(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  paystackSubaccountCode: text("paystack_subaccount_code"),
  settlementBankCode: text("settlement_bank_code"),
  settlementAccountNumber: text("settlement_account_number"),
  settlementAccountName: text("settlement_account_name"),
  onboardingStep: onboardingStepEnum("onboarding_step")
    .default("account_created")
    .notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// ─── Transactions ────────────────────────────────────────────

export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    paystackReference: text("paystack_reference").notNull().unique(),
    amountPesewas: integer("amount_pesewas").notNull(),
    currency: text("currency").default("GHS").notNull(),
    channel: text("channel"),
    provider: mobileProviderEnum("provider"),
    status: transactionStatusEnum("status").default("pending").notNull(),
    failureReason: text("failure_reason"),
    customerEmail: text("customer_email"),
    customerPhone: text("customer_phone"),
    paystackFeesPesewas: integer("paystack_fees_pesewas"),
    platformFeesPesewas: integer("platform_fees_pesewas"),
    merchantSettlementPesewas: integer("merchant_settlement_pesewas"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_transactions_merchant_created").on(
      table.merchantId,
      table.createdAt,
    ),
    uniqueIndex("idx_transactions_paystack_ref").on(table.paystackReference),
    index("idx_transactions_merchant_status").on(
      table.merchantId,
      table.status,
    ),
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
