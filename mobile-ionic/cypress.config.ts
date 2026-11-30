import { defineConfig } from "cypress";
import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { fileURLToPath } from "node:url";

const workerLog = process.env.STRIDE_CYPRESS_WORKER_LOG;

export default defineConfig({
  expose: {
    apiUrl: process.env.CYPRESS_STRIDE_API_URL ?? "http://localhost:3000",
    manageRaidWorker: Boolean(workerLog),
  },
  e2e: {
    baseUrl: "http://localhost:5173",
    setupNodeEvents(on) {
      let worker: ChildProcess | undefined;
      const stopRaidWorker = () =>
        new Promise<null>((done) => {
          if (
            !worker ||
            worker.exitCode !== null ||
            worker.signalCode !== null
          ) {
            done(null);
            return;
          }
          worker.once("exit", () => done(null));
          worker.kill();
        });
      on("task", {
        startRaidWorker() {
          if (!workerLog) throw new Error("Missing STRIDE_CYPRESS_WORKER_LOG");
          const output = openSync(workerLog, "a");
          try {
            const child = spawn(process.execPath, ["dist/raidWorker.mjs"], {
              cwd: fileURLToPath(new URL("../apps/api", import.meta.url)),
              stdio: ["ignore", output, output],
            });
            worker = child;
            return new Promise<null>((done, reject) => {
              child.once("spawn", () => done(null));
              child.once("error", reject);
            });
          } finally {
            closeSync(output);
          }
        },
        stopRaidWorker,
      });
      on("after:run", stopRaidWorker);
      on("before:browser:launch", (browser, launchOptions) => {
        if (browser.family === "chromium" && browser.isHeadless) {
          launchOptions.args.push("--enable-unsafe-swiftshader");
        }
        return launchOptions;
      });
    },
  },
});
