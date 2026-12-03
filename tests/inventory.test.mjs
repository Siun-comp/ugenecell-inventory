// 재고 로직 시나리오 테스트 — 실행: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupDb, isoDate } from './helpers.mjs';

const rejects = (p, re) => assert.rejects(p, (e) => { assert.match(e.message, re); return true; });

test('입고 10 → 출고 3 → 실사 보정 8: 수량, 기록, 장부 일치', async () => {
  const t = await setupDb();
  const shelf = await t.loc('냉동고 > 1칸');
  const pid = await t.product({ name: 'Master Mix', company: 'T', cat_no: 'MM1' });
  const lot = await t.rpc('receive', { p: { product_id: pid, lot_no: 'A1', qty: 10, location_id: shelf } });
  await t.rpc('consume', { p_lot: lot, p_location: shelf, p_qty: 3, p_note: 'PCR' });
  assert.equal(await t.qtyAt(lot, shelf), 7);
  await t.rpc('adjust_stock', { p_lot: lot, p_location: shelf, p_new_qty: 8, p_note: '실사' });
  assert.equal(await t.qtyAt(lot, shelf), 8);

  const tx = await t.rpc('list_transactions', { p_product: pid });
  assert.deepEqual(tx.map((x) => [x.type, Number(x.qty)]).reverse(), [['입고', 10], ['출고', 3], ['실사조정', 1]]);
  assert.ok(tx.every((x) => x.user_name === '관리자'));
  assert.ok(await t.ledgerOk(), '기록 합계 = 현재 재고');
});

test('재고 부족/잘못된 수량은 거부되고 아무것도 바뀌지 않음', async () => {
  const t = await setupDb();
  const a = await t.loc('A');
  const pid = await t.product({ name: 'Tip', company: 'X', cat_no: 'T1', unit: 'rack' });
  const lot = await t.rpc('receive', { p: { product_id: pid, qty: 5, location_id: a } });
  await rejects(t.rpc('consume', { p_lot: lot, p_location: a, p_qty: 6 }), /재고가 부족/);
  await rejects(t.rpc('consume', { p_lot: lot, p_location: a, p_qty: 0 }), /0보다/);
  await rejects(t.rpc('consume', { p_lot: lot, p_location: a, p_qty: -1 }), /0보다/);
  await rejects(t.rpc('adjust_stock', { p_lot: lot, p_location: a, p_new_qty: -1 }), /0 이상/);
  assert.equal(await t.qtyAt(lot, a), 5);
  assert.equal((await t.rpc('list_transactions', { p_product: pid })).length, 1);
  assert.ok(await t.ledgerOk());
});

test('이동은 출발지 감소 + 도착지 증가, 총량 불변', async () => {
  const t = await setupDb();
  const a = await t.loc('A'), b = await t.loc('B');
  const pid = await t.product({ name: 'Tube', company: 'E', cat_no: 'E1', unit: 'bag' });
  const lot = await t.rpc('receive', { p: { product_id: pid, qty: 4, location_id: a } });
  await t.rpc('move_stock', { p_lot: lot, p_from: a, p_to: b, p_qty: 3 });
  assert.equal(await t.qtyAt(lot, a), 1);
  assert.equal(await t.qtyAt(lot, b), 3);
  assert.equal(await t.total(pid), 4);
  await rejects(t.rpc('move_stock', { p_lot: lot, p_from: a, p_to: b, p_qty: 2 }), /재고가 부족/);
  await t.rpc('move_stock', { p_lot: lot, p_from: a, p_to: b, p_qty: 1 });
  assert.equal((await t.stockOf(pid)).length, 1, '0이 된 위치 행은 사라짐');
  assert.ok(await t.ledgerOk());
});

test('소분: 1병 → 50 tube, Lot/유효기간 승계, 총 재고 환산', async () => {
  const t = await setupDb();
  const fz = await t.loc('냉동고'), ul = await t.loc('초저온');
  const pid = await t.product({ name: 'Primer', company: 'B', cat_no: 'P1', min_stock: 2 });
  const lot = await t.rpc('receive', { p: { product_id: pid, lot_no: 'L9', expiry_date: isoDate(100), qty: 3, location_id: fz } });
  const child = await t.rpc('aliquot', { p_lot: lot, p_from: fz, p_src_qty: 1, p_to: ul, p_count: 50, p_unit: 'tube' });
  await t.rpc('consume', { p_lot: child, p_location: ul, p_qty: 10 });
  const rows = await t.stockOf(pid);
  const c = rows.find((r) => r.lot_id === Number(child));
  assert.equal(c.lot_no, 'L9');
  assert.equal(c.expiry_date, isoDate(100));
  assert.equal(c.status, '소분');
  assert.equal(Number(c.qty), 40);
  assert.equal(await t.total(pid), 2 + 40 / 50);
  assert.ok(await t.ledgerOk());
});

test('관리상태 변경: 미개봉 5 중 1 개봉 → 별도 재고단위', async () => {
  const t = await setupDb();
  const a = await t.loc('A');
  const pid = await t.product({ name: 'Kit', company: 'Q', cat_no: 'K1', unit: 'kit' });
  const lot = await t.rpc('receive', { p: { product_id: pid, lot_no: 'Q1', qty: 5, location_id: a } });
  const opened = await t.rpc('change_status', { p_lot: lot, p_location: a, p_qty: 1, p_status: '개봉' });
  const rows = await t.stockOf(pid);
  assert.deepEqual(rows.map((r) => [r.status, Number(r.qty)]).sort(), [['개봉', 1], ['미개봉', 4]]);
  assert.notEqual(Number(opened), Number(lot));
  assert.equal(await t.total(pid), 5);
  assert.ok(await t.ledgerOk());
});

test('같은 제품·Lot·상태로 다시 입고하면 같은 재고단위에 합산', async () => {
  const t = await setupDb();
  const a = await t.loc('A');
  const pid = await t.product({ name: 'Buffer', company: 'S', cat_no: 'B1' });
  const l1 = await t.rpc('receive', { p: { product_id: pid, lot_no: 'X', expiry_date: isoDate(50), qty: 2, location_id: a } });
  const l2 = await t.rpc('receive', { p: { product_id: pid, lot_no: 'X', expiry_date: isoDate(50), qty: 3, location_id: a } });
  const l3 = await t.rpc('receive', { p: { product_id: pid, lot_no: 'Y', expiry_date: isoDate(50), qty: 1, location_id: a } });
  assert.equal(Number(l1), Number(l2));
  assert.notEqual(Number(l1), Number(l3));
  assert.equal(await t.qtyAt(l1, a), 5);
});

test('FEFO: 유효기간 빠른 순으로 차감, 만료·보류 재고 제외', async () => {
  const t = await setupDb();
  const a = await t.loc('A'), b = await t.loc('B');
  const pid = await t.product({ name: 'Enzyme', company: 'N', cat_no: 'N1', unit: 'vial' });
  const late = await t.rpc('receive', { p: { product_id: pid, lot_no: 'LATE', expiry_date: isoDate(300), qty: 10, location_id: a } });
  const soon = await t.rpc('receive', { p: { product_id: pid, lot_no: 'SOON', expiry_date: isoDate(20), qty: 3, location_id: b } });
  const noexp = await t.rpc('receive', { p: { product_id: pid, lot_no: 'NOEXP', qty: 10, location_id: a } });
  const expired = await t.rpc('receive', { p: { product_id: pid, lot_no: 'OLD', expiry_date: isoDate(-1), qty: 10, location_id: a } });
  const hold = await t.rpc('receive', { p: { product_id: pid, lot_no: 'HOLD', expiry_date: isoDate(5), qty: 10, location_id: a, status: '보류' } });

  const plan = await t.rpc('fefo_plan', { p_product: pid, p_qty: 5 });
  assert.deepEqual(plan.allocations.map((x) => [x.lot_no, Number(x.take)]), [['SOON', 3], ['LATE', 2]]);

  const out = await t.rpc('issue_fefo', { p_product: pid, p_qty: 5, p_note: 'run1' });
  assert.deepEqual(out.map((x) => [x.lot_no, Number(x.take)]), [['SOON', 3], ['LATE', 2]]);
  assert.equal(await t.qtyAt(soon, b), 0);
  assert.equal(await t.qtyAt(late, a), 8);
  assert.equal(await t.qtyAt(expired, a), 10, '만료 Lot 은 건드리지 않음');
  assert.equal(await t.qtyAt(hold, a), 10, '보류 Lot 은 건드리지 않음');

  // 위치 제한
  await rejects(t.rpc('issue_fefo', { p_product: pid, p_qty: 1, p_location: b }), /사용 가능한 재고가 부족/);
  // 부족하면 전체 취소 (부분 출고 없음)
  await rejects(t.rpc('issue_fefo', { p_product: pid, p_qty: 19 }), /부족/);
  assert.equal(await t.qtyAt(late, a), 8);
  assert.equal(await t.qtyAt(noexp, a), 10);
  await t.rpc('issue_fefo', { p_product: pid, p_qty: 18 });
  assert.equal(await t.qtyAt(late, a), 0);
  assert.equal(await t.qtyAt(noexp, a), 0, '유효기간 없는 Lot 은 마지막');
  assert.ok(await t.ledgerOk());
});

test('FEFO: 같은 유효기간이면 개봉된 것을 먼저 사용', async () => {
  const t = await setupDb();
  const a = await t.loc('A');
  const pid = await t.product({ name: 'dNTP', company: 'N', cat_no: 'D1', unit: 'tube' });
  const lot = await t.rpc('receive', { p: { product_id: pid, lot_no: 'Z', expiry_date: isoDate(40), qty: 5, location_id: a } });
  await t.rpc('change_status', { p_lot: lot, p_location: a, p_qty: 1, p_status: '개봉' });
  await t.rpc('issue_fefo', { p_product: pid, p_qty: 1 });
  const rows = await t.stockOf(pid);
  assert.equal(rows.find((r) => r.status === '개봉'), undefined, '개봉분이 먼저 소진됨');
  assert.equal(Number(rows.find((r) => r.status === '미개봉').qty), 4);
});

test('기록은 수정·삭제할 수 없고, 테이블 직접 쓰기/내부 함수 호출은 차단', async () => {
  const t = await setupDb();
  const a = await t.loc('A');
  const pid = await t.product({ name: 'X', company: 'X', cat_no: 'X' });
  const lot = await t.rpc('receive', { p: { product_id: pid, qty: 1, location_id: a } });
  await rejects(t.db.query(`update public.transactions set qty = 999`), /수정하거나 삭제할 수 없습니다/);
  await rejects(t.db.query(`delete from public.transactions`), /수정하거나 삭제할 수 없습니다/);

  await t.db.exec('set role authenticated');
  try {
    await rejects(t.db.query(`update public.stock set qty = 999`), /permission denied|policy/);
    await rejects(t.db.query(`select public._add_stock(${lot}, ${a}, 100)`), /permission denied/);
  } finally { await t.db.exec('reset role'); }
  assert.equal(await t.qtyAt(lot, a), 1);
});

test('권한: 일반 사용자는 관리 기능 불가, 승인 전 사용자는 전부 차단', async () => {
  const t = await setupDb();
  t.as('member');
  await rejects(t.rpc('save_location', { p: { name: 'x' } }), /관리자만/);
  await rejects(t.rpc('list_users'), /관리자만/);
  assert.ok(Array.isArray(await t.rpc('list_stock')));
  t.as('pending');
  await rejects(t.rpc('list_stock'), /승인 대기/);
  await rejects(t.rpc('receive', { p: { product_id: 1, qty: 1, location_id: 1 } }), /승인 대기/);
  t.as('admin');
  await rejects(t.rpc('update_user', { p_id: t.users.admin, p_role: 'member', p_active: true, p_name: '' }), /자기 자신|최소 1명/);
});

test('무작위 작업 300회 후에도 음수 재고 없음 + 장부(기록 합계)와 재고 일치', async () => {
  const t = await setupDb();
  const locs = [await t.loc('A'), await t.loc('B'), await t.loc('C > 1')];
  const pids = [await t.product({ name: 'P1', company: 'R', cat_no: '1' }), await t.product({ name: 'P2', company: 'R', cat_no: '2' })];
  let seed = 42; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  let ok = 0, rejected = 0;
  for (let i = 0; i < 300; i++) {
    const stock = await t.rpc('list_stock');
    const s = stock.length ? stock[rnd(stock.length)] : null;
    const op = s ? rnd(7) : 0;
    try {
      if (op === 0) await t.rpc('receive', { p: { product_id: pids[rnd(2)], lot_no: 'L' + rnd(3), expiry_date: isoDate(rnd(200) - 10), qty: 1 + rnd(10), location_id: locs[rnd(3)] } });
      if (op === 1) await t.rpc('consume', { p_lot: s.lot_id, p_location: s.location_id, p_qty: 1 + rnd(12) });
      if (op === 2) await t.rpc('move_stock', { p_lot: s.lot_id, p_from: s.location_id, p_to: locs[rnd(3)], p_qty: 1 + rnd(5) });
      if (op === 3) await t.rpc('aliquot', { p_lot: s.lot_id, p_from: s.location_id, p_src_qty: 1, p_to: locs[rnd(3)], p_count: 10, p_unit: 'tube' });
      if (op === 4) await t.rpc('adjust_stock', { p_lot: s.lot_id, p_location: s.location_id, p_new_qty: rnd(8) });
      if (op === 5) await t.rpc('issue_fefo', { p_product: s.product_id, p_qty: 1 + rnd(6), p_unit: s.unit });
      if (op === 6) await t.rpc('change_status', { p_lot: s.lot_id, p_location: s.location_id, p_qty: 1, p_status: ['개봉', '사용중', '보류'][rnd(3)] });
      ok++;
    } catch (e) {
      assert.match(e.message, /부족|같은 위치|같은 상태|0보다/, `예상하지 못한 오류: ${e.message}`);
      rejected++;
    }
  }
  const stock = await t.rpc('list_stock');
  assert.ok(stock.every((s) => Number(s.qty) > 0));
  assert.ok(await t.ledgerOk());
  assert.ok(ok > 100 && rejected > 0, `ok=${ok} rejected=${rejected}`);
});

test('장부 대조는 기록 없이 바뀐 재고를 잡아낸다', async () => {
  const t = await setupDb();
  const a = await t.loc('A');
  const pid = await t.product({ name: 'Z', company: 'Z', cat_no: 'Z' });
  const lot = await t.rpc('receive', { p: { product_id: pid, qty: 5, location_id: a } });
  assert.ok(await t.ledgerOk());
  await t.db.query(`update public.stock set qty = 4 where lot_id = $1`, [lot]); // 관리자 권한으로 기록 없이 변경 (앱에서는 불가)
  const r = await t.rpc('ledger_check');
  assert.equal(r.ok, false);
  assert.deepEqual(r.mismatches.map((m) => [Number(m.ledger_qty), Number(m.stock_qty)]), [[5, 4]]);
});

test('주문: 요청 → 승인 → 발주 → 부분입고 3/5 → 입고 2 → 입고완료, 기록 연결', async () => {
  const t = await setupDb();
  const a = await t.loc('A');
  const pid = await t.product({ name: 'Taq', company: 'T', cat_no: 'TQ', min_stock: 5 });
  t.as('member');
  const oid = Number(await t.rpc('create_order', { p: { product_id: pid, qty: 5, urgency: '긴급', reason: '재고 부족' } }));
  await rejects(t.rpc('order_action', { p_id: oid, p_action: 'approve' }), /관리자만/);
  // 재고부족 경고에 진행 중 주문 표시
  const low = (await t.rpc('get_alerts')).find((x) => x.kind === 'low' && x.product_id === pid);
  assert.equal(low.open_order.id, oid);
  t.as('admin');
  await t.rpc('order_action', { p_id: oid, p_action: 'approve' });
  await t.rpc('order_action', { p_id: oid, p_action: 'order', p: { vendor: '코리아바이오', po_no: 'PO-1', expected_date: isoDate(7), unit_price: 120000 } });
  t.as('member');
  await t.rpc('receive_order', { p_order: oid, p: { qty: 3, lot_no: 'L1', expiry_date: isoDate(200), location_id: a } });
  let o = await t.rpc('get_order', { p_id: oid });
  assert.equal(o.status, '주문완료'); assert.equal(Number(o.received_qty), 3);
  await rejects(t.rpc('order_action', { p_id: oid, p_action: 'cancel' }), /일부 입고된 주문/);
  await t.rpc('receive_order', { p_order: oid, p: { qty: 2, lot_no: 'L1', expiry_date: isoDate(200), location_id: a } });
  o = await t.rpc('get_order', { p_id: oid });
  assert.equal(o.status, '입고완료');
  assert.equal(o.vendor, '코리아바이오');
  assert.deepEqual(o.events.map((e) => e.action), ['요청', '승인', '주문완료', '입고', '입고']);
  assert.equal(o.receipts.length, 2);
  assert.equal(await t.total(pid), 5);
  await rejects(t.rpc('receive_order', { p_order: oid, p: { qty: 1, location_id: a } }), /승인 또는 주문완료/);
  assert.ok(await t.ledgerOk());
});

test('주문: 미등록 새 품목은 입고 시 제품 자동 등록, 반려/취소 권한', async () => {
  const t = await setupDb();
  const a = await t.loc('A');
  t.as('member');
  const oid = Number(await t.rpc('create_order', { p: { item_name: 'New Kit', company: 'NEB', cat_no: 'E1234', unit: 'kit', qty: 2, category: '시약' } }));
  await rejects(t.rpc('create_order', { p: { item_name: 'x', qty: 1 } }), /새 품목은/);
  t.as('admin');
  await t.rpc('order_action', { p_id: oid, p_action: 'order', p: { vendor: 'V' } }); // 승인 생략하고 바로 발주 가능
  await t.rpc('receive_order', { p_order: oid, p: { qty: 2, location_id: a } });
  const prod = (await t.rpc('list_products')).find((p) => p.cat_no === 'E1234');
  assert.equal(prod.name, 'New Kit'); assert.equal(Number(prod.total), 2);

  t.as('member');
  const o2 = Number(await t.rpc('create_order', { p: { product_id: prod.id, qty: 1 } }));
  const o3 = Number(await t.rpc('create_order', { p: { product_id: prod.id, qty: 1 } }));
  t.as('admin');
  await rejects(t.rpc('order_action', { p_id: o2, p_action: 'reject' }), /반려 사유/);
  await t.rpc('order_action', { p_id: o2, p_action: 'reject', p: { note: '중복 요청' } });
  await t.rpc('order_action', { p_id: o3, p_action: 'approve' });
  t.as('member');
  await rejects(t.rpc('order_action', { p_id: o3, p_action: 'cancel' }), /승인 전까지만/);
  t.as('admin');
  await t.rpc('order_action', { p_id: o3, p_action: 'cancel', p: { note: '불필요' } });
  const list = await t.rpc('list_orders');
  assert.deepEqual(list.map((x) => [x.id, x.status]).sort(), [[oid, '입고완료'], [o2, '반려'], [o3, '취소']].sort());
  await rejects(t.db.query(`delete from public.order_events`), /수정하거나 삭제할 수 없습니다/);
});

test('바코드: GTIN 정규화·연결·중복 방지', async () => {
  const t = await setupDb();
  const p1 = await t.product({ name: 'A', company: 'X', cat_no: '1', gtin: '0 4049 5671 2345 6' });
  const p2 = await t.product({ name: 'B', company: 'X', cat_no: '2' });
  let prods = await t.rpc('list_products');
  assert.equal(prods.find((p) => p.id === p1).gtin, '04049567123456');
  await rejects(t.rpc('link_gtin', { p_product: p2, p_gtin: '4049567123456' }), /이미 "A"/);
  await t.rpc('link_gtin', { p_product: p2, p_gtin: '5012345678900' }); // EAN-13 → 14자리
  prods = await t.rpc('list_products');
  assert.equal(prods.find((p) => p.id === p2).gtin, '05012345678900');
  await rejects(t.rpc('save_product', { p: { id: p1, name: 'A', company: 'X', cat_no: '1', unit: '병', gtin: '05012345678900' } }), /이미 다른 제품/);
});

test('보안: 가입자는 누구든 승인 대기 일반 사용자로 시작, 자기 권한 해제 불가', async () => {
  const t = await setupDb();
  const r = await t.db.query(`select role, active from public.profiles where id = $1`, [t.users.pending]);
  assert.deepEqual(r.rows[0], { role: 'member', active: false });
  // 프로필이 하나도 없던 첫 가입자도 자동 관리자가 아님
  await t.db.query(`delete from public.profiles where id = $1`, [t.users.pending]);
  t.as('admin');
  await rejects(t.rpc('update_user', { p_id: t.users.admin, p_role: 'admin', p_active: false, p_name: '' }), /자기 자신/);
  await rejects(t.rpc('update_user', { p_id: t.users.admin, p_role: 'member', p_active: true, p_name: '' }), /자기 자신/);
});
