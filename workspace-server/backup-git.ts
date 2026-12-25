import { spawn } from "node:child_process";
import { join } from "node:path";

import { BackupError } from "./backup-repository.ts";

const identity = "Workspace Sync";
const email = "workspace-sync@localhost";

export const backupBranch = "refs/heads/main";

export type GitResult = { code: number; stdout: string };
export type GitRunner = (
  args: string[],
  options?: { network?: boolean; outside?: boolean; input?: string },
) => Promise<GitResult>;

export function backupWebURL(input?: string) {
  if (!input) {
    return undefined;
  }
  try {
    const url = new URL(input);
    return (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}

export function backupURL(input: string) {
  const url = backupWebURL(input);
  if (!url || url.pathname === "/") {
    throw new BackupError("invalid-remote");
  }
  return url.href;
}

export function gitRunner(
  repo: string,
  remote: string,
  user: string,
  token: string,
  timeout: number,
  signal: AbortSignal,
): GitRunner {
  return (args, { network, outside, input } = {}) =>
    new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new BackupError("backup-stopped"));
        return;
      }
      const config: [string, string][] = [
        ["core.hooksPath", "/dev/null"],
        ["core.autocrlf", "false"],
        ["core.attributesFile", "/dev/null"],
        ["core.excludesFile", "/dev/null"],
        ["credential.helper", ""],
        ["http.followRedirects", "false"],
      ];
      if (network && token) {
        config.push([
          `http.${remote}.extraHeader`,
          `Authorization: Basic ${Buffer.from(`${user}:${token}`).toString(
            "base64",
          )}`,
        ]);
      }
      const env: NodeJS.ProcessEnv = {
        PATH: process.env.PATH,
        LANG: "C",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_ATTR_NOSYSTEM: "1",
        GIT_TERMINAL_PROMPT: "0",
        GIT_AUTHOR_NAME: identity,
        GIT_AUTHOR_EMAIL: email,
        GIT_COMMITTER_NAME: identity,
        GIT_COMMITTER_EMAIL: email,
        GIT_CONFIG_COUNT: String(config.length),
      };
      config.forEach(([key, value], index) => {
        env[`GIT_CONFIG_KEY_${index}`] = key;
        env[`GIT_CONFIG_VALUE_${index}`] = value;
      });
      const context = outside
        ? []
        : [`--git-dir=${join(repo, ".git")}`, `--work-tree=${repo}`];
      const child = spawn("git", [...context, ...args], {
        cwd: outside ? "/" : repo,
        env,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "ignore"],
      });
      let failure: BackupError | undefined;
      const stop = (code: string) => {
        failure = new BackupError(code);
        if (child.pid) {
          try {
            if (process.platform === "win32") {
              child.kill("SIGKILL");
            } else {
              process.kill(-child.pid, "SIGKILL");
            }
          } catch {
            // The process group may already have exited.
          }
        }
      };
      const abort = () => stop("backup-stopped");
      signal.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(() => stop("git-timeout"), timeout);
      timer.unref();
      const buffers: Buffer[] = [];
      child.stdout.on("data", (chunk: Buffer) => buffers.push(chunk));
      child.stdin.on("error", () => {});
      child.stdin.end(input);
      child.on("error", (error: NodeJS.ErrnoException) => {
        failure = new BackupError(
          error.code === "ENOENT" ? "git-unavailable" : "git-failed",
        );
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        if (failure) {
          reject(failure);
        } else {
          resolve({
            code: code ?? -1,
            stdout: Buffer.concat(buffers).toString(),
          });
        }
      });
    });
}

export async function remoteTip(run: GitRunner, remote: string) {
  const result = await run(["ls-remote", "--heads", "--", remote], {
    network: true,
    outside: true,
  });
  if (result.code) {
    throw new BackupError("remote-unavailable");
  }
  const refs = result.stdout.trim();
  if (!refs) {
    return null;
  }
  const tip = refs
    .split("\n")
    .map((line) => line.split("\t"))
    .find(([, ref]) => ref === backupBranch)?.[0];
  if (!tip || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tip)) {
    throw new BackupError("remote-branch-mismatch");
  }
  return tip;
}
