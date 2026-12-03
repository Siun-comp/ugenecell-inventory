// 입고
import { store, esc, $, fmtQty, fmtDateTime, today, options, STATUSES, locationOptions, toast, refreshAlertBadge } from '../ui.js';
import { openProductModal } from '../actions.js';
import { scanButton, attachScan } from '../scanner.js';
import { icon } from '../icons.js';

let lastLoc = '';

export async function render(root) {
  root.innerHTML = `
    <div class="cols">
      <section class="card">
        <h3>입고 정보</h3>
        <form id="recv-form" class="form" autocomplete="off">
          <label>${icon('barcode', 16)} 제조사 바코드 <small class="muted">(카메라 또는 USB 스캐너 · GS1 라벨이면 제품·Lot·유효기간 자동 입력)</small>
            <div class="row"><input name="barcode" placeholder="스캐너로 찍으면 여기에 입력됩니다">${scanButton()}</div>
          </label>
          <div id="gtin-link" hidden></div>
          <label>제품 *
            <div class="row">
              <input id="prod-search" list="prod-list" placeholder="제품명, 회사, Cat#로 검색해서 선택" required>
              <button type="button" class="btn" id="new-prod">+ 새 제품</button>
            </div>
            <datalist id="prod-list"></datalist>
          </label>
          <div id="prod-info" class="summary" hidden></div>
          <div class="grid2">
            <label>Lot<input name="lot_no" placeholder="없으면 비워두기"></label>
            <label>유효기간<input name="expiry_date" type="date"></label>
            <label>관리상태<select name="status">${options(STATUSES, '미개봉')}</select></label>
            <label>입고일<input name="received_date" type="date" value="${today()}"></label>
            <label>보관위치 *<select name="location_id" required>${locationOptions(lastLoc, { blank: '선택하세요' })}</select></label>
            <label>수량 * <span id="unit-label" class="muted"></span><input name="qty" type="number" step="any" min="0" required inputmode="decimal"></label>
          </div>
          <label>비고<input name="note" maxlength="200" placeholder="구매처, 주문번호 등"></label>
          <div class="form-actions"><button class="btn primary" type="submit">입고</button></div>
          <p class="hint">같은 제품이라도 Lot·유효기간·관리상태가 다르면 별도 재고로 관리됩니다. 여러 품목을 한 번에 등록하려면 <a href="#/excel">엑셀 일괄등록</a>을 이용하세요.</p>
        </form>
      </section>
      <section class="card">
        <h3>최근 입고</h3>
        <div id="recent" class="muted">불러오는 중…</div>
      </section>
    </div>`;

  let products = [];
  let selected = null;
  const label = (p) => `${p.name} | ${p.company} | ${p.cat_no}`;

  const loadProducts = async () => {
    products = (await store.api.rpc('list_products')).filter((p) => p.active);
    $('#prod-list').innerHTML = products.map((p) => `<option value="${esc(label(p))}">`).join('');
  };
  const select = (p) => {
    selected = p || null;
    const info = $('#prod-info');
    if (!p) { info.hidden = true; $('#unit-label').textContent = ''; return; }
    $('#prod-search').value = label(p);
    info.hidden = false;
    info.innerHTML = `<b>${esc(p.name)}</b> <span class="tag">${esc(p.category)}</span><br>
      <span class="muted">${esc(p.company)} · ${esc(p.cat_no)}${p.spec ? ' · ' + esc(p.spec) : ''}</span><br>
      현재 총 재고 <b>${fmtQty(p.total)} ${esc(p.unit)}</b>${p.min_stock > 0 ? ` (최소 ${fmtQty(p.min_stock)})` : ''}`;
    $('#unit-label').textContent = `(${p.unit})`;
  };
  $('#prod-search').addEventListener('input', (e) => { select(products.find((p) => label(p) === e.target.value)); showLink(); });

  // 바코드 → 제품/Lot/유효기간
  let pendingGtin = '';
  const showLink = () => {
    const box = $('#gtin-link');
    if (!pendingGtin) { box.hidden = true; return; }
    box.hidden = false;
    box.className = 'warn-box';
    box.innerHTML = selected
      ? `<div>처음 보는 바코드입니다 (GTIN ${pendingGtin}).<br>선택한 <b>${esc(selected.name)}</b> 제품에 이 바코드를 연결할까요? 다음부터는 스캔만으로 제품이 선택됩니다.
          <div style="margin-top:6px"><button type="button" class="btn sm primary" id="do-link">연결하기</button></div></div>`
      : `<div>처음 보는 바코드입니다 (GTIN ${pendingGtin}). 아래에서 제품을 선택하거나 <b>+ 새 제품</b>으로 등록하면 바코드를 연결할 수 있습니다.</div>`;
    $('#do-link')?.addEventListener('click', async () => {
      try {
        await store.api.rpc('link_gtin', { p_product: selected.id, p_gtin: pendingGtin });
        toast(`${selected.name} 에 바코드를 연결했습니다.`);
        pendingGtin = ''; showLink(); await loadProducts();
      } catch (err) { toast(err.message, 'error'); }
    });
  };
  attachScan($('#recv-form'), { onResult: (r) => {
    const f = $('#recv-form');
    if (r.lot) f.lot_no.value = r.lot;
    if (r.expiry) f.expiry_date.value = r.expiry;
    pendingGtin = '';
    const byGtin = r.gtin && products.find((p) => p.gtin === r.gtin);
    const byCode = !byGtin && products.find((p) => p.cat_no.toLowerCase() === r.raw.toLowerCase());
    if (byGtin || byCode) { select(byGtin || byCode); f.qty.focus(); }
    else if (r.gtin) { pendingGtin = r.gtin; }
    else { $('#prod-search').value = r.raw; }
    showLink();
  } });
  $('#new-prod').addEventListener('click', async () => {
    const id = await openProductModal(pendingGtin ? { gtin: pendingGtin } : {});
    if (id) { pendingGtin = ''; await loadProducts(); select(products.find((p) => p.id === id)); showLink(); }
  });

  const loadRecent = async () => {
    const tx = (await store.api.rpc('list_transactions', { p_limit: 300 })).filter((t) => t.type === '입고').slice(0, 15);
    $('#recent').innerHTML = tx.length ? `<ul class="list">${tx.map((t) => `
      <li><b>${esc(t.product_name)}</b> ${fmtQty(t.qty)} ${esc(t.unit)} <span class="muted small">Lot ${esc(t.lot_no || '-')} → ${esc(t.to_path)}<br>${fmtDateTime(t.created_at)} · ${esc(t.user_name)}</span></li>`).join('')}</ul>`
      : '<p class="muted">입고 기록이 없습니다.</p>';
  };

  $('#recv-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    if (!selected) { toast('목록에서 제품을 선택하거나 새 제품을 등록하세요.', 'error'); $('#prod-search').focus(); return; }
    const d = Object.fromEntries(new FormData(f).entries());
    const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
    try {
      await store.api.rpc('receive', { p: { ...d, product_id: selected.id, qty: Number(d.qty), location_id: Number(d.location_id) } });
      toast(`${selected.name} ${d.qty} ${selected.unit} 입고 완료`);
      lastLoc = d.location_id;
      f.qty.value = ''; f.lot_no.value = ''; f.expiry_date.value = ''; f.note.value = ''; f.barcode.value = '';
      document.querySelector('.scan-info')?.replaceChildren();
      $('#prod-search').value = ''; select(null);
      await Promise.all([loadProducts(), loadRecent()]);
      refreshAlertBadge();
      $('#prod-search').focus();
    } catch (err) { toast(err.message, 'error'); } finally { btn.disabled = false; }
  });

  await Promise.all([loadProducts(), loadRecent()]);
}
