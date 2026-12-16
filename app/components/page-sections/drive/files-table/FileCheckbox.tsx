import React, { useRef } from 'react';
import * as Checkbox from "@radix-ui/react-checkbox";
import { Check, Minus } from "lucide-react";
import { preserveClosestScrollPosition } from "./preserveClosestScrollPosition";

interface FileCheckboxProps {
    selected: boolean;
    onChange: () => void;
    disabled?: boolean;
    /** Some but not all selected: a dash instead of the tick. */
    indeterminate?: boolean;
    ariaLabel?: string;
}

const FileCheckbox: React.FC<FileCheckboxProps> = ({
    selected,
    onChange,
    disabled = false,
    indeterminate = false,
    ariaLabel,
}) => {
    const state = indeterminate && !selected ? "indeterminate" : selected;
    const checkboxRef = useRef<HTMLButtonElement | null>(null);

    return (
        <Checkbox.Root
            ref={checkboxRef}
            className="flex size-4 items-center justify-center rounded border border-drive-text-subtle/80 bg-drive-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-drive-accent data-[state=indeterminate]:border-drive-accent data-[state=checked]:bg-drive-accent data-[state=indeterminate]:bg-drive-accent"
            checked={state}
            aria-label={ariaLabel}
            onCheckedChange={() => {
                preserveClosestScrollPosition(checkboxRef.current, onChange);
            }}
            disabled={disabled}
        >
            <Checkbox.Indicator>
                {state === "indeterminate" ? (
                    <Minus className="size-3.5 text-drive-on-accent" />
                ) : (
                    <Check className="size-3.5 text-drive-on-accent" />
                )}
            </Checkbox.Indicator>
        </Checkbox.Root>
    );
};

export default FileCheckbox;
