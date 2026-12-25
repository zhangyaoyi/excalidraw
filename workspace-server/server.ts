import { constants } from "node:fs";
import { lstat, mkdir, open } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, resolve, sep } from "node:path";

import { createApp } from "./api.ts";
import { WorkspaceBackup } from "./backup.ts";
import { WorkspaceStore } from "./store.ts";

const dataDir = resolve(process.env.DATA_DIR ?? "./data");
const port = Number(process.env.PORT ?? 3002);
const bind = process.env.WORKSPACE_BIND ?? "127.0.0.1";
const initOnly = process.argv.includes("--init");
const initialize = initOnly || process.env.WORKSPACE_INIT === "1";
const staticDir = process.env.WORKSPACE_STATIC_DIR
  ? resolve(process.env.WORKSPACE_STATIC_DIR)
  : undefined;
const token = process.env.WORKSPACE_TOKEN;

function settings(value: string | undefined, defaults: string[]) {
  return new Set(
    value
      ? value
          .split(",")
          .map((entry) => entry.trim())
          .filter(Boolean)
      : defaults,
  );
}

async function main() {
  if (
    staticDir &&
    (dataDir === staticDir ||
      dataDir.startsWith(staticDir + sep) ||
      staticDir.startsWith(dataDir + sep))
  ) {
    throw new Error("Use separate static and workspace data directories.");
  }
  if (initialize) {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
  }
  if (!(await lstat(dataDir)).isDirectory()) {
    throw new Error("The workspace data directory must be a real directory.");
  }

  // flock locks the open file description inherited from this process.
  // Keep the handle open until shutdown so a crash also releases the lock.
  const lock = await open(
    join(dataDir, ".lock"),
    constants.O_CREAT |
      constants.O_RDWR |
      constants.O_NOFOLLOW |
      constants.O_NONBLOCK,
    0o600,
  );
  try {
    if (!(await lock.stat()).isFile()) {
      throw new Error("Invalid workspace lock file.");
    }
    const result = spawnSync("flock", ["-n", "3"], {
      stdio: ["ignore", "ignore", "ignore", lock.fd],
    });
    if (result.error) {
      throw new Error("Workspace startup requires the flock command.");
    }
    if (result.status !== 0) {
      throw new Error("Another process holds the workspace data lock.");
    }
    const store = new WorkspaceStore(dataDir);
    await store.initialize(initialize);
    if (initOnly) {
      process.stdout.write("Workspace store initialized.\n");
      await lock.close();
      return;
    }
    const remote = process.env.WORKSPACE_GIT_URL;
    const gitToken = process.env.WORKSPACE_GIT_TOKEN;
    const backup =
      remote && gitToken
        ? new WorkspaceBackup(
            store,
            {
              directory:
                process.env.WORKSPACE_GIT_DIR || resolve(dataDir, "..", "git"),
              remote,
              webUrl: process.env.WORKSPACE_GIT_WEB_URL,
              token: gitToken,
              user: process.env.WORKSPACE_GIT_USER || "workspace",
            },
            (code) => console.error("Workspace backup failed.", code),
          )
        : undefined;
    const app = createApp(store, {
      hosts: settings(process.env.WORKSPACE_HOSTS, [
        `localhost:${port}`,
        `127.0.0.1:${port}`,
        "localhost:3001",
        "127.0.0.1:3001",
      ]),
      origins: settings(process.env.WORKSPACE_ORIGINS, [
        `http://localhost:${port}`,
        `http://127.0.0.1:${port}`,
        "http://localhost:3001",
        "http://127.0.0.1:3001",
      ]),
      token,
      staticDir,
      backup,
      onWrite: backup ? () => backup.markDirty() : undefined,
    });

    const purge = () =>
      store
        .run(() => store.purgeExpired())
        .catch(() => {
          console.error("Workspace trash cleanup failed.");
        });
    await purge();
    const server = app.listen(port, bind, () => {
      process.stdout.write(`Workspace listening on ${bind}:${port}\n`);
      void backup?.syncNow();
    });
    server.on("error", (error: NodeJS.ErrnoException) => {
      console.error("Workspace listen failed", error.code);
      process.exitCode = 1;
    });
    const timer = setInterval(purge, 24 * 60 * 60 * 1000);
    timer.unref();
    let stopping = false;
    const stop = () => {
      if (stopping) {
        return;
      }
      stopping = true;
      clearInterval(timer);
      const closed = new Promise<void>((done) => server.close(() => done()));
      void Promise.all([closed, backup?.stop()]).then(() =>
        store.run(() => lock.close()),
      );
    };
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
  } catch (error) {
    await lock.close();
    throw error;
  }
}

main().catch((error: NodeJS.ErrnoException) => {
  console.error(
    "Workspace startup failed.",
    error.code === "ENOENT"
      ? "Check the data mount and initialize the store explicitly."
      : error.code ?? error.message,
  );
  process.exitCode = 1;
});
