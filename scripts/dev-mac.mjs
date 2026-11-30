import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const child = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", "--hostname", "127.0.0.1"], {
  stdio: "inherit",
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", AI_PROVIDER: "ollama", OLLAMA_BASE_URL: "http://127.0.0.1:11434",
    OLLAMA_MODEL: "gemma3:4b", OLLAMA_NUM_CTX: "8192", AI_OCR_ENABLED: "true", AI_VISION_MODEL: "gemma3:4b" },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("error", error => { console.error(error.message); process.exitCode = 1; });
child.on("exit", (code, signal) => { process.exitCode = code ?? (signal === "SIGINT" ? 130 : 1); });
