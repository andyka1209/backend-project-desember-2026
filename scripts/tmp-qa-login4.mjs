// QA alur sungguhan lewat canvas: login -> beranda -> profil -> edit profil.
export default async function run(page, ui) {
  const steps = [];
  const shot = async (name) => {
    await page.screenshot({ path: `qa-${name}.png` });
    steps.push('qa-' + name + '.png');
  };

  await page.waitForSelector('flutter-view, flt-glass-pane, canvas', { timeout: 90000 });
  await page.waitForTimeout(3000);

  const email = process.env.QA_EMAIL || '';
  const password = process.env.QA_PASSWORD || '';

  // Koordinat dari screenshot qa-01-login.png (viewport 1280x720).
  await page.mouse.click(640, 428);          // kolom Email
  await page.waitForTimeout(400);
  await page.keyboard.type(email, { delay: 15 });
  await page.mouse.click(640, 490);          // kolom Password
  await page.waitForTimeout(400);
  await page.keyboard.type(password, { delay: 15 });
  steps.push('kredensial diketik');
  await shot('02-terisi');

  await page.mouse.click(640, 566);          // tombol Masuk
  await page.waitForTimeout(7000);
  await shot('03-beranda');

  return { steps };
}
