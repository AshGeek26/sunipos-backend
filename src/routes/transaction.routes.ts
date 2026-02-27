import type { FastifyInstance } from "fastify";
import { and, eq, gte, sql, desc, count, sum } from "drizzle-orm";
import { authenticate } from "../plugins/auth.js";
import { validateBody } from "../utils/validation.js";
import { Errors } from "../utils/errors.js";
import {
  chargeSchema,
  transactionQuerySchema,
  summaryQuerySchema,
} from "../schemas/transaction.schema.js";
import { db } from "../config/database.js";
import { merchants, transactions } from "../db/schema.js";
import { chargeMobileMoney } from "../services/paystack.service.js";
import { getMerchantByUserId } from "../services/merchant.service.js";
import crypto from "node:crypto";

export async function transactionRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);

  // POST /transactions/charge
  app.post("/charge", async (request, reply) => {
    const data = validateBody(request.body, chargeSchema, reply);
    if (!data) return;

    const merchant = await getMerchantByUserId(request.user.id);

    if (!merchant.paystackSubaccountCode) {
      throw Errors.badRequest(
        "Complete payment setup before accepting payments",
      );
    }

    const amountPesewas = Math.round(data.amountGhs * 100);
    const reference = `sunpos_${crypto.randomUUID()}`;

    // Create pending transaction
    const [transaction] = await db
      .insert(transactions)
      .values({
        merchantId: merchant.id,
        paystackReference: reference,
        amountPesewas,
        currency: "GHS",
        provider: data.provider,
        customerPhone: data.customerPhone,
        status: "pending",
      })
      .returning();

    // Charge via Paystack
    const chargeResult = await chargeMobileMoney({
      email: merchant.email ?? `${merchant.id}@sunipos.app`,
      amount: amountPesewas,
      currency: "GHS",
      mobile_money: {
        phone: data.customerPhone,
        provider: data.provider,
      },
      subaccount: merchant.paystackSubaccountCode,
    });

    return {
      data: {
        transactionId: transaction!.id,
        reference,
        status: chargeResult.status,
        displayText: chargeResult.display_text,
      },
    };
  });

  // GET /transactions
  app.get("/", async (request, reply) => {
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
    const merchant = await getMerchantByUserId(request.user.id);

    const conditions = [eq(transactions.merchantId, merchant.id)];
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

  // GET /transactions/summary
  app.get("/summary", async (request, reply) => {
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
    const merchant = await getMerchantByUserId(request.user.id);

    let dateFilter: Date | null = null;
    const now = new Date();

    if (period === "today") {
      dateFilter = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    } else if (period === "week") {
      dateFilter = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    } else if (period === "month") {
      dateFilter = new Date(now.getFullYear(), now.getMonth(), 1);
    }

    const conditions = [
      eq(transactions.merchantId, merchant.id),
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

  // GET /transactions/:id
  app.get("/:id", async (request) => {
    const { id } = request.params as { id: string };
    const merchant = await getMerchantByUserId(request.user.id);

    const [transaction] = await db
      .select()
      .from(transactions)
      .where(
        and(eq(transactions.id, id), eq(transactions.merchantId, merchant.id)),
      );

    if (!transaction) {
      throw Errors.notFound("Transaction not found");
    }

    return { data: transaction };
  });
}
