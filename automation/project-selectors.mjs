// v65: observed DOM selectors, not yet validated in Playwright.
// No login, network endpoint, or live save operation is implemented.
export const selectors = Object.freeze({
  search: 'input[data-cid="__headerQuick"]',
  newProject: '#outputNew',
  name: 'input[data-cid="pjt_des"]',
  code: 'input[data-cid="pjt_cd"]',
  save: '#basicSaveGroup',
  resultCode: 'a[data-cid^="tbody—PJT_CD—"]',
  resultName: 'a[data-cid^="tbody—PJT_DES—"]',
});
export function parseProjectRows(entries) {
  const codes = new Map(), names = new Map();
  for (const {cid,text} of entries) {
    const m = /^tbody—PJT_(CD|DES)—(.+)$/.exec(cid);
    if (!m) continue;
    const target = m[1] === 'CD' ? codes : names;
    if (target.has(m[2])) throw Error('Duplicate project result');
    target.set(m[2], text.trim());
  }
  if (codes.size !== names.size) throw Error('Incomplete project results');
  return [...codes].map(([code,value]) => {
    if (value !== code || !names.get(code)) throw Error('Project result mismatch');
    return {code,name:names.get(code)};
  });
}
export async function readVisibleProjects(page) {
  const entries = await page.locator(selectors.resultCode+','+selectors.resultName).evaluateAll(
    nodes => nodes.map(n => ({cid:n.getAttribute('data-cid'),text:n.textContent??''}))
  );
  return parseProjectRows(entries);
}
export async function registerProject() {
  throw Error('PROJECT_LIVE_WRITE_DISABLED');
}
