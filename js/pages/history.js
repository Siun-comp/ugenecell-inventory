// 입출고 기록
import { TYPE_COLOR } from './dashboard.js';
import { exportTransactions } from '../exports.js';
import { store, esc, $, fmtQty, fmtDateTime, today, options, TX_TYPES, debounce, downloadXlsx, toast } from '../ui.js';

const state = { from: today(-30), to: today(), type: '', q: '' };

export function txRow(t) {
  return {
    일시: fmtDateTime(t.created_at), 유형: t.type, 제품명: t.product_name, 회사: t.company, 'Cat#': t.cat_no, Lot: t.lot_no,
    수량: Number(t.qty), 단위: t.unit, '소분 수량': t.child_qty ?? '', '소분 단위': t.child_unit ?? '',
    출발위치: t.from_path ?? '', 도착위치: t.to_path ?? '', 비고: t.note, 사용자: t.user_name,
  };
}

export async function render(root) {
  root.innerHTML = `
    <section class="card">
      <div class="toolbar">
        <label class="inline">기간 <input type="date" id="h-from" value="${state.from}"> ~ <input type="date" id="h-to" value="${state.to}"></label>
        <select id="h-type">${options(TX_TYPES, state.type, '전체 유형')}</select>
        <input id="h-q" type="search" placeholder="제품, Lot, 사용자, 비고 검색" value="${esc(state.q)}">
        <button class="btn" id="h-xlsx">엑셀 내보내기</button>
      </div>
      <div id="h-count" class="muted small"></div>
      <div class="table-wrap"><table class="table cardify" id="h-table">
        <thead><tr><th>일시</th><th>유형</th><th>제품</th><th>Lot</th><th class="num">수량</th><th>위치</th><th>비고</th><th>사용자</th></tr></thead>
        <tbody><tr><td colspan="8" class="muted">불러오는 중…</td></tr></tbody>
      </table></div>
    </section>`;

  let rows = [];
  const load = async () => {
    rows = await store.api.rpc('list_transactions', { p_from: state.from || null, p_to: state.to || null, p_limit: 5000 });
    draw();
  };
  const filtered = () => {
    const q = state.q.trim().toLowerCase();
    return rows.filter((t) => (!state.type || t.type === state.type) &&
      (!q || [t.product_name, t.cat_no, t.lot_no, t.user_name, t.note, t.from_path, t.to_path].some((v) => String(v || '').toLowerCase().includes(q))));
  };
  const typeCls = TYPE_COLOR;
  const draw = () => {
    const list = filtered();
    $('#h-count').textContent = `${list.length}건${rows.length >= 5000 ? ' (최대 5000건까지 표시. 기간을 좁혀 주세요)' : ''}`;
    $('#h-table tbody').innerHTML = list.length ? list.map((t) => `<tr>
      <td data-label="일시" class="small nowrap">${fmtDateTime(t.created_at)}</td>
      <td data-label="유형"><span class="badge ${typeCls[t.type] || 'gray'}">${esc(t.type)}</span></td>
      <td class="card-title"><b>${esc(t.product_name)}</b><div class="muted small">${esc(t.company)} · ${esc(t.cat_no)}</div></td>
      <td data-label="Lot">${esc(t.lot_no || '-')}</td>
      <td data-label="수량" class="num nowrap">${fmtQty(t.qty)} ${esc(t.unit)}${t.type === '소분' ? `<div class="muted small">→ ${fmtQty(t.child_qty)} ${esc(t.child_unit)}</div>` : ''}</td>
      <td data-label="위치" class="small">${t.from_path ? esc(t.from_path) : ''}${t.to_path && t.to_path !== t.from_path ? ` → ${esc(t.to_path)}` : ''}</td>
      <td data-label="비고" class="small">${esc(t.note)}</td>
      <td data-label="사용자" class="small nowrap">${esc(t.user_name)}</td></tr>`).join('')
      : `<tr><td colspan="8" class="muted center">기록이 없습니다.</td></tr>`;
  };

  $('#h-from').addEventListener('change', (e) => { state.from = e.target.value; load(); });
  $('#h-to').addEventListener('change', (e) => { state.to = e.target.value; load(); });
  $('#h-type').addEventListener('change', (e) => { state.type = e.target.value; draw(); });
  $('#h-q').addEventListener('input', debounce((e) => { state.q = e.target.value; draw(); }));
  $('#h-xlsx').addEventListener('click', async () => {
    try { await exportTransactions(filtered(), state.from, state.to); }
    catch (e) { toast(e.message, 'error'); }
  });

  await load();
}
