//! Operations on the fusen of one document, shared by the CLI and the app.

use std::fs;
use std::io::{Read, Write};

use chrono::{Local, SecondsFormat};
use serde::{Deserialize, Serialize};
use serde_norway::Mapping;
use ts_rs::TS;

use super::anchor::{LineRange, location};
use super::hash::doc_hash;
use super::id::{Resolved, new_id, resolve_prefix};
use super::{Anchor, Fusen, FusenFile, Reply, State, Status};
use crate::config::is_valid_kind_id;
use crate::error::{Error, Result};
use crate::project::{Project, is_document};

/// A document and its fusen, as shown in the Fusen window.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct DocumentState {
    pub path: String,
    pub content: String,
    pub hash: String,
    pub fusen: Vec<FusenState>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct FusenState {
    #[serde(flatten)]
    pub fusen: Fusen,
    pub state: State,
}

/// The range of the document a new fusen refers to.
#[derive(Debug, Clone, Deserialize, TS)]
#[ts(export)]
pub struct NewAnchor {
    pub quote: String,
    #[ts(type = "string")]
    pub lines: LineRange,
}

/// The result of closing or reopening one fusen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StatusChange {
    pub id: String,
    pub location: String,
    /// `false` if the fusen already had the status.
    pub changed: bool,
}

pub fn now() -> String {
    Local::now().to_rfc3339_opts(SecondsFormat::Secs, false)
}

/// Reads a document and its fusen.
pub fn read_document(project: &Project, doc: &str) -> Result<DocumentState> {
    let path = project.doc_path(doc);
    let bytes = fs::read(&path).map_err(Error::io(&path))?;
    let hash = doc_hash(&bytes);
    let file = FusenFile::read(&project.fusen_path(doc))?;
    let fusen = file
        .map(|f| f.fusen)
        .unwrap_or_default()
        .into_iter()
        .map(|fusen| FusenState {
            state: fusen.state(&hash),
            fusen,
        })
        .collect();
    Ok(DocumentState {
        path: doc.to_string(),
        content: String::from_utf8_lossy(&bytes).into_owned(),
        hash,
        fusen,
    })
}

/// Replaces the content of a document, and returns the document as written.
///
/// `expected_hash` is the hash of the content the edit started from. If the
/// file has changed since then, nothing is written and
/// [`Error::DocumentChanged`] is returned, so that changes made by someone
/// else (such as an AI agent) are not overwritten; only a change in the
/// moment between this check and the write can be missed. The file is written
/// atomically and keeps its permissions.
pub fn write_document(
    project: &Project,
    doc: &str,
    expected_hash: &str,
    content: &str,
) -> Result<DocumentState> {
    let path = project.doc_path(doc);
    let current = fs::read(&path).map_err(Error::io(&path))?;
    if std::str::from_utf8(&current).is_err() {
        return Err(Error::NotUtf8(doc.to_string()));
    }
    if doc_hash(&current) != expected_hash {
        return Err(Error::DocumentChanged(doc.to_string()));
    }
    let permissions = fs::metadata(&path).map_err(Error::io(&path))?.permissions();
    let dir = path.parent().expect("document path has a parent");
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(Error::io(dir))?;
    tmp.write_all(content.as_bytes())
        .map_err(Error::io(tmp.path()))?;
    tmp.as_file().sync_all().map_err(Error::io(tmp.path()))?;
    fs::set_permissions(tmp.path(), permissions).map_err(Error::io(tmp.path()))?;
    tmp.persist(&path).map_err(|e| Error::io(&path)(e.error))?;
    read_document(project, doc)
}

/// A file that a document includes (AsciiDoc `include::`), as read for the
/// preview. `hash` and `fusen` are set only if the file is a document, so
/// that fusen can be added to it and shown.
#[derive(Debug, Clone, Serialize, TS)]
#[ts(export)]
pub struct IncludedFile {
    pub path: String,
    pub content: String,
    pub hash: Option<String>,
    pub fusen: Vec<FusenState>,
}

/// The largest file [`read_include`] reads.
pub const MAX_INCLUDE_SIZE: u64 = 4 * 1024 * 1024;

/// Reads a file that a document includes. `rel` is from
/// [`Project::resolve_include`]. Files that are not UTF-8 or larger than
/// [`MAX_INCLUDE_SIZE`] are refused.
pub fn read_include(project: &Project, rel: &str) -> Result<IncludedFile> {
    let path = project.doc_path(rel);
    let mut bytes = Vec::new();
    fs::File::open(&path)
        .and_then(|f| f.take(MAX_INCLUDE_SIZE + 1).read_to_end(&mut bytes))
        .map_err(Error::io(&path))?;
    if bytes.len() as u64 > MAX_INCLUDE_SIZE {
        return Err(Error::TooLarge(rel.to_string()));
    }
    let content = String::from_utf8(bytes).map_err(|_| Error::NotUtf8(rel.to_string()))?;
    if is_document(&path) {
        // Read again with the fusen, so that the hash matches the content.
        let doc = read_document(project, rel)?;
        return Ok(IncludedFile {
            path: doc.path,
            content: doc.content,
            hash: Some(doc.hash),
            fusen: doc.fusen,
        });
    }
    Ok(IncludedFile {
        path: rel.to_string(),
        content,
        hash: None,
        fusen: Vec::new(),
    })
}

/// The number of `open` and `outdated` fusen on a document.
pub fn state_counts(project: &Project, doc: &str) -> Result<(usize, usize)> {
    let Some(file) = FusenFile::read(&project.fusen_path(doc))? else {
        return Ok((0, 0));
    };
    let path = project.doc_path(doc);
    let hash = doc_hash(&fs::read(&path).map_err(Error::io(&path))?);
    let count = |state| {
        file.fusen
            .iter()
            .filter(|f| f.state(&hash) == state)
            .count()
    };
    Ok((count(State::Open), count(State::Outdated)))
}

/// Makes the anchor of a new fusen on `lines` of a document whose text is
/// `content`. Without `quote`, the anchor quotes the lines. With it, the quote
/// must be in the lines, and the anchor is narrowed to the lines it spans.
pub fn anchor_for_lines(
    content: &str,
    doc: &str,
    lines: LineRange,
    quote: Option<&str>,
) -> Result<NewAnchor> {
    let all: Vec<&str> = content.lines().collect();
    if lines.end as usize > all.len() {
        return Err(Error::NoSuchLines {
            lines: lines.to_string(),
            file: doc.to_string(),
            count: all.len(),
        });
    }
    let text = all[lines.start as usize - 1..lines.end as usize].join("\n");
    let Some(quote) = quote else {
        let quote = text.trim();
        if quote.is_empty() {
            return Err(Error::BlankLines {
                lines: lines.to_string(),
                file: doc.to_string(),
            });
        }
        return Ok(NewAnchor {
            quote: quote.to_string(),
            lines,
        });
    };
    let quote = quote.replace("\r\n", "\n");
    if quote.is_empty() {
        return Err(Error::EmptyQuote);
    }
    let pos = text.find(&quote).ok_or_else(|| Error::QuoteNotFound {
        lines: lines.to_string(),
        file: doc.to_string(),
    })?;
    let start = lines.start + text[..pos].matches('\n').count() as u32;
    let end = start + quote.trim_end_matches('\n').matches('\n').count() as u32;
    Ok(NewAnchor {
        quote,
        lines: LineRange::new(start, end).expect("the quote is in the lines"),
    })
}

/// Adds a fusen. `doc_hash` is the hash of the document the anchor was taken
/// from; it defaults to the current document.
pub fn add_fusen(
    project: &Project,
    doc: &str,
    doc_hash_at_add: Option<String>,
    author: &str,
    kind: &str,
    body: &str,
    anchor: Option<NewAnchor>,
) -> Result<Fusen> {
    if !is_valid_kind_id(kind) {
        return Err(Error::InvalidKindId(kind.to_string()));
    }
    let doc_hash_at_add = match doc_hash_at_add {
        Some(h) => h,
        None => {
            let path = project.doc_path(doc);
            doc_hash(&fs::read(&path).map_err(Error::io(&path))?)
        }
    };
    let anchor = anchor
        .map(|a| Anchor {
            quote: a.quote.replace("\r\n", "\n"),
            lines: a.lines,
            extra: Mapping::new(),
        })
        .filter(|a| !a.quote.is_empty());
    let fusen = Fusen {
        id: new_id(),
        kind: kind.to_string(),
        status: Status::Open,
        author: Some(author.to_string()),
        body: fusen_body(body),
        anchor,
        doc_hash: doc_hash_at_add,
        created_at: now(),
        replies: Vec::new(),
        extra: Mapping::new(),
    };
    FusenFile::update(&project.fusen_path(doc), doc, |file| {
        file.fusen.push(fusen.clone());
        Ok(())
    })?;
    Ok(fusen)
}

/// Changes the kind and text of a fusen.
pub fn edit_fusen(project: &Project, doc: &str, id: &str, kind: &str, body: &str) -> Result<()> {
    if !is_valid_kind_id(kind) {
        return Err(Error::InvalidKindId(kind.to_string()));
    }
    FusenFile::update(&project.fusen_path(doc), doc, |file| {
        let fusen = file.find_mut(id).ok_or_else(|| not_found(id, doc))?;
        fusen.kind = kind.to_string();
        fusen.body = fusen_body(body);
        Ok(())
    })
}

/// The text of a fusen may be empty, such as a fusen that only marks a
/// passage. Text with only whitespace counts as empty.
fn fusen_body(body: &str) -> String {
    if body.trim().is_empty() {
        String::new()
    } else {
        body.to_string()
    }
}

/// Deletes fusen and their replies. `ids` are full IDs.
pub fn delete_fusen(project: &Project, doc: &str, ids: &[String]) -> Result<()> {
    FusenFile::update(&project.fusen_path(doc), doc, |file| {
        // Check every ID first, so that nothing is deleted if one is missing.
        if let Some(missing) = ids.iter().find(|id| file.find_mut(id).is_none()) {
            return Err(not_found(missing, doc));
        }
        file.fusen.retain(|f| !ids.contains(&f.id));
        Ok(())
    })
}

/// Closes or reopens fusen. `ids` may be shortened; if empty, all fusen on the
/// document are changed. Each ID gets its own result, so missing IDs do not
/// stop the others.
pub fn set_status(
    project: &Project,
    doc: &str,
    ids: &[String],
    status: Status,
) -> Result<Vec<Result<StatusChange>>> {
    FusenFile::update(&project.fusen_path(doc), doc, |file| {
        let targets: Vec<Result<String>> = if ids.is_empty() {
            file.fusen.iter().map(|f| Ok(f.id.clone())).collect()
        } else {
            ids.iter()
                .map(|prefix| resolve(file, prefix, doc))
                .collect()
        };
        Ok(targets
            .into_iter()
            .map(|target| {
                let id = target?;
                let fusen = file.find_mut(&id).expect("resolved id exists");
                let changed = fusen.status != status;
                fusen.status = status;
                Ok(StatusChange {
                    location: location(doc, fusen.lines()),
                    id,
                    changed,
                })
            })
            .collect())
    })
}

/// Finds one fusen on a document by a possibly shortened ID, with its state.
pub fn find_fusen(project: &Project, doc: &str, id: &str) -> Result<(Fusen, State)> {
    let file = FusenFile::read(&project.fusen_path(doc))?.unwrap_or_else(|| FusenFile::new(doc));
    let id = resolve(&file, id, doc)?;
    let path = project.doc_path(doc);
    let hash = doc_hash(&fs::read(&path).map_err(Error::io(&path))?);
    let fusen = file
        .fusen
        .into_iter()
        .find(|f| f.id == id)
        .expect("resolved id exists");
    let state = fusen.state(&hash);
    Ok((fusen, state))
}

/// Adds a reply to a fusen. Returns the full ID and location of the fusen.
pub fn add_reply(
    project: &Project,
    doc: &str,
    id: &str,
    author: &str,
    body: &str,
) -> Result<(String, String)> {
    if body.trim().is_empty() {
        return Err(Error::EmptyReply);
    }
    FusenFile::update(&project.fusen_path(doc), doc, |file| {
        let id = resolve(file, id, doc)?;
        let fusen = file.find_mut(&id).expect("resolved id exists");
        fusen.replies.push(Reply {
            id: new_id(),
            author: author.to_string(),
            body: body.to_string(),
            created_at: now(),
            extra: Mapping::new(),
        });
        Ok((id, location(doc, fusen.lines())))
    })
}

fn resolve(file: &FusenFile, prefix: &str, doc: &str) -> Result<String> {
    match resolve_prefix(file.fusen.iter().map(|f| f.id.as_str()), prefix) {
        Resolved::Found(id) => Ok(id.to_string()),
        Resolved::NotFound => Err(not_found(prefix, doc)),
        Resolved::Ambiguous(matches) => Err(Error::AmbiguousId {
            id: prefix.to_string(),
            file: doc.to_string(),
            matches: matches.into_iter().map(str::to_string).collect(),
        }),
    }
}

fn not_found(id: &str, doc: &str) -> Error {
    Error::NoFusenWithId {
        id: id.to_string(),
        file: doc.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project_with(content: &str) -> (tempfile::TempDir, Project) {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("doc.md"), content).unwrap();
        let project = Project::new(dir.path()).unwrap();
        (dir, project)
    }

    #[test]
    fn write_document_replaces_the_content() {
        let (_dir, project) = project_with("# Old\r\n");
        let before = read_document(&project, "doc.md").unwrap();
        let after = write_document(&project, "doc.md", &before.hash, "# New\r\n").unwrap();
        assert_eq!(after.content, "# New\r\n");
        assert_eq!(fs::read(project.doc_path("doc.md")).unwrap(), b"# New\r\n");
        assert_ne!(after.hash, before.hash);
    }

    #[test]
    fn write_document_refuses_a_changed_document() {
        let (_dir, project) = project_with("# Old\n");
        let before = read_document(&project, "doc.md").unwrap();
        fs::write(project.doc_path("doc.md"), "# Changed by an agent\n").unwrap();
        let err = write_document(&project, "doc.md", &before.hash, "# Mine\n").unwrap_err();
        assert!(matches!(err, Error::DocumentChanged(_)));
        assert_eq!(
            fs::read_to_string(project.doc_path("doc.md")).unwrap(),
            "# Changed by an agent\n"
        );
    }

    #[test]
    fn write_document_refuses_a_file_that_is_not_utf8() {
        let (_dir, project) = project_with("");
        fs::write(project.doc_path("doc.md"), b"\xff\xfe").unwrap();
        let hash = doc_hash(b"\xff\xfe");
        let err = write_document(&project, "doc.md", &hash, "text").unwrap_err();
        assert!(matches!(err, Error::NotUtf8(_)));
    }

    #[cfg(unix)]
    #[test]
    fn write_document_keeps_the_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let (_dir, project) = project_with("a\n");
        let path = project.doc_path("doc.md");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        let before = read_document(&project, "doc.md").unwrap();
        write_document(&project, "doc.md", &before.hash, "b\n").unwrap();
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o644
        );
    }

    #[test]
    fn read_include_reads_documents_with_their_fusen_and_other_files_without() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("ch1.adoc"), "== One\n").unwrap();
        fs::write(dir.path().join("code.rb"), "puts 1\n").unwrap();
        fs::write(dir.path().join("bin.dat"), b"\xff\xfe").unwrap();
        let project = Project::new(dir.path()).unwrap();
        let doc = read_include(&project, "ch1.adoc").unwrap();
        assert_eq!(doc.content, "== One\n");
        assert!(doc.hash.is_some());
        let code = read_include(&project, "code.rb").unwrap();
        assert_eq!(code.content, "puts 1\n");
        assert!(code.hash.is_none());
        assert!(matches!(
            read_include(&project, "bin.dat").unwrap_err(),
            Error::NotUtf8(_)
        ));
    }
}
