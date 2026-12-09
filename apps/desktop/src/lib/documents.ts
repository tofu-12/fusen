// The kinds of documents: Markdown and AsciiDoc (see project.rs).

/** Whether a document is AsciiDoc rather than Markdown. */
export const isAsciidoc = (path: string) => /\.(adoc|asciidoc)$/i.test(path);
