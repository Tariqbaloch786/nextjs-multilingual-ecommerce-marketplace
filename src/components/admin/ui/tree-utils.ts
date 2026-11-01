/**
 * Pure helpers for category trees (isomorphic): used by CategoryTreePicker and
 * available to feature code (e.g. to exclude a category's own subtree when
 * picking its parent).
 */

export interface CategoryTreeNode {
  id: number;
  /** Display name in the admin's locale (fall back to English before passing it in). */
  name: string;
  children?: readonly CategoryTreeNode[];
  /** Shown with an "inactive" hint; still selectable unless disabled. */
  inactive?: boolean;
}

export interface FlatTreeNode {
  node: CategoryTreeNode;
  /** 1-based depth (roots are 1). */
  level: number;
  parentId: number | null;
  /** Ids from the root down to this node (inclusive). */
  path: number[];
  /** Position among its siblings (1-based) and the sibling count, for aria-posinset / aria-setsize. */
  posInSet: number;
  setSize: number;
  isLeaf: boolean;
}

export const isLeaf = (node: CategoryTreeNode): boolean => !node.children || node.children.length === 0;

/** Depth-first, pre-order list of every node. */
export function flattenTree(tree: readonly CategoryTreeNode[]): FlatTreeNode[] {
  const result: FlatTreeNode[] = [];
  const walk = (nodes: readonly CategoryTreeNode[], level: number, parentPath: number[]) => {
    nodes.forEach((node, index) => {
      const path = [...parentPath, node.id];
      result.push({
        node,
        level,
        parentId: parentPath.length > 0 ? parentPath[parentPath.length - 1] : null,
        path,
        posInSet: index + 1,
        setSize: nodes.length,
        isLeaf: isLeaf(node),
      });
      if (node.children) walk(node.children, level + 1, path);
    });
  };
  walk(tree, 1, []);
  return result;
}

/** Nodes from the root to `id` (inclusive), or null when the id is not in the tree. */
export function findPath(tree: readonly CategoryTreeNode[], id: number | null | undefined): CategoryTreeNode[] | null {
  if (id === null || id === undefined) return null;
  for (const node of tree) {
    if (node.id === id) return [node];
    if (node.children) {
      const below = findPath(node.children, id);
      if (below) return [node, ...below];
    }
  }
  return null;
}

/** `id` and every id below it (e.g. to disable a category's own subtree as its parent); [] when unknown. */
export function subtreeIds(tree: readonly CategoryTreeNode[], id: number): number[] {
  const path = findPath(tree, id);
  if (!path) return [];
  const ids: number[] = [];
  const walk = (node: CategoryTreeNode) => {
    ids.push(node.id);
    node.children?.forEach(walk);
  };
  walk(path[path.length - 1]);
  return ids;
}

/** Case-, accent- and width-insensitive form used for searching ("Électronique" ~ "electronique"). */
export function normalizeForSearch(text: string): string {
  return fold(text).trim();
}

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}+/gu, "").toLocaleLowerCase();

/**
 * Nodes whose name contains `query` plus their ancestors (so matches keep
 * their context). An empty query matches nothing (`null` = no filtering).
 */
export function searchTree(tree: readonly CategoryTreeNode[], query: string): { visible: Set<number>; matches: Set<number> } | null {
  const needle = normalizeForSearch(query);
  if (needle === "") return null;
  const visible = new Set<number>();
  const matches = new Set<number>();
  for (const entry of flattenTree(tree)) {
    if (normalizeForSearch(entry.node.name).includes(needle)) {
      matches.add(entry.node.id);
      for (const id of entry.path) visible.add(id);
    }
  }
  return { visible, matches };
}

/** Splits `text` around the first case/accent-insensitive occurrence of `query` (for highlighting). */
export function splitMatch(text: string, query: string): [before: string, match: string, after: string] | null {
  const needle = normalizeForSearch(query);
  if (needle === "") return null;
  // Map each normalized character back to its source index (NFKD may change lengths).
  const map: number[] = [];
  let normalized = "";
  for (let index = 0; index < text.length; index += 1) {
    const piece = fold(text[index]);
    for (let k = 0; k < piece.length; k += 1) map.push(index);
    normalized += piece;
  }
  const at = normalized.indexOf(needle);
  if (at < 0) return null;
  const start = map[at];
  const end = (map[at + needle.length - 1] ?? text.length - 1) + 1;
  return [text.slice(0, start), text.slice(start, end), text.slice(end)];
}
