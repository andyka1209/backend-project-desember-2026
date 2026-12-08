// QA berbasis klilik canvas: login -> beranda (foto hero) -> profil -> edit profil.
export default async function run(page, ui) {
  const steps = [];
  const shot = async (name) => {
    await page.screenshot({ path: `qa-${name}.png` });
    steps.push('qa-' + name + '.png');
  };

  await page.waitForSelector('flutter-view, flt-glass-pane, canvas', { timeout: 90000 });
  await page.waitForTimeout(3000);

  // Login
  await page.mouse.click(640, 428);
  await page.keyboard.type(process.env.QA_EMAIL || '', { delay: 12 });
  await page.mouse.click(640, 490);
  await page.keyboard.type(process.env.QA_PASSWORD || 'Rahasia123', { delay: 12 });
  await page.mouse.click(640, 566);
  await page.waitForTimeout(7000);
  await shot('10-beranda');

  // Tab Profil (navigasi bawah: rumah, tiket, sewa, profil).
  const box = await page.viewportSize();
  steps.push(box);
  return { steps };
}
