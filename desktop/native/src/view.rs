use crate::{Event, Proxy};
use anyhow::{Result, bail, ensure};
use serde_json::{Value, json};
use tao::window::Window;
use url::Url;
use wry::{
    NewWindowResponse, PermissionResponse, Rect, WebView, WebViewBuilder,
    dpi::{LogicalPosition, LogicalSize},
};
fn rect(x: i32, y: i32, width: u32, height: u32) -> Rect {
    Rect {
        position: LogicalPosition::new(x, y).into(),
        size: LogicalSize::new(width, height).into(),
    }
}
pub fn full(win: &Window) -> Rect {
    let size = win.inner_size().to_logical::<u32>(win.scale_factor());
    rect(0, 0, size.width, size.height)
}

fn asset(path: &str) -> Option<(&'static str, &'static str)> {
    Some(match path {
        "/index.html" => ("text/html", include_str!("../../index.html")),
        "/style.css" => ("text/css", include_str!("../../style.css")),
        "/renderer.js" => ("text/javascript", include_str!("../../renderer.js")),
        "/panes.js" => ("text/javascript", include_str!("../../panes.js")),
        "/term.js" => ("text/javascript", include_str!("../../term.js")),
        "/ask.js" => ("text/javascript", include_str!("../../ask.js")),
        "/host/screen.js" => ("text/javascript", include_str!("../../host/screen.js")),
        "/node_modules/@xterm/xterm/css/xterm.css" => (
            "text/css",
            include_str!("../../node_modules/@xterm/xterm/css/xterm.css"),
        ),
        "/node_modules/@xterm/xterm/lib/xterm.mjs" => (
            "text/javascript",
            include_str!("../../node_modules/@xterm/xterm/lib/xterm.mjs"),
        ),
        "/node_modules/@xterm/addon-fit/lib/addon-fit.mjs" => (
            "text/javascript",
            include_str!("../../node_modules/@xterm/addon-fit/lib/addon-fit.mjs"),
        ),
        "/node_modules/@xterm/addon-unicode11/lib/addon-unicode11.mjs" => (
            "text/javascript",
            include_str!("../../node_modules/@xterm/addon-unicode11/lib/addon-unicode11.mjs"),
        ),
        "/node_modules/@xterm/addon-web-links/lib/addon-web-links.mjs" => (
            "text/javascript",
            include_str!("../../node_modules/@xterm/addon-web-links/lib/addon-web-links.mjs"),
        ),
        "/node_modules/@xterm/addon-webgl/lib/addon-webgl.mjs" => (
            "text/javascript",
            include_str!("../../node_modules/@xterm/addon-webgl/lib/addon-webgl.mjs"),
        ),
        _ => return None,
    })
}
fn trusted(s: &str) -> bool {
    s == "uth://localhost/index.html" || (cfg!(windows) && s == "http://uth.localhost/index.html")
}
pub fn shell(win: &Window, proxy: Proxy) -> Result<WebView> {
    let builder = WebViewBuilder::new()
        .with_bounds(full(win))
        .with_custom_protocol("uth".into(), |_, request| {
            let (mime, data) = asset(request.uri().path()).unwrap_or(("text/plain", ""));
            wry::http::Response::builder()
                .status(if data.is_empty() { 404 } else { 200 })
                .header("Content-Type", format!("{mime}; charset=utf-8"))
                .body(std::borrow::Cow::Borrowed(data.as_bytes()))
                .unwrap()
        })
        .with_url("uth://localhost/index.html")
        .with_navigation_handler(|url| trusted(&url))
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
        .with_initialization_script(include_str!("../bridge.js"))
        .with_ipc_handler(move |req| {
            if trusted(&req.uri().to_string())
                && let Ok(m) = serde_json::from_str(req.body())
            {
                let _ = proxy.send_event(Event::Request(m));
            }
        });
    #[cfg(feature = "smoke")]
    let builder = if std::env::var_os("UTH_NATIVE_SMOKE").is_some() {
        builder.with_initialization_script(include_str!("../smoke.js"))
    } else {
        builder
    };
    Ok(builder.build_as_child(win)?)
}
fn allowed(s: &str) -> bool {
    let Ok(u) = Url::parse(s) else { return false };
    u.username().is_empty()
        && u.password().is_none()
        && (u.scheme() == "https"
            || (u.scheme() == "http"
                && matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))))
}

#[derive(Default)]
pub struct Preview {
    pub page: Option<WebView>,
    bounds: Option<Rect>,
}
impl Preview {
    pub fn layout(&mut self, r: &Value) -> Result<()> {
        let (x, y, w, h): (i32, i32, u32, u32) =
            serde_json::from_value(json!([r["x"], r["y"], r["width"], r["height"]]))?;
        self.bounds = (w > 0 && h > 0 && x >= 300 && y >= 48).then(|| rect(x, y, w, h));
        if let Some(page) = &self.page {
            if let Some(bounds) = self.bounds {
                page.set_bounds(bounds)?;
            }
            page.set_visible(self.bounds.is_some())?;
        }
        Ok(())
    }
    pub fn act(&mut self, win: &Window, proxy: Proxy, args: &Value) -> Result<()> {
        match args[0].as_str().unwrap_or_default() {
            "close" => {
                self.page.take();
            }
            "go" => {
                let url = args[1].as_str().unwrap_or_default();
                ensure!(allowed(url), "Use HTTPS or local HTTP");
                if let Some(page) = &self.page {
                    page.load_url(url)?;
                } else {
                    self.page = Some(
                        WebViewBuilder::new()
                            .with_incognito(true)
                            .with_visible(self.bounds.is_some())
                            .with_bounds(self.bounds.unwrap_or_else(|| rect(0, 0, 1, 1)))
                            .with_navigation_handler(|u| allowed(&u))
                            .with_permission_handler(|_| PermissionResponse::Deny)
                            .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
                            .with_download_started_handler(|_, _| false)
                            .with_on_page_load_handler(move |_, _| {
                                let _ = proxy.send_event(Event::Navigation);
                            })
                            .with_url(url)
                            .build_as_child(win)?,
                    );
                }
            }
            action => {
                if let Some(page) = &self.page {
                    match action {
                        "reload" => page.reload()?,
                        "forward" => page.go_forward()?,
                        "back" => page.go_back()?,
                        _ => bail!("Unknown navigation"),
                    }
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preview_below_toolbar() {
        let mut preview = Preview::default();
        for (y, height, visible) in [(48, 500, true), (47, 500, false), (48, 0, false)] {
            preview
                .layout(&json!({"x":550,"y":y,"width":350,"height":height}))
                .unwrap();
            assert_eq!(preview.bounds.is_some(), visible);
        }
    }
    #[test]
    fn separate_origins() {
        for s in [
            "file:///tmp/test",
            "uth://localhost/index.html",
            "https://user@example.org",
            "http://localhost.example.org/",
            "javascript:void(0)",
        ] {
            assert!(!allowed(s));
        }
        for s in [
            "https://example.org",
            "http://[::1]:8000",
            "http://localhost:9000",
        ] {
            assert!(allowed(s) && !trusted(s));
        }
        assert!(asset("/../Cargo.toml").is_none());
    }
}
