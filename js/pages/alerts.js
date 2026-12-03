// 경고함: 유효기간 만료 / 임박, 재고 부족을 모아서 확인
import { store, esc, $, fmtQty, fmtDate, fmtDateTime, modal, toast, refreshAlertBadge, warnDays, downloadXlsx } from '../ui.js';
import { showProduct } from './products.js';
import { openOrderRequest, orderBadge } from './orders.js';

const state = { unackedOnly: true };

const KINDS = {
  expired: { title: '유효기간 만료', cls: 'red', desc: '재고가 남아있는데 유효기간이 지난 항목' },
  expiring: { title: '유효기간 임박', cls: 'orange', desc: () => `${warnDays()}일 이내 만료 예정` },
  low: { title: '재고 부족', cls: 'red', desc: '총 재고가 최소재고 이하인 제품' },
};

export async function render(root) {
  root.innerHTML = `
    <section class="card">
      <div class="toolbar">
        <div class="grow"></div>
        <label class="check"><input type="checkbox" id="a-unacked" ${state.unackedOnly ? 'checked' : ''}> 미확인만 보기</label>
        <button class="btn" id="a-xlsx">엑셀 내보내기</button>
      </div>
      <p class="hint">누가 언제 확인했는지 기록됩니다. 재고 부족은 다시 입고되어 해소되면 확인 기록이 지워지고, 다음에 부족해지면 새 경고로 뜹니다.
        ${store.me.role === 'admin' ? '임박 기준일은 관리 > 설정에서 바꿀 수 있습니다.' : ''}</p>
      <div id="a-body" class="muted">불러오는 중…</div>
    </section>`;

  let alerts = [];
  const load = async () => { alerts = await refreshAlertBadge(); draw(); };

  const draw = () => {
    const html = Object.entries(KINDS).map(([kind, k]) => {
      const all = alerts.filter((a) => a.kind === kind);
      const list = all.filter((a) => !state.unackedOnly || !a.ack);
      const unacked = all.filter((a) => !a.ack).length;
      return `<div class="alert-group">
        <h3><span class="badge ${k.cls}">${unacked}</span> ${k.title} <span class="muted small">${typeof k.desc === 'function' ? k.desc() : k.desc} · 전체 ${all.length}건</span></h3>
        ${list.length ? `<ul class="alert-list">${list.map((a) => item(a, k)).join('')}</ul>` : '<p class="muted small">해당 없음</p>'}
      </div>`;
    }).join('');
    $('#a-body').innerHTML = html;
    $('#a-body').classList.remove('muted');
  };

  const item = (a) => `
    <li class="${a.ack ? 'acked' : ''}" data-key="${esc(a.key)}">
      <div class="grow">
        <a href="javascript:void 0" data-prod="${a.product_id}"><b>${esc(a.name)}</b></a> <span class="muted small">${esc(a.company)} · ${esc(a.cat_no)}</span>
        <div class="small">${a.kind === 'low'
          ? `총 재고 <b class="low">${fmtQty(a.total)} ${esc(a.unit)}</b> / 최소 ${fmtQty(a.min_stock)}
             ${a.open_order ? ` · <a href="#/orders">주문 #${a.open_order.id}</a> ${orderBadge(a.open_order.status)}` : ''}`
          : `Lot <b>${esc(a.lot_no || '-')}</b> · 유효기간 <b>${esc(fmtDate(a.expiry_date))}</b>
             (${a.days_left < 0 ? `${-a.days_left}일 지남` : `D-${a.days_left}`}) · ${fmtQty(a.total)} ${esc(a.unit)} · ${esc(a.status)}
             <div class="muted">${esc(a.locations)}</div>`}</div>
        ${a.ack ? `<div class="small ack">✔ ${esc(a.ack.user_name)} 확인 · ${fmtDateTime(a.ack.acked_at)}${a.ack.note ? ` · ${esc(a.ack.note)}` : ''}</div>` : ''}
      </div>
      ${a.kind === 'low' && !a.open_order ? `<button class="btn sm" data-order="${a.product_id}">주문 요청</button>` : ''}
      ${a.ack ? '<button class="btn sm" data-unack>확인 취소</button>' : '<button class="btn sm primary" data-ack>확인</button>'}
    </li>`;

  $('#a-unacked').addEventListener('change', (e) => { state.unackedOnly = e.target.checked; draw(); });
  $('#a-body').addEventListener('click', async (e) => {
    const li = e.target.closest('li[data-key]');
    const prodLink = e.target.closest('[data-prod]');
    if (prodLink) {
      const p = (await store.api.rpc('list_products')).find((x) => x.id === Number(prodLink.dataset.prod));
      if (p && await showProduct(p)) load();
      return;
    }
    if (!li) return;
    const key = li.dataset.key;
    const ord = e.target.closest('[data-order]');
    if (ord) {
      if (await openOrderRequest({ product_id: Number(ord.dataset.order), reason: '재고 부족' })) load();
      return;
    }
    if (e.target.closest('[data-ack]')) {
      const ok = await modal({
        title: '경고 확인', submitLabel: '확인 처리',
        body: `<label>메모 (선택)<input name="note" maxlength="200" placeholder="예: 주문 완료, 폐기 예정, 사용 가능 확인"></label>`,
        onSubmit: (f, d) => store.api.rpc('ack_alert', { p_key: key, p_note: d.note }),
      });
      if (ok !== undefined) { await load(); toast('확인 처리했습니다.'); }
    } else if (e.target.closest('[data-unack]')) {
      await store.api.rpc('unack_alert', { p_key: key }); load();
    }
  });
  $('#a-xlsx').addEventListener('click', () => downloadXlsx(`경고목록_${new Date().toISOString().slice(0, 10)}.xlsx`, {
    경고: alerts.map((a) => ({
      구분: KINDS[a.kind].title, 제품명: a.name, 회사: a.company, 'Cat#': a.cat_no, Lot: a.lot_no ?? '',
      유효기간: a.expiry_date ?? '', 수량: Number(a.total), 단위: a.unit, 최소재고: a.min_stock ?? '', 위치: a.locations ?? '',
      확인자: a.ack?.user_name ?? '', 확인일시: a.ack ? fmtDateTime(a.ack.acked_at) : '', 확인메모: a.ack?.note ?? '',
    })),
  }).catch((err) => toast(err.message, 'error')));

  await load();
}
