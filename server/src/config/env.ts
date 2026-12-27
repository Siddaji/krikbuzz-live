import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32).default("development-only-secret-change-me-now"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default("gemini-flash-lite-latest"),
  CRICKETDATA_API_KEY: z.string().optional(),
  CRICKETDATA_BASE_URL: z.string().default("https://api.cricapi.com/v1"),
  CRICKETDATA_LIVE_MATCH_ID: z.string().optional(),
  CRICKETDATA_CACHE_TTL_MS: z.coerce.number().int().min(5000).default(60000),
  CRICKETDATA_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10000),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(3000).default(3000),
});

export const env = envSchema.parse(process.env);
