import type { FastifyInstance } from "fastify";
import { and, eq, gte, desc, count, sum } from "drizzle-orm";
import { authenticate } from "../plugins/auth.js";
import { requireCashier } from "../plugins/guards.js";
import { validateBody } from "../utils/validation.js";
import { Errors } from "../utils/errors.js";
import { chargeSchema, transactionQuerySchema, summaryQuerySchema } from "../schemas/transaction.schema.js";
import { getStaffByUserId } from "../services/staff.service.js";
import { chargeMobileMoney, verifyTransaction } from "../services/paystack.service.js";
import { db } from "../config/database.js";
import { transactions } from "../db/schema.js";
import { getDateFilter } from "../utils/date.js";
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
        status: "pending",
      })
      .returning();

    try {
      const chargeResult = await chargeMobileMoney({
        email: `${staff.id}@sunipos.app`,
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

    const { page, limit, status } = query.data;
    const { staff } = await getStaffByUserId(request.user.id);

    const conditions = [eq(transactions.staffId, staff.id)];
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

    const dateFilter = getDateFilter(period);

    const conditions = [
      eq(transactions.staffId, staff.id),
      eq(transactions.status, "success"),
    ];
    if (dateFilter) {
      conditions.push(gte(transactions.createdAt, dateFilter));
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

  // POST /cashier/transactions/:txnId/verify
  // Client polls this for pending MoMo transactions (Paystack has no charge.failed webhook)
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
          and(eq(transactions.id, txnId), eq(transactions.status, "pending")),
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
          and(eq(transactions.id, txnId), eq(transactions.status, "pending")),
        )
        .returning();

      return { data: updated ?? transaction };
    }

    return { data: transaction };
  });
}
