use napi::{bindgen_prelude::AsyncTask, Env, Error, Result, Task};
use napi_derive::napi;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, LazyLock,
    },
    time::Duration,
};
use tempfile::NamedTempFile;
use url::Url;

// Metadata/auth requests never follow redirects: bearer credentials stay on their original host.
static AGENT: LazyLock<std::result::Result<ureq::Agent, String>> = LazyLock::new(|| {
    let tls = native_tls::TlsConnector::new().map_err(|e| e.to_string())?;
    Ok(ureq::AgentBuilder::new()
        .tls_connector(Arc::new(tls))
        .redirects(0)
        .timeout_connect(Duration::from_secs(30))
        .timeout_read(Duration::from_secs(30))
        .timeout_write(Duration::from_secs(30))
        .build())
});
fn request(method: &str, url: &str) -> Result<ureq::Request> {
    let parsed = Url::parse(url).map_err(|e| Error::from_reason(e.to_string()))?;
    if !matches!(parsed.scheme(), "https" | "http")
        || parsed.host().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err(Error::from_reason("Unsupported request URL"));
    }
    Ok(AGENT
        .as_ref()
        .map_err(Error::from_reason)?
        .request(method, url))
}
fn response(r: std::result::Result<ureq::Response, ureq::Error>) -> Result<ureq::Response> {
    match r {
        Ok(r) | Err(ureq::Error::Status(_, r)) => Ok(r),
        Err(ureq::Error::Transport(e)) => {
            // Keep request URLs and credentials out of transport diagnostics.
            let mut cause = std::error::Error::source(&e);
            while let Some(err) = cause {
                let detail = err.to_string().to_ascii_lowercase();
                if detail.contains("certificate") || detail.contains("0x800b0109")
                    || detail.contains("0x80090325") || detail.contains("сертификат")
                {
                    return Err(Error::from_reason("TLS: certificate verification failed. Check the system clock and trusted Windows certificates with your network administrator."));
                }
                cause = err.source();
            }
            Err(Error::from_reason(format!("Network error: {}", e.kind())))
        }
    }
}

pub struct Metadata {
    method: String,
    url: String,
    headers: HashMap<String, String>,
    body: Option<String>,
    timeout: u32,
}
impl Metadata {
    pub(crate) fn new(
        method: &str,
        url: &str,
        headers: HashMap<String, String>,
        body: Option<String>,
        timeout: u32,
    ) -> Self {
        Self {
            method: method.into(),
            url: url.into(),
            headers,
            body,
            timeout,
        }
    }
}
impl Task for Metadata {
    type Output = (u16, String);
    type JsValue = napi::JsObject;
    fn compute(&mut self) -> Result<Self::Output> {
        let mut req =
            request(&self.method, &self.url)?.timeout(Duration::from_millis(self.timeout.into()));
        for (key, value) in &self.headers {
            req = req.set(key, value);
        }
        let resp = response(if let Some(body) = &self.body {
            req.send_bytes(body.as_bytes())
        } else {
            req.call()
        })?;
        let status = resp.status();
        let mut bytes = Vec::new();
        const LIMIT: u64 = 32 * 1024 * 1024;
        resp.into_reader().take(LIMIT + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > LIMIT {
            return Err(Error::from_reason("Server response exceeds size limit"));
        }
        Ok((status, String::from_utf8_lossy(&bytes).into_owned()))
    }
    fn resolve(&mut self, env: Env, (status, body): Self::Output) -> Result<napi::JsObject> {
        let mut obj = env.create_object()?;
        obj.set_named_property("status", u32::from(status))?;
        obj.set_named_property("body", body)?;
        Ok(obj)
    }
}
#[napi]
pub fn http_request(
    method: String,
    url: String,
    headers: HashMap<String, String>,
    body: Option<String>,
    timeout: u32,
) -> AsyncTask<Metadata> {
    AsyncTask::new(Metadata {
        method,
        url,
        headers,
        body,
        timeout,
    })
}

#[derive(Default)]
struct Progress {
    received: AtomicU64,
    total: AtomicU64,
    cancelled: AtomicBool,
}
#[napi]
pub struct Transfer {
    state: Arc<Progress>,
}
#[napi]
impl Transfer {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self {
            state: Arc::default(),
        }
    }
    #[napi]
    pub fn progress(&self) -> Value {
        json!({"received":self.state.received.load(Ordering::Relaxed),"total":self.state.total.load(Ordering::Relaxed)})
    }
    #[napi]
    pub fn cancel(&self) {
        self.state.cancelled.store(true, Ordering::Relaxed);
    }
    #[napi]
    pub fn run(
        &self,
        url: String,
        target: String,
        expected_size: f64,
        hashes: HashMap<String, String>,
    ) -> AsyncTask<Download> {
        AsyncTask::new(Download {
            url,
            target,
            expected_size: expected_size as u64,
            hashes,
            state: Arc::clone(&self.state),
        })
    }
}
pub struct Download {
    url: String,
    target: String,
    expected_size: u64,
    hashes: HashMap<String, String>,
    state: Arc<Progress>,
}
impl Download {
    fn check(&self) -> Result<()> {
        if self.state.cancelled.load(Ordering::Relaxed) {
            Err(Error::from_reason("Download cancelled"))
        } else {
            Ok(())
        }
    }
}
impl Task for Download {
    type Output = ();
    type JsValue = ();
    fn compute(&mut self) -> Result<()> {
        let mut url = Url::parse(&self.url).map_err(|e| Error::from_reason(e.to_string()))?;
        let mut redirects = 0;
        let resp = loop {
            self.check()?;
            let resp = response(request("GET", url.as_str())?.call())?;
            if matches!(resp.status(), 301 | 302 | 303 | 307 | 308) {
                if let Some(location) = resp.header("Location") {
                    if redirects >= 5 {
                        return Err(Error::from_reason("Too many download redirects"));
                    }
                    let next = url
                        .join(location)
                        .map_err(|e| Error::from_reason(e.to_string()))?;
                    if url.scheme() == "https" && next.scheme() != "https" {
                        return Err(Error::from_reason("Insecure download redirect"));
                    }
                    url = next;
                    redirects += 1;
                    continue;
                }
            }
            if !(200..300).contains(&resp.status()) {
                return Err(Error::from_reason(format!("HTTP {}", resp.status())));
            }
            break resp;
        };
        let size = resp
            .header("Content-Length")
            .and_then(|s| s.parse::<u64>().ok());
        self.state.total.store(size.unwrap_or(0), Ordering::Relaxed);
        let dest = Path::new(&self.target);
        let dir = dest
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
        fs::create_dir_all(dir)?;
        let mut file = NamedTempFile::new_in(dir)?;
        let mut src = resp.into_reader();
        let mut buf = vec![0; 128 * 1024];
        let mut received = 0;
        loop {
            self.check()?;
            let n = src.read(&mut buf)?;
            if n == 0 {
                break;
            }
            received += n as u64;
            if self.expected_size != 0 && received > self.expected_size {
                return Err(Error::from_reason("Incorrect download size"));
            }
            file.write_all(&buf[..n])?;
            self.state.received.store(received, Ordering::Relaxed);
        }
        if size.is_some_and(|s| s != received)
            || (self.expected_size != 0 && self.expected_size != received)
        {
            return Err(Error::from_reason("Incomplete download"));
        }
        file.flush()?;
        for (algo, expected) in &self.hashes {
            if !expected.is_empty()
                && matches!(algo.as_str(), "sha1" | "sha256" | "sha512")
                && !super::files::hash_file(file.path().to_string_lossy().into(), algo.clone())?
                    .eq_ignore_ascii_case(expected.trim())
            {
                return Err(Error::from_reason(format!(
                    "Hash mismatch for {}",
                    dest.file_name().unwrap_or_default().to_string_lossy()
                )));
            }
        }
        self.check()?;
        file.persist(dest).map_err(|e| e.error)?;
        Ok(())
    }
    fn resolve(&mut self, _: Env, _: ()) -> Result<()> {
        Ok(())
    }
}
