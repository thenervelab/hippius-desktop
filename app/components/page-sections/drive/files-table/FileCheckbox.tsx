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
            className="h-4 w-4 rounded border border-grey-70 flex items-center justify-center bg-grey-90 data-[state=checked]:bg-primary-50 data-[state=checked]:border-primary-50 data-[state=indeterminate]:bg-primary-50 data-[state=indeterminate]:border-primary-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed dark:border-black-300 dark:bg-black-500 dark:data-[state=checked]:bg-primary-50 dark:data-[state=checked]:border-primary-50 dark:data-[state=indeterminate]:bg-primary-50 dark:data-[state=indeterminate]:border-primary-50"
            checked={state}
            aria-label={ariaLabel}
            onCheckedChange={() => {
                preserveClosestScrollPosition(checkboxRef.current, onChange);
            }}
            disabled={disabled}
        >
            <Checkbox.Indicator>
                {state === "indeterminate" ? (
                    <Minus className="h-3.5 w-3.5 text-white" />
                ) : (
                    <Check className="h-3.5 w-3.5 text-white" />
                )}
            </Checkbox.Indicator>
        </Checkbox.Root>
    );
};

export default FileCheckbox;
