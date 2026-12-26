mod capture;
mod engine;
mod properties;
pub(super) mod worker;

use crate::{native::ProcessJob, protocol, HostEvent};
use capture::{Apartment, Frame};
use engine::Popout;
use serde_json::{json, Value};
use std::{
    process,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender, SyncSender},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tao::event_loop::EventLoopProxy;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment12, ICoreWebView2SharedBuffer, ICoreWebView2_17,
    COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
};
use windows::{
    core::{Interface, HSTRING},
    Win32::Foundation::E_POINTER,
};
use wry::{WebView, WebViewExtWindows};

const FRAME_INTERVAL: Duration = Duration::from_millis(50);
const FRAME_TIMEOUT: Duration = Duration::from_secs(5);

fn capture_error(error: windows::core::Error) -> &'static str {
    eprintln!("Wallpaper Engine capture: {error}");
    "capture"
}

pub fn definitions(scene: String, id: u64, proxy: EventLoopProxy<HostEvent>) {
    thread::spawn(move || {
        let result = engine::properties(&scene).ok_or_else(|| "missing".into());
        let _ = proxy.send_event(HostEvent::Message(protocol::reply(id, result)));
    });
}

type Updates = Arc<Mutex<Option<Value>>>;

pub fn list(id: u64, proxy: EventLoopProxy<HostEvent>) {
    thread::spawn(move || {
        let reply = protocol::reply(id, Ok(engine::list()));
        let _ = proxy.send_event(HostEvent::Message(reply));
    });
}

#[derive(Debug)]
pub struct FrameReply {
    pub id: u64,
    token: String,
    frame: Arc<Frame>,
}

// WebView2 COM objects stay on the UI thread. The capture worker owns the
// pop-out and all D3D resources, and never holds a pointer into this buffer.
struct Session {
    updates: Updates,
    token: String,
    requests: SyncSender<u64>,
    cancelled: Arc<AtomicBool>,
    capture_process: Arc<Mutex<Option<ProcessJob>>>,
    buffer: Option<(ICoreWebView2SharedBuffer, usize)>,
}

impl Session {
    fn present(&mut self, webview: &WebView, reply: &FrameReply) -> windows::core::Result<()> {
        let frame = &reply.frame;
        let size = frame.pixels.len();
        unsafe {
            if self.buffer.as_ref().is_none_or(|(_, len)| *len != size) {
                let environment = webview.environment().cast::<ICoreWebView2Environment12>()?;
                let buffer = environment.CreateSharedBuffer(size as u64)?;
                if let Some((previous, _)) = self.buffer.replace((buffer, size)) {
                    let _ = previous.Close();
                }
            }
            let (buffer, _) = self.buffer.as_ref().ok_or(E_POINTER)?;
            let mut destination = std::ptr::null_mut();
            buffer.Buffer(&mut destination)?;
            if destination.is_null() {
                return Err(E_POINTER.into());
            }
            // The mapping is exactly 'size' bytes and valid until Close. JS releases its
            // read-only view after copying the VideoFrame, before requesting another.
            std::ptr::copy_nonoverlapping(frame.pixels.as_ptr(), destination, size);
            let meta = json!({"type": "wallpaper-engine", "id": reply.id, "width": frame.width, "height": frame.height});
            webview
                .webview()
                .cast::<ICoreWebView2_17>()?
                .PostSharedBufferToScript(
                    buffer,
                    COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
                    &HSTRING::from(meta.to_string()),
                )
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.cancelled.store(true, Ordering::Relaxed);
        // Closing the job interrupts a capture blocked waiting on the GPU.
        if let Ok(mut process) = self.capture_process.lock() {
            process.take();
        }
        if let Some((buffer, _)) = self.buffer.take() {
            let _ = unsafe { buffer.Close() };
        }
    }
}

struct Job {
    updates: Updates,
    economy: bool,
    scene: String,
    token: String,
    cancelled: Arc<AtomicBool>,
    capture_process: Arc<Mutex<Option<ProcessJob>>>,
    requests: Receiver<u64>,
}

#[derive(Default)]
pub struct Player {
    session: Option<Session>,
    jobs: Option<Sender<Job>>,
    worker: Option<JoinHandle<()>>,
}

impl Player {
    pub fn start(
        &mut self,
        settings: Value,
        proxy: EventLoopProxy<HostEvent>,
    ) -> Result<Value, String> {
        self.stop();
        let scene = settings["sceneId"]
            .as_str()
            .or_else(|| settings.as_str())
            .unwrap_or_default();
        if !engine::valid_id(scene) {
            return Err("Invalid Workshop ID".into());
        }
        let jobs = self.jobs.get_or_insert_with(|| {
            let (sender, receiver) = mpsc::channel::<Job>();
            self.worker = Some(thread::spawn(move || {
                for job in receiver {
                    job.play(&proxy);
                }
            }));
            sender
        });
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_nanos();
        let token = format!("UniqueLauncher-{}-{nonce}", process::id());
        let cancelled = Arc::new(AtomicBool::new(false));
        let capture_process = Arc::new(Mutex::new(None));
        let (sender, requests) = mpsc::sync_channel(1);
        let scene = scene.to_owned();
        let economy = settings["economy"].as_bool().unwrap_or(false);
        let updates = Arc::new(Mutex::new(Some(settings)));
        jobs.send(Job {
            updates: updates.clone(),
            scene,
            economy,
            token: token.clone(),
            cancelled: cancelled.clone(),
            capture_process: capture_process.clone(),
            requests,
        })
        .map_err(|e| e.to_string())?;
        self.session = Some(Session {
            updates,
            token: token.clone(),
            cancelled,
            capture_process,
            requests: sender,
            buffer: None,
        });
        Ok(json!(token))
    }

    fn session(&mut self, token: &str) -> Result<&mut Session, String> {
        self.session
            .as_mut()
            .filter(|s| s.token == token)
            .ok_or_else(|| "closed".into())
    }

    pub fn update(&mut self, options: Value) -> Result<Value, String> {
        let session = self.session(options["token"].as_str().unwrap_or_default())?;
        *session.updates.lock().map_err(|_| "closed")? = Some(options);
        Ok(Value::Null)
    }

    pub fn request(&mut self, token: &str, id: u64) -> Result<(), String> {
        self.session(token)?
            .requests
            .try_send(id)
            .map_err(|_| "closed".into())
    }

    pub fn present(&mut self, webview: &WebView, reply: &FrameReply) -> Result<(), String> {
        self.session(&reply.token)?
            .present(webview, reply)
            .map_err(|e| capture_error(e).into())
    }

    pub fn stop(&mut self) {
        self.session = None;
    }

    pub fn shutdown(&mut self) {
        self.stop();
        self.jobs.take();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

impl Job {
    fn play(&self, proxy: &EventLoopProxy<HostEvent>) {
        let Ok(first) = self.requests.recv_timeout(FRAME_TIMEOUT) else {
            return;
        };
        let mut pending = Some(first);
        let result = self.stream(proxy, &mut pending);
        if let Ok(mut process) = self.capture_process.lock() {
            process.take();
        }
        let reason = result.err().unwrap_or("closed");
        for id in pending.into_iter().chain(self.requests.try_iter()) {
            let _ = proxy.send_event(HostEvent::Message(protocol::reply(id, Err(reason.into()))));
        }
    }

    fn stream(
        &self,
        proxy: &EventLoopProxy<HostEvent>,
        pending: &mut Option<u64>,
    ) -> Result<(), &'static str> {
        if self.cancelled.load(Ordering::Relaxed) {
            return Ok(());
        }
        let _apartment = Apartment::initialize().map_err(capture_error)?;
        let mut window = Popout::open(&self.scene, &self.token, self.economy)?;
        if self.cancelled.load(Ordering::Relaxed) {
            return Ok(());
        }
        let apply = |window: &mut Popout| -> Result<(), &'static str> {
            let update = self.updates.lock().map_err(|_| "closed")?.take();
            if let Some(settings) = update {
                window.apply(&settings)?;
            }
            Ok(())
        };
        apply(&mut window)?;
        let mut capture = worker::Worker::start(&self.token, &self.cancelled, &self.capture_process)
            .map_err(|_| "capture")?;
        window.hide_taskbar_tab();
        let mut last_change = Instant::now();
        let mut previous = None;
        let mut spare = Vec::new();
        let mut next_frame = Instant::now();
        let mut next_check = Instant::now();
        while !self.cancelled.load(Ordering::Relaxed) {
            apply(&mut window)?;
            if Instant::now() >= next_check {
                window.check()?;
                next_check = Instant::now() + Duration::from_millis(500);
            }
            if last_change.elapsed() > FRAME_TIMEOUT {
                return Err("stalled");
            }
            thread::sleep(next_frame.saturating_duration_since(Instant::now()));
            next_frame = Instant::now() + FRAME_INTERVAL;
            let Some(frame) = capture.read(&mut spare).map_err(|_| "capture")? else {
                continue;
            };
            // A capture can keep delivering the same frozen surface. Withhold
            // duplicates and require two different frames before replacing the theme.
            if previous.as_deref() == Some(&frame) {
                spare = frame.pixels;
                continue;
            }
            let frame = Arc::new(frame);
            let Some(old) = previous.replace(frame.clone()) else {
                continue;
            };
            if let Some(old) = Arc::into_inner(old) {
                spare = old.pixels;
            }
            last_change = Instant::now();
            let Some(id) = pending.take() else { break };
            let reply = FrameReply {
                id,
                token: self.token.clone(),
                frame,
            };
            if proxy.send_event(HostEvent::WallpaperFrame(reply)).is_err() {
                break;
            }
            // Capture only when the renderer is ready for its next frame.
            *pending = self.requests.recv_timeout(FRAME_TIMEOUT).ok();
            if pending.is_none() {
                break;
            }
        }
        Ok(())
    }
}
