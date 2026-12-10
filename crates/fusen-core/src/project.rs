//! The project root, path resolution, and document discovery.
//!
//! Documents are Markdown (`.md`) and AsciiDoc (`.adoc`, `.asciidoc`) files.

use std::path::{Component, Path, PathBuf};

use crate::error::{Error, Result};

pub const FUSEN_DIR: &str = ".fusen";
/// Directories that are always skipped when `.gitignore` is not respected,
/// since they hold dependencies or build output, not the project's documents.
pub const ALWAYS_SKIPPED_DIRS: [&str; 5] =
    ["node_modules", "target", ".venv", "venv", "__pycache__"];
const FUSEN_FILE_SUFFIX: &str = ".fusen.yaml";

/// A project: the directory `fusen` runs in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Project {
    root: PathBuf,
}

/// What a path argument points to. Paths are relative to the project root and
/// use `/` as the separator; the root itself is `""`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    Dir(String),
    File(String),
}

impl Project {
    pub fn new(root: impl AsRef<Path>) -> Result<Self> {
        let root = root.as_ref();
        let root = root.canonicalize().map_err(Error::io(root))?;
        Ok(Self { root })
    }

    /// The project for the current directory.
    pub fn current() -> Result<Self> {
        let cwd = std::env::current_dir().map_err(Error::io("."))?;
        Self::new(cwd)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Resolves a path argument, relative to the project root, to a document
    /// or a directory inside the project.
    pub fn resolve(&self, arg: impl AsRef<Path>) -> Result<Target> {
        let arg = arg.as_ref();
        let shown = arg.display().to_string();
        let path = self.root.join(arg);
        let meta = path
            .metadata()
            .map_err(|_| Error::NoSuchPath(shown.clone()))?;
        let canonical = path.canonicalize().map_err(Error::io(&path))?;
        let rel = canonical
            .strip_prefix(&self.root)
            .map_err(|_| Error::OutsideRoot(shown.clone()))?;
        let rel = to_slash(rel);
        if meta.is_dir() {
            Ok(Target::Dir(rel))
        } else if is_document(&canonical) {
            Ok(Target::File(rel))
        } else {
            Err(Error::NotDocument(shown))
        }
    }

    /// Resolves a path argument that must be a document.
    pub fn resolve_file(&self, arg: impl AsRef<Path>) -> Result<String> {
        match self.resolve(arg.as_ref())? {
            Target::File(rel) => Ok(rel),
            Target::Dir(_) => Err(Error::NotDocumentFile(arg.as_ref().display().to_string())),
        }
    }

    /// The documents for a target, sorted by path.
    ///
    /// `.git/`, `.fusen/`, and files excluded by `.ignore` are always skipped.
    /// If `respect_gitignore` is true, files excluded by `.gitignore` (and the
    /// global gitignore, `.git/info/exclude`) are skipped too; if it is false,
    /// those are listed, but `ALWAYS_SKIPPED_DIRS` are skipped instead.
    pub fn document_files(&self, target: &Target, respect_gitignore: bool) -> Vec<String> {
        let dir = match target {
            Target::File(rel) => return vec![rel.clone()],
            Target::Dir(rel) => self.root.join(rel),
        };
        let walker = ignore::WalkBuilder::new(&dir)
            .hidden(false)
            .require_git(false)
            .git_ignore(respect_gitignore)
            .git_global(respect_gitignore)
            .git_exclude(respect_gitignore)
            .filter_entry(move |e| {
                if !e.file_type().is_some_and(|t| t.is_dir()) {
                    return true;
                }
                let name = e.file_name();
                let skipped = name == ".git"
                    || name == FUSEN_DIR
                    || (!respect_gitignore && ALWAYS_SKIPPED_DIRS.iter().any(|d| name == *d));
                !skipped
            })
            .build();
        let mut files: Vec<String> = walker
            .filter_map(|e| e.ok())
            .filter(|e| e.file_type().is_some_and(|t| t.is_file()) && is_document(e.path()))
            .filter_map(|e| e.path().strip_prefix(&self.root).ok().map(to_slash))
            .collect();
        files.sort();
        files
    }

    /// The absolute path of a document.
    pub fn doc_path(&self, doc: &str) -> PathBuf {
        self.root.join(doc)
    }

    /// The absolute path of a document's fusen file.
    pub fn fusen_path(&self, doc: &str) -> PathBuf {
        self.root
            .join(FUSEN_DIR)
            .join(format!("{doc}{FUSEN_FILE_SUFFIX}"))
    }

    /// The document a fusen file belongs to, if `path` is a fusen file.
    pub fn doc_of_fusen_path(&self, path: &Path) -> Option<String> {
        let rel = path.strip_prefix(self.root.join(FUSEN_DIR)).ok()?;
        to_slash(rel)
            .strip_suffix(FUSEN_FILE_SUFFIX)
            .map(str::to_string)
    }

    /// The document at `path`, if it is a document in the project.
    pub fn doc_of_path(&self, path: &Path) -> Option<String> {
        let rel = path.strip_prefix(&self.root).ok()?;
        let first = rel.components().next()?;
        if first == Component::Normal(FUSEN_DIR.as_ref())
            || first == Component::Normal(".git".as_ref())
        {
            return None;
        }
        is_document(path).then(|| to_slash(rel))
    }

    /// Resolves a file that a document includes (AsciiDoc `include::`), of
    /// any type, to its path relative to the project root. The file must be
    /// inside the project, and neither it nor a directory it is in may be
    /// hidden (start with `.`). Absolute paths are accepted if they are inside
    /// the project.
    pub fn resolve_include(&self, arg: impl AsRef<Path>) -> Result<String> {
        let arg = arg.as_ref();
        let shown = arg.display().to_string();
        let path = self.root.join(arg);
        let meta = path
            .metadata()
            .map_err(|_| Error::NoSuchPath(shown.clone()))?;
        let canonical = path.canonicalize().map_err(Error::io(&path))?;
        let rel = canonical
            .strip_prefix(&self.root)
            .map_err(|_| Error::OutsideRoot(shown.clone()))?;
        // Hidden files and directories (`.fusen/`, `.git/`, `.env`, ...) are
        // never included, so that a document cannot show secrets.
        if rel.components().any(|c| match c {
            Component::Normal(name) => name.to_string_lossy().starts_with('.'),
            _ => false,
        }) {
            return Err(Error::OutsideRoot(shown));
        }
        if !meta.is_file() {
            return Err(Error::NotAFile(shown));
        }
        Ok(to_slash(rel))
    }

    /// The path of any file in the project, relative to the root, unless it is
    /// in `.fusen/` or `.git/`.
    pub fn rel_path(&self, path: &Path) -> Option<String> {
        let rel = path.strip_prefix(&self.root).ok()?;
        let first = rel.components().next()?;
        if first == Component::Normal(FUSEN_DIR.as_ref())
            || first == Component::Normal(".git".as_ref())
        {
            return None;
        }
        Some(to_slash(rel))
    }
}

/// The extensions of documents, compared without case.
pub const DOCUMENT_EXTENSIONS: [&str; 3] = ["md", "adoc", "asciidoc"];

/// Whether `path` is a document: a Markdown or AsciiDoc file.
pub fn is_document(path: &Path) -> bool {
    path.extension().is_some_and(|e| {
        DOCUMENT_EXTENSIONS
            .iter()
            .any(|d| e.eq_ignore_ascii_case(d))
    })
}

fn to_slash(path: &Path) -> String {
    path.components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[test]
    fn documents_are_markdown_and_asciidoc_files() {
        assert!(is_document(Path::new("a.md")));
        assert!(is_document(Path::new("a.MD")));
        assert!(is_document(Path::new("a.adoc")));
        assert!(is_document(Path::new("a.asciidoc")));
        assert!(!is_document(Path::new("a.txt")));
        assert!(!is_document(Path::new("adoc")));
    }

    #[test]
    fn document_files_can_include_gitignored_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for path in [
            "a.md",
            "notes/b.md",
            "private/c.md",
            "node_modules/pkg/README.md",
            ".fusen/d.md",
            "kept-out/e.md",
        ] {
            let path = root.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "x").unwrap();
        }
        fs::write(root.join(".gitignore"), "private/\nnode_modules/\n").unwrap();
        fs::write(root.join(".ignore"), "kept-out/\n").unwrap();
        let project = Project::new(root).unwrap();
        let target = Target::Dir(String::new());

        assert_eq!(
            project.document_files(&target, true),
            ["a.md", "notes/b.md"]
        );
        assert_eq!(
            project.document_files(&target, false),
            ["a.md", "notes/b.md", "private/c.md"]
        );
    }

    #[test]
    fn resolve_include_accepts_files_inside_the_project_only() {
        let outer = tempfile::tempdir().unwrap();
        let root = outer.path().join("p");
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::create_dir_all(root.join(".fusen")).unwrap();
        fs::write(root.join("docs/code.rb"), "x").unwrap();
        fs::write(root.join(".fusen/a.md.fusen.yaml"), "x").unwrap();
        fs::write(outer.path().join("secret.txt"), "x").unwrap();
        let project = Project::new(&root).unwrap();

        assert_eq!(
            project.resolve_include("docs/code.rb").unwrap(),
            "docs/code.rb"
        );
        assert_eq!(
            project.resolve_include("docs/../docs/code.rb").unwrap(),
            "docs/code.rb"
        );
        let absolute = project.root().join("docs/code.rb");
        assert_eq!(project.resolve_include(&absolute).unwrap(), "docs/code.rb");
        assert!(matches!(
            project.resolve_include("../secret.txt"),
            Err(Error::OutsideRoot(_))
        ));
        assert!(matches!(
            project.resolve_include(".fusen/a.md.fusen.yaml"),
            Err(Error::OutsideRoot(_))
        ));
        fs::write(root.join(".env"), "SECRET=1").unwrap();
        fs::create_dir_all(root.join("docs/.git")).unwrap();
        fs::write(root.join("docs/.git/config"), "x").unwrap();
        assert!(matches!(
            project.resolve_include(".env"),
            Err(Error::OutsideRoot(_))
        ));
        assert!(matches!(
            project.resolve_include("docs/.git/config"),
            Err(Error::OutsideRoot(_))
        ));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(outer.path().join("secret.txt"), root.join("docs/link.txt"))
                .unwrap();
            assert!(matches!(
                project.resolve_include("docs/link.txt"),
                Err(Error::OutsideRoot(_))
            ));
        }
        assert!(matches!(
            project.resolve_include("docs"),
            Err(Error::NotAFile(_))
        ));
        assert!(matches!(
            project.resolve_include("nope"),
            Err(Error::NoSuchPath(_))
        ));
    }
}
