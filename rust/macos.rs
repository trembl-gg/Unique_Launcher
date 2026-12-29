// Standalone platform probe. No account IPC, downloads or persistent profiles.
mod assets;
use tao::{event::Event,event_loop::{EventLoopBuilder,ControlFlow},window::WindowBuilder};
use wry::{WebViewBuilder,NewWindowResponse};
pub fn launch() {
    if std::env::args().nth(1).as_deref()!=Some("--smoke-test") {
        eprintln!("macOS preview supports --smoke-test only");
        std::process::exit(2);
    }
    let events=EventLoopBuilder::<String>::with_user_event().build();
    let proxy=events.create_proxy();
    let window=WindowBuilder::new().with_title("UNIQUE macOS · renderer probe").build(&events).unwrap();
    let view=WebViewBuilder::new()
      .with_incognito(true)
      .with_custom_protocol("unique".into(),|_,req|{
          if req.uri().authority().map(|a|a.as_str())!=Some("localhost") {
              return wry::http::Response::builder().status(403).body(std::borrow::Cow::Owned(Vec::new())).unwrap();
          }
          let mut response=assets::respond(std::path::Path::new(env!("CARGO_MANIFEST_DIR")),req);
          response.headers_mut().insert("Content-Security-Policy","default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'".parse().unwrap());
          response
      })
      .with_new_window_req_handler(|_,_|NewWindowResponse::Deny)
      .with_navigation_handler(|url|assets::is_renderer_url(&url))
      .with_initialization_script("addEventListener('DOMContentLoaded',()=>{if(document.querySelector('#guest-button') && document.querySelector('#guest-nick')) window.ipc.postMessage('ready')})")
      .with_ipc_handler(move |req|{
          if assets::is_renderer_url(&req.uri().to_string()) {
              let _=proxy.send_event(req.body().clone());
          }
      })
      .with_url(assets::RENDERER_URL).build(&window).unwrap();
    let mut sent=false;
    events.run(move |event,_,control|{
        let _keep=&window;
        *control=ControlFlow::Wait;
        if let Event::UserEvent(msg)=event {
            match msg.as_str() {
                "ready" if !sent=>{sent=true;view.evaluate_script("window.ipc.postMessage('ack')").unwrap();}
                "ack" if sent=>{println!("PASS macOS WKWebView guest DOM and IPC");*control=ControlFlow::Exit;}
                _=>()
            }
        }
    });
}
