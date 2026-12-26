mod assets;
mod backend;
mod game_icon;
mod native;
mod protocol;
mod wallpaper_engine;

use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::atomic::Ordering,
    time::{Duration, Instant},
};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::{Icon, WindowBuilder},
};
#[cfg(debug_assertions)]
use wry::WebViewBuilderExtWindows;
use wry::{
    DragDropEvent, MemoryUsageLevel, WebContext, WebView, WebViewBuilder, WebViewExtWindows,
};

#[derive(Debug)]
enum HostEvent {
    Invoke(String),
    Message(Value),
    WallpaperFrame(wallpaper_engine::FrameReply),
    Drop(Vec<std::path::PathBuf>, (i32, i32)),
    BackendStopped,
    SplashLoaded,
    RestoreRenderer,
}

fn dispatch(webview: &WebView, message: Value) {
    // JSON is a literal argument, never interpolated into a quoted JavaScript string.
    let script = format!("window.__uniqueDispatch && window.__uniqueDispatch({message});");
    if let Err(error) = webview.evaluate_script(&script) {
        eprintln!("Bridge: {error}");
    }
}

fn error_dialog(message: &str) {
    rfd::MessageDialog::new()
        .set_title("UNIQUE LAUNCHER")
        .set_description(message)
        .set_level(rfd::MessageLevel::Error)
        .show();
}

pub fn launch() {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() == Some(std::ffi::OsStr::new(wallpaper_engine::worker::MODE)) {
        if let Some(token) = args.next().and_then(|s| s.into_string().ok()) {
            if let Err(error) = wallpaper_engine::worker::run(&token) {
                eprintln!("Wallpaper Engine worker: {error}");
            }
        }
        return;
    }
    if let Err(error) = run() {
        error_dialog(&error);
    }
}

fn run() -> Result<(), String> {
    wry::webview_version().map_err(|error| format!("Microsoft Edge WebView2 Runtime is required. Install the launcher with its installer, then restart.\n{error}"))?;
    let root = backend::project_root()?;
    let event_loop = EventLoopBuilder::<HostEvent>::with_user_event().build();
    let image = image::load_from_memory(include_bytes!("../unique.png"))
        .map_err(|e| e.to_string())?
        .into_rgba8();
    let (width, height) = image.dimensions();
    let icon = Icon::from_rgba(image.into_raw(), width, height).map_err(|e| e.to_string())?;
    let window = WindowBuilder::new()
        .with_title("UNIQUE LAUNCHER")
        .with_decorations(false)
        .with_min_inner_size(LogicalSize::new(1120., 720.))
        .with_maximized(true)
        .with_window_icon(Some(icon))
        .build(&event_loop)
        .map_err(|e| e.to_string())?;
    native::restore_streamer_mode(&window);
    let proxy = event_loop.create_proxy();
    let mut backend = backend::Backend::start(&root, proxy.clone())?;
    let data_dir = native::data_dir().join("WebView2-Rust");
    std::fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
    let mut context = WebContext::new(Some(data_dir));
    let index_url = assets::RENDERER_URL;
    let asset_root = root.clone();
    let ipc_proxy = proxy.clone();
    let drop_proxy = proxy.clone();
    let load_proxy = proxy.clone();
    // The bootstrap document is the only permitted about:blank navigation.
    let bootstrap = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
    let loading_splash = bootstrap.clone();
    let builder = WebViewBuilder::new_with_web_context(&mut context)
        .with_html("<html style='background:#090611;color:white;font:18px system-ui'><body>UNIQUE LAUNCHER…</body></html>")
        .with_on_page_load_handler(move |event, url| {
            if matches!(event, wry::PageLoadEvent::Finished) && url == "about:blank" {
                if loading_splash.swap(false, Ordering::AcqRel) {
                    let _ = load_proxy.send_event(HostEvent::SplashLoaded);
                } else {
                    let _ = load_proxy.send_event(HostEvent::RestoreRenderer);
                }
            }
        })
        .with_background_color((9, 6, 17, 255))
        .with_devtools(cfg!(debug_assertions))
        .with_custom_protocol("unique".into(), move |_, request| assets::respond(&asset_root, request))
        .with_navigation_handler(move |url| assets::is_renderer_url(&url)
            || (url == "about:blank" && bootstrap.load(Ordering::Acquire)))
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_initialization_script("window.__UNIQUE_RUST__ = true;")
        .with_ipc_handler(move |request| {
            if assets::is_renderer_url(&request.uri().to_string()) {
                let _ = ipc_proxy.send_event(HostEvent::Invoke(request.body().clone()));
            }
        })
        .with_drag_drop_handler(move |event| {
            if let DragDropEvent::Drop { paths, position } = event { let _ = drop_proxy.send_event(HostEvent::Drop(paths, position)); }
            true
        });
    #[cfg(debug_assertions)]
    let builder = match std::env::var("UNIQUE_UI_TEST_PORT").ok().and_then(|port| port.parse::<u16>().ok()).filter(|port| *port != 0) {
        Some(port) => builder.with_additional_browser_args(format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required --remote-debugging-address=127.0.0.1 --remote-debugging-port={port}")),
        None => builder,
    };
    let webview = builder.build(&window).map_err(|e| e.to_string())?;
    native::enable_setup_exit(&window);
    let mut audio = native::AudioMeter::default();
    let game_icons = game_icon::GameIcons::new(&root);
    let mut wallpaper = wallpaper_engine::Player::default();
    let mut game_active = false;
    let mut pending = HashMap::new();
    let mut dropped_paths = Vec::new();
    let mut ready = false;
    let mut splash_loaded = false;
    let mut renderer_visible = true;
    let mut low_memory = false;
    let mut stopped = false;
    let mut deadline = Instant::now() + Duration::from_secs(30);
    event_loop.run(move |event, _, control| {
        *control = if ready { ControlFlow::Wait } else { ControlFlow::WaitUntil(Instant::now() + Duration::from_millis(250)) };
        match event {
            Event::LoopDestroyed => wallpaper.shutdown(),
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                if native::setup_exit_requested(&window) {
                    if ready && !game_active {
                        dispatch(&webview, protocol::event("setup-exit", json!(true)));
                    }
                } else { *control = ControlFlow::Exit; }
            }
            Event::WindowEvent { event: WindowEvent::Resized(_) | WindowEvent::Moved(_) | WindowEvent::Focused(true), .. } => {
                let _ = webview.set_memory_usage_level(if low_memory || !window.is_focused() { MemoryUsageLevel::Low } else { MemoryUsageLevel::Normal });
                dispatch(&webview, protocol::event("window-maximized-state", json!(window.is_maximized())));
                dispatch(&webview, protocol::event("hardware-info", native::hardware(&window)));
            }
            Event::WindowEvent { event: WindowEvent::Focused(false), .. } => {
                let _ = webview.set_memory_usage_level(MemoryUsageLevel::Low);
            }
            Event::UserEvent(HostEvent::WallpaperFrame(reply)) => {
                if let Err(error) = wallpaper.present(&webview, &reply) {
                    dispatch(&webview, protocol::reply(reply.id, Err(error)));
                }
            }
            Event::UserEvent(HostEvent::Message(mut message)) => {
                if message["type"] == "invoke-result" {
                    let channel = message["id"].as_u64().and_then(|id| pending.remove(&id));
                    if channel.as_deref() == Some("get-launch-state") {
                        if let Some(active) = message["result"]["active"].as_bool() {
                            game_active = active;
                            if active { wallpaper.stop(); }
                        }
                        if message["result"]["running"] == true {
                            if let Some(pid) = message["result"]["pid"].as_u64() { game_icons.track(pid as u32, message["result"]["engine"].as_str().unwrap_or("java")); }
                        }
                    }
                    if channel.as_deref() == Some("updates-install") && message["result"]["success"] == true {
                        if let Some(installer) = message["result"]["installer"].as_str() {
                            // Spawn outside the backend job, which is terminated when the window closes.
                            let mut setup = std::process::Command::new(installer);
                            setup.args(["/S", "/UPDATE"]);
                            #[cfg(windows)]
                            {
                                use std::os::windows::process::CommandExt;
                                // NSIS requires /D to be the last argument, without quotes even for spaces.
                                setup.raw_arg(format!("/D={}", root.display()));
                            }
                            match setup.spawn() {
                                Ok(_) => *control = ControlFlow::Exit,
                                Err(error) => message["result"] = json!({"success": false, "error": error.to_string()}),
                            }
                        }
                    }
                    if channel.as_deref() == Some("get-system-info") {
                        if let Some(result) = message["result"].as_object_mut() {
                            if let Some(hardware) = native::hardware(&window).as_object() { result.extend(hardware.clone()); }
                        }
                    }
                }
                if message["channel"] == "launch-started" {
                    game_active = true;
                    wallpaper.stop();
                    if let Some(pid) = message["data"]["pid"].as_u64() { game_icons.track(pid as u32, message["data"]["engine"].as_str().unwrap_or("java")); }
                }
                if message["channel"] == "launch-closed" || message["channel"] == "launch-error" {
                    game_active = false;
                }
                if message["type"] == "event" && message["channel"] == "window-control" {
                    window_action(&window, message["data"].as_str().unwrap_or(""), control);
                } else { dispatch(&webview, message); }
            }
            Event::UserEvent(HostEvent::Drop(paths, position)) => {
                if paths.len() <= 100 {
                    dropped_paths = paths.iter().filter(|p| p.exists()).cloned().collect();
                    let scale = window.scale_factor();
                    dispatch(&webview, protocol::event("native-file-drop", json!({"names":dropped_paths.iter().map(|p| p.file_name().unwrap_or_default().to_string_lossy()).collect::<Vec<_>>(),"x":position.0 as f64 / scale,"y":position.1 as f64 / scale})));
                } else { dispatch(&webview, protocol::event("native-drop-error", json!("Перетащите не больше 100 файлов за раз."))); }
            }
            Event::UserEvent(HostEvent::BackendStopped) => {
                stopped = true;
                wallpaper.stop();
                for (id, _) in pending.drain() { dispatch(&webview, protocol::reply(id, Err("Launcher backend stopped. Restart the launcher.".into()))); }
                if !ready { error_dialog("Launcher backend stopped during startup. See logs/rust-backend.log next to the launcher or in %LOCALAPPDATA%/UNIQUE LAUNCHER."); *control = ControlFlow::Exit; }
                else { dispatch(&webview, protocol::event("backend-stopped", json!(true))); }
            }
            Event::UserEvent(HostEvent::Invoke(body)) => {
                let Ok(request) = serde_json::from_str::<protocol::Invoke>(&body) else { return; };
                let id = request.id;
                let channel = request.channel.as_str();
                let result = match channel {
                    "wallpaper-engine-definitions" => { wallpaper_engine::definitions(request.payload.as_str().unwrap_or_default().into(), id, proxy.clone()); None }
                    "wallpaper-engine-update" => Some(wallpaper.update(request.payload)),
                    "wallpaper-engine-scenes" => { wallpaper_engine::list(id, proxy.clone()); None }
                    "wallpaper-engine-frame" => wallpaper.request(request.payload.as_str().unwrap_or_default(), id).err().map(Err),
                    "wallpaper-engine" => {
                        if request.payload.is_null() || stopped || game_active || !renderer_visible {
                            wallpaper.stop();
                            Some(Ok(Value::Null))
                        } else {
                            Some(wallpaper.start(request.payload, proxy.clone()))
                        }
                    }
                    "memory-mode" => {
                        if let Some(enabled) = request.payload.as_bool() {
                            low_memory = enabled;
                            Some(webview.set_memory_usage_level(if enabled || !renderer_visible || !window.is_focused() { MemoryUsageLevel::Low } else { MemoryUsageLevel::Normal }).map(|_| json!(true)).map_err(|e| e.to_string()))
                        } else { Some(Err("Memory mode requires a boolean.".into())) }
                    }
                    "window-control" => { window_action(&window, request.payload.as_str().unwrap_or(""), control); Some(Ok(json!(true))) }
                    "window-is-maximized" => Some(Ok(json!(window.is_maximized()))),
                    "window-drag" => Some(window.drag_window().map(|_| json!(true)).map_err(|e| e.to_string())),
                    #[cfg(debug_assertions)]
                    "get-hardware-info" if std::env::var_os("UNIQUE_UI_TEST_PORT").is_some() => {
                        let mut info = native::hardware(&window);
                        let client = window.inner_size();
                        info["clientPixels"] = json!([client.width, client.height]);
                        if let Ok(rect) = webview.bounds() {
                            let size = rect.size.to_physical::<u32>(window.scale_factor());
                            info["viewPixels"] = json!([size.width, size.height]);
                        }
                        Some(Ok(info))
                    }
                    "get-hardware-info" => Some(Ok(native::hardware(&window))),
                    "open-external-url" => Some(native::open_external(&request.payload)),
                    "open-directory" => Some(native::open_directory(&request.payload)),
                    "audio-peak" => Some(audio.read()),
                    "audio-meter-stop" => { audio.stop(); Some(Ok(json!(true))) }
                    "streamer-mode" => Some(Ok(native::streamer_mode(&window, request.payload.as_bool().unwrap_or(false)))),
                    "choose-file" => Some(Ok(native::choose_file(&request.payload))),
                    "choose-directory" => Some(Ok(native::path_result(rfd::FileDialog::new().pick_folder()))),
                    "dropped-files" => Some(Ok(json!(std::mem::take(&mut dropped_paths)))),
                    _ if stopped => Some(Err("Launcher backend stopped. Restart the launcher.".into())),
                    _ if pending.len() >= 128 => Some(Err("Too many pending requests. Wait for the current operation.".into())),
                    _ => {
                        let mut payload = request.payload.clone();
                        if matches!(channel, "launch-minecraft" | "launch-horizon") { wallpaper.stop(); }
                        if channel == "launch-minecraft" { if let Some(obj) = payload.as_object_mut() { obj.insert("_displayRefreshRate".into(), native::hardware(&window)["refreshRate"].clone()); } }
                        match backend.invoke(&json!({"id":id,"channel":channel,"payload":payload})) {
                            Ok(()) => { pending.insert(id, request.channel.clone()); None }
                            Err(error) => Some(Err(error)),
                        }
                    }
                };
                if let Some(result) = result { dispatch(&webview, protocol::reply(id, result)); }
            }
            Event::UserEvent(HostEvent::SplashLoaded) => splash_loaded = true,
            Event::UserEvent(HostEvent::RestoreRenderer) if ready => {
                if let Err(error) = webview.load_url(index_url) { error_dialog(&error.to_string()); }
            }
            Event::MainEventsCleared if !ready && !stopped => {
                // Navigate only after the asynchronous splash navigation has finished.
                if splash_loaded && backend.ready.load(Ordering::Acquire) {
                    match webview.load_url(index_url) {
                        Ok(()) => ready = true,
                        Err(error) => { error_dialog(&error.to_string()); *control = ControlFlow::Exit; }
                    }
                } else if backend.migrating.load(Ordering::Acquire) { deadline = Instant::now() + Duration::from_secs(30); }
                else if Instant::now() > deadline { error_dialog("Launcher backend startup timed out."); *control = ControlFlow::Exit; }
            }
            _ => {}
        }
        let visible = window.is_visible() && !window.is_minimized();
        if visible != renderer_visible {
            renderer_visible = visible;
            if !visible { wallpaper.stop(); }
            dispatch(&webview, protocol::event("window-visibility", json!(visible)));
            let _ = webview.set_visible(visible);
            let _ = webview.set_memory_usage_level(if low_memory || !visible || !window.is_focused() { MemoryUsageLevel::Low } else { MemoryUsageLevel::Normal });
        }
    });
}

fn window_action(window: &tao::window::Window, action: &str, control: &mut ControlFlow) {
    match action {
        "minimize" => window.set_minimized(true),
        "maximize" => window.set_maximized(!window.is_maximized()),
        "close" => *control = ControlFlow::Exit,
        "show" => {
            window.set_visible(true);
            window.set_minimized(false);
            window.set_focus();
        }
        "hide" => window.set_visible(false),
        _ => {}
    }
}
