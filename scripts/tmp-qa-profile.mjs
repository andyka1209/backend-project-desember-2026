// QA: login -> profil (tab ke-5) -> edit profil -> tombol Ganti foto.
export default async function run(page, ui) {
  const steps = [];
  const shot = async (name) => {
    await page.screenshot({ path: `qa-${name}.png` });
    steps.push('qa-' + name + '.png');
  };

  await page.waitForSelector('flutter-view, flt-glass-pane, canvas', { timeout: 90000 });
  await page.waitForTimeout(3000);

  await page.mouse.click(640, 395); // kolom Email
  await page.keyboard.type(process.env.QA_EMAIL || '', { delay: 12 });
  await page.mouse.click(640, 458); // kolom Password
  await page.keyboard.type(process.env.QA_PASSWORD || 'Rahasia123', { delay: 12 });
  await page.mouse.click(640, 536); // tombol Masuk
  await page.waitForTimeout(7000);

  // Navigasi bawah: ikon ke-5 (profil) di x=840, y=678.
  await page.mouse.click(840, 678);
  await page.waitForTimeout(2500);
  await shot('20-profil');

  return { steps };
}
