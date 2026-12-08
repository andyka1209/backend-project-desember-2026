// Skenario QA: login -> beranda -> profil -> edit profil.
export default async function run(page, ui) {
  const steps = [];

  // 1. Aktifkan aksesibilitas Flutter agar elemen bisa dibaca.
  let tree = await ui.snapshot({ full: true });
  if (tree.includes('Enable accessibility')) {
    await page.getByText('Enable accessibility').first().click();
    await page.waitForTimeout(1200);
    steps.push('aksesibilitas diaktifkan');
  }

  // 2. Isi form login (urutan elemen: textbox email, textbox password, tombol Submit).
  tree = await ui.snapshot({ full: true });
  steps.push({ loginTree: tree.slice(0, 600) });

  return { steps };
}
