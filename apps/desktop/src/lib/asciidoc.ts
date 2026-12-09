// The preview of AsciiDoc documents.
//
// Asciidoctor.js converts the document to HTML, which is parsed into a hast
// tree and sanitized: AsciiDoc can pass raw HTML through (`++++` blocks,
// `pass:[]`), and the document must not be able to run scripts in the window.
//
// Fusen are anchored to source lines, so the preview must know where each
// piece of text comes from. Asciidoctor's source map gives the file and line
// where each block starts; the converter writes it on the block's element as
// `data-src`. The text nodes are then aligned with the source in order,
// starting again at each block's line, and wrapped in leaves with source
// ranges, as the Markdown preview does (see sourceMap.ts).
//
// Included files (`include::`) are read with `read_include`. Text from an
// included document is mapped to that document (its leaves have `data-f`),
// so fusen added to it go to the included file. Text from an included file
// that is not a document, such as source code, is mapped to the `include::`
// line that includes it.

import type { Element, ElementContent, Root, RootContent, Text } from "hast";
import { fromHtml } from "hast-util-from-html";
import { defaultSchema, sanitize, type Schema } from "hast-util-sanitize";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import { unified } from "unified";

import type { IncludedFile } from "../bindings/IncludedFile";
import { MATH_CLASS } from "./math";

export type ReadInclude = (path: string) => Promise<IncludedFile>;

/** A rendered AsciiDoc document. */
export type RenderedAsciidoc = {
  tree: Root;
  /** The included documents, by path relative to the project root. */
  documents: Map<string, IncludedFile>;
  /** Every file the document includes, readable or not, to render again when one changes. */
  includes: Set<string>;
};

/** How deep includes may nest, as in Asciidoctor. */
const MAX_DEPTH = 64;

/** Where the lines of one `include::` come from. */
type Include = {
  /** The key of the file with the `include::` line. */
  parent: string;
  /** The `include::` line in that file (1-based, in the file itself). */
  line: number;
  /** The included document, or null for a file that is not a document or could not be read. */
  document: IncludedFile | null;
  /** The line in the file of each included line, for `lines=` and `tags=`. */
  lineMap: number[] | null;
};

/** A file the text can come from: the document (key `""`) or an include. */
type Files = {
  /** The document being rendered. */
  path: string;
  content: string;
  includes: Map<string, Include>;
  /**
   * The include pushed at each `include::` line, by `<key>|<line>` (the line
   * as Asciidoctor counts it). Asciidoctor's source map gives a block that
   * starts or ends with included lines the location of the `include::` line.
   */
  directives: Map<string, string>;
};

/**
 * Renders an AsciiDoc document. `path` is relative to the project root.
 */
export async function renderAsciidoc(
  path: string,
  content: string,
  readInclude: ReadInclude,
): Promise<RenderedAsciidoc> {
  const { load, Extensions, Html5Converter } = await import("@asciidoctor/core");

  const files: Files = { path, content, includes: new Map(), directives: new Map() };
  const reads = new Map<string, Promise<IncludedFile>>();
  const included = new Set<string>();
  const read = (p: string) => {
    let r = reads.get(p);
    if (!r) {
      r = readInclude(p);
      reads.set(p, r);
    }
    return r;
  };

  const registry = Extensions.create();
  registry.includeProcessor(function () {
    this.process(async (_doc, reader, target, attrs) => {
      const parent: string = reader.file ?? "";
      // The `include::` line has been read already.
      const directive = `${parent}|${reader.lineno - 1}`;
      const line = lineInFile(files, parent, reader.lineno - 1);
      const key = `${files.includes.size + 1}:`;
      const unresolved = (why: string) => {
        files.includes.set(key + "unresolved", { parent, line, document: null, lineMap: null });
        if ("optional-option" in attrs) return;
        files.directives.set(directive, key + "unresolved");
        reader.pushInclude([`Unresolved directive - include::${target}[] (${why})`], key + "unresolved", target, 1, {});
      };

      const chain = ancestors(files, parent);
      if (chain.length >= MAX_DEPTH) return unresolved("too deeply nested");
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return unresolved("only files in the project can be included");
      const wanted = target.startsWith("/") ? target : join(dirname(pathOf(files, parent)), target);
      let file: IncludedFile;
      try {
        file = await read(wanted);
      } catch (e) {
        included.add(wanted);
        return unresolved(e instanceof Error ? e.message : String(e));
      }
      included.add(file.path);
      if (file.path === path || chain.some((k) => files.includes.get(k)?.document?.path === file.path)) {
        return unresolved("it includes itself");
      }

      const all = file.content.split(/\r?\n/);
      if (all.length > 0 && all[all.length - 1] === "") all.pop();
      const lineMap = selectLines(all, attrs);
      const lines = lineMap ? lineMap.map((n) => all[n - 1]) : all;
      // The key ends with the file's name, so that Asciidoctor processes the
      // directives in an included AsciiDoc file.
      const fileKey = key + file.path;
      files.includes.set(fileKey, {
        parent,
        line,
        document: file.hash != null ? file : null,
        lineMap,
      });
      files.directives.set(directive, fileKey);
      const pushAttrs = lineMap ? { ...attrs, "partial-option": "" } : attrs;
      reader.pushInclude(lines, fileKey, target, 1, pushAttrs);
    });
  });
  registry.block(function () {
    this.named("mermaid");
    this.onContexts("listing", "literal");
    this.parseContentAs("raw");
    this.process(function (parent, reader) {
      return this.createListingBlock(parent, reader.getLines(), { style: "source", language: "mermaid" });
    });
  });

  // Writes where each block starts on its element. The token tells these
  // marks from `data-src` attributes written in the document's raw HTML.
  const token = Math.random().toString(36).slice(2);
  class SourceMarks extends Html5Converter {
    async convert(node: SourceNode, transform?: string | null, opts?: object | null) {
      const out = await super.convert(node as never, transform, opts);
      const at = node.sourceLocation;
      if (typeof out !== "string" || !at || node.context === "document") return out;
      const mark = `${token}|${escapeAttr(at.file ?? "")}|${at.lineno}`;
      return out.replace(/^(\s*<[a-zA-Z][a-zA-Z0-9]*)/, `$1 data-src="${mark}"`);
    }
  }

  const doc = await load(content, {
    safe: "secure",
    sourcemap: true,
    extension_registry: registry,
    converter: new SourceMarks("html5"),
    attributes: {
      showtitle: "",
      // Links to other documents keep their extension, so they open in Fusen.
      relfilesuffix: ".adoc",
    },
  } as never);
  const html = String(await doc.convert());

  const tree = sanitize(fromHtml(html, { fragment: true }), SCHEMA) as Root;
  fixLinksAndImages(tree);
  arrangeToc(tree);
  insertHeaderTable(tree, content);
  convertMath(tree);
  const processed = (await unified()
    .use(rehypeKatex)
    .use(rehypeHighlight, { plainText: ["mermaid"] })
    .run(tree)) as Root;
  markSectionNumbers(processed, files);
  markCaptions(processed, files);
  markPositions(processed, files, token);
  moveHeaderTableFirst(processed);

  const documents = new Map<string, IncludedFile>();
  for (const inc of files.includes.values()) {
    if (inc.document) documents.set(inc.document.path, inc.document);
  }
  return { tree: processed, documents, includes: included };
}

type SourceNode = {
  context: string;
  sourceLocation?: { file?: string | null; lineno: number } | null;
};

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

// --- Paths and includes ---

function dirname(p: string): string {
  const i = p.lastIndexOf("/");
  return i === -1 ? "" : p.slice(0, i);
}

/** Joins a relative path to a directory, keeping `..` that go above the root
 * (the backend refuses them). */
function join(dir: string, rel: string): string {
  const parts = dir ? dir.split("/") : [];
  for (const part of rel.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

/** The keys of the includes that lead to `key`, innermost first. */
function ancestors(files: Files, key: string): string[] {
  const chain: string[] = [];
  for (let k = key; k !== ""; k = files.includes.get(k)?.parent ?? "") chain.push(k);
  return chain;
}

/** The path of the file with key `key`, for resolving the includes in it. */
function pathOf(files: Files, key: string): string {
  if (key === "") return files.path;
  return key.slice(key.indexOf(":") + 1);
}

/** The line in the file itself of line `n` of what was pushed for `key`. */
function lineInFile(files: Files, key: string, n: number): number {
  const map = files.includes.get(key)?.lineMap;
  return map ? (map[n - 1] ?? n) : n;
}

/**
 * The lines of a file that `lines=` or `tag=`/`tags=` select (1-based), or
 * null for all of them. Tag directive lines are left out. This follows
 * Asciidoctor's reader (`filterLinesByLinenos` and `filterLinesByTags`), so
 * that the line numbers match what it renders.
 */
function selectLines(lines: string[], attrs: Record<string, string>): number[] | null {
  const split = (value: string) => value.split(value.includes(";") || !value.includes(",") ? ";" : ",").map((v) => v.trim());
  if (attrs.lines != null) {
    const picked = new Set<number>();
    for (const part of split(attrs.lines)) {
      const sep = part.indexOf("..");
      if (sep !== -1) {
        const from = parseInt(part.slice(0, sep), 10) || 0;
        const toText = part.slice(sep + 2);
        const to = toText === "" ? -1 : parseInt(toText, 10) || 0;
        const last = to < 0 ? lines.length : Math.min(to, lines.length);
        for (let n = Math.max(from, 1); n <= last; n++) picked.add(n);
      } else {
        const n = parseInt(part, 10);
        if (n >= 1 && n <= lines.length) picked.add(n);
      }
    }
    // Nothing valid means the whole file, as in Asciidoctor.
    const valid = split(attrs.lines).some((part) => /^\d/.test(part));
    return valid ? [...picked].sort((a, b) => a - b) : null;
  }

  // The tags, in the order written: name -> selected.
  const tags = new Map<string, boolean>();
  if (attrs.tag != null) {
    const tag = attrs.tag;
    if (!tag || tag === "!") return null;
    if (tag.startsWith("!")) tags.set(tag.slice(1), false);
    else tags.set(tag, true);
  } else if (attrs.tags != null) {
    for (const t of split(attrs.tags)) {
      if (!t || t === "!") continue;
      if (t.startsWith("!")) tags.set(t.slice(1), false);
      else tags.set(t, true);
    }
    if (tags.size === 0) return null;
  } else {
    return null;
  }

  let select: boolean;
  let baseSelect: boolean;
  let wildcard: boolean | undefined;
  if (tags.has("**")) {
    select = baseSelect = tags.get("**")!;
    tags.delete("**");
    if (tags.has("*")) {
      wildcard = tags.get("*");
      tags.delete("*");
    } else if (!select && [...tags.values()][0] === false) {
      wildcard = true;
    }
  } else if (tags.has("*")) {
    if ([...tags.keys()][0] === "*") {
      wildcard = tags.get("*")!;
      select = baseSelect = !wildcard;
    } else {
      select = baseSelect = false;
      wildcard = tags.get("*");
    }
    tags.delete("*");
  } else {
    select = baseSelect = ![...tags.values()].includes(true);
  }

  const directive = /\b(?:tag|(e)nd)::(\S+?)\[\](?=$|[ \r])/;
  const stack: [string, boolean][] = [];
  let active: string | null = null;
  const picked: number[] = [];
  lines.forEach((text, i) => {
    const m = text.includes("::") && text.includes("[]") ? directive.exec(text) : null;
    if (m) {
      const [, isEnd, tag] = m;
      if (isEnd) {
        if (tag === active) {
          stack.pop();
          [active, select] = stack.length === 0 ? [null, baseSelect] : stack[stack.length - 1];
        } else if (tags.has(tag)) {
          const at = stack.map(([k]) => k).lastIndexOf(tag);
          if (at >= 0) stack.splice(at, 1);
        }
      } else if (tags.has(tag)) {
        select = tags.get(tag)!;
        stack.push([(active = tag), select]);
      } else if (wildcard !== undefined) {
        select = active && !select ? false : wildcard;
        stack.push([(active = tag), select]);
      }
      return;
    }
    if (select) picked.push(i + 1);
  });
  return picked;
}

// --- Sanitizing ---

type AttributeList = NonNullable<Schema["attributes"]>[string];

/** Allows any class, which the default schema limits on some elements. */
function anyClass(list: AttributeList | undefined): AttributeList {
  const rest = (list ?? []).filter((e) => (typeof e === "string" ? e : e[0]) !== "className");
  return [...rest, "className"];
}

/** The prefix the sanitizer adds to IDs, so that they cannot clobber globals. */
export const ID_PREFIX = "user-content-";

const SCHEMA: Schema = {
  ...defaultSchema,
  clobberPrefix: ID_PREFIX,
  // `picture` and `source` could load images from other sites (see fixLinksAndImages).
  tagNames: [
    ...(defaultSchema.tagNames ?? []).filter((t) => t !== "picture" && t !== "source"),
    "mark",
    "u",
    "small",
    "abbr",
    // Table titles.
    "caption",
  ],
  attributes: {
    ...Object.fromEntries(
      Object.entries(defaultSchema.attributes ?? {}).map(([tag, list]) => [
        tag,
        anyClass(list).filter((e) => (typeof e === "string" ? e : e[0]) !== "srcSet"),
      ]),
    ),
    "*": [...anyClass(defaultSchema.attributes?.["*"]), "dataSrc"],
    ol: [...anyClass(defaultSchema.attributes?.ol), "type", "reversed"],
  },
};

/**
 * Fixes links to Markdown documents, and removes the source of images that
 * are not in the project. An attribute
 * can take in the lines of an included file (with a `\` at the end of its
 * line), and an image URL made from it would send them to another site.
 */
function fixLinksAndImages(tree: Root) {
  const visit = (node: Root | Element) => {
    for (const child of node.children) {
      if (child.type !== "element") continue;
      const src = child.properties.src;
      if (child.tagName === "img" && typeof src === "string" && /^[a-z][a-z0-9+.-]*:|^\/\//i.test(src)) {
        delete child.properties.src;
      }
      delete child.properties.srcSet;
      // `<<README.md#,...>>` gets the AsciiDoc suffix too: `README.md.adoc`.
      const href = child.properties.href;
      if (child.tagName === "a" && typeof href === "string") {
        child.properties.href = href.replace(/(\.(?:md|adoc|asciidoc))\.adoc(?=#|$)/i, "$1");
      }
      visit(child);
    }
  };
  visit(tree);
}

/**
 * Makes the table of contents read like a section: it comes after the text
 * under the title (the preamble), and its title is an `h2`. Asciidoctor's
 * default title, "Table of Contents", becomes "Contents"; a `:toc-title:` is
 * kept. A table of contents placed with `toc::[]` stays where it is.
 */
function arrangeToc(tree: Root) {
  const top = tree.children;
  const isId = (c: RootContent, id: string) =>
    c.type === "element" && c.properties.id === `${ID_PREFIX}${id}`;
  const tocIndex = top.findIndex((c) => isId(c, "toc"));
  if (tocIndex === -1) return;
  const toc = top[tocIndex] as Element;

  const title = findElement(toc, (e) => e.properties.id === `${ID_PREFIX}toctitle`);
  if (title) {
    const text = textOf(title).trim();
    title.tagName = "h2";
    if (text === "Table of Contents") title.children = [{ type: "text", value: "Contents" }];
  }

  const preambleIndex = top.findIndex((c) => isId(c, "preamble"));
  if (preambleIndex > tocIndex) {
    top.splice(tocIndex, 1);
    // The preamble moved up by one; insert after it.
    top.splice(preambleIndex, 0, toc);
  }
}

// --- Header attributes ---

/**
 * Shows the attribute entries of the document header (`:name: value`), and
 * the author and revision lines, as a two-column table, like YAML front
 * matter in Markdown. It is moved above the title once the text is mapped
 * (see moveHeaderTableFirst).
 */
function insertHeaderTable(tree: Root, content: string) {
  const rows: { key: string; value: string; generatedKey: boolean }[] = [];
  const lines = content.split(/\r?\n/);
  // The author and revision lines follow the title, one after the other.
  let state: "start" | "author" | "revision" | "attributes" = "start";
  for (const text of lines) {
    if (text.trim() === "") break;
    if (text.startsWith("//")) continue;
    if (state === "start" && /^=\s+\S/.test(text)) {
      state = "author";
      continue;
    }
    const entry = /^:(!?\w[\w-]*!?):(?:\s+(.*))?$/.exec(text);
    if (entry) {
      rows.push({ key: entry[1], value: entry[2] ?? "", generatedKey: false });
      if (state !== "start") state = "attributes";
    } else if (state === "author" || state === "revision") {
      rows.push({ key: state, value: text, generatedKey: true });
      state = state === "author" ? "revision" : "attributes";
    } else {
      break;
    }
  }
  if (rows.length === 0) return;
  const cell = (tag: string, text: string, generated = false): Element => ({
    type: "element",
    tagName: tag,
    properties: generated ? { className: [GENERATED] } : {},
    children: text ? [{ type: "text", value: text }] : [],
  });
  const table: Element = {
    type: "element",
    tagName: "table",
    properties: { className: ["front-matter"] },
    children: [
      {
        type: "element",
        tagName: "tbody",
        properties: {},
        children: rows.map((r) => ({
          type: "element",
          tagName: "tr",
          properties: {},
          children: [cell("th", r.key, r.generatedKey), cell("td", r.value)],
        })),
      },
    ],
  };
  const title = tree.children.findIndex((c) => c.type === "element" && c.tagName === "h1");
  tree.children.splice(title + 1, 0, table);
}

/**
 * Shows the header table above the title. It is placed after the title until
 * the text is mapped to the source, because the text is mapped in the order
 * of the source, where the title comes first.
 */
function moveHeaderTableFirst(tree: Root) {
  const index = tree.children.findIndex(
    (c) => c.type === "element" && c.tagName === "table" && hasClass(c, "front-matter"),
  );
  if (index <= 0) return;
  const [table] = tree.children.splice(index, 1);
  tree.children.unshift(table);
}

// --- Math ---

/**
 * Turns the LaTeX math that Asciidoctor writes for MathJax (`\(...\)` inline,
 * `\[...\]` in stem blocks) into wrappers for rehype-katex. AsciiMath is left
 * as it is.
 */
function convertMath(tree: Root) {
  const visit = (node: Root | Element, inCode: boolean) => {
    const children = node.children as (RootContent | ElementContent)[];
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.type === "element") {
        if (hasClass(child, "stemblock")) {
          const content = findElement(child, (e) => hasClass(e, "content"));
          const text = content ? textOf(content).trim() : "";
          const m = /^\\\[([\s\S]*)\\\]$/.exec(text);
          if (content && m) content.children = [mathWrapper(m[1], true)];
          continue;
        }
        visit(child, inCode || child.tagName === "pre" || child.tagName === "code");
      } else if (child.type === "text" && !inCode && child.value.includes("\\(")) {
        const parts = splitInlineMath(child.value);
        if (parts.length > 1) {
          children.splice(i, 1, ...parts);
          i += parts.length - 1;
        }
      }
    }
  };
  visit(tree, false);
}

function splitInlineMath(value: string): ElementContent[] {
  const out: ElementContent[] = [];
  const re = /\\\(([\s\S]*?)\\\)/g;
  let last = 0;
  for (let m = re.exec(value); m; m = re.exec(value)) {
    if (m.index > last) out.push({ type: "text", value: value.slice(last, m.index) });
    out.push(mathWrapper(m[1], false));
    last = m.index + m[0].length;
  }
  if (last < value.length) out.push({ type: "text", value: value.slice(last) });
  return out;
}

function mathWrapper(tex: string, display: boolean): Element {
  const code: Element = {
    type: "element",
    tagName: "code",
    properties: { className: ["language-math", display ? "math-display" : "math-inline"] },
    children: [{ type: "text", value: tex }],
  };
  return {
    type: "element",
    tagName: display ? "div" : "span",
    properties: { className: [MATH_CLASS], dataTex: tex },
    children: [display ? { type: "element", tagName: "pre", properties: {}, children: [code] } : code],
  };
}

/**
 * Marks the numbers Asciidoctor puts before section titles (`:sectnums:`
 * gives "1.2. Title", an appendix "Appendix A: Title") as generated, so that
 * the title is mapped to its source without them. A title whose source starts
 * with the same text is left as it is.
 */
function markSectionNumbers(tree: Root, files: Files) {
  const sources = [files.content, ...[...files.includes.values()].map((i) => i.document?.content ?? "")];
  const number = /^((?:\d+\.)+ |Appendix [A-Z]+: |[A-Z]\. )/;
  const visit = (node: Root | Element) => {
    for (const child of node.children) {
      if (child.type !== "element") continue;
      if (!/^h[1-6]$/.test(child.tagName)) {
        visit(child);
        continue;
      }
      // The first text in the title, possibly inside an anchor or a span.
      let parent: Element = child;
      while (parent.children[0]?.type === "element") parent = parent.children[0];
      const first = parent.children[0];
      if (first?.type !== "text") continue;
      const m = number.exec(first.value);
      if (!m || sources.some((src) => src.includes(first.value))) continue;
      parent.children.splice(
        0,
        1,
        { type: "element", tagName: "span", properties: { className: [GENERATED] }, children: [{ type: "text", value: m[0] }] },
        { type: "text", value: first.value.slice(m[0].length) },
      );
    }
  };
  visit(tree);
}

/**
 * Marks the captions Asciidoctor puts before block titles ("Table 1. ",
 * "Figure 2. ", or a `caption=` attribute) as generated, so that the title is
 * mapped to its `.Title` line without them.
 */
function markCaptions(tree: Root, files: Files) {
  const titles = new Set<string>();
  for (const src of [files.content, ...[...files.includes.values()].map((i) => i.document?.content ?? "")]) {
    for (const line of src.split(/\r?\n/)) {
      const m = /^\.([^\s.].*)$/.exec(line);
      if (m) titles.add(m[1].trim());
    }
  }
  const visit = (node: Root | Element) => {
    for (const child of node.children) {
      if (child.type !== "element") continue;
      if (!hasClass(child, "title")) {
        visit(child);
        continue;
      }
      const first = child.children[0];
      if (child.children.length !== 1 || first?.type !== "text") continue;
      const text = first.value.trim();
      if (titles.has(text)) continue;
      // The longest title line that the text ends with.
      let title = "";
      for (const t of titles) if (t.length > title.length && text.endsWith(t)) title = t;
      if (!title) continue;
      const caption = first.value.slice(0, first.value.lastIndexOf(title));
      child.children = [
        { type: "element", tagName: "span", properties: { className: [GENERATED] }, children: [{ type: "text", value: caption }] },
        { type: "text", value: first.value.slice(caption.length) },
      ];
    }
  };
  visit(tree);
}

// --- Source positions ---

/** Elements whose children are never text worth mapping. */
const NO_TEXT_CHILDREN = new Set(["table", "thead", "tbody", "tfoot", "tr", "ul", "ol", "dl", "colgroup"]);

/** The class of elements whose text Fusen generates. */
const GENERATED = "generated";

/** Generated text that is not in the source. */
function isGenerated(el: Element): boolean {
  if (hasClass(el, GENERATED)) return true;
  const id = el.properties.id;
  if (typeof id === "string" && (id === `${ID_PREFIX}toc` || id === `${ID_PREFIX}footnotes`)) return true;
  if (el.tagName === "td" && hasClass(el, "icon")) return true;
  return hasClass(el, "conum") || (el.tagName === "sup" && hasClass(el, "footnote"));
}

/** The file whose text is being aligned. */
type Place = { key: string };

/** The source text belongs to: a document, or a fixed range for files that
 * are not documents. */
type Owner =
  | { kind: "document"; file: string; source: string }
  | { kind: "directive"; file: string; start: number; end: number };

function markPositions(tree: Root, files: Files, token: string) {
  const owners = new Map<string, Owner>();
  const cursors = new Map<string, number>();

  const ownerOf = (key: string): Owner => {
    let owner = owners.get(key);
    if (owner) return owner;
    const inc = files.includes.get(key);
    if (key === "" || !inc) {
      owner = { kind: "document", file: "", source: files.content };
    } else if (inc.document) {
      owner = { kind: "document", file: inc.document.path, source: inc.document.content };
    } else {
      // Not a document: the text maps to the `include::` line, in the nearest document.
      const parent = ownerOf(inc.parent);
      if (parent.kind === "directive") {
        owner = parent;
      } else {
        const start = lineStart(parent.source, inc.line);
        const newline = parent.source.indexOf("\n", start);
        const end = newline === -1 ? parent.source.length : newline;
        owner = { kind: "directive", file: parent.file, start, end };
      }
    }
    owners.set(key, owner);
    return owner;
  };

  const leafProps = (file: string, start: number, end: number) => ({
    dataS: start,
    dataE: end,
    dataLeaf: "",
    ...(file ? { dataF: file } : {}),
  });

  /**
   * The leaf properties of a text in the file with key `key`. If the text is
   * not found there, it is looked for in the files that file includes, as
   * the source map can give the last block of an include the location of the
   * `include::` line.
   */
  const placeText = (text: string, key: string) => {
    const keys = [key, ...[...files.includes.keys()].filter((k) => k !== key && ancestors(files, k).includes(key))];
    for (const k of keys) {
      const owner = ownerOf(k);
      if (owner.kind === "directive") {
        if (k !== key) continue;
        return { ...leafProps(owner.file, owner.start, owner.end), dataAtom: "" };
      }
      const range = alignText(text, owner.source, cursors.get(k) ?? 0);
      if (!range) continue;
      cursors.set(k, range.end);
      return leafProps(owner.file, range.start, range.end);
    }
    return null;
  };

  const walk = (node: Root | Element, place: Place) => {
    const children = node.children as (RootContent | ElementContent)[];
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.type === "element") {
        if (isGenerated(child)) continue;
        let inner = place;
        const mark = child.properties.dataSrc;
        delete child.properties.dataSrc;
        if (typeof mark === "string" && mark.startsWith(`${token}|`)) {
          const bar = mark.lastIndexOf("|");
          let key = mark.slice(token.length + 1, bar);
          let n = parseInt(mark.slice(bar + 1), 10);
          // A block at an `include::` line is in the included file; carry on
          // where the text of that file is up to.
          let redirected = false;
          for (let child = files.directives.get(`${key}|${n}`); child; child = files.directives.get(`${key}|${n}`)) {
            key = child;
            n = 1;
            redirected = true;
          }
          inner = { key };
          const owner = ownerOf(key);
          if (owner.kind === "document" && n >= 1 && (!redirected || !cursors.has(key))) {
            // A redirected block is the first of its include, unless the
            // include has been seen: then carry on where its text is up to.
            cursors.set(key, blockStart(owner.source, lineInFile(files, key, n)));
          }
        }
        if (hasClass(child, MATH_CLASS)) {
          const tex = String(child.properties.dataTex ?? "");
          delete child.properties.dataTex;
          const owner = ownerOf(inner.key);
          if (owner.kind === "directive") {
            Object.assign(child.properties, leafProps(owner.file, owner.start, owner.end), { dataAtom: "" });
          } else {
            const from = cursors.get(inner.key) ?? 0;
            const at = owner.source.indexOf(tex, from);
            if (at !== -1) {
              const [start, end] = widenMath(owner.source, at, at + tex.length);
              Object.assign(child.properties, leafProps(owner.file, start, end), { dataAtom: "" });
              cursors.set(inner.key, end);
            }
          }
          continue;
        }
        walk(child, inner);
      } else if (
        child.type === "text" &&
        node.type === "element" &&
        !NO_TEXT_CHILDREN.has(node.tagName) &&
        child.value.trim() !== ""
      ) {
        const props = placeText(child.value, place.key);
        if (!props) continue;
        children[i] = {
          type: "element",
          tagName: "span",
          properties: props,
          children: [child as Text],
        };
      }
    }
  };
  walk(tree, { key: "" });
  const sources = new Map<string, string>([["", files.content]]);
  for (const inc of files.includes.values()) {
    if (inc.document) sources.set(inc.document.path, inc.document.content);
  }
  markInlineSyntax(tree, (file) => sources.get(file));
}

/** Inline elements whose AsciiDoc syntax surrounds their text, such as `*`. */
const INLINE_SYNTAX = new Set(["strong", "em", "code", "mark"]);

/**
 * Gives inline elements the source range of their text and the marks around
 * it (`*bold*`), so that a selection of the whole element includes the marks,
 * as in Markdown (see `includeSyntax` in sourceMap.ts).
 */
function markInlineSyntax(tree: Root, sourceOf: (file: string) => string | undefined) {
  const leavesOf = (el: Element): Element[] =>
    el.children.flatMap((c) =>
      c.type !== "element" ? [] : c.properties.dataLeaf != null ? [c] : leavesOf(c),
    );
  const visit = (node: Root | Element) => {
    for (const child of node.children) {
      if (child.type !== "element") continue;
      visit(child);
      if (!INLINE_SYNTAX.has(child.tagName) || child.properties.dataLeaf != null) continue;
      const leaves = leavesOf(child);
      if (leaves.length === 0 || leaves.some((l) => l.properties.dataAtom != null)) continue;
      const file = String(leaves[0].properties.dataF ?? "");
      if (leaves.some((l) => String(l.properties.dataF ?? "") !== file)) continue;
      const text = sourceOf(file);
      if (text == null) continue;
      let start = Math.min(...leaves.map((l) => Number(l.properties.dataS)));
      let end = Math.max(...leaves.map((l) => Number(l.properties.dataE)));
      for (let n = 0; n < 2 && start > 0 && "*_`#".includes(text[start - 1]); n++) start--;
      for (let n = 0; n < 2 && end < text.length && "*_`#".includes(text[end]); n++) end++;
      child.properties.dataS = start;
      child.properties.dataE = end;
    }
  };
  visit(tree);
}

/** The offset where line `n` (1-based) starts. */
function lineStart(source: string, n: number): number {
  let offset = 0;
  for (let line = 1; line < n; line++) {
    const next = source.indexOf("\n", offset);
    if (next === -1) return source.length;
    offset = next + 1;
  }
  return offset;
}

/**
 * Where the block whose content starts on line `n` begins: before its title
 * (`.Title`), attribute lines (`[source,ruby]`, `[[id]]`) and comments, which
 * Asciidoctor's source map leaves out.
 */
function blockStart(source: string, n: number): number {
  let start = lineStart(source, n);
  while (start > 0) {
    const prevStart = source.lastIndexOf("\n", start - 2) + 1;
    const prev = source.slice(prevStart, start).replace(/\r?\n$/, "");
    if (!/^(\.[^\s.]|\[.*\]\s*$|\/\/)/.test(prev)) break;
    start = prevStart;
  }
  return start;
}

/** Widens a formula to its macro, such as `stem:[...]`. */
function widenMath(source: string, start: number, end: number): [number, number] {
  const before = /(?:stem|latexmath):\[$/.exec(source.slice(Math.max(0, start - 12), start));
  if (before && source[end] === "]") return [start - before[0].length, end + 1];
  return [start, end];
}

/**
 * Finds the source range of a rendered text, searching from `from`. Each
 * character is matched with the next equal character in the source, which
 * skips markup. Text that mostly does not match (such as text Asciidoctor
 * generates) gets no range.
 */
function alignText(text: string, source: string, from: number): { start: number; end: number } | null {
  const trimmed = text.trim();
  const probe = trimmed.slice(0, 12);
  let j = from;
  const found = source.indexOf(probe, from);
  if (found !== -1 && found - from < 4000) j = found;
  let first = -1;
  let end = -1;
  let matched = 0;
  let total = 0;
  for (const ch of trimmed) {
    if (/\s/.test(ch)) continue;
    total++;
    const k = source.indexOf(ch, j);
    const window = first === -1 ? 400 : 64;
    if (k === -1 || k - j > window) continue;
    if (first === -1) first = k;
    j = end = k + ch.length;
    matched++;
  }
  if (first === -1 || matched < total * 0.6) return null;
  return { start: first, end };
}

// --- hast helpers ---

function hasClass(el: Element, name: string): boolean {
  const c = el.properties.className;
  return Array.isArray(c) && c.includes(name);
}

function findElement(el: Element, test: (e: Element) => boolean): Element | null {
  for (const c of el.children) {
    if (c.type !== "element") continue;
    if (test(c)) return c;
    const found = findElement(c, test);
    if (found) return found;
  }
  return null;
}

function textOf(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(textOf).join("");
  return "";
}
