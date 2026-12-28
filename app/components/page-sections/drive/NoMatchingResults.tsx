import React from "react";
import PlainState from "./PlainState";
import { SEARCH_TERM_TOO_SHORT_HINT } from "@/app/lib/utils/searchTerm";

interface NoMatchingResultsProps {
    searchTerm?: string;
    hasActiveFilters?: boolean;
    /** The typed term is below the server search's minimum, so nothing was
     *  searched. Says so instead of claiming there were no matches. */
    searchTermTooShort?: boolean;
    entityType?: "file" | "sub-token" | "master-token" | string;
}

/** The files list when a search or a filter leaves nothing in it. */
const NoMatchingResults: React.FC<NoMatchingResultsProps> = ({
    searchTerm,
    hasActiveFilters,
    searchTermTooShort = false,
    entityType = "file",
}) => {
    const entityName = (() => {
        switch (entityType) {
            case "sub-token":
                return "sub tokens";
            case "master-token":
                return "master tokens";
            case "file":
            default:
                return "files";
        }
    })();

    const description = (() => {
        if (searchTerm && hasActiveFilters) {
            return `Try clearing your search or adjusting filters to see more ${entityName}.`;
        }
        if (searchTerm) {
            return `No ${entityName} found matching "${searchTerm}". Try a different search term.`;
        }
        if (hasActiveFilters) {
            return `Try another filter, or use other filter options to find ${entityName}.`;
        }
        return `No ${entityName} found.`;
    })();

    if (searchTermTooShort) return <PlainState title="Keep typing" note={SEARCH_TERM_TOO_SHORT_HINT} />;
    return <PlainState title="No matching results" note={description} />;
};

export default NoMatchingResults;
