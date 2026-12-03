// 각 화면의 엑셀 내보내기 정의 (서식은 xlsx.js)
import { store, categoryNames, fmtDate, fmtDateTime, today, daysUntil, warnDays, locationPath, locationTree } from './ui.js';
import { exportXlsx } from './xlsx.js';

const num = (v) => (v === null || v === undefined || v === '' ? '' : Math.round(Number(v) * 1000) / 1000);
const locOrder = () => new Map(locationTree(true).map((l, i) => [l.id, i]));

function expiryTone(date) {
  const d = daysUntil(date);
  if (d === null) return null;
  if (d < 0) return 'red';
  if (d <= warnDays()) return 'orange';
  return null;
}
const daysText = (date) => { const d = daysUntil(date); return d === null ? '' : d; };

// ---------- 재고 ----------
function stockDetail(stock) {
  const order = locOrder();
  return [...stock]
    .sort((a, b) => (order.get(a.location_id) ?? 1e9) - (order.get(b.location_id) ?? 1e9) || a.name.localeCompare(b.name, 'ko') || String(a.expiry_date || '9').localeCompare(String(b.expiry_date || '9')))
    .map((s) => ({
      보관위치: locationPath(s.location_id), 분류: s.category, 세부분류: s.subcategory || '', 제품명: s.name, 회사: s.company, 'Cat#': s.cat_no, '규격/농도': s.spec,
      Lot: s.lot_no, 유효기간: fmtDate(s.expiry_date), '남은 일수': daysText(s.expiry_date), 관리상태: s.status,
      수량: num(s.qty), 단위: s.unit, 소분: s.parent_lot_id ? '소분' : '', 입고일: fmtDate(s.received_date),
      '실사 수량(기입)': '', '확인 메모': '',
      _tone: expiryTone(s.expiry_date),
    }));
}
function productTotals(products, stock) {
  return products.filter((p) => p.active).map((p) => {
    const mine = stock.filter((s) => s.product_id === p.id);
    const earliest = mine.map((s) => s.expiry_date).filter(Boolean).sort()[0];
    const low = p.min_stock > 0 && p.total <= p.min_stock;
    return {
      분류: p.category, 세부분류: p.subcategory || '', 제품명: p.name, 회사: p.company, 'Cat#': p.cat_no, '규격/농도': p.spec, 단위: p.unit,
      '총 재고': num(p.total), 최소재고: num(p.min_stock) || '', '재고 상태': low ? '부족' : '', 'Lot·위치 수': mine.length,
      '가장 빠른 유효기간': fmtDate(earliest), 'GTIN': p.gtin || '',
      _tone: low ? 'red' : expiryTone(earliest) === 'red' ? 'orange' : null,
    };
  });
}
function stockSummary(products, stock, alerts) {
  const active = products.filter((p) => p.active);
  const by = (k) => alerts.filter((a) => a.kind === k).length;
  const cats = categoryNames(true).map((c) => [`  ${c}`, active.filter((p) => p.category === c).length]).filter(([, n]) => n);
  return [
    ['기준 일시', fmtDateTime(new Date())],
    ['', ''],
    ['등록 제품 (사용 중)', active.length], ...cats,
    ['재고 항목 (Lot·위치별)', stock.length],
    ['보관위치 수', store.locations.filter((l) => l.active).length],
    ['', ''],
    ['유효기간 만료', by('expired'), by('expired') ? 'red' : null],
    [`유효기간 임박 (${warnDays()}일 이내)`, by('expiring'), by('expiring') ? 'orange' : null],
    ['재고 부족 (최소재고 이하)', by('low'), by('low') ? 'red' : null],
    ['', ''],
    ['색 표시', '빨강 = 만료/부족, 주황 = 임박'],
    ['실사 방법', '"재고 상세"를 위치순으로 인쇄 → "실사 수량" 칸에 기입 → 차이는 앱의 실사 조정으로 반영'],
  ];
}

export async function exportStock() {
  const [stock, products, alerts] = await Promise.all([store.api.rpc('list_stock'), store.api.rpc('list_products'), store.api.rpc('get_alerts')]);
  await exportXlsx(`현재재고_${today()}.xlsx`, [
    { name: '요약', title: '재고 현황 요약', kv: stockSummary(products, stock, alerts) },
    { name: '재고 상세', title: '재고 상세 (보관위치순 · 실사 점검표)', rows: stockDetail(stock), freezeCols: 4,
      center: ['관리상태', '소분', '단위', '남은 일수'], widths: { '실사 수량(기입)': 14, '확인 메모': 22 } },
    { name: '제품별 합계', title: '제품별 재고 합계', rows: productTotals(products, stock), freezeCols: 2, center: ['분류', '재고 상태', '단위'] },
  ]);
}

// ---------- 제품 ----------
function productRows(products) {
  return products.map((p) => {
    const low = p.min_stock > 0 && p.total <= p.min_stock;
    return {
      분류: p.category, 세부분류: p.subcategory || '', 제품명: p.name, 회사: p.company, 'Cat#': p.cat_no, '규격/농도': p.spec, 단위: p.unit,
      '총 재고': num(p.total), 최소재고: num(p.min_stock) || '', '재고 상태': !p.active ? '미사용' : low ? '부족' : '',
      CAS: p.cas_no, 유해성: p.hazard, GTIN: p.gtin || '', 설명: p.description, 비고: p.note,
      _tone: !p.active ? 'gray' : low ? 'red' : null,
    };
  });
}
export async function exportProducts() {
  const products = await store.api.rpc('list_products');
  await exportXlsx(`제품목록_${today()}.xlsx`, [
    { name: '제품', title: '제품 목록', rows: productRows(products), freezeCols: 2, center: ['분류', '재고 상태', '단위'], note: '빨강 = 재고 부족, 회색 = 미사용' },
  ]);
}

// ---------- 기록 ----------
export function txRows(tx) {
  return tx.map((t) => ({
    일시: fmtDateTime(t.created_at), 유형: t.type, 제품명: t.product_name, 회사: t.company, 'Cat#': t.cat_no, Lot: t.lot_no,
    수량: num(t.qty), 단위: t.unit, '소분 결과': t.type === '소분' ? `${num(t.child_qty)} ${t.child_unit}` : '', '용도/프로젝트': t.purpose || '',
    출발위치: t.from_path ?? '', 도착위치: t.to_path && t.to_path !== t.from_path ? t.to_path : '', 비고: t.note, 사용자: t.user_name,
    _tone: t.type === '폐기' ? 'red' : t.type === '입고' ? 'green' : t.type === '실사조정' ? 'orange' : null,
  }));
}
export async function exportTransactions(tx, from, to) {
  await exportXlsx(`입출고기록_${from || '처음'}_${to || today()}.xlsx`, [
    { name: '기록', title: `입출고 기록 (${from || '처음'} ~ ${to || today()})`, rows: txRows(tx), freezeCols: 3,
      center: ['유형', '단위', '사용자'], note: '초록 = 입고, 주황 = 실사조정, 빨강 = 폐기' },
  ]);
}

// ---------- 주문 ----------
export function orderRows(orders) {
  return orders.map((o) => ({
    번호: o.id, 상태: o.status, 긴급: o.urgency === '긴급' ? '긴급' : '', 분류: o.category, 품목: o.item_name, 회사: o.company, 'Cat#': o.cat_no,
    규격: o.spec, 수량: num(o.qty), 단위: o.unit, 입고수량: num(o.received_qty), 단가: o.unit_price ?? '',
    합계: o.unit_price !== null && o.unit_price !== undefined ? num(o.unit_price * o.qty) : '',
    구매처: o.vendor, 주문번호: o.po_no, 도착예정: fmtDate(o.expected_date), 요청자: o.requester, 요청일시: fmtDateTime(o.requested_at),
    '요청 수량': o.requested_qty !== null && Number(o.requested_qty) !== Number(o.qty) ? num(o.requested_qty) : '', 발주자: o.orderer ?? '', 발주일시: fmtDateTime(o.ordered_at), 사유: o.reason, 비고: o.note,
    _tone: ['취소', '삭제'].includes(o.status) ? 'gray' : o.status === '입고완료' ? 'green' : o.urgency === '긴급' ? 'red' : o.status === '요청' ? 'orange' : o.status === '주문중' ? 'blue' : null,
  }));
}
export async function exportOrders(orders, label = '주문 목록') {
  await exportXlsx(`주문목록_${today()}.xlsx`, [
    { name: '주문', title: label, rows: orderRows(orders), freezeCols: 2, center: ['번호', '상태', '긴급', '분류', '단위'],
      note: '빨강 = 긴급, 주황 = 요청 대기, 파랑 = 주문중, 초록 = 입고완료' },
  ]);
}

// ---------- 경고 ----------
const KIND = { expired: '유효기간 만료', expiring: '유효기간 임박', low: '재고 부족' };
export async function exportAlerts(alerts) {
  await exportXlsx(`경고목록_${today()}.xlsx`, [
    { name: '경고', title: '경고 목록', freezeCols: 2, center: ['구분', '단위', '남은 일수', '확인'],
      rows: alerts.map((a) => ({
        구분: KIND[a.kind], 제품명: a.name, 회사: a.company, 'Cat#': a.cat_no, Lot: a.lot_no ?? '', 유효기간: fmtDate(a.expiry_date),
        '남은 일수': a.days_left ?? '', 수량: num(a.total), 단위: a.unit, 최소재고: a.min_stock !== undefined ? num(a.min_stock) : '', 위치: a.locations ?? '',
        확인: a.ack ? '확인' : '', 확인자: a.ack?.user_name ?? '', 확인일시: a.ack ? fmtDateTime(a.ack.acked_at) : '', 확인메모: a.ack?.note ?? '',
        _tone: a.ack ? 'gray' : a.kind === 'expiring' ? 'orange' : 'red',
      })), note: '회색 = 확인 완료' },
  ]);
}

// ---------- 전체 백업 ----------
export async function exportBackup() {
  const from = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const [products, stock, alerts, tx, orders, audit] = await Promise.all([
    store.api.rpc('list_products'), store.api.rpc('list_stock'), store.api.rpc('get_alerts'),
    store.api.rpc('list_transactions', { p_limit: 20000, p_from: from }), store.api.rpc('list_orders'),
    store.api.rpc('list_audit', { p_limit: 20000, p_from: from }),
  ]);
  await exportXlsx(`재고관리_백업_${today()}.xlsx`, [
    { name: '요약', title: '전체 백업 요약', kv: [...stockSummary(products, stock, alerts), ['', ''], ['기록 기간', `${from} ~ ${today()} (${tx.length}건)`], ['주문', `${orders.length}건`]] },
    { name: '제품', title: '제품 목록', rows: productRows(products), freezeCols: 2, center: ['분류', '재고 상태', '단위'] },
    { name: '재고', title: '재고 상세 (보관위치순)', rows: stockDetail(stock), freezeCols: 3, center: ['분류', '관리상태', '소분', '단위', '남은 일수'] },
    { name: '기록', title: `입출고 기록 (${from} ~ ${today()})`, rows: txRows(tx), freezeCols: 3, center: ['유형', '단위', '사용자'] },
    { name: '주문', title: '주문 목록', rows: orderRows(orders), freezeCols: 2, center: ['번호', '상태', '긴급', '분류', '단위'] },
    { name: '변경 이력', title: `변경 이력 (${from} ~ ${today()})`, rows: auditRows(audit), freezeCols: 3, center: ['대상', '작업', '사용자'], widths: { '변경 내용': 60 } },
    { name: '보관위치', title: '보관위치', rows: locationTree(true).map((l) => ({ 보관위치: l.path, 메모: l.note, 상태: l.active ? '' : '숨김', _tone: l.active ? null : 'gray' })) },
  ]);
}

// ---------- 변경 이력 ----------
export function auditRows(rows) {
  return rows.map((a) => ({
    일시: fmtDateTime(a.created_at), 대상: a.entity, 항목: a.entity_label, 작업: a.action,
    '변경 내용': (a.detail || '').replaceAll(' / ', '\n'), 사용자: a.user_name || '',
  }));
}
export async function exportAudit(rows, from, to) {
  await exportXlsx(`변경이력_${from || '처음'}_${to || today()}.xlsx`, [
    { name: '변경 이력', title: `변경 이력 (${from || '처음'} ~ ${to || today()})`, rows: auditRows(rows), freezeCols: 3,
      center: ['대상', '작업', '사용자'], widths: { '변경 내용': 60 }, note: '제품·Lot·보관위치·분류·사용자·설정 변경' },
  ]);
}

// ---------- Lot 추적 ----------
export async function exportLotTrace(tr) {
  const p = tr.product;
  const lotName = new Map(tr.lots.map((l) => [Number(l.id), `${l.lot_no || '-'}${l.parent_lot_id ? ' (소분)' : ''}${l.status !== '미개봉' ? ` · ${l.status}` : ''}`]));
  const events = [
    ...tr.events.map((e) => ({ at: e.created_at, row: {
      일시: fmtDateTime(e.created_at), 구분: e.type, Lot: lotName.get(Number(e.lot_id)) || '', 수량: num(e.qty), 단위: e.unit,
      '결과(소분·상태)': e.child_lot_id ? `${num(e.child_qty)} ${e.child_unit} (${lotName.get(Number(e.child_lot_id)) || ''})` : '',
      출발위치: e.from_path || '', 도착위치: e.to_path && e.to_path !== e.from_path ? e.to_path : '', '용도/프로젝트': e.purpose || '',
      비고: e.note || '', 사용자: e.user_name || '',
      _tone: e.type === '입고' ? 'green' : e.type === '폐기' ? 'red' : e.type === '실사조정' ? 'orange' : null } })),
    ...tr.audits.map((a) => ({ at: a.created_at, row: {
      일시: fmtDateTime(a.created_at), 구분: '정보 수정', Lot: lotName.get(Number(a.entity_id)) || '', 수량: '', 단위: '', '결과(소분·상태)': '',
      출발위치: '', 도착위치: '', '용도/프로젝트': '', 비고: (a.detail || '').replaceAll(' / ', '\n'), 사용자: a.user_name || '', _tone: 'blue' } })),
  ].sort((x, y) => String(x.at).localeCompare(String(y.at))).map((x) => x.row);
  const mainLot = tr.lots.find((l) => Number(l.id) === Number(tr.start));
  await exportXlsx(`Lot추적_${(mainLot?.lot_no || 'lot').replace(/[\/:*?"<>|]/g, '_')}_${today()}.xlsx`, [
    { name: '요약', title: `Lot 추적 — ${p.name}`, kv: [
      ['제품', p.name], ['분류', p.subcategory ? `${p.category} > ${p.subcategory}` : p.category], ['회사 / Cat#', `${p.company} / ${p.cat_no}`],
      ['기준 Lot', mainLot ? lotName.get(Number(mainLot.id)) : ''], ['연결된 재고단위', `${tr.lots.length}개`], ['이력', `${events.length}건`]] },
    { name: '재고단위', title: '연결된 재고단위', rows: tr.lots.map((l) => ({
      Lot: l.lot_no || '-', 구분: l.parent_lot_id ? `소분 ← ${lotName.get(Number(l.parent_lot_id)) || ''}` : '', 유효기간: fmtDate(l.expiry_date),
      관리상태: l.status, '현재 수량': num(l.qty), 단위: l.unit, 위치: l.locations || '', 입고일: fmtDate(l.received_date), 비고: l.note || '' })) },
    { name: '이력', title: 'Lot 이력 (시간순)', rows: events, freezeCols: 2, center: ['구분', '단위', '사용자'], widths: { 비고: 40 } },
  ]);
}
