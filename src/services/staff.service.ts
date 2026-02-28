import { eq, and } from "drizzle-orm";
import { db } from "../config/database.js";
import { staff, merchants } from "../db/schema.js";
import { supabase } from "../config/supabase.js";
import { Errors } from "../utils/errors.js";

function syntheticEmail(username: string, merchantId: string): string {
  return `${username}@${merchantId}.pos.internal`;
}

export async function createCashier(
  ownerId: string,
  merchantId: string,
  data: { username: string; password: string },
) {
  // Verify the business belongs to the owner
  const [business] = await db
    .select()
    .from(merchants)
    .where(and(eq(merchants.id, merchantId), eq(merchants.ownerId, ownerId)));

  if (!business) {
    throw Errors.notFound("Business not found");
  }

  // Check for duplicate username in this business
  const [existing] = await db
    .select({ id: staff.id })
    .from(staff)
    .where(and(eq(staff.merchantId, merchantId), eq(staff.username, data.username)));

  if (existing) {
    throw Errors.conflict("Username already taken in this business");
  }

  const email = syntheticEmail(data.username, merchantId);

  // Create auth user with cashier role
  const { data: authUser, error } = await supabase.auth.admin.createUser({
    email,
    password: data.password,
    email_confirm: true,
    app_metadata: {
      role: "cashier",
      owner_id: ownerId,
      business_id: merchantId,
    },
  });

  if (error || !authUser.user) {
    throw Errors.badRequest(`Failed to create cashier: ${error?.message ?? "Unknown error"}`);
  }

  // Insert staff row — clean up auth user if this fails
  try {
    const [staffRow] = await db
      .insert(staff)
      .values({
        userId: authUser.user.id,
        merchantId,
        ownerId,
        username: data.username,
        role: "cashier",
      })
      .returning();

    return staffRow!;
  } catch (err) {
    // Clean up the orphaned auth user
    await supabase.auth.admin.deleteUser(authUser.user.id).catch(() => {});
    throw err;
  }
}

export async function listCashiers(merchantId: string, ownerId: string) {
  return db
    .select()
    .from(staff)
    .where(
      and(
        eq(staff.merchantId, merchantId),
        eq(staff.ownerId, ownerId),
        eq(staff.isActive, true),
      ),
    );
}

export async function updateCashier(
  staffId: string,
  ownerId: string,
  merchantId: string,
  data: { username?: string | undefined },
) {
  const [staffRow] = await db
    .select()
    .from(staff)
    .where(and(eq(staff.id, staffId), eq(staff.ownerId, ownerId), eq(staff.merchantId, merchantId)));

  if (!staffRow) {
    throw Errors.notFound("Cashier not found");
  }

  const updates: Record<string, unknown> = { updatedAt: new Date() };

  if (data.username && data.username !== staffRow.username) {
    // Check for duplicate username
    const [existing] = await db
      .select({ id: staff.id })
      .from(staff)
      .where(
        and(
          eq(staff.merchantId, staffRow.merchantId),
          eq(staff.username, data.username),
        ),
      );

    if (existing) {
      throw Errors.conflict("Username already taken in this business");
    }

    // Update DB first, then auth email (more recoverable order)
    updates.username = data.username;

    const [updated] = await db
      .update(staff)
      .set(updates)
      .where(eq(staff.id, staffId))
      .returning();

    // Update synthetic email in auth
    const newEmail = syntheticEmail(data.username, staffRow.merchantId);
    const { error } = await supabase.auth.admin.updateUserById(staffRow.userId, {
      email: newEmail,
    });

    if (error) {
      // Rollback username change
      await db.update(staff).set({ username: staffRow.username, updatedAt: new Date() }).where(eq(staff.id, staffId));
      throw Errors.badRequest(`Failed to update cashier email: ${error.message}`);
    }

    return updated!;
  }

  const [updated] = await db
    .update(staff)
    .set(updates)
    .where(eq(staff.id, staffId))
    .returning();

  return updated!;
}

export async function deleteCashier(staffId: string, ownerId: string, merchantId: string) {
  const [staffRow] = await db
    .select()
    .from(staff)
    .where(and(eq(staff.id, staffId), eq(staff.ownerId, ownerId), eq(staff.merchantId, merchantId)));

  if (!staffRow) {
    throw Errors.notFound("Cashier not found");
  }

  // Delete auth user first, then staff row (avoids orphaned auth user)
  const { error } = await supabase.auth.admin.deleteUser(staffRow.userId);
  if (error) {
    throw Errors.badRequest(`Failed to delete cashier auth account: ${error.message}`);
  }

  await db.delete(staff).where(eq(staff.id, staffId));
}

export async function getStaffByUserId(userId: string) {
  const [staffRow] = await db
    .select()
    .from(staff)
    .where(and(eq(staff.userId, userId), eq(staff.isActive, true)));

  if (!staffRow) {
    throw Errors.notFound("Staff record not found or deactivated");
  }

  // Get business info
  const [business] = await db
    .select()
    .from(merchants)
    .where(and(eq(merchants.id, staffRow.merchantId), eq(merchants.isActive, true)));

  if (!business) {
    throw Errors.notFound("Business not found or deactivated");
  }

  return { staff: staffRow, business };
}

export async function resetCashierPassword(
  staffId: string,
  ownerId: string,
  merchantId: string,
  newPassword: string,
) {
  const [staffRow] = await db
    .select()
    .from(staff)
    .where(and(eq(staff.id, staffId), eq(staff.ownerId, ownerId), eq(staff.merchantId, merchantId)));

  if (!staffRow) {
    throw Errors.notFound("Cashier not found");
  }

  const { error } = await supabase.auth.admin.updateUserById(staffRow.userId, {
    password: newPassword,
  });

  if (error) {
    throw Errors.badRequest(`Failed to reset password: ${error.message}`);
  }
}
