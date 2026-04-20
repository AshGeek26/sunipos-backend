import type { FastifyInstance } from "fastify";
import { and, eq, gte, desc, count, sum, sql, isNull } from "drizzle-orm";
import { authenticate } from "../plugins/auth.js";
import { requireOwner } from "../plugins/guards.js";
import { validateBody } from "../utils/validation.js";
import { AppError, Errors } from "../utils/errors.js";
import {
  createBusinessSchema,
  updateBusinessSchema,
  paymentSetupSchema,
  updateSettingsSchema,
  createCashierSchema,
  updateCashierSchema,
  resetPasswordSchema,
} from "../schemas/merchant.schema.js";
import {
  chargeSchema,
  submitOtpSchema,
  transactionQuerySchema,
  summaryQuerySchema,
} from "../schemas/transaction.schema.js";
import {
  getBusinessesByOwnerId,
  getBusinessById,
  createBusiness,
  updateBusiness,
  setupBusinessPayment,
  updateBusinessSettlement,
  getOwnerSettlementAccounts,
} from "../services/merchant.service.js";
import {
  getOwnerByUserId,
} from "../services/owner.service.js";
import {
  createCashier,
  listCashiers,
  updateCashier,
  deleteCashier,
  resetCashierPassword,
} from "../services/staff.service.js";
import {
  resolveAccount,
  createSubaccount,
  updatePaystackSubaccount,
  chargeMobileMoney,
  isTerminalChargeStatus,
  checkPendingCharge,
  submitChargeOtp,
  verifyTransaction,
} from "../services/paystack.service.js";
import { reconcileMerchantPendingTransactions } from "../services/transaction-reconcile.service.js";
import { db } from "../config/database.js";
import { transactions } from "../db/schema.js";
import { getDateFilter } from "../utils/date.js";
import { CHARGE_TIMEOUT_MS } from "../config/charge.js";
import crypto from "node:crypto";

export async function businessRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireOwner);

  // GET /businesses
  app.get("/", async (request) => {
    const owner = await getOwnerByUserId(request.user.id);
    const businesses = await getBusinessesByOwnerId(owner.id);
    return { data: businesses };
  });

  // POST /businesses
  app.post("/", async (request, reply) => {
    const data = validateBody(request.body, createBusinessSchema, reply);
    if (!data) return;

    const owner = await getOwnerByUserId(request.user.id);

    if (!owner.identityVerified) {
      throw Errors.badRequest("Complete identity verification before creating a business");
    }

    const business = await createBusiness(owner.id, data);
    return { data: business };
  });

  // GET /businesses/resolve-account?accountNumber=X&bankCode=Y
  app.get("/resolve-account", async (request) => {
    const { accountNumber, bankCode } = request.query as {
      accountNumber?: string;
      bankCode?: string;
    };

    if (!accountNumber || !bankCode) {
      throw Errors.badRequest("accountNumber and bankCode are required");
    }

    const resolved = await resolveAccount(accountNumber, bankCode);
    return { data: { accountName: resolved.account_name } };
  });

  // GET /businesses/settlement-accounts
  app.get("/settlement-accounts", async (request) => {
    const owner = await getOwnerByUserId(request.user.id);
    const accounts = await getOwnerSettlementAccounts(owner.id);
    return { data: accounts };
  });

  // GET /businesses/:id
  app.get("/:id", async (request) => {
    const { id } = request.params as { id: string };
    const owner = await getOwnerByUserId(request.user.id);
    const business = await getBusinessById(id, owner.id);
    return { data: business };
  });

  // PUT /businesses/:id
  app.put("/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const data = validateBody(request.body, updateBusinessSchema, reply);
    if (!data) return;

    const owner = await getOwnerByUserId(request.user.id);
    const business = await updateBusiness(id, owner.id, data);
    return { data: business };
  });

  // POST /businesses/:id/payment-setup
  app.post("/:id/payment-setup", async (request, reply) => {
    const { id } = request.params as { id: string };
    const data = validateBody(request.body, paymentSetupSchema, reply);
    if (!data) return;

    const owner = await getOwnerByUserId(request.user.id);
    const business = await getBusinessById(id, owner.id);

    if (business.onboardingStep !== "identity_verified") {
      throw Errors.badRequest("Business is not ready for payment setup");
    }

    // Try to resolve account name from Paystack; fall back to user-provided name
    let accountName = data.businessName;
    try {
      const resolved = await resolveAccount(data.accountNumber, data.bankCode);
      accountName = resolved.account_name;
    } catch {
      // Resolve may fail in test mode (daily limit) or for invalid accounts.
      // Use the user-provided name as fallback.
    }

    // Always use the merchant's canonical business name for Paystack subaccounts.
    // The incoming payment-setup "businessName" field is used as account-holder
    // name for settlement details in our DB.
    const subaccount = await createSubaccount({
      business_name: business.businessName ?? data.businessName,
      settlement_bank: data.bankCode,
      account_number: data.accountNumber,
      percentage_charge: 0.05,
    });

    const updated = await setupBusinessPayment(id, owner.id, {
      paystackSubaccountCode: subaccount.subaccount_code,
      settlementBankCode: data.bankCode,
      settlementAccountNumber: data.accountNumber,
      settlementAccountName: accountName,
    });

    return { data: updated };
  });

  // PUT /businesses/:id/settings
  app.put("/:id/settings", async (request, reply) => {
    const { id } = request.params as { id: string };
    const data = validateBody(request.body, updateSettingsSchema, reply);
    if (!data) return;

    const owner = await getOwnerByUserId(request.user.id);
    const business = await getBusinessById(id, owner.id);

    if (!business.paystackSubaccountCode) {
      throw Errors.badRequest("Payment setup not completed");
    }

    const bankCode = data.bankCode ?? business.settlementBankCode;
    const accountNumber = data.accountNumber ?? business.settlementAccountNumber;

    if (!bankCode || !accountNumber) {
      throw Errors.badRequest("Bank code and account number are required");
    }

    // Try to resolve account name; fall back to existing name
    let accountName = business.settlementAccountName ?? "";
    try {
      const resolved = await resolveAccount(accountNumber, bankCode);
      accountName = resolved.account_name;
    } catch {
      // Resolve may fail in test mode (daily limit) or for invalid accounts.
    }

    await updatePaystackSubaccount(business.paystackSubaccountCode, {
      settlement_bank: bankCode,
      account_number: accountNumber,
    });

    const updated = await updateBusinessSettlement(id, owner.id, {
      settlementBankCode: bankCode,
      settlementAccountNumber: accountNumber,
      settlementAccountName: accountName,
    });

    return { data: updated };
  });

  // ─── Cashier management ─────────────────────────────────

  // GET /businesses/:id/cashiers
  app.get("/:id/cashiers", async (request) => {
    const { id } = request.params as { id: string };
    const owner = await getOwnerByUserId(request.user.id);
    await getBusinessById(id, owner.id); // ownership check
    const cashiers = await listCashiers(id, owner.id);
    return { data: cashiers };
  });

  // POST /businesses/:id/cashiers
  app.post("/:id/cashiers", async (request, reply) => {
    const { id } = request.params as { id: string };
    const data = validateBody(request.body, createCashierSchema, reply);
    if (!data) return;

    const owner = await getOwnerByUserId(request.user.id);
    const cashier = await createCashier(owner.id, id, data);
    return { data: cashier };
  });

  // PUT /businesses/:id/cashiers/:staffId
  app.put("/:id/cashiers/:staffId", async (request, reply) => {
    const { id, staffId } = request.params as { id: string; staffId: string };
    const data = validateBody(request.body, updateCashierSchema, reply);
    if (!data) return;

    const owner = await getOwnerByUserId(request.user.id);
    await getBusinessById(id, owner.id); // ownership check
    const cashier = await updateCashier(staffId, owner.id, id, data);
    return { data: cashier };
  });

  // DELETE /businesses/:id/cashiers/:staffId
  app.delete("/:id/cashiers/:staffId", async (request) => {
    const { id, staffId } = request.params as { id: string; staffId: string };
    const owner = await getOwnerByUserId(request.user.id);
    await getBusinessById(id, owner.id); // ownership check
    await deleteCashier(staffId, owner.id, id);
    return { data: { deleted: true } };
  });

  // PUT /businesses/:id/cashiers/:staffId/reset-password
  app.put("/:id/cashiers/:staffId/reset-password", async (request, reply) => {
    const { id, staffId } = request.params as { id: string; staffId: string };
    const data = validateBody(request.body, resetPasswordSchema, reply);
    if (!data) return;

    const owner = await getOwnerByUserId(request.user.id);
    await getBusinessById(id, owner.id); // ownership check
    await resetCashierPassword(staffId, owner.id, id, data.newPassword);
    return { data: { reset: true } };
  });

  // ─── Transactions (owner view) ──────────────────────────

  // POST /businesses/:id/transactions/charge
  app.post("/:id/transactions/charge", async (request, reply) => {
    const { id } = request.params as { id: string };
    const data = validateBody(request.body, chargeSchema, reply);
    if (!data) return;

    const owner = await getOwnerByUserId(request.user.id);
    const business = await getBusinessById(id, owner.id);

    if (!business.paystackSubaccountCode) {
      throw Errors.badRequest("Complete payment setup before accepting payments");
    }

    const amountPesewas = Math.round(data.amountGhs * 100);
    const reference = `sunpos_${crypto.randomUUID()}`;

    const [transaction] = await db
      .insert(transactions)
      .values({
        merchantId: business.id,
        staffId: null,
        paystackReference: reference,
        amountPesewas,
        currency: "GHS",
        provider: data.provider,
        customerPhone: data.customerPhone,
        customerName: data.customerName ?? null,
        status: "pending",
      })
      .returning();

    try {
      const chargeResult = await chargeMobileMoney({
        email: `${owner.id}@sunipos.app`,
        amount: amountPesewas,
        currency: "GHS",
        reference,
        mobile_money: {
          phone: data.customerPhone,
          provider: data.provider,
        },
        subaccount: business.paystackSubaccountCode,
      });

      const effectiveReference = chargeResult.reference || reference;
      request.log.debug(
        {
          transactionId: transaction!.id,
          localReference: reference,
          paystackReturnedReference: chargeResult.reference,
          effectiveReference,
        },
        "Charge reference reconciliation",
      );
      if (effectiveReference !== reference) {
        await db
          .update(transactions)
          .set({ paystackReference: effectiveReference })
          .where(eq(transactions.id, transaction!.id));
      }

      if (isTerminalChargeStatus(chargeResult.status)) {
        await db
          .update(transactions)
          .set({
            status: "failed",
            failureReason:
              chargeResult.display_text?.trim() ||
              `Charge ${chargeResult.status}`,
          })
          .where(eq(transactions.id, transaction!.id));
      }

      return {
        data: {
          transactionId: transaction!.id,
          reference: effectiveReference,
          status: chargeResult.status,
          displayText: chargeResult.display_text ?? "",
          requiresOtp: chargeResult.status === "send_otp",
        },
      };
    } catch (err) {
      // Mark transaction as failed since the charge API call itself failed
      await db
        .update(transactions)
        .set({
          status: "failed",
          failureReason: err instanceof Error ? err.message : "Charge initiation failed",
        })
        .where(eq(transactions.id, transaction!.id));
      throw err;
    }
  });

  // GET /businesses/:id/transactions
  app.get("/:id/transactions", async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = transactionQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid query parameters",
          details: query.error.flatten().fieldErrors,
        },
      });
    }

    const { page, limit, period, status, staffId, ownerOnly } = query.data;
    const owner = await getOwnerByUserId(request.user.id);
    await getBusinessById(id, owner.id); // ownership check
    await reconcileMerchantPendingTransactions(id);
    const dateFilter = getDateFilter(period);

    const conditions = [eq(transactions.merchantId, id)];
    if (dateFilter) {
      conditions.push(gte(transactions.createdAt, dateFilter));
    }
    if (status) {
      conditions.push(eq(transactions.status, status));
    }
    if (ownerOnly) {
      conditions.push(isNull(transactions.staffId));
    } else if (staffId) {
      conditions.push(eq(transactions.staffId, staffId));
    }

    const [items, totalResult] = await Promise.all([
      db
        .select()
        .from(transactions)
        .where(and(...conditions))
        .orderBy(desc(transactions.createdAt))
        .limit(limit)
        .offset((page - 1) * limit),
      db
        .select({ count: count() })
        .from(transactions)
        .where(and(...conditions)),
    ]);

    const total = totalResult[0]?.count ?? 0;

    return {
      data: items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  });

  // GET /businesses/:id/transactions/summary
  app.get("/:id/transactions/summary", async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = summaryQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid query parameters",
          details: query.error.flatten().fieldErrors,
        },
      });
    }

    const { period, staffId, ownerOnly } = query.data;
    const owner = await getOwnerByUserId(request.user.id);
    await getBusinessById(id, owner.id); // ownership check
    await reconcileMerchantPendingTransactions(id);

    const dateFilter = getDateFilter(period);

    const conditions = [eq(transactions.merchantId, id)];
    if (dateFilter) {
      conditions.push(gte(transactions.createdAt, dateFilter));
    }
    if (ownerOnly) {
      conditions.push(isNull(transactions.staffId));
    } else if (staffId) {
      conditions.push(eq(transactions.staffId, staffId));
    }

    const [result] = await db
      .select({
        totalCount: count(),
        successCount: sql<number>`count(*) filter (where ${transactions.status} = 'success')`.as("success_count"),
        pendingCount: sql<number>`count(*) filter (where ${transactions.status} = 'pending')`.as("pending_count"),
        failedCount: sql<number>`count(*) filter (where ${transactions.status} = 'failed')`.as("failed_count"),
        totalAmount: sql<string>`coalesce(sum(${transactions.amountPesewas}) filter (where ${transactions.status} = 'success'), 0)`.as("total_amount"),
        totalFees: sql<string>`coalesce(sum(${transactions.paystackFeesPesewas}) filter (where ${transactions.status} = 'success'), 0)`.as("total_fees"),
        totalSettlement: sql<string>`coalesce(sum(${transactions.merchantSettlementPesewas}) filter (where ${transactions.status} = 'success'), 0)`.as("total_settlement"),
      })
      .from(transactions)
      .where(and(...conditions));

    return {
      data: {
        period,
        transactionCount: result?.totalCount ?? 0,
        successCount: Number(result?.successCount ?? 0),
        pendingCount: Number(result?.pendingCount ?? 0),
        failedCount: Number(result?.failedCount ?? 0),
        totalAmountPesewas: Number(result?.totalAmount ?? 0),
        totalFeesPesewas: Number(result?.totalFees ?? 0),
        totalSettlementPesewas: Number(result?.totalSettlement ?? 0),
      },
    };
  });

  // GET /businesses/:id/transactions/:txnId
  app.get("/:id/transactions/:txnId", async (request) => {
    const { id, txnId } = request.params as { id: string; txnId: string };
    const owner = await getOwnerByUserId(request.user.id);
    await getBusinessById(id, owner.id); // ownership check
    await reconcileMerchantPendingTransactions(id, 10);

    const [transaction] = await db
      .select()
      .from(transactions)
      .where(
        and(eq(transactions.id, txnId), eq(transactions.merchantId, id)),
      );

    if (!transaction) {
      throw Errors.notFound("Transaction not found");
    }

    return { data: transaction };
  });

  // POST /businesses/:id/transactions/:txnId/verify
  // Client polls this for pending MoMo transactions (Paystack has no charge.failed webhook)
  app.post("/:id/transactions/:txnId/submit-otp", async (request, reply) => {
    const { id, txnId } = request.params as { id: string; txnId: string };
    const data = validateBody(request.body, submitOtpSchema, reply);
    if (!data) return;

    const owner = await getOwnerByUserId(request.user.id);
    await getBusinessById(id, owner.id);

    const [transaction] = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, txnId), eq(transactions.merchantId, id)));

    if (!transaction) {
      throw Errors.notFound("Transaction not found");
    }

    if (transaction.status !== "pending") {
      throw Errors.badRequest("Only pending transactions can accept OTP");
    }

    const otpResult = await submitChargeOtp({
      reference: transaction.paystackReference,
      otp: data.otp,
    });

    const effectiveReference = otpResult.reference || transaction.paystackReference;
    if (effectiveReference !== transaction.paystackReference) {
      await db
        .update(transactions)
        .set({ paystackReference: effectiveReference })
        .where(eq(transactions.id, transaction.id));
    }

    return {
      data: {
        transactionId: transaction.id,
        reference: effectiveReference,
        status: otpResult.status,
        displayText: otpResult.display_text ?? "",
        requiresOtp: otpResult.status === "send_otp",
      },
    };
  });

  app.post("/:id/transactions/:txnId/verify", async (request) => {
    const { id, txnId } = request.params as { id: string; txnId: string };
    const owner = await getOwnerByUserId(request.user.id);
    await getBusinessById(id, owner.id);

    const [transaction] = await db
      .select()
      .from(transactions)
      .where(
        and(eq(transactions.id, txnId), eq(transactions.merchantId, id)),
      );

    if (!transaction) {
      throw Errors.notFound("Transaction not found");
    }

    // Only verify pending transactions
    if (transaction.status !== "pending") {
      return { data: transaction };
    }

    // Check pending charge state with Paystack first
    let chargeState: Awaited<ReturnType<typeof checkPendingCharge>>;
    try {
      chargeState = await checkPendingCharge(transaction.paystackReference);
    } catch (err) {
      if (err instanceof AppError && err.code === "EXTERNAL_SERVICE_ERROR") {
        const details = err.details as { code?: string } | undefined;
        if (details?.code === "transaction_not_found") {
          const [updated] = await db
            .update(transactions)
            .set({
              status: "failed",
              failureReason: "Payment request was not found on the provider",
            })
            .where(
              and(
                eq(transactions.id, txnId),
                eq(transactions.status, "pending"),
              ),
            )
            .returning();
          return { data: updated ?? transaction };
        }
      }
      throw err;
    }

    if (chargeState.status === "success") {
      const paystackData = await verifyTransaction(transaction.paystackReference);
      const totalAmountPesewas = paystackData.amount;
      const paystackFeesPesewas = paystackData.fees ?? Math.round(totalAmountPesewas * 0.0195);
      const platformFeesPesewas = Math.round(totalAmountPesewas * 0.0005);
      const merchantSettlementPesewas =
        totalAmountPesewas - paystackFeesPesewas - platformFeesPesewas;

      const [updated] = await db
        .update(transactions)
        .set({
          status: "success",
          channel: paystackData.channel ?? paystackData.authorization?.channel,
          paystackFeesPesewas,
          platformFeesPesewas,
          merchantSettlementPesewas,
          customerEmail: paystackData.customer?.email,
          paidAt: paystackData.paid_at ? new Date(paystackData.paid_at) : new Date(),
        })
        .where(
          and(
            eq(transactions.id, txnId),
            eq(transactions.status, "pending"),
          ),
        )
        .returning();

      return { data: updated ?? transaction };
    }

    if (
      chargeState.status === "failed" ||
      chargeState.status === "abandoned" ||
      chargeState.status === "timeout"
    ) {
      const [updated] = await db
        .update(transactions)
        .set({
          status: "failed",
          failureReason:
            chargeState.gateway_response ??
            chargeState.display_text ??
            chargeState.message ??
            chargeState.status,
        })
        .where(
          and(
            eq(transactions.id, txnId),
            eq(transactions.status, "pending"),
          ),
        )
        .returning();

      return { data: updated ?? transaction };
    }

    // Still pending at Paystack — check if timed out (3 minutes)
    const ageMs = Date.now() - new Date(transaction.createdAt).getTime();
    if (ageMs > CHARGE_TIMEOUT_MS) {
      const [updated] = await db
        .update(transactions)
        .set({
          status: "failed",
          failureReason: "Payment request timed out",
        })
        .where(
          and(
            eq(transactions.id, txnId),
            eq(transactions.status, "pending"),
          ),
        )
        .returning();

      return { data: updated ?? transaction };
    }

    return { data: transaction };
  });
}
