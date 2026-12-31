import React from "react";
import PlainState from "./PlainState";
import { Button } from "@/components/ui/button";
import { SEARCH_TERM_TOO_SHORT_HINT } from "@/app/lib/utils/searchTerm";

interface NoMatchingResultsProps {
    searchTerm?: string;
    hasActiveFilters?: boolean;
    /** The typed term is below the server search's minimum, so nothing was
     *  searched. Says so instead of claiming there were no matches. */
    searchTermTooShort?: boolean;
    /** Clears the search and the filters, so every file shows again. */
    onClear?: () => void;
}

/** What the list says when a search or filters leave nothing in it, as Trash says it. */
export function noMatchTitle(searchTerm?: string): string {
    const term = searchTerm?.trim();
    return term ? `Nothing matches “${term}”` : "Nothing matches these filters";
}

/** The button that takes the search and filters away, named for what is on. */
export function clearMatchLabel(hasSearchTerm: boolean, hasActiveFilters: boolean): string {
    if (hasSearchTerm && hasActiveFilters) return "Clear search and filters";
    return hasSearchTerm ? "Clear search" : "Clear filters";
}

/**
 * The files list when a search or a filter leaves nothing in it: one line,
 * and the way back to every file.
 */
const NoMatchingResults: React.FC<NoMatchingResultsProps> = ({
    searchTerm,
    hasActiveFilters = false,
    searchTermTooShort = false,
    onClear,
}) => {
    if (searchTermTooShort) return <PlainState title="Keep typing" note={SEARCH_TERM_TOO_SHORT_HINT} />;
    const hasSearchTerm = Boolean(searchTerm?.trim());
    return (
        <PlainState
            title={noMatchTitle(searchTerm)}
            action={
                onClear ? (
                    <Button variant="secondary" size="xs" onClick={onClear}>
                        {clearMatchLabel(hasSearchTerm, hasActiveFilters)}
                    </Button>
                ) : undefined
            }
        />
    );
};

export default NoMatchingResults;
