// QA: login (koordinat sesuai viewport 1280x720, app 480px di tengah)
// -> tab Profil -> Edit profil -> tombol Ganti foto.
export default async function run(page, ui) {
  const steps = [];
  const shot = async (name) => {
    await page.screenshot({ path: `qa-${name}.png` });
    steps.push('qa-' + name + '.png');
  };

  await page.waitForSelector('flutter-view, flt-glass-pane, canvas', { timeout: 120000 });
  await page.waitForTimeout(3000);

  await page.mouse.click(640, 428); // Email
  await page.keyboard.type(process.env.QA_EMAIL || '', { delay: 12 });
  await page.mouse.click(640, 490); // Password
  await page.keyboard.type(process.env.QA_PASSWORD || 'Rahasia123', { delay: 12 });
  await shot('21-login-terisi');
  await page.mouse.click(640, 567); // Masuk
  await page.waitForTimeout(8000);
  await shot('22-setelah-masuk');

  // Tab Profil: navigasi pil di bawah, 5 item; profil paling kanan.
  await page.mouse.click(840, 690);
  await page.waitForTimeout(2500);
  await shot('23-profil');

  return { steps };
}
