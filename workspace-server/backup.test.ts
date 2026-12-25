import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

import { backupWebURL, gitRunner, remoteTip } from "./backup-git.ts";
import { allocateNames } from "./backup-mirror.ts";
import { backupDirectory, mountPathsOverlap } from "./backup-repository.ts";
import { WorkspaceBackup } from "./backup.ts";
import { WorkspaceStore } from "./store.ts";

import type { TestContext } from "node:test";

const run = promisify(execFile);

test("accepts a browser-facing backup URL without credentials", () => {
  const repo = "https://git.example.test/workspace/excalidraw";
  assert.equal(backupWebURL(repo)?.href, repo);
  assert.equal(
    backupWebURL("http://localhost:3008")?.href,
    "http://localhost:3008/",
  );
  assert.equal(backupWebURL("https://user:token@git.example.test/"), undefined);
  assert.equal(
    backupWebURL("https://git.example.test/?token=secret"),
    undefined,
  );
  // eslint-disable-next-line no-script-url -- Verify that script URLs are rejected.
  assert.equal(backupWebURL("javascript:alert(1)"), undefined);
});
const git = async (directory: string, ...args: string[]) =>
  (
    await run("git", [
      "-C",
      directory,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      ...args,
    ])
  ).stdout.trim();

const scene = (id: string) => ({
  type: "excalidraw",
  version: 2,
  source: "test",
  elements: [{ id, type: "rectangle" }],
  appState: {},
  files: {},
});

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "excalidraw-backup-test-"));
  const data = join(root, "data");
  const remote = join(root, "remote.git");
  const directory = join(root, "mirror");
  await mkdir(data);
  await git(root, "init", "--bare", "--initial-branch=main", remote);
  const store = new WorkspaceStore(data);
  await store.initialize(true);
  const logs: string[] = [];
  const services: WorkspaceBackup[] = [];
  const start = (options: { directory?: string; remote?: string } = {}) => {
    const backup = new WorkspaceBackup(
      store,
      {
        directory,
        remote,
        user: "",
        token: "",
        ...options,
      },
      (code) => logs.push(code),
      (...args) => gitRunner(...args),
    );
    services.push(backup);
    return backup;
  };
  t.after(async () => {
    await Promise.all(services.map((service) => service.stop()));
    await rm(root, { recursive: true, force: true });
  });
  return { root, data, remote, directory, store, logs, start };
}

test("checks directory overlap, binding aliases, and repository ownership", async (t) => {
  const { root, data, directory, store, start } = await fixture(t);
  const alias = join(root, "alias");
  await symlink(data, alias);
  for (const path of [
    root,
    data,
    join(data, "nested"),
    alias,
    join(alias, "nested"),
  ]) {
    await assert.rejects(backupDirectory(data, path), {
      code: "unsafe-repository",
    });
  }
  const mountInfo = [
    "1 0 0:1 / / rw - overlay overlay rw",
    "2 1 8:1 /home/project/data /data rw - ext4 /dev/sda rw",
    "3 1 8:1 /home/project/data/workspaces /git rw - ext4 /dev/sda rw",
    "4 1 8:1 /home/project/git /separate rw - ext4 /dev/sda rw",
  ].join("\n");
  assert.equal(mountPathsOverlap("/data", "/git", mountInfo), true);
  assert.equal(mountPathsOverlap("/data", "/separate", mountInfo), false);

  await mkdir(directory);
  await git(directory, "init");
  const invalid = start();
  await invalid.syncNow();
  assert.equal(invalid.snapshot().lastError, "invalid-repository");
  assert.equal((await store.listWorkspaces()).length, 0);
});

test("writes readable and Git-safe paths and preserves unchanged timestamps", async (t) => {
  const { data, remote, directory, store, start } = await fixture(t);
  const ws = await store.createWorkspace(".git");
  const folder = await store.createFolder(ws.id, "A.excalidraw", null);
  const a = await store.createDocument(ws.id, "A", scene("a"));
  await store.createDocument(ws.id, "图".repeat(120), scene("b"), folder.id);
  const initial = allocateNames([
    { id: "11111111-a", name: "a" },
    { id: "11111111-b", name: "A" },
    { id: "11111111-c", name: "a" },
    { id: "22222222-a", name: "A~11111111" },
  ]);
  assert.equal(
    new Set([...initial.values()].map((name) => name.toLowerCase())).size,
    4,
  );

  const backup = start();
  await backup.syncNow();
  assert.equal(backup.snapshot().state, "idle");
  const files = (await git(remote, "ls-tree", "-rz", "--name-only", "main"))
    .split("\0")
    .filter(Boolean);
  assert.equal(files.length, 2);
  assert(files.every((path) => path.startsWith("workspaces/_.git/")));
  assert(
    files.every((path) =>
      path.split("/").every((part) => Buffer.byteLength(part) <= 255),
    ),
  );
  const path = files.find((file) => !file.includes("图"))!;
  const first = await stat(join(directory, path));
  await backup.syncNow();
  assert.equal((await stat(join(directory, path))).mtimeMs, first.mtimeMs);
  assert.equal(await git(remote, "rev-list", "--count", "main"), "1");

  await store.saveDocument(ws.id, a.doc.id, a.revision, scene("z"));
  const stored = join(
    data,
    "workspaces",
    ws.id,
    "docs",
    a.doc.id,
    "scene.excalidraw",
  );
  await utimes(stored, 1, 1);
  await backup.syncNow();
  assert.equal(
    await git(remote, "show", `main:${path}`),
    JSON.stringify(scene("z")),
  );
  assert.equal(
    await git(remote, "log", "-1", "--format=%an <%ae> %s", "main"),
    "Workspace Sync <workspace-sync@localhost> sync: 1 updated",
  );

  await store.renameResource(
    ws.id,
    a.doc.id,
    a.doc.metaRevision,
    "renamed",
    folder.id,
  );
  await backup.syncNow();
  const next = (await git(remote, "ls-tree", "-r", "--name-only", "main"))
    .split("\n")
    .find((name) => name.endsWith("/renamed.excalidraw"))!;
  assert.equal(
    await git(remote, "log", "--format=%s", "--follow", "main", "--", next),
    "sync: 1 created, 1 deleted\nsync: 1 updated\nsync: 2 created",
  );
  const renamed = (await store.readDocument(ws.id, a.doc.id)).doc;
  await store.deleteResource(
    ws.id,
    a.doc.id,
    renamed.metaRevision,
    (
      await store.readDocument(ws.id, a.doc.id)
    ).revision,
  );
  await backup.syncNow();
  assert.equal(
    await git(remote, "log", "-1", "--format=%s", "main"),
    "sync: 1 deleted",
  );
});

test("an unreadable document retains its last version and the healthy document can advance", async (t) => {
  const { data, remote, store, start } = await fixture(t);
  const ws = await store.createWorkspace("Team");
  const damaged = await store.createDocument(ws.id, "damaged", scene("a"));
  const good = await store.createDocument(ws.id, "good", scene("b"));
  const backup = start();
  await backup.syncNow();
  const source = join(
    data,
    "workspaces",
    ws.id,
    "docs",
    damaged.doc.id,
    "scene.excalidraw",
  );
  await writeFile(source, "invalid");
  await store.saveDocument(ws.id, good.doc.id, good.revision, scene("c"));
  await backup.syncNow();
  assert.equal(backup.snapshot().lastError, "source-incomplete");
  assert.equal(
    await git(remote, "show", "main:workspaces/Team/damaged.excalidraw"),
    JSON.stringify(scene("a")),
  );
  assert.equal(
    await git(remote, "show", "main:workspaces/Team/good.excalidraw"),
    JSON.stringify(scene("c")),
  );

  await backup.stop();
  const restarted = start();
  await restarted.syncNow();
  assert.equal(restarted.snapshot().lastError, "source-incomplete");
  assert.equal(await git(remote, "rev-list", "--count", "main"), "2");
  await writeFile(source, JSON.stringify(scene("d")));
  await restarted.syncNow();
  assert.equal(restarted.snapshot().state, "idle");
});

test("recovers staged and unstaged snapshots and publishes both histories after an outage", async (t) => {
  const { root, remote, directory, store, start } = await fixture(t);
  const ws = await store.createWorkspace("Team");
  const doc = await store.createDocument(ws.id, "A", scene("a"));
  const path = "workspaces/Team/A.excalidraw";
  const first = start();
  await first.syncNow();
  await first.stop();

  let version = doc.revision;
  for (const staged of [false, true]) {
    const next = scene(staged ? "c" : "b");
    version = (await store.saveDocument(ws.id, doc.doc.id, version, next))
      .revision;
    await writeFile(join(directory, path), JSON.stringify(next));
    if (staged) {
      await git(directory, "add", path);
    }
    const restarted = start();
    await restarted.syncNow();
    assert.equal(restarted.snapshot().state, "idle");
    assert.equal(
      await git(remote, "show", `main:${path}`),
      JSON.stringify(next),
    );
    await restarted.stop();
  }

  const offline = join(root, "offline.git");
  await rename(remote, offline);
  const pending: string[] = [];
  const interrupted = start();
  for (const id of ["d", "e"]) {
    version = (await store.saveDocument(ws.id, doc.doc.id, version, scene(id)))
      .revision;
    await interrupted.syncNow();
    assert.equal(interrupted.snapshot().lastError, "remote-unavailable");
    pending.push(await git(directory, "rev-parse", "HEAD"));
  }
  assert.equal(new Set(pending).size, 2);
  await interrupted.stop();

  const other = join(root, "other");
  await git(root, "clone", offline, other);
  await writeFile(join(other, path), JSON.stringify(scene("r")));
  await git(other, "commit", "-am", "remote edit");
  await git(other, "push", "origin", "main");
  pending.push(await git(other, "rev-parse", "HEAD"));
  await rename(offline, remote);
  const restarted = start();
  await restarted.syncNow();
  assert.equal(restarted.snapshot().state, "idle");
  for (const commit of pending) {
    await git(remote, "merge-base", "--is-ancestor", commit, "main");
  }
  assert.equal(
    await git(remote, "show", `main:${path}`),
    JSON.stringify(scene("e")),
  );
  const tip = await git(remote, "rev-parse", "main");
  await restarted.stop();

  const rebuilt = start({ directory: join(root, "rebuilt") });
  await rebuilt.syncNow();
  assert.equal(rebuilt.snapshot().state, "idle");
  assert.equal(await git(remote, "rev-parse", "main"), tip);
  assert.equal(
    (await readFile(join(root, "rebuilt", path))).toString(),
    JSON.stringify(scene("e")),
  );
});

test("remote probes omit credentials from arguments and distinguish errors from an empty repository", async (t) => {
  const { root, remote } = await fixture(t);
  let auth: string | undefined;
  const server = createServer((req, res) => {
    auth = req.headers.authorization;
    if (req.url?.startsWith("/slow")) {
      return;
    }
    res.writeHead(req.url?.startsWith("/missing") ? 404 : 403).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  const signal = new AbortController().signal;
  const local = gitRunner(root, remote, "", "", 5_000, signal);
  assert.equal(await remoteTip(local, remote), null);

  for (const name of ["missing", "denied", "slow"]) {
    const url = `http://127.0.0.1:${address.port}/${name}`;
    const runGit = gitRunner(root, url, "test", "sample-token", 300, signal);
    await assert.rejects(remoteTip(runGit, url), {
      code: name === "slow" ? "git-timeout" : "remote-unavailable",
    });
  }
  assert.equal(
    auth,
    `Basic ${Buffer.from("test:sample-token").toString("base64")}`,
  );
});

test("starts a backup five minutes after the last save and retries after one minute", async (t) => {
  const { root, remote, store, start } = await fixture(t);
  const ws = await store.createWorkspace("Team");
  await store.createDocument(ws.id, "A", scene("a"));
  const backup = start();
  t.mock.timers.enable({ apis: ["setTimeout"] });

  backup.markDirty();
  t.mock.timers.tick(299_999);
  assert.equal(backup.snapshot().state, "pending");
  backup.markDirty();
  t.mock.timers.tick(299_999);
  assert.equal(backup.snapshot().state, "pending");
  t.mock.timers.tick(1);
  assert.equal(backup.snapshot().state, "syncing");
  await backup.syncNow();
  assert.equal(backup.snapshot().state, "idle");

  await rename(remote, join(root, "offline.git"));
  await backup.syncNow();
  assert.equal(backup.snapshot().state, "error");
  t.mock.timers.tick(59_999);
  assert.equal(backup.snapshot().state, "error");
  await rename(join(root, "offline.git"), remote);
  t.mock.timers.tick(1);
  assert.equal(backup.snapshot().state, "syncing");
  await backup.syncNow();
  assert.equal(backup.snapshot().state, "idle");
});

test("a save during push is published in the next scheduled snapshot", async (t) => {
  const { logs, directory, remote, store } = await fixture(t);
  const ws = await store.createWorkspace("Team");
  const doc = await store.createDocument(ws.id, "A", scene("a"));
  let injectSave = true;
  const backup = new WorkspaceBackup(
    store,
    { directory, remote, user: "", token: "", delay: 25 },
    (code) => logs.push(code),
    (...args) => {
      const run = gitRunner(...args);
      return async (commands, options) => {
        const result = await run(commands, options);
        if (commands[0] === "push" && injectSave) {
          injectSave = false;
          await store.saveDocument(ws.id, doc.doc.id, doc.revision, scene("b"));
          backup.markDirty();
        }
        return result;
      };
    },
  );
  t.after(() => backup.stop());
  await backup.syncNow();
  assert.equal(backup.snapshot().state, "pending");
  const finish = Date.now() + 5_000;
  while (backup.snapshot().state !== "idle" && Date.now() < finish) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(backup.snapshot().state, "idle");
  assert.deepEqual(logs, []);
  assert.equal(await git(remote, "rev-list", "--count", "main"), "2");
  assert.equal(
    await git(remote, "show", "main:workspaces/Team/A.excalidraw"),
    JSON.stringify(scene("b")),
  );
});
