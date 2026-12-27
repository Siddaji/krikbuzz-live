import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "./app.js";
import { errorHandler } from "./middleware/errors.js";
import type { Request, Response } from "express";

describe("GET /api/health", () => {
  it("returns a healthy response", async () => {
    const response = await request(app).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ok");
  });
});

describe("API error handling", () => {
  it("returns 404 for unknown API routes", async () => {
    const response = await request(app).get("/api/does-not-exist");
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "Route not found" });
  });

  it("returns 400 for malformed JSON payloads", async () => {
    const response = await request(app)
      .post("/api/auth/login")
      .set("content-type", "application/json")
      .send("{invalid-json");
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "Invalid JSON payload" });
  });

  it("never exposes internal error messages or stack traces", () => {
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      errorHandler(
        new Error("secret database connection string leaked"),
        {} as Request,
        { status, json } as unknown as Response,
        vi.fn(),
      );
      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith({ error: "Internal server error" });
    } finally {
      process.env.NODE_ENV = originalEnv;
      consoleSpy.mockRestore();
    }
  });
});
