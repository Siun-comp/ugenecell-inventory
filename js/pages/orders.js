// 주문 요청 / 발주 관리
import { store, esc, $, $$, fmtQty, fmtDate, fmtDateTime, today, options, CATEGORIES, STATUSES, locationOptions,
  modal, toast, debounce, downloadXlsx, refreshAlertBadge } from '../ui.js';
import { icon } from '../icons.js';
import { scanButton, attachScan } from '../scanner.js';
import { attachProductPicker } from '../picker.js';

const api = () => store.api;
const isAdmin = () => store.me?.role === 'admin';
const OPEN = ['요청', '승인', '주문완료'];
const STATUS_CLS = { 요청: 'orange', 승인: 'purple', 주문완료: 'blue', 입고완료: 'green', 반려: 'red', 취소: 'gray' };
const state = { tab: 'open', q: '' };

export const orderBadge = (s) => `<span class="badge ${STATUS_CLS[s] || 'gray'}">${esc(s)}</span>`;
const won = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('ko-KR') + '원');

// ---------- 주문 요청 (다른 화면에서도 호출) ----------
export async function openOrderRequest(preset = {}) {
  const products = (await api().rpc('list_products')).filter((p) => p.active);
  const label = (p) => `${p.name} | ${p.company} | ${p.cat_no}`;
  let product = products.find((p) => p.id === preset.product_id) || null;
  const suggested = preset.qty ?? (product && product.min_stock > 0 ? Math.max(1, Math.ceil(product.min_stock * 2 - product.total)) : '');
  const id = await modal({
    title: '주문 요청', submitLabel: '요청하기', wide: true,
    body: `
      <div class="seg" role="tablist">
        <label><input type="radio" name="kind" value="existing" ${preset.newItem ? '' : 'checked'}> 등록된 제품</label>
        <label><input type="radio" name="kind" value="new" ${preset.newItem ? 'checked' : ''}> 목록에 없는 새 품목</label>
      </div>
      <div data-kind="existing">
        <label>제품 *<input name="product" placeholder="제품명·회사·Cat# 검색 (초성 가능)"></label>
        <div id="ord-info" class="summary small" ${product ? '' : 'hidden'}></div>
      </div>
      <div data-kind="new" hidden>
        <div class="grid2">
          <label>분류<select name="category">${options(CATEGORIES, '시약')}</select></label>
          <label>단위 *<input name="unit" list="unit-list" placeholder="병, kit, box…"></label>
        </div>
        <label>제품명 *<input name="item_name"></label>
        <div class="grid2">
          <label>회사 *<input name="company"></label>
          <label>Cat# *<input name="cat_no"></label>
        </div>
        <label>규격/용량<input name="spec" placeholder="예: 500 µL, 100 rxn"></label>
      </div>
      <div class="grid2">
        <label>수량 * <span class="muted" id="ord-unit">${product ? `(${esc(product.unit)})` : ''}</span><input name="qty" type="number" step="any" min="0" required value="${suggested}" inputmode="decimal"></label>
        <label>긴급도<select name="urgency"><option>보통</option><option ${preset.urgent ? 'selected' : ''}>긴급</option></select></label>
      </div>
      <label>요청 사유<input name="reason" maxlength="200" value="${esc(preset.reason || '')}" placeholder="예: 재고 부족, 신규 실험"></label>
      <div class="grid2">
        <label>희망 구매처<input name="vendor" maxlength="100"></label>
        <label>비고<input name="note" maxlength="200"></label>
      </div>`,
    onOpen: (dlg) => {
      const f = dlg.querySelector('form');
      const info = dlg.querySelector('#ord-info');
      const showInfo = () => {
        info.hidden = !product;
        if (product) {
          info.innerHTML = `현재 총 재고 <b>${fmtQty(product.total)} ${esc(product.unit)}</b>${product.min_stock > 0 ? ` · 최소재고 ${fmtQty(product.min_stock)}` : ''}${product.spec ? ` · ${esc(product.spec)}` : ''}`;
          dlg.querySelector('#ord-unit').textContent = `(${product.unit})`;
        }
      };
      const setKind = () => {
        const k = f.kind.value;
        $$('[data-kind]', dlg).forEach((el) => { el.hidden = el.dataset.kind !== k; });
      };
      const pk = attachProductPicker(f.product, { getProducts: () => products,
        onSelect: (p) => { product = p; showInfo(); },
        onCreate: (text) => { f.kind.value = 'new'; dlg.querySelector('input[name=kind][value=new]').checked = true; setKind(); f.item_name.value = text; f.company.focus(); } });
      if (product) pk.set(product);
      $$('input[name=kind]', dlg).forEach((r) => r.addEventListener('change', setKind));
      setKind(); showInfo();
    },
    onSubmit: async (f, d) => {
      const p = { qty: Number(d.qty), urgency: d.urgency, reason: d.reason, vendor: d.vendor, note: d.note };
      if (d.kind === 'existing') {
        if (!product) throw new Error('목록에서 제품을 선택하세요. 목록에 없으면 "새 품목"을 고르세요.');
        p.product_id = product.id;
      } else Object.assign(p, { item_name: d.item_name, company: d.company, cat_no: d.cat_no, unit: d.unit, spec: d.spec, category: d.category });
      return api().rpc('create_order', { p });
    },
  });
  if (id !== undefined) { toast('주문 요청을 등록했습니다.'); return true; }
  return false;
}

// ---------- 주문 건 입고 ----------
async function receiveOrder(o) {
  const remain = Math.max(0, Number(o.qty) - Number(o.received_qty));
  const ok = await modal({
    title: `주문 #${o.id} 입고`, submitLabel: '입고', wide: true,
    body: `
      <div class="summary"><b>${esc(o.item_name)}</b> <span class="muted">${esc(o.company)} · ${esc(o.cat_no)}</span><br>
        주문 ${fmtQty(o.qty)} ${esc(o.unit)} · 입고됨 ${fmtQty(o.received_qty)} · <b>남은 수량 ${fmtQty(remain)}</b>
        ${o.product_id ? '' : '<br><span class="muted small">미등록 품목 → 입고 시 제품으로 자동 등록됩니다.</span>'}</div>
      <label>바코드 <small class="muted">(제조사 라벨을 스캔하면 Lot·유효기간 자동 입력)</small>
        <div class="row"><input name="barcode" placeholder="스캐너로 찍거나 카메라 버튼" autocomplete="off">${scanButton()}</div></label>
      <div class="grid2">
        <label>Lot<input name="lot_no"></label>
        <label>유효기간<input name="expiry_date" type="date"></label>
        <label>보관위치 *<select name="location_id" required>${locationOptions('', { blank: '선택하세요' })}</select></label>
        <label>수량 * (${esc(o.unit)})<input name="qty" type="number" step="any" min="0" required value="${remain || ''}" inputmode="decimal"></label>
        <label>관리상태<select name="status">${options(STATUSES, '미개봉')}</select></label>
        <label>비고<input name="note" maxlength="200"></label>
      </div>`,
    onOpen: (dlg) => attachScan(dlg, { onResult: (r) => {
      const f = dlg.querySelector('form');
      if (r.lot) f.lot_no.value = r.lot;
      if (r.expiry) f.expiry_date.value = r.expiry;
    } }),
    onSubmit: (f, d) => api().rpc('receive_order', { p_order: o.id, p: {
      qty: Number(d.qty), lot_no: d.lot_no, expiry_date: d.expiry_date, location_id: Number(d.location_id), status: d.status, note: d.note } }),
  });
  if (ok !== undefined) { toast('입고 처리했습니다.'); refreshAlertBadge(); return true; }
  return false;
}

// ---------- 상태 변경 ----------
async function act(o, action) {
  const forms = {
    approve: { title: '승인', label: '승인', body: '<label>메모 (선택)<input name="note" maxlength="200"></label>' },
    reject: { title: '반려', label: '반려', danger: true, body: '<label>반려 사유 *<input name="note" required maxlength="200"></label>' },
    cancel: { title: '주문 취소', label: '취소 처리', danger: true, body: '<label>사유<input name="note" maxlength="200"></label>' },
    close: { title: '입고 마감', label: '마감', body: `<p>입고 ${fmtQty(o.received_qty)} / ${fmtQty(o.qty)} ${esc(o.unit)} 상태로 주문을 마감합니다. (나머지는 들어오지 않음)</p><label>사유<input name="note" maxlength="200"></label>` },
    order: { title: '발주 처리 (주문완료)', label: '주문완료', wide: true, body: `
      <div class="grid2">
        <label>구매처<input name="vendor" value="${esc(o.vendor)}" maxlength="100"></label>
        <label>주문번호<input name="po_no" value="${esc(o.po_no)}" maxlength="100"></label>
        <label>단가 (원)<input name="unit_price" type="number" min="0" step="any" value="${o.unit_price ?? ''}"></label>
        <label>도착 예정일<input name="expected_date" type="date" value="${esc(fmtDate(o.expected_date))}"></label>
      </div><label>메모<input name="note" maxlength="200"></label>` },
  };
  const cfg = forms[action];
  const ok = await modal({ title: `${cfg.title} · 주문 #${o.id}`, submitLabel: cfg.label, danger: cfg.danger, wide: cfg.wide,
    body: `<div class="summary small"><b>${esc(o.item_name)}</b> · ${fmtQty(o.qty)} ${esc(o.unit)} · 요청 ${esc(o.requester || '')}</div>` + cfg.body,
    onSubmit: (f, d) => api().rpc('order_action', { p_id: o.id, p_action: action, p: d }) });
  if (ok !== undefined) { toast(`${cfg.title} 완료`); return true; }
  return false;
}

function actionButtons(o) {
  const mine = o.requested_by === store.me.id;
  const b = [];
  if (isAdmin() && o.status === '요청') b.push(['approve', '승인', 'primary']);
  if (isAdmin() && ['요청', '승인'].includes(o.status)) b.push(['order', '발주', o.status === '승인' ? 'primary' : '']);
  if (['승인', '주문완료'].includes(o.status)) b.push(['receive', '입고', o.status === '주문완료' ? 'primary' : '']);
  if (isAdmin() && o.status === '주문완료' && Number(o.received_qty) > 0) b.push(['close', '마감', '']);
  if (isAdmin() && ['요청', '승인'].includes(o.status)) b.push(['reject', '반려', 'danger-outline']);
  if (OPEN.includes(o.status) && Number(o.received_qty) === 0 && (isAdmin() || (mine && o.status === '요청'))) b.push(['cancel', '취소', '']);
  return b.map(([a, l, c]) => `<button class="btn sm ${c}" data-act="${a}">${l}</button>`).join('');
}

async function showOrder(o) {
  const d = await api().rpc('get_order', { p_id: o.id });
  await modal({
    title: `주문 #${o.id}`, wide: true, cancelLabel: '닫기',
    body: `
      <div class="summary">
        ${orderBadge(d.status)} ${d.urgency === '긴급' ? '<span class="badge red">긴급</span>' : ''} <b>${esc(d.item_name)}</b>
        <span class="muted">${esc(d.company)} · ${esc(d.cat_no)}${d.spec ? ' · ' + esc(d.spec) : ''}</span><br>
        수량 <b>${fmtQty(d.received_qty)} / ${fmtQty(d.qty)} ${esc(d.unit)}</b> 입고
        ${d.vendor ? ` · 구매처 ${esc(d.vendor)}` : ''}${d.po_no ? ` · 주문번호 ${esc(d.po_no)}` : ''}
        ${d.unit_price !== null ? ` · 단가 ${won(d.unit_price)} (합계 ${won(d.unit_price * d.qty)})` : ''}
        ${d.expected_date ? ` · 도착예정 ${esc(fmtDate(d.expected_date))}` : ''}
        ${d.reason ? `<div class="muted">사유: ${esc(d.reason)}</div>` : ''}${d.note ? `<div class="muted">비고: ${esc(d.note)}</div>` : ''}
      </div>
      <h4>진행 이력</h4>
      <ul class="timeline">${d.events.map((e) => `<li><span class="dot ${STATUS_CLS[e.action] || 'gray'}"></span><div>
        <b>${esc(e.action)}</b> ${e.note ? `<span class="muted">· ${esc(e.note)}</span>` : ''}
        <div class="muted small">${fmtDateTime(e.created_at)} · ${esc(e.user_name)}</div></div></li>`).join('')}</ul>
      ${d.receipts.length ? `<h4>입고 내역</h4><ul class="list small">${d.receipts.map((r) => `<li>${fmtQty(r.qty)} ${esc(d.unit)} · Lot ${esc(r.lot_no || '-')}
        ${r.expiry_date ? ` · ${esc(fmtDate(r.expiry_date))}` : ''} → ${esc(r.location)} <span class="muted">· ${fmtDateTime(r.created_at)} · ${esc(r.user_name)}</span></li>`).join('')}</ul>` : ''}`,
  });
}

export async function render(root) {
  root.innerHTML = `
    <section class="card">
      <div class="toolbar">
        <div class="tabs inline">
          <button data-tab="open">진행 중</button><button data-tab="closed">완료·종료</button><button data-tab="all">전체</button>
        </div>
        <input id="o-q" type="search" placeholder="품목, 회사, Cat#, 구매처, 요청자 검색" value="${esc(state.q)}">
        <button class="btn" id="o-xlsx">${icon('download', 16)} 엑셀</button>
        <button class="btn primary" id="o-new">${icon('plus', 16)} 주문 요청</button>
      </div>
      <p class="hint">흐름: <b>요청</b>(누구나) → <b>승인</b>(관리자) → <b>주문완료</b>(관리자가 구매처·주문번호 입력) → <b>입고</b>(누구나, 나눠서 입고 가능) → <b>입고완료</b></p>
      <div id="o-list"></div>
    </section>`;

  let rows = [];
  const load = async () => { rows = await api().rpc('list_orders'); draw(); };
  const filtered = () => {
    const q = state.q.trim().toLowerCase();
    return rows.filter((o) => (state.tab === 'all' || (state.tab === 'open') === OPEN.includes(o.status)) &&
      (!q || [o.item_name, o.company, o.cat_no, o.vendor, o.po_no, o.requester].some((v) => String(v || '').toLowerCase().includes(q))));
  };
  const draw = () => {
    $$('.tabs.inline button', root).forEach((b) => b.classList.toggle('sel', b.dataset.tab === state.tab));
    const list = filtered();
    $('#o-list').innerHTML = list.length ? `
      <div class="table-wrap"><table class="table cardify" id="o-table">
        <thead><tr><th>상태</th><th>품목</th><th class="num">수량</th><th>요청</th><th>발주</th><th></th></tr></thead>
        <tbody>${list.map((o) => `<tr data-id="${o.id}" class="clickable">
          <td data-label="상태">${orderBadge(o.status)} ${o.urgency === '긴급' ? '<span class="badge red">긴급</span>' : ''}<div class="muted small">#${o.id}</div></td>
          <td data-label="품목" class="card-title"><b>${esc(o.item_name)}</b>${o.product_id ? '' : ' <span class="badge gray">신규</span>'}
            <div class="muted small">${esc(o.company)} · ${esc(o.cat_no)}${o.stock_total !== null && o.stock_total !== undefined ? ` · 현재고 ${fmtQty(o.stock_total)}${o.min_stock > 0 ? '/' + fmtQty(o.min_stock) : ''}` : ''}</div></td>
          <td data-label="수량" class="num"><b>${fmtQty(o.qty)}</b> ${esc(o.unit)}${Number(o.received_qty) > 0 ? `<div class="muted small">입고 ${fmtQty(o.received_qty)}</div>` : ''}</td>
          <td data-label="요청" class="small">${esc(o.requester || '')}<div class="muted">${fmtDate(o.requested_at)}</div>${o.reason ? `<div class="muted">${esc(o.reason)}</div>` : ''}</td>
          <td data-label="발주" class="small">${esc(o.vendor || '-')}${o.po_no ? `<div class="muted">${esc(o.po_no)}</div>` : ''}${o.expected_date ? `<div class="muted">도착예정 ${esc(fmtDate(o.expected_date))}</div>` : ''}</td>
          <td class="card-actions"><div class="actions">${actionButtons(o)}</div></td>
        </tr>`).join('')}</tbody></table></div>`
      : `<div class="empty-state">${icon('check', 28)}<p>${state.tab === 'open' ? '진행 중인 주문이 없습니다.' : '주문이 없습니다.'}</p></div>`;
  };

  $('.tabs.inline', root).addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) { state.tab = b.dataset.tab; draw(); } });
  $('#o-q').addEventListener('input', debounce((e) => { state.q = e.target.value; draw(); }));
  $('#o-new').addEventListener('click', async () => { if (await openOrderRequest()) load(); });
  $('#o-xlsx').addEventListener('click', () => downloadXlsx(`주문목록_${today()}.xlsx`, { 주문: filtered().map((o) => ({
    번호: o.id, 상태: o.status, 긴급: o.urgency, 분류: o.category, 품목: o.item_name, 회사: o.company, 'Cat#': o.cat_no, 규격: o.spec,
    수량: Number(o.qty), 단위: o.unit, 입고수량: Number(o.received_qty), 단가: o.unit_price ?? '', 합계: o.unit_price !== null ? o.unit_price * o.qty : '',
    구매처: o.vendor, 주문번호: o.po_no, 도착예정: fmtDate(o.expected_date), 요청자: o.requester, 요청일: fmtDateTime(o.requested_at),
    승인자: o.approver ?? '', 사유: o.reason, 비고: o.note,
  })) }).catch((err) => toast(err.message, 'error')));
  $('#o-list').addEventListener('click', async (e) => {
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    const o = rows.find((x) => x.id === Number(tr.dataset.id));
    const b = e.target.closest('[data-act]');
    let changed = false;
    if (!b) { await showOrder(o); return; }
    if (b.dataset.act === 'receive') changed = await receiveOrder(o);
    else changed = await act(o, b.dataset.act);
    if (changed) load();
  });

  await load();
}
