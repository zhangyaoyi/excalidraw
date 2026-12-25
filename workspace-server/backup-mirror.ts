import { mkdir, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { BackupError, entry, readBackupFile } from "./backup-repository.ts";

import type { WorkspaceStore } from "./store.ts";

const extension = ".excalidraw";

type Named = { id: string; name: string };
type Layout = { name: string; paths: Map<string, string> };
type Snapshot = Layout & {
  id: string;
  files: Map<string, string | null>;
  incomplete: boolean;
};

function shorten(value: string) {
  let result = "";
  let bytes = 0;
  for (const char of value) {
    bytes += Buffer.byteLength(char);
    if (bytes > 200) {
      break;
    }
    result += char;
  }
  return result;
}

function key(value: string) {
  return value.normalize("NFC").toLowerCase();
}

export function sanitizeName(value: string) {
  const name = shorten(
    value
      .normalize("NFC")
      .replace(/[<>:"/\\|?*\p{Cc}]/gu, "_")
      .trim()
      .replace(/[. ]+$/, ""),
  ).replace(/[. ]+$/, "");
  return !name ||
    /^(?:\.git(?:attributes|ignore|modules)?|git~\d+|con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(
      name,
    )
    ? `_${name || ""}`
    : name;
}

export function allocateNames(items: Array<Named & { suffix?: string }>) {
  const used = new Set<string>();
  return new Map(
    [...items]
      .sort(
        (a, b) =>
          Number(Boolean(a.suffix)) - Number(Boolean(b.suffix)) ||
          a.id.localeCompare(b.id),
      )
      .map(({ id, name, suffix = "" }) => {
        const base = sanitizeName(name);
        const plain = base + suffix;
        let path = plain;
        if (used.has(key(path))) {
          path = `${base}~${id.slice(0, 8)}${suffix}`;
        }
        if (used.has(key(path))) {
          path = `${base}~${id}${suffix}`;
        }
        let index = 2;
        while (used.has(key(path))) {
          path = `${base}~${id}-${index++}${suffix}`;
        }
        used.add(key(path));
        return [id, path];
      }),
  );
}

export function validMirrorPath(path: string) {
  const parts = path.split("/");
  return (
    parts.length >= 3 &&
    parts[0] === "workspaces" &&
    parts[parts.length - 1].endsWith(extension) &&
    parts
      .slice(1)
      .every(
        (part) =>
          part !== "" &&
          part !== "." &&
          part !== ".." &&
          Buffer.byteLength(part) <= 255 &&
          !/[\\:\p{Cc}]/u.test(part) &&
          !/^\.git(?:attributes|ignore|modules)?$/i.test(part),
      )
  );
}

async function pathsFor(store: WorkspaceStore, ws: string) {
  const { folders, documents } = await store.backupLayout(ws);
  const groups = new Map<string | null, Array<Named & { suffix?: string }>>();
  for (const item of [
    ...folders.map((folder) => ({ ...folder, parent: folder.parentId })),
    ...documents.map((doc) => ({
      ...doc,
      parent: doc.folderId ?? null,
      suffix: extension,
    })),
  ]) {
    const group = groups.get(item.parent) ?? [];
    group.push(item);
    groups.set(item.parent, group);
  }
  const paths = new Map<string, string>();
  const pending: Array<{ parent: string | null; prefix: string }> = [
    { parent: null, prefix: "" },
  ];
  while (pending.length) {
    const { parent, prefix } = pending.pop()!;
    const items = groups.get(parent) ?? [];
    const names = allocateNames(items);
    for (const item of items) {
      const path = prefix + names.get(item.id)!;
      if (item.suffix) {
        paths.set(item.id, path);
      } else {
        pending.push({ parent: item.id, prefix: `${path}/` });
      }
    }
  }
  if (paths.size !== documents.length) {
    throw new BackupError("source-incomplete");
  }
  return paths;
}

async function inventory(root: string, prefix = "") {
  const info = await entry(root);
  const files = new Set<string>();
  const dirs = new Set<string>();
  if (!info) {
    return { files, dirs };
  }
  if (!info.isDirectory()) {
    throw new BackupError("invalid-mirror");
  }
  for (const item of await readdir(root, { withFileTypes: true })) {
    const path = prefix + item.name;
    if (item.isDirectory()) {
      const children = await inventory(join(root, item.name), `${path}/`);
      dirs.add(path);
      children.dirs.forEach((child) => dirs.add(child));
      children.files.forEach((file) => files.add(file));
    } else if (item.isFile() && validMirrorPath(`workspaces/${path}`)) {
      files.add(path);
    } else {
      throw new BackupError("invalid-mirror");
    }
  }
  return { files, dirs };
}

function layoutMatches(previous: Layout | undefined, next: Layout) {
  return (
    previous?.name === next.name &&
    previous.paths.size === next.paths.size &&
    [...next.paths].every(([id, path]) => previous.paths.get(id) === path)
  );
}

export async function buildMirror(
  store: WorkspaceStore,
  repo: string,
  previous: Map<string, Layout>,
  current: () => boolean,
  signal: AbortSignal,
) {
  const root = join(repo, "workspaces");
  const { files: existing, dirs } = await inventory(root);
  const staging = join(repo, ".git", "backup-staging");
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { mode: 0o700 });
  const complete = new Map<string, Layout>();
  try {
    const workspaces = await store.backupWorkspaces().catch(() => {
      throw new BackupError("source-incomplete");
    });
    const names = allocateNames(workspaces);
    const snapshots: Snapshot[] = [];
    for (const { id } of workspaces) {
      signal.throwIfAborted();
      const name = names.get(id)!;
      const layout = await pathsFor(store, id).catch(() => null);
      const files = new Map<string, string | null>();
      let incomplete = !layout;
      for (const [doc, relative] of layout ?? []) {
        signal.throwIfAborted();
        const path = `${name}/${relative}`;
        const bytes = await store.backupScene(id, doc).catch(() => null);
        if (!bytes) {
          incomplete = true;
          continue;
        }
        if (
          existing.has(path) &&
          bytes.equals(await readBackupFile(join(root, path)))
        ) {
          files.set(path, null);
        } else {
          const temporary = join(staging, doc);
          await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
          files.set(path, temporary);
        }
      }
      snapshots.push({
        id,
        name,
        paths: layout ?? new Map(),
        files,
        incomplete,
      });
    }
    if (!current()) {
      throw new BackupError("source-changed");
    }

    const incomplete = snapshots.some((snapshot) => snapshot.incomplete);
    const previousNames = new Map(
      [...previous].map(([id, layout]) => [key(layout.name), id]),
    );
    const files = new Map<string, string | null>();
    for (const snapshot of snapshots) {
      const old = previous.get(snapshot.id);
      const inUse = [...dirs].some(
        (path) => key(path.split("/")[0]) === key(snapshot.name),
      );
      if (
        incomplete &&
        ((snapshot.incomplete && !layoutMatches(old, snapshot)) ||
          (inUse && previousNames.get(key(snapshot.name)) !== snapshot.id))
      ) {
        continue;
      }
      for (const [path, temporary] of snapshot.files) {
        files.set(path, temporary);
      }
      if (!incomplete) {
        complete.set(snapshot.id, {
          name: snapshot.name,
          paths: snapshot.paths,
        });
      }
    }
    await mkdir(root, { recursive: true, mode: 0o700 });
    if (!incomplete) {
      for (const path of existing) {
        signal.throwIfAborted();
        if (!files.has(path)) {
          await rm(join(root, path));
        }
      }
      for (const path of [...dirs].sort((a, b) => b.length - a.length)) {
        if ((await readdir(join(root, path))).length === 0) {
          await rmdir(join(root, path));
        }
      }
    }
    for (const [path, temporary] of files) {
      signal.throwIfAborted();
      if (temporary) {
        const parts = path.split("/");
        parts.pop();
        await mkdir(join(root, ...parts), { recursive: true, mode: 0o700 });
        await rename(temporary, join(root, path));
      }
    }
    return { incomplete, layouts: incomplete ? previous : complete };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
