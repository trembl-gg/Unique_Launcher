//! Windows may retain handles for each CreateForWindow even after Close and
//! RoUninitialize. Scope WGC to one child per scene. The parent still owns
//! the pop-out, so it can close it even if the capture process fails.
use super::{
    capture::{Apartment, Capture, Frame},
    engine,
};
use crate::native::ProcessJob;
use std::{
    io::{self, Read, Write},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use windows::Win32::Foundation::E_INVALIDARG;

pub const MODE: &str = "--wallpaper-capture";

pub(super) struct Worker(Child);

impl Worker {
    pub fn start(
        token: &str,
        cancelled: &AtomicBool,
        capture_process: &Mutex<Option<ProcessJob>>,
    ) -> io::Result<Self> {
        let child = Command::new(std::env::current_exe()?)
            .args([MODE, token])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let mut worker = Self(child);
        let job = ProcessJob::new(&worker.0).map_err(io::Error::other)?;
        {
            let mut process = capture_process.lock().map_err(|_| io::ErrorKind::BrokenPipe)?;
            if cancelled.load(Ordering::Relaxed) {
                return Err(io::ErrorKind::Interrupted.into());
            }
            *process = Some(job);
        }
        // Wait until CreateForWindow has succeeded before removing the taskbar tab.
        worker.output()?.read_exact(&mut [0])?;
        Ok(worker)
    }

    fn output(&mut self) -> io::Result<&mut std::process::ChildStdout> {
        self.0
            .stdout
            .as_mut()
            .ok_or(io::ErrorKind::BrokenPipe.into())
    }

    pub fn read(&mut self, spare: &mut Vec<u8>) -> io::Result<Option<Frame>> {
        self.0
            .stdin
            .as_mut()
            .ok_or(io::ErrorKind::BrokenPipe)?
            .write_all(&[1])?;
        let output = self.output()?;
        let mut header = [0; 8];
        output.read_exact(&mut header)?;
        let [a, b, c, d, e, f, g, h] = header;
        let width = i32::from_le_bytes([a, b, c, d]);
        let height = i32::from_le_bytes([e, f, g, h]);
        if (width, height) == (0, 0) {
            return Ok(None);
        }
        if !(1..=2048).contains(&width) || !(1..=2048).contains(&height) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut pixels = std::mem::take(spare);
        pixels.resize((width * height * 4) as usize, 0);
        output.read_exact(&mut pixels)?;
        Ok(Some(Frame {
            width,
            height,
            pixels,
        }))
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        self.0.stdin.take();
        self.0.stdout.take();
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

pub fn run(token: &str) -> Result<(), Box<dyn std::error::Error>> {
    let _apartment = Apartment::initialize()?;
    let deadline = Instant::now() + Duration::from_secs(2);
    let mut capture = loop {
        let hwnd = engine::capture_window(token).ok_or("missing Wallpaper Engine window")?;
        match Capture::start(hwnd) {
            Ok(capture) => break capture,
            // A visible pop-out may not yet have a DWM surface.
            Err(e) if e.code() == E_INVALIDARG && Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(100))
            }
            Err(e) => return Err(e.into()),
        }
    };
    let mut output = io::stdout().lock();
    let mut input = io::stdin().lock();
    output.write_all(&[1])?;
    output.flush()?;
    let mut spare = Vec::new();
    while input.read_exact(&mut [0]).is_ok() {
        if let Some(frame) = capture.read(&mut spare)? {
            output.write_all(&frame.width.to_le_bytes())?;
            output.write_all(&frame.height.to_le_bytes())?;
            output.write_all(&frame.pixels)?;
            spare = frame.pixels;
        } else {
            output.write_all(&[0; 8])?;
        }
        output.flush()?;
    }
    Ok(())
}
