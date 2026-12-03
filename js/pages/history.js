// 기록: 입출고 기록 / 변경 이력
import { TYPE_COLOR } from './dashboard.js';
import { exportTransactions, exportAudit } from '../exports.js';
import { store, esc, $, $$, fmtQty, fmtDateTime, today, options, TX_TYPES, debounce, toast } from '../ui.js';

const state = { mode: 'tx', from: today(-30), to: today(), type: '', entity: '', q: '' };
export const AUDIT_ENTITIES = ['제품', 'Lot', '보관위치', '분류', '사용자', '설정'];
const ENTITY_CLS = { 제품: 'blue', Lot: 'purple', 보관위치: 'green', 분류: 'orange', 사용자: 'gray', 설정: 'gray' };

export function auditList(rows, { showEntity = true } = {}) {
  return rows.length ? `<ul class="timeline audit">${rows.map((a) => `<li>
      <span class="dot ${ENTITY_CLS[a.entity] || 'gray'}"></span>
      <div class="grow">${showEntity ? `<span class="badge ${ENTITY_CLS[a.entity] || 'gray'}">${esc(a.entity)}</span> ` : ''}<b>${esc(a.entity_label)}</b> · ${esc(a.action)}
        ${a.detail ? `<div class="audit-detail">${esc(a.detail).replaceAll(' / ', '<br>')}</div>` : ''}
        <div class="muted small">${fmtDateTime(a.created_at)} · ${esc(a.user_name || '-')}</div></div></li>`).join('')}</ul>`
    : '<p class="muted">변경 이력이 없습니다.</p>';
}

export async function render(root) {
  root.innerHTML = `
    <div class="tabs"><button data-mode="tx">입출고 기록</button><button data-mode="audit">변경 이력</button></div>
    <section class="card">
      <div class="toolbar">
        <label class="inline">기간 <input type="date" id="h-from" value="${state.from}"> ~ <input type="date" id="h-to" value="${state.to}"></label>
        <select id="h-type"></select>
        <input id="h-q" type="search" value="${esc(state.q)}">
        <button class="btn" id="h-xlsx">엑셀 내보내기</button>
      </div>
      <p class="hint" id="h-hint"></p>
      <div id="h-count" class="muted small"></div>
      <div id="h-body"></div>
    </section>`;

  let rows = [];
  const isTx = () => state.mode === 'tx';
  const setupMode = () => {
    $$('.tabs [data-mode]', root).forEach((b) => b.classList.toggle('sel', b.dataset.mode === state.mode));
    $('#h-type').innerHTML = isTx() ? options(TX_TYPES, state.type, '전체 유형') : options(AUDIT_ENTITIES, state.entity, '전체 대상');
    $('#h-q').placeholder = isTx() ? '제품, Lot, 사용자, 비고 검색' : '대상 이름, 변경 내용, 사용자 검색';
    $('#h-hint').textContent = isTx() ? '' : '제품·Lot·보관위치·분류·사용자·설정의 등록과 수정 내용이 "이전 → 이후"로 남습니다. 기록은 수정하거나 지울 수 없습니다.';
  };
  const load = async () => {
    $('#h-body').innerHTML = '<div class="loading"><span class="spinner"></span>불러오는 중…</div>';
    rows = isTx()
      ? await store.api.rpc('list_transactions', { p_from: state.from || null, p_to: state.to || null, p_limit: 5000 })
      : await store.api.rpc('list_audit', { p_from: state.from || null, p_to: state.to || null, p_limit: 5000 });
    draw();
  };
  const filtered = () => {
    const q = state.q.trim().toLowerCase();
    if (isTx()) {
      return rows.filter((t) => (!state.type || t.type === state.type) &&
        (!q || [t.product_name, t.cat_no, t.lot_no, t.user_name, t.note, t.from_path, t.to_path].some((v) => String(v || '').toLowerCase().includes(q))));
    }
    return rows.filter((a) => (!state.entity || a.entity === state.entity) &&
      (!q || [a.entity_label, a.detail, a.action, a.user_name].some((v) => String(v || '').toLowerCase().includes(q))));
  };
  const draw = () => {
    const list = filtered();
    $('#h-count').textContent = `${list.length}건${rows.length >= 5000 ? ' (최대 5000건까지 표시. 기간을 좁혀 주세요)' : ''}`;
    if (!isTx()) { $('#h-body').innerHTML = auditList(list); return; }
    $('#h-body').innerHTML = `<div class="table-wrap"><table class="table cardify" id="h-table">
      <thead><tr><th>일시</th><th>유형</th><th>제품</th><th>Lot</th><th class="num">수량</th><th>위치</th><th>비고</th><th>사용자</th></tr></thead>
      <tbody>${list.length ? list.map((t) => `<tr>
      <td data-label="일시" class="small nowrap">${fmtDateTime(t.created_at)}</td>
      <td data-label="유형"><span class="badge ${TYPE_COLOR[t.type] || 'gray'}">${esc(t.type)}</span></td>
      <td class="card-title"><b>${esc(t.product_name)}</b><div class="muted small">${esc(t.company)} · ${esc(t.cat_no)}</div></td>
      <td data-label="Lot">${esc(t.lot_no || '-')}</td>
      <td data-label="수량" class="num nowrap">${fmtQty(t.qty)} ${esc(t.unit)}${t.type === '소분' ? `<div class="muted small">→ ${fmtQty(t.child_qty)} ${esc(t.child_unit)}</div>` : ''}</td>
      <td data-label="위치" class="small">${t.from_path ? esc(t.from_path) : ''}${t.to_path && t.to_path !== t.from_path ? ` → ${esc(t.to_path)}` : ''}</td>
      <td data-label="비고" class="small">${esc(t.note)}</td>
      <td data-label="사용자" class="small nowrap">${esc(t.user_name)}</td></tr>`).join('')
      : `<tr><td colspan="8" class="muted center">기록이 없습니다.</td></tr>`}</tbody></table></div>`;
  };

  root.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]'); if (!b || b.dataset.mode === state.mode) return;
    state.mode = b.dataset.mode; state.q = ''; $('#h-q').value = ''; setupMode(); load();
  });
  $('#h-from').addEventListener('change', (e) => { state.from = e.target.value; load(); });
  $('#h-to').addEventListener('change', (e) => { state.to = e.target.value; load(); });
  $('#h-type').addEventListener('change', (e) => { if (isTx()) state.type = e.target.value; else state.entity = e.target.value; draw(); });
  $('#h-q').addEventListener('input', debounce((e) => { state.q = e.target.value; draw(); }));
  $('#h-xlsx').addEventListener('click', async () => {
    try { if (isTx()) await exportTransactions(filtered(), state.from, state.to); else await exportAudit(filtered(), state.from, state.to); }
    catch (e) { toast(e.message, 'error'); }
  });

  setupMode();
  await load();
}
