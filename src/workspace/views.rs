use super::{Manifest, Task, valid};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    process::Stdio,
    time::Duration,
};
use tokio::io::AsyncReadExt;

pub(super) fn present<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct View {
    title: String,
    argv: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    refresh: Option<u32>,
    #[serde(
        rename = "refreshSeconds",
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    refresh_seconds: Option<u32>,
    /// The action that adds a row.
    #[serde(skip_serializing_if = "Option::is_none")]
    add: Option<String>,
    /// Makes it a place of its own beside the lists. Its first row is what opens.
    #[serde(skip_serializing_if = "Option::is_none")]
    icon: Option<Icon>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Icon {
    Book,
    Chart,
    Clock,
    Rocket,
    Settings,
}

impl View {
    pub(super) fn validate(&self, name: &str, actions: &BTreeMap<String, Task>) -> Result<()> {
        ensure!(
            valid(name)
                && !self.title.trim().is_empty()
                && self
                    .argv
                    .first()
                    .is_some_and(|a| !a.trim().is_empty() && !a.starts_with('-'))
                && self.refresh.is_none_or(|s| s > 0)
                && self
                    .refresh_seconds
                    .is_none_or(|s| s >= 30 && self.refresh.is_none())
                && self.add.as_ref().is_none_or(|a| actions.contains_key(a)),
            "Invalid view: {name}"
        );
        Ok(())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Output {
    rows: Vec<Row>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Row {
    id: String,
    title: String,
    #[serde(default)]
    detail: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    status: Option<Label>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    group: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    parent: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    tags: Vec<Text>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    needs: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    page: Option<String>,
    #[serde(default)]
    state: Option<State>,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    actions: Vec<Button>,
    /// What it consists of, and how far each part has come.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    parts: Option<Parts>,
    /// What others said of it, to read and to hand to an agent.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    notes: Option<Notes>,
    /// What is known of it, a line each.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    facts: Vec<Fact>,
    /// Where else it is found.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    links: Vec<Link>,
    /// What can be copied of it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    copy: Vec<Text>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Text {
    title: String,
    text: String,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Tone {
    Quiet,
    Ready,
    Active,
    Review,
    Waiting,
    Done,
    Wrong,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Parts {
    title: String,
    /// All of them in short, such as "1 of 3 merged".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    /// The names of the steps each part takes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    steps: Vec<String>,
    items: Vec<Part>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Part {
    title: String,
    text: String,
    tone: Tone,
    /// How many of the steps are taken.
    #[serde(default)]
    step: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    url: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Notes {
    title: String,
    /// Told to an agent once, before the notes it is given.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    intro: String,
    items: Vec<Note>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Note {
    id: String,
    title: String,
    /// Markdown.
    text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    status: Option<Label>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    from: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    place: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    /// Told to an agent before the text of this one.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    send: String,
    /// Dealt with: still shown, no longer handed to an agent.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    done: bool,
    /// What a person can do with it here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    action: Option<NoteAction>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct NoteAction {
    title: String,
    run: String,
}

#[derive(Deserialize, Serialize)]
#[serde(try_from = "BTreeMap<String, String>")]
struct Label {
    text: String,
    tone: Tone,
}
impl TryFrom<BTreeMap<String, String>> for Label {
    type Error = anyhow::Error;
    fn try_from(mut map: BTreeMap<String, String>) -> Result<Self> {
        let text = map.remove("text").context("A label needs a text")?;
        let tone = map.remove("tone").context("A label needs a tone")?;
        ensure!(map.is_empty(), "A label has a text and a tone only");
        Ok(Self {
            text,
            tone: serde_json::from_value(tone.into())?,
        })
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Fact {
    title: String,
    text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    state: Option<State>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Link {
    title: String,
    url: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum State {
    Working,
    Blocked,
    Done,
    Error,
    Idle,
    Unknown,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Button {
    title: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    run: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    page: Option<String>,
    /// What it goes on with, told on its card.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    /// When that was, in milliseconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    at: Option<u64>,
    /// Kept in the menu of the row.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    menu: bool,
    #[serde(skip_deserializing, skip_serializing_if = "String::is_empty")]
    session: String,
}

fn web(value: &str) -> bool {
    !value.chars().any(char::is_control)
        && reqwest::Url::parse(value).is_ok_and(|url| {
            url.scheme() == "https" && url.username().is_empty() && url.password().is_none()
        })
}

fn local_page(value: &str) -> bool {
    let Some((scheme, rest)) = value.split_once("://") else {
        return false;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    scheme.eq_ignore_ascii_case("http")
        && !value.contains(['\\', ' '])
        && !value.chars().any(char::is_control)
        && reqwest::Url::parse(value).is_ok_and(|url| {
            let host = url.host_str().unwrap_or_default();
            matches!(host, "localhost" | "127.0.0.1" | "[::1]")
                && authority
                    .get(..host.len())
                    .is_some_and(|h| h.eq_ignore_ascii_case(host))
                && (authority.len() == host.len()
                    || authority[host.len()..]
                        .strip_prefix(':')
                        .is_some_and(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())))
        })
}

#[test]
fn pages_require_literal_loopback_http() {
    for value in [
        "http://localhost",
        "http://127.0.0.1:3000/a?b=c",
        "http://[::1]/",
    ] {
        assert!(local_page(value));
    }
    for value in [
        "https://localhost",
        "http://user@localhost",
        "http://localhost@outside.test",
        "http://127.1",
        "http://localhost.example",
        "http://[::1]:99999",
        "file:///a",
        "http://localhost\\@outside.test",
    ] {
        assert!(!local_page(value));
    }
}

#[test]
fn links_require_https_without_credentials() {
    assert!(web("https://example.org/browse/TV-1"));
    for value in [
        "http://example.org",
        "https://user@example.org",
        "file:///a",
        "javascript:alert(1)",
        "TV-1",
    ] {
        assert!(!web(value));
    }
}

async fn query(dir: &Path, argv: &[String]) -> Result<Vec<u8>> {
    const LIMIT: u64 = 256 * 1024;
    let mut command = tokio::process::Command::from(super::program(&argv[0]));
    #[cfg(windows)]
    command.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
    let mut child = command
        .args(&argv[1..])
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .context("Cannot start project view")?;
    let mut bytes = Vec::new();
    child
        .stdout
        .take()
        .context("Missing view output")?
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .await?;
    ensure!(bytes.len() as u64 <= LIMIT, "View exceeds 256 KiB");
    ensure!(child.wait().await?.success(), "View command failed");
    Ok(bytes)
}

/// Runs a command without a terminal and reads its JSON report.
pub(super) fn report(dir: &Path, argv: &[String]) -> Result<serde_json::Value> {
    use serde_json::Value;
    let bytes = crate::runtime()?
        .block_on(async { tokio::time::timeout(Duration::from_secs(60), query(dir, argv)).await })
        .context("Command timed out")?
        .map_err(|_| anyhow::anyhow!("Command failed"))?;
    // Deserialization errors can quote private command output.
    let result: Value = serde_json::from_slice(&bytes)
        .map_err(|_| anyhow::anyhow!("Invalid report JSON"))?;
    let items = result["items"].as_array().context("Invalid report items")?;
    let reasons = result["reasons"].as_array().context("Invalid report reasons")?;
    let nonblank = |v: &Value| v.as_str().is_some_and(|s| !s.trim().is_empty());
    ensure!(
        result["ok"].is_boolean()
            && result.get("text").is_none_or(Value::is_string)
            && result.as_object().is_some_and(|o| {
                o.keys().all(|k| matches!(k.as_str(), "ok" | "text" | "items" | "reasons"))
            })
            && items.len() <= 32
            && items.iter().all(|item| {
                item.as_object().is_some_and(|o| {
                    o.keys().all(|k| matches!(k.as_str(), "title" | "text" | "chosen"))
                }) && item.get("chosen").is_none_or(Value::is_boolean)
                    && nonblank(&item["title"])
                    && item["text"].is_string()
            })
            && reasons.len() <= 32
            && reasons.iter().all(nonblank),
        "Invalid report"
    );
    Ok(result)
}

pub(super) fn read(dir: &Path, project: &Manifest, name: &str) -> Result<Output> {
    let view = project.views.get(name).context("Unknown project view")?;
    let bytes = crate::runtime()?
        .block_on(async { tokio::time::timeout(Duration::from_secs(5), query(dir, &view.argv)).await })
        .context("View timed out")??;
    let mut output: Output = serde_json::from_slice(&bytes)
        .map_err(|_| anyhow::anyhow!("Invalid project view JSON"))?;
    let mut ids = BTreeSet::new();
    let mut dirs = BTreeSet::new();
    let plain = |s: &str, limit| {
        !s.trim().is_empty() && s.len() <= limit && !s.chars().any(char::is_control)
    };
    for row in &mut output.rows {
        ensure!(
            plain(&row.id, 128) && ids.insert(&row.id) && !row.title.trim().is_empty(),
            "Invalid or duplicate view row"
        );
        ensure!(
            row.page.as_deref().is_none_or(local_page),
            "Invalid view row page"
        );
        ensure!(
            row.facts.len() <= 32
                && row.copy.len() <= 12
                && row.copy.iter().all(|c| !c.title.trim().is_empty())
                && row.links.len() <= 8
                && row.facts.iter().filter_map(|f| f.url.as_deref()).all(web)
                && row
                    .links
                    .iter()
                    .all(|l| !l.title.trim().is_empty() && web(&l.url)),
            "Invalid view row facts or links"
        );
        ensure!(
            row.status.as_ref().is_none_or(|s| plain(&s.text, 256)),
            "Invalid view row status"
        );
        ensure!(
            row.parts.as_ref().is_none_or(|parts| {
                plain(&parts.title, 256)
                    && parts.text.as_ref().is_none_or(|s| plain(s, 256))
                    && parts.steps.len() <= 8
                    && parts.steps.iter().all(|s| plain(s, 256))
                    && (1..=16).contains(&parts.items.len())
                    && parts.items.iter().all(|p| {
                        plain(&p.title, 256)
                            && plain(&p.text, 1024)
                            && p.step <= parts.steps.len()
                            && p.note.as_ref().is_none_or(|s| plain(s, 256))
                            && p.url.as_deref().is_none_or(web)
                    })
            }),
            "Invalid view row parts"
        );
        ensure!(
            row.notes.as_ref().is_none_or(|notes| {
                let mut ids = BTreeSet::new();
                plain(&notes.title, 256)
                    && notes.items.len() <= 32
                    && notes.items.iter().all(|n| {
                        plain(&n.id, 128)
                            && ids.insert(&n.id)
                            && plain(&n.title, 256)
                            && n.status.as_ref().is_none_or(|s| plain(&s.text, 256))
                            && n.from.as_ref().is_none_or(|s| plain(s, 256))
                            && n.place.as_ref().is_none_or(|s| plain(s, 1024))
                            && n.url.as_deref().is_none_or(web)
                            && n.action.as_ref().is_none_or(|a| {
                                plain(&a.title, 256) && project.actions.contains_key(&a.run)
                            })
                    })
            }),
            "Invalid view row notes"
        );
        ensure!(
            row.needs.as_ref().is_none_or(|s| plain(s, 256)),
            "Invalid view row needs"
        );
        ensure!(
            row.group.as_ref().is_none_or(|s| plain(s, 256))
                && row.parent.as_ref().is_none_or(|s| plain(s, 128))
                && row.tags.len() <= 8
                && row
                    .tags
                    .iter()
                    .all(|t| plain(&t.title, 256) && plain(&t.text, 256)),
            "Invalid view row group, parent or tags"
        );
        if let Some(cwd) = &row.cwd
            && dirs.insert(cwd)
        {
            super::directory(dir, Some(cwd)).context("Invalid view directory")?;
        }
        let mut actions = BTreeSet::new();
        for button in &mut row.actions {
            ensure!(!button.title.trim().is_empty(), "Empty view action title");
            ensure!(
                button.text.as_ref().is_none_or(|s| plain(s, 256)),
                "Invalid view action text"
            );
            if let Some(page) = &button.page {
                ensure!(
                    button.run.is_none()
                        && local_page(page)
                        && actions.insert((true, &button.title)),
                    "Invalid or duplicate view page action"
                );
                continue;
            }
            let run = button.run.as_ref().context("Missing view action")?;
            ensure!(
                project.actions.contains_key(run) && actions.insert((false, run)),
                "Invalid or duplicate view action"
            );
            let key = serde_json::to_vec(&(name, &row.id, run))?;
            button.session = format!("row-{}", &format!("{:x}", Sha256::digest(key))[..24]);
            ensure!(
                !project.actions.contains_key(&button.session),
                "Session name conflicts with action"
            );
        }
    }
    Ok(output)
}

/// The command of a note's action. The note is read again, so that a stale button does nothing.
pub(super) fn note(
    dir: &Path,
    name: &str,
    view: &str,
    row: &str,
    note: &str,
) -> Result<Vec<String>> {
    let mut project = super::manifest(dir)?;
    read(dir, &project, view)?
        .rows
        .into_iter()
        .find(|r| r.id == row)
        .and_then(|r| r.notes)
        .and_then(|n| n.items.into_iter().find(|n| n.id == note))
        .and_then(|n| n.action)
        .filter(|a| a.run == name)
        .context("Action unavailable on note")?;
    let mut argv = project
        .actions
        .remove(name)
        .context("Unknown workspace action")?
        .argv;
    ensure!(
        super::inputs::plain(row) && super::inputs::plain(note),
        "Row or note ID cannot be an argument"
    );
    for arg in &mut argv[1..] {
        // One pass each, so that an ID never fills the place of the other.
        *arg = arg
            .split("{row}")
            .map(|part| part.replace("{note}", note))
            .collect::<Vec<_>>()
            .join(row);
    }
    Ok(argv)
}

// Re-read on explicit activation so a stale button cannot run a removed action.
pub(super) fn task(
    dir: &Path,
    name: &str,
    view: Option<&str>,
    row: Option<&str>,
) -> Result<(String, Task)> {
    let mut project = super::manifest(dir)?;
    let (Some(view), Some(id)) = (view, row) else {
        let task = project
            .actions
            .remove(name)
            .context("Unknown workspace action")?;
        ensure!(!task.row, "{name} runs in a row: add --view and --row");
        return Ok((name.into(), task));
    };
    let row = read(dir, &project, view)?
        .rows
        .into_iter()
        .find(|r| r.id == id)
        .context("Unknown view row")?;
    let button = row
        .actions
        .into_iter()
        .find(|a| a.run.as_deref() == Some(name))
        .context("Action unavailable on row")?;
    let mut task = project
        .actions
        .remove(name)
        .context("Unknown workspace action")?;
    if row.cwd.is_some() {
        task.cwd = row.cwd;
    }
    for argv in std::iter::once(&mut task.argv).chain(&mut task.confirm) {
        for arg in &mut argv[1..] {
            if arg.contains("{row}") {
                ensure!(super::inputs::plain(id), "Row ID cannot be an argument");
                *arg = arg.replace("{row}", id);
            }
        }
    }
    Ok((button.session, task))
}
