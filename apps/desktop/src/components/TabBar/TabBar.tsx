import { useEffect, useRef } from "react";

import { isDirty, type Tab } from "../../lib/tabs";

type Props = {
  tabs: Tab[];
  active: string | null;
  onActivate: (path: string) => void;
  onPin: (path: string) => void;
  onClose: (path: string) => void;
};

const fileName = (path: string) => path.split("/").pop() ?? path;

/** The open documents, like the tabs of Zed. They scroll sideways when they do
 * not fit. */
export default function TabBar({ tabs, active, onActivate, onPin, onClose }: Props) {
  const listRef = useRef<HTMLDivElement>(null);

  // Keep the active tab in view, such as one just opened past the right edge.
  useEffect(() => {
    if (!active) return;
    const tab = listRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(active)}"]`);
    tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, tabs.length]);

  // Name the tabs that share a file name with their folder, such as two README.md.
  const names = tabs.map((t) => fileName(t.path));
  const shared = (name: string) => names.filter((n) => n === name).length > 1;

  return (
    <div
      ref={listRef}
      role="tablist"
      className="tab-scroll flex min-w-0 flex-1 self-stretch overflow-x-auto"
      onWheel={(e) => {
        // A mouse wheel scrolls the tabs sideways.
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
      }}
    >
      {tabs.map((tab) => {
        const name = fileName(tab.path);
        const dir = tab.path.includes("/") ? tab.path.slice(0, tab.path.lastIndexOf("/")) : "";
        const selected = tab.path === active;
        const dirty = isDirty(tab);
        return (
          <div
            key={tab.path}
            data-path={tab.path}
            role="tab"
            aria-selected={selected}
            title={tab.path}
            className={`group flex max-w-60 shrink-0 cursor-default items-center gap-1.5 border-r border-neutral-200 pl-3 pr-1.5 text-sm dark:border-neutral-800 ${
              selected
                ? "bg-white text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100"
                : "text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
            }`}
            onClick={() => onActivate(tab.path)}
            onDoubleClick={() => onPin(tab.path)}
            onAuxClick={(e) => {
              if (e.button === 1) onClose(tab.path);
            }}
          >
            <span className={`truncate ${tab.preview ? "italic" : ""}`}>{name}</span>
            {dir && shared(name) && (
              <span className="truncate text-xs text-neutral-400 dark:text-neutral-500">{dir}</span>
            )}
            <button
              aria-label={`Close ${name}`}
              title={dirty ? "Unsaved changes" : "Close"}
              className="relative flex h-5 w-5 shrink-0 items-center justify-center rounded text-neutral-400 hover:bg-neutral-200 hover:text-neutral-700 dark:hover:bg-neutral-700 dark:hover:text-neutral-200"
              onClick={(e) => {
                e.stopPropagation();
                onClose(tab.path);
              }}
            >
              {/* A dirty tab shows a dot, and the close mark on hover. */}
              {dirty && (
                <span className="h-2 w-2 rounded-full bg-neutral-500 group-hover:hidden dark:bg-neutral-400" />
              )}
              <span className={dirty ? "hidden group-hover:inline" : selected ? "" : "invisible group-hover:visible"}>
                ×
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
