import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { DocumentState } from "./bindings/DocumentState";
import type { FileEntry } from "./bindings/FileEntry";
import type { IncludedFile } from "./bindings/IncludedFile";
import type { NewAnchor } from "./bindings/NewAnchor";
import type { SessionInfo } from "./bindings/SessionInfo";
import type { Settings } from "./bindings/Settings";
import ConfirmDialog from "./components/ConfirmDialog";
import DocumentView, { type FusenTarget } from "./components/DocumentView/DocumentView";
import FileTree from "./components/FileTree/FileTree";
import FusenPanel, { type Composer } from "./components/FusenPanel/FusenPanel";
import SettingsView from "./components/Settings/SettingsView";
import TabBar from "./components/TabBar/TabBar";
import { CheckIcon, CopyIcon, GearIcon, FolderTreeIcon, StickyNoteIcon } from "./components/icons";
import * as api from "./lib/commands";
import { locate } from "./lib/fusen";
import type { LinkTarget } from "./lib/links";
import {
  closeTab,
  editFrom,
  isDirty,
  NO_TABS,
  openTab,
  updateTab,
  type Tab,
  type Tabs,
  type ViewMode,
} from "./lib/tabs";
import { useApplyTheme } from "./lib/theme";

const NO_KINDS: Settings["kinds"] = [];

export default function MainWindow() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [tabs, setTabs] = useState<Tabs>(NO_TABS);
  const currentPath = tabs.active;
  const [doc, setDoc] = useState<DocumentState | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [fusenOpen, setFusenOpen] = useState(true);
  // The fusen panel was opened only to write a new fusen, and closes again
  // once it is saved or cancelled.
  const [fusenOpenedForComposer, setFusenOpenedForComposer] = useState(false);
  const fusenPanelRef = useRef<HTMLElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scrollRequest, setScrollRequest] = useState<{ id: string; nonce: number } | null>(null);
  // A heading to scroll to once the document at `path` is shown.
  const [anchorRequest, setAnchorRequest] = useState<{ path: string; id: string; nonce: number } | null>(
    null,
  );
  const [composer, setComposer] = useState<Composer | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsDirty, setSettingsDirty] = useState(false);
  // What to do after the user agrees to discard unsaved changes.
  const [pendingLeave, setPendingLeave] = useState<{ message: string; then: () => void } | null>(null);
  // The result of the last Copy, shown on the button for a moment.
  const [copyResult, setCopyResult] = useState<"copied" | "empty" | null>(null);
  // The documents the current AsciiDoc document includes, as last rendered,
  // to show their fusen in the panel too.
  const [included, setIncluded] = useState<IncludedFile[]>([]);
  // Changes when the fusen changed, so that the preview reads the included
  // documents again.
  const [reloadKey, setReloadKey] = useState(0);
  // A fusen to select once its document, opened from another one, is loaded.
  const pendingSelect = useRef<{ path: string; id: string } | null>(null);

  const currentPathRef = useRef(currentPath);
  currentPathRef.current = currentPath;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const saving = useRef(false);
  // Only the latest read of the document is shown, so a slow read never
  // replaces a newer one (such as the document returned by a save).
  const docRequest = useRef(0);
  const pendingLeaveRef = useRef(false);
  const showSettingsRef = useRef(showSettings);
  showSettingsRef.current = showSettings;
  pendingLeaveRef.current = pendingLeave !== null;

  const report = useCallback((e: unknown) => setError(String(e)), []);

  const loadFiles = useCallback(() => {
    api.listFiles().then(setFiles).catch(report);
  }, [report]);

  const loadDoc = useCallback(
    (path: string | null) => {
      if (!path) {
        setDoc(null);
        return;
      }
      const request = ++docRequest.current;
      api
        .readDocument(path)
        .then((d) => {
          if (currentPathRef.current === path && docRequest.current === request) setDoc(d);
        })
        .catch((e) => {
          // The document may have been deleted.
          if (currentPathRef.current === path && docRequest.current === request) setDoc(null);
          report(e);
        });
    },
    [report],
  );

  const loadSettings = useCallback(() => {
    api.getSettings().then(setSettings).catch(report);
  }, [report]);

  const applySession = useCallback(
    (info: SessionInfo | null) => {
      const previous = sessionRef.current;
      setSession(info);
      if (!info) return;
      setSidebarOpen(!info.singleFile);
      loadFiles();
      const open = (t: Tabs) => (info.document ? openTab(t, info.document, true) : t);
      if (previous && previous.root !== info.root) {
        // Another project in this window: its tabs replace the old ones. The
        // window already works on the new project, so unsaved changes to the
        // old one cannot be saved any more.
        const lost = tabsRef.current.tabs.filter(isDirty).map((t) => t.path);
        if (lost.length > 0) {
          setError(`Unsaved changes in ${previous.root} were discarded: ${lost.join(", ")}`);
        }
        setTabs(open(NO_TABS));
      } else {
        setTabs(open);
      }
    },
    [loadFiles],
  );

  useEffect(() => {
    api.getSession().then(applySession).catch(report);
    loadSettings();
    const unlisten = [
      api.onOpenTarget(applySession),
      api.onFilesChanged(loadFiles),
      api.onDocumentChanged((path) => {
        if (path === currentPathRef.current) loadDoc(path);
      }),
      api.onSettingsChanged(() => {
        loadSettings();
        // files.respectGitignore changes which files are listed.
        loadFiles();
      }),
      api.onShowSettings(() => setShowSettings(true)),
    ];
    return () => {
      unlisten.forEach((p) => p.then((f) => f()));
    };
  }, [applySession, loadFiles, loadDoc, loadSettings, report]);

  useEffect(() => {
    setSelectedId(null);
    setComposer(null);
    setEditingId(null);
    setDoc(null);
    setIncluded([]);
    loadDoc(currentPath);
  }, [currentPath, loadDoc]);

  useApplyTheme(settings?.theme);

  const kinds = settings?.kinds ?? NO_KINDS;
  const located = useMemo(() => (doc ? locate(doc.content, doc.hash, doc.fusen) : []), [doc]);

  const activeTab = tabs.tabs.find((t) => t.path === currentPath) ?? null;
  const mode: ViewMode = activeTab?.mode ?? "preview";
  const dirty = activeTab ? isDirty(activeTab) : false;

  const changeTab = useCallback(
    (path: string, f: (tab: Tab) => Tab) => setTabs((t) => updateTab(t, path, f)),
    [],
  );

  // Starts the edit when edit mode is chosen, and follows changes to the file
  // made outside Fusen: without unsaved changes the editor shows the new
  // file; with them, the user chooses (see DocumentView).
  useEffect(() => {
    if (!doc || doc.path !== currentPath || mode !== "edit") return;
    changeTab(doc.path, (tab) => {
      const edit = tab.edit;
      if (!edit) return { ...tab, edit: editFrom(doc) };
      // The file changed back to what the edit started from.
      if (doc.hash === edit.baseHash) return edit.conflict ? { ...tab, edit: { ...edit, conflict: null } } : tab;
      if (doc.hash === edit.conflict?.hash) return tab;
      if (!isDirty(tab)) return { ...tab, edit: editFrom(doc, edit) };
      return { ...tab, edit: { ...edit, conflict: doc } };
    });
  }, [doc, currentPath, mode, changeTab]);

  const save = useCallback(() => {
    const tab = tabsRef.current.tabs.find((t) => t.path === tabsRef.current.active);
    if (!tab?.edit || !isDirty(tab) || saving.current) return;
    if (tab.mode !== "edit") {
      // Save from the edit view, where a change outside Fusen is shown.
      changeTab(tab.path, (t) => ({ ...t, mode: "edit" }));
      return;
    }
    const { path } = tab;
    const { baseHash, text } = tab.edit;
    saving.current = true;
    api
      .writeDocument(path, baseHash, text)
      .then((d) => {
        // Text typed while saving stays unsaved.
        changeTab(path, (t) =>
          t.edit ? { ...t, edit: { ...t.edit, baseHash: d.hash, baseContent: d.content, conflict: null } } : t,
        );
        if (currentPathRef.current === path) {
          // Reads started before the save are older than this document.
          docRequest.current++;
          setDoc(d);
        }
        loadFiles();
      })
      .catch(report)
      .finally(() => {
        saving.current = false;
      });
  }, [changeTab, loadFiles, report]);

  /** Closes a tab, asking first if it has unsaved changes. */
  const requestCloseTab = useCallback((path: string) => {
    const tab = tabsRef.current.tabs.find((t) => t.path === path);
    const close = () => setTabs((t) => closeTab(t, path));
    if (tab && isDirty(tab)) {
      setPendingLeave({ message: `Your changes to ${path} have not been saved.`, then: close });
    } else {
      close();
    }
  }, []);

  // ⌘W and ⌘S come from the menu (see src-tauri/src/lib.rs). Closing the
  // window with unsaved changes asks first.
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const win = getCurrentWindow();
    const unlisten = [
      api.onCloseTab(() => {
        // The settings cover the document; ⌘W does not close a tab behind them.
        if (showSettingsRef.current || pendingLeaveRef.current) return;
        const { active } = tabsRef.current;
        if (active) requestCloseTab(active);
        else win.close();
      }),
      api.onSave(() => {
        if (!showSettingsRef.current && !pendingLeaveRef.current) save();
      }),
      win.onCloseRequested((event) => {
        if (!tabsRef.current.tabs.some(isDirty)) return;
        event.preventDefault();
        // Keep the question already asked, rather than replacing it.
        if (pendingLeaveRef.current) return;
        setPendingLeave({
          message: "Your changes to the documents have not been saved.",
          then: () => win.destroy(),
        });
      }),
    ];
    return () => {
      unlisten.forEach((p) => p.then((f) => f()));
    };
  }, [requestCloseTab, save]);

  const selectFusen = useCallback((id: string | null, scroll: boolean) => {
    setSelectedId(id);
    if (id && scroll) setScrollRequest({ id, nonce: Date.now() });
  }, []);

  const startFusen = useCallback(
    (kind: string, anchor: NewAnchor | null, target?: FusenTarget) => {
      if (!doc) return;
      changeTab(doc.path, (t) => ({ ...t, preview: false }));
      if (!fusenOpen) {
        setFusenOpen(true);
        setFusenOpenedForComposer(true);
      }
      // A selected fusen scrolls its card into view, and would scroll the
      // panel away from the new fusen at its top.
      setSelectedId(null);
      setComposer(
        target
          ? { kind, anchor, docHash: target.hash, path: target.path }
          : { kind, anchor, docHash: doc.hash },
      );
    },
    [doc, changeTab, fusenOpen],
  );

  /** Opens a document that the current one includes, and selects a fusen on it. */
  const openFusen = useCallback(
    (path: string, id: string) => {
      pendingSelect.current = { path, id };
      setTabs((t) => openTab(t, path, false));
    },
    [],
  );

  // A fusen to select in a document that was not opened is forgotten.
  useEffect(() => {
    if (pendingSelect.current && pendingSelect.current.path !== currentPath) pendingSelect.current = null;
  }, [currentPath]);

  useEffect(() => {
    const pending = pendingSelect.current;
    if (!doc || !pending || pending.path !== doc.path) return;
    pendingSelect.current = null;
    if (doc.fusen.some((f) => f.id === pending.id)) selectFusen(pending.id, true);
  }, [doc, selectFusen]);

  // The new fusen is written at the top of the panel, so show the top.
  const composing = composer !== null;
  useEffect(() => {
    if (composing) fusenPanelRef.current?.scrollTo({ top: 0 });
  }, [composing]);

  useEffect(() => {
    if (composer === null && fusenOpenedForComposer) {
      setFusenOpen(false);
      setFusenOpenedForComposer(false);
    }
  }, [composer, fusenOpenedForComposer]);

  // A fusen deleted elsewhere (for example with git) cannot stay in edit mode.
  useEffect(() => {
    if (!editingId || !doc) return;
    const exists = [doc, ...included].some((d) => d.fusen.some((f) => f.id === editingId));
    if (!exists) setEditingId(null);
  }, [doc, included, editingId]);

  // While a fusen is being written or edited, others cannot be added or edited.
  const busy = composer !== null || editingId !== null;

  const refresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    loadDoc(currentPathRef.current);
    loadFiles();
  }, [loadDoc, loadFiles]);

  /** Follows a link in the preview (headings in the same document are
   * handled by the preview itself). */
  const followLink = (target: LinkTarget) => {
    if (target.kind === "external") {
      api.openExternal(target.url);
      return;
    }
    if (target.kind !== "document") return;
    api
      .resolveDocument(target.path)
      .then((path) => {
        setAnchorRequest(target.id ? { path, id: target.id, nonce: Date.now() } : null);
        setTabs((t) => openTab(t, path, false));
      })
      .catch((e) => report(`Cannot open the link: ${e}`));
  };

  useEffect(() => {
    if (!copyResult) return;
    const timer = setTimeout(() => setCopyResult(null), 1500);
    return () => clearTimeout(timer);
  }, [copyResult]);

  const copyPrompt = () =>
    api
      .copyPrompt()
      .then((copied) => setCopyResult(copied ? "copied" : "empty"))
      .catch(report);

  /** Leaves the settings, asking first if there are unsaved changes. */
  const leaveSettings = (then: () => void) => {
    if (showSettings && settingsDirty) {
      setPendingLeave({
        message: "Your changes to the settings have not been saved.",
        then: () => {
          setSettingsDirty(false);
          then();
        },
      });
    } else {
      then();
    }
  };

  const closeSettings = () => leaveSettings(() => setShowSettings(false));

  const openFile = (path: string, pin: boolean) =>
    leaveSettings(() => {
      setShowSettings(false);
      setTabs((t) => openTab(t, path, pin));
    });

  const settingsView = settings && (
    <SettingsView
      settings={settings}
      onSaved={setSettings}
      onDirtyChange={setSettingsDirty}
      onClose={closeSettings}
      onError={report}
    />
  );

  const errorBar = error && (
    <div className="flex items-start gap-3 border-t border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-4 py-2 text-sm text-red-800 dark:text-red-200">
      <span className="flex-1 whitespace-pre-wrap">{error}</span>
      <button className="text-red-600 dark:text-red-400 hover:text-red-900" onClick={() => setError(null)}>
        Dismiss
      </button>
    </div>
  );

  const discardDialog = pendingLeave && (
    <ConfirmDialog
      title="Discard unsaved changes?"
      message={pendingLeave.message}
      confirmLabel="Discard"
      onConfirm={() => {
        pendingLeave.then();
        setPendingLeave(null);
      }}
      onCancel={() => setPendingLeave(null)}
    />
  );

  if (!session && showSettings && settingsView) {
    return (
      <div className="flex h-full flex-col">
        <div className="min-h-0 flex-1">{settingsView}</div>
        {errorBar}
        {discardDialog}
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex h-full items-center justify-center text-neutral-500 dark:text-neutral-400">
        <div className="text-center">
          <p className="text-lg font-medium text-neutral-700 dark:text-neutral-300">No project is open</p>
          <p className="mt-2 text-sm">
            Run <code className="rounded bg-neutral-100 dark:bg-neutral-800 px-1.5 py-0.5">fusen .</code> in your
            project to open it.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        {sidebarOpen && (
          <aside className="flex w-64 shrink-0 flex-col border-r border-neutral-200 bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950">
            <div className="min-h-0 flex-1 overflow-y-auto">
              <FileTree
                files={files}
                current={currentPath}
                onOpen={(path) => openFile(path, false)}
                onPin={(path) => openFile(path, true)}
              />
            </div>
            <div className="border-t border-neutral-200 p-2 dark:border-neutral-800">
              <button
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                title="Copy the prompt for the open fusen to the clipboard"
                onClick={copyPrompt}
              >
                {copyResult === "copied" ? <CheckIcon /> : <CopyIcon />}
                {copyResult === "copied" ? "Copied" : copyResult === "empty" ? "No open fusen" : "Copy prompt"}
              </button>
              <button
                className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm ${
                  showSettings
                    ? "bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-100"
                    : "text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                }`}
                onClick={() => setShowSettings(true)}
              >
                <GearIcon />
                Settings
              </button>
              <div className="px-2 pt-1 text-xs text-neutral-400 dark:text-neutral-500">
                Fusen {__APP_VERSION__}
              </div>
            </div>
          </aside>
        )}
        <main className="flex min-w-0 flex-1 flex-col">
          {showSettings && settingsView ? (
            settingsView
          ) : (
            <div className="min-h-0 flex-1">
              <DocumentView
                doc={doc}
                kinds={kinds}
                located={located}
                selectedId={selectedId}
                scrollRequest={scrollRequest}
                tabBar={
                  <TabBar
                    tabs={tabs.tabs}
                    active={currentPath}
                    onActivate={(path) => setTabs((t) => ({ ...t, active: path }))}
                    onPin={(path) => changeTab(path, (t) => ({ ...t, preview: false }))}
                    onClose={requestCloseTab}
                  />
                }
                onSelectFusen={(id) => selectFusen(id, false)}
                canAddFusen={!busy && mode !== "edit"}
                onAddFusen={startFusen}
                onAddDocumentFusen={() => startFusen(kinds[0]?.id ?? "comment", null)}
                anchorRequest={anchorRequest && anchorRequest.path === doc?.path ? anchorRequest : null}
                onFollowLink={followLink}
                onOpenFusen={openFusen}
                onIncludedChange={setIncluded}
                reloadKey={reloadKey}
                mode={mode}
                onModeChange={(m) => {
                  if (!currentPath) return;
                  // Editing keeps the tab, like a change in Zed.
                  changeTab(currentPath, (t) => ({ ...t, mode: m, preview: m === "edit" ? false : t.preview }));
                }}
                edit={activeTab?.edit ?? null}
                dirty={dirty}
                onEditChange={(text) => {
                  if (currentPath) changeTab(currentPath, (t) => (t.edit ? { ...t, edit: { ...t.edit, text } } : t));
                }}
                onSave={save}
                onReloadConflict={() => {
                  if (currentPath)
                    changeTab(currentPath, (t) => (t.edit?.conflict ? { ...t, edit: editFrom(t.edit.conflict, t.edit) } : t));
                }}
                onKeepConflict={() => {
                  if (currentPath)
                    changeTab(currentPath, (t) => {
                      const c = t.edit?.conflict;
                      return t.edit && c
                        ? { ...t, edit: { ...t.edit, baseHash: c.hash, baseContent: c.content, conflict: null } }
                        : t;
                    });
                }}
              />
            </div>
          )}
        </main>
        {doc && !showSettings && fusenOpen && (
          <aside
            ref={fusenPanelRef}
            className="w-96 shrink-0 overflow-y-auto border-l border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950"
          >
            <FusenPanel
              doc={doc}
              kinds={kinds}
              selectedId={selectedId}
              composer={composer}
              onComposerChange={setComposer}
              editingId={editingId}
              onEditingChange={setEditingId}
              onSelect={(id) => selectFusen(id, true)}
              onChanged={refresh}
              included={included}
              onOpen={openFusen}
              onError={report}
            />
          </aside>
        )}
      </div>
      {errorBar}
      <footer className="flex h-7 shrink-0 items-center justify-between border-t border-neutral-200 bg-neutral-50 px-1.5 dark:border-neutral-800 dark:bg-neutral-950">
        <PanelToggle open={sidebarOpen} label="File list" onToggle={() => setSidebarOpen((o) => !o)}>
          <FolderTreeIcon />
        </PanelToggle>
        <PanelToggle
          open={fusenOpen}
          label="Fusen"
          onToggle={() => {
            // Opened or closed by hand, the panel stays as the user left it.
            setFusenOpenedForComposer(false);
            setFusenOpen((o) => !o);
          }}
        >
          <StickyNoteIcon />
        </PanelToggle>
      </footer>
      {discardDialog}
    </div>
  );
}

/** A button in the footer that shows or hides a side panel, like the status bar of Zed. */
function PanelToggle({
  open,
  label,
  onToggle,
  children,
}: {
  open: boolean;
  label: string;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <button
      aria-pressed={open}
      aria-label={label}
      title={`${open ? "Hide" : "Show"} ${label.toLowerCase()}`}
      className={`flex h-5 w-6 items-center justify-center rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 ${
        open ? "text-neutral-800 dark:text-neutral-200" : "text-neutral-400 dark:text-neutral-500"
      }`}
      onClick={onToggle}
    >
      {children}
    </button>
  );
}
