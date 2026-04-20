import { z } from "zod";

const ghanaPhoneRegex = /^0(2[0-7]|5[0-79])\d{7}$/;

export const chargeSchema = z.object({
  amountGhs: z.number().positive().max(5000),
  customerPhone: z.string().regex(ghanaPhoneRegex, "Invalid Ghana phone number"),
  provider: z.enum(["mtn", "vod", "atl"]),
  customerName: z.string().optional(),
});

export const submitOtpSchema = z.object({
  otp: z.string().trim().regex(/^\d{4,8}$/, "OTP must be 4-8 digits"),
});

export const transactionQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  period: z.enum(["today", "week", "month", "all"]).default("all"),
  status: z.enum(["pending", "success", "failed"]).optional(),
  staffId: z.string().uuid().optional(),
  ownerOnly: z.coerce.boolean().optional(),
});

export const summaryQuerySchema = z.object({
  period: z.enum(["today", "week", "month", "all"]).default("today"),
  staffId: z.string().uuid().optional(),
  ownerOnly: z.coerce.boolean().optional(),
});
