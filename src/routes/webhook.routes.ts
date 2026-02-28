import type { FastifyInstance } from "fastify";
import crypto from "node:crypto";
import { eq, and } from "drizzle-orm";
import { env } from "../config/env.js";
import { db } from "../config/database.js";
import { transactions } from "../db/schema.js";
import type { PaystackTransactionData } from "../services/paystack.service.js";

export async function webhookRoutes(app: FastifyInstance) {
  // Disable rate limiting for webhooks
  app.post(
    "/paystack",
    { config: { rateLimit: false } },
    async (request, reply) => {
      const signature = request.headers["x-paystack-signature"] as
        | string
        | undefined;

      if (!signature) {
        return reply.status(401).send({ error: "Missing signature" });
      }

      // Verify HMAC SHA-512 signature
      const rawBody = request.rawBody;
      if (!rawBody) {
        return reply.status(400).send({ error: "Missing request body" });
      }

      const expectedSignature = crypto
        .createHmac("sha512", env.PAYSTACK_SECRET_KEY)
        .update(rawBody)
        .digest("hex");

      const signatureBuffer = Buffer.from(signature, "hex");
      const expectedBuffer = Buffer.from(expectedSignature, "hex");

      if (
        signatureBuffer.length !== expectedBuffer.length ||
        !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
      ) {
        return reply.status(401).send({ error: "Invalid signature" });
      }

      // Respond 200 immediately
      void reply.status(200).send({ received: true });

      // Process asynchronously
      const body = request.body as {
        event: string;
        data: PaystackTransactionData;
      };

      if (body.event === "charge.success") {
        processChargeSuccess(body.data).catch((err) => {
          request.log.error(err, "Failed to process charge.success webhook");
        });
      }
    },
  );
}

async function processChargeSuccess(
  data: PaystackTransactionData,
): Promise<void> {
  const reference = data.reference;
  if (!reference) return;

  // Idempotency: only update pending transactions
  const [existing] = await db
    .select({ status: transactions.status })
    .from(transactions)
    .where(eq(transactions.paystackReference, reference));

  if (!existing || existing.status !== "pending") return;

  // Calculate fee breakdown
  // Paystack takes 1.95% of total, platform takes 0.05% (via subaccount percentage_charge)
  const totalAmountPesewas = data.amount;
  const paystackFeesPesewas = data.fees ?? Math.round(totalAmountPesewas * 0.0195);
  const platformFeesPesewas = Math.round(totalAmountPesewas * 0.0005);
  const merchantSettlementPesewas =
    totalAmountPesewas - paystackFeesPesewas - platformFeesPesewas;

  await db
    .update(transactions)
    .set({
      status: "success",
      channel: data.channel ?? data.authorization?.channel,
      paystackFeesPesewas,
      platformFeesPesewas,
      merchantSettlementPesewas,
      customerEmail: data.customer?.email,
      paidAt: data.paid_at ? new Date(data.paid_at) : new Date(),
    })
    .where(
      and(
        eq(transactions.paystackReference, reference),
        eq(transactions.status, "pending"),
      ),
    );
}
