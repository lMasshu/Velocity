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
          const child = worker;
          worker = undefined;
          if (!child || child.exitCode !== null || child.signalCode !== null) {
            done(null);
            return;
          }
          const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
          child.once("exit", () => {
            clearTimeout(timer);
            done(null);
          });
          child.kill();
        });
      const startRaidWorker = async (): Promise<null> => {
        if (!workerLog) throw new Error("Missing STRIDE_CYPRESS_WORKER_LOG");
        await stopRaidWorker();
        const output = openSync(workerLog, "a");
        try {
          const child = spawn(process.execPath, ["dist/raidWorker.mjs"], {
            cwd: fileURLToPath(new URL("../apps/api", import.meta.url)),
            stdio: ["ignore", output, output, "ipc"],
          });
          worker = child;
          await new Promise<void>((done, reject) => {
            // Le lot ne doit partir qu'une fois la file RabbitMQ consommée.
            const timer = setTimeout(() => {
              child.kill();
              reject(new Error("Worker raid : démarrage trop long"));
            }, 20_000);
            const settle = (error?: Error) => {
              clearTimeout(timer);
              child.off("message", onMessage);
              child.off("exit", onExit);
              child.off("error", onError);
              if (error) reject(error);
              else done();
            };
            const onMessage = (message: unknown) => {
              if ((message as { ready?: boolean } | null)?.ready) settle();
            };
            const onExit = (code: number | null) =>
              settle(new Error(`Worker raid arrêté (${code})`));
            const onError = (error: Error) => settle(error);
            child.on("message", onMessage);
            child.once("exit", onExit);
            child.once("error", onError);
          });
          return null;
        } finally {
          closeSync(output);
        }
      };
      on("task", {
        startRaidWorker,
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
