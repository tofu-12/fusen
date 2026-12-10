# Architecture

This document describes how Fusen is organized: its components, directory structure, and tech stack.

## Contents

- [1. Components](#1-components)
- [2. Directory structure](#2-directory-structure)
- [3. Tech stack](#3-tech-stack)
  - [3.1 Core and CLI (Rust)](#31-core-and-cli-rust)
  - [3.2 Desktop app (Tauri)](#32-desktop-app-tauri)
  - [3.3 UI (TypeScript)](#33-ui-typescript)
  - [3.4 Development tools](#34-development-tools)

## 1. Components

Fusen consists of two executables: the `fusen` command (CLI) and the desktop app (Fusen.app). Both use a shared library, `fusen-core`.

```mermaid
flowchart TB
    cli["Fusen CLI"] --> core["Fusen Core"]
    app["Fusen App"] --> core
    core --> data["Fusen Data<br/>.fusen/"]
```

| Component | Role |
|---|---|
| `fusen-core` | Reads and writes fusen files ([Fusen Review Format v1](fusen-format/v1.md)) and the settings file ([Fusen Config Format v1](config-format/v1.md)), generates prompts, computes `docHash`, and finds documents (Markdown and AsciiDoc files). All logic shared by the CLI and the app lives here. |
| `fusen` (`apps/cli`) | The `fusen` command ([command reference](cli.md)). `fusen <path>` launches Fusen.app with `--root <dir> --path <path>` (and `--window <name>` if given) and exits; if Fusen.app is already running, `tauri-plugin-single-instance` passes the arguments to it. The app is looked up in `$FUSEN_APP`, then `/Applications` and `~/Applications`. All other commands run without Fusen.app. |
| Tauri app | The Rust side of Fusen.app. Keeps the open project of each window, exposes `fusen-core` to the UI as Tauri commands, and notifies the windows showing a project of file changes through events. |
| UI | The screens of Fusen.app ([window reference](gui.md)): the Markdown and AsciiDoc views, fusen, and settings. |

## 2. Directory structure

```
fusen/
├── Cargo.toml                  # Cargo workspace
├── .cargo/config.toml          # Output directory of the generated TypeScript types
├── package.json                # pnpm workspace
├── pnpm-workspace.yaml
├── .claude-plugin/             # Claude Code marketplace manifest
├── crates/
│   └── fusen-core/             # Shared library
│       └── src/
│           ├── lib.rs
│           ├── error.rs        # Errors and their messages
│           ├── project.rs      # Project root, path resolution, document discovery
│           ├── config.rs       # Settings file types, reading and writing
│           ├── prompt.rs       # Prompt generation
│           └── fusen/          # Fusen files
│               ├── mod.rs      # Fusen file types, reading and writing
│               ├── yaml.rs     # Canonical YAML output
│               ├── anchor.rs   # Line ranges and locations
│               ├── id.rs       # ULID generation, shortened IDs
│               ├── hash.rs     # docHash (git blob hash)
│               └── ops.rs      # Adding, editing, closing, and replying to fusen
├── apps/
│   ├── cli/                    # The fusen command
│   │   └── src/
│   │       ├── main.rs
│   │       └── commands/       # open, config, list, show, prompt, close (also reopen), reply, add
│   └── desktop/                # Fusen.app
│       ├── package.json
│       ├── vite.config.ts
│       ├── index.html
│       ├── src/                # UI (React + TypeScript)
│       │   ├── main.tsx
│       │   ├── MainWindow.tsx       # Main window: file list, document, fusen
│       │   ├── components/
│       │   │   ├── ConfirmDialog.tsx  # Confirmation dialog
│       │   │   ├── FileTree/        # File list
│       │   │   ├── DocumentView/    # Preview, source, and edit views
│       │   │   ├── TabBar/          # Tabs of the open documents
│       │   │   ├── FusenPanel/      # Fusen list and replies
│       │   │   └── Settings/        # Settings
│       │   ├── lib/
│       │   │   ├── asciidoc.ts      # AsciiDoc preview: Asciidoctor.js conversion, include processor, sanitizing, mapping rendered text to source lines
│       │   │   ├── commands.ts      # Tauri command calls and events
│       │   │   ├── documents.ts     # Which documents are AsciiDoc
│       │   │   ├── frontMatter.ts   # YAML front matter as a table in the preview
│       │   │   ├── fusen.ts         # Sorting fusen and locating them in the document
│       │   │   ├── kinds.ts         # Kind colors and palette
│       │   │   ├── links.ts         # Targets of links and images in the preview
│       │   │   ├── tabs.ts          # Opening and closing tabs, unsaved edits
│       │   │   ├── markdown.ts      # remark and rehype plugins for the preview
│       │   │   ├── sourceMap.ts     # Maps selections to source line numbers, and the included file (`data-f`)
│       │   │   └── theme.ts         # Light and dark appearance
│       │   ├── dev/
│       │   │   └── mockBackend.ts   # In-memory backend for `pnpm dev` in a browser
│       │   └── bindings/            # TypeScript types generated from Rust types
│       └── src-tauri/          # Tauri app (Rust)
│           ├── Cargo.toml
│           ├── build.rs
│           ├── tauri.conf.json
│           ├── capabilities/        # Permissions of the windows
│           └── src/
│               ├── main.rs
│               ├── lib.rs           # App setup, menu, windows
│               ├── session.rs       # The open project, launch arguments
│               ├── commands.rs      # Tauri commands exposed to the UI, including `read_include`
│               ├── images.rs        # Images in the project, served to the preview
│               └── watcher.rs       # File watching; `paths-changed` event for changed paths outside `.fusen/` and `.git/`
├── plugins/
│   └── fusen/                  # Claude Code plugin
│       ├── .claude-plugin/     # Plugin manifest
│       └── skills/             # Agent skills: fusen-add, fusen-reply
├── docs/
│   ├── cli.md
│   ├── gui.md
│   ├── fusen-format/
│   ├── config-format/
│   └── architecture.md
└── README.md
```

## 3. Tech stack

### 3.1 Core and CLI (Rust)

| Purpose | Library |
|---|---|
| Language | Rust (stable) |
| Command-line arguments | `clap` |
| YAML (fusen files) | `serde` + `serde_norway` |
| JSON (settings file) | `serde_json` with `preserve_order`, to keep the order of kinds |
| IDs | `ulid` |
| Timestamps | `chrono` |
| Atomic file writes | `tempfile` |
| Errors | `thiserror` |
| docHash | `sha1` |
| Document discovery | `ignore`, which respects `.gitignore` unless `files.respectGitignore` is `false` |
| Clipboard (`--copy`) | `arboard` |
| TypeScript type generation | `ts-rs` |

### 3.2 Desktop app (Tauri)

| Purpose | Library |
|---|---|
| App framework | Tauri v2 |
| Single app instance | `tauri-plugin-single-instance` |
| File watching | `notify-debouncer-mini` (`notify`) |
| Opening URLs in the browser | `tauri-plugin-opener` |

### 3.3 UI (TypeScript)

| Purpose | Library |
|---|---|
| Language | TypeScript |
| UI | React |
| Build | Vite |
| Styling | Tailwind CSS |
| Markdown preview | `react-markdown` + `remark-gfm` |
| YAML front matter | `remark-frontmatter` + `yaml` |
| Heading anchors | `rehype-slug`, using the same rules as GitHub |
| Code block highlighting | `rehype-highlight` |
| Mermaid diagrams | `mermaid` |
| Math | `remark-math` + `rehype-katex`, with the GitHub syntax |
| AsciiDoc preview | `@asciidoctor/core` (Asciidoctor.js), loaded only when an AsciiDoc document is opened |
| AsciiDoc HTML to preview | `hast-util-from-html` + `hast-util-to-jsx-runtime` |
| Sanitizing AsciiDoc HTML | `hast-util-sanitize` |
| Source view | CodeMirror 6 (read-only) |
| Edit view | CodeMirror 6, with `@codemirror/commands` for undo and key bindings |

### 3.4 Development tools

| Purpose | Tool |
|---|---|
| Rust toolchain | rustup |
| JavaScript package manager | pnpm |
| Tauri CLI | `@tauri-apps/cli` (a devDependency of `apps/desktop`) |
