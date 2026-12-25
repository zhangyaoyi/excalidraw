import { constants } from "node:fs";
import {
  link,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export class BackupError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export async function entry(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") {
      throw error;
    }
    return undefined;
  });
}

export async function readBackupFile(path: string) {
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    if (!(await handle.stat()).isFile()) {
      throw new BackupError("invalid-repository");
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

export async function atomicBackupFile(
  path: string,
  data: string,
  exclusive = false,
) {
  const temporary = join(dirname(path), `.tmp-${randomUUID()}`);
  const handle = await open(temporary, "wx", 0o600);
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await (exclusive ? link(temporary, path) : rename(temporary, path));
    const parent = await open(dirname(path), "r");
    try {
      await parent.sync();
    } finally {
      await parent.close();
    }
  } finally {
    await rm(temporary, { force: true });
  }
}

function contains(parent: string, child: string) {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function overlap(left: string, right: string) {
  return contains(left, right) || contains(right, left);
}

async function canonical(path: string): Promise<string> {
  if (await entry(path)) {
    return realpath(path);
  }
  const parent = dirname(path);
  return join(await canonical(parent), relative(parent, path));
}

function unescapeMountPath(path: string) {
  return path.replace(/\\([0-7]{3})/g, (_, value: string) =>
    String.fromCharCode(parseInt(value, 8)),
  );
}

export function mountPathsOverlap(
  source: string,
  target: string,
  info: string,
) {
  const mounts = info
    .trim()
    .split("\n")
    .map((line) => {
      const [, , device, root, at] = line.split(" ");
      return {
        device,
        root: unescapeMountPath(root),
        at: unescapeMountPath(at),
      };
    })
    .sort((a, b) => b.at.length - a.at.length);
  const locate = (path: string) => {
    const mount = mounts.find(({ at }) => contains(at, path));
    if (!mount) {
      throw new BackupError("unsafe-repository");
    }
    return {
      device: mount.device,
      path: join(mount.root, relative(mount.at, path)),
    };
  };
  const destination = locate(target);
  if (mounts.some(({ at }) => at !== target && contains(target, at))) {
    return true;
  }

  return [
    locate(source),
    ...mounts
      .filter(({ at }) => contains(source, at))
      .map(({ device, root }) => ({ device, path: root })),
  ].some(
    (storage) =>
      storage.device === destination.device &&
      overlap(storage.path, destination.path),
  );
}

export async function backupDirectory(dataDir: string, path: string) {
  const source = await realpath(dataDir);
  const target = await canonical(resolve(path));
  if (
    overlap(source, target) ||
    (process.platform === "linux" &&
      mountPathsOverlap(
        source,
        target,
        await readFile("/proc/self/mountinfo", "utf8"),
      ))
  ) {
    throw new BackupError("unsafe-repository");
  }
  const [data, repo] = await Promise.all([lstat(source), entry(target)]);
  if (
    repo &&
    (!repo.isDirectory() || (repo.dev === data.dev && repo.ino === data.ino))
  ) {
    throw new BackupError("unsafe-repository");
  }
  return target;
}

export async function hasBackupOwner(
  directory: string,
  storeId: string,
  remote: string,
  create = false,
) {
  const marker = join(directory, ".backup-owner");
  const owner = JSON.stringify({ storeId, remote });
  if (await entry(marker)) {
    if ((await readBackupFile(marker)).toString() !== owner) {
      throw new BackupError("invalid-repository");
    }
    const git = await entry(join(directory, ".git"));
    if (git && !git.isDirectory()) {
      throw new BackupError("invalid-repository");
    }
    return true;
  }
  if ((await entry(directory)) && (await readdir(directory)).length) {
    throw new BackupError("invalid-repository");
  }
  if (create) {
    await mkdir(directory, { mode: 0o700, recursive: true });
    await atomicBackupFile(marker, owner, true);
  }
  return false;
}
