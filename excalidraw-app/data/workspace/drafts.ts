import { createStore, del, getMany, keys, set, update } from "idb-keyval";

const draftStore = createStore("excalidraw-workspace-drafts", "drafts");

export type Draft = {
  baseRevision: string;
  scene: string;
  sequence: number;
  updatedAt: number;
};

export const draftPrefix = (storeId: string, path: string) =>
  `${storeId}:${path}:`;

export const writeDraft = (key: string, value: Draft) =>
  set(key, value, draftStore);
export const deleteDraft = (key: string) => del(key, draftStore);

export const clearDraftIfUnchanged = (key: string, sequence: number) =>
  update<Draft | undefined>(
    key,
    (draft) => (draft?.sequence === sequence ? undefined : draft),
    draftStore,
  );

export const readDrafts = async (path: string) => {
  const matching = (await keys<string>(draftStore)).filter(
    (key) => key.split(":")[1] === path,
  );
  const drafts = await getMany<Draft>(matching, draftStore);
  return matching
    .flatMap((key, index) => (drafts[index] ? [{ ...drafts[index], key }] : []))
    .sort((a, b) => b.updatedAt - a.updatedAt);
};
