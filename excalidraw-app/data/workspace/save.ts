import { WorkspaceRequestError } from "./client";
import { deleteDraft, writeDraft } from "./drafts";

import type { DocumentData, WorkspaceClient } from "./client";

export type SaveStatus = "saved" | "saving" | "pending" | "conflict" | "failed";

export class WorkspaceSave {
  private latest = "";
  private sequence = 0;
  private confirmed = 0;
  private protectedSequence = 0;
  private editedAt = 0;
  private lastDraftAt = 0;
  private draftTimer = 0;
  private saveTimer = 0;
  private retry = 1000;
  private draftQueue = Promise.resolve(true);
  private inFlight: Promise<void> | undefined;
  private blocked = false;
  private disposed = false;
  private uncertain?: { scene: string; sequence: number };
  private retryAt = 0;

  constructor(
    private readonly window: Window,
    private readonly client: WorkspaceClient,
    private readonly path: string,
    private readonly draftKey: string,
    private baseRevision: string,
    private readonly onStatus: (status: SaveStatus, message?: string) => void,
    private readonly onSaved: () => void,
  ) {}

  get dirty() {
    return this.sequence !== this.confirmed;
  }

  get protected() {
    return this.protectedSequence >= this.sequence;
  }

  get scene() {
    return this.latest;
  }

  get revision() {
    return this.baseRevision;
  }

  get generation() {
    return this.sequence;
  }

  isCurrent(generation: number) {
    return !this.disposed && generation === this.sequence;
  }

  mount() {
    this.disposed = false;
  }

  observe(scene: string) {
    if (this.disposed || this.latest === scene) {
      return;
    }
    if (!this.latest) {
      this.latest = scene;
      return;
    }
    if (!this.dirty) {
      this.editedAt = Date.now();
      this.lastDraftAt = Date.now();
    }
    this.latest = scene;
    this.sequence++;
    if (!this.blocked) {
      this.onStatus("pending");
      this.scheduleSave(
        Math.max(0, Math.min(1000, this.editedAt + 5000 - Date.now())),
      );
    }
    this.window.clearTimeout(this.draftTimer);
    this.draftTimer = this.window.setTimeout(
      () => void this.persist(),
      Math.max(0, Math.min(300, this.lastDraftAt + 2000 - Date.now())),
    );
  }

  restore(scene: string) {
    this.latest = scene;
    this.editedAt = Date.now();
    this.sequence++;
    this.onStatus("pending");
    void this.persist();
    this.scheduleSave(1000);
  }

  persist() {
    this.window.clearTimeout(this.draftTimer);
    this.draftQueue = this.draftQueue.then(async () => {
      if (!this.dirty) {
        return true;
      }
      const sequence = this.sequence;
      try {
        this.lastDraftAt = Date.now();
        await writeDraft(this.draftKey, {
          sequence,
          baseRevision: this.baseRevision,
          scene: this.latest,
          updatedAt: this.lastDraftAt,
        });
        this.protectedSequence = sequence;
        return true;
      } catch {
        if (!this.disposed) {
          this.onStatus("failed", "draft");
        }
        return false;
      }
    });
    return this.draftQueue;
  }

  private scheduleSave(ms: number) {
    if (this.disposed) {
      return;
    }
    this.window.clearTimeout(this.saveTimer);
    this.saveTimer = this.window.setTimeout(
      () => void this.save(),
      Math.max(ms, this.retryAt - Date.now()),
    );
  }

  save(retry = false): Promise<void> {
    this.window.clearTimeout(this.saveTimer);
    if (retry) {
      this.blocked = false;
      this.retryAt = 0;
    }
    if (this.inFlight) {
      return this.inFlight;
    }
    if (this.disposed || !this.dirty || this.blocked) {
      return Promise.resolve();
    }
    const sequence = this.sequence;
    const scene = JSON.parse(this.latest);
    const serialized = JSON.stringify(scene);
    this.onStatus("saving");
    let delay = 0;
    this.inFlight = (async () => {
      try {
        if (this.uncertain) {
          const remote = await this.client.request<DocumentData>(this.path);
          if (JSON.stringify(remote.scene) === this.uncertain.scene) {
            this.baseRevision = remote.revision;
            this.confirmed = this.uncertain.sequence;
          }
          this.uncertain = undefined;
        }
        if (sequence !== this.confirmed) {
          this.uncertain = { scene: serialized, sequence };
          const result = await this.client.request<{ revision: string }>(
            this.path,
            "PUT",
            {
              baseRevision: this.baseRevision,
              scene,
            },
          );
          this.baseRevision = result.revision;
          this.confirmed = sequence;
          this.uncertain = undefined;
        }
        this.retry = 1000;
        this.retryAt = 0;
        if (this.dirty) {
          await this.persist();
        } else {
          this.draftQueue = this.draftQueue.then(async () => {
            if (!this.dirty) {
              await deleteDraft(this.draftKey).catch(() => {});
            }
            return true;
          });
        }
        if (!this.disposed) {
          this.onStatus(this.dirty ? "pending" : "saved");
          this.onSaved();
        }
      } catch (error) {
        if (
          error instanceof WorkspaceRequestError &&
          (error.status < 500 || error.status === 507)
        ) {
          this.blocked = true;
          this.uncertain = undefined;
          if (!this.disposed) {
            this.onStatus(
              error.status === 409 ? "conflict" : "failed",
              error.message,
            );
          }
        } else {
          delay = this.retry * (1 + Math.random() * 0.25);
          this.retry = Math.min(this.retry * 2, 30_000);
          this.retryAt = Date.now() + delay;
          if (!this.disposed) {
            this.onStatus("pending");
          }
        }
        void this.persist();
      } finally {
        this.inFlight = undefined;
        if (this.dirty && !this.blocked) {
          this.scheduleSave(delay);
        }
      }
    })();
    return this.inFlight;
  }

  async discard() {
    await this.inFlight;
    this.dispose();
    await this.draftQueue;
    await deleteDraft(this.draftKey);
  }

  dispose() {
    this.disposed = true;
    this.window.clearTimeout(this.draftTimer);
    this.window.clearTimeout(this.saveTimer);
  }
}
