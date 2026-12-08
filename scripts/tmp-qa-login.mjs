// Skenario QA: login -> beranda (foto hero) -> profil -> edit profil (tombol foto).
export default async function run(page, ui) {
  const log = [];

  // Flutter web (Canvaskit) memakai satu canvas + elemen aksesibilitas.
  // Aktifkan pohon aksesibilitas dengan menekan Tab.
  await page.keyboard.press('Tab');
  await page.waitForTimeout(1500);

  let snap = await ui.snapshot({ full: true });
  log.push({ step: 'login-page', tree: snap.slice(0, 2000) });

  return { log };
}
