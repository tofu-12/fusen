# Fusen

> Named after 付箋 (*fusen*), the Japanese word for the sticky notes you stick on pages while reading. Your AI wrote the docs. Now stick your notes on them.

Local Markdown and AsciiDoc review tool for AI-assisted writing. Read your docs as rendered documents, stick fusen on any passage, and let AI agents act on your feedback.

![Fusen UI with fusen](docs/images/fusen_ui.png)

## Install

### Requirements

Fusen runs on macOS. There are no prebuilt binaries yet, so build it from source. You need [Rust](https://rustup.rs) 1.88 or later, [Node.js](https://nodejs.org) 22.12 or later, and [pnpm](https://pnpm.io) 9 or later.

### Build and install

```sh
git clone https://github.com/tofu-12/fusen.git
cd fusen
pnpm install

# Build Fusen.app and copy it to /Applications
pnpm build
cp -R target/release/bundle/macos/Fusen.app /Applications/

# Install the fusen command to ~/.cargo/bin
cargo install --path apps/cli
```

The `fusen` command looks for Fusen.app in `/Applications` and `~/Applications`.

### Uninstall

```sh
cargo uninstall fusen            # Remove the fusen command
rm -rf /Applications/Fusen.app   # Remove Fusen.app
```

This leaves your settings and fusen in place. Remove them too if you no longer need them:

| Data | Location |
|---|---|
| Settings | `~/.config/fusen/` (or `$XDG_CONFIG_HOME/fusen/`) |
| Caches | `~/Library/Caches/dev.fusen.app`, `~/Library/WebKit/dev.fusen.app` |
| Fusen | `.fusen/` in each project |

## Usage

Run `fusen` inside your project:

```sh
cd your-project
fusen .
```

A native macOS window opens with the Markdown and AsciiDoc files in your project. Select any text to stick a fusen on it, or stick one on the whole document.

When you are done, turn your fusen into a prompt for your AI agent:

```sh
fusen prompt . --copy
```

To check your fusen in the terminal, list them or show one with its replies:

```sh
fusen list .
fusen show docs/spec.md 01K5XQ3M
```

Fusen can also be added from the terminal, which lets an AI agent leave review comments for you:

```sh
fusen add docs/spec.md "Mention that PKCE is required." --lines 5
```

## Features

- Rendered Markdown view with GitHub Flavored Markdown (tables, task lists, code blocks, math)
- Rendered AsciiDoc view (math, Mermaid diagrams, header attributes as a table), with `include::` files read from the project and fusen on included documents
- Tabs for the open documents, with preview tabs like Zed
- Edit the source in the window, and save with ⌘S
- Fusen on any text selection, or on a whole document
- Fusen kinds (`comment`, `question`, `suggestion`, or your own) with descriptions that tell the AI how to handle them
- Open, outdated, and closed states: see which fusen were added before the document last changed
- File list of every Markdown and AsciiDoc file in the project, with open fusen counts (respects `.gitignore`, which can be turned off in the settings or with `fusen config files.respectGitignore false`)
- Prompt output for AI agents, filtered by status and freshness, to stdout or the clipboard
- Fusen are stored separately in `.fusen/`: your documents change only when you edit and save them yourself

## How it works with AI agents

Fusen are saved next to your project in `.fusen/`, one YAML file per document:

```
your-project/
├── .fusen/
│   └── docs/
│       └── spec.md.fusen.yaml
└── docs/
    └── spec.md
```

`fusen prompt` turns them into a prompt designed for AI agent consumption:

```xml
<document path="docs/spec.md">
<fusen id="01K5XQ3M8ZJ4T7R2N9B6W1C0VE" kind="comment" status="open" scope="selection" author="alice">
<quote location="docs/spec.md:5">authenticated with **OAuth 2.0**</quote>
<body>Mention that PKCE is required.</body>
</fusen>
</document>
```

Paste it into your coding agent. It reads each file at the given location, edits the document, and replies to each fusen by ID.

The file format is open and documented, so other tools and agents can read and write fusen too. See the [Fusen Review Format v1](docs/fusen-format/v1.md).

### Agent skills

This repository is also a Claude Code plugin with two skills that let an agent review a document with fusen:

| Skill | What it does |
|---|---|
| `fusen-add` | Reads a document and adds fusen to the passages worth pointing out. |
| `fusen-reply` | Reads the open fusen on a document and replies to the ones it has something to add to. |

The agent records its model ID, such as `claude-opus-5-5`, as the author, or its harness name, such as `claude-code` or `codex`, if it does not know the model ID. Install the plugin in Claude Code:

```
/plugin marketplace add tofu-12/fusen
/plugin install fusen@fusen
```

Then ask, for example, `/fusen-add docs/spec.md focus on security`, or have another agent run the skill as a reviewer. The skills follow the instructions given with them. For other agents, copy the directories in [`plugins/fusen/skills/`](plugins/fusen/skills/) to where the agent looks for skills.

## Configuration

Settings are stored in `~/.config/fusen/settings.json` (or `$XDG_CONFIG_HOME/fusen/settings.json` if set) and can be changed with `fusen config`:

```sh
# Reply language for the AI
fusen config prompt.language Japanese

# Have the AI answer each fusen with fusen reply, instead of in the chat
fusen config prompt.response reply

# Add your own fusen kind
fusen config kinds.typo.label Typo
fusen config kinds.typo.description "A typo or grammatical error. Fix it."
```

## Documentation

| Document | Description |
|---|---|
| [Command reference](docs/cli.md) | The `fusen` command and its options |
| [Window reference](docs/gui.md) | The Fusen window: file list, document view, fusen, and settings |
| [Fusen Review Format v1](docs/fusen-format/v1.md) | The format of fusen files in `.fusen/` |
| [Fusen Config Format v1](docs/config-format/v1.md) | The format of the settings file |
| [Architecture](docs/architecture.md) | Components, directory structure, and tech stack |

## Development

Requires Rust (via rustup), Node.js, and pnpm.

```sh
pnpm install
pnpm dev                     # Run Fusen.app in development mode
cargo test --workspace       # Regenerate the TypeScript types in apps/desktop/src/bindings/
```

To open a project in the development app, build the CLI and point it at the app with `FUSEN_APP`:

```sh
cargo build -p fusen
FUSEN_APP=$PWD/target/debug/fusen-desktop target/debug/fusen <path>
```

Running `pnpm --filter desktop dev` alone serves the UI in a browser at `http://localhost:1420` with an in-memory backend.

## Tech Stack

Rust + Tauri v2 + React + TypeScript

## License

[MIT](LICENSE)
