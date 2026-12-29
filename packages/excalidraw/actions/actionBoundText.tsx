import {
  BOUND_TEXT_PADDING,
  KEYS,
  ROUNDNESS,
  STICKY_NOTE_BODY_INSET_Y,
  STICKY_NOTE_MIN_SIZE,
  STICKY_NOTE_PADDING,
  TEXT_ALIGN,
  VERTICAL_ALIGN,
  arrayToMap,
  getFontString,
  isTransparent,
  matchKey,
} from "@excalidraw/common";
import {
  containerGrowsWithBoundText,
  getContainerElement,
  getOriginalContainerHeightFromCache,
  getTextAnchorRatios,
  isBoundToContainer,
  isNonDeletedElement,
  measureText,
  resetOriginalContainerCache,
  updateBoundElements,
  updateOriginalContainerCache,
  wrapText,
} from "@excalidraw/element";

import {
  DEFAULT_BOUND_TEXT_LABEL_POSITION,
  computeBoundTextPosition,
  computeContainerDimensionForBoundText,
  getBoundTextAngle,
  getBoundTextElement,
  getBoundTextMaxWidth,
  normalizeStickyNoteFontSize,
  redrawTextBoundingBox,
  updateStickyNoteLayout,
} from "@excalidraw/element";

import {
  hasBoundTextElement,
  isArrowElement,
  isStickyNoteElement,
  isTextBindableContainer,
  isTextElement,
  isUsingAdaptiveRadius,
} from "@excalidraw/element";

import { getNonDeletedElements } from "@excalidraw/element";

import { syncMovedIndices } from "@excalidraw/element";

import { newElement } from "@excalidraw/element";

import { CaptureUpdateAction } from "@excalidraw/history";

import { pointFrom, pointRotateRads } from "@excalidraw/math";

import type {
  ElementsMap,
  ExcalidrawElement,
  ExcalidrawLinearElement,
  ExcalidrawTextContainer,
  ExcalidrawTextElement,
  ExcalidrawTextElementWithContainer,
  NonDeleted,
  NonDeletedExcalidrawElement,
} from "@excalidraw/element/types";

import type { Mutable } from "@excalidraw/common/utility-types";

import type { GlobalPoint, Radians } from "@excalidraw/math";

import { getDefaultAppState } from "../appState";
import { getSelectionStateForElements } from "../components/App.selection";

import {
  textAutoResizeIcon,
  textInContainerIcon,
  unbindTextIcon,
} from "../components/icons";

import { register } from "./register";

import type { ActionResult } from "./types";
import type { AppClassProperties, AppState } from "../types";

/**
 * Frees the container's text as it rendered (wrapped the same, at a fixed
 * width), the container going back to the height it had without it.
 */
export const unbindTextFromContainer = (
  container: ExcalidrawElement,
  boundTextElement: ExcalidrawTextElementWithContainer,
  app: AppClassProperties,
) => {
  const { scene } = app;
  const originalContainerHeight = getOriginalContainerHeightFromCache(
    container.id,
  );
  resetOriginalContainerCache(container.id);

  const { x, y } = computeBoundTextPosition(
    container,
    boundTextElement,
    scene.getNonDeletedElementsMap(),
  );
  scene.mutateElement(boundTextElement as ExcalidrawTextElement, {
    containerId: null,
    autoResize: false,
    baseFontSize: null,
    x,
    y,
    labelPosition: null,
  });
  scene.mutateElement(container, {
    boundElements: container.boundElements?.filter(
      (ele) => ele.id !== boundTextElement.id,
    ),
  });

  if (isStickyNoteElement(container)) {
    // an empty note sits at its base height; bound arrows follow
    updateStickyNoteLayout(container, scene, {
      renderEnvironment: app.renderEnvironment,
    });
  } else if (originalContainerHeight) {
    scene.mutateElement(container, { height: originalContainerHeight });
  }
};

export const actionUnbindText = register({
  name: "unbindText",
  label: "labels.unbindText",
  icon: unbindTextIcon,
  trackEvent: { category: "element" },
  predicate: (elements, appState, _, app) => {
    const selectedElements = app.scene.getSelectedElements(appState);

    return selectedElements.some((element) => hasBoundTextElement(element));
  },
  perform: (elements, appState, _, app) => {
    const selectedElements = app.scene.getSelectedElements(appState);
    const elementsMap = app.scene.getNonDeletedElementsMap();
    const freedTextElements: NonDeletedExcalidrawElement[] = [];
    selectedElements.forEach((element) => {
      const boundTextElement = getBoundTextElement(element, elementsMap);
      if (boundTextElement) {
        freedTextElements.push(boundTextElement);
        unbindTextFromContainer(element, boundTextElement, app);
      }
    });
    return {
      elements,
      appState: {
        ...appState,
        // the freed texts stay selected along with their former containers
        ...getSelectionStateForElements(
          [...selectedElements, ...freedTextElements],
          getNonDeletedElements(elements),
          appState,
        ),
      },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    };
  },
});

/** whether the selection is a text and a (label-less) container to bind it to */
const canBindSelectedText = (
  selectedElements: readonly NonDeletedExcalidrawElement[],
  app: AppClassProperties,
) => {
  if (selectedElements.length === 2) {
    const textElement =
      isTextElement(selectedElements[0]) || isTextElement(selectedElements[1]);

    let bindingContainer;
    if (isTextBindableContainer(selectedElements[0])) {
      bindingContainer = selectedElements[0];
    } else if (isTextBindableContainer(selectedElements[1])) {
      bindingContainer = selectedElements[1];
    }
    if (
      textElement &&
      bindingContainer &&
      getBoundTextElement(
        bindingContainer,
        app.scene.getNonDeletedElementsMap(),
      ) === null
    ) {
      return true;
    }
  }
  return false;
};

export const actionBindText = register({
  name: "bindText",
  label: "labels.bindText",
  icon: textInContainerIcon,
  trackEvent: { category: "element" },
  predicate: (elements, appState, _, app) =>
    canBindSelectedText(app.scene.getSelectedElements(appState), app),
  perform: (elements, appState, _, app) => {
    const selectedElements = app.scene.getSelectedElements(appState);

    let textElement: ExcalidrawTextElement;
    let container: NonDeleted<ExcalidrawTextContainer>;

    if (
      isTextElement(selectedElements[0]) &&
      isTextBindableContainer(selectedElements[1])
    ) {
      textElement = selectedElements[0];
      container = selectedElements[1];
    } else {
      textElement = selectedElements[1] as ExcalidrawTextElement;
      container = selectedElements[0] as NonDeleted<ExcalidrawTextContainer>;
    }

    return bindTextToContainer(elements, appState, textElement, container, app);
  },
});

/**
 * A note and its label share one ink: the text the user styled wins, unless it
 * is transparent (a note's label never is).
 */
export const getStickyNoteInk = (
  textElement: ExcalidrawTextElement,
  container: ExcalidrawElement,
) =>
  isStickyNoteElement(container)
    ? isTransparent(textElement.strokeColor)
      ? container.strokeColor
      : textElement.strokeColor
    : null;

/** binds the text to the (label-less) container, selecting the container */
export const bindTextToContainer = (
  elements: readonly ExcalidrawElement[],
  appState: Readonly<AppState>,
  textElement: ExcalidrawTextElement,
  container: NonDeleted<ExcalidrawTextContainer>,
  app: AppClassProperties,
): ActionResult => {
  const stickyInk = getStickyNoteInk(textElement, container);
  app.scene.mutateElement(textElement, {
    containerId: container.id,
    verticalAlign: VERTICAL_ALIGN.MIDDLE,
    textAlign: TEXT_ALIGN.CENTER,
    autoResize: true,
    angle: (isArrowElement(container) ? 0 : container?.angle ?? 0) as Radians,
    labelPosition: isArrowElement(container)
      ? DEFAULT_BOUND_TEXT_LABEL_POSITION
      : null,
    ...(stickyInk
      ? {
          baseFontSize: normalizeStickyNoteFontSize(
            textElement.baseFontSize ?? textElement.fontSize,
          ),
          strokeColor: stickyInk,
        }
      : null),
  });
  app.scene.mutateElement(container, {
    boundElements: (container.boundElements || []).concat({
      type: "text",
      id: textElement.id,
    }),
    // the footer paints with the note's ink
    ...(stickyInk ? { strokeColor: stickyInk } : null),
  });
  const originalContainerHeight = container.height;
  redrawTextBoundingBox(
    textElement,
    container,
    app.scene,
    app.renderEnvironment,
  );
  // overwritting the cache with original container height so
  // it can be restored when unbind
  updateOriginalContainerCache(container.id, originalContainerHeight);

  const nextElements = pushTextAboveContainer(elements, container, textElement);

  return {
    elements: nextElements,
    appState: {
      ...appState,
      // with the line editor of an arrow
      ...getSelectionStateForElements(
        [container],
        getNonDeletedElements(nextElements),
        appState,
      ),
    },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  };
};

export const pushTextAboveContainer = (
  elements: readonly ExcalidrawElement[],
  container: ExcalidrawElement,
  textElement: ExcalidrawTextElement,
) => {
  const updatedElements = elements.slice();
  const textElementIndex = updatedElements.findIndex(
    (ele) => ele.id === textElement.id,
  );
  updatedElements.splice(textElementIndex, 1);

  const containerIndex = updatedElements.findIndex(
    (ele) => ele.id === container.id,
  );
  updatedElements.splice(containerIndex + 1, 0, textElement);
  syncMovedIndices(updatedElements, arrayToMap([container, textElement]));

  return updatedElements;
};

export const pushContainerBelowText = (
  elements: readonly ExcalidrawElement[],
  container: ExcalidrawElement,
  textElement: ExcalidrawTextElement,
) => {
  const updatedElements = elements.slice();
  const containerIndex = updatedElements.findIndex(
    (ele) => ele.id === container.id,
  );
  updatedElements.splice(containerIndex, 1);

  const textElementIndex = updatedElements.findIndex(
    (ele) => ele.id === textElement.id,
  );
  updatedElements.splice(textElementIndex, 0, container);
  syncMovedIndices(updatedElements, arrayToMap([container, textElement]));

  return updatedElements;
};

export const actionWrapTextInContainer = register({
  name: "wrapTextInContainer",
  label: "labels.createContainerFromText",
  icon: textInContainerIcon,
  trackEvent: { category: "element" },
  predicate: (elements, appState, _, app) => {
    const selectedElements = app.scene.getSelectedElements(appState);
    return (
      selectedElements.some(
        (el) => isTextElement(el) && !isBoundToContainer(el),
      ) &&
      // the selected container is the one to put the text in
      !canBindSelectedText(selectedElements, app)
    );
  },
  perform: (elements, appState, _, app) =>
    wrapTextsInContainers(
      elements,
      appState,
      app.scene
        .getSelectedElements(appState)
        .filter(
          (element): element is NonDeleted<ExcalidrawTextElement> =>
            isTextElement(element) && !isBoundToContainer(element),
        ),
      app,
    ),
});

/** wraps each (unbound) text in a new container, selecting the containers */
export const wrapTextsInContainers = (
  elements: readonly ExcalidrawElement[],
  appState: Readonly<AppState>,
  textElements: readonly ExcalidrawTextElement[],
  app: AppClassProperties,
): ActionResult => {
  let updatedElements: readonly ExcalidrawElement[] = elements.slice();
  const containerIds: Mutable<AppState["selectedElementIds"]> = {};

  for (const textElement of textElements) {
    // a default rectangle (not the current item's style), drawn in the
    // text's color
    const container = newElement({
      type: "rectangle",
      boundElements: [
        ...(textElement.boundElements || []),
        { id: textElement.id, type: "text" },
      ],
      angle: textElement.angle,
      strokeColor: textElement.strokeColor,
      roundness:
        getDefaultAppState().currentItemRoundness === "round"
          ? {
              type: isUsingAdaptiveRadius("rectangle")
                ? ROUNDNESS.ADAPTIVE_RADIUS
                : ROUNDNESS.PROPORTIONAL_RADIUS,
            }
          : null,
      x: textElement.x - BOUND_TEXT_PADDING,
      y: textElement.y - BOUND_TEXT_PADDING,
      width: computeContainerDimensionForBoundText(
        textElement.width,
        "rectangle",
      ),
      height: computeContainerDimensionForBoundText(
        textElement.height,
        "rectangle",
      ),
      groupIds: textElement.groupIds,
      frameId: textElement.frameId,
    });

    // update bindings
    if (textElement.boundElements?.length) {
      const linearElementIds = textElement.boundElements
        .filter((ele) => ele.type === "arrow")
        .map((el) => el.id);
      const linearElements = updatedElements.filter((ele) =>
        linearElementIds.includes(ele.id),
      ) as ExcalidrawLinearElement[];
      linearElements.forEach((ele) => {
        let startBinding = ele.startBinding;
        let endBinding = ele.endBinding;

        if (startBinding?.elementId === textElement.id) {
          startBinding = {
            ...startBinding,
            elementId: container.id,
          };
        }

        if (endBinding?.elementId === textElement.id) {
          endBinding = { ...endBinding, elementId: container.id };
        }

        if (startBinding || endBinding) {
          app.scene.mutateElement(ele, {
            startBinding,
            endBinding,
          });
        }
      });
    }

    app.scene.mutateElement(textElement, {
      containerId: container.id,
      verticalAlign: VERTICAL_ALIGN.MIDDLE,
      boundElements: null,
      textAlign: TEXT_ALIGN.CENTER,
      autoResize: true,
    });

    redrawTextBoundingBox(
      textElement,
      container,
      app.scene,
      app.renderEnvironment,
    );

    updatedElements = pushContainerBelowText(
      [...updatedElements, container],
      container,
      textElement,
    );

    containerIds[container.id] = true;
  }

  return {
    elements: updatedElements,
    appState: {
      ...appState,
      selectedElementIds: containerIds,
    },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  };
};

export const FIT_CONTAINER_MAX_WIDTH = 400;
const FIT_CONTAINER_MIN_PADDING_X = 12;
const FIT_CONTAINER_MIN_PADDING_Y = 8;
const FIT_CONTAINER_PADDING_X_RATIO = 0.8;
const FIT_CONTAINER_PADDING_Y_RATIO = 0.5;

export const getFitContainerPadding = (fontSize: number) => ({
  x: Math.max(
    FIT_CONTAINER_MIN_PADDING_X,
    Math.round(fontSize * FIT_CONTAINER_PADDING_X_RATIO),
  ),
  y: Math.max(
    FIT_CONTAINER_MIN_PADDING_Y,
    Math.round(fontSize * FIT_CONTAINER_PADDING_Y_RATIO),
  ),
});

const getFitContainerTargets = (
  selectedElements: readonly NonDeletedExcalidrawElement[],
  elementsMap: ElementsMap,
) => {
  const targets: {
    container: NonDeleted<ExcalidrawTextContainer>;
    textElement: NonDeleted<ExcalidrawTextElementWithContainer>;
  }[] = [];
  const seenContainerIds = new Set<ExcalidrawElement["id"]>();

  for (const element of selectedElements) {
    if (!isNonDeletedElement(element)) {
      continue;
    }

    let container: NonDeleted<ExcalidrawElement> | null = null;
    let textElement: NonDeleted<ExcalidrawTextElementWithContainer> | null =
      null;

    if (isBoundToContainer(element)) {
      const candidate = getContainerElement(element, elementsMap);
      if (candidate && isNonDeletedElement(candidate)) {
        container = candidate;
        textElement = element as NonDeleted<ExcalidrawTextElementWithContainer>;
      }
    } else if (isTextBindableContainer(element)) {
      container = element;
      textElement = getBoundTextElement(element, elementsMap);
    }

    if (
      !container ||
      !textElement ||
      seenContainerIds.has(container.id) ||
      container.locked ||
      textElement.locked ||
      !isTextBindableContainer(container) ||
      !containerGrowsWithBoundText(container) ||
      !textElement.originalText.trim()
    ) {
      continue;
    }

    seenContainerIds.add(container.id);
    targets.push({ container, textElement });
  }

  return targets;
};

export const hasFitContainerTargets = (
  appState: Readonly<Pick<AppState, "selectedElementIds">>,
  app: AppClassProperties,
) =>
  getFitContainerTargets(
    app.scene.getSelectedElements(appState),
    app.scene.getNonDeletedElementsMap(),
  ).length > 0;

/** Keeps the chosen normalized anchor point fixed on canvas when resizing. */
const getResizedContainerPosition = (
  container: Pick<ExcalidrawElement, "x" | "y" | "width" | "height" | "angle">,
  nextWidth: number,
  nextHeight: number,
  anchor: { x: number; y: number },
) => {
  const getAnchorOffset = (width: number, height: number) =>
    pointRotateRads(
      pointFrom<GlobalPoint>(
        width * (anchor.x - 0.5),
        height * (anchor.y - 0.5),
      ),
      pointFrom<GlobalPoint>(0, 0),
      container.angle,
    );
  const [offsetX, offsetY] = getAnchorOffset(container.width, container.height);
  const [nextOffsetX, nextOffsetY] = getAnchorOffset(nextWidth, nextHeight);
  return {
    x: container.x + (container.width - nextWidth) / 2 + offsetX - nextOffsetX,
    y:
      container.y + (container.height - nextHeight) / 2 + offsetY - nextOffsetY,
  };
};

/**
 * Resizes each target container to fit its bound text with a width limit,
 * preserving explicit line breaks. Re-aligns its text and updates any
 * arrows bound to the container. Returns whether anything changed.
 */
export const fitContainersToBoundText = (
  selectedElements: readonly NonDeletedExcalidrawElement[],
  app: AppClassProperties,
): boolean => {
  const { scene, renderEnvironment } = app;
  const targets = getFitContainerTargets(
    selectedElements,
    scene.getNonDeletedElementsMap(),
  );
  let didUpdate = false;

  for (const { container, textElement } of targets) {
    const isSticky = isStickyNoteElement(container);
    const stickyBaseFontSize = isSticky
      ? normalizeStickyNoteFontSize(
          textElement.baseFontSize ?? textElement.fontSize,
        )
      : null;
    const font = getFontString(
      stickyBaseFontSize !== null
        ? { fontFamily: textElement.fontFamily, fontSize: stickyBaseFontSize }
        : textElement,
    );
    const measure = (text: string) =>
      measureText(text, font, textElement.lineHeight, renderEnvironment);
    const fitPadding = getFitContainerPadding(textElement.fontSize);
    const extraPaddingX = Math.max(0, fitPadding.x - BOUND_TEXT_PADDING);
    const extraPaddingY = Math.max(0, fitPadding.y - BOUND_TEXT_PADDING);
    const getContainerWidth = (textWidth: number) =>
      isSticky
        ? Math.max(
            Math.ceil(textWidth) + STICKY_NOTE_PADDING * 2,
            STICKY_NOTE_MIN_SIZE,
          )
        : computeContainerDimensionForBoundText(
            textWidth + extraPaddingX * 2,
            container.type,
          );
    const getTextWidth = (width: number) =>
      isSticky
        ? getBoundTextMaxWidth({ ...container, width }, textElement)
        : Math.max(
            1,
            getBoundTextMaxWidth({ ...container, width }, textElement) -
              extraPaddingX * 2,
          );
    const wrapAtContainerWidth = (width: number) =>
      wrapText(
        textElement.originalText,
        font,
        getTextWidth(width),
        renderEnvironment,
      );

    let nextWidth = Math.min(
      getContainerWidth(measure(textElement.originalText).width),
      FIT_CONTAINER_MAX_WIDTH,
    );
    let nextText = wrapAtContainerWidth(nextWidth);
    let metrics = measure(nextText);
    // A single glyph can exceed the wrap width at very large font sizes.
    if (metrics.width > getTextWidth(nextWidth)) {
      nextWidth = getContainerWidth(metrics.width);
      nextText = wrapAtContainerWidth(nextWidth);
      metrics = measure(nextText);
    }
    const nextHeight = isSticky
      ? Math.max(
          Math.ceil(metrics.height) + STICKY_NOTE_BODY_INSET_Y,
          STICKY_NOTE_MIN_SIZE,
        )
      : computeContainerDimensionForBoundText(
          metrics.height + extraPaddingY * 2,
          container.type,
        );
    const anchor =
      container.type === "rectangle"
        ? getTextAnchorRatios(textElement)
        : { x: 0.5, y: 0.5 };
    const { x: nextX, y: nextY } = getResizedContainerPosition(
      container,
      nextWidth,
      nextHeight,
      anchor,
    );

    const containerChanged =
      container.width !== nextWidth ||
      container.height !== nextHeight ||
      container.x !== nextX ||
      container.y !== nextY ||
      (isSticky && container.baseHeight !== nextHeight);
    const textChanged =
      textElement.text !== nextText ||
      textElement.width !== metrics.width ||
      textElement.height !== metrics.height ||
      (stickyBaseFontSize !== null &&
        textElement.fontSize !== stickyBaseFontSize);

    if (!containerChanged && !textChanged) {
      continue;
    }

    if (isSticky) {
      if (containerChanged) {
        // Mutate width first because updateStickyNoteLayout reads container.width.
        scene.mutateElement(container, {
          x: nextX,
          y: nextY,
          width: nextWidth,
          height: nextHeight,
          baseHeight: nextHeight,
        });
      }
      updateStickyNoteLayout(container, scene, {
        baseHeight: nextHeight,
        baseFontSize: stickyBaseFontSize!,
        anchor: "center",
        renderEnvironment,
      });
    } else {
      resetOriginalContainerCache(container.id);
      if (containerChanged) {
        scene.mutateElement(container, {
          x: nextX,
          y: nextY,
          width: nextWidth,
          height: nextHeight,
        });
      }
      const nextTextAngle = getBoundTextAngle(container);
      const { x: nextTextX, y: nextTextY } = computeBoundTextPosition(
        container,
        {
          ...textElement,
          text: nextText,
          width: metrics.width,
          height: metrics.height,
          angle: nextTextAngle,
        },
        scene.getNonDeletedElementsMap(),
      );
      scene.mutateElement(textElement, {
        text: nextText,
        width: metrics.width,
        height: metrics.height,
        angle: nextTextAngle,
        x: nextTextX,
        y: nextTextY,
      });
      updateBoundElements(container, scene, { renderEnvironment });
    }
    didUpdate = true;
  }

  return didUpdate;
};

export const actionFitContainerToText = register({
  name: "fitContainerToText",
  label: "labels.fitContainerToText",
  icon: textAutoResizeIcon,
  trackEvent: { category: "element" },
  predicate: (_elements, appState, _, app) =>
    hasFitContainerTargets(appState, app),
  keyTest: (event, appState, _elements, app) =>
    !event.shiftKey &&
    !event.altKey &&
    !event[KEYS.CTRL_OR_CMD] &&
    !event.repeat &&
    matchKey(event, KEYS.C) &&
    !appState.selectedElementsAreBeingDragged &&
    !appState.isResizing &&
    !appState.isRotating &&
    hasFitContainerTargets(appState, app),
  perform: (_elements, appState, _, app) => {
    if (
      !fitContainersToBoundText(app.scene.getSelectedElements(appState), app)
    ) {
      return false;
    }
    return {
      elements: app.scene.getElementsIncludingDeleted(),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    };
  },
});
