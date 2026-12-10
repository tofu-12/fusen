//! Errors, with the messages listed in the command reference.

use std::path::PathBuf;

pub type Result<T, E = Error> = std::result::Result<T, E>;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("no such file or directory: {0}")]
    NoSuchPath(String),
    #[error("not a Markdown or AsciiDoc file or directory: {0}")]
    NotDocument(String),
    #[error("not a Markdown or AsciiDoc file: {0}")]
    NotDocumentFile(String),
    #[error("not a file: {0}")]
    NotAFile(String),
    #[error("file is too large: {0}")]
    TooLarge(String),
    #[error("path is outside the project root: {0}")]
    OutsideRoot(String),
    #[error("unknown key: {0}")]
    UnknownKey(String),
    #[error("no such kind: {0}")]
    NoSuchKind(String),
    #[error("invalid kind id: {0}")]
    InvalidKindId(String),
    #[error("invalid color: {0}")]
    InvalidColor(String),
    #[error("invalid theme: {0}")]
    InvalidTheme(String),
    #[error("invalid response: {0}")]
    InvalidResponse(String),
    #[error("invalid boolean: {0}")]
    InvalidBoolean(String),
    #[error("no fusen with id: {id} in {file}")]
    NoFusenWithId { id: String, file: String },
    #[error("ambiguous id: {id} in {file}")]
    AmbiguousId {
        id: String,
        file: String,
        matches: Vec<String>,
    },
    #[error("Fusen.app not found")]
    AppNotFound,
    #[error("could not copy to the clipboard: {0}")]
    Clipboard(String),
    #[error("reply message is empty")]
    EmptyReply,
    #[error("no lines {lines} in {file}")]
    NoSuchLines {
        lines: String,
        file: String,
        count: usize,
    },
    #[error("lines {lines} in {file} are blank")]
    BlankLines { lines: String, file: String },
    #[error("quote is empty")]
    EmptyQuote,
    #[error("quote not found in lines {lines} of {file}")]
    QuoteNotFound { lines: String, file: String },
    #[error("{0} was changed by someone else since it was opened")]
    DocumentChanged(String),
    #[error("not a UTF-8 file: {0}")]
    NotUtf8(String),
    #[error("invalid fusen file: {path}: {message}")]
    InvalidFusenFile { path: PathBuf, message: String },
    #[error("invalid settings file: {path}: {message}")]
    InvalidSettings { path: PathBuf, message: String },
    #[error("{path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
}

impl Error {
    /// The `hint:` line shown after the message, if any.
    pub fn hint(&self) -> Option<String> {
        match self {
            Error::OutsideRoot(_) => {
                Some("run fusen from a directory that contains this path".into())
            }
            Error::UnknownKey(_) => Some(
                "available keys are user.name, prompt.language, prompt.response, appearance.theme, files.respectGitignore, kinds.<id>.label, kinds.<id>.description, kinds.<id>.color"
                    .into(),
            ),
            Error::InvalidKindId(_) => Some(
                r#"use lowercase letters, digits, "-" and "_" (up to 32 characters)"#.into(),
            ),
            Error::InvalidTheme(_) => Some("use light or dark".into()),
            Error::InvalidResponse(_) => Some("use chat or reply".into()),
            Error::InvalidBoolean(_) => Some("use true or false".into()),
            Error::InvalidColor(_) => Some("use the #rrggbb format, for example #87ceeb".into()),
            Error::AppNotFound => Some(
                "install Fusen.app in /Applications, or set FUSEN_APP to its executable".into(),
            ),
            Error::AmbiguousId { matches, .. } => Some(format!("matches {}", matches.join(", "))),
            Error::NoSuchKind(_) => Some("run fusen config kinds to see the kinds".into()),
            Error::NoSuchLines { file, count, .. } => Some(format!("{file} has {count} lines")),
            Error::BlankLines { .. } => Some(
                "choose lines with text, or leave out --lines for a fusen on the whole document"
                    .into(),
            ),
            Error::EmptyQuote | Error::QuoteNotFound { .. } => Some(
                "copy the text exactly as it is in the file, or leave out --quote to quote the whole lines"
                    .into(),
            ),
            _ => None,
        }
    }

    pub fn io(path: impl Into<PathBuf>) -> impl FnOnce(std::io::Error) -> Error {
        let path = path.into();
        move |source| Error::Io { path, source }
    }
}
