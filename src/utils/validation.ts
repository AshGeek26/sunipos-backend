import type { FastifyReply } from "fastify";
import type { ZodType } from "zod";

export function validateBody<T>(
  body: unknown,
  schema: ZodType<T>,
  reply: FastifyReply,
): T | null {
  const result = schema.safeParse(body);

  if (!result.success) {
    void reply.status(400).send({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request body",
        details: result.error.flatten().fieldErrors,
      },
    });
    return null;
  }

  return result.data;
}
