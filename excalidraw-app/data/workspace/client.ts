import type { ExportedDataState } from "@excalidraw/excalidraw/data/types";

export const workspaceBuild =
  import.meta.env.VITE_APP_WORKSPACE_ENABLED === "true";

const withTimeoutSignal = (
  signal: AbortSignal | undefined,
  timeoutMs: number,
) => {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!signal) {
    return timeout;
  }
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([signal, timeout]);
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted || timeout.aborted) {
    controller.abort();
  } else {
    signal.addEventListener("abort", abort, { once: true });
    timeout.addEventListener("abort", abort, { once: true });
  }
  return controller.signal;
};

export const workspaceHealth = async (
  ownerWindow: Window,
  signal?: AbortSignal,
) => {
  const response = await ownerWindow.fetch("/api/health", {
    cache: "no-store",
    signal: withTimeoutSignal(signal, 5000),
  });
  if (
    !response.ok ||
    !response.headers.get("content-type")?.startsWith("application/json")
  ) {
    throw new Error("Workspace service unavailable.");
  }
  const data = await response.json();
  if (
    data?.service !== "excalidraw-workspace" ||
    data.apiVersion !== 1 ||
    data.ready !== true ||
    typeof data.storeId !== "string" ||
    typeof data.authRequired !== "boolean"
  ) {
    throw new Error("Workspace service unavailable.");
  }
  return {
    storeId: data.storeId as string,
    authRequired: data.authRequired as boolean,
  };
};

export type Resource = {
  id: string;
  name: string;
  metaRevision: string;
  createdAt: string;
};

export type Workspace = Resource & { docCount: number };
export type WorkspaceDocument = Resource & {
  updatedAt: string;
  folderId: string | null;
};
export type WorkspaceFolder = Resource & { parentId: string | null };
export type DocumentData = {
  doc: WorkspaceDocument;
  revision: string;
  scene: ExportedDataState;
};
export type BackupStatus = {
  enabled: boolean;
  state: "idle" | "pending" | "syncing" | "error";
  lastPushAt: string | null;
  lastError: string | null;
  webUrl?: string;
};
export type TrashEntry = {
  id: string;
  name: string;
  trashId: string;
  deletedAt: number;
  expiresAt: number;
};

export const workspacePath = (workspace: string) =>
  `/workspaces/${encodeURIComponent(workspace)}`;
export const documentsPath = (workspace: string) =>
  `${workspacePath(workspace)}/docs`;
export const foldersPath = (workspace: string) =>
  `${workspacePath(workspace)}/folders`;
export const folderPath = (workspace: string, folder: string) =>
  `${foldersPath(workspace)}/${encodeURIComponent(folder)}`;
export const documentPath = (workspace: string, document: string) =>
  `${documentsPath(workspace)}/${encodeURIComponent(document)}`;

export class WorkspaceRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export class WorkspaceClient {
  constructor(
    private readonly ownerWindow: Window,
    readonly storeId: string,
    private readonly token: string,
  ) {}

  async backupStatus(signal?: AbortSignal): Promise<BackupStatus> {
    const data = await this.request<Partial<BackupStatus> | null>(
      "/backup",
      "GET",
      undefined,
      signal,
    );
    if (
      typeof data?.enabled !== "boolean" ||
      (data.state !== "idle" &&
        data.state !== "pending" &&
        data.state !== "syncing" &&
        data.state !== "error") ||
      (data.lastPushAt !== null &&
        (typeof data.lastPushAt !== "string" ||
          !Number.isFinite(Date.parse(data.lastPushAt)))) ||
      (data.lastError !== null && typeof data.lastError !== "string")
    ) {
      throw new Error("Workspace service unavailable.");
    }
    const status: BackupStatus = {
      enabled: data.enabled,
      state: data.state,
      lastPushAt: data.lastPushAt,
      lastError: data.lastError,
    };
    if (typeof data.webUrl === "string") {
      const owner = this.ownerWindow as Window & typeof globalThis;
      try {
        const url = new owner.URL(data.webUrl);
        if (
          (url.protocol === "https:" || url.protocol === "http:") &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash
        ) {
          status.webUrl = url.href;
        }
      } catch {
        // The link is optional and does not affect the backup status.
      }
    }
    return status;
  }

  async request<T>(
    path: string,
    method = "GET",
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await this.ownerWindow.fetch(`/api${path}`, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      signal: withTimeoutSignal(signal, 30_000),
      headers: {
        "X-Workspace-Store": this.storeId,
        "X-Workspace-Request": "1",
        ...(this.token && { Authorization: `Bearer ${this.token}` }),
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 204) {
      return undefined as T;
    }
    if (!response.headers.get("content-type")?.startsWith("application/json")) {
      throw new WorkspaceRequestError(
        503,
        "unavailable",
        "Workspace service unavailable.",
      );
    }
    const data = await response.json();
    if (!response.ok) {
      throw new WorkspaceRequestError(
        response.status,
        data.error?.code,
        data.error?.message,
      );
    }
    return data;
  }
}

export const workspaceHash = (ws?: string, doc?: string) =>
  ws ? `#ws=${ws}${doc ? `,${doc}` : ""}` : "#ws";

export const isWorkspaceHash = (hash: string) =>
  hash === "#ws" || hash.startsWith("#ws=");

export const normalizeWorkspaceHash = (hash: string) =>
  hash === "" || hash === "#" || hash === "#local" ? workspaceHash() : hash;
