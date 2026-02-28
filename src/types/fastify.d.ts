import "fastify";

declare module "fastify" {
  interface FastifyRequest {
    user: {
      id: string;
      email: string;
      role: string;
      appRole: "owner" | "cashier";
      ownerId?: string;
      businessId?: string;
    };
    rawBody?: Buffer;
  }
}
