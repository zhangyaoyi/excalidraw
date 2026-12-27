import clsx from "clsx";
import React, { useEffect, useRef, useState } from "react";

import { CENTER_ALIGNMENT_DISTANCE_PRESETS } from "@excalidraw/common";
import { parseCenterAlignmentDistance } from "@excalidraw/element";
import { CaptureUpdateAction } from "@excalidraw/history";

import { t } from "../i18n";

import { Dialog } from "./Dialog";
import DialogActionButton from "./DialogActionButton";

import "./CenterAlignmentRangeDialog.scss";

import type { AppClassProperties, UIAppState } from "../types";

export const CenterAlignmentRangeDialog = ({
  app,
  appState,
}: {
  app: AppClassProperties;
  appState: UIAppState;
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [rawValue, setRawValue] = useState(
    String(appState.centerAlignmentDistance),
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(id);
  }, []);

  const parsedValue = parseCenterAlignmentDistance(rawValue);

  const close = (nextDistance?: number) => {
    const changed =
      nextDistance !== undefined &&
      nextDistance !== appState.centerAlignmentDistance;
    app.syncActionResult({
      appState: changed
        ? {
            ...appState,
            centerAlignmentDistance: nextDistance,
            openDialog: null,
          }
        : { openDialog: null },
      captureUpdate: changed
        ? CaptureUpdateAction.EVENTUALLY
        : CaptureUpdateAction.NEVER,
    });
    app.focusContainer();
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (parsedValue === null) {
      setError(t("labels.alignCanvasCentersRangeInvalid"));
      inputRef.current?.focus();
      inputRef.current?.select();
      return;
    }
    close(parsedValue);
  };

  return (
    <Dialog
      className="CenterAlignmentRangeDialog"
      size={360}
      title={t("labels.alignCanvasCentersRangeTitle")}
      onCloseRequest={() => close()}
      autofocus={false}
      showCloseButton
    >
      <form
        className="CenterAlignmentRangeDialog__form"
        onSubmit={handleSubmit}
        noValidate
        data-testid="center-alignment-range-dialog"
      >
        <p className="CenterAlignmentRangeDialog__hint">
          {t("labels.alignCanvasCentersRangeHint")}
        </p>

        <div
          className={clsx("CenterAlignmentRangeDialog__input-wrap", {
            "CenterAlignmentRangeDialog__input-wrap--error": Boolean(error),
          })}
        >
          <input
            ref={inputRef}
            type="number"
            min={0.1}
            step="any"
            inputMode="decimal"
            value={rawValue}
            onChange={(event) => {
              setRawValue(event.target.value);
              if (error) {
                setError(null);
              }
            }}
            className="CenterAlignmentRangeDialog__input"
            aria-label={t("labels.alignCanvasCentersRangeTitle")}
            aria-invalid={Boolean(error)}
            data-testid="center-alignment-range-input"
          />
          <span className="CenterAlignmentRangeDialog__unit" aria-hidden="true">
            {t("labels.alignCanvasCentersRangeUnit")}
          </span>
        </div>

        {error && (
          <div
            className="CenterAlignmentRangeDialog__error"
            role="alert"
            data-testid="center-alignment-range-error"
          >
            {error}
          </div>
        )}

        <div className="CenterAlignmentRangeDialog__presets">
          {CENTER_ALIGNMENT_DISTANCE_PRESETS.map((preset) => {
            const isActive = parsedValue === preset;
            return (
              <button
                key={preset}
                type="button"
                className={clsx("CenterAlignmentRangeDialog__chip", {
                  "CenterAlignmentRangeDialog__chip--active": isActive,
                })}
                onClick={() => {
                  setRawValue(String(preset));
                  setError(null);
                  inputRef.current?.focus();
                }}
                data-testid={`center-alignment-range-chip-${preset}`}
              >
                {preset}
              </button>
            );
          })}
        </div>

        <div className="CenterAlignmentRangeDialog__actions">
          <DialogActionButton
            label={t("labels.alignCanvasCentersRangeCancel")}
            onClick={() => close()}
            data-testid="center-alignment-range-cancel"
          />
          <DialogActionButton
            type="submit"
            label={t("labels.alignCanvasCentersRangeSave")}
            actionType="primary"
            data-testid="center-alignment-range-save"
          />
        </div>
      </form>
    </Dialog>
  );
};
