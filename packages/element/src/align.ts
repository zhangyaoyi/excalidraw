import { DEFAULT_CENTER_ALIGNMENT_DISTANCE } from "@excalidraw/common";

import { moveFrameArrows, updateBoundElements } from "./binding";
import { getCommonBoundingBox } from "./bounds";
import { getMaximumGroups, getSelectedElementsByGroup } from "./groups";

import { getNonDeletedElements } from "./sceneElements";
import {
  isArrowBoundToElement,
  isArrowElement,
  isBoundToContainer,
  isFrameLikeElement,
} from "./typeChecks";

import type { RenderEnvironment } from "./renderEnvironment";
import type { Scene } from "./Scene";

import type { BoundingBox } from "./bounds";
import type { ExcalidrawElement, NonDeletedExcalidrawElement } from "./types";
import type { ElementsState } from "./types";

export interface Alignment {
  position: "start" | "center" | "end";
  axis: "x" | "y";
}

// Scene units keep the result independent of zoom and viewport position.
const isPositiveDistance = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

export const parseCenterAlignmentDistance = (raw: string): number | null => {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const value = Number(trimmed);
  return isPositiveDistance(value) ? value : null;
};

export const normalizeCenterAlignmentDistance = (value: unknown): number =>
  isPositiveDistance(value) ? value : DEFAULT_CENTER_ALIGNMENT_DISTANCE;

const isBoundArrow = (element: ExcalidrawElement) =>
  isArrowElement(element) && isArrowBoundToElement(element);

export const alignCanvasCenters = (
  scene: Scene,
  renderEnvironment?: RenderEnvironment,
  maxDistance: number = DEFAULT_CENTER_ALIGNMENT_DISTANCE,
): boolean => {
  const threshold = normalizeCenterAlignmentDistance(maxDistance);
  const elementsMap = scene.getNonDeletedElementsMap();
  const roots: NonDeletedExcalidrawElement[] = [];
  const frameChildren = new Map<string, NonDeletedExcalidrawElement[]>();
  for (const element of elementsMap.values()) {
    const parent = element.frameId && elementsMap.get(element.frameId);
    if (parent && isFrameLikeElement(parent)) {
      const children = frameChildren.get(parent.id);
      if (children) {
        children.push(element);
      } else {
        frameChildren.set(parent.id, [element]);
      }
    } else if (!isBoundToContainer(element)) {
      roots.push(element);
    }
  }

  const units = getMaximumGroups(roots, elementsMap).flatMap((group) => {
    const outlines = group.filter(
      (element) => !isBoundToContainer(element) && !isBoundArrow(element),
    );
    const members = new Set(group);
    for (const element of members) {
      if (isFrameLikeElement(element)) {
        frameChildren.get(element.id)?.forEach((child) => members.add(child));
      }
    }
    if (
      outlines.length === 0 ||
      [...members].some((element) => element.locked)
    ) {
      return [];
    }
    const { midX, midY } = getCommonBoundingBox(outlines);
    return [{ members, center: { x: midX, y: midY }, offset: { x: 0, y: 0 } }];
  });

  for (const axis of ["x", "y"] as const) {
    // Anchor each lane at its first center. This bounds motion and avoids
    // joining a chain of nearby centers into one lane across the canvas.
    const sorted = [...units].sort((a, b) => a.center[axis] - b.center[axis]);
    let anchor = -Infinity;
    for (const unit of sorted) {
      const center = unit.center[axis];
      if (center - anchor > threshold) {
        anchor = center;
      }
      unit.offset[axis] = anchor - center;
    }
  }

  const movedElements: NonDeletedExcalidrawElement[] = [];
  const movedArrows: NonDeletedExcalidrawElement[] = [];
  const arrowsToReattach = new Map<string, { x: number; y: number }>();

  for (const { members, offset } of units) {
    if (offset.x === 0 && offset.y === 0) {
      continue;
    }
    for (const element of members) {
      if (isBoundArrow(element)) {
        movedArrows.push(element);
        arrowsToReattach.set(element.id, offset);
      } else if (
        !isBoundToContainer(element) ||
        !isArrowElement(elementsMap.get(element.containerId))
      ) {
        movedElements.push(
          scene.mutateElement(element, {
            x: element.x + offset.x,
            y: element.y + offset.y,
          }),
        );
      }
    }
  }

  // Connectors are updated after every shape has reached its final position.
  for (const element of movedElements) {
    updateBoundElements(element, scene, {
      simultaneouslyUpdated: movedArrows,
      renderEnvironment,
    });
  }
  for (const [id, offset] of arrowsToReattach) {
    moveFrameArrows(new Set([id]), offset, scene, { renderEnvironment });
  }
  return movedElements.length > 0;
};

export const alignElements = (
  selectedElements: NonDeletedExcalidrawElement[],
  alignment: Alignment,
  scene: Scene,
  appState: Readonly<
    Pick<ElementsState, "selectedGroupIds" | "editingGroupId">
  >,
  /** measures the labels of the bound arrows the alignment moves */
  renderEnvironment?: RenderEnvironment,
): NonDeletedExcalidrawElement[] => {
  const groups = getSelectedElementsByGroup(
    selectedElements,
    scene.getNonDeletedElementsMap(),
    appState,
  ).map(getNonDeletedElements); // Nothing to align on deleted elements
  const selectionBoundingBox = getCommonBoundingBox(selectedElements);

  return groups.flatMap((group) => {
    const translation = calculateTranslation(
      group,
      selectionBoundingBox,
      alignment,
    );
    return group.map((element) => {
      // update element
      const updatedEle = scene.mutateElement(element, {
        x: element.x + translation.x,
        y: element.y + translation.y,
      });

      // update bound elements
      updateBoundElements(element, scene, {
        simultaneouslyUpdated: group,
        renderEnvironment,
      });
      return updatedEle;
    });
  });
};

const calculateTranslation = (
  group: readonly ExcalidrawElement[],
  selectionBoundingBox: BoundingBox,
  { axis, position }: Alignment,
): { x: number; y: number } => {
  const groupBoundingBox = getCommonBoundingBox(group);

  const [min, max]: ["minX" | "minY", "maxX" | "maxY"] =
    axis === "x" ? ["minX", "maxX"] : ["minY", "maxY"];

  const noTranslation = { x: 0, y: 0 };
  if (position === "start") {
    return {
      ...noTranslation,
      [axis]: selectionBoundingBox[min] - groupBoundingBox[min],
    };
  } else if (position === "end") {
    return {
      ...noTranslation,
      [axis]: selectionBoundingBox[max] - groupBoundingBox[max],
    };
  } // else if (position === "center") {
  return {
    ...noTranslation,
    [axis]:
      (selectionBoundingBox[min] + selectionBoundingBox[max]) / 2 -
      (groupBoundingBox[min] + groupBoundingBox[max]) / 2,
  };
};
