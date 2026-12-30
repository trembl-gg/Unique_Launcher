'use strict';
// Isolated WebView2 guest only. rAF timing measures callbacks, not GPU presentation.
module.exports = async page => {
  const stats = await page.evaluate(async () => {
    const canvas = document.querySelector('#winter-snow');
    const ctx = canvas.getContext('2d');
    const raf = window.requestAnimationFrame, clear = ctx.clearRect;
    const frames = [], draws = [], costs = [];
    let painted = false;
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const p95 = values => +values.sort((a,b)=>a-b)[Math.floor(values.length*.95)].toFixed(2);
    function sample(times) {
      if (times.length < 2) throw Error('Insufficient frames');
      const gaps = times.slice(1).map((t,i)=>t-times[i]);
      return {fps:+(gaps.length*1000/(times.at(-1)-times[0])).toFixed(2), p95:p95(gaps)};
    }
    document.body.dataset.season = 'winter';
    document.body.classList.remove('economy','reduce-motion');
    document.body.dataset.snowSpeed = '0';
    await sleep(500);
    let id;
    function tick(t) { frames.push(t); id = raf(tick); }
    id = raf(tick);
    try {
      ctx.clearRect = function(...args) { painted = true; return clear.apply(this,args); };
      window.requestAnimationFrame = cb => raf(t => {
        painted = false;
        const start = performance.now();
        cb(t);
        if (painted) { draws.push(t); costs.push(performance.now()-start); }
      });
      const results = {viewport:[innerWidth,innerHeight],dpr:devicePixelRatio};
      for (const speed of ['0','100']) {
        document.body.dataset.snowSpeed = speed;
        await sleep(1000);
        frames.length = draws.length = costs.length = 0;
        await sleep(5000);
        results[speed] = {raf:sample(frames),buffer:[canvas.width,canvas.height]};
        if (speed==='100') Object.assign(results[speed],{snow:sample(draws),jsP95:p95(costs)});
        else if (draws.length || canvas.width) throw Error('Disabled snow is still active');
      }
      return results;
    } finally {
      cancelAnimationFrame(id);
      window.requestAnimationFrame = raf;
      ctx.clearRect = clear;
    }
  });
  console.log('Winter',JSON.stringify(stats));
  await page.screenshot({path:'.tools/winter-native.png'});
};
