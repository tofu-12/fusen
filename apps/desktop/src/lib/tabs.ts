// The tabs of a window, like Zed: a single click in the file list opens a
// preview tab (shown in italics) that the next single click replaces. A tab is
// kept when it is double-clicked, edited, or given a fusen.

import type { DocumentState } from "../bindings/DocumentState";

export type ViewMode = "preview" | "source" | "edit";

/** An edit in progress. `base*` is the file as it was when the edit started or was last saved. */
export type EditState = {
  baseHash: string;
  baseContent: string;
  text: string;
  /** The file as changed outside Fusen while there were unsaved changes. */
  conflict: DocumentState | null;
  /** Counts the times the text was replaced from outside the editor, such as by a reload. */
  revision: number;
};

export type Tab = {
  path: string;
  preview: boolean;
  mode: ViewMode;
  edit: EditState | null;
};

export type Tabs = { tabs: Tab[]; active: string | null };

export const NO_TABS: Tabs = { tabs: [], active: null };

export const isDirty = (tab: Tab): boolean => !!tab.edit && tab.edit.text !== tab.edit.baseContent;

/** Starts an edit of `doc`, or replaces the text of `previous` with it. */
export const editFrom = (doc: DocumentState, previous?: EditState): EditState => ({
  baseHash: doc.hash,
  baseContent: doc.content,
  text: doc.content,
  conflict: null,
  revision: previous ? previous.revision + 1 : 0,
});

/**
 * Opens `path` and makes it active. Without `pin`, a new tab is a preview tab
 * and replaces the current preview tab.
 */
export function openTab({ tabs, active }: Tabs, path: string, pin: boolean): Tabs {
  const existing = tabs.find((t) => t.path === path);
  if (existing) {
    return {
      tabs: pin ? tabs.map((t) => (t.path === path ? { ...t, preview: false } : t)) : tabs,
      active: path,
    };
  }
  const tab: Tab = { path, preview: !pin, mode: "preview", edit: null };
  // A preview tab is never dirty: editing pins it.
  const previewIndex = tabs.findIndex((t) => t.preview && !isDirty(t));
  if (previewIndex !== -1) {
    const next = [...tabs];
    next[previewIndex] = tab;
    return { tabs: next, active: path };
  }
  const activeIndex = tabs.findIndex((t) => t.path === active);
  const at = activeIndex === -1 ? tabs.length : activeIndex + 1;
  return { tabs: [...tabs.slice(0, at), tab, ...tabs.slice(at)], active: path };
}

/** Closes `path`. If it was active, the tab to its right (or else left) becomes active. */
export function closeTab({ tabs, active }: Tabs, path: string): Tabs {
  const index = tabs.findIndex((t) => t.path === path);
  if (index === -1) return { tabs, active };
  const next = tabs.filter((t) => t.path !== path);
  if (active !== path) return { tabs: next, active };
  return { tabs: next, active: (next[index] ?? next[index - 1])?.path ?? null };
}

/** Applies `f` to the tab for `path`. */
export function updateTab({ tabs, active }: Tabs, path: string, f: (tab: Tab) => Tab): Tabs {
  return { tabs: tabs.map((t) => (t.path === path ? f(t) : t)), active };
}
