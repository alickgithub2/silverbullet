import { splitPath } from "@silverbulletmd/silverbullet/lib/tree_order";
import { datastore, editor } from "@silverbulletmd/silverbullet/syscalls";
import {
  allFolderPaths,
  planMove,
  withExpanded,
} from "../../../plug-api/ui/tree_model.ts";
import { shouldFocusModalFilter } from "../../lib/mobile.ts";
import type { NavigatorEngine } from "./engine.ts";
import { expansionKey } from "./expansion.ts";
import type { DerivedView } from "./hooks/use_derived.ts";
import type { ActiveView, PanelSetters, SharedRefs } from "./panel.ts";

/**
 * Hands focus back to the panel's filter input after a pointer gesture on the
 * tree blurred it. On a touch screen a focus made inside a tap raises the
 * on-screen keyboard, which would cover the tree the user is browsing, so
 * there it only happens when a keyboard is already in use -- the same rule as
 * a modal's filter (see `shouldFocusModalFilter`).
 */
export function handBackFocus(input: HTMLInputElement | null | undefined) {
  if (shouldFocusModalFilter()) input?.focus();
}

/**
 * What tree mode does to the tree itself: the expansion set (persisted per
 * view, so a dock comes back the way it was left) and drag-and-drop moves.
 * Split from the rest of the commands because these are the only ones that
 * write structure rather than act on a selection.
 */
export function createTreeCommands({
  view,
  engine,
  derived,
  refs,
  set,
  refresh,
}: {
  view?: ActiveView;
  engine: NavigatorEngine;
  derived: DerivedView;
  refs: SharedRefs;
  set: PanelSetters;
  refresh: () => void;
}) {
  const { expandedDirty, input: inputRef } = refs;
  const { setExpanded } = set;
  const { treeFiltering, treeDisplay } = derived;

  const expandAll = view?.meta.expandAll === true;

  function persistExpanded(next: Set<string>) {
    if (!view) return;
    // A page-scoped tree has nowhere to persist to: its paths are the current
    // page's, so a stored set would arrive on top of a different page's rows.
    const key = expansionKey(view.name, view.meta);
    if (key) void datastore.set(key, [...next]);
  }

  function toggleExpanded(path: string) {
    // Tree rows are drag sources, so they are exempt from the panel-wide
    // mousedown suppression (see NavRoot); a chevron click blurs the input,
    // and this hands it back (not on a touch screen without a keyboard, see
    // `handBackFocus`). A no-op for the keyboard path.
    handBackFocus(inputRef.current);
    // Filtering force-expands every pruned folder; a manual toggle in that
    // state would just be overridden on the next render, so skip it (and the
    // datastore write) rather than have it silently do nothing visible.
    if (treeFiltering) return;
    expandedDirty.current = true;
    setExpanded((prev) => {
      // Membership means "open" under one reading and "closed" under the
      // other, so flipping it is the same gesture either way.
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      persistExpanded(next);
      return next;
    });
  }

  function expandPath(path: string) {
    expandedDirty.current = true;
    setExpanded((prev) => {
      const next = withExpanded(prev, [path], expandAll);
      // `withExpanded` only ever adds or only ever removes, so an unchanged
      // size means it was already open.
      if (next.size === prev.size) return prev;
      persistExpanded(next);
      return next;
    });
  }

  function setAllFoldersExpanded(open: boolean) {
    if (!view || !treeDisplay || treeFiltering) return;
    handBackFocus(inputRef.current);
    const paths = allFolderPaths(treeDisplay.tree);
    expandedDirty.current = true;
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const path of paths) {
        if (open === expandAll) next.delete(path);
        else next.add(path);
      }
      persistExpanded(next);
      return next;
    });
  }

  /** A completed drag: `targetFolder` is `""` for a drop on the root area.
   * Resolves to the row's new path, or `undefined` when nothing moved. */
  async function moveNode(
    draggedPath: string,
    targetFolder: string,
  ): Promise<string | undefined> {
    // The drag's own mousedown blurred the input (same exemption as above).
    handBackFocus(inputRef.current);
    if (!view || !treeDisplay) return;
    const plan = planMove(
      treeDisplay.tree,
      draggedPath,
      targetFolder,
      view.meta.hierarchy.separator,
    );
    if (plan.kind === "none") return;
    if (plan.kind === "collision") {
      await editor.flashNotification(`${plan.newName} already exists`, "error");
      return;
    }
    try {
      await engine.move(view.name, plan.obj, plan.newName);
    } catch (e: any) {
      await editor.flashNotification(
        `Move failed: ${e?.message ?? e}`,
        "error",
      );
      return;
    }
    // Otherwise a drop on a collapsed folder just makes the row vanish.
    if (targetFolder) expandPath(targetFolder);
    // The rename's file events refresh us anyway; this only makes it prompt.
    refresh();
    return plan.newName;
  }

  /** A drop on a row's edge: `draggedPath` goes `position` of `anchorPath`,
   * moving into the anchor's folder first when it lives elsewhere. */
  async function reorderNode(
    draggedPath: string,
    anchorPath: string,
    position: "before" | "after",
  ) {
    handBackFocus(inputRef.current);
    if (!view || !treeDisplay) return;
    const separator = view.meta.hierarchy.separator;
    const split = (path: string) => splitPath(path, separator);
    const { folder, name: anchor } = split(anchorPath);
    let moved: string | undefined = draggedPath;
    if (split(draggedPath).folder !== folder) {
      moved = await moveNode(draggedPath, folder);
      if (moved === undefined) return;
    }
    try {
      await engine.reorder(view.name, {
        folder,
        name: split(moved).name,
        anchor,
        position,
      });
    } catch (e: any) {
      await editor.flashNotification(
        `Reorder failed: ${e?.message ?? e}`,
        "error",
      );
      return;
    }
    refresh();
  }

  return {
    toggleExpanded,
    expandPath,
    expandAllFolders: () => setAllFoldersExpanded(true),
    collapseAllFolders: () => setAllFoldersExpanded(false),
    moveNode,
    reorderNode,
  };
}
