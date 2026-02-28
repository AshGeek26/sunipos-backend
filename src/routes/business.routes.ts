import type { FastifyInstance } from "fastify";
import { and, eq, gte, desc, count, sum } from "drizzle-orm";
import { authenticate } from "../plugins/auth.js";
import { requireOwner } from "../plugins/guards.js";
import { validateBody } from "../utils/validation.js";
import { Errors } from "../utils/errors.js";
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
  verifyTransaction,
} from "../services/paystack.service.js";
import { db } from "../config/database.js";
import { transactions } from "../db/schema.js";
import { getDateFilter } from "../utils/date.js";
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

    const resolved = await resolveAccount(data.accountNumber, data.bankCode);

    const subaccount = await createSubaccount({
      business_name: data.businessName,
      settlement_bank: data.bankCode,
      account_number: data.accountNumber,
      percentage_charge: 0.05,
    });

    const updated = await setupBusinessPayment(id, owner.id, {
      paystackSubaccountCode: subaccount.subaccount_code,
      settlementBankCode: data.bankCode,
      settlementAccountNumber: data.accountNumber,
      settlementAccountName: resolved.account_name,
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

    const resolved = await resolveAccount(accountNumber, bankCode);

    await updatePaystackSubaccount(business.paystackSubaccountCode, {
      settlement_bank: bankCode,
      account_number: accountNumber,
    });

    const updated = await updateBusinessSettlement(id, owner.id, {
      settlementBankCode: bankCode,
      settlementAccountNumber: accountNumber,
      settlementAccountName: resolved.account_name,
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
        status: "pending",
      })
      .returning();

    try {
      const chargeResult = await chargeMobileMoney({
        email: owner.email ?? `${owner.id}@sunipos.app`,
        amount: amountPesewas,
        currency: "GHS",
        mobile_money: {
          phone: data.customerPhone,
          provider: data.provider,
        },
        subaccount: business.paystackSubaccountCode,
      });

      return {
        data: {
          transactionId: transaction!.id,
          reference,
          status: chargeResult.status,
          displayText: chargeResult.display_text,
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

    const { page, limit, status, staffId } = query.data;
    const owner = await getOwnerByUserId(request.user.id);
    await getBusinessById(id, owner.id); // ownership check

    const conditions = [eq(transactions.merchantId, id)];
    if (status) {
      conditions.push(eq(transactions.status, status));
    }
    if (staffId) {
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

    const { period, staffId } = query.data;
    const owner = await getOwnerByUserId(request.user.id);
    await getBusinessById(id, owner.id); // ownership check

    const dateFilter = getDateFilter(period);

    const conditions = [
      eq(transactions.merchantId, id),
      eq(transactions.status, "success"),
    ];
    if (dateFilter) {
      conditions.push(gte(transactions.createdAt, dateFilter));
    }
    if (staffId) {
      conditions.push(eq(transactions.staffId, staffId));
    }

    const [result] = await db
      .select({
        totalAmount: sum(transactions.amountPesewas),
        totalCount: count(),
        totalFees: sum(transactions.paystackFeesPesewas),
        totalSettlement: sum(transactions.merchantSettlementPesewas),
      })
      .from(transactions)
      .where(and(...conditions));

    return {
      data: {
        period,
        totalAmountPesewas: Number(result?.totalAmount ?? 0),
        transactionCount: result?.totalCount ?? 0,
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

    // Verify with Paystack
    const paystackData = await verifyTransaction(transaction.paystackReference);

    if (paystackData.status === "success") {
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

    if (paystackData.status === "failed" || paystackData.status === "abandoned" || paystackData.status === "timeout") {
      const [updated] = await db
        .update(transactions)
        .set({
          status: "failed",
          failureReason: paystackData.gateway_response ?? paystackData.status,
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

    // Still pending at Paystack
    return { data: transaction };
  });
}
