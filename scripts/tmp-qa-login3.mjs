// Skenario QA: login -> beranda -> profil -> edit profil.
export default async function run(page, ui) {
  const steps = [];
  const shot = async (name) => {
    await page.screenshot({ path: `qa-${name}.png` });
    steps.push('screenshot qa-' + name + '.png');
  };

  // Tunggu Flutter benar-benar mount.
  await page.waitForSelector('flutter-view, flt-glass-pane, canvas', { timeout: 90000 });
  await page.waitForTimeout(2500);
  await shot('01-login');

  // Aktifkan placeholder aksesibilitas lalu cari input sungguhan.
  try {
    await page.locator('flt-semantics-placeholder').first().click({ timeout: 5000 });
    steps.push('placeholder aksesibilitas diklik');
  } catch (e) {
    steps.push('placeholder tidak terlihat: ' + e.message.split('\n')[0]);
  }
  await page.waitForTimeout(2500);

  const inputs = await page.locator('input, textarea').count();
  const semantics = await page.locator('flt-semantics').count();
  steps.push({ inputs, semanticsNodes: semantics });

  if (inputs >= 2) {
    await page.locator('input').nth(0).fill(process.env.QA_EMAIL || '');
    await page.locator('input').nth(1).fill(process.env.QA_PASSWORD || '');
    steps.push('email & password terisi');
    await shot('02-login-terisi');
    // Tombol Submit ada di semantic tree; klik via Enter dulu.
    await page.keyboard.press('Enter');
    await page.waitForTimeout(6000);
    await shot('03-setelah-login');
  }

  return { steps };
}
