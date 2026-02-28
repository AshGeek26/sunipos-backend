import type { FastifyInstance } from "fastify";
import { eq, and } from "drizzle-orm";
import { validateBody } from "../utils/validation.js";
import { cashierLoginSchema } from "../schemas/merchant.schema.js";
import { db } from "../config/database.js";
import { merchants, staff } from "../db/schema.js";
import { supabase } from "../config/supabase.js";
import { Errors } from "../utils/errors.js";

const GENERIC_LOGIN_ERROR = "Invalid business code, username, or password";

export async function authRoutes(app: FastifyInstance) {
  // POST /auth/cashier/login
  app.post("/cashier/login", async (request, reply) => {
    const data = validateBody(request.body, cashierLoginSchema, reply);
    if (!data) return;

    // Look up business by code — use generic error to prevent enumeration
    const [business] = await db
      .select()
      .from(merchants)
      .where(and(eq(merchants.businessCode, data.businessCode), eq(merchants.isActive, true)));

    if (!business) {
      throw Errors.unauthorized(GENERIC_LOGIN_ERROR);
    }

    // Verify the cashier exists and is active
    const [staffRow] = await db
      .select()
      .from(staff)
      .where(
        and(
          eq(staff.merchantId, business.id),
          eq(staff.username, data.username),
          eq(staff.isActive, true),
        ),
      );

    if (!staffRow) {
      throw Errors.unauthorized(GENERIC_LOGIN_ERROR);
    }

    const syntheticEmail = `${data.username}@${business.id}.pos.internal`;

    const { data: session, error } = await supabase.auth.signInWithPassword({
      email: syntheticEmail,
      password: data.password,
    });

    if (error || !session.session) {
      throw Errors.unauthorized(GENERIC_LOGIN_ERROR);
    }

    return {
      data: {
        accessToken: session.session.access_token,
        refreshToken: session.session.refresh_token,
        expiresIn: session.session.expires_in,
        user: {
          id: session.user.id,
          role: "cashier",
          businessId: business.id,
          businessName: business.businessName,
          businessCode: business.businessCode,
        },
      },
    };
  });
}
