/**
 * QA-only helper: load the sample workspace explicitly, exactly like a user
 * clicking "导入示例数据". The app itself now starts with an empty workspace.
 */
async function ensureDemo(page) {
  await page.evaluate(async () => { await window.shiyu.resetDemo(); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.rail', { timeout: 20_000 });
  await page.waitForTimeout(1000);
}

module.exports = { ensureDemo };
