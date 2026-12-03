// 엑셀 일괄등록 / 내보내기
import { store, esc, $, fmtQty, fmtDate, CATEGORIES, STATUSES, loadXLSX, downloadXlsx, toast, refreshBootstrap, refreshAlertBadge, locationPath, locationTree, confirmBox } from '../ui.js';
import { txRow } from './history.js';

// 양식 생성은 ExcelJS (틀 고정·드롭다운·서식 지원), 읽기는 SheetJS
let excelJsPromise;
function loadExcelJS() {
  excelJsPromise ??= new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
    sc.onload = () => resolve(window.ExcelJS);
    sc.onerror = () => reject(new Error('엑셀 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인하세요.'));
    document.head.append(sc);
  });
  return excelJsPromise;
}

const BRAND = 'FF147FB3', BORDER = { style: 'thin', color: { argb: 'FFD5DDE5' } };
const ROWS = 500; // 입력 가능 행 수 (드롭다운 적용 범위)

function styleHeader(row, required = []) {
  row.height = 26;
  row.eachCell((c, i) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: required.includes(i) ? 'FF0B5F87' : BRAND } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    c.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
  });
}
function simpleSheet(wb, name, columns, rows, { color } = {}) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }], properties: color ? { tabColor: { argb: color } } : {} });
  ws.columns = columns.map(([header, key, width]) => ({ header, key, width }));
  styleHeader(ws.getRow(1));
  rows.forEach((r) => ws.addRow(r));
  if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return ws;
}

async function downloadTemplate() {
  const [ExcelJS, products] = await Promise.all([loadExcelJS(), store.api.rpc('list_products')]);
  await refreshBootstrap();
  const locs = locationTree().map((l) => l.path);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'UGENECELL 재고관리';

  // 1) 입고목록 (첫 시트 = 업로드 시 읽는 시트)
  const WIDTH = { category: 10, name: 34, company: 18, cat_no: 16, unit: 8, qty: 8, lot_no: 14, expiry_date: 13, status: 11, location: 30,
    spec: 14, cas_no: 12, hazard: 12, description: 24, min_stock: 10, note: 20, gtin: 17 };
  const ws = wb.addWorksheet('입고목록', { views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }], properties: { tabColor: { argb: BRAND } } });
  ws.columns = COLUMNS.map(([label, key, req]) => ({ header: req ? label + '*' : label, key, width: WIDTH[key] || 12 }));
  styleHeader(ws.getRow(1), COLUMNS.map(([, , req], i) => (req ? i + 1 : 0)));
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLUMNS.length } };
  const col = (key) => COLUMNS.findIndex(([, k]) => k === key) + 1;
  const letter = (key) => ws.getColumn(col(key)).letter;
  ws.getColumn(col('expiry_date')).numFmt = 'yyyy-mm-dd';
  for (const k of ['gtin', 'cat_no', 'lot_no']) ws.getColumn(col(k)).numFmt = '@';
  const validate = (key, v) => { for (let r = 2; r <= ROWS + 1; r++) ws.getCell(`${letter(key)}${r}`).dataValidation = v; };
  validate('category', { type: 'list', allowBlank: true, formulae: [`"${CATEGORIES.join(',')}"`], showErrorMessage: true, errorTitle: '분류', error: `${CATEGORIES.join(' / ')} 중에서 고르세요.` });
  validate('status', { type: 'list', allowBlank: true, formulae: [`"${STATUSES.join(',')}"`], showErrorMessage: true, errorTitle: '관리상태', error: `${STATUSES.join(' / ')} 중에서 고르세요.` });
  if (locs.length) {
    validate('location', { type: 'list', allowBlank: true, formulae: [`'보관위치'!$A$2:$A$${locs.length + 1}`], showErrorMessage: true,
      errorStyle: 'warning', errorTitle: '보관위치', error: '목록에 없는 위치입니다. 계속하면 새 위치로 자동 생성됩니다. (형식: 상위 > 하위)' });
  }
  for (const key of ['qty', 'min_stock']) {
    validate(key, { type: 'decimal', operator: 'greaterThanOrEqual', allowBlank: true, formulae: [0], showErrorMessage: true, errorTitle: '숫자', error: '0 이상의 숫자를 입력하세요.' });
  }
  ws.getCell(`${letter('location')}1`).note = '드롭다운에서 고르거나, "상위 > 하위" 형식으로 입력하면 새 위치가 생성됩니다.';
  ws.getCell(`${letter('qty')}1`).note = '0이면 제품만 등록하고 입고하지 않습니다.';

  // 2) 보관위치
  simpleSheet(wb, '보관위치', [['보관위치 (현재 설정된 목록)', 'path', 44]], locs.map((path) => ({ path })), { color: 'FF01ACEE' });
  // 3) 등록된 제품
  simpleSheet(wb, '등록된 제품', [['분류', 'category', 9], ['제품명', 'name', 34], ['회사', 'company', 18], ['Cat#', 'cat_no', 16],
    ['단위', 'unit', 8], ['규격/농도', 'spec', 14], ['GTIN', 'gtin', 17], ['현재 재고', 'total', 10]],
    products.filter((p) => p.active).map((p) => ({ ...p, total: Math.round(Number(p.total) * 1000) / 1000 })), { color: 'FF01ACEE' });
  // 4) 작성예시
  const loc0 = locs[0] || '냉동고 -20℃ > 1칸', loc1 = locs[1] || '상온 선반';
  const ex = simpleSheet(wb, '작성예시', COLUMNS.map(([label, key, req]) => [req ? label + '*' : label, key, WIDTH[key] || 12]), [
    { category: '시약', name: 'TaqMan Fast Advanced Master Mix', company: 'Thermo Fisher', cat_no: '4444557', unit: '병', qty: 3, lot_no: 'A1234', expiry_date: new Date(2027, 2, 31), status: '미개봉', location: loc0, spec: '5 mL', min_stock: 2 },
    { category: '소모품', name: 'Filter tip 200 µL', company: 'Axygen', cat_no: 'TF-200-R-S', unit: 'rack', qty: 10, status: '미개봉', location: loc1, spec: '96/rack', min_stock: 5 },
    { category: '시료', name: '양성 대조 DNA', company: '자체', cat_no: 'PC-2026-01', unit: 'tube', qty: 12, status: '소분', location: loc0, spec: '100 µL', description: '환자정보 입력 금지', min_stock: 0 },
  ], { color: 'FFB0BCC8' });
  ex.getColumn(col('expiry_date')).numFmt = 'yyyy-mm-dd';
  // 5) 작성방법
  const guide = simpleSheet(wb, '작성방법', [['항목', 'k', 22], ['설명', 'v', 90]], [
    ['사용법', '"입고목록" 시트에 바로 입력하세요. 제목행은 고정되어 있고, 분류·관리상태·보관위치는 셀을 누르면 드롭다운이 나옵니다.'],
    ['분류*', CATEGORIES.join(' / ')],
    ['제품명*, 회사*, Cat#*', '회사+Cat# 조합으로 같은 제품을 구분합니다. 이미 있는 제품은 "등록된 제품" 시트에서 복사하면 중복 등록을 막을 수 있습니다. 시료는 회사=출처(예: 자체), Cat#=내부코드'],
    ['단위*', '병, kit, box, rack, tube 등. 최소재고의 기준 단위'],
    ['수량*', '입고 수량. 0이면 제품만 등록'],
    ['유효기간', 'YYYY-MM-DD (YYYY-MM 이면 그 달 말일로 처리)'],
    ['관리상태', STATUSES.join(' / ') + ' (비우면 미개봉)'],
    ['보관위치', '드롭다운에서 선택. 새 위치는 "상위 > 하위" 형식으로 입력하면 자동 생성'],
    ['최소재고', '총 재고가 이 값 이하이면 경고. 0이면 사용 안 함'],
    ['GTIN', '제조사 바코드 제품코드(선택). 입고 화면에서 스캔으로 연결해도 됩니다'],
    ['주의', '시료에 환자 이름, 등록번호 등 개인정보를 절대 입력하지 마세요'],
  ].map(([k, v]) => ({ k, v })));
  guide.getColumn(2).alignment = { wrapText: true, vertical: 'top' };
  guide.getColumn(1).font = { bold: true };

  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: '재고_일괄등록_양식.xlsx' });
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// 엑셀 열 이름 ↔ 내부 필드
const COLUMNS = [
  ['분류', 'category', true], ['제품명', 'name', true], ['회사', 'company', true], ['Cat#', 'cat_no', true],
  ['단위', 'unit', true], ['수량', 'qty', true], ['Lot', 'lot_no'], ['유효기간', 'expiry_date'], ['관리상태', 'status'],
  ['보관위치', 'location'], ['규격/농도', 'spec'], ['CAS', 'cas_no'], ['유해성', 'hazard'], ['설명', 'description'],
  ['최소재고', 'min_stock'], ['비고', 'note'], ['GTIN', 'gtin'],
];
const ALIASES = { 'cat no': 'cat_no', 'cat.no': 'cat_no', 'catalog': 'cat_no', '카탈로그번호': 'cat_no', '제조사': 'company', '품명': 'name',
  'lot no': 'lot_no', 'lot번호': 'lot_no', '유효기한': 'expiry_date', '사용기한': 'expiry_date', '위치': 'location', '상태': 'status',
  'description': 'description', 'cas no': 'cas_no', 'cas no.': 'cas_no', '규격': 'spec', '농도': 'spec' };

function headerKey(h) {
  const s = String(h || '').replace(/\*/g, '').trim();
  const hit = COLUMNS.find(([label]) => label.toLowerCase() === s.toLowerCase());
  return hit ? hit[1] : ALIASES[s.toLowerCase()] ?? null;
}

function toDate(v) {
  if (v === null || v === undefined || v === '') return '';
  const p = (n) => String(n).padStart(2, '0');
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    // 엑셀 날짜 일련번호 → 날짜 (시간대 영향 없이 UTC 기준, 반올림으로 시차 보정)
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
  }
  if (v instanceof Date) return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  const s = String(v).trim().replace(/[./]/g, '-');
  const m = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/);
  if (!m || +m[2] < 1 || +m[2] > 12) return 'INVALID:' + v;
  const last = new Date(+m[1], +m[2], 0).getDate(); // 일자 없으면 그 달 말일
  if (m[3] && (+m[3] < 1 || +m[3] > last)) return 'INVALID:' + v;
  return `${m[1]}-${m[2].padStart(2, '0')}-${String(m[3] ?? last).padStart(2, '0')}`;
}

function validate(r) {
  const errs = [];
  for (const [label, key, req] of COLUMNS) if (req && (r[key] === '' || r[key] === undefined)) errs.push(`${label} 누락`);
  if (r.category && !CATEGORIES.includes(r.category)) errs.push(`분류는 ${CATEGORIES.join('/')} 중 하나`);
  if (r.status && !STATUSES.includes(r.status)) errs.push(`관리상태는 ${STATUSES.join('/')} 중 하나`);
  if (r.qty !== '' && (isNaN(Number(r.qty)) || Number(r.qty) < 0)) errs.push('수량은 0 이상 숫자');
  if (r.min_stock !== '' && isNaN(Number(r.min_stock))) errs.push('최소재고는 숫자');
  if (String(r.expiry_date).startsWith('INVALID')) errs.push('유효기간 형식(YYYY-MM-DD)');
  if (Number(r.qty) > 0 && !r.location) errs.push('수량이 있으면 보관위치 필요');
  return errs;
}

export async function render(root) {
  root.innerHTML = `
    <div class="cols">
      <section class="card">
        <h3>엑셀 일괄등록</h3>
        <ol class="steps">
          <li><button class="btn" id="x-template">양식 다운로드</button> 후 내용을 채웁니다.</li>
          <li>필수: <b>분류, 제품명, 회사, Cat#, 단위, 수량</b>. 수량이 0이면 제품만 등록합니다.</li>
          <li>보관위치는 <code>냉동고 -20℃ &gt; 1칸</code>처럼 <code>&gt;</code>로 구분합니다. 없는 위치는 자동으로 만들어집니다.</li>
          <li>같은 회사 + Cat# 제품이 이미 있으면 기존 제품에 입고만 추가합니다.</li>
        </ol>
        <label class="file-drop" id="x-drop">
          <input type="file" id="x-file" accept=".xlsx,.xls,.csv" hidden>
          <span>여기를 눌러 파일 선택 또는 파일을 끌어다 놓기<br><small class="muted">.xlsx / .xls / .csv</small></span>
        </label>
        <div id="x-preview"></div>
      </section>
      <section class="card">
        <h3>내보내기</h3>
        <div class="export-list">
          <button class="btn" data-exp="stock">현재 재고 (Lot·위치별)</button>
          <button class="btn" data-exp="products">제품 목록 (총 재고)</button>
          <button class="btn" data-exp="all">전체 백업 (제품 + 재고 + 기록 1년)</button>
        </div>
        <p class="hint">입출고 기록은 <a href="#/history">기록</a> 메뉴에서 기간을 정해 내보낼 수 있습니다.</p>
      </section>
    </div>`;

  $('#x-template').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try { await downloadTemplate(); } catch (err) { toast(err.message, 'error'); } finally { e.target.disabled = false; }
  });

  const handleFile = async (file) => {
    if (!file) return;
    try {
      const XLSX = await loadXLSX();
      const wb = XLSX.read(await file.arrayBuffer(), { cellDates: false });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
      const hi = aoa.findIndex((row) => row.filter((c) => headerKey(c)).length >= 3);
      if (hi < 0) throw new Error('첫 시트에서 제목 행(분류, 제품명, 회사, Cat# …)을 찾지 못했습니다. 양식을 사용해 주세요.');
      const keys = aoa[hi].map(headerKey);
      const rows = aoa.slice(hi + 1)
        .filter((row) => row.some((c) => String(c).trim() !== ''))
        .map((row) => {
          const r = Object.fromEntries(COLUMNS.map(([, k]) => [k, '']));
          keys.forEach((k, i) => { if (k) r[k] = k === 'expiry_date' && typeof row[i] === 'number' ? row[i] : String(row[i] ?? '').trim(); });
          r.expiry_date = toDate(r.expiry_date);
          if (r.qty === '') r.qty = '0';
          return r;
        });
      preview(rows, file.name);
    } catch (err) { toast(err.message, 'error'); }
  };
  $('#x-file').addEventListener('change', (e) => { handleFile(e.target.files[0]); e.target.value = ''; });
  const drop = $('#x-drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); handleFile(e.dataTransfer.files[0]); });

  const preview = (rows, name) => {
    const checked = rows.map((r) => ({ r, errs: validate(r) }));
    const bad = checked.filter((c) => c.errs.length).length;
    $('#x-preview').innerHTML = `
      <div class="row-between"><h3>${esc(name)} · ${rows.length}행 ${bad ? `<span class="badge red">오류 ${bad}행</span>` : '<span class="badge green">오류 없음</span>'}</h3>
        <button class="btn primary" id="x-import" ${bad || !rows.length ? 'disabled' : ''}>${rows.length}행 등록</button></div>
      ${bad ? '<p class="hint">오류가 있는 행을 엑셀에서 고친 뒤 다시 올려 주세요.</p>' : ''}
      <div class="table-wrap tall"><table class="table compact">
        <thead><tr><th>#</th><th>분류</th><th>제품명</th><th>회사</th><th>Cat#</th><th class="num">수량</th><th>단위</th><th>Lot</th><th>유효기간</th><th>보관위치</th><th>확인</th></tr></thead>
        <tbody>${checked.map(({ r, errs }, i) => `<tr class="${errs.length ? 'err' : ''}">
          <td>${i + 1}</td><td>${esc(r.category)}</td><td>${esc(r.name)}</td><td>${esc(r.company)}</td><td>${esc(r.cat_no)}</td>
          <td class="num">${esc(r.qty)}</td><td>${esc(r.unit)}</td><td>${esc(r.lot_no)}</td><td>${esc(r.expiry_date)}</td><td class="small">${esc(r.location)}</td>
          <td class="small">${errs.length ? `<span class="low">${esc(errs.join(', '))}</span>` : '✔'}</td></tr>`).join('')}</tbody>
      </table></div>`;
    $('#x-import')?.addEventListener('click', async (e) => {
      if (!await confirmBox('일괄 등록', `${rows.length}행을 등록합니다. 하나라도 실패하면 전체가 취소됩니다.`)) return;
      e.target.disabled = true;
      try {
        const payload = rows.map((r) => ({ ...r, qty: Number(r.qty || 0), min_stock: r.min_stock === '' ? 0 : Number(r.min_stock), status: r.status || '미개봉' }));
        const res = await store.api.rpc('import_rows', { rows: payload });
        await refreshBootstrap(); refreshAlertBadge();
        toast(`완료: 신규 제품 ${res.new_products}개, 입고 ${res.received}건`);
        $('#x-preview').innerHTML = `<p class="ok-box">✔ ${res.rows}행 처리 완료 — 신규 제품 ${res.new_products}개, 입고 ${res.received}건. <a href="#/stock">재고 현황 보기</a></p>`;
      } catch (err) { toast(err.message, 'error'); e.target.disabled = false; }
    });
  };

  // 내보내기
  const stockRows = (stock) => stock.map((s) => ({
    분류: s.category, 제품명: s.name, 회사: s.company, 'Cat#': s.cat_no, '규격/농도': s.spec, Lot: s.lot_no,
    유효기간: fmtDate(s.expiry_date), 관리상태: s.status, 보관위치: locationPath(s.location_id), 수량: Number(s.qty), 단위: s.unit,
    소분여부: s.parent_lot_id ? '소분' : '', 입고일: fmtDate(s.received_date), CAS: s.cas_no, 유해성: s.hazard, 'Lot 비고': s.lot_note,
  }));
  const productRows = (products) => products.map((p) => ({
    분류: p.category, 제품명: p.name, 회사: p.company, 'Cat#': p.cat_no, 단위: p.unit, '규격/농도': p.spec,
    '총 재고': Math.round(Number(p.total) * 1000) / 1000, 최소재고: Number(p.min_stock), 부족: p.min_stock > 0 && p.total <= p.min_stock ? '부족' : '',
    CAS: p.cas_no, 유해성: p.hazard, 설명: p.description, 비고: p.note, 사용: p.active ? 'Y' : 'N',
  }));
  root.querySelector('.export-list').addEventListener('click', async (e) => {
    const kind = e.target.closest('[data-exp]')?.dataset.exp; if (!kind) return;
    const d = new Date().toISOString().slice(0, 10);
    try {
      if (kind === 'stock') await downloadXlsx(`현재재고_${d}.xlsx`, { 재고: stockRows(await store.api.rpc('list_stock')) });
      if (kind === 'products') await downloadXlsx(`제품목록_${d}.xlsx`, { 제품: productRows(await store.api.rpc('list_products')) });
      if (kind === 'all') {
        const [p, s, t] = await Promise.all([store.api.rpc('list_products'), store.api.rpc('list_stock'),
          store.api.rpc('list_transactions', { p_limit: 20000, p_from: new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10) })]);
        await downloadXlsx(`재고관리_백업_${d}.xlsx`, { 제품: productRows(p), 재고: stockRows(s), 기록: t.map(txRow) });
      }
    } catch (err) { toast(err.message, 'error'); }
  });
}
