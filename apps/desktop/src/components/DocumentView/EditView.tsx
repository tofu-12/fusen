import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { oneDark } from "@codemirror/theme-one-dark";
import { useEffect, useRef } from "react";

import { useIsDark } from "../../lib/theme";

type Props = {
  /** The text in the editor. It replaces the editor's text only when `revision` changes. */
  text: string;
  /** Changes when the text is replaced from outside, such as by a reload. */
  revision: number;
  /** Whether to highlight Markdown syntax (AsciiDoc is shown as plain text). */
  markdown: boolean;
  onChange: (text: string) => void;
  onSave: () => void;
};

/**
 * Edits the source of a document. The editor is created once per document, so the
 * cursor, scroll position, and undo history survive saves.
 */
export default function EditView({ text, revision, markdown: isMarkdown, onChange, onSave }: Props) {
  const dark = useIsDark();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const handlers = useRef({ onChange, onSave });
  handlers.current = { onChange, onSave };
  const textRef = useRef(text);
  textRef.current = text;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: text,
        extensions: [
          // Split lines on LF only, so CRLF files are saved as they were.
          EditorState.lineSeparator.of("\n"),
          EditorView.lineWrapping,
          lineNumbers(),
          history(),
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => {
                handlers.current.onSave();
                return true;
              },
            },
            indentWithTab,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          isMarkdown ? markdown() : [],
          dark ? oneDark : syntaxHighlighting(defaultHighlightStyle),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) handlers.current.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    view.focus();
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The text is only the initial content here; later changes are applied below.
  }, [dark]);

  // Typing changes `text` too, but only a reload replaces the editor's text,
  // so that a late render never undoes a keystroke or breaks IME input.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== textRef.current) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: textRef.current } });
    }
  }, [revision]);

  return <div ref={hostRef} className="h-full overflow-hidden" />;
}
