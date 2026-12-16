import React from 'react';
import {
    FileTypeArchive,
    FileTypeAudio,
    FileTypeCode,
    FileTypeDisk,
    FileTypeDoc,
    FileTypeEc,
    FileTypeFolder,
    FileTypeImage,
    FileTypePdf,
    FileTypePpt,
    FileTypeSql,
    FileTypeSvg,
    FileTypeText,
    FileTypeVideo,
    FileTypeXls,
} from "@/components/ui/icons/file-type-filled";
import { FileTypes } from "@/lib/types/fileTypes";

export const DIRECTORY_SUFFIX = ".ec_metadata";

export const isDirectory = (filename: string): boolean => {
    return filename.endsWith(DIRECTORY_SUFFIX);
}

export const formatDisplayName = (rawName: string): string => {
    let name = isDirectory(rawName) ? rawName.slice(0, -DIRECTORY_SUFFIX.length) : rawName;

    if (name.length > 20) {
        const extIndex = name.lastIndexOf(".");
        if (extIndex !== -1 && extIndex !== 0 && extIndex !== name.length - 1) {
            const base = name.slice(0, extIndex);
            const ext = name.slice(extIndex); // includes the dot
            if (base.length > 20) {
                name = `${base.slice(0, 10)}...${base.slice(-7)}${ext}`;
            } else {
                name = `${base}${ext}`;
            }
        } else {
            name = `${name.slice(0, 10)}...${name.slice(-7)}`;
        }
    }

    return name;
}

/**
 * A file's glyph and colour, from the design's filled set. Every glyph is
 * drawn on the same 20px grid in `currentColor`, so a list of mixed files
 * lines up and the dark colours come with the `drive-type-*` tokens.
 */
export const getFileIcon = (fileType: FileTypes | undefined, isFolder: boolean): {
    icon: React.FC<Record<string, unknown>>;
    color: string;
} => {
    if (isFolder) {
        return { icon: FileTypeFolder, color: "text-drive-type-folder" };
    }

    switch (fileType) {
        case "video":
            return { icon: FileTypeVideo, color: "text-drive-type-video" };
        case "audio":
            return { icon: FileTypeAudio, color: "text-[#9b59b6]" };
        case "ec":
            return { icon: FileTypeEc, color: "text-drive-type-folder" };
        case "PDF":
            return { icon: FileTypePdf, color: "text-drive-type-pdf" };
        case "PPT":
            return { icon: FileTypePpt, color: "text-drive-type-ppt" };
        case "XLS":
            return { icon: FileTypeXls, color: "text-drive-type-xls" };
        case "code":
            return { icon: FileTypeCode, color: "text-drive-type-code" };
        case "sql":
            return { icon: FileTypeSql, color: "text-drive-type-sql" };
        case "svg":
            return { icon: FileTypeSvg, color: "text-drive-type-svg" };
        case "doc":
            return { icon: FileTypeDoc, color: "text-drive-type-doc" };
        case "image":
            return { icon: FileTypeImage, color: "text-drive-type-image" };
        case "archive":
            return { icon: FileTypeArchive, color: "text-[#f39c12]" };
        case "disk_image":
            return { icon: FileTypeDisk, color: "text-drive-type-code" };
        // Plain text, Markdown and every file no group claims: a page of lines.
        default:
            return { icon: FileTypeText, color: "text-drive-type-doc" };
    }
}
