const { chromium } = require(process.env.UNIQUE_PLAYWRIGHT_MODULE || 'playwright');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const root = path.resolve(__dirname, '..');
  const output = path.join(root, '.tools/interface-qa');
  fs.mkdirSync(output, { recursive: true });
  const profile = fs.mkdtempSync(path.join(root, '.tools/interface-qa-'));
  fs.mkdirSync(path.join(profile, 'roaming/minecraft-launcher/minecraft'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'roaming/minecraft-launcher/launcher-data.json'),
    JSON.stringify({ gameStorageRoot: path.join(profile, 'roaming/minecraft-launcher/minecraft') }));
  const backend = spawn(process.execPath, [...(process.argv.includes('--packs') ? ['--require','./scripts/pack-fixture.js'] : []),'webview2/node-backend.js'], {
    cwd: root, windowsHide: true, env: {
      ...process.env, UNIQUE_BACKEND_TRANSPORT: 'stdio', UNIQUE_WEBVIEW2_ROOT: root,
      APPDATA: path.join(profile, 'roaming'), LOCALAPPDATA: path.join(profile, 'local')
    }
  });
  const backendClosed = new Promise(resolve => backend.once('close', resolve));
  backend.stderr.resume();
  let page, browser, ready;
  const started = new Promise(resolve => { ready = resolve; });
  backendClosed.then(()=>{if(ready) ready(false);});
  const lines = createInterface({ input: backend.stdout });
  lines.on('line', line => {
    if (!line.startsWith('UNIQUE_RPC:')) return;
    const message = JSON.parse(line.slice(11));
    if (message.type === 'ready') ready(true);
    else if (page && !page.isClosed()) page.evaluate(message => window.__uniqueDispatch?.(message), message).catch(() => {});
  });
  const errors = [];
  try {
    assert(await Promise.race([started, new Promise((_, reject) => setTimeout(() => reject(Error('Backend startup timed out')), 15000).unref())]), 'Backend exited before ready');
    browser = await chromium.launch({ executablePath: process.env.UNIQUE_BROWSER || 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe', headless: true });
    await require('./check-microsoft-auth').checkMicrosoft(browser);
    page = await browser.newPage({ deviceScaleFactor: Number(process.env.UNIQUE_TEST_DPI || 1), viewport: { width: 1440, height: 900 } });
    page.on('pageerror', error => errors.push(error.message));
    await page.exposeFunction('nativeInvoke', async text => {
      const message = JSON.parse(text);
      const reply = result => page.evaluate(({ id, result }) => window.__uniqueDispatch({ type: 'invoke-result', id, ok: true, result }), { id: message.id, result });
      if(process.argv.includes('--packs')&&message.channel==='answer-logging-risk'){
        assert.equal(message.payload.accept,false);
        return reply({success:true});
      }
      if(process.argv.includes('--packs')&&message.channel==='launch-minecraft'){
        await page.evaluate(quick=>{window.qaQuick=quick;},message.payload.quick);
        return reply({success:false,code:'LAUNCH_CANCELLED'});
      }
      if (message.channel === 'mod-set-enabled' && message.payload?.name?.startsWith('fixture.jar')) {
        const enabled = message.payload.enabled;
        return reply({success:true,mod:{enabled,name:enabled ? 'fixture.jar' : 'fixture.jar.disabled'}});
      }
      if (message.channel === 'mod-delete-schedule' && message.payload?.name === 'fixture.jar') return reply({success:true,token:'qa-delete'});
      if (message.channel === 'auth-current-session') return reply({ success: false });
      if (message.channel === 'choose-directory' && process.argv.includes('--packs')) return reply({path:path.join(profile,'source'),name:'source'});
      if (message.channel === 'window-is-maximized') return reply(false);
      if (message.channel === 'get-hardware-info') return reply({ totalMemoryMb: 16384 });
      if (message.channel === 'wallpaper-engine-scenes') return reply({ available: false, scenes: [] });
      if (message.channel === 'streamer-mode') return reply({ success: true, enabled: false });
      backend.stdin.write(text + '\n');
    });
    await page.addInitScript(() => { window.__UNIQUE_RUST__ = true; window.ipc = { postMessage: message => { void window.nativeInvoke(message); } }; });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'unique.localhost') return route.abort();
      const relative = decodeURIComponent(url.pathname).slice(1);
      const file = path.resolve(root, relative);
      if (!file.startsWith(root + path.sep) || (!relative.startsWith('renderer/') && relative !== 'unique.png')) return route.abort();
      const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ttf': 'font/ttf' }[path.extname(file)];
      return route.fulfill({ path: file, contentType: mime });
    });
    await page.goto('http://unique.localhost/renderer/index.html');
    await page.locator('#startup-screen').waitFor({ state: 'hidden' });
    await page.evaluate(() => document.fonts.ready);
    const capture = async name => {
      if (process.argv.includes('--no-screenshots')) return;
      await page.mouse.move(1439, 899);
      await page.waitForTimeout(180);
      await page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' });
    };
    await capture('auth');
    if(process.argv.includes('--packs')){
      const report=await page.evaluate(async()=>{
        const el=document.getElementById('guest-button');
        const original=document.documentElement.lang;
        const seen=[];
        for(const lang of ['de','fr','nl','kk','uk','ru','en','es']){
          document.documentElement.lang=lang;
          localizer.refresh();
          await new Promise(resolve=>requestAnimationFrame(resolve));
          const [key,row]=Object.entries(window.extraTranslations).find(([,row])=>row.en==='Play offline');
          const expected=row[lang]||key;
          if(!el.textContent.includes(expected)||el.scrollWidth>el.clientWidth+1)throw Error(lang+' '+el.textContent);
          seen.push(lang);
        }
        document.documentElement.lang=original;
        localizer.refresh();
        return seen;
      });
      console.log('Guest button language round trip',report);
    }
    await page.fill('#guest-nick', 'Explorer');
    await page.click('#guest-button');
    await page.locator('#launcher-screen').waitFor({ state: 'visible' });
    page.on('dialog', async dialog => { errors.push(`Unexpected native dialog: ${dialog.message()}`); await dialog.dismiss(); });
    await page.waitForFunction(() => currentSettings && systemInfo);
    if(process.argv.includes('--languages')){
      const targets={main:'.rail-button[data-section=main]',library:'#rail-open-library',create:'#rail-create-instance',profile:'#active-user',settings:'.rail-button[data-section=settings]'};
      await page.setViewportSize({width:1024,height:650});
      for(const lang of ['ru','en','es','de','fr','nl','kk','uk']){
        const audit=async section=>{
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          const result=await page.evaluate(()=>{
            const visible=el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden';
            const labels=[...document.querySelectorAll('.rail-button,.settings-tab,.back-button,button.primary-button')].filter(visible);
            return {section:launcherScreen.dataset.activeSection,lang:document.documentElement.lang,
              overflow:labels.filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.id||el.dataset.settingsTab||el.dataset.section||el.className),
              untranslated:[...new Set(document.body.innerText.split('\n').map(t=>t.trim()).filter(t=>/[А-Яа-я]/.test(t)&&t.length<160))]};
          });
          assert.equal(result.section,section);assert.equal(result.lang,lang);
          assert.deepEqual(result.overflow,[],lang+' '+section);
          if(['de','fr','nl','en','es'].includes(lang)){
            const left=result.untranslated.filter(t=>!['Русский','Қазақша','Українська'].includes(t));
            assert.deepEqual(left,[],lang+' '+section);
          }
        };
        await page.click(targets.settings);
        await page.click('[data-settings-tab=custom]');
        await page.selectOption('#language-select',lang,{force:true});
        await page.waitForFunction(async lang=>document.documentElement.lang===lang&&(await window.api.getSettings({nickname:activeUser.nickname})).language===lang,lang);
        for(const tab of ['custom','info','game','horizon','debug','experiments']){
          await page.click('[data-settings-tab='+tab+']');await audit('settings');
        }
        for(const section of ['main','library','create','profile']){
          await page.click(targets[section]);await audit(section);
        }
        const progress=await page.evaluate(()=>{
          if(document.documentElement.lang==='ru')renderDownloadProgress({id:'locale-test',received:2097152,total:8388608});
          const text=document.getElementById('download-amount').textContent;
          if(document.documentElement.lang==='uk')renderDownloadProgress({id:'locale-test',state:'done'});
          return text;
        });
        const expected=await page.evaluate(lang=>{
          const fmt=new Intl.NumberFormat(lang,{minimumFractionDigits:1});
          return fmt.format(2)+' / '+fmt.format(8)+' ';
        },lang);
        assert(progress.startsWith(expected),lang+' '+progress+' expected '+expected);
        console.log('PASS navigation',lang);
      }
      assert.deepEqual(errors,[]);return;
    }
    if(process.argv.includes('--packs')){
      const initial=await page.evaluate(()=>currentSettings.language);
      for(const lang of ['de','fr','nl','kk','uk','en','es','ru',initial]){
        await page.evaluate(lang=>{
          const select=document.getElementById('language-select');
          select.value=lang;
          select.dispatchEvent(new Event('change',{bubbles:true}));
        },lang);
        await page.waitForFunction(async lang=>document.documentElement.lang===lang &&
          (await window.api.getSettings({nickname:activeUser.nickname})).language===lang,lang,{timeout:4000});
        for(const level of ['affected','unknown']){
          await page.evaluate(level=>window.__uniqueDispatch({type:'event',channel:'launch-progress',data:{
            stage:'logging-risk',nonce:'fixture',risk:{level,version:'2.14.1',cve:'CVE-2021-44228'}
          }}),level);
          await page.waitForSelector('#action-dialog[open]');
          assert(await page.evaluate(({level,lang})=>{
            const text=document.getElementById('action-dialog-message');
            const key=level==='affected'?'affectedVersion':'unknownVersion';
            const expected=window.launcherMessages.message(lang,key);
            return text.textContent.includes(expected.trim())&&text.scrollWidth<=text.clientWidth+1&&
              text.textContent.includes(window.launcherMessages.message(lang,'riskAdvice'))&&
              text.textContent.includes('2.14.1')===(level==='affected');
          },{level,lang}),lang+' '+level);
          await page.click('#action-dialog-cancel');
        }
      }
      console.log('PASS eight languages through settings and backend');
      const failures=await page.evaluate(async()=>{
        for(let i=0;i<25;i++)await new Promise(resolve=>requestAnimationFrame(resolve));
        const original=structuredClone(currentSettings), failures=[];
        const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
        const accent=()=>getComputedStyle(document.body).getPropertyValue('--accent').trim();
        const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
        ctx.fillStyle='#ea327a';ctx.fillRect(0,0,canvas.width,canvas.height);
        for(const theme of ['oled','deep','light','cosmic']){
          currentSettings.appearance.theme=theme;
          currentSettings.appearance.season=theme==='oled'?'winter':'normal';
          currentSettings.experiments.spotifyTheme=theme!=='cosmic';
          applySettingsToUi();
          if(theme==='cosmic'){
            document.querySelector('[data-personal="economy"]').checked=true;
            previewDetails();
          }
          experiments.updateTrack(theme==='cosmic'?null:{playing:true,coverUrl:canvas.toDataURL()});
          for(let i=0;i<30&&!experiments.color&&theme!=='cosmic';i++)await frame();
          if(theme!=='cosmic'&&!experiments.color)throw Error('Fixture did not load');
          const expected=accent(),season=document.body.dataset.season;
          if(theme!=='cosmic'&&expected!==experiments.color)throw Error('Unexpected adaptive accent '+expected);
          if(theme==='cosmic'&&!document.body.classList.contains('economy'))throw Error('Economy disabled');
          for(let i=0;i<6;i++){
            document.getElementById('sidebar-toggle').click();
            const samples=[accent()];
            for(let n=0;n<(i<2?10:1);n++){await frame();samples.push(accent());}
            if(document.body.dataset.season!==season||samples.some(x=>x!==expected))failures.push([theme,i,expected,...new Set(samples)]);
          }
        }
        experiments.updateTrack(null);
        currentSettings=original;applySettingsToUi();await saveSettings();
        return failures;
      });
      console.log('Sidebar palette deviations',failures.slice(0,2));
      assert.equal(failures.length,0);
    }
    assert.equal(await page.locator('#space-canvas').evaluate(canvas => canvas.width * canvas.height), 0);
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--accent').trim()), '#80ce86');
    if (process.argv.includes('--packs')) {
      page.setDefaultTimeout(8000);
      const result = await page.evaluate(async()=>{
        const r=await window.api.installModrinthModpack({nickname:activeUser.nickname,sessionToken:activeUser.sessionToken,
          projectId:'TestPack',versionId:'PackA',minecraftVersion:'1.20.1',loader:'fabric'});
        if(r.success) await loadBuildInstances();
        return {success:r.success,error:r.error,id:r.instance?.id};
      });
      assert(result.success,result.error);
      const folder=path.join(profile,'roaming/minecraft-launcher/minecraft/instances',
        require('node:crypto').createHash('sha256').update('Explorer').digest('hex').slice(0,24),result.id);
      const installed = ()=>fs.readFileSync(path.join(folder,'mods/tool.jar'),'utf8');
      assert.equal(installed(),'fixture PackA');
      fs.mkdirSync(path.join(folder,'saves'),{recursive:true});
      fs.writeFileSync(path.join(folder,'saves/world.txt'),'keep');
      await page.click('#rail-open-library');
      await page.locator('.instance-crashes').first().click();
      await page.waitForSelector('#action-dialog[open]');
      assert(await page.evaluate(()=>document.querySelector('#action-dialog-message').textContent===messageForUI('noCrashes')));
      assert.equal(await page.inputValue('#test-mod'),'tool.jar');
      await page.click('#action-dialog-cancel');
      const open = async()=>{await page.click('.pack-versions');await page.waitForSelector('#action-dialog[open]');};
      await open();
      assert((await page.innerText('#build-check-results')).includes('Changes PackB'), await page.innerText('#action-dialog'));
      await page.click('#action-dialog-cancel');
      assert.equal(installed(),'fixture PackA');
      for(const v of ['PackB','PackA']){
        await open();
        await page.click('#action-dialog-confirm');
        await page.waitForSelector('#action-dialog[open] #action-dialog-cancel[hidden]',{state:'attached'});
        assert.equal(installed(),'fixture '+v,await page.innerText('#action-dialog'));
        assert.equal(fs.readFileSync(path.join(folder,'config/tool.txt'),'utf8'),'fixture '+v);
        assert.equal(fs.readFileSync(path.join(folder,'saves/world.txt'),'utf8'),'keep');
        await page.click('#action-dialog-confirm');
      }
      // Pre-manifest instance: a project reference must not enable pack-apply.
      await page.evaluate(() => {
        const pack=buildInstances.find(i=>i.modrinthProjectId==='TestPack');
        buildInstances.unshift({...pack,id:'legacyFixture',name:'Legacy'});
        renderInstanceList();
      });
      await page.click('.pack-versions[data-instance-id="legacyFixture"]');
      await page.waitForSelector('#action-dialog[open]');
      assert(await page.evaluate(()=>document.querySelector('#action-dialog-message').textContent.includes(messageForUI('packReadOnly'))));
      assert.match(await page.innerText('#build-check-results'),/PackB/);
      assert.equal(await page.locator('#action-dialog input').count(),0);
      await page.click('#action-dialog-confirm');
      await page.evaluate(()=>loadBuildInstances());
      assert.equal(installed(),'fixture PackA');
      const externalRoot=path.join(profile,'source');
      fs.mkdirSync(path.join(externalRoot,'mods'),{recursive:true});
      fs.writeFileSync(path.join(externalRoot,'profile.json'),JSON.stringify({name:'Compare me',game_version:'1.20.1',loader:'fabric',loader_version:'0.16.0'}));
      fs.writeFileSync(path.join(externalRoot,'mods/other.jar.disabled'),'fixture');
      await page.click('#rail-create-instance');
      await page.click('[data-creation-tab="import"]');
      await page.click('#import-existing-instance');
      await page.waitForSelector('#action-dialog[open]');
      assert((await page.innerText('#action-dialog')).includes('Compare me'));
      await page.click('#action-dialog-cancel');
      assert.equal(await page.evaluate(()=>buildInstances.length),1);
      await page.click('#import-existing-instance');
      await page.click('#action-dialog-confirm');
      await page.waitForFunction(()=>buildInstances.length===2);
      const id=await page.locator('.instance-favorite').first().getAttribute('data-instance-id');
      const star=page.locator('.instance-favorite[data-instance-id="'+id+'"]');
      const originalStar=await star.getAttribute('aria-pressed');
      for(const expected of [String(originalStar!=='true'),originalStar]){
        await star.click();
        await page.waitForFunction(({id,expected})=>document.querySelector('.instance-favorite[data-instance-id="'+id+'"]')?.getAttribute('aria-pressed')===expected,{id,expected},{timeout:3000});
        assert.equal(await page.locator('#action-dialog[open]').count(),0);
      }
      console.log('PASS star toggles independently from Quick Play');
      const favorite=page.locator('.instance-server[data-instance-id="'+id+'"]');
      await favorite.click();
      await page.locator('#action-dialog input').nth(0).fill('QA server');
      await page.locator('#action-dialog input').nth(1).fill('example.org');
      await page.click('#action-dialog-confirm');
      await favorite.click();
      await page.waitForFunction(()=>document.querySelector('#action-dialog select')?.value==='play');
      assert.equal(await page.locator('#action-dialog input').nth(1).inputValue(),'example.org');
      const favoriteId=await favorite.getAttribute('data-instance-id');
      await page.click('#action-dialog-confirm');
      await page.waitForFunction(()=>window.qaQuick||document.querySelector('#action-dialog[open]'));
      if(!await page.evaluate(()=>window.qaQuick))await page.click('#action-dialog-confirm');
      await page.waitForFunction(()=>window.qaQuick&&!launchActive);
      assert.deepEqual(await page.evaluate(()=>window.qaQuick),{id:favoriteId,host:'example.org',port:25565});
      console.log('PASS favorite binding through launch button, stopping before network/game');
      await page.click('#rail-open-library');
      fs.writeFileSync(path.join(folder,'options.txt'),'lang:fr_fr\n');
      const targetId=await page.evaluate(()=>buildInstances.find(i=>i.name==='Compare me').id);
      await page.click('#shared-manager');
      await page.selectOption('#sync-source',result.id);
      await page.locator('[data-sync-target="'+targetId+'"]').check();
      await page.check('[data-sync-group=language]');
      await page.click('#action-dialog-confirm');
      await page.waitForSelector('#action-dialog[open] #action-dialog-cancel[hidden]',{state:'attached'});
      await page.click('#action-dialog-confirm');
      const shared=page.locator('.instance-share[data-instance-id="'+targetId+'"]');
      await shared.click();
      assert(await page.locator('#action-dialog input[type=checkbox]').nth(3).isChecked());
      await page.locator('.sync-exceptions summary').click();
      await page.locator('#action-dialog input[type=checkbox]').first().check();
      await page.locator('.sync-exceptions input[value=gamma]').check();
      await page.click('#action-dialog-confirm');
      await shared.click();
      await page.waitForSelector('.sync-exceptions',{state:'attached'});
      assert(await page.locator('.sync-exceptions input[value=gamma]').isChecked());
      await page.waitForSelector('#action-dialog[open] select option[value=restore]',{state:'attached'});
      assert(await page.locator('#action-dialog input[type=checkbox]').nth(3).isChecked());
      await page.locator('#action-dialog select').first().selectOption('disable');
      await page.click('#action-dialog-confirm');
      await shared.click();
      await page.waitForSelector('#action-dialog[open] input[type=checkbox]');
      assert(!await page.locator('#action-dialog input[type=checkbox]').nth(3).isChecked());
      console.log('PASS shared options capture, reopen and disable via GUI/IPC');
      await page.waitForSelector('#action-dialog:not([hidden])');
      assert((await page.innerText('#action-dialog')).includes('Minecraft'));
      await page.click('#action-dialog-cancel');
      await page.locator('.instance-compare').first().click();
      await page.click('#action-dialog-confirm');
      await page.waitForFunction(()=>document.getElementById('action-dialog').innerText.includes('other.jar'));
      assert((await page.innerText('#action-dialog')).includes('tool.jar'));
      await page.click('#action-dialog-confirm');
      await page.keyboard.press('Control+f');
      assert(await page.evaluate(()=>document.activeElement.id==='instance-search'));
      await page.fill('#instance-search','fabric Compare 1.20.1');
      assert.equal(await page.locator('.instance-card').count(),1);
      await page.fill('#instance-search','Compare me');
      assert.equal(await page.locator('.instance-card').count(),1);
      await page.locator('.instance-content[data-content="mods"]').first().click();
      await page.waitForSelector('#modrinth-installed-mods .mod-toggle');
      await page.keyboard.press('Control+f');
      assert(await page.evaluate(()=>document.activeElement.id==='local-mod-search'));
      await page.fill('#local-mod-search','other отключен fabric');
      assert.equal(await page.locator('#modrinth-installed-mods .mod-toggle:visible').count(),1);
      await page.fill('#local-mod-search','activado');
      assert.equal(await page.locator('#modrinth-installed-mods .mod-toggle:visible').count(),0);
      await page.fill('#local-mod-search','desactivado');
      assert.equal(await page.locator('#modrinth-installed-mods .mod-toggle:visible').count(),1);
      await page.fill('#local-mod-search','no such jar');
      assert.equal(await page.locator('#modrinth-installed-mods .mod-toggle:visible').count(),0);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#modrinth-installed-mods .mod-toggle:visible').count(),1);
      const stress=await page.evaluate(()=>{
        const target=modrinthInstalledMods, original=[...target.children];
        const economy=document.body.classList.contains('economy');
        const id=getActiveBuildInstance().id;
        const filter=value=>{
          localModSearch.value=value;
          localModSearch.dispatchEvent(new Event('input',{bubbles:true}));
          return target.querySelectorAll('li:not([hidden])').length;
        };
        try {
          document.body.classList.add('economy');
          renderInstalledModsList(target,Array.from({length:1000},(_,i)=>({
            modId:'stress'+i,name:'sample'+i+'.jar',enabled:i%2===0,sizeMb:'1',
            displayName:'Длинное название Long mod title '.repeat(6)+i
          })));
          const counts=[filter('disabled fabric'),filter('enabled название long'),filter('stress999 disabled 1.20.1')];
          const row=target.lastElementChild;
          const fits=row.scrollWidth<=row.clientWidth+1 && row.clientWidth>0;
          const blocked=updateAllMods.disabled;
          counts.push(filter('not-found-fixture'),filter(''));
          return {counts,blocked,fits,same:id===getActiveBuildInstance().id};
        }finally{
          target.replaceChildren(...original);
          document.body.classList.toggle('economy',economy);
          filter('');
        }
      });
      assert.deepEqual(stress,{counts:[500,500,1,0,1000],blocked:true,fits:true,same:true});
      console.log('PASS economy search across 1000 mods and long bilingual names');
      console.log('PASS Ctrl+F filters active instance and local mods, Escape resets');
      await page.evaluate(()=>window.__uniqueDispatch({type:'event',channel:'game-crashed',data:{code:1,instanceId:currentSettings.activeInstanceId,diagnosis:{kind:'memory',confidence:'confirmed',signature:'java.lang.OutOfMemoryError'}}}));
      await page.waitForSelector('#game-crash-screen[open]');
      assert((await page.innerText('#crash-details')).includes('OutOfMemoryError'));
      await page.click('#close-game-crash');
      await page.click('#rail-open-library');
      await page.fill('#instance-search','');
      await page.locator('.instance-crashes[data-instance-id="'+result.id+'"]').click();
      await page.waitForSelector('#test-mod');
      await page.click('#action-dialog-confirm');
      await page.waitForFunction(()=>document.querySelector('#action-dialog[open] #action-dialog-title')?.textContent==='tool.jar');
      await page.click('#action-dialog-confirm');
      await page.waitForFunction(()=>buildInstances.length===3,null,{timeout:5000});
      const testId=await page.evaluate(()=>currentSettings.activeInstanceId);
      const clone=path.join(path.dirname(folder),testId);
      assert.equal(fs.readFileSync(path.join(clone,'mods/tool.jar.disabled'),'utf8'),installed());
      assert(!fs.existsSync(path.join(clone,'saves')));
      for (const kind of ['Prism','CurseForge']) {
        const prism=kind==='Prism';
        const root=path.join(profile,'source');
        fs.renameSync(root,path.join(profile,'previous-'+kind));
        const data=prism?path.join(root,'.minecraft'):root;
        fs.mkdirSync(path.join(data,'mods'),{recursive:true});
        fs.writeFileSync(path.join(data,'mods/local.jar.disabled'),kind);
        fs.writeFileSync(path.join(data,'launcher_accounts.json'),'private fixture');
        if(prism){
          fs.writeFileSync(path.join(root,'instance.cfg'),'name=Prism');
          fs.writeFileSync(path.join(root,'mmc-pack.json'),JSON.stringify({components:[
            {uid:'net.minecraft',version:'1.20.1'},{uid:'net.fabricmc.fabric-loader',version:'0.16.0'}
          ]}));
        }else{
          fs.writeFileSync(path.join(root,'minecraftinstance.json'),JSON.stringify({
            name:kind,gameVersion:'1.20.1',baseModLoader:{name:'forge-47.2.0'}
          }));
        }
        await page.click('#rail-create-instance');
        await page.click('[data-creation-tab="import"]');
        await page.click('#import-existing-instance');
        await page.waitForSelector('#action-dialog[open]');
        assert((await page.innerText('#action-dialog')).includes(kind));
        await page.click('#action-dialog-confirm');
        await page.waitForFunction(name=>buildInstances.some(i=>i.name===name),kind,{timeout:5000});
        const item=await page.evaluate(name=>buildInstances.find(i=>i.name===name),kind);
        assert.equal(item.loader,prism?'fabric':'forge');
        assert.equal(item.loaderVersion,prism?'0.16.0':'47.2.0');
        const dest=path.join(path.dirname(folder),item.id);
        for(const dir of [data,dest])assert.equal(fs.readFileSync(path.join(dir,'mods/local.jar.disabled'),'utf8'),kind);
        assert(!fs.existsSync(path.join(dest,'launcher_accounts.json')));
        console.log('PASS GUI import',kind);
      }
      console.log('PASS isolated test copy with one disabled mod and no worlds');
      console.log('PASS cancelled import, folder import, comparison and crash summary via GUI');
      assert.deepEqual(errors,[]);
      console.log('PASS pack install, cancel, exact update, rollback and preserved user files via GUI/IPC');
      return;
    }
    await page.click('#rail-create-instance');
    await page.waitForFunction(() => fields.instanceVersion.options.length > 1);
    const originalVersion = await page.inputValue('#instance-version');
    await page.selectOption('#instance-version', '1.16.5', { force: true });
    assert.match(await page.innerText('#creator-advice'), /CVE-2021-44228/);
    await page.selectOption('#instance-version', originalVersion, { force: true });
    await page.fill('#instance-name', 'Лесной мир');
    await capture('create');
    await page.click('#create-instance');
    await page.waitForFunction(() => document.querySelector('#instance-list').textContent.includes('Лесной мир'));
    await page.locator('#instance-list').waitFor({ state: 'visible' });
    await capture('library');
    await page.locator('.instance-edit').first().click();
    await page.locator('#instance-editor').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#instance-editor-favorite').evaluate(input => getComputedStyle(input).appearance), 'checkbox');
    await page.check('#instance-editor-favorite');
    assert(await page.isChecked('#instance-editor-favorite'));
    await capture('editor');
    await page.click('#instance-editor-cancel');
    assert.equal(await page.locator('.instance-rail-name').first().textContent(), 'Лесной мир');
    await page.locator('[data-section="main"]:visible').first().click();
    await capture('home');
    if (process.argv.includes('--dropdowns')) {
      const geometry = () => page.evaluate(() => [...document.querySelectorAll('.window-titlebar,.window-drag-region,.window-controls,.window-controls button')].map(el => {
        const {x,y,width,height} = el.getBoundingClientRect();
        return [x,y,width,height];
      }));
      for (const width of [1920, 1440, 1120, 1000]) {
        await page.setViewportSize({ width, height: width === 1920 ? 1080 : width === 1440 ? 900 : width === 1120 ? 720 : 650 });
        for (const [section, select] of [['settings','java-runtime'],['profile','skin-model']]) {
          await page.evaluate(name => setLauncherSection(name), section);
          if (section === 'settings') await page.click('[data-settings-tab="game"]');
          const button = page.locator('[data-select-id="' + select + '"] .custom-select-button');
          await button.scrollIntoViewIfNeeded();
          await page.waitForTimeout(400);
          if (section === 'profile') {
            for (const name of ['ОченьДлинноеИмяСкина','SkinWithAnExtremelyLongName']) {
              assert(await page.locator('#skin-name').evaluate((label, name) => {
                label.textContent = name.repeat(4) + '.png';
                const r = label.getBoundingClientRect(), parent = label.parentElement.getBoundingClientRect();
                return r.left >= parent.left && r.right <= parent.right && r.bottom <= parent.bottom;
              }, name));
            }
            await button.scrollIntoViewIfNeeded();
          }
          const before = await geometry();
          const anchor = await button.boundingBox();
          await capture(select + width + '-before');
          await button.click();
          await page.waitForTimeout(300);
          await capture(select + width + '-after');
          console.log(select, width, JSON.stringify(before), JSON.stringify(await geometry()));
          assert.deepEqual(await geometry(), before);
          assert.deepEqual(await button.boundingBox(), anchor);
          await page.evaluate(() => closeCustomSelects());
        }
      }
      return;
    }
    const calendar = await page.evaluate(() => [[2026,9,16],[2026,9,17],[2026,10,2],[2026,10,3],[2026,11,1],[2027,0,10],[2027,0,11]].map(args => seasonAt(new Date(...args))));
    assert.deepEqual(calendar.map(value => value.name), ['normal','halloween','halloween','normal','winter','winter','normal']);
    assert.equal(calendar[4].key, calendar[5].key);
    await page.click('#active-user');
    await page.fill('#profile-twitch', 'https://twitch.tv.evil.invalid/test');
    await page.locator('#profile-twitch').blur();
    assert(await page.locator('#profile-message').textContent());
    await page.fill('#profile-twitch', 'https://twitch.tv/test_fixture');
    await page.waitForFunction(() => currentProfile?.twitchUrl === 'https://twitch.tv/test_fixture');
    assert.equal((await page.evaluate(() => window.api.getProfile({nickname:activeUser.nickname}))).profile.twitchUrl,'https://twitch.tv/test_fixture');
    const changeSeason = async value => {
      await page.click('[data-section="settings"]:visible');
      await page.click('[data-settings-tab="custom"]');
      await page.click('[data-select-id="season-theme"] .custom-select-button');
      await page.click(`[data-select-id="season-theme"] [data-value="${value}"]`);
      await page.waitForFunction(season => document.body.dataset.season === season, value);
      const saved = await page.evaluate(() => window.api.getSettings({ nickname: activeUser.nickname }));
      assert.equal(saved.appearance.newYear, value === 'winter');
      if (value === 'winter') {
        await page.locator('#snow-speed').press('ArrowRight');
        await page.waitForFunction(() => document.body.dataset.snowSpeed === '125');
        assert.equal((await page.evaluate(() => window.api.getSettings({ nickname: activeUser.nickname }))).appearance.snowSpeed, 125);
        await page.locator('#snow-speed').press('ArrowLeft');
        await page.waitForFunction(() => document.body.dataset.snowSpeed === '100');
      }
      await page.locator('[data-section="main"]:visible').first().click();
    };
    await changeSeason('halloween');
    await changeSeason('winter');
    await page.evaluate(() => {
      const current = getAppearanceFromFields();
      for (const theme of ['deep','oled','contrast','light','cosmic']) {
        applyAppearance({ ...current, theme });
        if (document.body.dataset.theme !== theme || document.body.dataset.season !== 'winter') throw Error(theme);
      }
      applyAppearance(current);
    });
    const logo = () => page.locator('.titlebar-icon-wrap img:visible').evaluate(img => getComputedStyle(img).content);
    assert.match(await logo(), /unique-winter\.svg/);
    await page.waitForTimeout(1250);
    await capture('home-winter');
    await page.evaluate(() => renderDownloadProgress({ id: 'preview', name: 'Temurin-21.zip', received: 25, total: 100 }));
    const banner = await page.locator('#download-banner').boundingBox();
    const title = await page.locator('.window-titlebar').boundingBox();
    assert(banner.y >= title.y && banner.y + banner.height <= title.y + title.height);
    assert.equal(await page.locator('#download-meter').getAttribute('value'), '25');
    await capture('title-progress');
    await page.evaluate(() => renderDownloadProgress({ id: 'preview', state: 'done' }));
    await page.locator('#download-banner').waitFor({ state: 'hidden' });
    const snow = page.locator('#winter-snow');
    const aurora = () => page.locator('.wallpaper-preview').evaluate(el => getComputedStyle(el, '::after').animationName);
    const pixels = () => snow.evaluate(canvas => canvas.toDataURL());
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForTimeout(150);
    assert.equal(await aurora(), 'none');
    const still = await pixels();
    await page.waitForTimeout(180);
    assert((await pixels()) === still, 'snow stays still with reduced motion');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.equal(await aurora(), 'northern-lights');
    await page.waitForTimeout(150);
    assert((await pixels()) !== still, 'snow resumes');
    const hero = await page.locator('.wallpaper-preview').boundingBox();
    const depth = () => snow.evaluate((canvas, { x, y, width }) => {
      const scale = canvas.width / innerWidth;
      const row = canvas.getContext('2d').getImageData(x * scale, (y - 1) * scale, width * scale, 1).data;
      return row.filter((v, i) => i % 4 === 3 && v > 150).length;
    }, hero);
    await page.mouse.move(hero.x + 30, hero.y - 2);
    await page.mouse.down();
    await page.mouse.move(hero.x + 230, hero.y - 2, {steps:32});
    await page.mouse.up();
    await page.waitForTimeout(650);
    await capture('sculpted');
    assert(await snow.evaluate((canvas,hero) => {
      const s = canvas.width / innerWidth;
      const data = canvas.getContext('2d').getImageData(hero.x*s,(hero.y-48)*s,hero.width*s,48*s).data;
      return data.some((v,i) => i%4===0 && v>180 && data[i+1]<110 && data[i+2]<130);
    },hero), 'snowman scarf is visible');
    const beforeBrush = await depth();
    assert(beforeBrush > 40, 'snow on top of the card');
    await page.mouse.move(hero.x, hero.y);
    await page.mouse.move(hero.x + hero.width, hero.y, { steps: 30 });
    await page.waitForTimeout(70);
    assert(await depth() < beforeBrush / 2, 'cursor removes snow');
    await page.click('#sidebar-toggle');
    await page.waitForFunction(() => currentSettings.appearance.sidebarCollapsed === true);
    await page.waitForTimeout(320);
    await capture('sidebar-snow');
    await page.click('#sidebar-toggle');
    await page.waitForFunction(() => currentSettings.appearance.sidebarCollapsed === false);
    await page.click('#rail-open-library');
    await page.locator('[data-section="main"]:visible').first().click();
    await page.waitForTimeout(300);
    assert(await depth() < beforeBrush / 2, 'returning to a section starts with a clear card');
    await changeSeason('normal');
    assert.equal(await logo(), 'normal');
    assert.equal(await aurora(), 'none');
    assert.equal(await snow.evaluate(canvas => canvas.width), 0);
    await page.evaluate(() => {
      document.getElementById('clear-log').click();
      appendLog('First line /home/synthetic-user/mods/demo.jar test@example.org Bearer private-example');
      appendLog({ level: 'debug', message: 'Hidden line' });
      appendLog({ level: 'warn', message: 'Warning line' });
    });
    await page.waitForSelector('#launch-log .log-warn');
    await page.locator('#launch-log .log-warn').first().click({ button: 'right' });
    assert.equal(await page.locator('#log-menu:popover-open button').count(), 3);
    await page.click('#log-select-all');
    const selectionText=await page.evaluate(() => getSelection().toString());
    assert.match(selectionText,/First line .*demo\.jar/);
    assert.doesNotMatch(selectionText,/synthetic-user|test@example|private-example/);
    await page.locator('#launch-log .log-warn').first().click({ button: 'right' });
    assert(await page.isEnabled('#log-copy-selection'));
    await page.keyboard.press('Escape');
    assert(await page.isHidden('#log-menu'));
    const firstLine = await page.locator('#launch-log .log-info').first().elementHandle();
    await page.evaluate(() => appendLog('Last line'));
    await page.waitForFunction(() => launchLog.textContent.includes('Last line'));
    assert(await firstLine.evaluate(node => node === launchLog.firstChild));
    assert.equal(await page.locator('#launch-log .log-debug').count(), 0);
    await page.check('[data-log-level="debug"]');
    assert.equal(await page.locator('#launch-log .log-debug').count(), 1);
    await page.uncheck('[data-log-level="debug"]');
    assert.equal(await page.locator('#launch-log .log-debug').count(), 0);
    await capture('log');
    await page.evaluate(() => { for (let i = 0; i < 500; i++) appendLog('Line ' + i); });
    await page.waitForFunction(() => launchLog.childElementCount === 400);
    assert.equal(await page.locator('#launch-log span').first().textContent(), '[INFO] Line 100\n');
    await page.click('#clear-log');
    assert(await page.isDisabled('#copy-launch-log'));
    const instanceMotion = await page.evaluate(async () => {
      const original = getActiveBuildInstance();
      const created = await window.api.createBuildInstance({ nickname: activeUser.nickname, name: 'Тест анимации', minecraftVersion: original.minecraftVersion, loader: original.loader, source: 'custom' });
      if (!created.success) throw Error(created.error);
      await loadBuildInstances();
      let frames;
      const animate = wallpaperPreview.animate;
      wallpaperPreview.animate = function (keyframes, options) { frames = keyframes; return animate.call(this, keyframes, options); };
      try { await selectBuildInstance(original.id); }
      finally { wallpaperPreview.animate = animate; }
      await window.api.deleteBuildInstance({ nickname: activeUser.nickname, instanceId: created.instance.id });
      await loadBuildInstances();
      return { frames, name: document.getElementById('launch-instance-name').textContent };
    });
    assert.match(instanceMotion.frames[0].transform, /translateX/);
    assert.equal(instanceMotion.name, 'Лесной мир');
    await page.click('#check-build');
    await page.locator('#action-dialog[open]').waitFor();
    assert.match(await page.innerText('#action-dialog-message'), /Лесной мир/);
    assert.match(await page.innerText('#build-check-results'), /Java/);
    await capture('check-java');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      const instance = getActiveBuildInstance();
      window.testOriginalVersion = instance.minecraftVersion;
      instance.minecraftVersion = '1.16.5';
      renderSelectedInstanceHeader();
      renderLaunchButton();
    });
    assert.match(await page.innerText('#version-warning'), /CVE-2021-44228/);
    await page.click('#check-build');
    await page.locator('#action-dialog[open]').waitFor();
    assert.match(await page.innerText('#build-check-results'), /конфигурацию Mojang/);
    await page.keyboard.press('Escape');
    await page.click('#launch-button');
    await page.locator('#action-dialog[open]').waitFor();
    assert.match(await page.innerText('#action-dialog-message'), /Log4j/);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'action-dialog-cancel');
    await capture('version-advice');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      if (launchActive) throw Error('Cancelled launch started');
      getActiveBuildInstance().minecraftVersion = window.testOriginalVersion;
      renderSelectedInstanceHeader();
      renderLaunchButton();
    });
    await page.click('#home-instance-content');
    await page.locator('.mods-panel').waitFor({ state: 'visible' });
    await capture('content');
    await page.evaluate(() => renderInstalledModsList(modrinthInstalledMods,[{name:'fixture.jar',sizeMb:1,enabled:true}]));
    const testToggle = page.locator('#modrinth-installed-mods .mod-toggle').first();
    for (const enabled of [false,true]) {
      await testToggle.click();
      await page.waitForFunction(value => document.querySelector('#modrinth-installed-mods .mod-toggle')?.getAttribute('aria-checked') === String(value),enabled);
      await page.waitForTimeout(180);
    }
    await page.click('#modrinth-installed-mods .mod-delete');
    await page.click('#action-dialog-confirm');
    await page.waitForSelector('#modrinth-installed-mods .pending-delete');
    await page.waitForSelector('#modrinth-installed-mods .pending-delete',{state:'detached',timeout:8500});
    await page.click('#browse-content-catalog');
    await capture('modrinth-overlay');
    await page.click('#close-content-catalog');
    await page.click('[data-section="settings"]:visible');
    await page.click('[data-settings-tab="game"]');
    const indicatorFrames = await page.evaluate(() => {
      syncSettingsIndicator(false);
      setSettingsTab('debug');
      const moving = document.querySelector('.settings-indicator').getAnimations()[0];
      const right = moving.effect.getKeyframes()[0].transform;
      moving.finish();
      setSettingsTab('info');
      const left = document.querySelector('.settings-indicator').getAnimations()[0].effect.getKeyframes()[0].transform;
      setSettingsTab('game');
      return { right, left };
    });
    assert.match(indicatorFrames.right, /translate\(-/);
    assert.match(indicatorFrames.left, /translate\([1-9]/);
    await capture('settings');
    await page.click('[data-settings-tab="custom"]');
    await capture('custom');
    await page.check('#star-background');
    await page.waitForFunction(() => currentSettings.appearance.starBackground === true && document.querySelector('#space-canvas').width > 0);
    const saved = await page.evaluate(() => window.api.getSettings({ nickname: activeUser.nickname }));
    assert.equal(saved.appearance.starBackground, true, 'star background setting persists in backend');
    await capture('stars');
    assert.equal(await page.locator('.custom-select:not(.is-open) .custom-select-option').count(), 0);
    assert(await page.isChecked('#wallpaper-engine-muted'));
    assert(!(await page.isChecked('#click-sounds')));
    await page.locator('#click-volume').press('ArrowRight');
    await page.waitForFunction(() => currentSettings.sound.clickVolume === 36);
    assert.equal((await page.evaluate(() => window.api.getSettings({ nickname: activeUser.nickname }))).sound.clickVolume, 36);
    await page.check('#wallpaper-engine-enabled');
    await page.waitForFunction(() => document.getElementById('wallpaper-engine-status').textContent.includes('Wallpaper Engine'));
    assert(await page.isDisabled('#wallpaper-engine-scene'));
    assert(await page.evaluate(() => !document.body.dataset.wallpaperEngine &&
      document.getElementById('wallpaper-engine-frame').width === 0 && document.getElementById('space-canvas').width > 0));
    await page.uncheck('#wallpaper-engine-enabled');
    assert(await page.isHidden('#wallpaper-engine-options'));
    await page.check('#reduce-motion');
    await page.waitForFunction(() => document.querySelector('#space-canvas').width === 0);
    await page.uncheck('#reduce-motion');
    await page.waitForFunction(() => document.querySelector('#space-canvas').width > 0);
    await page.evaluate(() => window.__uniqueDispatch({ type: 'event', channel: 'window-visibility', data: false }));
    await page.waitForFunction(() => document.querySelector('#space-canvas').width === 0);
    await page.evaluate(() => window.__uniqueDispatch({ type: 'event', channel: 'window-visibility', data: true }));
    await page.waitForFunction(() => document.querySelector('#space-canvas').width > 0);
    await page.uncheck('#star-background');
    await page.waitForFunction(() => !currentSettings.appearance.starBackground && document.querySelector('#space-canvas').width === 0);
    await page.locator('[data-select-id="appearance-theme"] .custom-select-button').click();
    await page.locator('[data-select-id="appearance-theme"] [data-value="oled"]').click();
    await page.waitForFunction(() => currentSettings.appearance.theme === 'oled' && document.body.dataset.theme === 'oled');
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(0, 0, 0)');
    assert.equal(await page.locator('.log-panel').evaluate(panel => getComputedStyle(panel).backgroundColor), 'color(srgb 0 0 0)');
    await page.locator('#interface-transparency').evaluate(input => { input.value = '50'; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change')); });
    await page.waitForFunction(() => currentSettings.appearance.transparency === 50);
    const translucent = await page.evaluate(() => ['#clear-log', '.log-levels label:has(input:checked)', '.settings-tabbar', '.settings-indicator', '.content-manager-tabs', '.content-manager-tabs .tiny-button.active', '.setting-check'].map(selector => [selector, getComputedStyle(document.querySelector(selector)).backgroundColor]));
    for (const [selector, color] of translucent) assert(color.includes('/ 0.5'), `${selector} should follow panel transparency: ${color}`);
    assert.deepEqual(await page.locator('#star-background').evaluate(input => ({ width: input.offsetWidth, height: input.offsetHeight, padding: getComputedStyle(input).padding })), { width: 40, height: 24, padding: '0px' });
    assert.equal(await page.locator('#interface-transparency-value').textContent(), '50%');
    const sliders = await page.locator('.setting-range input').evaluateAll(inputs => inputs.map(input => ({
      id: input.id, position: Number(input.parentNode.style.getPropertyValue('--position')),
      appearance: getComputedStyle(input).appearance
    })));
    assert.equal(sliders.length, 13);
    await page.locator('#panel-radius').press('End');
    await page.waitForFunction(() => currentSettings.personalization.radius === 24);
    await page.check('#economy');
    await page.check('#pill-buttons');
    await page.waitForFunction(() => currentSettings.personalization.pill && currentSettings.personalization.economy);
    const details = await page.evaluate(async () => (await window.api.getSettings({nickname:activeUser.nickname})).personalization);
    assert.equal(details.radius, 24);
    assert.equal(details.pill, true);
    assert.equal(details.economy, true);
    await capture('details');
    await page.click('#reset-details');
    await page.waitForFunction(() => currentSettings.personalization.radius === 12 && !currentSettings.personalization.pill);
    await page.uncheck('#economy');
    await page.click('#palette-picker button[data-theme="oled"]');
    await page.waitForFunction(() => currentSettings.appearance.accent === '#c1a0ff');
    await capture('palettes');
    assert(sliders.every(item => item.appearance === 'none'));
    assert.equal(sliders.find(item => item.id === 'interface-transparency').position, 50 / 70);
    const appearanceSaved = await page.evaluate(() => window.api.getSettings({ nickname: activeUser.nickname }));
    assert.equal(appearanceSaved.appearance.theme, 'oled');
    assert.equal(appearanceSaved.appearance.transparency, 50);
    await page.check('#star-background');
    await page.click('#sidebar-toggle');
    await page.waitForFunction(() => currentSettings.appearance.sidebarCollapsed === true);
    await page.waitForFunction(() => document.querySelector('.app-rail').getBoundingClientRect().width === 64);
    assert.equal(await page.locator('.app-rail').evaluate(rail => rail.getBoundingClientRect().width), 64);
    assert.equal((await page.evaluate(() => window.api.getSettings({ nickname: activeUser.nickname }))).appearance.sidebarCollapsed, true);
    await capture('oled-transparency');
    const range = page.locator('#interface-transparency');
    await range.scrollIntoViewIfNeeded();
    const box = await range.boundingBox();
    const xAt = ratio => box.x + 9 + (box.width - 18) * ratio;
    await page.mouse.move(xAt(50 / 70), box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(xAt(0.5), box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(() => currentSettings.appearance.transparency === 35);
    assert.equal(await range.evaluate(input => input.parentNode.style.getPropertyValue('--position')), '0.5');
    await range.press('Home');
    await page.waitForFunction(() => currentSettings.appearance.transparency === 0);
    await page.click('#sidebar-toggle');
    await page.waitForFunction(() => currentSettings.appearance.sidebarCollapsed === false);
    await page.waitForFunction(() => document.querySelector('.app-rail').getBoundingClientRect().width === 240);
    assert.equal(await page.locator('.app-rail').evaluate(rail => getComputedStyle(rail).transitionDuration.split(',')[0]), '0.24s');
    await page.uncheck('#star-background');
    await page.locator('#interface-transparency').evaluate(input => { input.value = '0'; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change')); });
    await page.waitForFunction(() => currentSettings.appearance.transparency === 0);
    await page.mouse.move(1439, 899);
    await page.waitForFunction(() => document.querySelector('#active-user').getBoundingClientRect().width === 38);
    await page.hover('#active-user');
    await page.waitForFunction(() => document.querySelector('#active-user').getBoundingClientRect().width > 80);
    await page.click('#active-user');
    await capture('profile');
    await page.locator('.spotify-client-settings summary').click();
    const spotifyRedirect = page.locator('#spotify-redirect-uri');
    assert.match(await spotifyRedirect.textContent(), /^http:\/\/(?:127\.0\.0\.1|\[::1\]):/);
    assert.equal(await spotifyRedirect.evaluate(code => getComputedStyle(code).userSelect), 'text');
    await page.fill('#spotify-client-id', 'invalid');
    await page.click('#spotify-client-save');
    await page.waitForFunction(() => document.getElementById('spotify-client-message').textContent.includes('32'));
    const spotifyClientId = 'c'.repeat(32);
    await page.fill('#spotify-client-id', spotifyClientId);
    await page.click('#spotify-client-save');
    await page.waitForFunction(id => currentProfile?.spotifyClientIdOverride === id, spotifyClientId);
    await page.evaluate(() => loadProfile());
    assert.equal(await page.inputValue('#spotify-client-id'), spotifyClientId);
    await page.fill('#spotify-client-id', '');
    await page.click('#spotify-client-save');
    await page.waitForFunction(() => currentProfile?.spotifyClientIdOverride === '');
    await page.click('[data-section="settings"]:visible');
    await page.click('[data-settings-tab="game"]');
    await page.evaluate(() => applyAppearance({ theme: 'light', accent: 'emerald' }));
    await capture('light');
    await page.evaluate(() => applyAppearance({ theme: 'cosmic', accent: 'emerald' }));
    for (const accent of ['#000', '#fff', '#cc6600', 'violet', 'emerald']) {
      const contrast = await page.evaluate(accent => {
        applyAppearance({ theme: 'cosmic', accent });
        const style = getComputedStyle(document.body);
        const luminance = color => {
          let hex = color.replace('#', '');
          if (hex.length === 3) hex = [...hex].map(c => c + c).join('');
          const c = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
          return c[0] * .2126 + c[1] * .7152 + c[2] * .0722;
        };
        const a = luminance(style.getPropertyValue('--accent').trim()), b = luminance(style.getPropertyValue('--accent-text').trim());
        return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      }, accent);
      assert(contrast >= 4.5, `${accent}: button contrast ${contrast}`);
    }
    const checks = [];
    for (const width of [1440, 1120, 960, 800, 600]) {
      await page.setViewportSize({ width, height: 900 });
      for (const section of ['main', 'library', 'create', 'settings', 'profile']) {
        await page.locator(section === 'profile' ? '#active-user' : `[data-section="${section}"]:visible`).first().click();
        assert.equal(await page.locator('#launcher-screen').getAttribute('data-active-section'), section);
        if (section === 'main') assert.equal(await page.locator('.launch-actions').evaluate(bar => bar.getBoundingClientRect().bottom), 900, 'launch bar stays fixed during transitions');
        const dimensions = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth, sidebar: document.querySelector('.app-rail').getBoundingClientRect().width }));
        assert(dimensions.scroll <= width, `${section} overflows at ${width}`);
        assert.equal(dimensions.sidebar, width <= 820 ? 64 : width <= 1200 ? 208 : 240);
        const overflowing = await page.locator('.dashboard').evaluate(root => [...root.querySelectorAll('input:not([hidden]), .custom-select-button, button')]
          .filter(element => element.checkVisibility()).filter(element => {
            const box = element.getBoundingClientRect();
            return box.right > innerWidth + 1 || box.left < 0;
          }).map(element => element.id || element.className));
        assert.deepEqual(overflowing, [], `${section} controls overflow at ${width}`);
        checks.push({ width, section });
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => {
      for (const section of ['main', 'profile', 'settings', 'library', 'main']) setLauncherSection(section);
    });
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#launcher-screen').getAttribute('data-active-section'), 'main');
    assert.equal(await page.locator('.dashboard').evaluate(panel => panel.getAnimations().length), 0);
    // Account badges stay upright when the disclosure arrow turns.
    await page.locator('[data-select-id="account-switch"] .custom-select-button').click();
    assert.equal(await page.locator('[data-select-id="account-switch"] .custom-select-value .account-kind svg').evaluate(icon => getComputedStyle(icon).transform), 'none');
    await page.evaluate(() => {
      const option = document.querySelector('#account-switch option');
      option.dataset.microsoft = 'true'; syncCustomSelect(document.getElementById('account-switch'));
    });
    assert.equal(await page.locator('[data-select-id="account-switch"] .custom-select-value .account-kind svg').evaluate(icon => getComputedStyle(icon).transform), 'none');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { document.body.classList.add('reduce-motion'); setLauncherSection('library'); });
    assert.equal(await page.locator('.dashboard').evaluate(panel => panel.getAnimations().length), 0);
    const deleteButton = page.locator('.instance-delete').first();
    await deleteButton.click();
    await page.locator('#action-dialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#action-dialog-title').textContent(), 'Удалить сборку?');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'action-dialog-cancel');
    await capture('confirmation');
    await page.click('#action-dialog-cancel');
    assert.equal(await page.locator('.instance-delete').count(), 1);
    assert.equal(await deleteButton.evaluate(button => button === document.activeElement), true);
    await deleteButton.click();
    await page.keyboard.press('Escape');
    await page.locator('#action-dialog').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.instance-delete').count(), 1);
    await deleteButton.click();
    await page.click('#action-dialog-confirm');
    await page.waitForFunction(() => !buildInstances.length);
    assert.equal(await page.locator('.instance-delete').count(), 0);
    await page.evaluate(() => document.body.classList.remove('reduce-motion'));
    await page.evaluate(() => { applyLanguage('en'); });
    assert.equal(await page.locator('[data-section="settings"] .rail-label').textContent(), 'Settings');
    await page.evaluate(() => { applyLanguage('es'); });
    assert.equal(await page.locator('[data-section="settings"] .rail-label').textContent(), 'Ajustes');
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({ checks, errors, contrast: '5 accents >= 4.5:1' }, null, 2));
    console.log('PASS: actual backend, offline login, Spotify Client ID validation/save/reload/reset, instance creation/editor/content/deletion, custom dialogs, interface preferences, navigation, viewport checks, localization, native-hide pause, no JS errors');
  } finally {
    try { await browser?.close(); }
    finally {
      lines.close();
      backend.kill();
      await backendClosed;
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
