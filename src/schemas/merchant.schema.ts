import { z } from "zod";

// Ghana phone: 0(20|23|24|25|26|27|50|53|54|55|56|57|59|0X)\d{7}
const ghanaPhoneRegex = /^0(2[0-7]|5[0-79])\d{7}$/;

// Ghana Card: GHA-XXXXXXXXX-X
const ghanaCardRegex = /^GHA-\d{9}-\d$/;

export const updateProfileSchema = z.object({
  fullName: z.string().min(2).max(100),
  phone: z.string().regex(ghanaPhoneRegex, "Invalid Ghana phone number"),
  businessName: z.string().min(2).max(100),
  businessCategory: z.string().min(1).max(50),
  businessLocationLat: z.number().min(-90).max(90).optional(),
  businessLocationLng: z.number().min(-180).max(180).optional(),
  businessLocationAddress: z.string().max(255).optional(),
});

export const verifyIdentitySchema = z.object({
  ghanaCardNumber: z.string().regex(ghanaCardRegex, "Invalid Ghana Card format (GHA-XXXXXXXXX-X)"),
  firstName: z.string().min(1).max(50),
  lastName: z.string().min(1).max(50),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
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
