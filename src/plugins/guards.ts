import type { FastifyReply, FastifyRequest } from "fastify";
import { Errors } from "../utils/errors.js";

export async function requireOwner(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (request.user.appRole !== "owner") {
    throw Errors.forbidden("This action requires an owner account");
  }
}

export async function requireCashier(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (request.user.appRole !== "cashier") {
    throw Errors.forbidden("This action requires a cashier account");
  }

  if (!request.user.businessId) {
    throw Errors.forbidden("Cashier is not assigned to a business");
  }
}
