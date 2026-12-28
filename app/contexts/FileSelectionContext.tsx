import React, { createContext, useContext, useState, ReactNode, useMemo, useCallback, useRef, type MutableRefObject } from 'react';
import { FormattedUserFile } from '../lib/hooks/use-user-files';
import { selectionKey, removeDescendantsFromSelection } from './fileSelectionLogic';
import { isSelectableRow } from '../lib/utils/selectableRow';

interface FileSelectionContextProps {
    selectedFiles: FormattedUserFile[];
    toggleFileSelection: (file: FormattedUserFile) => void;
    toggleFolderSelection: (folder: FormattedUserFile) => void;
    isFileSelected: (file: FormattedUserFile) => boolean;
    clearSelection: () => void;
    /** These and nothing else: a click, a range, a menu that asks about one row. */
    replaceSelection: (files: readonly FormattedUserFile[]) => void;
    addFilesToSelection: (files: FormattedUserFile[]) => void;
    removeFileFromSelection: (file: FormattedUserFile) => void;
    removeFilesFromSelection: (files: FormattedUserFile[]) => void;
    /**
     * Drops every entry under `folder` (same label, path prefix match)
     * from the selection set, without removing the folder itself. Used
     * by the cascade-split path so a folder visually "unchecks" cleanly
     * after the user clicks a single descendant.
     */
    removeDescendantsOf: (folder: FormattedUserFile) => void;
    /** Drops every entry whose row is no longer on screen (`isShown` by key). */
    keepShown: (isShown: (key: string) => boolean) => void;
    /**
     * Moves rows to Trash at once, as one move with one Undo. Set by the drive
     * view on screen (`TrashNowHost`); `null` where there is none.
     */
    trashNowRef: MutableRefObject<((...files: FormattedUserFile[]) => void) | null>;
    /**
     * Asks before what is picked is deleted for good (`forever`: past the
     * Trash). Set by the drive view on screen (`SelectionActionBar`).
     */
    askDeleteRef: MutableRefObject<((forever: boolean) => void) | null>;
}

const FileSelectionContext = createContext<FileSelectionContextProps | undefined>(undefined);

export const useFileSelection = () => {
    const context = useContext(FileSelectionContext);
    if (!context) {
        throw new Error('useFileSelection must be used within a FileSelectionProvider');
    }
    return context;
};

interface FileSelectionProviderProps {
    children: ReactNode;
    /**
     * The folder on screen. Going to another one lets go of the selection: a
     * double click picks the folder it opens, and a picked folder covers
     * everything in it, so the folder would open with every row picked.
     */
    place?: string;
}

export const FileSelectionProvider: React.FC<FileSelectionProviderProps> = ({ children, place = "" }) => {
    const [selectedFiles, setSelectedFiles] = useState<FormattedUserFile[]>([]);
    const [selectedAt, setSelectedAt] = useState(place);
    if (selectedAt !== place) {
        setSelectedAt(place);
        setSelectedFiles([]);
    }

    const toggleFileSelection = useCallback((file: FormattedUserFile) => {
        if (!isSelectableRow(file)) {
            return;
        }
        const key = selectionKey(file);
        setSelectedFiles(prevSelected => {
            const exists = prevSelected.some(f => selectionKey(f) === key);
            if (exists) {
                return prevSelected.filter(f => selectionKey(f) !== key);
            }
            return [...prevSelected, file];
        });
    }, []);

    /**
     * Folder-specific toggle. Selecting a folder subsumes any
     * individually-selected descendants — once the folder is in the
     * set, those children are visually represented by the cascade so
     * keeping them around would just double-count at delete time.
     * Mirrors the console's `toggleFolderSelection`.
     */
    const toggleFolderSelection = useCallback((folder: FormattedUserFile) => {
        if (!isSelectableRow(folder)) {
            return;
        }
        const folderKey = selectionKey(folder);
        setSelectedFiles(prevSelected => {
            const alreadySelected = prevSelected.some(f => selectionKey(f) === folderKey);
            if (alreadySelected) {
                return prevSelected.filter(f => selectionKey(f) !== folderKey);
            }
            // Drop any descendants of this folder — the folder itself
            // now represents them in the selection set.
            const withoutDescendants = removeDescendantsFromSelection(prevSelected, folder);
            return [...withoutDescendants, folder];
        });
    }, []);

    const isFileSelected = useCallback((file: FormattedUserFile) => {
        const key = selectionKey(file);
        return selectedFiles.some(f => selectionKey(f) === key);
    }, [selectedFiles]);

    const clearSelection = useCallback(() => {
        setSelectedFiles(prevSelected => (prevSelected.length === 0 ? prevSelected : []));
    }, []);

    const replaceSelection = useCallback((files: readonly FormattedUserFile[]) => {
        setSelectedFiles(files.filter(isSelectableRow));
    }, []);

    const addFilesToSelection = useCallback((files: FormattedUserFile[]) => {
        const deletableFiles = files.filter(isSelectableRow);
        setSelectedFiles(prevSelected => {
            const selectedKeys = new Set(prevSelected.map(selectionKey));
            const newFiles = deletableFiles.filter(file => !selectedKeys.has(selectionKey(file)));
            return [...prevSelected, ...newFiles];
        });
    }, []);

    const removeFileFromSelection = useCallback((file: FormattedUserFile) => {
        const key = selectionKey(file);
        setSelectedFiles(prevSelected => prevSelected.filter(f => selectionKey(f) !== key));
    }, []);

    const removeFilesFromSelection = useCallback((files: FormattedUserFile[]) => {
        setSelectedFiles(prevSelected => {
            const keysToRemove = new Set(files.map(selectionKey));
            return prevSelected.filter(file => !keysToRemove.has(selectionKey(file)));
        });
    }, []);

    const removeDescendantsOf = useCallback((folder: FormattedUserFile) => {
        setSelectedFiles(prevSelected => removeDescendantsFromSelection(prevSelected, folder));
    }, []);

    const keepShown = useCallback((isShown: (key: string) => boolean) => {
        setSelectedFiles(prevSelected => {
            const shown = prevSelected.filter(file => isShown(selectionKey(file)));
            return shown.length === prevSelected.length ? prevSelected : shown;
        });
    }, []);

    const trashNowRef = useRef<((...files: FormattedUserFile[]) => void) | null>(null);
    const askDeleteRef = useRef<((forever: boolean) => void) | null>(null);

    const contextValue = useMemo(() => ({
        selectedFiles,
        toggleFileSelection,
        toggleFolderSelection,
        isFileSelected,
        clearSelection,
        replaceSelection,
        addFilesToSelection,
        removeFileFromSelection,
        removeFilesFromSelection,
        removeDescendantsOf,
        keepShown,
        trashNowRef,
        askDeleteRef
    }), [
        selectedFiles,
        toggleFileSelection,
        toggleFolderSelection,
        isFileSelected,
        clearSelection,
        replaceSelection,
        addFilesToSelection,
        removeFileFromSelection,
        removeFilesFromSelection,
        removeDescendantsOf,
        keepShown
    ]);

    return (
        <FileSelectionContext.Provider value={contextValue}>
            {children}
        </FileSelectionContext.Provider>
    );
};

export { selectionKey };
