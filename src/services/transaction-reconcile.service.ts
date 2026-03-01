import { and, desc, eq, lte } from "drizzle-orm";
import { db } from "../config/database.js";
import { CHARGE_TIMEOUT_MS } from "../config/charge.js";
import { transactions } from "../db/schema.js";
import { AppError } from "../utils/errors.js";
import { verifyTransaction } from "./paystack.service.js";

async function reconcilePendingTransaction(txnId: string) {
  const [transaction] = await db
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, txnId), eq(transactions.status, "pending")));

  if (!transaction) return;

  let paystackData: Awaited<ReturnType<typeof verifyTransaction>>;
  try {
    paystackData = await verifyTransaction(transaction.paystackReference);
  } catch (err) {
    if (err instanceof AppError && err.code === "EXTERNAL_SERVICE_ERROR") {
      const details = err.details as { code?: string } | undefined;
      if (details?.code === "transaction_not_found") {
        await db
          .update(transactions)
          .set({
            status: "failed",
            failureReason: "Transaction reference not found on Paystack",
          })
          .where(and(eq(transactions.id, txnId), eq(transactions.status, "pending")));
        return;
      }
    }
    throw err;
  }

  if (paystackData.status === "success") {
    const totalAmountPesewas = paystackData.amount;
    const paystackFeesPesewas = paystackData.fees ?? Math.round(totalAmountPesewas * 0.0195);
    const platformFeesPesewas = Math.round(totalAmountPesewas * 0.0005);
    const merchantSettlementPesewas =
      totalAmountPesewas - paystackFeesPesewas - platformFeesPesewas;

    await db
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
      .where(and(eq(transactions.id, txnId), eq(transactions.status, "pending")));
    return;
  }

  if (
    paystackData.status === "failed" ||
    paystackData.status === "abandoned" ||
    paystackData.status === "timeout"
  ) {
    await db
      .update(transactions)
      .set({
        status: "failed",
        failureReason: paystackData.gateway_response ?? paystackData.status,
      })
      .where(and(eq(transactions.id, txnId), eq(transactions.status, "pending")));
    return;
  }

  const ageMs = Date.now() - new Date(transaction.createdAt).getTime();
  if (ageMs > CHARGE_TIMEOUT_MS) {
    await db
      .update(transactions)
      .set({
        status: "failed",
        failureReason: "Payment request timed out",
      })
      .where(and(eq(transactions.id, txnId), eq(transactions.status, "pending")));
  }
}

export async function reconcileMerchantPendingTransactions(
  merchantId: string,
  maxToCheck = 5,
) {
  const safetyCutoff = new Date(Date.now() - 15_000);
  const pending = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      and(
        eq(transactions.merchantId, merchantId),
        eq(transactions.status, "pending"),
        lte(transactions.createdAt, safetyCutoff),
      ),
    )
    .orderBy(desc(transactions.createdAt))
    .limit(maxToCheck);

  await Promise.allSettled(pending.map((p) => reconcilePendingTransaction(p.id)));
}

export async function reconcileStaffPendingTransactions(
  staffId: string,
  maxToCheck = 5,
) {
  const safetyCutoff = new Date(Date.now() - 15_000);
  const pending = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      and(
        eq(transactions.staffId, staffId),
        eq(transactions.status, "pending"),
        lte(transactions.createdAt, safetyCutoff),
      ),
    )
    .orderBy(desc(transactions.createdAt))
    .limit(maxToCheck);

  await Promise.allSettled(pending.map((p) => reconcilePendingTransaction(p.id)));
}

