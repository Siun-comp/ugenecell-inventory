// 엑셀 일괄등록 / 내보내기
import { store, esc, $, fmtQty, fmtDate, CATEGORIES, STATUSES, loadXLSX, downloadXlsx, toast, refreshBootstrap, refreshAlertBadge, locationPath, confirmBox } from '../ui.js';
import { txRow } from './history.js';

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
  if (v instanceof Date) {
    const p = (n) => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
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

  $('#x-template').addEventListener('click', async () => {
    const XLSX = await loadXLSX();
    const header = COLUMNS.map(([l, , req]) => (req ? l + '*' : l));
    const ex = [
      ['시약', 'TaqMan Fast Advanced Master Mix', 'Thermo Fisher', '4444557', '병', 3, 'A1234', '2027-03-31', '미개봉', '냉동고 -20℃ > 1칸', '5 mL', '', '', '', 2, ''],
      ['소모품', 'Filter tip 200 µL', 'Axygen', 'TF-200-R-S', 'rack', 10, '', '', '미개봉', '상온 선반', '96/rack', '', '', '', 5, ''],
      ['시료', '양성 대조 DNA', '자체', 'PC-2026-01', 'tube', 12, '', '', '소분', '초저온 -80℃ > 박스 1', '100 µL', '', '', '환자정보 입력 금지', 0, ''],
    ];
    const ws = XLSX.utils.aoa_to_sheet([header, ...ex]);
    ws['!cols'] = header.map((h) => ({ wch: Math.max(10, h.length * 2 + 4) }));
    const guide = XLSX.utils.aoa_to_sheet([
      ['항목', '설명'],
      ['분류*', CATEGORIES.join(' / ')],
      ['제품명*, 회사*, Cat#*', '회사+Cat# 조합으로 같은 제품을 구분합니다. 시료는 회사=출처(예: 자체), Cat#=내부코드'],
      ['단위*', '병, kit, box, rack, tube 등. 최소재고의 기준 단위'],
      ['수량*', '입고 수량. 0이면 제품만 등록'],
      ['유효기간', 'YYYY-MM-DD (YYYY-MM 이면 그 달 말일로 처리)'],
      ['관리상태', STATUSES.join(' / ') + ' (비우면 미개봉)'],
      ['보관위치', '상위 > 하위 형식. 예: 냉동고 -20℃ > 1칸. 없으면 자동 생성'],
      ['최소재고', '총 재고가 이 값 이하이면 경고. 0이면 사용 안 함'],
      ['GTIN', '제조사 바코드 제품코드(선택). 입고 화면에서 스캔으로 연결해도 됩니다'],
      ['주의', '시료에 환자 이름, 등록번호 등 개인정보를 절대 입력하지 마세요'],
      ['예시 행', '양식의 예시 3행은 지우고 사용하세요'],
    ]);
    guide['!cols'] = [{ wch: 22 }, { wch: 80 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '입고목록');
    XLSX.utils.book_append_sheet(wb, guide, '작성방법');
    XLSX.writeFile(wb, '재고_일괄등록_양식.xlsx');
  });

  const handleFile = async (file) => {
    if (!file) return;
    try {
      const XLSX = await loadXLSX();
      const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
      const hi = aoa.findIndex((row) => row.filter((c) => headerKey(c)).length >= 3);
      if (hi < 0) throw new Error('첫 시트에서 제목 행(분류, 제품명, 회사, Cat# …)을 찾지 못했습니다. 양식을 사용해 주세요.');
      const keys = aoa[hi].map(headerKey);
      const rows = aoa.slice(hi + 1)
        .filter((row) => row.some((c) => String(c).trim() !== ''))
        .map((row) => {
          const r = Object.fromEntries(COLUMNS.map(([, k]) => [k, '']));
          keys.forEach((k, i) => { if (k) r[k] = row[i] instanceof Date ? row[i] : String(row[i] ?? '').trim(); });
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
