// 엑셀 내보내기/양식 파일 검사: 실제 내보내기 코드로 파일을 만들어 다시 읽어 확인
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { setupDb, isoDate } from './helpers.mjs';

const { store, refreshBootstrap } = await import('../js/ui.js');
const { setSaver } = await import('../js/xlsx.js');
const ex = await import('../js/exports.js');
const { downloadTemplate } = await import('../js/pages/excel.js');

const files = {};
setSaver((name, buf) => { files[name] = buf; });
const open = async (prefix) => {
  const name = Object.keys(files).find((n) => n.startsWith(prefix));
  assert.ok(name, `${prefix} 파일 생성`);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(files[name]); return wb;
};
const fonts = (wb) => { const s = new Set(); wb.worksheets.forEach((ws) => ws.eachRow((r) => r.eachCell((c) => s.add(c.font?.name)))); return [...s]; };
const ymd = (d) => d.toISOString().slice(0, 10); // 엑셀 날짜는 UTC 자정으로 저장됨

const t = await setupDb();
globalThis.window = { ExcelJS }; // DB 생성 후에 설정 (PGlite 가 브라우저로 오인하지 않도록)
store.api = { rpc: t.rpc };
const fz = await t.loc('냉동고 > 1칸'), shelf = await t.loc('상온 선반');
const pA = await t.product({ name: '마스터믹스', company: 'T', cat_no: 'MM1', min_stock: 5 });
const pB = await t.product({ name: 'Filter tip', company: 'A', cat_no: 'TIP', unit: 'rack', category: '소모품' });
await t.rpc('receive', { p: { product_id: pA, lot_no: 'OLD', expiry_date: isoDate(-3), qty: 1, location_id: fz } });
await t.rpc('receive', { p: { product_id: pA, lot_no: 'SOON', expiry_date: isoDate(10), qty: 2, location_id: shelf } });
await t.rpc('receive', { p: { product_id: pB, qty: 10, location_id: shelf } });
await t.rpc('create_order', { p: { product_id: pA, qty: 5, urgency: '긴급' } });
await refreshBootstrap();

test('현재 재고: 요약·위치순 상세(실사칸)·제품별 합계, 맑은 고딕, 날짜/숫자 형식, 색 표시', async () => {
  await ex.exportStock();
  const wb = await open('현재재고_');
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['요약', '재고 상세', '제품별 합계']);
  assert.deepEqual(fonts(wb), ['맑은 고딕']);
  const ws = wb.getWorksheet('재고 상세');
  assert.match(String(ws.getCell('A1').value), /재고 상세/);
  assert.match(String(ws.getCell('A2').value), /3건/);
  assert.equal(ws.views[0].ySplit, 3);
  const head = ws.getRow(3).values.slice(1);
  assert.ok(head.includes('실사 수량(기입)') && head[0] === '보관위치');
  const col = (h) => head.indexOf(h) + 1;
  // 위치 트리 순서: 냉동고 > 1칸 이 상온 선반보다 먼저
  assert.equal(ws.getRow(4).getCell(1).value, '냉동고 > 1칸');
  const exp = ws.getRow(4).getCell(col('유효기간'));
  assert.ok(exp.value instanceof Date); assert.equal(ymd(exp.value), isoDate(-3)); assert.equal(exp.numFmt, 'yyyy-mm-dd');
  assert.equal(typeof ws.getRow(4).getCell(col('수량')).value, 'number');
  assert.equal(ws.getRow(4).getCell(1).fill.fgColor.argb, 'FFFDECEE', '만료 행 빨강');
  assert.equal(ws.pageSetup.orientation, 'landscape');
  const totals = wb.getWorksheet('제품별 합계');
  const mm = totals.getRows(4, totals.rowCount - 3).find((r) => r.getCell(2).value === '마스터믹스');
  assert.equal(mm.getCell(9).value, '부족');
});

test('제품 / 기록 / 주문 / 경고 / 전체 백업 내보내기', async () => {
  await ex.exportProducts();
  await ex.exportTransactions(await t.rpc('list_transactions', {}), isoDate(-30), isoDate(0));
  await ex.exportOrders(await t.rpc('list_orders'));
  await ex.exportAlerts(await t.rpc('get_alerts'));
  await ex.exportBackup();
  for (const prefix of ['제품목록_', '입출고기록_', '주문목록_', '경고목록_', '재고관리_백업_']) {
    const wb = await open(prefix);
    assert.deepEqual(fonts(wb), ['맑은 고딕'], prefix);
    for (const ws of wb.worksheets.filter((w) => w.name !== '요약')) assert.equal(ws.views[0].ySplit, 3, `${prefix} ${ws.name} 틀 고정`);
  }
  const bk = await open('재고관리_백업_');
  assert.deepEqual(bk.worksheets.map((w) => w.name), ['요약', '제품', '재고', '기록', '주문', '보관위치']);
  const tx = (await open('입출고기록_')).worksheets[0];
  assert.ok(tx.getRow(4).getCell(1).value instanceof Date, '일시는 날짜시간 형식');
  const od = (await open('주문목록_')).worksheets[0];
  assert.equal(od.getRow(4).getCell(3).value, '긴급');
});

test('일괄등록 양식: 맑은 고딕(빈 입력칸 포함), 드롭다운, 틀 고정', async () => {
  await downloadTemplate();
  const wb = await open('재고_일괄등록_양식');
  assert.deepEqual(fonts(wb), ['맑은 고딕']);
  const ws = wb.getWorksheet('입고목록');
  assert.equal(ws.getCell('A300').font?.name, '맑은 고딕', '드롭다운 입력칸');
  for (let c = 1; c <= ws.columnCount; c++) assert.equal(ws.getColumn(c).font?.name, '맑은 고딕', `${c}열 기본 글꼴`);
  assert.equal(ws.views[0].ySplit, 1);
  assert.match(ws.getCell('J2').dataValidation.formulae[0], /보관위치/);
  assert.deepEqual(wb.getWorksheet('보관위치').getColumn(1).values.slice(2), ['냉동고', '냉동고 > 1칸', '상온 선반']);
});
