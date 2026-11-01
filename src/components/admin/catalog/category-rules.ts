/**
 * Category tree rules (ISOMORPHIC: pure functions, no React, no Prisma). The tree page
 * uses them for optimistic drag-and-drop and keyboard moves, and src/lib/admin/catalog.ts
 * applies exactly the same rules inside the move / save transactions:
 *
 *   - at most MAX_CATEGORY_DEPTH (3) levels: a moved subtree must still fit;
 *   - no cycles: a category cannot move into its own subtree;
 *   - products live on leaves: a category that has products cannot get children;
 *   - sortOrder is renumbered 0..n-1 per parent after every move (and, on the server,
 *     every create and delete);
 *   - the walks below survive a parent cycle in the data (skipped, never recursed into).
 */

export const MAX_CATEGORY_DEPTH = 3;

/** The structural part of one category. */
export interface CategoryLink {
  id: number;
  parentId: number | null;
  sortOrder: number;
  /** Products assigned to this category itself (not its descendants). */
  directProducts: number;
}

export type MoveProblem = "notFound" | "cycle" | "depth" | "parentHasProducts";

export interface CategoryIndex<T extends CategoryLink = CategoryLink> {
  byId: Map<number, T>;
  /** Child ids per parent (null = roots), ordered by sortOrder then id. */
  childrenOf: Map<number | null, number[]>;
}

export function indexCategories<T extends CategoryLink>(rows: readonly T[]): CategoryIndex<T> {
  const byId = new Map<number, T>();
  const childrenOf = new Map<number | null, number[]>();
  for (const row of rows) byId.set(row.id, row);
  const sorted = [...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  for (const row of sorted) {
    // A parent that does not exist (data error) is treated as a root.
    const parent = row.parentId !== null && byId.has(row.parentId) ? row.parentId : null;
    const list = childrenOf.get(parent) ?? [];
    list.push(row.id);
    childrenOf.set(parent, list);
  }
  return { byId, childrenOf };
}

/** Siblings of a parent (null = roots), in display order. */
export function childIds(index: CategoryIndex, parentId: number | null): number[] {
  return index.childrenOf.get(parentId) ?? [];
}

/** 1 for roots, 2 for their children, … (0 for an unknown id). */
export function depthOf(index: CategoryIndex, id: number | null): number {
  let depth = 0;
  for (let current = id, guard = 0; current !== null && guard < 16; guard += 1) {
    const row = index.byId.get(current);
    if (!row) break;
    depth += 1;
    current = row.parentId;
  }
  return depth;
}

/**
 * Levels in the subtree rooted at `id`: 1 for a leaf. A parent cycle in the data (which
 * the tree lock in src/lib/admin/catalog.ts prevents) is invalid data: the edge back into
 * the walked subtree is skipped with a warning instead of recursing forever.
 */
export function heightOf(index: CategoryIndex, id: number): number {
  const seen = new Set<number>([id]);
  const walk = (current: number): number => {
    let height = 1;
    for (const kid of childIds(index, current)) {
      if (seen.has(kid)) {
        console.warn(`[category-rules] parent cycle at category ${kid}: skipped`);
        continue;
      }
      seen.add(kid);
      height = Math.max(height, 1 + walk(kid));
    }
    return height;
  };
  return walk(id);
}

/** `id` and every descendant id. */
export function subtreeOf(index: CategoryIndex, id: number): Set<number> {
  const out = new Set<number>();
  const walk = (current: number) => {
    if (out.has(current)) return;
    out.add(current);
    for (const kid of childIds(index, current)) walk(kid);
  };
  walk(id);
  return out;
}

/** Ancestor ids from the parent up to the root. */
export function ancestorsOf(index: CategoryIndex, id: number): number[] {
  const out: number[] = [];
  let current = index.byId.get(id)?.parentId ?? null;
  for (let guard = 0; current !== null && guard < 16; guard += 1) {
    out.push(current);
    current = index.byId.get(current)?.parentId ?? null;
  }
  return out;
}

/**
 * Why `id` (or a new category when `id` is null) cannot be placed under `parentId`, or
 * null when it can. The current parent never counts as "has products" for a category
 * that stays where it is.
 */
export function checkPlacement(index: CategoryIndex, id: number | null, parentId: number | null): MoveProblem | null {
  if (id !== null && !index.byId.has(id)) return "notFound";
  if (parentId !== null && !index.byId.has(parentId)) return "notFound";
  if (id !== null && parentId !== null && subtreeOf(index, id).has(parentId)) return "cycle";
  const height = id === null ? 1 : heightOf(index, id);
  if (depthOf(index, parentId) + height > MAX_CATEGORY_DEPTH) return "depth";
  const parent = parentId === null ? undefined : index.byId.get(parentId);
  const staying = id !== null && index.byId.get(id)?.parentId === parentId;
  if (parent && parent.directProducts > 0 && !staying) return "parentHasProducts";
  return null;
}

/**
 * The rows after moving `id` under `parentId` at position `position` among its new
 * siblings (clamped; the moved category itself does not count), with sortOrder
 * renumbered 0..n-1 for the old and the new parent. Rows that do not change keep their
 * identity, so callers can diff by reference.
 */
export function applyMove<T extends CategoryLink>(rows: readonly T[], id: number, parentId: number | null, position: number): T[] {
  const index = indexCategories(rows);
  const moving = index.byId.get(id);
  if (!moving) return [...rows];
  const oldParent = moving.parentId !== null && index.byId.has(moving.parentId) ? moving.parentId : null;
  const oldSiblings = childIds(index, oldParent).filter((sibling) => sibling !== id);
  const newSiblings = oldParent === parentId ? [...oldSiblings] : childIds(index, parentId).filter((sibling) => sibling !== id);
  const at = Math.max(0, Math.min(newSiblings.length, Math.trunc(position)));
  newSiblings.splice(at, 0, id);

  const changes = new Map<number, { parentId: number | null; sortOrder: number }>();
  const renumber = (ids: readonly number[], parent: number | null) => {
    ids.forEach((sibling, order) => changes.set(sibling, { parentId: parent, sortOrder: order }));
  };
  if (oldParent !== parentId) renumber(oldSiblings, oldParent);
  renumber(newSiblings, parentId);

  return rows.map((row) => {
    const change = changes.get(row.id);
    if (!change || (change.parentId === row.parentId && change.sortOrder === row.sortOrder)) return row;
    return { ...row, parentId: change.parentId, sortOrder: change.sortOrder };
  });
}

/** Position of `id` among its siblings (0-based) and the sibling count. */
export function positionOf(index: CategoryIndex, id: number): { parentId: number | null; position: number; count: number } {
  const row = index.byId.get(id);
  const parentId = row?.parentId ?? null;
  const siblings = childIds(index, parentId);
  return { parentId, position: siblings.indexOf(id), count: siblings.length };
}

/** Total products of each category including all descendants. */
export function totalProductCounts(index: CategoryIndex): Map<number, number> {
  const totals = new Map<number, number>();
  const visit = (id: number): number => {
    const known = totals.get(id);
    if (known !== undefined) return known;
    totals.set(id, 0); // cycle guard
    const own = index.byId.get(id)?.directProducts ?? 0;
    const total = own + childIds(index, id).reduce((sum, kid) => sum + visit(kid), 0);
    totals.set(id, total);
    return total;
  };
  for (const id of index.byId.keys()) visit(id);
  return totals;
}
