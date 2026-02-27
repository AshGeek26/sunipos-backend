import { eq } from "drizzle-orm";
import { db } from "../config/database.js";
import { merchants } from "../db/schema.js";
import { Errors } from "../utils/errors.js";

export async function getMerchantByUserId(userId: string) {
  const [merchant] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.userId, userId));

  if (!merchant) {
    throw Errors.notFound("Merchant profile not found");
  }

  return merchant;
}

export async function updateMerchantProfile(
  userId: string,
  data: {
    fullName: string;
    phone: string;
    businessName: string;
    businessCategory: string;
    businessLocationLat?: number | undefined;
    businessLocationLng?: number | undefined;
    businessLocationAddress?: string | undefined;
  },
) {
  const merchant = await getMerchantByUserId(userId);

  const shouldAdvance = merchant.onboardingStep === "account_created";

  const [updated] = await db
    .update(merchants)
    .set({
      ...data,
      onboardingStep: shouldAdvance ? "profile_completed" : merchant.onboardingStep,
      updatedAt: new Date(),
    })
    .where(eq(merchants.userId, userId))
    .returning();

  return updated;
}

export async function updateMerchantKyc(
  userId: string,
  data: {
    ghanaCardNumber: string;
    smileIdJobId: string;
    identityVerified: boolean;
    verifiedAt: Date | null;
  },
) {
  const merchant = await getMerchantByUserId(userId);

  const shouldAdvance =
    merchant.onboardingStep === "profile_completed" && data.identityVerified;

  const [updated] = await db
    .update(merchants)
    .set({
      ...data,
      onboardingStep: shouldAdvance ? "identity_verified" : merchant.onboardingStep,
      updatedAt: new Date(),
    })
    .where(eq(merchants.userId, userId))
    .returning();

  return updated;
}

export async function updateMerchantPaystack(
  userId: string,
  data: {
    paystackSubaccountCode: string;
    settlementBankCode: string;
    settlementAccountNumber: string;
    settlementAccountName: string;
  },
) {
  const merchant = await getMerchantByUserId(userId);

  const shouldAdvance = merchant.onboardingStep === "identity_verified";

  const [updated] = await db
    .update(merchants)
    .set({
      ...data,
      onboardingStep: shouldAdvance ? "complete" : merchant.onboardingStep,
      updatedAt: new Date(),
    })
    .where(eq(merchants.userId, userId))
    .returning();

  return updated;
}

export async function updateMerchantSettlement(
  userId: string,
  data: {
    settlementBankCode: string;
    settlementAccountNumber: string;
    settlementAccountName: string;
  },
) {
  const [updated] = await db
    .update(merchants)
    .set({
      ...data,
      updatedAt: new Date(),
    })
    .where(eq(merchants.userId, userId))
    .returning();

  if (!updated) {
    throw Errors.notFound("Merchant profile not found");
  }

  return updated;
}
