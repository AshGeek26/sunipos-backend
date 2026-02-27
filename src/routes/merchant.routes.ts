import type { FastifyInstance } from "fastify";
import { authenticate } from "../plugins/auth.js";
import { validateBody } from "../utils/validation.js";
import { Errors } from "../utils/errors.js";
import {
  updateProfileSchema,
  verifyIdentitySchema,
  paymentSetupSchema,
  updateSettingsSchema,
} from "../schemas/merchant.schema.js";
import {
  getMerchantByUserId,
  updateMerchantProfile,
  updateMerchantKyc,
  updateMerchantPaystack,
  updateMerchantSettlement,
} from "../services/merchant.service.js";
import {
  resolveAccount,
  createSubaccount,
  updatePaystackSubaccount,
} from "../services/paystack.service.js";
import { submitEnhancedKyc } from "../services/smile-id.service.js";

export async function merchantRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);

  // GET /merchants/me
  app.get("/me", async (request) => {
    const merchant = await getMerchantByUserId(request.user.id);
    return { data: merchant };
  });

  // PUT /merchants/me
  app.put("/me", async (request, reply) => {
    const data = validateBody(request.body, updateProfileSchema, reply);
    if (!data) return;

    const merchant = await updateMerchantProfile(request.user.id, data);
    return { data: merchant };
  });

  // POST /merchants/verify-identity
  app.post("/verify-identity", async (request, reply) => {
    const data = validateBody(request.body, verifyIdentitySchema, reply);
    if (!data) return;

    const merchant = await getMerchantByUserId(request.user.id);

    if (merchant.onboardingStep === "account_created") {
      throw Errors.badRequest("Complete your profile before identity verification");
    }

    if (merchant.identityVerified) {
      throw Errors.conflict("Identity already verified");
    }

    const result = await submitEnhancedKyc({
      userId: request.user.id,
      ghanaCardNumber: data.ghanaCardNumber,
      firstName: data.firstName,
      lastName: data.lastName,
      dob: data.dob,
    });

    const verified = result.Actions?.Verify_ID_Number === "Verified";

    const updated = await updateMerchantKyc(request.user.id, {
      ghanaCardNumber: data.ghanaCardNumber,
      smileIdJobId: result.PartnerParams.job_id,
      identityVerified: verified,
      verifiedAt: verified ? new Date() : null,
    });

    return {
      data: {
        verified,
        resultCode: result.ResultCode,
        resultText: result.ResultText,
        merchant: updated,
      },
    };
  });

  // POST /merchants/payment-setup
  app.post("/payment-setup", async (request, reply) => {
    const data = validateBody(request.body, paymentSetupSchema, reply);
    if (!data) return;

    const merchant = await getMerchantByUserId(request.user.id);

    if (merchant.onboardingStep !== "identity_verified") {
      throw Errors.badRequest(
        "Complete identity verification before payment setup",
      );
    }

    // Resolve account with Paystack
    const resolved = await resolveAccount(data.accountNumber, data.bankCode);

    // Create Paystack subaccount
    const subaccount = await createSubaccount({
      business_name: data.businessName,
      settlement_bank: data.bankCode,
      account_number: data.accountNumber,
      percentage_charge: 0.05,
    });

    const updated = await updateMerchantPaystack(request.user.id, {
      paystackSubaccountCode: subaccount.subaccount_code,
      settlementBankCode: data.bankCode,
      settlementAccountNumber: data.accountNumber,
      settlementAccountName: resolved.account_name,
    });

    return { data: updated };
  });

  // PUT /merchants/settings
  app.put("/settings", async (request, reply) => {
    const data = validateBody(request.body, updateSettingsSchema, reply);
    if (!data) return;

    const merchant = await getMerchantByUserId(request.user.id);

    if (!merchant.paystackSubaccountCode) {
      throw Errors.badRequest("Payment setup not completed");
    }

    const bankCode = data.bankCode ?? merchant.settlementBankCode;
    const accountNumber = data.accountNumber ?? merchant.settlementAccountNumber;

    if (!bankCode || !accountNumber) {
      throw Errors.badRequest("Bank code and account number are required");
    }

    // Resolve the new account
    const resolved = await resolveAccount(accountNumber, bankCode);

    // Update Paystack subaccount
    await updatePaystackSubaccount(merchant.paystackSubaccountCode, {
      settlement_bank: bankCode,
      account_number: accountNumber,
    });

    const updated = await updateMerchantSettlement(request.user.id, {
      settlementBankCode: bankCode,
      settlementAccountNumber: accountNumber,
      settlementAccountName: resolved.account_name,
    });

    return { data: updated };
  });
}
