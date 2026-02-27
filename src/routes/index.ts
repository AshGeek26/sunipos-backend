import type { FastifyInstance } from "fastify";
import { merchantRoutes } from "./merchant.routes.js";
import { transactionRoutes } from "./transaction.routes.js";
import { webhookRoutes } from "./webhook.routes.js";

export async function registerRoutes(app: FastifyInstance) {
  await app.register(merchantRoutes, { prefix: "/merchants" });
  await app.register(transactionRoutes, { prefix: "/transactions" });
  await app.register(webhookRoutes, { prefix: "/webhooks" });
}
