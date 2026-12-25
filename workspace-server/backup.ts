import { join } from "node:path";

import {
  backupBranch,
  backupURL,
  backupWebURL,
  gitRunner,
  remoteTip,
} from "./backup-git.ts";
import { buildMirror, validMirrorPath } from "./backup-mirror.ts";
import {
  atomicBackupFile,
  backupDirectory,
  BackupError,
  entry,
  hasBackupOwner,
  readBackupFile,
} from "./backup-repository.ts";

import type { GitRunner } from "./backup-git.ts";
import type { WorkspaceStore } from "./store.ts";

export type BackupState = {
  enabled: boolean;
  state: "idle" | "pending" | "syncing" | "error";
  lastPushAt: string | null;
  lastError: string | null;
  webUrl?: string;
};

export const disabledBackup: BackupState = {
  enabled: false,
  state: "idle",
  lastPushAt: null,
  lastError: null,
};

type BackupOptions = {
  directory: string;
  remote: string;
  webUrl?: string;
  user: string;
  token: string;
  delay?: number;
  timeout?: number;
};

const initialRetryDelay = 60_000;

async function git(run: GitRunner, args: string[], input?: string) {
  const result = await run(args, { input });
  if (result.code) {
    throw new BackupError("git-failed");
  }
  return result.stdout;
}

async function head(run: GitRunner) {
  const result = await run(["rev-parse", "--verify", "--quiet", backupBranch]);
  if (result.code > 1 || result.code < 0) {
    throw new BackupError("invalid-repository");
  }
  return result.code === 0 ? result.stdout.trim() : null;
}

async function fetchTip(run: GitRunner, remote: string) {
  const fetched = await run(
    ["fetch", "--no-tags", "--", remote, backupBranch],
    { network: true },
  );
  if (fetched.code) {
    throw new BackupError("remote-unavailable");
  }
  return (await git(run, ["rev-parse", "FETCH_HEAD"])).trim();
}

async function updateHead(
  run: GitRunner,
  tip: string,
  previous: string | null,
) {
  await git(run, [
    "update-ref",
    backupBranch,
    tip,
    previous ?? "0".repeat(tip.length),
  ]);
}

async function baseline(
  run: GitRunner,
  directory: string,
  remote: string,
  storeId: string,
) {
  const ready = join(directory, ".git", "backup-ready");
  if (await entry(ready)) {
    return;
  }
  const tip = await remoteTip(run, remote);
  await hasBackupOwner(directory, storeId, remote, true);
  const initialized = await run(
    ["init", "--template=", "--initial-branch=main", "--", directory],
    { outside: true },
  );
  if (initialized.code) {
    throw new BackupError("invalid-repository");
  }
  if (tip) {
    const fetched = await fetchTip(run, remote);
    const tree = await git(run, ["ls-tree", "-r", "-z", fetched]);
    if (
      tree
        .split("\0")
        .filter(Boolean)
        .some((item) => {
          const separator = item.indexOf("\t");
          return (
            !item.startsWith("100644 blob ") ||
            !validMirrorPath(item.slice(separator + 1))
          );
        })
    ) {
      throw new BackupError("invalid-remote-tree");
    }
    await git(run, ["read-tree", "--reset", "-u", fetched]);
    await updateHead(run, fetched, await head(run));
  }
  await atomicBackupFile(ready, "1");
}

async function snapshotCommit(run: GitRunner, previous: string | null) {
  await git(run, ["add", "-A", "--", "workspaces"]);
  const changes = (
    await git(run, ["diff", "--cached", "--name-status", "-z", "--no-renames"])
  ).split("\0");
  const groups = [
    { status: "A", label: "created", paths: [] as string[] },
    { status: "M", label: "updated", paths: [] as string[] },
    { status: "D", label: "deleted", paths: [] as string[] },
  ];
  for (let index = 0; index < changes.length - 1; index += 2) {
    const group = groups.find(({ status }) => status === changes[index]);
    const path = changes[index + 1];
    if (!group || !validMirrorPath(path)) {
      throw new BackupError("invalid-mirror");
    }
    group.paths.push(path);
  }
  const changed = groups.filter(({ paths }) => paths.length);
  if (!changed.length) {
    return previous;
  }
  const summary = changed
    .map(({ label, paths }) => `${paths.length} ${label}`)
    .join(", ");
  const details = changed
    .flatMap(({ label, paths }) => paths.map((path) => `${label} ${path}`))
    .join("\n");
  await git(run, [
    "commit",
    "--no-gpg-sign",
    "-m",
    `sync: ${summary}`,
    "-m",
    details,
  ]);
  return head(run);
}

async function ancestor(run: GitRunner, older: string, newer: string) {
  const result = await run(["merge-base", "--is-ancestor", older, newer]);
  if (result.code !== 0 && result.code !== 1) {
    throw new BackupError("git-failed");
  }
  return result.code === 0;
}

async function publish(run: GitRunner, remote: string, local: string | null) {
  const advertised = await remoteTip(run, remote);
  if (advertised === local) {
    return false;
  }
  if (advertised) {
    const upstream = await fetchTip(run, remote);
    if (upstream === local) {
      return false;
    }
    if (!local || !(await ancestor(run, upstream, local))) {
      const tree = (
        await git(
          run,
          local ? ["rev-parse", `${local}^{tree}`] : ["write-tree"],
        )
      ).trim();
      const behind = local === null || (await ancestor(run, local, upstream));
      const upstreamTree = (
        await git(run, ["rev-parse", `${upstream}^{tree}`])
      ).trim();
      if (behind && upstreamTree === tree) {
        await updateHead(run, upstream, local);
        return false;
      }
      const parents =
        local && !behind ? ["-p", upstream, "-p", local] : ["-p", upstream];
      const reconciled = (
        await git(run, [
          "commit-tree",
          tree,
          ...parents,
          "-m",
          "sync: reconcile backup history",
        ])
      ).trim();
      await updateHead(run, reconciled, local);
    }
  }
  const result = await run(
    ["push", "--", remote, `${backupBranch}:${backupBranch}`],
    { network: true },
  );
  if (result.code) {
    throw new BackupError("push-rejected");
  }
  return true;
}

export class WorkspaceBackup {
  private status: BackupState = { ...disabledBackup, enabled: true };
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private stopped = false;
  private generation = 0;
  private retry = initialRetryDelay;
  private layouts: Awaited<ReturnType<typeof buildMirror>>["layouts"] =
    new Map();
  private controller = new AbortController();
  private readonly store: WorkspaceStore;
  private readonly options: BackupOptions;
  private readonly log: (code: string) => void;
  private readonly makeRunner: typeof gitRunner;

  constructor(
    store: WorkspaceStore,
    options: BackupOptions,
    log: (code: string) => void,
    makeRunner = gitRunner,
  ) {
    this.store = store;
    this.options = options;
    this.log = log;
    this.makeRunner = makeRunner;
    const webUrl = backupWebURL(options.webUrl);
    if (webUrl) {
      this.status.webUrl = webUrl.href;
    }
  }

  private get delay() {
    return this.options.delay ?? 5 * 60_000;
  }

  snapshot() {
    return { ...this.status };
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    if (!this.stopped) {
      this.timer = setTimeout(() => void this.syncNow(), ms);
      this.timer.unref();
    }
  }

  markDirty() {
    this.generation++;
    if (this.status.state === "idle") {
      this.status.state = "pending";
    }
    if (!this.running) {
      this.schedule(this.delay);
    }
  }

  syncNow() {
    if (this.stopped) {
      return Promise.resolve();
    }
    if (!this.running) {
      clearTimeout(this.timer);
      this.running = this.sync().finally(() => {
        this.running = undefined;
      });
    }
    return this.running;
  }

  private async sync() {
    const generation = this.generation;
    const current = () => generation === this.generation;
    this.status.state = "syncing";
    try {
      const directory = await backupDirectory(
        this.store.root,
        this.options.directory,
      );
      const remote =
        this.makeRunner === gitRunner
          ? backupURL(this.options.remote)
          : this.options.remote;
      await hasBackupOwner(directory, this.store.storeId, remote);
      const signal = this.controller.signal;
      const run = this.makeRunner(
        directory,
        remote,
        this.options.user,
        this.options.token,
        this.options.timeout ?? 120_000,
        signal,
      );
      await baseline(run, directory, remote, this.store.storeId);
      const pushStamp = join(directory, ".git", "backup-last-push");
      if (!this.status.lastPushAt && (await entry(pushStamp))) {
        const time = (await readBackupFile(pushStamp)).toString();
        this.status.lastPushAt = Number.isFinite(Date.parse(time))
          ? time
          : null;
      }
      const previous = await head(run);
      let mirror: Awaited<ReturnType<typeof buildMirror>> | undefined;
      let incomplete = false;
      try {
        mirror = await buildMirror(
          this.store,
          directory,
          this.layouts,
          current,
          signal,
        );
      } catch (error) {
        if (
          !(error instanceof BackupError) ||
          error.code !== "source-incomplete"
        ) {
          this.layouts = new Map();
          throw error;
        }
        incomplete = true;
      }
      if (!current()) {
        this.layouts = new Map();
        throw new BackupError("source-changed");
      }
      const local = mirror ? await snapshotCommit(run, previous) : previous;
      if (mirror) {
        this.layouts = mirror.layouts;
      }
      if ((local || !incomplete) && (await publish(run, remote, local))) {
        const now = new Date().toISOString();
        this.status.lastPushAt = now;
        await atomicBackupFile(pushStamp, now);
      }
      if (incomplete || mirror?.incomplete) {
        throw new BackupError("source-incomplete");
      }
      this.status.lastError = null;
      this.status.state = current() ? "idle" : "pending";
      this.retry = initialRetryDelay;
      if (!current()) {
        this.schedule(this.delay);
      }
    } catch (error) {
      const code = error instanceof BackupError ? error.code : "sync-failed";
      if (code === "source-changed") {
        this.status.state = this.status.lastError ? "error" : "pending";
        this.schedule(this.delay);
      } else if (!this.stopped) {
        this.status.state = "error";
        this.status.lastError = code;
        this.log(code);
        this.schedule(current() ? this.retry : this.delay);
        this.retry = Math.min(this.retry * 2, 900_000);
      }
    }
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    const cancel = setTimeout(() => this.controller.abort(), 30_000);
    cancel.unref();
    try {
      await this.running;
    } finally {
      clearTimeout(cancel);
    }
  }
}
