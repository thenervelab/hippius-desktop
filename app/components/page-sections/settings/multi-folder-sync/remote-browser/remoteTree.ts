import { getFilePartsFromFileName } from "@/lib/utils/getFilePartsFromFileName";
import {
  getFileTypeDisplayLabel,
  getFileTypeFromExtension,
} from "@/lib/utils/getTileTypeFromExtension";

export interface RemoteFileInfo {
  file_id: string;
  path: string;
  name: string;
  size_bytes: number;
  arion_hash: string | null;
  created_at: number;
  updated_at: number;
}

export interface TreeNode {
  name: string;
  path: string;
  isFolder: boolean;
  size_bytes: number;
  timestamp: number;
  typeLabel: string;
  children: TreeNode[];
  file?: RemoteFileInfo;
}

/** The folder's files as a tree, folders first, each folder with its size and newest date. */
export function buildTree(files: RemoteFileInfo[]): TreeNode[] {
  const root: TreeNode = {
    name: "",
    path: "",
    isFolder: true,
    size_bytes: 0,
    timestamp: 0,
    typeLabel: "Folder",
    children: [],
  };

  for (const file of files) {
    const parts = file.path.split("/").filter(Boolean);
    let current = root;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isLast = i === parts.length - 1;
      const partPath = parts.slice(0, i + 1).join("/");

      if (isLast) {
        const { fileFormat } = getFilePartsFromFileName(part);
        const fileType = getFileTypeFromExtension(fileFormat || null);
        current.children.push({
          name: part,
          path: partPath,
          isFolder: false,
          size_bytes: file.size_bytes,
          timestamp: file.created_at,
          typeLabel: getFileTypeDisplayLabel(fileType),
          children: [],
          file,
        });
      } else {
        let folder = current.children.find(
          (c) => c.isFolder && c.name === part
        );
        if (!folder) {
          folder = {
            name: part,
            path: partPath,
            isFolder: true,
            size_bytes: 0,
            timestamp: 0,
            typeLabel: "Folder",
            children: [],
          };
          current.children.push(folder);
        }
        current = folder;
      }
    }
  }

  function aggregate(node: TreeNode): { size: number; ts: number } {
    if (!node.isFolder) return { size: node.size_bytes, ts: node.timestamp };
    let size = 0;
    let ts = 0;
    for (const child of node.children) {
      const c = aggregate(child);
      size += c.size;
      if (c.ts > ts) ts = c.ts;
    }
    node.size_bytes = size;
    node.timestamp = ts;
    return { size, ts };
  }

  function sortChildren(node: TreeNode) {
    node.children.sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    node.children.forEach(sortChildren);
  }

  root.children.forEach(aggregate);
  sortChildren(root);
  return root.children;
}

export function findNode(nodes: TreeNode[], path: string): TreeNode | null {
  if (!path) return null;
  const parts = path.split("/").filter(Boolean);
  let current: TreeNode | null = null;
  let pool = nodes;
  for (const part of parts) {
    current = pool.find((n) => n.isFolder && n.name === part) ?? null;
    if (!current) return null;
    pool = current.children;
  }
  return current;
}

export function getAllLeaves(node: TreeNode): TreeNode[] {
  if (!node.isFolder) return [node];
  return node.children.flatMap(getAllLeaves);
}

export type CheckState = "checked" | "unchecked" | "indeterminate";

export function getNodeCheckState(node: TreeNode, selected: Set<string>): CheckState {
  if (!node.isFolder) {
    return selected.has(node.path) ? "checked" : "unchecked";
  }
  const leaves = getAllLeaves(node);
  if (leaves.length === 0) return "unchecked";
  const checkedCount = leaves.filter((l) => selected.has(l.path)).length;
  if (checkedCount === 0) return "unchecked";
  if (checkedCount === leaves.length) return "checked";
  return "indeterminate";
}
