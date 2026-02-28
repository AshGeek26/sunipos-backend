import type { FastifyInstance } from "fastify";
import { authenticate } from "../plugins/auth.js";
import { requireOwner } from "../plugins/guards.js";
import { validateBody } from "../utils/validation.js";
import { Errors } from "../utils/errors.js";
import {
  updateOwnerProfileSchema,
  verifyIdentitySchema,
} from "../schemas/merchant.schema.js";
import {
  getOwnerByUserId,
  updateOwnerProfile,
  updateOwnerKyc,
} from "../services/owner.service.js";
import { submitEnhancedKyc } from "../services/smile-id.service.js";

export async function ownerRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireOwner);

  // GET /owner/me
  app.get("/me", async (request) => {
    const owner = await getOwnerByUserId(request.user.id);
    return { data: owner };
  });

  // PUT /owner/me
  app.put("/me", async (request, reply) => {
    const data = validateBody(request.body, updateOwnerProfileSchema, reply);
    if (!data) return;

    const owner = await updateOwnerProfile(request.user.id, data);
    return { data: owner };
  });

  // POST /owner/verify-identity
  app.post("/verify-identity", async (request, reply) => {
    const data = validateBody(request.body, verifyIdentitySchema, reply);
    if (!data) return;

    const owner = await getOwnerByUserId(request.user.id);

    if (!owner.fullName || !owner.phone) {
      throw Errors.badRequest("Complete your profile before identity verification");
    }

    if (owner.identityVerified) {
      throw Errors.conflict("Identity already verified");
    }

    const result = await submitEnhancedKyc({
      userId: request.user.id,
      ghanaCardNumber: data.ghanaCardNumber,
      firstName: data.firstName,
      lastName: data.lastName,
      dob: data.dob,
    });

    const verified = result.Actions?.Verify_ID_Number === "Verified";

    const updated = await updateOwnerKyc(request.user.id, {
      ghanaCardNumber: data.ghanaCardNumber,
      smileIdJobId: result.PartnerParams.job_id,
      identityVerified: verified,
      verifiedAt: verified ? new Date() : null,
    });

    return {
      data: {
        verified,
        resultCode: result.ResultCode,
        resultText: result.ResultText,
        owner: updated,
      },
    };
  });
}
