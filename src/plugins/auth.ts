import type { FastifyReply, FastifyRequest } from "fastify";
import * as jose from "jose";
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

const JWKS = jose.createRemoteJWKSet(
  new URL(`${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`),
);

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
    const { payload } = await jose.jwtVerify(token, JWKS, {
      issuer: `${env.SUPABASE_URL}/auth/v1`,
    });
    decoded = payload as unknown as JwtPayload;
  } catch (err) {
    if (
      err instanceof jose.errors.JWSSignatureVerificationFailed ||
      err instanceof jose.errors.JWTExpired ||
      err instanceof jose.errors.JWTClaimValidationFailed ||
      err instanceof jose.errors.JWKSNoMatchingKey
    ) {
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
