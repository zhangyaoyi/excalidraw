import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export const retentionMs = 30 * 24 * 60 * 60 * 1000;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const json = (value: unknown) => JSON.stringify(value);
const revision = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");

export class StoreError extends Error {
  readonly status: number;
  readonly code: string;
  readonly currentRevision?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    currentRevision?: string,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.currentRevision = currentRevision;
  }
}

function checkId(id: string) {
  if (!uuidPattern.test(id)) {
    throw new StoreError(400, "invalid-id", "Invalid resource ID.");
  }
  return id;
}

function checkName(value: unknown) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || [...name].length > 120 || /\p{Cc}/u.test(name)) {
    throw new StoreError(
      400,
      "invalid-name",
      "Enter a name of 1–120 characters.",
    );
  }
  return name;
}

const emptyScene = {
  type: "excalidraw",
  version: 2,
  source: "workspace",
  elements: [],
  appState: {},
  files: {},
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function invalidScene(): never {
  throw new StoreError(422, "invalid-scene", "Invalid Excalidraw scene.");
}

function checkScene(value: unknown) {
  if (
    !record(value) ||
    value.type !== "excalidraw" ||
    value.version !== 2 ||
    typeof value.source !== "string" ||
    !Array.isArray(value.elements) ||
    !record(value.appState) ||
    !record(value.files)
  ) {
    invalidScene();
  }
  for (const [id, file] of Object.entries(value.files)) {
    if (
      !record(file) ||
      file.id !== id ||
      typeof file.mimeType !== "string" ||
      !file.mimeType.startsWith("image/") ||
      typeof file.dataURL !== "string" ||
      !file.dataURL.startsWith(`data:${file.mimeType};base64,`)
    ) {
      invalidScene();
    }
  }
  for (const element of value.elements) {
    if (
      !record(element) ||
      typeof element.id !== "string" ||
      typeof element.type !== "string"
    ) {
      invalidScene();
    }
    if (
      element.type === "image" &&
      !element.isDeleted &&
      (typeof element.fileId !== "string" ||
        !Object.hasOwn(value.files, element.fileId))
    ) {
      invalidScene();
    }
  }
  return value;
}

async function expectType(path: string, type: "file" | "directory") {
  const info = await lstat(path);
  if (type === "file" ? !info.isFile() : !info.isDirectory()) {
    throw new StoreError(
      500,
      "invalid-storage",
      "Unexpected entry in the data directory.",
    );
  }
  return info;
}

async function syncDirectory(path: string) {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function writeFile(path: string, content: string) {
  const temporary = join(dirname(path), `.tmp-${randomUUID()}`);
  const handle = await open(temporary, "wx", 0o600);
  try {
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, path);
    await syncDirectory(dirname(path));
  } finally {
    await rm(temporary, { force: true });
  }
}

async function readChecked(path: string) {
  await expectType(path, "file");
  return readFile(path);
}

async function move(source: string, target: string) {
  await rename(source, target);
  await syncDirectory(dirname(target));
  if (dirname(source) !== dirname(target)) {
    await syncDirectory(dirname(source));
  }
}

function checkRevision(base: unknown, current: string, code: string) {
  if (typeof base !== "string" || !/^[a-f0-9]{64}$/.test(base)) {
    throw new StoreError(
      400,
      "invalid-revision",
      "A valid revision is required.",
    );
  }
  if (base !== current) {
    throw new StoreError(409, code, "The resource has changed.", current);
  }
}

type Metadata = {
  schemaVersion: 1;
  id: string;
  name: string;
  createdAt: string;
  renamedAt: string;
  folderId?: string | null;
};

async function metadata(path: string, id: string) {
  const bytes = await readChecked(join(path, "meta.json"));
  const data: Metadata = JSON.parse(bytes.toString());
  if (
    data?.schemaVersion !== 1 ||
    data.id !== id ||
    typeof data.name !== "string" ||
    !Number.isFinite(Date.parse(data.createdAt)) ||
    !Number.isFinite(Date.parse(data.renamedAt)) ||
    (data.folderId != null &&
      (typeof data.folderId !== "string" || !uuidPattern.test(data.folderId)))
  ) {
    throw new StoreError(500, "invalid-storage", "Invalid resource metadata.");
  }
  return { ...data, metaRevision: revision(bytes) };
}

async function exists(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
    return false;
  }
}

async function publishDirectory(
  path: string,
  populate: (directory: string) => Promise<void>,
) {
  const temporary = join(dirname(path), `.tmp-${randomUUID()}`);
  await mkdir(temporary, { mode: 0o700 });
  try {
    await populate(temporary);
    await syncDirectory(temporary);
    await move(temporary, path);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

function makeMetadata(id: string, name: unknown): Metadata {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id,
    name: checkName(name),
    createdAt: now,
    renamedAt: now,
  };
}

async function activeIds(path: string) {
  await expectType(path, "directory");
  return (await readdir(path)).filter((name) => uuidPattern.test(name));
}

export class WorkspaceStore {
  readonly root: string;
  private queue = Promise.resolve();
  storeId = "";

  constructor(path: string) {
    this.root = resolve(path);
  }

  run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async initialize(create: boolean) {
    await expectType(this.root, "directory");
    const marker = join(this.root, "store.json");
    const workspaces = join(this.root, "workspaces");
    const trash = join(this.root, ".trash");
    if (create && !(await exists(marker))) {
      const entries = await readdir(this.root);
      if (entries.some((entry) => entry !== ".lock")) {
        throw new Error("Initialize an empty workspace directory.");
      }
      await mkdir(workspaces, { mode: 0o700 });
      await mkdir(trash, { mode: 0o700 });
      await writeFile(
        marker,
        json({ schemaVersion: 1, storeId: randomUUID() }),
      );
    }
    const data = JSON.parse((await readChecked(marker)).toString());
    if (data?.schemaVersion !== 1 || !uuidPattern.test(data.storeId)) {
      throw new Error("Invalid workspace store marker.");
    }
    await expectType(workspaces, "directory");
    await expectType(trash, "directory");
    // Check write access before the service starts accepting requests.
    const probe = join(this.root, `.tmp-${randomUUID()}`);
    await writeFile(probe, "");
    await rm(probe);
    await syncDirectory(this.root);
    this.storeId = data.storeId;
  }

  private async workspace(ws: string) {
    const root = join(this.root, "workspaces");
    await expectType(root, "directory");
    const path = join(root, checkId(ws));
    await expectType(path, "directory");
    return path;
  }

  private async documents(ws: string) {
    const path = join(await this.workspace(ws), "docs");
    await expectType(path, "directory");
    return path;
  }

  private async document(ws: string, doc: string) {
    const path = join(await this.documents(ws), checkId(doc));
    await expectType(path, "directory");
    return path;
  }

  private async folders(ws: string, create = false) {
    const workspace = await this.workspace(ws);
    const path = join(workspace, "folders");
    if (!(await exists(path))) {
      if (!create) {
        return null;
      }
      await mkdir(path, { mode: 0o700 });
      await syncDirectory(workspace);
    }
    await expectType(path, "directory");
    return path;
  }

  private async folder(ws: string, id: string) {
    checkId(id);
    const root = await this.folders(ws);
    if (!root) {
      throw new StoreError(404, "folder-not-found", "Folder not found.");
    }
    const path = join(root, id);
    await expectType(path, "directory");
    return path;
  }

  private async folderInfo(path: string, id: string) {
    const { folderId, ...data } = await metadata(path, id);
    return { ...data, parentId: folderId ?? null };
  }

  async listFolders(ws: string) {
    const path = await this.folders(ws);
    if (!path) {
      return [];
    }
    return Promise.all(
      (await activeIds(path)).map(async (id) =>
        this.folderInfo(await this.folder(ws, id), id),
      ),
    );
  }

  private async folderDestination(
    ws: string,
    value: unknown,
    movingId?: string,
  ) {
    if (value === null || value === undefined) {
      return null;
    }
    if (typeof value !== "string") {
      throw new StoreError(400, "invalid-id", "Invalid folder ID.");
    }
    const id = checkId(value);
    if (!movingId) {
      await this.folder(ws, id);
      return id;
    }

    const visited = new Set([movingId]);
    let ancestor: string | null = id;
    while (ancestor) {
      if (visited.has(ancestor)) {
        throw new StoreError(
          409,
          "folder-cycle",
          "Choose a folder outside the folder you are moving.",
        );
      }
      visited.add(ancestor);
      ancestor = (
        await this.folderInfo(await this.folder(ws, ancestor), ancestor)
      ).parentId;
    }
    return id;
  }

  async createFolder(ws: string, name: unknown, parentId: unknown) {
    const data = makeMetadata(randomUUID(), name);
    data.folderId = await this.folderDestination(ws, parentId);
    const path = join((await this.folders(ws, true))!, data.id);
    await publishDirectory(path, (directory) =>
      writeFile(join(directory, "meta.json"), json(data)),
    );
    return this.folderInfo(path, data.id);
  }

  async updateFolder(
    ws: string,
    id: string,
    base: unknown,
    name: unknown,
    parentId: unknown,
  ) {
    const path = await this.folder(ws, id);
    const { metaRevision, ...data } = await metadata(path, id);
    checkRevision(base, metaRevision, "metadata-conflict");
    if (name !== undefined) {
      data.name = checkName(name);
    }
    if (parentId !== undefined) {
      data.folderId = await this.folderDestination(ws, parentId, id);
    }
    data.renamedAt = new Date().toISOString();
    await writeFile(join(path, "meta.json"), json(data));
    return this.folderInfo(path, id);
  }

  async deleteFolder(ws: string, id: string, base: unknown) {
    const path = await this.folder(ws, id);
    const data = await metadata(path, id);
    checkRevision(base, data.metaRevision, "metadata-conflict");
    if (
      (await this.listFolders(ws)).some((folder) => folder.parentId === id) ||
      (await this.listDocuments(ws)).some((doc) => doc.folderId === id)
    ) {
      throw new StoreError(
        409,
        "folder-not-empty",
        "Move or remove the folder’s contents first.",
      );
    }
    const temporary = join(dirname(path), `.tmp-${randomUUID()}`);
    await move(path, temporary);
    await rm(temporary, { recursive: true });
  }

  private async trash(ws?: string) {
    const path = join(ws ? await this.workspace(ws) : this.root, ".trash");
    await expectType(path, "directory");
    return path;
  }

  async listWorkspaces() {
    const ids = await activeIds(join(this.root, "workspaces"));
    return Promise.all(
      ids.map(async (id) => ({
        ...(await metadata(await this.workspace(id), id)),
        docCount: (await activeIds(await this.documents(id))).length,
      })),
    );
  }

  async backupWorkspaces() {
    const ids = await activeIds(join(this.root, "workspaces"));
    return Promise.all(
      ids.map(async (id) => metadata(await this.workspace(id), id)),
    );
  }

  async backupLayout(ws: string) {
    const docs = await this.documents(ws);
    const ids = await activeIds(docs);
    return {
      folders: await this.listFolders(ws),
      documents: await Promise.all(
        ids.map(async (id) => metadata(await this.document(ws, id), id)),
      ),
    };
  }

  async backupScene(ws: string, doc: string) {
    const path = join(await this.document(ws, doc), "scene.excalidraw");
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      if (!(await file.stat()).isFile()) {
        throw new Error("Invalid scene file.");
      }
      const bytes = await file.readFile();
      checkScene(JSON.parse(bytes.toString()));
      return bytes;
    } finally {
      await file.close();
    }
  }

  async createWorkspace(name: unknown) {
    const data = makeMetadata(randomUUID(), name);
    const path = join(this.root, "workspaces", data.id);
    await expectType(dirname(path), "directory");
    await publishDirectory(path, async (directory) => {
      await mkdir(join(directory, "docs"), { mode: 0o700 });
      await mkdir(join(directory, "folders"), { mode: 0o700 });
      await mkdir(join(directory, ".trash"), { mode: 0o700 });
      await writeFile(join(directory, "meta.json"), json(data));
    });
    return { ...(await metadata(path, data.id)), docCount: 0 };
  }

  private async documentInfo(ws: string, path: string, id: string) {
    const data = await metadata(path, id);
    const scene = await expectType(join(path, "scene.excalidraw"), "file");
    const folders = data.folderId ? await this.folders(ws) : null;
    const folderId =
      folders && data.folderId && (await exists(join(folders, data.folderId)))
        ? data.folderId
        : null;
    return {
      ...data,
      folderId,
      updatedAt: new Date(
        Math.max(
          scene.mtimeMs,
          Date.parse(data.renamedAt),
          Date.parse(data.createdAt),
        ),
      ).toISOString(),
    };
  }

  async listDocuments(ws: string) {
    const ids = await activeIds(await this.documents(ws));
    return Promise.all(
      ids.map(async (id) =>
        this.documentInfo(ws, await this.document(ws, id), id),
      ),
    );
  }

  async createDocument(
    ws: string,
    name: unknown,
    scene: unknown = emptyScene,
    folderId?: unknown,
  ) {
    const data = makeMetadata(randomUUID(), name);
    data.folderId = await this.folderDestination(ws, folderId);
    const content = json(checkScene(scene));
    const path = join(await this.documents(ws), data.id);
    await publishDirectory(path, async (directory) => {
      await writeFile(join(directory, "meta.json"), json(data));
      await writeFile(join(directory, "scene.excalidraw"), content);
    });
    return {
      doc: await this.documentInfo(ws, path, data.id),
      revision: revision(content),
    };
  }

  async readDocument(ws: string, doc: string) {
    const path = await this.document(ws, doc);
    const bytes = await readChecked(join(path, "scene.excalidraw"));
    return {
      doc: await this.documentInfo(ws, path, doc),
      scene: checkScene(JSON.parse(bytes.toString())),
      revision: revision(bytes),
    };
  }

  async saveDocument(ws: string, doc: string, base: unknown, scene: unknown) {
    const content = json(checkScene(scene));
    const path = await this.document(ws, doc);
    const target = join(path, "scene.excalidraw");
    const current = revision(await readChecked(target));
    checkRevision(base, current, "content-conflict");
    const next = revision(content);
    if (current !== next) {
      await writeFile(target, content);
    }
    return {
      revision: next,
      updatedAt: (await this.documentInfo(ws, path, doc)).updatedAt,
    };
  }

  async renameResource(
    ws: string,
    doc: string | undefined,
    base: unknown,
    name: unknown,
    folderId?: unknown,
  ) {
    const path = doc ? await this.document(ws, doc) : await this.workspace(ws);
    const { metaRevision, ...data } = await metadata(path, doc ?? ws);
    checkRevision(base, metaRevision, "metadata-conflict");
    if (name !== undefined || !doc) {
      data.name = checkName(name);
    }
    if (doc && folderId !== undefined) {
      data.folderId = await this.folderDestination(ws, folderId);
    }
    data.renamedAt = new Date().toISOString();
    await writeFile(join(path, "meta.json"), json(data));
    return doc
      ? this.documentInfo(ws, path, doc)
      : {
          ...(await metadata(path, ws)),
          docCount: (await activeIds(await this.documents(ws))).length,
        };
  }

  async deleteResource(
    ws: string,
    doc: string | undefined,
    base: unknown,
    contentBase?: unknown,
  ) {
    const path = doc ? await this.document(ws, doc) : await this.workspace(ws);
    const id = doc ?? ws;
    checkRevision(
      base,
      (await metadata(path, id)).metaRevision,
      "metadata-conflict",
    );
    if (doc) {
      const bytes = await readChecked(join(path, "scene.excalidraw"));
      checkRevision(contentBase, revision(bytes), "content-conflict");
    } else if ((await activeIds(await this.documents(ws))).length) {
      throw new StoreError(
        409,
        "workspace-not-empty",
        "Move active documents to the trash first.",
      );
    }
    const trash = await this.trash(doc ? ws : undefined);
    await move(path, join(trash, `${id}.${Date.now()}.${randomUUID()}`));
  }

  private async trashEntries(ws?: string) {
    const directory = await this.trash(ws);
    const entries = await readdir(directory, { withFileTypes: true });
    return entries.flatMap((entry) => {
      const [id, time, trashId, extra] = entry.name.split(".");
      if (
        extra !== undefined ||
        !entry.isDirectory() ||
        !uuidPattern.test(id) ||
        !/^\d{13}$/.test(time) ||
        !uuidPattern.test(trashId)
      ) {
        return [];
      }
      const deletedAt = Number(time);
      return [
        {
          id,
          trashId,
          deletedAt,
          expiresAt: deletedAt + retentionMs,
          path: join(directory, entry.name),
        },
      ];
    });
  }

  async listTrash(ws?: string) {
    const entries = await this.trashEntries(ws);
    return Promise.all(
      entries.map(async ({ path, ...entry }) => ({
        ...entry,
        name: (await metadata(path, entry.id)).name,
      })),
    );
  }

  async restore(trashId: string, ws?: string) {
    checkId(trashId);
    const entry = (await this.trashEntries(ws)).find(
      (item) => item.trashId === trashId,
    );
    if (!entry || Date.now() >= entry.expiresAt) {
      throw new StoreError(
        404,
        "trash-not-found",
        "Trash entry is unavailable.",
      );
    }
    const parent = ws
      ? await this.documents(ws)
      : join(this.root, "workspaces");
    await expectType(parent, "directory");
    const target = join(parent, entry.id);
    if (await exists(target)) {
      throw new StoreError(
        409,
        "restore-target-exists",
        "The original ID is in use.",
      );
    }
    await this.checkTrashEntry(entry.path, entry.id, !!ws);
    await move(entry.path, target);
    return ws
      ? this.documentInfo(ws, target, entry.id)
      : {
          ...(await metadata(target, entry.id)),
          docCount: (await activeIds(await this.documents(entry.id))).length,
        };
  }

  private async checkTrashEntry(path: string, id: string, isDocument: boolean) {
    await metadata(path, id);
    if (isDocument) {
      await expectType(join(path, "scene.excalidraw"), "file");
    } else {
      await expectType(join(path, "docs"), "directory");
      await expectType(join(path, ".trash"), "directory");
    }
  }

  async purgeExpired(now = Date.now()) {
    const scopes = [
      undefined,
      ...(await activeIds(join(this.root, "workspaces"))),
    ];
    for (const ws of scopes) {
      for (const entry of await this.trashEntries(ws)) {
        if (entry.expiresAt <= now) {
          try {
            await this.checkTrashEntry(entry.path, entry.id, !!ws);
          } catch {
            // Leave damaged entries available for manual recovery.
            continue;
          }
          await rm(entry.path, { recursive: true });
          await syncDirectory(dirname(entry.path));
        }
      }
    }
  }
}
