import { eq } from "drizzle-orm";
import { db } from "../config/database.js";
import { owners } from "../db/schema.js";
import { Errors } from "../utils/errors.js";

export async function getOwnerByUserId(userId: string) {
  const [owner] = await db
    .select()
    .from(owners)
    .where(eq(owners.userId, userId));

  if (!owner) {
    throw Errors.notFound("Owner profile not found");
  }

  return owner;
}

export async function updateOwnerProfile(
  userId: string,
  data: {
    fullName: string;
    phone?: string | undefined;
  },
) {
  const [updated] = await db
    .update(owners)
    .set({
      ...data,
      updatedAt: new Date(),
    })
    .where(eq(owners.userId, userId))
    .returning();

  if (!updated) {
    throw Errors.notFound("Owner profile not found");
  }

  return updated;
}

export async function updateOwnerKyc(
  userId: string,
  data: {
    ghanaCardNumber: string;
    smileIdJobId: string;
    identityVerified: boolean;
    verifiedAt: Date | null;
  },
) {
  const [updated] = await db
    .update(owners)
    .set({
      ...data,
      updatedAt: new Date(),
    })
    .where(eq(owners.userId, userId))
    .returning();

  if (!updated) {
    throw Errors.notFound("Owner profile not found");
  }

  return updated;
}
