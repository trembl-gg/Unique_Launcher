'use strict';
const assert=require('node:assert/strict');
module.exports=async function checkSnowGesture(page,hero) {
    const start = await page.evaluate(hero=>{
      for(let x=Math.ceil(hero.x)+20;x<hero.x+100;x++){
        const y=Math.round(hero.y)-1;
        if(document.elementFromPoint(x,y)?.style.cursor==='grab') return {x,y};
      }
    },hero);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('svg path[style*="grab"]')).stroke),'none');
    assert(start,'at least one interactive snow patch');
    await page.mouse.move(start.x,start.y);
    await page.mouse.down();
    await page.mouse.move(hero.x + hero.width - 30, start.y, {steps:48});
    await page.mouse.up();
    await page.waitForTimeout(650);
    const figure=await page.evaluate(()=>{
      const path=document.querySelector('svg path[style*="grab"]')?.getAttribute('d')||'';
      const match=/M([\d.]+),([\d.]+)a([\d.]+)/.exec(path);
      return match && {x:+match[1]+Number(match[3]),y:+match[2]};
    });
    assert(figure,'snowman formed');
    await page.screenshot({path:'.tools/sculpted.png'});
    await page.mouse.click(figure.x,figure.y);
    await page.waitForFunction(()=>!document.querySelector('svg path[style*="grab"]')?.getAttribute('d')?.includes('a'),null,{timeout:2000});
};
