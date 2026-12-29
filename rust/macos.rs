// macOS guest preview. No OAuth, external URLs, shell, file or game launch IPC.
mod assets;
mod backend;
mod protocol;
use serde_json::{json,Value};
use tao::{event::{Event,WindowEvent},event_loop::{EventLoopBuilder,ControlFlow},window::WindowBuilder};
use wry::{WebViewBuilder,NewWindowResponse};

#[derive(Debug)]
enum HostEvent { Invoke(String), Message(Value), BackendStopped }

fn allowed(channel:&str)->bool {
    matches!(channel,"auth-guest"|"auth-current-session"|"auth-accounts-list"|"auth-account-switch"|
        "auth-logout"|"get-settings"|"save-settings"|"build-instances-list"|"build-instance-create"|
        "build-instance-select"|"profile-get"|"java-rescan"|"get-system-info"|"game-versions"|"get-version")
}

pub fn launch() {
    let smoke=std::env::args().nth(1).as_deref()==Some("--smoke-test");
    let root=backend::project_root().expect("Open the bundled .app");
    let events=EventLoopBuilder::<HostEvent>::with_user_event().build();
    let proxy=events.create_proxy();
    let window=WindowBuilder::new().with_title("UNIQUE · macOS Guest Preview").with_inner_size(tao::dpi::LogicalSize::new(1250.,780.)).build(&events).unwrap();
    let mut child=Some(backend::Backend::start(&root,events.create_proxy()).expect("Bundled backend"));
    let mut builder=WebViewBuilder::new()
      .with_incognito(true)
      .with_custom_protocol("unique".into(),move |_,req|{
          if req.uri().authority().map(|a|a.as_str())!=Some("localhost") {
              return wry::http::Response::builder().status(403).body(std::borrow::Cow::Owned(Vec::new())).unwrap();
          }
          let mut response=assets::respond(&root,req);
          response.headers_mut().insert("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'".parse().unwrap());
          response
      })
      .with_new_window_req_handler(|_,_|NewWindowResponse::Deny)
      .with_navigation_handler(|url|assets::is_renderer_url(&url))
      .with_initialization_script(r#"window.__UNIQUE_RUST__=true;
      addEventListener('DOMContentLoaded',()=>{
        const style=document.createElement('style');
        style.textContent='#microsoft-login-button,.auth-security{display:none!important}';
        document.head.append(style);
        const notice=document.createElement('div');
        notice.textContent='macOS Preview · Guest profiles only · Game launch and online services unavailable';
        notice.style.cssText='position:fixed;bottom:0;left:0;z-index:9999;background:#171821;color:white;padding:4px 10px;font:12px system-ui;pointer-events:none';
        document.body.append(notice);
      });"#)
      .with_ipc_handler(move |req|{
          if assets::is_renderer_url(&req.uri().to_string()) && req.body().len()<1024*1024 {
              let _=proxy.send_event(HostEvent::Invoke(req.body().clone()));
          }
      });
    if smoke {
        builder=builder.with_initialization_script(r#"addEventListener('DOMContentLoaded',async()=>{
          const post=channel=>window.ipc.postMessage(JSON.stringify({channel,id:0}));
          const info=await window.api.getSystemInfo();
          const scan=await window.api.rescanJava();
          if(!scan.recommendedJava?.native || scan.recommendedJava.major!==21 ||
             scan.recommendedJava.path!==info.recommendedJava?.path) {post('failed');return;}
          const target='1.21.1';
          const versions=await window.api.getGameVersions({refresh:true});
          if(!info.previewCatalog || !versions.previewCatalog || !versions.offline ||
             !info.supportedVersions?.includes(target) ||
             JSON.stringify(info.supportedVersions)!==JSON.stringify(versions.supportedVersions)) {post('failed');return;}
          const nickname='MacGuest';
          const session=await window.api.getCurrentSession();
          if(!session.success) {
            document.querySelector('#guest-nick').value=nickname;
            document.querySelector('#guest-button').click();
          }
          let opened=false, submitted=false;
          for(let n=0;n<300;n++) {
            await new Promise(r=>setTimeout(r,100));
            if(document.querySelector('#account-switch option[data-nickname="MacGuest"]') &&
              !document.querySelector('#launcher-screen').classList.contains('hidden') &&
              !document.querySelector('#guest-button').disabled && !document.querySelector('#guest-message').textContent.trim()) {
              if(!session.success && !submitted) {
                if(!opened) {
                  document.querySelector('#rail-create-instance').click();
                  opened=true;
                }
                const picker=document.querySelector('#instance-version');
                const submit=document.querySelector('#create-instance');
                if(document.querySelector('#refresh-versions').disabled || submit.disabled ||
                   !Array.from(picker.options).some(o=>o.value===target)) continue;
                document.querySelector('#instance-name').value='Mac Fixture';
                picker.value=target;
                picker.dispatchEvent(new Event('change',{bubbles:true}));
                submit.click();
                submitted=true;
              }
              const list=await window.api.listBuildInstances({nickname});
              if(list.instances?.some(i=>i.id===list.activeInstanceId && i.name==='Mac Fixture' && i.minecraftVersion===target)){
                post(session.success?'restored':'created');return;
              }
            }
          }
          post('failed');
        });"#);
    }
    let view=builder.with_url(assets::RENDERER_URL).build(&window).unwrap();
    let mut pending=std::collections::HashSet::new();
    events.run(move |event,_,control|{
        *control=ControlFlow::Wait;
        let dispatch=|m:Value|{let _=view.evaluate_script(&format!("window.__uniqueDispatch?.({m})"));};
        match event {
            Event::WindowEvent{event:WindowEvent::CloseRequested,..}=>*control=ControlFlow::Exit,
            Event::UserEvent(HostEvent::BackendStopped)=>{child.take();dispatch(protocol::event("backend-stopped",Value::Null));}
            Event::UserEvent(HostEvent::Message(m))=>{
                if m["type"]=="invoke-result" && !m["id"].as_u64().is_some_and(|id|pending.remove(&id)){return;}
                dispatch(m);
            }
            Event::UserEvent(HostEvent::Invoke(body))=>{
                let Ok(protocol::Invoke{id,channel,payload})=serde_json::from_str(&body) else{return};
                let result=match channel.as_str(){
                    "created"|"restored"|"failed" if smoke=>{println!("macOS guest: {channel}");*control=ControlFlow::Exit;return;}
                    "window-control"=>{match payload.as_str(){
                        Some("close")=>*control=ControlFlow::Exit,
                        Some("minimize")=>window.set_minimized(true),
                        Some("maximize")=>window.set_maximized(!window.is_maximized()),
                        _=>()
                    };Ok(json!(true))}
                    "window-is-maximized"=>Ok(json!(window.is_maximized())),
                    "window-drag"=>window.drag_window().map(|_|json!(true)).map_err(|e|e.to_string()),
                    "get-hardware-info"=>Ok(json!({"os":"macOS","arch":std::env::consts::ARCH})),
                    "updates-check"=>Ok(json!({"state":"disabled"})),
                    "audio-peak"=>Ok(json!(0)),
                    _ if !allowed(&channel)=>Ok(json!({"success":false,"error":"Unavailable in macOS guest preview"})),
                    _ if pending.len()>=128 || pending.contains(&id)=>Err("IPC busy".into()),
                    _=>match child.as_mut().ok_or_else(||"Backend stopped".to_string()).and_then(|b|b.invoke(&json!({"id":id,"channel":channel,"payload":payload}))){
                        Ok(())=>{pending.insert(id);return;}
                        Err(e)=>Err(e),
                    }
                };
                dispatch(protocol::reply(id,result));
            }
            Event::LoopDestroyed=>{child.take();}
            _=>()
        }
    });
}
#[test]
fn deny_non_guest_commands(){
    for key in ["auth-microsoft","spotify-connect","launch-game","open-directory","choose-file"]{assert!(!allowed(key));}
}
