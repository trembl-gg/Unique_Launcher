'use strict';
const assert = require('node:assert/strict');

module.exports = async page => {
  await page.click('#rail-open-library');
  await page.evaluate(async () => {
    for (const [name, loader] of [['Sodium+', 'fabric'], ['VANILLA','vanilla'], ['Skyblocker Modpack','fabric']]) {
      const result = await window.api.createBuildInstance({nickname:activeUser.nickname, name, loader,
        minecraftVersion:'26.3', source:'custom', engine:'java'});
      if (!result.success) throw Error(result.error);
    }
    await loadBuildInstances();
  });
  const session = await page.context().newCDPSession(page);
  try {
    for (const [width,height,deviceScaleFactor] of [[1024,650,1.25],[460,580,1.5]]) {
      await session.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor,mobile:false});
      for (const lang of ['ru','de','fr','nl','kk','uk','es','en']) {
        await page.evaluate(l => { currentSettings.language=l; document.documentElement.lang=l; },lang);
        await page.locator('#shared-manager').evaluate(b => b.click());
        const dialog = page.locator('#action-dialog[open]:has(#sync-source)');
        await dialog.waitFor({timeout:5000});
        if(lang==='ru') await dialog.screenshot({path:'.tools/shared-'+width+'.png'});
        await dialog.evaluate(d => {
          const targets = [...d.querySelectorAll('[data-sync-target]')];
          const source = d.querySelector('#sync-source');
          const rows = d.querySelector('#build-check-results');
          const check = (ok,msg) => {if(!ok) throw Error(document.documentElement.lang+' '+msg);};
          check(d.scrollWidth<=d.clientWidth && rows.scrollWidth<=rows.clientWidth &&
            d.querySelector('#action-dialog-confirm').getBoundingClientRect().bottom<=innerHeight,'overflow');
          for(const box of targets) {
            const status=box.closest('li').querySelector('small');
            check(status.offsetHeight<=parseFloat(getComputedStyle(status).lineHeight)+1,status.textContent+' wrapped');
          }
          const self=targets.find(t=>t.dataset.syncTarget===source.value);
          const other=targets.find(t=>!t.disabled);
          check(self?.disabled && other && targets.some(t=>t!==self && t.disabled),'availability');
          other.click();
          check(other.checked,'selection');
          source.value=other.dataset.syncTarget;
          source.dispatchEvent(new Event('change'));
          check(!other.checked && other.disabled && !self.disabled,'reset');
        });
        await page.click('#action-dialog-cancel');
      }
    }
    console.log('PASS shared settings: 8 languages x 2 viewports');
    await page.evaluate(()=>{currentSettings.language='ru'; document.documentElement.lang='ru';renderInstanceList();});
    // Only change a fixture display name in memory. Keep the real IDs for the comparison.
    await page.evaluate(()=>{
      const id=document.querySelector('.instance-compare').dataset.instanceId;
      const alternatives=buildInstances.filter(item=>item.id!==id);
      alternatives[0].name='VANILLA SkyblockerModpackUltimateAdventureCollectionWithExtendedTexturesAndShaders';
      alternatives[1].name='Sodium+ · Расширенная сборка с поддержкой шейдеров и текстурами высокого разрешения';
    });
    for (const [width,deviceScaleFactor] of [[1024,1.25],[460,1.5]]) {
      await session.send('Emulation.setDeviceMetricsOverride',{width,height:650,deviceScaleFactor,mobile:false});
      assert.deepEqual(await page.evaluate(()=>[innerWidth,devicePixelRatio]),[width,deviceScaleFactor]);
      await page.locator('.instance-compare').first().evaluate(button=>button.click());
      const chooser=page.locator('#action-dialog[open]:has(input[name="compare-to"])');
      await chooser.waitFor();
      await chooser.screenshot({path:'.tools/chooser-'+width+'.png'});
      const metrics=await chooser.evaluate(d=>{
        const list=d.querySelector('#build-check-results');
        const choices=[...list.querySelectorAll('input[name="compare-to"]')];
        const rows=choices.map(input=>{
          const label=input.closest('label');
          if (!label.querySelector('svg.engine-symbol')) throw Error('Missing engine symbol');
          const range=document.createRange();
          range.selectNodeContents(label.lastChild);
          const lines=[...range.getClientRects()].filter(rect=>rect.width>0);
          return {width:input.offsetWidth,height:input.offsetHeight,
            overflow:label.scrollWidth-label.clientWidth,lines:lines.length,
            widest:Math.round(Math.max(...lines.map(rect=>rect.width)))};
        });
        choices.at(-1).closest('label').click();
        return {rows,selected:choices.at(-1).checked,overflow:Math.max(
          list.scrollWidth-list.clientWidth,d.scrollWidth-d.clientWidth),
          longName:list.textContent.includes('SkyblockerModpackUltimate')};
      });
      console.log('Compare chooser',width,metrics);
      assert(metrics.longName && metrics.selected && metrics.overflow<=1);
      assert(metrics.rows.length>=2 && metrics.rows.every(r=>r.width===18 && r.height===18 &&
        r.overflow<=1 && r.lines>=1 && r.lines<=5 && r.widest>=80));
      await page.click('#action-dialog-confirm');
      await page.waitForSelector('#action-dialog[open] #action-dialog-cancel[hidden]',{state:'attached'});
      const dialog=page.locator('#action-dialog');
      await dialog.screenshot({path:'.tools/compare-'+width+'.png'});
      assert(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth && d.offsetWidth>=innerWidth*0.75));
      await page.click('#action-dialog-confirm');
    }
    await session.send('Emulation.setDeviceMetricsOverride',{width:1024,height:650,deviceScaleFactor:1.25,mobile:false});
    await page.evaluate(()=>loadBuildInstances());
    await page.screenshot({path:'.tools/builds-1024.png'});
    await page.click('[data-section="settings"]:visible');
    for (const [tab,control] of Object.entries({horizon:'rust-minecraft',custom:'spotify-theme',info:'streamer-mode',experiments:'music-visualizer'})) {
      await page.click('[data-settings-tab="'+tab+'"]');
      assert(await page.locator('#'+control).isVisible());
      assert(await page.evaluate(()=>document.querySelector('.settings-tabbar').scrollWidth<=document.querySelector('.settings-tabbar').clientWidth));
      if (tab==='horizon') {
        const icons=await page.locator('.settings-panel').evaluate(async panel=>{
          const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
          await document.fonts.ready;
          await frame();
          const transitions=panel.getAnimations({subtree:true}).filter(a=>
            a.playState==='running' && Number.isFinite(a.effect?.getComputedTiming().endTime));
          await Promise.allSettled(transitions.map(a=>a.finished));
          await frame();
          return ['game','horizon'].map(key=>{
            const button=panel.querySelector('[data-settings-tab="'+key+'"]');
            const inline=[...button.querySelectorAll('svg')].filter(svg=>svg.getClientRects().length).length;
            const pseudos=['::before','::after'].filter(part=>{
              const style=getComputedStyle(button,part);
              return style.display!=='none' && style.visibility!=='hidden' &&
                !['none','normal'].includes(style.content) &&
                (style.maskImage!=='none' || style.backgroundImage!=='none' || style.content!=='""');
            }).length;
            return {key,inline,pseudos};
          });
        });
        for (const icon of icons) assert.equal(icon.inline+icon.pseudos,1,JSON.stringify(icon));
        await page.screenshot({path:'.tools/horizon-1024.png'});
      }
    }
    await page.click('#active-user');
    await page.locator('#profile-youtube').waitFor();
    await page.locator('#profile-corner-radius').press('End');
    assert.equal(await page.locator('#profile-main-avatar').evaluate(el=>getComputedStyle(el).borderRadius),'30px');
    await page.screenshot({path:'.tools/profile-1024.png'});
    await page.click('[data-select-id="profile-social-type-0"] .custom-select-button');
    await page.click('[data-select-id="profile-social-type-0"] [data-value="custom"]');
    await page.fill('#profile-youtube','javascript:alert(1)');
    await page.fill('#profile-social-name-0','Boosty');
    await page.locator('#profile-social-name-0').blur();
    assert(await page.locator('#profile-message').textContent());
    await page.fill('#profile-youtube','https://boosty.to/test_fixture');
    await page.locator('#profile-youtube').blur();
    await page.waitForFunction(()=>!linkDraft,null,{timeout:4000});
    await page.evaluate(()=>loadProfile());
    assert.equal(await page.inputValue('#profile-social-name-0'),'Boosty');
    assert.equal(await page.inputValue('#profile-youtube'),'https://boosty.to/test_fixture');
    await page.locator('.profile-social-row').first().scrollIntoViewIfNeeded();
    await page.screenshot({path:'.tools/social-1024.png'});
    console.log('PASS comparison, tabs, custom URL and profile radius');
    await page.click('[data-section="main"]:visible');
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.evaluate(()=>applyAppearance({...getAppearanceFromFields(),seasonTheme:'winter',newYear:true,snowSpeed:100}));
    await page.evaluate(()=>{document.body.dataset.season='winter';document.body.classList.remove('economy','reduce-motion');});
    await page.waitForTimeout(550);
    const hero=await page.locator('.wallpaper-preview').boundingBox();
    await require('./check-snow-gesture')(page,hero);
    console.log('PASS snow sculpture and break-up in WebView2');
  } finally { await session.send('Emulation.clearDeviceMetricsOverride'); }
};
