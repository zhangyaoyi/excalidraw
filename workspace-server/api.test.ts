import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { test } from "node:test";

import { createApp } from "./api.ts";
import { WorkspaceStore, retentionMs } from "./store.ts";

test("workspace API persists documents and serializes conflicting changes", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "excalidraw-workspace-"));
  const store = new WorkspaceStore(root);
  await assert.rejects(store.initialize(false), { code: "ENOENT" });
  await store.initialize(true);
  const origin = "http://localhost:3001";
  const hosts = new Set<string>();
  let changes = 0;
  const server = createApp(store, {
    hosts,
    origins: new Set([origin]),
    token: "test",
    onWrite: () => {
      changes++;
      if (changes === 1) {
        throw new Error("Backup callback failed");
      }
    },
  }).listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise<void>((done) => server.close(() => done()));
    await rm(root, { recursive: true, force: true });
  });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api`;
  hosts.add(`127.0.0.1:${address.port}`);
  const request = (
    path: string,
    method = "GET",
    body?: unknown,
    headers = {},
  ) =>
    fetch(base + path, {
      method,
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "X-Workspace-Request": "1",
        "X-Workspace-Store": store.storeId,
        Authorization: "Bearer test",
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  assert.equal(
    (await request("/workspaces", "GET", undefined, { Authorization: "" }))
      .status,
    401,
  );
  assert.equal(
    (
      await request(
        "/workspaces",
        "POST",
        { name: "Team" },
        { Origin: "https://example.org" },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        "/workspaces",
        "POST",
        { name: "Team" },
        { "X-Workspace-Store": "wrong" },
      )
    ).status,
    409,
  );

  const workspace = await request("/workspaces", "POST", { name: "Team" });
  assert.equal(workspace.status, 201);
  assert.equal(changes, 1);
  assert.equal(
    (await request("/backup", "GET", undefined, { Authorization: "" })).status,
    401,
  );
  assert.deepEqual(await (await request("/backup")).json(), {
    enabled: false,
    state: "idle",
    lastPushAt: null,
    lastError: null,
  });
  const ws = await workspace.json();
  const wsPath = `/workspaces/${ws.id}`;
  const created = await request(`${wsPath}/docs`, "POST", { name: "Drawing" });
  assert.equal(created.status, 201);
  const { doc } = await created.json();
  const docPath = `${wsPath}/docs/${doc.id}`;
  const initial = await (await request(docPath)).json();
  const versions = await Promise.all(
    ["#fff", "#333"].map((color) =>
      request(docPath, "PUT", {
        baseRevision: initial.revision,
        scene: { ...initial.scene, appState: { viewBackgroundColor: color } },
      }),
    ),
  );
  assert.deepEqual(
    versions.map((response) => response.status).sort(),
    [200, 409],
  );
  const saved = await (await request(docPath)).json();
  assert.equal(changes, 3);
  const scenePath = join(
    root,
    "workspaces",
    ws.id,
    "docs",
    doc.id,
    "scene.excalidraw",
  );
  assert.deepEqual(JSON.parse(await readFile(scenePath, "utf8")), saved.scene);
  const restarted = new WorkspaceStore(root);
  await restarted.initialize(false);
  assert.deepEqual(await restarted.readDocument(ws.id, doc.id), saved);
  assert.equal(
    (await request(wsPath, "DELETE", { metaRevision: ws.metaRevision })).status,
    409,
  );
  assert.equal(
    (
      await request(docPath, "DELETE", {
        metaRevision: saved.doc.metaRevision,
        baseRevision: initial.revision,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await request(docPath, "DELETE", {
        metaRevision: saved.doc.metaRevision,
        baseRevision: saved.revision,
      })
    ).status,
    204,
  );
  assert.equal(
    (
      await request(docPath, "PUT", {
        baseRevision: saved.revision,
        scene: saved.scene,
      })
    ).status,
    404,
  );
  const {
    entries: [entry],
  } = await (await request(`${wsPath}/trash`)).json();
  await store.run(() => store.purgeExpired(entry.deletedAt + retentionMs - 1));
  assert.equal(
    (await request(`${wsPath}/trash/${entry.trashId}/restore`, "POST", {}))
      .status,
    200,
  );
  assert.deepEqual(await (await request(docPath)).json(), saved);
  await t.test(
    "opens a legacy workspace and organizes documents without rewriting scenes",
    async () => {
      const workspaceDir = join(root, "workspaces", ws.id);
      const metadataPath = join(workspaceDir, "docs", doc.id, "meta.json");
      const legacy = JSON.parse(await readFile(metadataPath, "utf8"));
      delete legacy.folderId;
      await writeFile(metadataPath, JSON.stringify(legacy));
      await rm(join(workspaceDir, "folders"), { recursive: true });

      const foldersPath = `${wsPath}/folders`;
      assert.deepEqual(await (await request(foldersPath)).json(), {
        folders: [],
      });
      const legacyDoc = await (await request(docPath)).json();
      assert.equal(legacyDoc.doc.folderId, null);
      assert.equal(legacyDoc.revision, saved.revision);
      const originalScene = await readFile(scenePath);

      const parentResponse = await request(foldersPath, "POST", {
        name: "Projects",
      });
      assert.equal(parentResponse.status, 201);
      const parent = await parentResponse.json();
      const childResponse = await request(foldersPath, "POST", {
        name: "Sketches",
        parentId: parent.id,
      });
      assert.equal(childResponse.status, 201);
      const child = await childResponse.json();
      assert.equal(child.parentId, parent.id);

      const parentPath = `${foldersPath}/${parent.id}`;
      const childPath = `${foldersPath}/${child.id}`;
      assert.equal(
        (
          await request(parentPath, "PATCH", {
            metaRevision: parent.metaRevision,
            parentId: child.id,
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await request(parentPath, "DELETE", {
            metaRevision: parent.metaRevision,
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await request(docPath, "PATCH", {
            folderId: child.id,
            metaRevision: legacyDoc.doc.metaRevision,
          })
        ).status,
        200,
      );
      const moved = await (await request(docPath)).json();
      assert.equal(moved.doc.folderId, child.id);
      assert.equal(moved.revision, legacyDoc.revision);
      assert.deepEqual(await readFile(scenePath), originalScene);
      assert.equal(
        (
          await request(childPath, "DELETE", {
            metaRevision: child.metaRevision,
          })
        ).status,
        409,
      );

      assert.equal(
        (
          await request(docPath, "DELETE", {
            baseRevision: moved.revision,
            metaRevision: moved.doc.metaRevision,
          })
        ).status,
        204,
      );
      assert.equal(
        (
          await request(childPath, "DELETE", {
            metaRevision: child.metaRevision,
          })
        ).status,
        204,
      );
      const {
        entries: [trashed],
      } = await (await request(`${wsPath}/trash`)).json();
      assert.equal(
        (
          await request(
            `${wsPath}/trash/${trashed.trashId}/restore`,
            "POST",
            {},
          )
        ).status,
        200,
      );
      const restored = await (await request(docPath)).json();
      assert.equal(restored.doc.folderId, null);
      assert.equal(restored.revision, saved.revision);
    },
  );
  const linkId = "ad91264b-e3e0-4094-8b5b-3b992aad0201";
  await symlink(
    join(root, "workspaces", ws.id),
    join(root, "workspaces", linkId),
  );
  assert.equal((await request(`/workspaces/${linkId}/docs`)).status, 500);
  assert.equal((await request("/workspaces/invalid/docs")).status, 400);
});
