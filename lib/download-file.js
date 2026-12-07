const { Transfer } = require('./launcher-core.node');

// The native worker owns its private temporary file and only publishes verified bytes.
async function downloadFile(url, target, onProgress = () => {}, { size = 0, hashes = {} } = {}) {
  const job = new Transfer();
  onProgress(job.progress());
  let callbackError;
  const timer = setInterval(() => {
    if (callbackError) return;
    try { onProgress(job.progress()); } catch (error) { callbackError = error; job.cancel(); }
  }, 100);
  try {
    await job.run(url, target, size, hashes);
    if (callbackError) throw callbackError;
    onProgress(job.progress());
    return target;
  } catch (error) { throw callbackError || error; }
  finally { clearInterval(timer); }
}
module.exports = { downloadFile };
