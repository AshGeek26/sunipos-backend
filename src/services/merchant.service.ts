import { eq, and, ne, sql } from "drizzle-orm";
import { db } from "../config/database.js";
import { merchants, owners } from "../db/schema.js";
import { Errors } from "../utils/errors.js";
import crypto from "node:crypto";

function generateBusinessCode(): string {
  // 6-char uppercase alphanumeric
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I/O/0/1 to avoid confusion
  let code = "";
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    code += chars[bytes[i]! % chars.length];
  }
  return code;
}

export async function getBusinessesByOwnerId(ownerId: string) {
  return db
    .select()
    .from(merchants)
    .where(eq(merchants.ownerId, ownerId));
}

export async function getBusinessById(businessId: string, ownerId: string) {
  const [business] = await db
    .select()
    .from(merchants)
    .where(and(eq(merchants.id, businessId), eq(merchants.ownerId, ownerId)));

  if (!business) {
    throw Errors.notFound("Business not found");
  }

  return business;
}

export async function getBusinessByCode(businessCode: string) {
  const [business] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.businessCode, businessCode));

  if (!business) {
    throw Errors.notFound("Business not found");
  }

  return business;
}

export async function createBusiness(
  ownerId: string,
  data: {
    businessName: string;
    businessCategory: string;
    businessLocationLat?: number | undefined;
    businessLocationLng?: number | undefined;
    businessLocationAddress?: string | undefined;
    copySettlementFrom?: string | undefined;
  },
) {
  let settlementData: {
    paystackSubaccountCode?: string;
    settlementBankCode?: string;
    settlementAccountNumber?: string;
    settlementAccountName?: string;
    onboardingStep?: "account_created" | "profile_completed" | "identity_verified" | "payment_setup" | "complete";
  } = {};

  if (data.copySettlementFrom) {
    const source = await getBusinessById(data.copySettlementFrom, ownerId);
    if (source.paystackSubaccountCode && source.settlementBankCode && source.settlementAccountNumber && source.settlementAccountName) {
      settlementData = {
        paystackSubaccountCode: source.paystackSubaccountCode,
        settlementBankCode: source.settlementBankCode,
        settlementAccountNumber: source.settlementAccountNumber,
        settlementAccountName: source.settlementAccountName,
        onboardingStep: "complete",
      };
    }
  }

  // Generate unique business code with retry
  let businessCode: string;
  let attempts = 0;
  while (true) {
    businessCode = generateBusinessCode();
    const [existing] = await db
      .select({ id: merchants.id })
      .from(merchants)
      .where(eq(merchants.businessCode, businessCode));
    if (!existing) break;
    attempts++;
    if (attempts > 10) {
      throw Errors.badRequest("Failed to generate unique business code");
    }
  }

  const { onboardingStep: settlementStep, ...settlementFields } = settlementData;

  const [business] = await db
    .insert(merchants)
    .values({
      ownerId,
      businessCode,
      businessName: data.businessName,
      businessCategory: data.businessCategory,
      businessLocationLat: data.businessLocationLat,
      businessLocationLng: data.businessLocationLng,
      businessLocationAddress: data.businessLocationAddress,
      ...settlementFields,
      onboardingStep: settlementStep ?? "identity_verified",
    })
    .returning();

  return business!;
}

export async function updateBusiness(
  businessId: string,
  ownerId: string,
  data: {
    businessName?: string | undefined;
    businessCategory?: string | undefined;
    businessLocationLat?: number | undefined;
    businessLocationLng?: number | undefined;
    businessLocationAddress?: string | undefined;
  },
) {
  await getBusinessById(businessId, ownerId); // ownership check

  const [updated] = await db
    .update(merchants)
    .set({
      ...data,
      updatedAt: new Date(),
    })
    .where(and(eq(merchants.id, businessId), eq(merchants.ownerId, ownerId)))
    .returning();

  return updated!;
}

export async function setupBusinessPayment(
  businessId: string,
  ownerId: string,
  data: {
    paystackSubaccountCode: string;
    settlementBankCode: string;
    settlementAccountNumber: string;
    settlementAccountName: string;
  },
) {
  const business = await getBusinessById(businessId, ownerId);

  const shouldAdvance = business.onboardingStep === "identity_verified";

  const [updated] = await db
    .update(merchants)
    .set({
      ...data,
      onboardingStep: shouldAdvance ? "complete" : business.onboardingStep,
      updatedAt: new Date(),
    })
    .where(and(eq(merchants.id, businessId), eq(merchants.ownerId, ownerId)))
    .returning();

  return updated!;
}

export async function updateBusinessSettlement(
  businessId: string,
  ownerId: string,
  data: {
    settlementBankCode: string;
    settlementAccountNumber: string;
    settlementAccountName: string;
  },
) {
  await getBusinessById(businessId, ownerId); // ownership check

  const [updated] = await db
    .update(merchants)
    .set({
      ...data,
      updatedAt: new Date(),
    })
    .where(and(eq(merchants.id, businessId), eq(merchants.ownerId, ownerId)))
    .returning();

  return updated!;
}

export async function getOwnerSettlementAccounts(ownerId: string) {
  const businesses = await db
    .select({
      id: merchants.id,
      businessName: merchants.businessName,
      settlementBankCode: merchants.settlementBankCode,
      settlementAccountNumber: merchants.settlementAccountNumber,
      settlementAccountName: merchants.settlementAccountName,
      paystackSubaccountCode: merchants.paystackSubaccountCode,
    })
    .from(merchants)
    .where(eq(merchants.ownerId, ownerId));

  // Return only businesses with settlement details set up
  return businesses.filter((b) => b.settlementBankCode && b.settlementAccountNumber);
}
