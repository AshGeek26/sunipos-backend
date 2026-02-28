import type { FastifyReply, FastifyRequest } from "fastify";
import jwt, { JsonWebTokenError } from "jsonwebtoken";
import { env } from "../config/env.js";
import { Errors } from "../utils/errors.js";

interface JwtPayload {
  sub: string;
  email?: string;
  role?: string;
  app_metadata?: {
    role?: "owner" | "cashier";
    owner_id?: string;
    business_id?: string;
  };
}

export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const authHeader = request.headers.authorization;

  if (!authHeader?.startsWith("Bearer ")) {
    throw Errors.unauthorized("Missing or invalid authorization header");
  }

  const token = authHeader.slice(7);

  let decoded: JwtPayload;
  try {
    decoded = jwt.verify(token, env.SUPABASE_JWT_SECRET) as JwtPayload;
  } catch (err) {
    if (err instanceof JsonWebTokenError) {
      throw Errors.unauthorized("Invalid or expired token");
    }
    throw err;
  }

  const appMeta = decoded.app_metadata;
  const appRole = appMeta?.role;

  if (appRole !== "owner" && appRole !== "cashier") {
    throw Errors.unauthorized("No valid role assigned to this account");
  }

  const user: typeof request.user = {
    id: decoded.sub,
    email: decoded.email ?? "",
    role: decoded.role ?? "authenticated",
    appRole,
  };
  if (appMeta?.owner_id) user.ownerId = appMeta.owner_id;
  if (appMeta?.business_id) user.businessId = appMeta.business_id;
  request.user = user;
}
