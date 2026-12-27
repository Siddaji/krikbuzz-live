import type { NextFunction, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (error instanceof ZodError) {
    return res.status(400).json({ error: "Validation failed", details: error.flatten() });
  }
  if (error instanceof HttpError) {
    return res.status(error.status).json({ error: error.message });
  }
  if (error instanceof SyntaxError && "status" in error && error.status === 400 && "body" in error) {
    return res.status(400).json({ error: "Invalid JSON payload" });
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2025") {
      return res.status(404).json({ error: "Resource not found" });
    }
    if (error.code === "P2002") {
      return res.status(409).json({ error: "Resource already exists" });
    }
    if (error.code === "P2028") {
      return res.status(503).json({ error: "Service temporarily busy. Please try again." });
    }
  }
  if (process.env.NODE_ENV === "production") {
    console.error("Unhandled server error:", error instanceof Error ? error.name : "UnknownError");
  } else {
    console.error(error);
  }
  return res.status(500).json({ error: "Internal server error" });
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
