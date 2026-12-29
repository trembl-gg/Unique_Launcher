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
  } finally { await session.send('Emulation.clearDeviceMetricsOverride'); }
};
