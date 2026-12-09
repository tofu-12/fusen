import type { Element, ElementContent } from "hast";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import Markdown, { type Components } from "react-markdown";

import type { RenderedAsciidoc } from "../../lib/asciidoc";
import { onDocumentChanged, onImagesChanged, onPathsChanged, readInclude } from "../../lib/commands";
import { isAsciidoc } from "../../lib/documents";
import { locate, type Located } from "../../lib/fusen";
import { kindOf } from "../../lib/kinds";
import { classifyLink, imageSrc } from "../../lib/links";
import { rehypePlugins, remarkPlugins } from "../../lib/markdown";
import { selectionToAnchor, sourceToDomRanges } from "../../lib/sourceMap";
import type { ViewProps } from "./DocumentView";
import Mermaid from "./Mermaid";

function textOf(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(textOf).join("");
  return "";
}

const components: Components = {
  pre({ node, children, ...props }) {
    const code = node?.children.find(
      (c): c is Element => c.type === "element" && c.tagName === "code",
    );
    const classes = code?.properties.className;
    if (code && Array.isArray(classes) && classes.includes("language-mermaid")) {
      return <Mermaid code={textOf(code).replace(/\n$/, "")} />;
    }
    return <pre {...props}>{children}</pre>;
  },
};

type Marker = { id: string; top: number; left: number; color: string };

/** A fusen to highlight, in the document (`file` is `""`) or in a document it includes. */
type Shown = Located & { file: string };

/** The prefix the AsciiDoc sanitizer adds to IDs (see asciidoc.ts). */
const ID_PREFIX = "user-content-";

/** An AsciiDoc document as rendered, with the content it was rendered from. */
type Asciidoc = { path: string; content: string; rendered: RenderedAsciidoc };

/**
 * Renders an AsciiDoc document, again when a file it includes changes. The
 * renderer is loaded only when an AsciiDoc document is opened.
 */
function useAsciidoc(path: string, content: string, enabled: boolean, reloadKey: number) {
  const [result, setResult] = useState<Asciidoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  // The files the last rendering included; null after a failed rendering,
  // which is tried again when any file changes.
  const includes = useRef<Set<string> | null>(new Set());

  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    setError(null);
    import("../../lib/asciidoc")
      .then(({ renderAsciidoc }) => renderAsciidoc(path, content, readInclude))
      .then((rendered) => {
        if (stale) return;
        includes.current = rendered.includes;
        setResult({ path, content, rendered });
        setError(null);
      })
      .catch((e) => {
        if (stale) return;
        includes.current = null;
        setError(String(e));
      });
    return () => {
      stale = true;
    };
  }, [path, content, enabled, version, reloadKey]);

  useEffect(() => {
    if (!enabled) return;
    const changed = (paths: string[]) => {
      const files = includes.current;
      if (!files || paths.some((p) => files.has(p))) setVersion((v) => v + 1);
    };
    // Files change, and fusen are added to included documents.
    const unlisten = [onPathsChanged(changed), onDocumentChanged((p) => changed([p]))];
    return () => {
      unlisten.forEach((p) => p.then((f) => f()));
    };
  }, [enabled]);

  return { result: result?.path === path ? result : null, error };
}

/** Registers highlights with the CSS Custom Highlight API, one per kind. */
function applyHighlights(
  ranges: Map<string, Range[]>,
  located: ViewProps["located"],
  selectedId: string | null,
) {
  clearHighlights();
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return;
  const groups = new Map<string, Range[]>();
  for (const l of located) {
    const name = l.id === selectedId ? `fusen-selected-${l.kind}` : `fusen-${l.kind}`;
    groups.set(name, [...(groups.get(name) ?? []), ...(ranges.get(l.id) ?? [])]);
  }
  for (const [name, rs] of groups) {
    const highlight = new Highlight(...rs);
    if (name.startsWith("fusen-selected-")) highlight.priority = 1;
    CSS.highlights.set(name, highlight);
  }
}

function clearHighlights() {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return;
  for (const name of [...CSS.highlights.keys()]) {
    if (name.startsWith("fusen-")) CSS.highlights.delete(name);
  }
}

export default function Preview({
  doc,
  kinds,
  located,
  selectedId,
  scrollRequest,
  onSelectFusen,
  onSelection,
  anchorRequest,
  onFollowLink,
  onIncludedChange,
  reloadKey,
}: ViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const rangesRef = useRef(new Map<string, Range[]>());
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [imageVersion, setImageVersion] = useState(0);

  useEffect(() => {
    const unlisten = onImagesChanged(() => setImageVersion((v) => v + 1));
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  const asciidoc = isAsciidoc(doc.path);
  const adoc = useAsciidoc(doc.path, doc.content, asciidoc, reloadKey);

  const markdown = useMemo(
    () =>
      asciidoc ? null : (
      <Markdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins(doc.content)}
        components={{
          ...components,
          img: ({ node, src, ...props }) => (
            <img {...props} src={src ? imageSrc(src, doc.path, imageVersion) : src} />
          ),
        }}
      >
        {doc.content}
      </Markdown>
    ),
    [asciidoc, doc.content, doc.path, imageVersion],
  );

  const adocResult = adoc.result;
  const rendered = useMemo(
    () =>
      adocResult &&
      toJsxRuntime(adocResult.rendered.tree, {
        Fragment,
        jsx,
        jsxs,
        passNode: true,
        components: {
          ...components,
          img: ({ node, src, ...props }: React.ComponentProps<"img"> & { node?: unknown }) => (
            <img {...props} src={src ? imageSrc(src, doc.path, imageVersion) : src} />
          ),
        } as never,
      }),
    [adocResult, doc.path, imageVersion],
  );
  const content = asciidoc ? rendered : markdown;

  // What the preview shows was rendered from this content; the fusen are
  // located in it only once the rendering is up to date.
  const source = asciidoc ? (adocResult?.content ?? "") : doc.content;
  const upToDate = source === doc.content;
  const sourceOf = useCallback(
    (file: string) => (file === "" ? source : adocResult?.rendered.documents.get(file)?.content),
    [source, adocResult],
  );

  /** The fusen in the document, then those in the documents it includes. */
  const shown = useMemo<Shown[]>(() => {
    if (!upToDate) return [];
    const own = located.map((l) => ({ ...l, file: "" }));
    const included = [...(adocResult?.rendered.documents.values() ?? [])].flatMap((d) =>
      d.hash ? locate(d.content, d.hash, d.fusen).map((l) => ({ ...l, file: d.path })) : [],
    );
    return [...own, ...included];
  }, [located, adocResult, upToDate]);

  // The fusen panel shows the fusen of the included documents too.
  useEffect(() => {
    if (adocResult) onIncludedChange([...adocResult.rendered.documents.values()]);
  }, [adocResult, onIncludedChange]);

  const showFusen = onSelectFusen;

  const updateMarkers = useCallback(() => {
    const root = contentRef.current;
    if (!root) return;
    const base = root.getBoundingClientRect();
    const byLine = new Map<number, number>();
    const next: Marker[] = [];
    for (const l of shown) {
      const first = rangesRef.current.get(l.id)?.[0];
      const rect = first?.getClientRects()[0];
      if (!rect) continue;
      const top = Math.round(rect.top - base.top);
      const stacked = byLine.get(top) ?? 0;
      byLine.set(top, stacked + 1);
      next.push({ id: l.id, top, left: stacked * 10, color: kindOf(kinds, l.kind).color });
    }
    setMarkers((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, [shown, kinds]);

  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const ranges = new Map<string, Range[]>();
    for (const l of shown) {
      const text = sourceOf(l.file);
      if (text != null) ranges.set(l.id, sourceToDomRanges(root, l.file, text, l));
    }
    rangesRef.current = ranges;
    applyHighlights(ranges, shown, selectedId);
    updateMarkers();
    return clearHighlights;
  }, [content, shown, sourceOf, kinds, selectedId, updateMarkers]);

  // Mermaid diagrams and window resizes move the text.
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const observer = new ResizeObserver(() => updateMarkers());
    observer.observe(root);
    return () => observer.disconnect();
  }, [updateMarkers]);

  useEffect(() => {
    if (!scrollRequest) return;
    const first = rangesRef.current.get(scrollRequest.id)?.[0];
    const el = first?.startContainer.parentElement;
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [scrollRequest]);

  const handleMouseUp = () => {
    requestAnimationFrame(() => {
      const root = contentRef.current;
      const selection = window.getSelection();
      if (!root || !selection || selection.isCollapsed || selection.rangeCount === 0) {
        onSelection(null);
        return;
      }
      const range = selection.getRangeAt(0);
      const found = upToDate ? selectionToAnchor(root, sourceOf, range) : null;
      const included = found?.file ? adocResult?.rendered.documents.get(found.file) : undefined;
      const rects = range.getClientRects();
      const last = rects[rects.length - 1] ?? range.getBoundingClientRect();
      if (!found || (found.file && !included?.hash)) {
        onSelection(null);
        return;
      }
      onSelection({
        anchor: found.anchor,
        target: included?.hash ? { path: included.path, hash: included.hash } : undefined,
        x: last.left,
        y: last.bottom,
      });
    });
  };

  const scrollToHeading = (id: string) => {
    // AsciiDoc IDs are prefixed by the sanitizer.
    const target = id
      ? contentRef.current?.querySelector(`[id="${CSS.escape(id)}"], [id="${CSS.escape(ID_PREFIX + id)}"]`)
      : null;
    if (target) target.scrollIntoView({ block: "start", behavior: "smooth" });
    else scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  // A link from another document asked for a heading in this one.
  useEffect(() => {
    if (anchorRequest) scrollToHeading(anchorRequest.id);
    // Run when the request or the rendered document changes.
  }, [anchorRequest, content]);

  const handleClick = (e: React.MouseEvent) => {
    // Links never navigate the window: headings scroll, other documents
    // open in Fusen, and URLs open in the browser.
    const link = (e.target as HTMLElement).closest("a[href]");
    if (link && contentRef.current?.contains(link)) {
      e.preventDefault();
      const target = classifyLink(link.getAttribute("href") ?? "", doc.path);
      if (target.kind === "anchor") scrollToHeading(target.id);
      else onFollowLink(target);
      return;
    }
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    const caret = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (!caret) return;
    for (const [id, ranges] of rangesRef.current) {
      if (ranges.some((r) => r.isPointInRange(caret.startContainer, caret.startOffset))) {
        showFusen(id);
        return;
      }
    }
  };

  return (
    <div ref={scrollRef} className="h-full overflow-y-auto">
      <div className="relative mx-auto max-w-3xl py-8 pr-10 pl-14">
        <div className="absolute top-8 left-4">
          {markers.map((m) => (
            <button
              key={m.id}
              className="fusen-dot absolute"
              style={{
                top: m.top,
                left: m.left,
                background: m.color,
                outline: m.id === selectedId ? "2px solid #404040" : undefined,
              }}
              title="Show fusen"
              onClick={() => showFusen(m.id)}
            />
          ))}
        </div>
        <div
          ref={contentRef}
          // AsciiDoc can pass HTML with any class through; `contain: paint`
          // keeps it inside the document, so that it cannot cover the window.
          className={`prose dark:prose-invert prose-neutral max-w-none flow-root ${asciidoc ? "[contain:paint]" : ""}`}
          onMouseUp={handleMouseUp}
          onClick={handleClick}
        >
          {asciidoc && adoc.error ? (
            <p className="text-sm text-red-600 dark:text-red-400">Cannot show this document: {adoc.error}</p>
          ) : asciidoc && !adocResult ? (
            <p className="text-sm text-neutral-500 dark:text-neutral-400">Loading…</p>
          ) : (
            content
          )}
        </div>
      </div>
    </div>
  );
}
