import type { FastifyInstance } from "fastify";
import { authRoutes } from "./auth.routes.js";
import { ownerRoutes } from "./owner.routes.js";
import { businessRoutes } from "./business.routes.js";
import { cashierRoutes } from "./cashier.routes.js";
import { webhookRoutes } from "./webhook.routes.js";

export async function registerRoutes(app: FastifyInstance) {
  await app.register(authRoutes, { prefix: "/auth" });
  await app.register(ownerRoutes, { prefix: "/owner" });
  await app.register(businessRoutes, { prefix: "/businesses" });
  await app.register(cashierRoutes, { prefix: "/cashier" });
  await app.register(webhookRoutes, { prefix: "/webhooks" });
}
