mod assets;
mod backend;
mod protocol;

use serde_json::{json, Value};
use std::{collections::HashMap, process::Command, sync::atomic::Ordering};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::unix::WindowExtUnix,
    window::WindowBuilder,
};
use wry::{WebViewBuilder, WebViewBuilderExtUnix};

#[derive(Debug)]
enum HostEvent {
    Invoke(String),
    Message(Value),
    Drop(Vec<std::path::PathBuf>, (i32, i32)),
    BackendStopped,
}

fn external(payload: &Value) -> Result<Value, String> {
    let url = payload
        .as_str()
        .and_then(|s| url::Url::parse(s).ok())
        .filter(|u| {
            matches!(u.scheme(), "https" | "http")
                && u.host().is_some()
                && u.username().is_empty()
                && u.password().is_none()
        })
        .ok_or("Invalid browser URL")?;
    open(url.as_str())
}

fn open(target: &str) -> Result<Value, String> {
    opener_result(Command::new("/usr/bin/xdg-open").arg(target).status())
}

fn opener_result(status: std::io::Result<std::process::ExitStatus>) -> Result<Value, String> {
    match status {
        Ok(status) if status.success() => Ok(json!(true)),
        Ok(status) => Err(format!("xdg-open failed ({status}). Check the default desktop application.")),
        Err(error) => Err(format!("Cannot run xdg-open: {error}")),
    }
}

fn selected(path: Option<std::path::PathBuf>) -> Value {
    path.map(|p| json!({"path":p,"name":p.file_name().map(|s|s.to_string_lossy()),
        "ext":p.extension().map(|s|format!(".{}",s.to_string_lossy().to_lowercase())).unwrap_or_default()}))
        .unwrap_or(Value::Null)
}

pub fn launch() {
    if let Err(error) = run() {
        eprintln!("Launcher startup failed: {error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let smoke = std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--smoke-test"));
    let root = backend::project_root()?;
    let events = EventLoopBuilder::<HostEvent>::with_user_event().build();
    let window = WindowBuilder::new()
        .with_title("UNIQUE Launcher")
        .with_decorations(false)
        .with_min_inner_size(LogicalSize::new(1024., 650.))
        .with_inner_size(LogicalSize::new(1250., 780.))
        .build(&events)
        .map_err(|e| e.to_string())?;
    let mut backend = Some(backend::Backend::start(&root, events.create_proxy())?);
    let ipc = events.create_proxy();
    let drops = events.create_proxy();
    let desktop = events.create_proxy();
    let mut builder = WebViewBuilder::new()
        .with_custom_protocol("unique".into(),move |_,req| {
            if req.uri().authority().map(|a|a.as_str()) != Some("localhost") {
                return wry::http::Response::builder().status(403).body(std::borrow::Cow::Owned(Vec::new())).unwrap();
            }
            let mut response=assets::respond(&root,req);
            response.headers_mut().insert("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' data: blob: http://127.0.0.1:*; connect-src 'self' https: http://127.0.0.1:*; object-src 'none'; frame-src 'none'; base-uri 'none'".parse().unwrap());
            response
        })
        .with_navigation_handler(|url|assets::is_renderer_url(&url))
        .with_new_window_req_handler(|_,_|wry::NewWindowResponse::Deny)
        .with_initialization_script("window.__UNIQUE_RUST__=true;window.__UNIQUE_LINUX__=true;")
        .with_ipc_handler(move |r| {
            if assets::is_renderer_url(&r.uri().to_string()) {
                let _=ipc.send_event(HostEvent::Invoke(r.body().clone()));
            }
        })
        .with_drag_drop_handler(move |event| {
            if let wry::DragDropEvent::Drop{paths,position}=event {
                let _=drops.send_event(HostEvent::Drop(paths,position));
            }
            true
        });
    if smoke && std::env::var_os("UNIQUE_SMOKE_GUEST").is_some() {
        builder = builder.with_initialization_script("window.__UNIQUE_GUEST_TEST__=true;");
    }
    if smoke && std::env::var_os("UNIQUE_KEYBOARD_TEST").is_some() {
        builder = builder.with_initialization_script("window.__KEYBOARD_TEST__=true;");
    }
    if smoke {
        builder = builder.with_initialization_script(
            r#"
        addEventListener('DOMContentLoaded',async()=>{
          const button=document.querySelector('#guest-button');
          const settings=await window.api.getSettings({});
          const post=channel=>window.ipc.postMessage(JSON.stringify({channel,id:0}));
          if(typeof settings.language!=='string' || !button) return;
          if(window.__UNIQUE_GUEST_TEST__) {
            if((await window.api.getCurrentSession())?.success) return;
            const nick=document.getElementById('guest-nick');
            if(window.__KEYBOARD_TEST__){
              nick.focus();
              post('linux-keyboard-ready');
            } else {
              nick.value='LinuxWebKit';
              button.click();
            }
            for(let n=0;n<400;n++){
              await new Promise(resolve=>setTimeout(resolve,100));
              if(document.querySelector('#account-switch option[data-nickname="LinuxWebKit"]')
                  && !document.getElementById('launcher-screen').classList.contains('hidden')
                  && !button.disabled && !document.getElementById('guest-message').textContent.trim()){
                post('linux-smoke-ok');return;
              }
            }
            post('linux-smoke-failed');return;
          }
          post('linux-smoke-ok');
        },{once:true});"#,
        );
    }
    let view = builder
        .with_url(assets::RENDERER_URL)
        .build_gtk(window.default_vbox().ok_or("Missing GTK container")?)
        .map_err(|e| e.to_string())?;
    let mut pending = HashMap::<u64, String>::new();
    let mut dropped = Vec::new();
    let mut game = false;
    let mut verified = false;
    events.run(move |event,_,flow| {
        *flow=ControlFlow::Wait;
        let dispatch=|m:Value| { let _=view.evaluate_script(&format!("window.__uniqueDispatch?.({m})")); };
        let busy=game || pending.values().any(|s|s=="launch-minecraft")
            || backend.as_ref().is_some_and(|b|b.migrating.load(Ordering::Acquire));
        let action=|a:&str,flow:&mut ControlFlow|match a {
            "minimize"=>window.set_minimized(true),
            "maximize"=>window.set_maximized(!window.is_maximized()),
            "show"=>{window.set_visible(true);window.set_minimized(false);},
            "hide"=>window.set_minimized(true),
            "close" if busy=>window.set_minimized(true),
            "close"=>*flow=ControlFlow::Exit,
            _=>(),
        };
        match event {
            Event::WindowEvent{event:WindowEvent::CloseRequested,..}=>action("close",flow),
            Event::WindowEvent{event:WindowEvent::Resized(_),..}=>dispatch(protocol::event("window-maximized-state",json!(window.is_maximized()))),
            Event::UserEvent(HostEvent::Drop(paths,(x,y)))=>{ dropped.clear(); if paths.len()>100 {dispatch(protocol::event("native-drop-error",json!("Drop up to 100 files at a time.")));return;} dropped=paths; let scale=window.scale_factor(); dispatch(protocol::event("native-file-drop",json!({"names":dropped.iter().map(|p|p.file_name().unwrap_or_default().to_string_lossy()).collect::<Vec<_>>(),"x":x as f64/scale,"y":y as f64/scale}))); },
            Event::UserEvent(HostEvent::BackendStopped)=>{
                backend.take();
                pending.clear();
                game=false;
                dispatch(protocol::event("backend-stopped",Value::Null));
                if smoke { std::process::exit(2); }
            }
            Event::UserEvent(HostEvent::Message(m))=>{
                if m["type"]=="invoke-result" {
                    let Some(id)=m["id"].as_u64() else{return};
                    let Some(channel)=pending.remove(&id) else{return};
                    if channel=="get-settings" && m["ok"]==true && m["result"]["language"].is_string(){verified=true;}
                }
                if m["type"]=="event" {
                    match m["channel"].as_str(){
                        Some("window-control")=>action(m["data"].as_str().unwrap_or_default(),flow),
                        Some("launch-started")=>game=true,
                        Some("launch-closed")=>game=false,
                        _=>()
                    }
                }
                dispatch(m);
            }
            Event::UserEvent(HostEvent::Invoke(body))=>{
                let Ok(protocol::Invoke{id,channel,payload})=serde_json::from_str(&body) else{return};
                let result=match channel.as_str(){
                    "linux-keyboard-ready" if smoke=>{
                        println!("Ready for Wayland keyboard");
                        return;
                    }
                    "linux-smoke-failed" if smoke=>{
                        eprintln!("Guest form failed to enter dashboard");
                        backend.take();
                        std::process::exit(3);
                    }
                    "linux-smoke-ok" if smoke && verified && backend.as_ref().is_some_and(|b|b.ready.load(Ordering::Acquire))=>{
                        println!("PASS WebKitGTK renderer -> Rust -> Node -> renderer");
                        *flow=ControlFlow::Exit;
                        return;
                    }
                    "window-control"=>{ action(payload.as_str().unwrap_or_default(),flow);Ok(json!(true)) }
                    "window-is-maximized"=>Ok(json!(window.is_maximized())),
                    "window-drag"=>window.drag_window().map(|_|json!(true)).map_err(|e|e.to_string()),
                    "dropped-files"=>Ok(json!(std::mem::take(&mut dropped))),
                    "choose-file"=>Ok(selected(rfd::FileDialog::new().pick_file())),
                    "choose-directory"=>Ok(selected(rfd::FileDialog::new().pick_folder())),
                    "get-hardware-info"=>Ok(json!({"os":"Linux","arch":"x86_64"})),
                    "updates-check"=>Ok(json!({"state":"disabled"})),
                    "audio-peak"=>Ok(json!(0)),
                    "audio-meter-stop"|"memory-mode"=>Ok(json!(false)),
                    "streamer-mode" if payload==false=>Ok(json!({"success":true,"enabled":false})),
                    "launch-horizon"|"updates-install"|"install-java"|"streamer-mode"=>Ok(json!({"success":false,"error":"Unavailable on Linux. Use system packages for Java and updates."})),
                    _ if pending.len()>=128 || pending.contains_key(&id)=>Err("Too many pending requests".to_string()),
                    "open-external-url"|"open-directory"=>{
                        let proxy=desktop.clone();
                        let browser=channel=="open-external-url";
                        let worker=std::thread::Builder::new().spawn(move || {
                            let result=if browser { external(&payload) } else {
                                match payload.as_str() {
                                    Some(dir) if std::path::Path::new(dir).is_absolute() && std::path::Path::new(dir).is_dir()=>open(dir),
                                    _=>Err("Invalid folder".into())
                                }
                            };
                            let _=proxy.send_event(HostEvent::Message(protocol::reply(id,result)));
                        });
                        match worker {
                            Ok(_)=>{pending.insert(id,channel);return;}
                            Err(e)=>Err(e.to_string()),
                        }
                    }
                    _=>match backend.as_mut().ok_or_else(||"Backend stopped".to_string()).and_then(|b|b.invoke(&json!({"id":id,"channel":channel,"payload":payload}))){
                        Ok(())=>{pending.insert(id,channel);return;}
                        Err(e)=>Err(e),
                    }
                };
                dispatch(protocol::reply(id,result));
            }
            Event::LoopDestroyed=>{backend.take();}
            _=>()
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn desktop_handler_failure_is_reported() {
        use std::os::unix::process::ExitStatusExt;
        assert!(opener_result(Ok(std::process::ExitStatus::from_raw(4 << 8))).is_err());
        assert_eq!(opener_result(Ok(std::process::ExitStatus::from_raw(0))), Ok(json!(true)));
    }
    #[test]
    fn reject_untrusted_navigation_and_program_urls() {
        for url in [
            "http://unique.localhost/renderer/index.html",
            "unique://localhost:80/renderer/index.html",
            "unique://localhost/renderer/index.html?x",
        ] {
            assert!(!assets::is_renderer_url(url));
        }
        for url in [
            "file:///tmp/x",
            "javascript:alert(1)",
            "https://user@example.com",
        ] {
            assert!(external(&json!(url)).is_err());
        }
    }
}
