import { timingSafeEqual } from "node:crypto";

import express from "express";

import { disabledBackup } from "./backup.ts";
import { StoreError } from "./store.ts";

import type { Request, Response, NextFunction } from "express";
import type { BackupState } from "./backup.ts";
import type { WorkspaceStore } from "./store.ts";

export function createApp(
  store: WorkspaceStore,
  options: {
    hosts: ReadonlySet<string>;
    origins: ReadonlySet<string>;
    token?: string;
    staticDir?: string;
    onWrite?: () => void;
    backup?: { snapshot(): BackupState };
  },
) {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    if (!options.hosts.has(req.get("host") ?? "")) {
      res.status(403).json({ error: { code: "host-denied" } });
      return;
    }
    next();
  });

  const api = express.Router();
  app.use("/api", api);
  api.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.get("/health", (_req, res) => {
    res.json({
      service: "excalidraw-workspace",
      apiVersion: 1,
      ready: true,
      storeId: store.storeId,
      authRequired: !!options.token,
    });
  });
  api.use((req, _res, next) => {
    if (options.token) {
      const expected = Buffer.from(`Bearer ${options.token}`);
      const actual = Buffer.from(req.get("authorization") ?? "");
      if (
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      ) {
        throw new StoreError(
          401,
          "unauthorized",
          "A valid workspace token is required.",
        );
      }
    }
    if (req.get("x-workspace-store") !== store.storeId) {
      throw new StoreError(
        409,
        "store-changed",
        "The workspace store has changed.",
      );
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      if (
        !options.origins.has(req.get("origin") ?? "") ||
        req.get("x-workspace-request") !== "1"
      ) {
        throw new StoreError(
          403,
          "origin-denied",
          "Workspace changes require a same-origin request.",
        );
      }
      if (!req.is("application/json")) {
        throw new StoreError(
          415,
          "unsupported-media-type",
          "Send an application/json request.",
        );
      }
    }
    next();
  });
  api.use(express.json({ limit: "50mb", inflate: false }));
  api.get("/backup", (_req, res) => {
    res.json(options.backup?.snapshot() ?? disabledBackup);
  });

  type Params = { ws: string; doc: string; folder: string; trashId: string };
  function route(
    method: "get" | "post" | "patch" | "put" | "delete",
    path: string,
    action: (req: Request<Params>) => Promise<unknown>,
  ) {
    api[method](path, async (req: Request<Params>, res: Response) => {
      const result = await store.run(async () => {
        const value = await action(req);
        if (method !== "get") {
          try {
            options.onWrite?.();
          } catch {
            console.error("Workspace backup scheduling failed.");
          }
        }
        return value;
      });
      if (method === "delete") {
        res.sendStatus(204);
      } else {
        const created = method === "post" && !path.endsWith("/restore");
        res.status(created ? 201 : 200).json(result);
      }
    });
  }

  const workspace = "/workspaces/:ws";
  const documents = `${workspace}/docs`;
  const document = `${documents}/:doc`;
  const folders = `${workspace}/folders`;
  const folder = `${folders}/:folder`;
  route("get", folders, async (req) => ({
    folders: await store.listFolders(req.params.ws),
  }));
  route("post", folders, (req) =>
    store.createFolder(req.params.ws, req.body?.name, req.body?.parentId),
  );
  route("patch", folder, (req) =>
    store.updateFolder(
      req.params.ws,
      req.params.folder,
      req.body?.metaRevision,
      req.body?.name,
      req.body?.parentId,
    ),
  );
  route("delete", folder, (req) =>
    store.deleteFolder(
      req.params.ws,
      req.params.folder,
      req.body?.metaRevision,
    ),
  );
  route("get", "/workspaces", async () => ({
    storeId: store.storeId,
    workspaces: await store.listWorkspaces(),
  }));
  route("post", "/workspaces", (req) => store.createWorkspace(req.body?.name));
  route("patch", workspace, (req) =>
    store.renameResource(
      req.params.ws,
      undefined,
      req.body?.metaRevision,
      req.body?.name,
    ),
  );
  route("delete", workspace, (req) =>
    store.deleteResource(req.params.ws, undefined, req.body?.metaRevision),
  );
  route("get", documents, async (req) => ({
    docs: await store.listDocuments(req.params.ws),
  }));
  route("post", documents, (req) =>
    store.createDocument(
      req.params.ws,
      req.body?.name,
      req.body?.scene,
      req.body?.folderId,
    ),
  );
  route("get", document, (req) =>
    store.readDocument(req.params.ws, req.params.doc),
  );
  route("put", document, (req) =>
    store.saveDocument(
      req.params.ws,
      req.params.doc,
      req.body?.baseRevision,
      req.body?.scene,
    ),
  );
  route("patch", document, (req) =>
    store.renameResource(
      req.params.ws,
      req.params.doc,
      req.body?.metaRevision,
      req.body?.name,
      req.body?.folderId,
    ),
  );
  route("delete", document, (req) =>
    store.deleteResource(
      req.params.ws,
      req.params.doc,
      req.body?.metaRevision,
      req.body?.baseRevision,
    ),
  );
  route("get", "/trash", async () => ({ entries: await store.listTrash() }));
  route("get", `${workspace}/trash`, async (req) => ({
    entries: await store.listTrash(req.params.ws),
  }));
  route("post", "/trash/:trashId/restore", (req) =>
    store.restore(req.params.trashId),
  );
  route("post", `${workspace}/trash/:trashId/restore`, (req) =>
    store.restore(req.params.trashId, req.params.ws),
  );
  api.use(() => {
    throw new StoreError(404, "not-found", "Workspace endpoint not found.");
  });
  api.use(
    (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
      const cause = error as NodeJS.ErrnoException & { status?: number };
      const response =
        error instanceof StoreError
          ? error
          : {
              ENOENT: new StoreError(
                404,
                "not-found",
                "Workspace or document not found.",
              ),
              ENOSPC: new StoreError(
                507,
                "storage-full",
                "Workspace storage is full.",
              ),
              EDQUOT: new StoreError(
                507,
                "storage-full",
                "Workspace storage quota exceeded.",
              ),
            }[cause.code ?? ""] ??
            (cause.status === 413
              ? new StoreError(
                  413,
                  "request-too-large",
                  "Workspace requests are limited to 50 MiB.",
                )
              : cause.status && cause.status >= 400 && cause.status < 500
              ? new StoreError(
                  cause.status,
                  "invalid-request",
                  "Invalid workspace request.",
                )
              : new StoreError(
                  500,
                  "storage-error",
                  "Workspace storage operation failed.",
                ));
      if (response.status === 500) {
        console.error("Workspace storage error", cause.code ?? response.code);
      }
      res.status(response.status).json({
        error: { code: response.code, message: response.message },
        currentRevision: response.currentRevision,
      });
    },
  );

  if (options.staticDir) {
    const staticDir = options.staticDir;
    app.use(express.static(staticDir, { dotfiles: "deny" }));
    app.get("/excalidraw-plus-export", (_req, res) =>
      res.sendFile("index.html", { root: staticDir }),
    );
  }
  return app;
}
