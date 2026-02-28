export class AppError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }

  toResponse() {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details != null ? { details: this.details } : {}),
      },
    };
  }
}

export const Errors = {
  notFound: (message = "Resource not found") =>
    new AppError("NOT_FOUND", 404, message),

  unauthorized: (message = "Unauthorized") =>
    new AppError("UNAUTHORIZED", 401, message),

  forbidden: (message = "Forbidden") =>
    new AppError("FORBIDDEN", 403, message),

  badRequest: (message: string, details?: unknown) =>
    new AppError("BAD_REQUEST", 400, message, details),

  conflict: (message: string) =>
    new AppError("CONFLICT", 409, message),

  externalService: (service: string, message: string, details?: unknown) =>
    new AppError("EXTERNAL_SERVICE_ERROR", 502, `${service}: ${message}`, details),
};
