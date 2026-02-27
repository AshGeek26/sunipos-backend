import type { FastifyReply, FastifyRequest } from "fastify";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { Errors } from "../utils/errors.js";

interface JwtPayload {
  sub: string;
  email?: string;
  role?: string;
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

  try {
    const decoded = jwt.verify(token, env.SUPABASE_JWT_SECRET) as JwtPayload;

    request.user = {
      id: decoded.sub,
      email: decoded.email ?? "",
      role: decoded.role ?? "authenticated",
    };
  } catch {
    throw Errors.unauthorized("Invalid or expired token");
  }
}
