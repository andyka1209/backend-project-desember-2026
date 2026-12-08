export default async function run(page, ui) {
  await page.waitForTimeout(6000);
  await page.screenshot({ path: 'c:/Users/panin/project/swimease-backend/back-end/scripts/qa0.png' });
  return { done: true, title: await page.title() };
}
