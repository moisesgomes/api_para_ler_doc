import dotenv from "dotenv";

dotenv.config();

const intFromEnv = (key, fallback) => {
  const raw = process.env[key];
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
};

const floatFromEnv = (key, fallback) => {
  const raw = process.env[key];
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseFloat(raw);
  return Number.isNaN(parsed) ? fallback : parsed;
};

export const config = {
  appName: process.env.APP_NAME || "DeepDoc OCR API",
  appVersion: process.env.APP_VERSION || "0.5.0",
  port: intFromEnv("PORT", 8000),
  maxFileSizeMb: intFromEnv("MAX_FILE_SIZE_MB", 20),
  ollamaBaseUrl: (process.env.OLLAMA_BASE_URL || "http://localhost:11434").replace(/\/$/, ""),
  ollamaModel: process.env.OLLAMA_MODEL || "deepseek-r1:1.5b",
  ollamaTimeoutMs: floatFromEnv("OLLAMA_TIMEOUT_MS", 120000),
  ocrLangs: process.env.OCR_LANGS || "por+eng"
};
