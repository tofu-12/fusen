# Fusen Window Reference

## Contents

- [1. File list](#1-file-list)
- [2. Document](#2-document)
  - [2.1 Tabs](#21-tabs)
  - [2.2 Editing](#22-editing)
  - [2.3 AsciiDoc](#23-asciidoc)
    - [2.3.1 Includes](#231-includes)
- [3. Fusen](#3-fusen)
  - [3.1 Adding a fusen](#31-adding-a-fusen)
  - [3.2 Fusen list](#32-fusen-list)
  - [3.3 Editing and deleting](#33-editing-and-deleting)
  - [3.4 Closing and reopening](#34-closing-and-reopening)
  - [3.5 Replies](#35-replies)
  - [3.6 Outdated fusen](#36-outdated-fusen)
- [4. Settings](#4-settings)
- [5. Saving](#5-saving)
- [6. Window](#6-window)

## 1. File list

The left side of the window shows a tree of the documents in the project, Markdown files (`.md`) and AsciiDoc files (`.adoc`, `.asciidoc`), compared without case, and the directories that contain them. Click a file to open it in a preview tab, and double-click it to open it in a tab that stays (see [2.1](#21-tabs)). Directories are closed when the window opens; click a directory to open or close it. The directories that contain the open document are opened.

The button with a folder tree at the bottom left of the window shows or hides the file list (see [6](#6-window)). The Copy prompt button at the bottom of the file list copies the prompt for the open fusen in the listed files to the clipboard, like `fusen prompt --copy` (see the [command reference](cli.md#25-fusen-prompt-path)). The Settings button below it opens the settings (see [4](#4-settings)). The version of Fusen is shown below it.

| Launched with | Files listed | File list |
|---|---|---|
| `fusen <dir>` | Documents under the directory | Shown |
| `fusen <file>` | Only the file | Hidden |

- Files excluded by `.gitignore` (including `.ignore` and the global gitignore), `.git/`, and `.fusen/` are not listed. To list files excluded by `.gitignore`, set Files in .gitignore to Show in the settings (see [4](#4-settings)); `node_modules/`, `target/`, `.venv/`, `venv/`, and `__pycache__/` are then left out instead, and `.ignore` still applies.
- Each file shows the number of its `open` fusen and, in yellow, the number of its `outdated` fusen. Counts of zero are not shown.
- Added, deleted, and renamed files are reflected automatically.
- If there are no documents, the file list says "No documents."

## 2. Document

The center of the window shows the selected file. One row above it holds the tabs on the left (see [2.1](#21-tabs)) and, on the right, the "Add fusen to document" button (Save in the edit view) and the view buttons.

Three icon buttons at the top right switch between the views: a page for Preview, `<>` for Source, and a pen for Edit.

| View | Description |
|---|---|
| Preview | For Markdown, renders GitHub Flavored Markdown (tables, task lists, code blocks, and so on). Mermaid code blocks are rendered as diagrams. Math is rendered with KaTeX, written as on GitHub: `$...$` or $`...`$ inline, and `$$...$$` or a `math` code block for a block. YAML front matter (between `---` lines at the top of the file) is shown as a two-column table: the key in the first column and its value in the second. Nested mappings and lists become nested tables. Images in the project are shown too. AsciiDoc is rendered differently (see [2.3](#23-asciidoc)). |
| Source | Shows the source as is, with line numbers. |
| Edit | Edits the source (see [2.2](#22-editing)). |

- Ranges with a fusen are highlighted in the color of the fusen's kind (see [4](#4-settings)), like a sticky note on the page, and a fusen marker is shown beside the line. Colors are shown at 75% transparency. Click a highlight or marker to select its fusen. The selected fusen is highlighted in a darker color.
- Fusen can be added in the preview and source views. A selection that includes part of a formula covers the whole formula, and the fusen quotes its TeX source. For parts that cannot be selected in the preview, such as Mermaid diagrams, switch to the source view.
- When the file changes outside Fusen, the view updates automatically.
- If no file is selected, the center of the window says "Select a file to open it."

Clicking a link in the preview does the following, depending on the target.

| Target | Example | Action |
|---|---|---|
| A heading in the same document | `#2-usage` | Scrolls to the heading. |
| A document in the project | `cli.md`, `../gui.md#4-settings` | Opens the file, and scrolls to the heading after `#`, if any. Files that are not in the file list are opened too. |
| A URL | `https://example.com` | Opens the URL in the default browser. |

Headings in Markdown get anchors by the same rules as on GitHub, so links that work on GitHub work in Fusen too. In AsciiDoc, `xref:other.adoc[]`, `<<other.adoc#id,text>>`, and `link:` to a document work the same way. Relative paths are resolved from the directory of the current document, and paths starting with `/` from the project root. Image paths are resolved the same way; images outside the project are not shown, and images that change are reloaded. If the target file does not exist, is outside the project, or is not a document, an error is shown at the bottom of the window.

### 2.1 Tabs

Each open document has a tab above the document, as in Zed.

- A single click in the file list opens the file in a **preview tab**, shown in italics. The next file opened with a single click replaces it, so browsing does not pile up tabs.
- A preview tab stays, and its name is no longer in italics, when you double-click the tab or the file, switch to the edit view, or start a fusen on the document.
- A file that is already open switches to its tab. A new tab is placed to the right of the current tab.
- Links in the preview open the file in the preview tab. `fusen <path>` opens the file in a tab that stays.
- Click × on a tab, middle-click the tab, or press ⌘W (File > Close Tab) to close it. Pressing ⌘W when no tab is open closes the window. To close the window with its tabs, use ⇧⌘W (Window > Close Window).
- Each tab keeps its own view and its unsaved changes. When two tabs have files with the same name, the folder is shown after the name. Hover over a tab to see the path of its file.
- When the tabs do not fit, they scroll sideways, with a trackpad or a mouse wheel. The current tab is scrolled into view.
- Tabs are not restored when the window is opened again.

### 2.2 Editing

The edit view edits the source, with line numbers, syntax highlighting, and undo (⌘Z).

- Save with ⌘S (File > Save) or the Save button. Changes are not saved automatically. A tab with unsaved changes shows a dot instead of ×, and the pen button shows a dot in the other views.
- The preview and source views show the file as saved, not the unsaved changes.
- Fusen cannot be added in the edit view, since the positions of the text change as you type. Saving a change makes every `open` fusen on the document `outdated`, as any other change to the file does (see [3.6](#36-outdated-fusen)).
- When the file changes outside Fusen (for example, an AI agent edits it) and there are no unsaved changes, the editor shows the new content. If there are unsaved changes, a bar asks whether to **Discard mine and reload** or **Keep mine**. Saving is refused until you choose, so the other change is not overwritten without you knowing.
- Closing a tab or a window, or quitting Fusen (⌘Q), with unsaved changes asks for confirmation first.
- Line endings (LF or CRLF) and the file's permissions are kept. Files that are not UTF-8 cannot be saved.

### 2.3 AsciiDoc

AsciiDoc files (`.adoc`, `.asciidoc`) are shown in the same views. The preview is rendered with Asciidoctor, which is loaded only when an AsciiDoc document is opened.

- Header attribute entries (`:name: value`) and the author and revision lines after the title are shown as a two-column table above the title, like YAML front matter in Markdown.
- The table of contents (`:toc:`) is shown after the text under the title, with the heading "Contents" (or the `:toc-title:`). A table of contents placed with `toc::[]` stays where it is.
- `stem:[...]` and `latexmath:[...]`, and `[stem]` blocks with LaTeX (`:stem: latexmath`), are rendered with KaTeX. AsciiMath is shown as written.
- `[source,mermaid]` and `[mermaid]` blocks are rendered as Mermaid diagrams. Other source blocks are highlighted.
- Links to other documents (`xref:other.adoc[]`, `<<other.adoc#id,text>>`, and `link:`) open in Fusen like Markdown links (see the table above).
- Raw HTML passed through (`++++` blocks and `pass:[]`) is sanitized: scripts, event handlers, and `javascript:` links are removed.
- Only images in the project are shown. Images from URLs are left out, so that a document cannot send the contents of an included file to another site.
- Section numbers (`:sectnums:`), appendix labels, and the captions of block titles ("Table 1.", "Figure 1.", "Example 1.", or a `caption=`) are shown as in Asciidoctor. A fusen on a numbered title quotes the title without its number.
- The source and edit views show AsciiDoc as plain text, without syntax highlighting.

#### 2.3.1 Includes

`include::` lines are expanded in the preview.

- Included files are read from the project only. Paths are resolved from the directory of the file that has the `include::` line. Absolute paths must be inside the project.
- Hidden files, and files in hidden directories (such as `.env`, `.git/`, and `.fusen/`), URLs, files over 4 MiB, and files that are not UTF-8 are not read.
- A file that cannot be read is shown as "Unresolved directive - include::<target>[] (<reason>)", unless the include has `opts=optional`.
- `lines=`, `tag=`, `tags=`, and `leveloffset=` are supported.
- Includes can be nested up to 64 levels. A file that includes itself is not read again.
- The preview updates when an included file changes.

A fusen on text from an included AsciiDoc document is added to that document, with its own fusen file and line numbers, so `fusen prompt` points at the right file.

- The fusen form shows "in <path>" for a fusen that goes to an included document.
- Fusen on included documents are shown in the including document too: highlighted in its preview, and listed in its fusen list after its own fusen, with "in <path>". They can be replied to, edited, closed, and deleted there; the changes go to the included document. Click Open on one to open the included document and select it there.
- Text from an included file that is not a document, such as source code, belongs to the `include::` line. A fusen on it quotes that line of the including document.

## 3. Fusen

### 3.1 Adding a fusen

1. Select text in the document, in either the preview or the source view.
2. Choose a kind of fusen (see [4](#4-settings)) from the buttons that appear.
3. Write the text of the fusen and save it. The text may be left empty, to only mark the passage.

To add a fusen on the whole document, click "Add fusen to document" at the top right of the document.

- A selection can span multiple paragraphs and code blocks.
- A fusen records the source text of the selection and its line numbers (see [Fusen Review Format v1](fusen-format/v1.md#23-anchor)).
- A fusen is recorded with the name in the settings as its author (see [4](#4-settings)). AI agents can add fusen with `fusen add` (see the [command reference](cli.md#28-fusen-add-file-message)).
- While a new fusen is being written or a fusen is being edited, other fusen cannot be added or edited. Save or cancel it first.
- The new fusen is written at the top of the fusen list, and the list scrolls to the top to show it. Starting a fusen clears the selected fusen.
- If the fusen list is hidden, it is shown while the new fusen is written, and hidden again when the fusen is saved or cancelled.

### 3.2 Fusen list

The right side of the window lists the fusen on the current document. The button with a sticky note at the bottom right of the window shows or hides it (see [6](#6-window)). Each fusen is in exactly one of three states, and each state has its own tab.

| Tab | State |
|---|---|
| Open | Not yet addressed, and the document has not changed since the fusen was added. |
| Outdated | Not yet addressed, but the document has changed since the fusen was added (see [3.6](#36-outdated-fusen)). |
| Closed | Addressed, whether or not the document has changed. |

- Fusen on the whole document come first, followed by the rest in document order.
- Each fusen shows its kind, author, text, and replies. Fusen with no recorded author show no name.
- Click a fusen to scroll the document to it.
- The tabs at the top of the list switch between Open, Outdated, and Closed, and show the number of fusen in each.
- Selecting a fusen in the document switches the list to the tab of that fusen.
- If there are no fusen to show, the list says so.

### 3.3 Editing and deleting

The kind and text of a fusen can be changed later with Edit.

Deleting a fusen also deletes its replies. Click Delete, then click Delete again in the confirmation dialog.

In the Outdated and Closed tabs, fusen selected with checkboxes can be handled together. Use "Select all" to select every fusen, use the checkboxes to add or remove individual fusen, then click the button. The Open tab has no checkboxes.

| Tab | Button | Action |
|---|---|---|
| Outdated | Close selected | Closes the selected fusen. |
| Closed | Delete selected | Deletes the selected fusen and their replies, after a confirmation dialog. |

The selected range (the quote and line numbers) cannot be changed. To change it, add a new fusen.

### 3.4 Closing and reopening

Close a fusen once it has been addressed to mark it `closed`. Reopening a `closed` fusen marks it `open` if the document has not changed since the fusen was added, or `outdated` if it has.

`fusen close` and `fusen reopen` do the same (see the [command reference](cli.md#26-fusen-closereopen-file-id)).

### 3.5 Replies

Reply to a fusen from the input field below it. Replies are listed oldest first.

- Replies are recorded with the name in the settings (see [4](#4-settings)).
- Replies from AI agents (`fusen reply`) are shown in the same place.

### 3.6 Outdated fusen

When a document changes after an `open` fusen was added, the fusen becomes `outdated` and moves to the Outdated tab.

- The fusen is marked "Outdated".
- Because its position may have moved, it is not highlighted in the document. The fusen shows the quote from when it was added. The same applies to `closed` fusen added before the document last changed.

## 4. Settings

Open the settings with the Settings button at the bottom of the file list, or from Settings in the menu. The settings are shown in the center of the window in place of the document, and the fusen list is hidden.

Changes take effect when you click Save. Each setting has a "Reset to default" button, which sets it back to its default; click Save to apply that too. To return to the document, click Close or choose a file in the file list. If there are unsaved changes, you are asked whether to discard them.

| Setting | Description | Default |
|---|---|---|
| Name | Your name, recorded with your replies. | `user` |
| Reply language | The language the AI replies in with `fusen prompt`. Choose one from the list, or choose Other… and enter it in English. | `English` |
| AI responses | Where the AI answers each fusen with `fusen prompt`: In the chat, in its reply in the chat; or As replies to fusen, with `fusen reply` (see the [command reference](cli.md#253-output-format)). | In the chat |
| Appearance | Light or Dark. | Light |
| Files in .gitignore | Hide or Show: whether documents excluded by `.gitignore` are shown in the file list and included in the prompt of Copy prompt. `node_modules/`, `target/`, `.venv/`, `venv/`, and `__pycache__/` are never shown. The same as `files.respectGitignore` in `fusen config` (see the [command reference](cli.md#221-keys)). | Hide |
| Fusen kinds | Add, edit, and delete kinds. Each kind has an ID, label, description, and color. The label defaults to the ID with its first letter capitalized. The ID cannot be changed after the kind is added, and the last kind cannot be deleted. | `comment`, `question`, `suggestion` |
| Fusen kind color | Highlight color. Choose one of the options below, or choose any color with Custom. | Light blue |

The following colors are available for fusen kinds.

| Color | Value |
|---|---|
| Light blue | `#87ceeb` |
| Yellow | `#ffd166` |
| Green | `#95d5b2` |
| Pink | `#ffadc6` |
| Orange | `#ffb870` |
| Purple | `#c8b6ff` |

Custom opens a color picker for choosing any color. Colors that are not among the options, including those set with `fusen config`, are shown as Custom.

Settings are saved to the settings file (`~/.config/fusen/settings.json` by default; see [Fusen Config Format v1](config-format/v1.md)), which is shared with `fusen config` (see the [command reference](cli.md#22-fusen-config-key-value)). Changes made with `fusen config` appear in the settings immediately, unless there are unsaved changes.

## 5. Saving

Adding and changing fusen and replies is saved automatically. Only edits to the document itself are saved with ⌘S (see [2.2](#22-editing)).

- Fusen are saved in `.fusen/` at the project root (see [Fusen Review Format v1](fusen-format/v1.md#11-location-and-naming)).
- `.fusen/` is created when the first fusen is added.
- When all fusen on a document are deleted, its fusen file is deleted too.
- Documents are modified only when you save them in the edit view.
- When a fusen file changes outside the window (by `fusen add`, `fusen close`, `fusen reply`, git, and so on), the view updates automatically.

## 6. Window

`fusen <path>` opens the path in the main window. `fusen <path> --window <name>` opens it in a window named `<name>` instead, so you can keep several windows open side by side (see [`fusen <path>`](cli.md#21-fusen-path)).

- Running `fusen <path>` while its window is open shows the path in that window instead of opening a new one. A file opens in a tab that stays (see [2.1](#21-tabs)).
- Running `fusen <path>` from a different project root switches that window to the project and closes its tabs. Unsaved changes in them are discarded, and the files are listed at the bottom of the window. Other windows are not affected.
- Each window works on its own project and updates when the files in it change.
- Closing the main window leaves the other windows open. The next `fusen <path>` opens a new main window. Closing the last window quits Fusen.
- Settings are shared by all windows. Choosing Settings from the menu opens them in the focused window.
- A bar at the bottom of the window, as in Zed, has a button with a folder tree on the left that shows or hides the file list, and a button with a sticky note on the right that shows or hides the fusen list. The button of a hidden list is dimmed.
- The window title is `<name> — Fusen`, where `<name>` is the name of the project root directory.
- If no project is open, for example when Fusen.app is opened from Finder, the window explains how to open one with `fusen`.
- When an operation fails, for example because a fusen file is invalid, the error is shown at the bottom of the window. Click Dismiss to hide it.
