import type { FastifyInstance } from "fastify";
import { and, eq, gte, desc, count, sum, sql } from "drizzle-orm";
import { authenticate } from "../plugins/auth.js";
import { requireCashier } from "../plugins/guards.js";
import { validateBody } from "../utils/validation.js";
import { AppError, Errors } from "../utils/errors.js";
import { chargeSchema, submitOtpSchema, transactionQuerySchema, summaryQuerySchema } from "../schemas/transaction.schema.js";
import { getStaffByUserId } from "../services/staff.service.js";
import { chargeMobileMoney, submitChargeOtp, verifyTransaction, resolveAccount, isTerminalChargeStatus, checkPendingCharge } from "../services/paystack.service.js";
import { reconcileStaffPendingTransactions } from "../services/transaction-reconcile.service.js";
import { db } from "../config/database.js";
import { transactions } from "../db/schema.js";
import { getDateFilter } from "../utils/date.js";
import { CHARGE_TIMEOUT_MS } from "../config/charge.js";
import crypto from "node:crypto";

export async function cashierRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireCashier);

  // GET /cashier/me
  app.get("/me", async (request) => {
    const { staff, business } = await getStaffByUserId(request.user.id);
    return {
      data: {
        staff,
        business: {
          id: business.id,
          businessName: business.businessName,
          businessCode: business.businessCode,
          businessCategory: business.businessCategory,
        },
      },
    };
  });

  // GET /cashier/resolve-account?accountNumber=X&bankCode=Y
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

  // POST /cashier/transactions/charge
  app.post("/transactions/charge", async (request, reply) => {
    const data = validateBody(request.body, chargeSchema, reply);
    if (!data) return;

    const { staff, business } = await getStaffByUserId(request.user.id);

    if (!business.paystackSubaccountCode) {
      throw Errors.badRequest("Business payment setup not completed");
    }

    const amountPesewas = Math.round(data.amountGhs * 100);
    const reference = `sunpos_${crypto.randomUUID()}`;

    const [transaction] = await db
      .insert(transactions)
      .values({
        merchantId: business.id,
        staffId: staff.id,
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
        email: `${staff.id}@sunipos.app`,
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

  // GET /cashier/transactions
  app.get("/transactions", async (request, reply) => {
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

    const { page, limit, period, status } = query.data;
    const { staff } = await getStaffByUserId(request.user.id);
    await reconcileStaffPendingTransactions(staff.id);
    const dateFilter = getDateFilter(period);

    const conditions = [eq(transactions.staffId, staff.id)];
    if (dateFilter) {
      conditions.push(gte(transactions.createdAt, dateFilter));
    }
    if (status) {
      conditions.push(eq(transactions.status, status));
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

  // GET /cashier/transactions/summary
  app.get("/transactions/summary", async (request, reply) => {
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

    const { period } = query.data;
    const { staff } = await getStaffByUserId(request.user.id);
    await reconcileStaffPendingTransactions(staff.id);

    const dateFilter = getDateFilter(period);

    const conditions = [eq(transactions.staffId, staff.id)];
    if (dateFilter) {
      conditions.push(gte(transactions.createdAt, dateFilter));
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

  // POST /cashier/transactions/:txnId/verify
  // Client polls this for pending MoMo transactions (Paystack has no charge.failed webhook)
  app.post("/transactions/:txnId/submit-otp", async (request, reply) => {
    const { txnId } = request.params as { txnId: string };
    const data = validateBody(request.body, submitOtpSchema, reply);
    if (!data) return;

    const { staff } = await getStaffByUserId(request.user.id);
    const [transaction] = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, txnId), eq(transactions.staffId, staff.id)));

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

  app.post("/transactions/:txnId/verify", async (request) => {
    const { txnId } = request.params as { txnId: string };
    const { staff } = await getStaffByUserId(request.user.id);

    const [transaction] = await db
      .select()
      .from(transactions)
      .where(
        and(eq(transactions.id, txnId), eq(transactions.staffId, staff.id)),
      );

    if (!transaction) {
      throw Errors.notFound("Transaction not found");
    }

    if (transaction.status !== "pending") {
      return { data: transaction };
    }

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
              and(eq(transactions.id, txnId), eq(transactions.status, "pending")),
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
          and(eq(transactions.id, txnId), eq(transactions.status, "pending")),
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
          and(eq(transactions.id, txnId), eq(transactions.status, "pending")),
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
