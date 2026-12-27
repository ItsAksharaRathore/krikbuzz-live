import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || 'krikbuzz-dev-secret-change-in-production-32chars',
  dbPath: process.env.DB_PATH
    ? process.env.DB_PATH.trim() === ':memory:'
      ? ':memory:'
      : path.resolve(process.env.DB_PATH)
    : path.resolve(__dirname, '../data/krikbuzz.db'),
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || 'admin123',
  adminName: process.env.ADMIN_NAME || 'Match Referee',
  simulatorEnabled: (process.env.SIMULATOR_ENABLED ?? 'true').toLowerCase() !== 'false',
  ballIntervalMs: Math.max(500, Number(process.env.BALL_INTERVAL_MS || 2500)),
  demoMaxOvers: Math.max(2, Math.min(20, Number(process.env.DEMO_MAX_OVERS || 6))),
  redisUrl: process.env.REDIS_URL?.trim() || '',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
  groqApiKey: process.env.GROQ_API_KEY?.trim() || '',
  groqModel: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
  openrouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || '',
  openrouterModel: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.1-8b-instruct:free',
  instanceId: process.env.INSTANCE_ID || `krikbuzz-${process.pid}`,
};
