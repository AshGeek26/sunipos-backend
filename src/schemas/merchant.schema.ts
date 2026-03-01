import { z } from "zod";

const ghanaPhoneRegex = /^0(2[0-7]|5[0-79])\d{7}$/;
const ghanaCardRegex = /^GHA-\d{9}-\d$/;

// ─── Owner schemas ──────────────────────────────────────────

export const updateOwnerProfileSchema = z.object({
  fullName: z.string().min(2).max(100),
  phone: z.string().regex(ghanaPhoneRegex, "Invalid Ghana phone number").optional(),
});

export const verifyIdentitySchema = z.object({
  ghanaCardNumber: z.string().regex(ghanaCardRegex, "Invalid Ghana Card format (GHA-XXXXXXXXX-X)"),
  firstName: z.string().min(1).max(50),
  lastName: z.string().min(1).max(50),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
});

// ─── Business schemas ───────────────────────────────────────

export const createBusinessSchema = z.object({
  businessName: z.string().min(2).max(100),
  businessCategory: z.string().min(1).max(50),
  businessLocationLat: z.number().min(-90).max(90).optional(),
  businessLocationLng: z.number().min(-180).max(180).optional(),
  businessLocationAddress: z.string().max(255).optional(),
  copySettlementFrom: z.string().uuid().optional(),
});

export const updateBusinessSchema = z.object({
  businessName: z.string().min(2).max(100).optional(),
  businessCategory: z.string().min(1).max(50).optional(),
  businessLocationLat: z.number().min(-90).max(90).optional(),
  businessLocationLng: z.number().min(-180).max(180).optional(),
  businessLocationAddress: z.string().max(255).optional(),
});

export const paymentSetupSchema = z.object({
  bankCode: z.string().min(1),
  accountNumber: z.string().min(1),
  businessName: z.string().min(1),
});

export const updateSettingsSchema = z.object({
  bankCode: z.string().min(1).optional(),
  accountNumber: z.string().min(1).optional(),
});

// ─── Cashier schemas ────────────────────────────────────────

export const createCashierSchema = z.object({
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9_]+$/, "Username must be alphanumeric (underscores allowed)"),
  password: z.string().min(8).max(100),
});

export const cashierLoginSchema = z.object({
  businessCode: z.string().min(1),
  username: z.string().min(1),
  password: z.string().min(1),
});

export const updateCashierSchema = z.object({
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9_]+$/, "Username must be alphanumeric (underscores allowed)").optional(),
});

export const resetPasswordSchema = z.object({
  newPassword: z.string().min(8).max(100),
});
