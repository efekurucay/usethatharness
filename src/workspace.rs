mod inputs;
mod readiness;
mod views;
use anyhow::{Context, Result, ensure};
use clap::Subcommand;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, env, fs, path::Path, process::Command};

const MAX_MANIFEST: usize = 65536;
const FILE: &str = "uth.workspace.json";

#[derive(Subcommand)]
pub enum Action {
    /// Preview a workspace for the current directory without running project commands.
    Init {
        /// Create uth.workspace.json only if it does not exist.
        #[arg(long)]
        write: bool,
    },
    /// Read the active project's action definitions without running them.
    List,
    /// Run one trusted project view and validate its rows.
    View { name: String },
    /// Check what an action would do without running the action.
    Confirm {
        name: String,
        #[arg(long, requires = "row")]
        view: Option<String>,
        #[arg(long, requires = "view", allow_hyphen_values = true)]
        row: Option<String>,
    },
    /// Run the action of one note without a terminal and print its report.
    Note {
        name: String,
        #[arg(long)]
        view: String,
        #[arg(long, allow_hyphen_values = true)]
        row: String,
        #[arg(long, allow_hyphen_values = true)]
        note: String,
    },
    /// Pass one JSON object to the activity command of the project.
    Record { entry: String },
    /// Resolve a layout and its commands without launching or probing anything.
    Plan {
        layout: String,
        /// Validate a complete manifest from stdin relative to the current directory.
        #[arg(long)]
        stdin: bool,
        /// Show exact tmux attachments instead of commands for existing sessions.
        #[arg(long)]
        persistent: bool,
    },
    /// Check a local endpoint or all actions in a layout without starting them.
    Verify {
        #[arg(required_unless_present = "layout", conflicts_with = "layout")]
        name: Option<String>,
        #[arg(long)]
        layout: Option<String>,
        /// Retry within this many seconds. Omit for one round.
        #[arg(long, value_parser=clap::value_parser!(u8).range(1..=60))]
        wait: Option<u8>,
    },
    /// Run a trusted project action in the foreground, preserving its output and exit code.
    Run {
        name: String,
        #[arg(long, requires = "row")]
        view: Option<String>,
        #[arg(long, requires = "view", allow_hyphen_values = true)]
        row: Option<String>,
        /// Answer an input of the action. Repeat for each one.
        #[arg(long = "input", value_name = "NAME=VALUE", allow_hyphen_values = true)]
        inputs: Vec<String>,
        #[arg(last = true)]
        args: Vec<String>,
    },
    /// Inspect the local pane arrangement or save a JSON arrangement.
    Snapshot {
        #[arg(long)]
        save: Option<String>,
    },
    /// Launch the optional desktop workspace for this checkout.
    Desktop {
        /// Use the Rust system WebView client.
        #[arg(long)]
        native: bool,
        /// Keep native desktop terminals alive in tmux after detach.
        #[arg(long, requires = "native")]
        persistent: bool,
        #[arg(long)]
        session: Option<String>,
        /// Open a trusted project layout, including its declared actions.
        #[arg(long, conflicts_with = "session")]
        layout: Option<String>,
        /// Restore local panes without running project actions.
        #[arg(long, conflicts_with_all = ["session","layout"])]
        restore: bool,
        #[arg(long)]
        url: Option<String>,
    },
    /// Start a detached terminal for an action, or a shell when no name is given.
    Open {
        /// Keep task output visible until Enter is pressed.
        #[arg(long)]
        hold: bool,
        /// Start a named interactive shell without running a project action.
        #[arg(long, conflicts_with = "view")]
        shell: bool,
        /// Start the shell in this folder of the project.
        #[arg(long, requires = "shell")]
        cwd: Option<String>,
        /// Name the terminal, for another one of an action marked `many`.
        #[arg(long = "as", value_name = "NAME", conflicts_with = "shell")]
        title: Option<String>,
        #[arg(default_value = "shell")]
        name: String,
        #[arg(long, requires = "row")]
        view: Option<String>,
        #[arg(long, requires = "view", allow_hyphen_values = true)]
        row: Option<String>,
        /// Answer an input of the action. Repeat for each one.
        #[arg(long = "input", value_name = "NAME=VALUE", allow_hyphen_values = true)]
        inputs: Vec<String>,
        #[arg(last = true)]
        args: Vec<String>,
    },
    /// List live terminals, without reading their output.
    Status,
    /// Read the visible terminal screen.
    Read { name: String },
    /// Interact with a terminal. Detach with Ctrl-b d.
    Attach { name: String },
    /// Close one exact terminal session, discarding any work in it.
    Stop { name: String },
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Task {
    description: String,
    argv: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    inputs: Vec<inputs::Input>,
    #[serde(
        default,
        deserialize_with = "views::present",
        skip_serializing_if = "Option::is_none"
    )]
    confirm: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ready: Option<readiness::Probe>,
    /// It means nothing without a row, and is offered in rows only.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    row: bool,
    /// More than one can run at a time. The window then offers another beside those that run.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    many: bool,
    /// The view it adds a row to. That row is shown when it ends well.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    adds: Option<String>,
}

fn valid(name: &str) -> bool {
    (1..=64).contains(&name.len())
        && name.starts_with(|c: char| c.is_ascii_lowercase())
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Branding {
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    icon: Option<String>,
    /// Is given, as one JSON argument, how long a place was in front of the person.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    activity: Vec<String>,
}

#[derive(Deserialize)]
struct Manifest {
    #[serde(rename = "$app")]
    app: Option<Branding>,
    #[serde(default, rename = "$views")]
    views: indexmap::IndexMap<String, views::View>,
    #[serde(default, rename = "$layouts")]
    layouts: BTreeMap<String, Vec<Pane>>,
    #[serde(default, rename = "$panels")]
    panels: Vec<Panel>,
    #[serde(flatten)]
    actions: BTreeMap<String, Task>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Panel {
    title: String,
    actions: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Pane {
    place: Place,
    #[serde(skip_serializing_if = "Option::is_none")]
    shell: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    action: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Place {
    Tab,
    Right,
    Down,
}

/// The real path. On Windows without `\\?\`, which cmd.exe and many programs do not take as a folder.
fn resolved(path: &Path) -> Result<std::path::PathBuf> {
    let path = path.canonicalize()?;
    #[cfg(windows)]
    if let Some(plain) = path.to_str().and_then(|p| p.strip_prefix(r"\\?\"))
        && plain.as_bytes().get(1) == Some(&b':')
    {
        return Ok(plain.into());
    }
    Ok(path)
}

fn directory(root: &Path, cwd: Option<&str>) -> Result<std::path::PathBuf> {
    let Some(cwd) = cwd else {
        return Ok(root.to_owned());
    };
    let dir = project_path(root, cwd)?;
    ensure!(dir.is_dir(), "Expected a directory inside the project");
    Ok(dir)
}

fn project_path(root: &Path, value: &str) -> Result<std::path::PathBuf> {
    let relative = Path::new(value);
    ensure!(
        !value.trim().is_empty()
            && relative.components().all(|c| matches!(
                c,
                std::path::Component::Normal(_) | std::path::Component::CurDir
            )),
        "Expected a project-relative path without parent traversal"
    );
    let path = resolved(&root.join(relative))?;
    ensure!(path.starts_with(root), "Expected a path inside the project");
    Ok(path)
}

#[test]
fn row_file_roots_stay_in_project() {
    let root = resolved(&env::temp_dir())
        .unwrap()
        .join(format!("uth-files-{}", std::process::id()));
    let folder = root.join("iş alanı");
    fs::create_dir_all(&folder).unwrap();
    assert_eq!(directory(&root, Some("iş alanı")).unwrap(), folder);
    for name in ["../", "/outside", "iş alanı/../../"] {
        assert!(directory(&root, Some(name)).is_err());
    }
    #[cfg(windows)]
    for name in [r"\\server\folder", r"\\?\C:\", r"\\.\NUL", "C:relative"] {
        assert!(directory(&root, Some(name)).is_err());
    }
    fs::remove_dir(folder).unwrap();
    fs::remove_dir(root).unwrap();
}

fn namespace(dir: &Path) -> String {
    // Keep user sessions and sibling checkouts out of the target namespace.
    format!(
        "uth-{:x}",
        Sha256::digest(dir.as_os_str().as_encoded_bytes())
    )
}

fn terminal_command(dir: &Path) -> Command {
    let mut tmux = Command::new("tmux");
    tmux.current_dir(dir)
        .env_remove("TMUX")
        .env_remove("TMUX_PANE")
        .args(["-L", &namespace(dir)[..28], "-f", "/dev/null"]);
    tmux
}

fn session_names(dir: &Path) -> Result<Vec<String>> {
    let out = terminal_command(dir)
        .args(["list-sessions", "-F", "#{session_name}"])
        .output()
        .context("Terminal sessions require tmux")?;
    let err = String::from_utf8_lossy(&out.stderr);
    ensure!(
        out.status.success()
            || err.contains("no server running")
            || err.contains("No such file or directory")
            || err.contains("Connection refused"),
        "{err}"
    );
    let names = String::from_utf8(out.stdout)?;
    Ok(names.lines().map(str::to_owned).collect())
}

fn plan(dir: &Path, project: Manifest, layout: &str, persistent: bool) -> Result<Value> {
    let steps = project
        .layouts
        .get(layout)
        .with_context(|| format!("Unknown workspace layout: {layout}"))?;
    let sessions = if persistent {
        session_names(dir)?
    } else {
        Vec::new()
    };
    let mut panes = Vec::new();
    for step in steps {
        if let Some(name) = step.action.as_ref().or(step.shell.as_ref())
            && sessions.contains(name)
        {
            panes.push(json!({"place":step.place,"attach":name}));
            continue;
        }
        let mut pane = json!(step);
        pane["cwd"] = json!(".");
        if let Some(name) = &step.action {
            let task = &project.actions[name];
            pane["description"] = json!(task.description);
            pane["argv"] = json!(task.argv);
            if let Some(cwd) = &task.cwd {
                pane["cwd"] = json!(cwd);
            }
            if let Some(ready) = &task.ready {
                pane["ready"] = json!(ready);
            }
        }
        panes.push(pane);
    }
    Ok(json!({"root":dir,"layout":layout,"panes":panes}))
}

fn manifest(dir: &Path) -> Result<Manifest> {
    let file = dir.join(FILE);
    let info =
        fs::symlink_metadata(&file).with_context(|| format!("No {FILE} in {}", dir.display()))?;
    ensure!(
        info.is_file() && info.len() <= MAX_MANIFEST as u64,
        "Expected a regular {FILE} up to 64 KiB"
    );
    parse_manifest(dir, &fs::read(file)?)
}

fn parse_manifest(dir: &Path, bytes: &[u8]) -> Result<Manifest> {
    ensure!(bytes.len() <= MAX_MANIFEST, "Expected {FILE} up to 64 KiB");
    let entries: Manifest = serde_json::from_slice(bytes)?;
    if let Some(app) = &entries.app {
        ensure!(
            !app.title.trim().is_empty() && !app.title.chars().any(char::is_control),
            "Invalid $app title"
        );
        if let Some(icon) = &app.icon {
            let file = project_path(dir, icon).context("Invalid $app icon")?;
            ensure!(
                file.is_file()
                    && file
                        .extension()
                        .is_some_and(|ext| ext.eq_ignore_ascii_case("png"))
                    && file.metadata()?.len() <= 1024 * 1024,
                "Expected a project PNG up to 1 MiB"
            );
        }
    }
    for (name, view) in &entries.views {
        view.validate(name, &entries.actions)?;
    }
    let mut directories = std::collections::BTreeSet::new();
    for (name, task) in &entries.actions {
        if task
            .cwd
            .as_deref()
            .is_some_and(|cwd| directories.insert(cwd))
        {
            directory(dir, task.cwd.as_deref())
                .with_context(|| format!("Invalid cwd for {name}"))?;
        }
        if let Some(probe) = &task.ready {
            probe
                .endpoint()
                .with_context(|| format!("Invalid readiness check for {name}"))?;
        }
        ensure!(
            valid(name) && name != "shell",
            "Invalid or reserved action name: {name}"
        );
        ensure!(
            !task.description.trim().is_empty()
                && task
                    .argv
                    .first()
                    .is_some_and(|s| !s.trim().is_empty() && !s.starts_with('-')),
            "Expected a description and argv for {name}"
        );
        ensure!(
            task.adds
                .as_ref()
                .is_none_or(|view| entries.views.contains_key(view)),
            "Unknown view that {name} adds to"
        );
        ensure!(
            !task.argv[0].contains("{row}"),
            "A row cannot name the program of {name}"
        );
        if let Some(argv) = &task.confirm {
            ensure!(
                argv.first().is_some_and(|s| {
                    !s.trim().is_empty() && !s.starts_with('-') && !s.contains("{row}")
                }),
                "Invalid confirm command for {name}"
            );
        }
        inputs::validate(&task.inputs, &task.argv)
            .with_context(|| format!("Invalid inputs for {name}"))?;
    }
    let mut grouped = std::collections::BTreeSet::new();
    for panel in &entries.panels {
        ensure!(
            !panel.title.trim().is_empty() && !panel.actions.is_empty(),
            "Panels need a title and actions"
        );
        for name in &panel.actions {
            ensure!(
                entries.actions.contains_key(name),
                "Unknown panel action: {name}"
            );
            ensure!(grouped.insert(name), "Duplicate panel action: {name}");
        }
    }
    for (layout, panes) in &entries.layouts {
        ensure!(
            valid(layout) && (1..=8).contains(&panes.len()),
            "Expected a named layout with 1–8 panes: {layout}"
        );
        ensure!(
            matches!(panes[0].place, Place::Tab),
            "Layout {layout} must start with a tab"
        );
        let mut names = std::collections::BTreeSet::new();
        for pane in panes {
            let name = match (&pane.shell, &pane.action) {
                (Some(s), None) if valid(s) && !entries.actions.contains_key(s) => s,
                (None, Some(a)) if entries.actions.contains_key(a) => {
                    ensure!(
                        entries.actions[a].inputs.is_empty() && entries.actions[a].confirm.is_none(),
                        "Layout {layout} cannot prompt for {a}"
                    );
                    a
                }
                _ => anyhow::bail!(
                    "Layout {layout} needs a distinct shell name or a known action per pane"
                ),
            };
            ensure!(
                names.insert(name),
                "Duplicate pane {name} in layout {layout}"
            );
        }
    }
    Ok(entries)
}

/// On Windows `Command` finds only `.exe` files by name, and npm installs its programs as `.cmd`.
fn program(name: &str) -> Command {
    #[cfg(windows)]
    if !name.contains(['/', '\\', '.'])
        && let Some(path) = env::var_os("PATH")
    {
        for dir in env::split_paths(&path).filter(|dir| dir.is_absolute()) {
            for extension in ["exe", "cmd"] {
                let file = dir.join(format!("{name}.{extension}"));
                if file.is_file() {
                    return Command::new(file);
                }
            }
        }
    }
    Command::new(name)
}

/// Ctrl+C is for the command. The terminal closes with this process, which would cut the command's
/// own way of stopping short.
#[cfg(unix)]
fn foreground(mut cmd: Command) -> Result<Value> {
    use std::os::unix::process::CommandExt;
    Err(cmd.exec().into())
}

#[cfg(windows)]
fn foreground(mut cmd: Command) -> Result<Value> {
    use windows_sys::Win32::System::Console::{
        CTRL_BREAK_EVENT, CTRL_C_EVENT, SetConsoleCtrlHandler,
    };
    // A handler, because a child would inherit the plain "ignore Ctrl+C".
    unsafe extern "system" fn leave_to_command(event: u32) -> i32 {
        i32::from(matches!(event, CTRL_C_EVENT | CTRL_BREAK_EVENT))
    }
    unsafe { SetConsoleCtrlHandler(Some(leave_to_command), 1) };
    std::process::exit(cmd.status()?.code().unwrap_or(1))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    panes: Vec<SavedPane>,
    focus: usize,
    browser: u16,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SavedPane {
    name: String,
    place: Place,
    target: Option<usize>,
    ratio: Option<u8>,
}

fn snapshot(home: &Path, label: &str, save: Option<&str>) -> Result<Value> {
    let folder = home.join("layouts");
    let file = folder.join(format!("{label}.json"));
    let raw = match save {
        Some(s) => s.to_owned(),
        None => {
            ensure!(
                fs::metadata(&file)
                    .context("No saved layout for this checkout")?
                    .len()
                    <= 4096,
                "Layout too large"
            );
            fs::read_to_string(&file)?
        }
    };
    ensure!(raw.len() <= 4096, "Layout too large");
    let plan: Snapshot = serde_json::from_str(&raw)?;
    ensure!(
        plan.focus < plan.panes.len() && plan.panes.len() <= 8 && plan.browser <= 16384,
        "Invalid saved layout"
    );
    let mut names = std::collections::BTreeSet::new();
    for (i, p) in plan.panes.iter().enumerate() {
        ensure!(
            valid(&p.name) && names.insert(&p.name),
            "Invalid or duplicate terminal name"
        );
        match p.place {
            Place::Tab => ensure!(p.target.is_none() && p.ratio.is_none(), "Invalid tab"),
            _ => ensure!(
                p.target.is_some_and(|t| t < i) && p.ratio.is_some_and(|r| (12..=88).contains(&r)),
                "Invalid split"
            ),
        }
    }
    let value: Value = serde_json::from_str(&raw)?;
    if save.is_some() {
        fs::create_dir_all(&folder)?;
        let tmp = file.with_extension(format!("{}.tmp", std::process::id()));
        fs::write(&tmp, value.to_string())?;
        fs::rename(tmp, file)?;
    }
    Ok(value)
}

fn package_manager<'a>(dir: &Path, package: &'a Value) -> Result<&'a str> {
    if let Some(spec) = package.get("packageManager") {
        let name = spec
            .as_str()
            .unwrap_or_default()
            .split('@')
            .next()
            .unwrap_or_default();
        ensure!(
            matches!(name, "npm" | "pnpm" | "yarn" | "bun"),
            "Unsupported packageManager"
        );
        return Ok(name);
    }
    let mut detected = std::collections::BTreeSet::new();
    for (file, manager) in [
        ("package-lock.json", "npm"),
        ("npm-shrinkwrap.json", "npm"),
        ("pnpm-lock.yaml", "pnpm"),
        ("yarn.lock", "yarn"),
        ("bun.lock", "bun"),
        ("bun.lockb", "bun"),
    ] {
        if dir.join(file).is_file() {
            detected.insert(manager);
        }
    }
    ensure!(
        detected.len() <= 1,
        "Conflicting lockfiles. Specify packageManager in package.json"
    );
    Ok(detected.into_iter().next().unwrap_or("npm"))
}

fn init(dir: &Path, write: bool) -> Result<Value> {
    use std::io::Write;
    let mut manifest = json!({});
    let mut panels = Vec::new();
    let package = dir.join("package.json");
    if package.try_exists()? {
        let info = fs::symlink_metadata(&package)?;
        ensure!(
            info.is_file() && info.len() <= 1024 * 1024,
            "Expected a regular package.json up to 1 MiB"
        );
        let package: Value =
            serde_json::from_slice(&fs::read(package)?).context("Read package.json")?;
        let manager = package_manager(dir, &package)?;
        let mut actions = Vec::new();
        for name in [
            "dev",
            "start",
            "build",
            "test",
            "lint",
            "typecheck",
            "check",
        ] {
            if package["scripts"][name]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty())
            {
                manifest[name] = json!({"description":format!("Run the {name} package script."),"argv":[manager,"run",name]});
                actions.push(name);
            }
        }
        if !actions.is_empty() {
            panels.push(json!({"title":"Package scripts","actions":actions}));
        }
    }
    if dir.join("Cargo.toml").is_file() {
        manifest["cargo-check"] =
            json!({"description":"Check Rust code.","argv":["cargo","check"]});
        manifest["cargo-test"] = json!({"description":"Run Rust tests.","argv":["cargo","test"]});
        panels.push(json!({"title":"Rust","actions":["cargo-check","cargo-test"]}));
    }
    if !panels.is_empty() {
        manifest["$panels"] = json!(panels);
    }
    manifest["$layouts"] = if manifest.get("dev").is_some() {
        json!({"dev":[{"place":"tab","action":"dev"},{"place":"right","shell":"work"}]})
    } else {
        json!({"dev":[{"place":"tab","shell":"work"}]})
    };
    let bytes = serde_json::to_vec_pretty(&manifest)?;
    parse_manifest(dir, &bytes)?;
    if write {
        let mut out = fs::File::create_new(dir.join(FILE))
            .context("Create uth.workspace.json without overwriting")?;
        out.write_all(&bytes)?;
        out.write_all(b"\n")?;
    }
    Ok(manifest)
}

pub fn handle(action: Action, home: &Path) -> Result<Value> {
    let cwd = resolved(&env::current_dir()?)?;
    if let Action::Init { write } = action {
        return init(&cwd, write);
    }
    if let Action::Plan {
        layout,
        stdin: true,
        persistent,
    } = &action
    {
        use std::io::Read;
        let mut bytes = Vec::new();
        std::io::stdin()
            .take(MAX_MANIFEST as u64 + 1)
            .read_to_end(&mut bytes)?;
        return plan(&cwd, parse_manifest(&cwd, &bytes)?, layout, *persistent);
    }
    let dir = cwd
        .ancestors()
        .find(|p| p.join(FILE).is_symlink() || p.join(FILE).exists() || p.join(".git").exists())
        .context("No project root. Add uth.workspace.json or enter a Git checkout")?;
    if let Action::Plan {
        layout, persistent, ..
    } = action
    {
        return plan(dir, manifest(dir)?, &layout, persistent);
    }
    if let Action::Verify { name, layout, wait } = action {
        let project = manifest(dir)?;
        return crate::runtime()?.block_on(readiness::verify(
            &project,
            name.as_deref(),
            layout.as_deref(),
            wait.unwrap_or_default(),
        ));
    }
    if let Action::Snapshot { save } = action {
        return snapshot(home, &namespace(dir), save.as_deref());
    }
    if let Action::View { name } = action {
        return Ok(serde_json::to_value(views::read(
            dir,
            &manifest(dir)?,
            &name,
        )?)?);
    }
    if let Action::Confirm { name, view, row } = action {
        let (_, task) = views::task(dir, &name, view.as_deref(), row.as_deref())
            .map_err(|_| anyhow::anyhow!("Cannot resolve action for confirmation"))?;
        let argv = task.confirm.context("Action has no confirmation command")?;
        return views::report(&directory(dir, task.cwd.as_deref())?, &argv);
    }
    if let Action::Note { name, view, row, note } = action {
        return views::report(dir, &views::note(dir, &name, &view, &row, &note)?);
    }
    if let Action::Record { entry } = &action {
        serde_json::from_str::<serde_json::Map<String, Value>>(entry)
            .context("Expected one JSON object")?;
        let argv = manifest(dir)?
            .app
            .map(|app| app.activity)
            .unwrap_or_default();
        ensure!(!argv.is_empty(), "The project has no activity command");
        let done = program(&argv[0])
            .current_dir(dir)
            .args(&argv[1..])
            .arg(entry)
            .stdin(std::process::Stdio::null())
            .output()?;
        ensure!(done.status.success(), "The activity command failed");
        return Ok(json!({"recorded":true}));
    }
    if matches!(action, Action::List) {
        let project = manifest(dir)?;
        let mut result = json!({"root":dir,"actions":project.actions,"layouts":project.layouts,"panels":project.panels,"views":project.views,"viewOrder":project.views.keys().collect::<Vec<_>>()});
        if let Some(app) = project.app {
            result["app"] = serde_json::to_value(app)?;
        }
        return Ok(result);
    }
    if let Action::Desktop {
        native,
        persistent,
        restore,
        layout,
        session,
        url,
    } = action
    {
        ensure!(
            session.as_deref().is_none_or(valid),
            "Invalid terminal name"
        );
        if let Some(name) = &layout {
            ensure!(
                manifest(dir)?.layouts.contains_key(name),
                "Unknown workspace layout: {name}"
            );
        }
        let saved = if restore {
            snapshot(home, &namespace(dir), None)?.to_string()
        } else {
            String::new()
        };
        let home = std::path::absolute(home)?;
        let exe = env::current_exe()?;
        if native {
            let persistent = persistent || session.is_some();
            ensure!(
                !cfg!(windows) || !persistent,
                "Native Windows terminals are window-local"
            );
            if persistent {
                ensure!(
                    Command::new("tmux")
                        .arg("-V")
                        .output()
                        .is_ok_and(|out| out.status.success()),
                    "Persistent sessions require tmux"
                );
            }
            let binary = exe.with_file_name(format!("uth-native{}", env::consts::EXE_SUFFIX));
            let mut child = Command::new(binary);
            // Closing the launching terminal must not send its hangup to the workspace.
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                child.process_group(0);
            }
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                use windows_sys::Win32::System::Threading::{
                    CREATE_NEW_PROCESS_GROUP, CREATE_NO_WINDOW,
                };
                child.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW);
            }
            child
                .current_dir(dir)
                .env("UTH_WORKSPACE_CLI", &exe)
                .env("UTH_HOME", &home)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
            child
                .arg(url.unwrap_or_default())
                .arg(layout.as_deref().unwrap_or_default())
                .arg(&saved)
                .arg(session.as_deref().unwrap_or_default())
                .arg(if persistent { "tmux" } else { "direct" });
            let pid = child
                .spawn()
                .context("Install uth-native beside uth (see README)")?
                .id();
            return Ok(json!({"requested":dir,"pid":pid}));
        }
        #[cfg(any(windows, target_os = "macos"))]
        {
            #[cfg(windows)]
            let app = exe.with_file_name("uth-desktop").join("uth-workspace.exe");
            #[cfg(target_os = "macos")]
            let app = exe.canonicalize()?.with_file_name("uth-desktop");
            #[cfg(target_os = "macos")]
            let bundled = app.ends_with("Contents/MacOS/uth-desktop");
            #[cfg(windows)]
            let bundled = true;
            if bundled && app.is_file() {
                use std::process::Stdio;
                let mut child = Command::new(app);
                #[cfg(target_os = "macos")]
                {
                    use std::os::unix::process::CommandExt;
                    ensure!(
                        env::var_os("UTH_DIRECT_PTY").is_some_and(|mode| mode == "1")
                            || Command::new("tmux")
                                .arg("-V")
                                .output()
                                .is_ok_and(|o| o.status.success()),
                        "UTH Workspace needs tmux for persistent terminals. Install it with brew install tmux or set UTH_DIRECT_PTY=1 for window-local terminals."
                    );
                    child.process_group(0);
                }
                let pid = child
                    .env("UTH_WORKSPACE_CLI", &exe)
                    .env("UTH_HOME", &home)
                    .arg(dir)
                    .arg(session.as_deref().unwrap_or_default())
                    .arg(url.unwrap_or_default())
                    .arg(layout.as_deref().unwrap_or_default())
                    .arg(&saved)
                    .stdin(std::process::Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()?
                    .id();
                return Ok(json!({"requested":dir,"session":session,"pid":pid}));
            }
        }
        #[cfg(windows)]
        let mut launcher = {
            let mut cmd = Command::new("node.exe");
            cmd.arg(exe.with_file_name("uth-desktop").join("launch.cjs"));
            cmd
        };
        #[cfg(not(windows))]
        let mut launcher = Command::new(exe.with_file_name("uth-desktop"));
        let launched = launcher
            .env("UTH_WORKSPACE_CLI", &exe)
            .env("UTH_HOME", &home)
            .arg(dir)
            .arg(session.as_deref().unwrap_or_default())
            .arg(url.unwrap_or_default())
            .arg(layout.as_deref().unwrap_or_default())
            .arg(&saved)
            .status()
            .context("Install uth-desktop beside uth (see README)")?;
        ensure!(launched.success(), "Desktop launcher failed");
        return Ok(json!({"requested":dir,"session":session}));
    }
    if let Action::Run {
        name,
        args,
        view,
        row,
        inputs,
    } = action
    {
        let (_, mut task) = views::task(dir, &name, view.as_deref(), row.as_deref())?;
        inputs::fill(&task.inputs, &mut task.argv, &inputs)?;
        let mut cmd = program(&task.argv[0]);
        cmd.current_dir(directory(dir, task.cwd.as_deref())?)
            .args(&task.argv[1..])
            .args(args);
        return foreground(cmd);
    }

    let name = match &action {
        Action::Open { name, .. }
        | Action::Read { name }
        | Action::Stop { name }
        | Action::Attach { name } => name,
        Action::Status => return Ok(json!({"root":dir,"terminals":session_names(dir)?})),
        _ => unreachable!(),
    };
    ensure!(valid(name), "Invalid terminal name");
    let mut tmux = terminal_command(dir);
    let target = format!("={name}");
    let mut session = name.to_owned();
    match &action {
        Action::Open {
            args,
            hold,
            shell,
            cwd,
            title,
            view,
            row,
            inputs,
            ..
        } => {
            tmux.args(["new-session", "-d", "-s"]);
            if *shell || name == "shell" {
                ensure!(view.is_none(), "Shell cannot target a view");
                tmux.arg(name);
                ensure!(
                    args.is_empty() && inputs.is_empty(),
                    "Shell takes no arguments"
                );
                tmux.current_dir(directory(dir, cwd.as_deref())?);
            } else {
                let (target_name, mut task) =
                    views::task(dir, name, view.as_deref(), row.as_deref())?;
                inputs::fill(&task.inputs, &mut task.argv, inputs)?;
                session = match title {
                    Some(title) => {
                        ensure!(task.many, "{name} runs once");
                        ensure!(
                            valid(title) && !manifest(dir)?.actions.contains_key(title),
                            "Invalid terminal name"
                        );
                        title.clone()
                    }
                    None => target_name,
                };
                tmux.arg(&session);
                tmux.current_dir(directory(dir, task.cwd.as_deref())?);
                // tmux interprets a lone command as shell text and a trailing semicolon as a command separator.
                ensure!(
                    task.argv.iter().chain(args).all(|s| !s.ends_with(';')),
                    "Terminal arguments cannot end in a semicolon"
                );
                let script = if *hold {
                    r#""$@"; code=$?; printf '\nExit %s · Press Enter to close\n' "$code"; read -r _; exit "$code""#
                } else {
                    r#"exec "$@""#
                };
                tmux.args(["--", "/bin/sh", "-c", script, "workspace"])
                    .args(task.argv)
                    .args(args);
            }
        }
        Action::Attach { .. } => {
            tmux.args(["attach-session", "-t", &target]);
            return foreground(tmux);
        }
        Action::Read { .. } => {
            tmux.args(["capture-pane", "-p", "-t", &format!("{target}:")]);
        }
        Action::Stop { .. } => {
            tmux.args(["kill-session", "-t", &target]);
        }
        _ => unreachable!(),
    }
    let out = tmux.output().context("Terminal sessions require tmux")?;
    ensure!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr).trim()
    );
    Ok(match action {
        Action::Read { .. } => {
            json!({"name":name,"screen":String::from_utf8_lossy(&out.stdout).trim_end()})
        }
        Action::Open { .. } => json!({"started":session,"root":dir}),
        _ => json!({"stopped":name}),
    })
}
