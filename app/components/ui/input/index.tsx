import * as React from "react";

import { cn } from "@/lib/utils";

// Ported from the Drive web app (src/components/ui/Input.tsx). The default
// field is the one desktop already drew; `fieldSize` "compact" and "gate"
// are the redesign's smaller fields, and `label` / `error` draw the label
// above and the message below.

export const inputFieldShellClassName =
  "flex w-full gap-2 overflow-hidden rounded-[8px] border border-grey-80 bg-white px-4 py-4 shadow-[0px_0px_0px_4px_rgba(10,10,10,0.05)] transition-[border-color,box-shadow] duration-200 focus-within:border-primary-50 focus-within:shadow-[0px_0px_0px_4px_rgba(49,103,221,0.12)] dark:border-[#494949] dark:bg-[#1f1f1f] dark:shadow-[0px_0px_0px_4px_rgba(255,255,255,0.03)] dark:focus-within:border-primary-65 dark:focus-within:shadow-[0px_0px_0px_4px_rgba(97,140,232,0.15)]";

export const inputFieldControlClassName =
  "w-full flex-1 border-0 bg-transparent p-0 font-medium text-base leading-[22px] tracking-[-0.28px] text-grey-10 outline-none placeholder:text-grey-dark-800 disabled:cursor-not-allowed sm:tracking-[-0.32px] sm:placeholder:text-grey-dark-800/80 dark:text-white dark:placeholder:text-[#7d7d7d] sm:dark:placeholder:text-[#7d7d7d]/80";

/** The design's 40px field: 10px radius, hairline border, inset bevel. */
export const inputFieldCompactShellClassName =
  "flex h-10 w-full items-center gap-2 overflow-hidden rounded-field border border-drive-border bg-drive-surface px-2.5 shadow-inset-bevel transition-[border-color,box-shadow] duration-200 focus-within:border-drive-accent focus-within:shadow-[inset_0_2px_0_0_var(--drive-bevel),0_0_0_3px_color-mix(in_srgb,var(--drive-accent)_15%,transparent)]";

/** Per size, over the classes above: a 34px field in a row, Figma's 38px dialog field and its 40px gate field. */
const FIELD_SIZE_CLASSES = {
  compact: { shell: "h-[34px] px-2", control: "text-body-04" },
  dialog: { shell: "h-[38px] rounded-panel px-2", control: "text-body-03" },
  gate: { shell: "", control: "" },
} as const;

/** 16px on phones: iOS zooms the page into any field set smaller. */
export const inputFieldCompactControlClassName =
  "h-full w-full min-w-0 flex-1 border-0 bg-transparent p-0 text-body-03 font-normal max-sm:text-[16px] text-drive-text-menu outline-none placeholder:text-drive-text-subtle disabled:cursor-not-allowed";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  startAdornment?: React.ReactNode;
  endAdornment?: React.ReactNode;
  wrapperClassName?: string;
  /**
   * `default` is the tall 54px field the existing forms use. `compact` is the
   * redesign's 34px field, for a row or a panel; `dialog` its 38px field in a
   * dialog; `gate` the 40px field of
   * a signed-out gate card.
   */
  fieldSize?: "default" | "compact" | "dialog" | "gate";
  /** A label above the field, tied to it by id. */
  label?: React.ReactNode;
  /**
   * An error line under the field. Marks the field invalid and describes it,
   * so a screen reader reads the error with the field.
   */
  error?: React.ReactNode;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      startAdornment,
      endAdornment,
      wrapperClassName,
      fieldSize = "default",
      label,
      error,
      disabled,
      "aria-invalid": ariaInvalidProp,
      "aria-describedby": ariaDescribedByProp,
      id: idProp,
      type,
      ...props
    },
    ref,
  ) => {
    const autoId = React.useId();
    const id = idProp ?? (label || error ? autoId : undefined);
    const errorId = error ? `${autoId}-error` : undefined;
    const ariaInvalid = error ? true : ariaInvalidProp;
    const ariaDescribedBy =
      [ariaDescribedByProp, errorId].filter(Boolean).join(" ") || undefined;
    const isInvalid = ariaInvalid === true || ariaInvalid === "true";
    const compact = fieldSize !== "default";
    const sized = fieldSize === "default" ? null : FIELD_SIZE_CLASSES[fieldSize];

    const field = (
      <div
        className={cn(
          sized
            ? cn(inputFieldCompactShellClassName, sized.shell)
            : cn(
                inputFieldShellClassName,
                "min-h-[54px] items-start sm:min-h-[54px] sm:items-center",
              ),
          disabled && "cursor-not-allowed opacity-60",
          isInvalid &&
            (compact
              ? "border-drive-danger focus-within:border-drive-danger"
              : "border-error-70 shadow-[0px_0px_0px_4px_rgba(235,87,87,0.12)]"),
          wrapperClassName,
        )}
      >
        {startAdornment ? (
          <span
            className={cn(
              "flex shrink-0 items-center justify-center",
              compact
                ? "size-4 text-drive-icon"
                : "size-5 text-grey-dark-800 sm:size-6 dark:text-[#7d7d7d]",
            )}
          >
            {startAdornment}
          </span>
        ) : null}

        <input
          ref={ref}
          id={id}
          type={type}
          disabled={disabled}
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedBy}
          autoCapitalize="off"
          autoCorrect="off"
          className={cn(
            sized ? cn(inputFieldCompactControlClassName, sized.control) : inputFieldControlClassName,
            "[appearance:textfield] [&::-ms-reveal]:hidden [&::-ms-clear]:hidden [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
            className,
          )}
          {...props}
        />

        {endAdornment ? (
          <div
            className={cn(
              "flex shrink-0 items-center justify-center",
              compact ? "text-drive-icon" : "text-grey-dark-800 dark:text-[#7d7d7d]",
            )}
          >
            {endAdornment}
          </div>
        ) : null}
      </div>
    );

    const errorLine = error ? (
      <p id={errorId} className="text-body-04 text-drive-danger">
        {error}
      </p>
    ) : null;

    // No label: the field and, when there is one, its error line as
    // siblings, so existing layouts gain no wrapper. The field keeps the same
    // place in the tree whether or not the error shows. Wrapping it only once
    // an error appeared remounted the input mid-typing and dropped focus.
    if (!label) {
      return (
        <>
          {field}
          {errorLine}
        </>
      );
    }

    return (
      <div className="flex w-full min-w-0 flex-col gap-1.5">
        <label htmlFor={id} className="text-body-04 text-drive-text-muted">
          {label}
        </label>
        {field}
        {errorLine}
      </div>
    );
  },
);

Input.displayName = "Input";

export default Input;

export { Input };
