import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url))
    }
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["./tests/globalSetup.ts"],
    setupFiles: ["./tests/setup.ts"],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: "file:./test.db",
      SARVAM_API_KEY: "",
      SARVAM_BASE_URL: "https://api.sarvam.ai",
      SARVAM_LLM_MODEL: "sarvam-105b",
      SARVAM_PRISM_MODEL: "sarvam-prism",
      SARVAM_SPEECH_MODEL: "saaras:v4",
      SARVAM_TTS_MODEL: "bulbul:v4-flash",
      SARVAM_DOCUMENT_MODEL: "sarvam-vision-v1",
      SARVAM_ENABLE_LLM: "true",
      SARVAM_ENABLE_PRISM: "true",
      SARVAM_ENABLE_SPEECH: "true",
      SARVAM_ENABLE_DOCUMENT_AI: "true",
      SARVAM_ENABLE_TTS: "true",
      SARVAM_RETRY_BASE_MS: "0",
      SARVAM_DOC_POLL_INTERVAL_MS: "0",
      SARVAM_MAX_ATTEMPTS: "3"
    }
  }
});
