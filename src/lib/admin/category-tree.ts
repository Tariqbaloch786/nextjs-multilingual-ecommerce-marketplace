/**
 * The whole category tree for admin pickers (server only): every category,
 * active or not, named in the admin's locale with the English name as fallback.
 * Feed it to CategoryTreePicker / CategoryTreeField (src/components/admin/ui).
 *
 *   getAdminCategoryTree(locale) → CategoryTreeNode[]   (roots, sortOrder then id)
 *   getAdminCategoryIndex(locale) → Map<id, { name, parentId, path, depth, isLeaf }>
 *
 * Categories are not seller-scoped (everyone may pick any leaf for a product);
 * editing categories stays admin-only in src/actions/admin/catalog.ts.
 */
import type { CategoryTreeNode } from "@/components/admin/ui/tree-utils";
import type { LocaleCode } from "@/config/site";
import { pickTranslation, translationFilter } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";

export interface AdminCategoryInfo {
  id: number;
  name: string;
  parentId: number | null;
  /** Names from the root down to this category (inclusive). */
  path: string[];
  /** 1 for roots. */
  depth: number;
  isLeaf: boolean;
  isActive: boolean;
}

interface Row {
  id: number;
  parentId: number | null;
  isActive: boolean;
  name: string;
}

async function loadRows(locale: LocaleCode): Promise<Row[]> {
  const rows = await prisma.category.findMany({
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      parentId: true,
      isActive: true,
      translations: { where: translationFilter(locale), select: { locale: true, name: true } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    parentId: row.parentId,
    isActive: row.isActive,
    name: pickTranslation(row.translations, locale)?.name ?? `#${row.id}`,
  }));
}

/** Nested tree of every category (inactive ones flagged), for the tree pickers. */
export async function getAdminCategoryTree(locale: LocaleCode): Promise<CategoryTreeNode[]> {
  const rows = await loadRows(locale);
  const children = new Map<number | null, Row[]>();
  for (const row of rows) {
    const list = children.get(row.parentId) ?? [];
    list.push(row);
    children.set(row.parentId, list);
  }
  const build = (parentId: number | null, depth: number): CategoryTreeNode[] =>
    depth > 3
      ? []
      : (children.get(parentId) ?? []).map((row) => {
          const kids = build(row.id, depth + 1);
          return {
            id: row.id,
            name: row.name,
            ...(kids.length > 0 ? { children: kids } : {}),
            ...(row.isActive ? {} : { inactive: true }),
          };
        });
  return build(null, 1);
}

/** Flat lookup by id (names, root-to-leaf path, depth, leaf flag), e.g. for table cells and validation. */
export async function getAdminCategoryIndex(locale: LocaleCode): Promise<Map<number, AdminCategoryInfo>> {
  const rows = await loadRows(locale);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const hasChildren = new Set(rows.map((row) => row.parentId).filter((id): id is number => id !== null));
  const index = new Map<number, AdminCategoryInfo>();
  for (const row of rows) {
    const path: string[] = [];
    let current: Row | undefined = row;
    for (let guard = 0; current && guard < 3; guard += 1) {
      path.unshift(current.name);
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
    index.set(row.id, {
      id: row.id,
      name: row.name,
      parentId: row.parentId,
      path,
      depth: path.length,
      isLeaf: !hasChildren.has(row.id),
      isActive: row.isActive,
    });
  }
  return index;
}
