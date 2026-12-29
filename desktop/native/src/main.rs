mod pty;
mod view;
use anyhow::{Result, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use rfd::{MessageButtons, MessageDialog, MessageDialogResult};
use serde_json::{Value, json};
use std::{collections::BTreeMap, env, path::PathBuf, process::Command};
use tao::{
    event::{Event as Ui, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Window, WindowBuilder},
};

enum Event {
    Request(Value),
    Ready(u64),
    Exit(u64, u32),
    Navigation,
    Reply(Value),
}
type Proxy = EventLoopProxy<Event>;
struct Workspace {
    cli: PathBuf,
    shell: wry::WebView,
    preview: view::Preview,
    panes: BTreeMap<u64, pty::Pane>,
    next: u64,
    proxy: Proxy,
    initial: Value,
    persistent: bool,
}
fn confirm(win: &Window) -> bool {
    MessageDialog::new()
        .set_parent(win)
        .set_title("Close terminal?")
        .set_description("Closing ends the running process. Unsaved work may be lost.")
        .set_buttons(MessageButtons::OkCancel)
        .show()
        == MessageDialogResult::Ok
}
impl Workspace {
    fn emit(&self, msg: Value) {
        let _ = self
            .shell
            .evaluate_script(&format!("window.deliver({msg})"));
    }
    fn flush(&mut self, id: u64) {
        let Some(p) = self.panes.get_mut(&id) else {
            return;
        };
        if p.waiting {
            return;
        }
        let bytes: Vec<u8> = p.output.try_iter().take(16).flatten().collect();
        if !bytes.is_empty() {
            p.waiting = true;
            self.emit(json!({"type":"data","id":id,"text":STANDARD.encode(bytes)}));
        } else if let Some(code) = p.exit {
            self.panes.remove(&id);
            self.emit(json!({"type":"detached","id":id,"exitCode":code}));
        }
    }
    fn request(&mut self, win: &Window, m: &Value) -> Result<Value> {
        let a = &m["args"];
        let id = a[0].as_u64().unwrap_or_default();
        match m["op"].as_str().unwrap_or_default() {
            "select" => {
                let (name, mode, cols, rows): (String, String, u16, u16) =
                    serde_json::from_value(a.clone())?;
                ensure!(
                    if self.persistent {
                        mode == "attach"
                    } else {
                        matches!(mode.as_str(), "shell" | "open")
                    },
                    "Invalid terminal mode"
                );
                self.next += 1;
                let id = self.next;
                let pane = pty::Pane::start(
                    id,
                    name.clone(),
                    &mode,
                    &self.cli,
                    pty::size(cols, rows)?,
                    self.proxy.clone(),
                )?;
                self.panes.insert(id, pane);
                self.emit(json!({"type":"attached","id":id,"name":name}));
            }
            "input" => {
                if let Some(p) = self.panes.get(&id) {
                    p.input
                        .try_send(a[1].as_str().unwrap_or_default().into())
                        .map_err(|_| anyhow::anyhow!("Terminal input busy"))?;
                }
            }
            "fit" => {
                if let Some(p) = self.panes.get(&id) {
                    let (_, c, r): (u64, u16, u16) = serde_json::from_value(a.clone())?;
                    p.master.resize(pty::size(c, r)?)?;
                    self.emit(json!({"type":"size","id":id,"cols":c,"rows":r}));
                }
            }
            "ack" => {
                if let Some(p) = self.panes.get_mut(&id) {
                    p.waiting = false;
                    self.flush(id)
                }
            }
            "remove" => {
                if !self.persistent && self.panes.contains_key(&id) && !confirm(win) {
                    return Ok(json!(false));
                }
                self.panes.remove(&id);
                return Ok(json!(true));
            }
            "layout" => self.preview.layout(&a[0])?,
            "browser" => self.preview.act(win, self.proxy.clone(), a)?,
            _ => bail!("Unknown request"),
        }
        Ok(Value::Null)
    }
    fn workspace_command(&self) -> Command {
        let mut cmd = Command::new(&self.cli);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.args(["--json", "workspace"]);
        cmd
    }
    fn list(&mut self, key: Value) {
        let mut cmd = self.workspace_command();
        let proxy = self.proxy.clone();
        let mut status = self.persistent.then(|| self.workspace_command());
        let initial = std::mem::replace(&mut self.initial, json!({}));
        std::thread::spawn(move || {
            let manifest = cmd
                .arg("list")
                .output()
                .ok()
                .filter(|o| o.status.success())
                .and_then(|o| serde_json::from_slice::<Value>(&o.stdout).ok())
                .unwrap_or(json!({"actions":{},"layouts":{},"panels":[]}));
            let terminals = if let Some(cmd) = &mut status {
                let names = cmd
                    .arg("status")
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
                    .and_then(|o| serde_json::from_slice::<Value>(&o.stdout).ok())
                    .and_then(|v| v["terminals"].as_array().cloned());
                let Some(names) = names else {
                    let _ = proxy.send_event(Event::Reply(
                        json!({"key":key,"error":"Cannot list tmux sessions"}),
                    ));
                    return;
                };
                names
            } else {
                vec![]
            };
            let root = env::current_dir().unwrap_or_default();
            let project = root.file_name().unwrap_or_default().to_string_lossy();
            let result = json!({
                "direct": status.is_none(), "terminals": terminals, "project": project, "root": root,
                "actions": manifest["actions"], "panels":manifest["panels"], "layouts":manifest["layouts"], "initial": initial
            });
            let _ = proxy.send_event(Event::Reply(json!({"key": key, "result": result})));
        });
    }
}
fn main() -> Result<()> {
    let cli = PathBuf::from(env::var_os("UTH_WORKSPACE_CLI").unwrap_or_else(|| "uth".into()));
    let events = EventLoopBuilder::<Event>::with_user_event().build();
    let proxy = events.create_proxy();
    let win = WindowBuilder::new()
        .with_title("UTH Workspace")
        .with_inner_size(tao::dpi::LogicalSize::new(1480., 930.))
        .with_min_inner_size(tao::dpi::LogicalSize::new(900., 540.))
        .build(&events)?;
    let shell = view::shell(&win, proxy.clone())?;
    let mut app = Workspace {
        cli,
        shell,
        proxy,
        preview: Default::default(),
        panes: BTreeMap::new(),
        next: 0,
        persistent: env::args().nth(5).as_deref() == Some("tmux"),
        initial: json!({"session":env::args().nth(4).filter(|s|!s.is_empty()),"url":env::args().nth(1),"layout":env::args().nth(2),"saved":env::args().nth(3).filter(|s|!s.is_empty()).map(|s|serde_json::from_str::<Value>(&s)).transpose()?}),
    };
    events.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Ui::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                if app.persistent || app.panes.is_empty() || confirm(&win) {
                    app.panes.clear();
                    *flow = ControlFlow::Exit;
                }
            }
            Ui::WindowEvent {
                event: WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. },
                ..
            } => {
                let _ = app.shell.set_bounds(view::full(&win));
            }
            Ui::UserEvent(Event::Request(m)) => {
                #[cfg(feature = "smoke")]
                if m["op"] == "smoke" {
                    println!("{}", m["args"]);
                    if m["args"][0] == "done" {
                        app.panes.clear();
                        *flow = ControlFlow::Exit;
                    }
                    return;
                }
                let key = &m["key"];
                let verify = m["op"] == "verify";
                let session_op = app.persistent && (m["op"] == "open" || m["op"] == "stop");
                if verify || m["op"] == "save" || session_op || m["op"] == "project" {
                    let mut cmd = app.workspace_command();
                    let proxy = app.proxy.clone();
                    let key = key.clone();
                    if m["op"]=="project" {
                        let Some(dir) = rfd::FileDialog::new().set_parent(&win).set_title("Open trusted project").pick_folder() else {
                            app.emit(json!({"key":key,"result":false}));
                            return;
                        };
                        cmd.current_dir(dir).args(["desktop","--native"]);
                        if app.persistent {cmd.arg("--persistent");}
                    } else if session_op {
                        let name = m["args"][0].as_str().unwrap_or_default();
                        if m["op"] == "stop" {
                            if MessageDialog::new().set_parent(&win).set_title("Stop tmux session?")
                                .set_description(format!("Stop {name} for all attached windows? Unsaved work may be lost."))
                                .set_buttons(MessageButtons::OkCancel).show()!=MessageDialogResult::Ok {
                                app.emit(json!({"key":key,"result":false}));
                                return;
                            }
                            cmd.args(["stop","--",name]);
                        } else {
                            let flag = if m["args"][1]=="shell" {"--shell"} else {"--hold"};
                            cmd.args(["open",flag,name]);
                        }
                    } else if verify {
                        let flag = if m["args"][1] == true {"--layout"} else {"--"};
                        cmd.args(["verify",flag,m["args"][0].as_str().unwrap_or_default()]);
                    } else {
                        cmd.args(["snapshot", "--save", &m["args"][0].to_string()]);
                    }
                    std::thread::spawn(move || {
                        let response = match cmd.output() {
                            Ok(o) if verify => match serde_json::from_slice::<Value>(&o.stdout) {
                                Ok(result) if result["ready"].is_boolean() => json!({"key":key,"result":result}),
                                _ => json!({"key":key,"error":"Could not check service. Refresh the project actions."}),
                            },
                            Ok(o) if o.status.success() => json!({"key":key,"result":true}),
                            Ok(o) => json!({"key":key,"error":String::from_utf8_lossy(&o.stderr)}),
                            Err(e) => json!({"key":key,"error":e.to_string()}),
                        };
                        let _ = proxy.send_event(Event::Reply(response));
                    });
                    return;
                }
                if m["op"] == "list" {
                    app.list(key.clone());
                    return;
                }
                match app.request(&win, &m) {
                    Ok(result) if !key.is_null() => app.emit(json!({"key":key,"result":result})),
                    Err(e) => {
                        let error = e.to_string();
                        app.emit(json!({"key":key,"error":error,"type":"error","text":error}));
                    }
                    _ => {}
                }
            }
            Ui::UserEvent(Event::Reply(mut m)) => {
                let names = app.panes.values().map(|p| &p.name).collect::<Vec<_>>();
                if !app.persistent && m["result"]["actions"].is_object() {
                    m["result"]["terminals"] = json!(names);
                }
                app.emit(m);
            }
            Ui::UserEvent(Event::Navigation) => {
                if let Some(page) = &app.preview.page {
                    app.emit(json!({
                        "type":"navigation",
                        "url":page.url().unwrap_or_default(),
                        "back":page.can_go_back().unwrap_or_default(),
                        "forward":page.can_go_forward().unwrap_or_default()
                    }));
                }
            }
            Ui::UserEvent(Event::Ready(id)) => app.flush(id),
            Ui::UserEvent(Event::Exit(id, code)) => {
                if let Some(p) = app.panes.get_mut(&id) {
                    p.exit = Some(code);
                    app.flush(id);
                }
            }
            _ => {}
        }
    });
}
