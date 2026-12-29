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
    for (const width of [1024, 460]) {
      await session.send('Emulation.setDeviceMetricsOverride',{width,height:650,deviceScaleFactor:1.5,mobile:false});
      await page.locator('.instance-compare').first().evaluate(button=>button.click());
      await page.waitForSelector('input[name="compare-to"]',{state:'attached'});
      await page.click('#action-dialog-confirm');
      await page.waitForSelector('#action-dialog[open] #action-dialog-cancel[hidden]',{state:'attached'});
      const dialog=page.locator('#action-dialog');
      await dialog.screenshot({path:'.tools/compare-'+width+'.png'});
      assert(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth && d.offsetWidth>=innerWidth*0.75));
      await page.click('#action-dialog-confirm');
    }
    await session.send('Emulation.setDeviceMetricsOverride',{width:1024,height:650,deviceScaleFactor:1.25,mobile:false});
    await page.screenshot({path:'.tools/builds-1024.png'});
    await page.click('[data-section="settings"]:visible');
    for (const [tab,control] of Object.entries({horizon:'rust-minecraft',custom:'spotify-theme',info:'streamer-mode',experiments:'music-visualizer'})) {
      await page.click('[data-settings-tab="'+tab+'"]');
      assert(await page.locator('#'+control).isVisible());
      assert(await page.evaluate(()=>document.querySelector('.settings-tabbar').scrollWidth<=document.querySelector('.settings-tabbar').clientWidth));
      if (tab==='horizon') await page.screenshot({path:'.tools/horizon-1024.png'});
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
