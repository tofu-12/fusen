//! Watches the project and the settings file, and notifies the UI.

use std::collections::BTreeSet;
use std::path::Path;
use std::time::Duration;

use fusen_core::project::Project;
use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{Debouncer, new_debouncer};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::commands::AppState;
use crate::images;

pub type Watcher = Debouncer<RecommendedWatcher>;

/// Events sent to the UI.
pub const FILES_CHANGED: &str = "files-changed";
pub const DOCUMENT_CHANGED: &str = "document-changed";
pub const SETTINGS_CHANGED: &str = "settings-changed";
pub const IMAGES_CHANGED: &str = "images-changed";
pub const PATHS_CHANGED: &str = "paths-changed";

/// The most paths sent in one `paths-changed` event.
const MAX_CHANGED_PATHS: usize = 1000;

/// Watches a project. Changes to documents and fusen files are sent as
/// `document-changed` (with the document path) and `files-changed`, and
/// changes to images as `images-changed`, to the windows showing the project.
/// Every change outside `.fusen/` and `.git/` is also sent as `paths-changed`
/// (with the paths), so that the preview of an AsciiDoc document can update
/// when a file it includes changes.
pub fn watch_project(
    app: &AppHandle,
    project: &Project,
) -> notify_debouncer_mini::notify::Result<Watcher> {
    let app = app.clone();
    let project_for_events = project.clone();
    let mut debouncer = new_debouncer(Duration::from_millis(150), move |res| {
        let Ok(events) = res else { return };
        let events: Vec<notify_debouncer_mini::DebouncedEvent> = events;
        if events.iter().any(|e| images::media_type(&e.path).is_some()) {
            emit_to_project(&app, &project_for_events, IMAGES_CHANGED, ());
        }
        let paths: BTreeSet<String> = events
            .iter()
            .filter_map(|e| project_for_events.rel_path(&e.path))
            .collect();
        // A build can change thousands of files at once; those batches are
        // not sent.
        if !paths.is_empty() && paths.len() <= MAX_CHANGED_PATHS {
            emit_to_project(&app, &project_for_events, PATHS_CHANGED, paths);
        }
        let docs: BTreeSet<String> = events
            .iter()
            .filter_map(|e| {
                project_for_events
                    .doc_of_fusen_path(&e.path)
                    .or_else(|| project_for_events.doc_of_path(&e.path))
            })
            .collect();
        if docs.is_empty() {
            return;
        }
        for doc in docs {
            emit_to_project(&app, &project_for_events, DOCUMENT_CHANGED, doc);
        }
        emit_to_project(&app, &project_for_events, FILES_CHANGED, ());
    })?;
    debouncer
        .watcher()
        .watch(project.root(), RecursiveMode::Recursive)?;
    Ok(debouncer)
}

/// Sends an event to every window showing the project.
fn emit_to_project<S: Serialize + Clone>(
    app: &AppHandle,
    project: &Project,
    event: &str,
    payload: S,
) {
    let labels: Vec<String> = app
        .state::<AppState>()
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, session)| &session.project == project)
        .map(|(label, _)| label.clone())
        .collect();
    for label in labels {
        let _ = app.emit_to(label.as_str(), event, payload.clone());
    }
}

/// Watches the directory of the settings file and sends `settings-changed`.
pub fn watch_settings(app: &AppHandle, settings: &Path) -> Option<Watcher> {
    let dir = settings.parent()?;
    std::fs::create_dir_all(dir).ok()?;
    let app = app.clone();
    let file = settings.to_path_buf();
    let mut debouncer = new_debouncer(Duration::from_millis(150), move |res| {
        let Ok(events) = res else { return };
        let events: Vec<notify_debouncer_mini::DebouncedEvent> = events;
        if events.iter().any(|e| e.path == file) {
            let _ = app.emit(SETTINGS_CHANGED, ());
        }
    })
    .ok()?;
    debouncer
        .watcher()
        .watch(dir, RecursiveMode::NonRecursive)
        .ok()?;
    Some(debouncer)
}
