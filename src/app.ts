import Fastify, { type FastifyError } from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { env } from "./config/env.js";
import { AppError } from "./utils/errors.js";
import { registerRoutes } from "./routes/index.js";

export async function buildApp() {
  const app = Fastify({
    logger: { level: env.LOG_LEVEL },
    bodyLimit: 10 * 1024 * 1024, // 10MB
  });

  // Capture raw body for webhook signature verification
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    (req, body, done) => {
      (req as unknown as { rawBody: Buffer }).rawBody = body as Buffer;
      try {
        const text = (body as Buffer).toString();
        const json: unknown = text ? JSON.parse(text) : {};
        done(null, json);
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  await app.register(cors, {
    origin: true,
    credentials: true,
  });

  await app.register(rateLimit, {
    max: 100,
    timeWindow: "1 minute",
    allowList: [],
  });

  // Root
  app.get("/", async () => ({
    name: "SuniPOS API",
    version: "1.0.0",
    health: "/health",
    api: "/api/v1",
  }));

  // Health check
  app.get("/health", async () => ({
    status: "ok",
    timestamp: new Date().toISOString(),
  }));

  // Register API routes
  await app.register(registerRoutes, { prefix: "/api/v1" });

  // Global error handler
  app.setErrorHandler((error: FastifyError | AppError, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send(error.toResponse());
    }

    // Rate limit error
    if ("statusCode" in error && error.statusCode === 429) {
      return reply.status(429).send({
        error: {
          code: "RATE_LIMIT",
          message: "Too many requests, please try again later",
        },
      });
    }

    // Validation error from Fastify
    if ("validation" in error && error.validation) {
      return reply.status(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: error.message,
        },
      });
    }

    request.log.error(error);
    return reply.status(500).send({
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred",
      },
    });
  });

  return app;
}
