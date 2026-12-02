/* 올리기 전 자동 점검 — 가짜 서버·가짜 자료로만 동작합니다(운영 자료는 건드리지 않음).
   실행: node 점검/check.js   (playwright 필요: npm i -g playwright && npx playwright install chromium)
   끝에 "합계: n 통과 / m 실패"가 나오고, 실패가 있으면 종료 코드 1 */
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
let chromium;
try { ({ chromium } = require('playwright')); }
catch (e) { ({ chromium } = require(path.join(require('child_process').execSync('npm root -g').toString().trim(), 'playwright'))); }

const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'check-'));
/* 운영 열쇠·프로젝트 이름을 가짜로 바꾼 사본으로만 연다 */
const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const fake = src.replace(/apiKey: "[^"]*"/, 'apiKey: "FAKE_KEY_FOR_TEST"').replace(/projectId: "[^"]*"/, 'projectId: "fake-test-project"');
if (fake === src || !fake.includes('FAKE_KEY_FOR_TEST')) { console.error('열쇠를 가짜로 바꾸지 못했어요 — 중단'); process.exit(2); }
fs.writeFileSync(path.join(TMP, 'test.html'), fake);

const srv = http.createServer((q, r) => { const f = path.join(TMP, q.url.split('?')[0]); if (fs.existsSync(f) && fs.statSync(f).isFile()) { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(fs.readFileSync(f)); } else { r.writeHead(404); r.end(); } });
const results = [];
const ok = (name, cond, extra = '') => { results.push(cond); console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); };
const stu = i => ({ name: '가짜학생' + i, school: '가짜중', grade: '중1', regularClass: '1T' + i + ' (월수금 1부)', regularTeacher: '가짜쌤', status: '재원' });

async function open(browser, view) {
  const page = await (await browser.newContext({ viewport: view })).newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('ERR_FAILED')) errs.push(m.text()); });
  await page.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith('http://127.0.0.1')) return route.continue();
    if (u.endsWith('firebase-firestore.js')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-firestore.js')) });
    if (u.endsWith('firebase-app.js')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-app.js')) });
    return route.abort();   /* 바깥 연결은 전부 막음 */
  });
  await page.addInitScript(() => { sessionStorage.setItem('kladi_edit', '1'); sessionStorage.setItem('kladi_who_skip', '1'); });
  await page.goto('http://127.0.0.1:8127/test.html'); await page.waitForTimeout(600);
  await page.evaluate(s => { s.forEach((x, i) => window.__mockfs.seed('students', 'stu' + i, x));
    window.__mockfs.seed('exams', 'ex1', { school: '가짜중', grade: '중1', examName: '중간고사', startDate: '2026-11-20', endDate: '2026-11-22' });
    const t = new Date(), k = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
    window.__mockfs.seed('exams', 'ex2', { school: '가짜중', grade: '중1', examName: '기말고사', startDate: k, endDate: k }); }, [1, 2, 3, 4, 5].map(stu));
  await page.waitForTimeout(400);
  return { page, errs };
}

(async () => {
  await new Promise(r => srv.listen(8127, r));
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  for (const [label, view] of [['컴퓨터', { width: 1280, height: 900 }], ['휴대폰', { width: 390, height: 844 }]]) {
    const { page, errs } = await open(browser, view);
    ok(`${label}: "이번 주 시험 보는 학교" 줄에 오늘 시험이 나옴`, await page.$eval('.stat-card.week', e => e.textContent.includes('가짜중') && e.textContent.includes('진행 중')).catch(() => false));
    await page.click('#todoBtn'); await page.waitForTimeout(250);
    ok(`${label}: "할 일" 창에 범위 미입력·교과서 미등록이 나옴`, await page.$$eval('#todoBody .todo-row', r => r.some(x => x.dataset.kind === 'scope') && r.some(x => x.dataset.kind === 'book')));
    await page.click('#closeTodoModal');
    await page.click('#avgBtn'); await page.waitForTimeout(250);
    ok(`${label}: "점수 평균" 창이 열리고 반별·학교별 전환됨`, await (async () => { const a = await page.$eval('#avgBody', e => e.innerText.length > 0); await page.click('#avgModeSeg [data-m="school"]'); return a && await page.$eval('#avgModeSeg [data-m="school"]', e => e.classList.contains('active')); })());
    await page.click('#closeAvgModal');
    if (label === '컴퓨터') {   /* 직보는 수학 시험 전날로 고정 — "직보만 보기"를 켰을 때만 그날에 알약이 뜸 */
      const T = new Date(); if (T.getDate() < 3) T.setDate(T.getDate() + 3);
      const kk = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      const mathDay = kk(T); const eve = new Date(T); eve.setDate(eve.getDate() - 1); const eveKey = kk(eve);
      await page.evaluate(m => window.__mockfs.seed('exams', 'ex3', { school: '가짜중', grade: '중1', examName: '직보확인용', startDate: m, endDate: m, mathDate: m }), mathDay);
      await page.waitForTimeout(400);
      const pillDays = () => page.$$eval('#calGrid .exam-pill', ps => ps.map(p => { const c = p.closest('[data-date],[data-key]'); return (c && (c.dataset.date || c.dataset.key)) || '?'; }));
      ok('직보만 보기 끄면 수학 전날에 알약이 안 뜸', !(await pillDays()).includes(eveKey) || eveKey === mathDay);
      await page.evaluate(() => document.getElementById('makeupOnly').click()); await page.waitForTimeout(400);
      const on = await pillDays();
      ok('직보만 보기 켜면 수학 시험 전날에만 알약이 뜸', on.length === 1 && on[0] === eveKey, on.join(','));
      const weekend = eve.getDay() === 0 || eve.getDay() === 6;   /* 직보 날짜가 토·일이면 시간 안 씀, 아니고 시험 기간 밖이면 4시 */
      const mk = await page.$$eval('#calGrid .exam-pill .mk-time', e => e.map(x => x.textContent));
      ok('직보만 보기 알약의 시간 메모 (토·일 없음 / 시험 없는 날 4시)', weekend ? mk.length === 0 : (mk.length === 1 && mk[0] === '4시'), mk.join(','));
      await page.evaluate(k => document.querySelector(`.day-summary-btn[data-summary="${k}"]`).click(), eveKey); await page.waitForTimeout(250);
      const msum = await page.$eval('#daySummaryText', e => e.value);
      ok('직보만 보기 요약에 학교별 학생 이름·반이 나옴', msum.includes('직보 요약') && msum.includes('가짜중') && msum.includes('가짜학생1') && msum.includes('1T1'), msum.split('\n').slice(0, 4).join(' / '));
      await page.evaluate(() => document.getElementById('daySummaryModal').classList.remove('active'));
      await page.evaluate(() => document.getElementById('makeupOnly').click()); await page.waitForTimeout(300);
    }
    /* 검색 목록은 길게 늘어나지 않음 — 휴대폰 자동완성 2곳 이하, 최근 검색어 2개 이하 */
    await page.evaluate(() => { const i = document.getElementById('calSchoolSearch'); i.value = '가'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    if (label === '휴대폰') ok('휴대폰: 학교 검색 자동완성이 2곳 이하', await page.$eval('#calSchoolSearch', e => e.getAttribute('list')) === 'calSchoolList' && await page.$$eval('#calSchoolList option', o => o.length <= 2));
    if (label === '휴대폰') {   /* 휴대폰 세로 달력: 처음엔 목록, "달력"을 누르면 한 화면에 한 달 + 날짜 누르면 아래에 그날 시험, "목록"으로 되돌아감 */
      ok('휴대폰: 처음엔 지금처럼 목록으로 열림', await page.$eval('#calList', e => getComputedStyle(e).display !== 'none') && !(await page.$eval('#calGridWrap', e => e.classList.contains('phone-fit'))));
      await page.click('#calViewToggle [data-view="grid"]'); await page.waitForTimeout(250);
      ok('휴대폰: "달력"을 누르면 옆으로 밀지 않아도 한 달이 화면에 들어감', await page.evaluate(() => document.getElementById('calGridWrap').classList.contains('phone-fit') && document.getElementById('calGrid').scrollWidth <= innerWidth && document.documentElement.scrollWidth <= innerWidth + 1));
      const tkey = await page.evaluate(() => { const t = new Date(); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); });
      await page.evaluate(k => document.querySelector(`#calGrid .cal-cell[data-date="${k}"]`).click(), tkey); await page.waitForTimeout(200);
      ok('휴대폰 달력: 날짜를 누르면 아래에 그날 시험이 나옴', await page.$eval('#calDayPanel', e => e.innerText.includes('가짜중') && e.querySelectorAll('.cl-item').length >= 1));
      await page.click('#calViewToggle [data-view="list"]'); await page.waitForTimeout(250);
      ok('휴대폰: "목록"으로 되돌아오면 지금 모양 그대로', await page.$eval('#calList', e => getComputedStyle(e).display !== 'none') && await page.$eval('#calDayPanel', e => getComputedStyle(e).display === 'none'));
    }
    await page.evaluate(() => { localStorage.setItem('kladi_recentsearch', JSON.stringify(['가나', '가락', '가원', '가람'])); document.querySelector('.tab-btn[data-tab="students"]').click(); document.getElementById('studentSearch').dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(400);
    ok(`${label}: 최근 검색어가 2개만 보임`, await page.$$eval('#recentSearch .rs-chip:not(.clear)', c => c.length) === 2);
    await page.evaluate(() => { document.getElementById('calSchoolSearch').value = ''; document.getElementById('calSchoolSearch').dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.tab-btn[data-tab="calendar"]').click(); });
    if (label === '컴퓨터') {   /* 날짜 "요약" — 학교별로 학생 이름과 반이 나옴 */
      const tk = await page.evaluate(() => { const t = new Date(); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); });
      await page.evaluate(d => document.querySelector(`.day-summary-btn[data-summary="${d}"]`).click(), tk); await page.waitForTimeout(250);
      const sum = await page.$eval('#daySummaryText', e => e.value);
      ok('날짜 요약에 학교별 학생 이름·반이 나옴', sum.includes('가짜중') && sum.includes('가짜학생1') && sum.includes('1T1'), sum.split('\n').slice(0, 4).join(' / '));
      await page.evaluate(() => document.getElementById('daySummaryModal').classList.remove('active'));
    }
    const tabs = await page.$$eval('.tab-btn[data-tab]', b => b.map(x => x.dataset.tab));
    ok(`${label}: 탭 ${tabs.length}개 찾음`, tabs.length >= 5, tabs.join(','));
    for (const t of tabs) {
      await page.click(`.tab-btn[data-tab="${t}"]`); await page.waitForTimeout(350);
      ok(`${label}: "${t}" 탭이 열림`, await page.$eval(`.tab-btn[data-tab="${t}"]`, b => b.classList.contains('active')));
    }
    ok(`${label}: 가로로 삐져나오지 않음`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (label === '컴퓨터') {
      await page.click('.tab-btn[data-tab="students"]'); await page.waitForTimeout(300);
      const n0 = await page.evaluate(() => window.__mockfs.count('students'));
      await page.click('#studentTableBody .icon-btn.del >> nth=0'); await page.waitForSelector('#askModal.active'); await page.click('#askYes'); await page.waitForTimeout(500);
      ok('학생 삭제됨', await page.evaluate(() => window.__mockfs.count('students')) === n0 - 1);
      await page.click('#toastWrap .tclose').catch(() => {});
      await page.click('#trashList .trash-restore'); await page.waitForSelector('#askModal.active'); await page.click('#askYes'); await page.waitForTimeout(500);
      ok('"최근 삭제"에서 복구됨', await page.evaluate(() => window.__mockfs.count('students')) === n0);
    }
    ok(`${label}: 화면 오류 0건`, errs.length === 0, errs.join(' | '));
    await page.context().close();
  }
  await browser.close(); srv.close(); fs.rmSync(TMP, { recursive: true, force: true });
  const f = results.filter(x => !x).length;
  console.log(`\n합계: ${results.length - f} 통과 / ${f} 실패`);
  process.exit(f ? 1 : 0);
})();
