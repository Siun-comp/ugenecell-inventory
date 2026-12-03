// 대시보드
import { store, categoryNames, esc, fmtQty, fmtDate, fmtDateTime, refreshAlertBadge } from '../ui.js';
import { icon } from '../icons.js';
import { openFefoIssue, scanAndIssue } from '../actions.js';

export const TYPE_COLOR = { 입고: 'green', 출고: 'blue', 이동: 'gray', 소분: 'purple', 상태변경: 'gray', 실사조정: 'orange', 폐기: 'red' };

export async function render(root) {
  const [products, stock, alerts, tx, orders] = await Promise.all([
    store.api.rpc('list_products'), store.api.rpc('list_stock'), refreshAlertBadge(),
    store.api.rpc('list_transactions', { p_limit: 10 }), store.api.rpc('list_orders'),
  ]);
  const openOrders = orders.filter((o) => ['요청', '주문중'].includes(o.status));
  const un = (k) => alerts.filter((a) => a.kind === k && !a.ack);
  const active = products.filter((p) => p.active);
  const byCat = categoryNames(true).map((c) => [c, active.filter((p) => p.category === c).length]);
  const urgent = alerts.filter((a) => !a.ack).slice(0, 6);
  const stat = (href, ic, tone, label, value, foot) => `
    <a class="stat ${tone}" href="${href}">
      <span class="stat-ico">${icon(ic, 20)}</span>
      <span class="label">${label}</span>
      <span class="value">${value}</span>
      <span class="foot">${foot}</span>
    </a>`;

  root.innerHTML = `
    <div class="stats">
      ${stat('#/products', 'flask', 'brand', '등록 제품', active.length, byCat.filter(([, n]) => n).map(([c, n]) => `${c} ${n}`).join(' · ') || '제품 없음')}
      ${stat('#/stock', 'boxes', 'brand', '재고 항목', stock.length, 'Lot · 위치별')}
      ${stat('#/alerts', 'alert', un('expired').length ? 'red' : 'ok', '유효기간 만료', un('expired').length, '미확인')}
      ${stat('#/alerts', 'clock', un('expiring').length ? 'orange' : 'ok', '유효기간 임박', un('expiring').length, `${store.settings.expiry_warn_days ?? 30}일 이내 · 미확인`)}
      ${stat('#/orders', 'cart', openOrders.length ? 'brand' : 'ok', '진행 중 주문', openOrders.length,
        `요청 ${openOrders.filter((o) => o.status === '요청').length} · 주문중 ${openOrders.filter((o) => o.status === '주문중').length}`)}
      ${stat('#/alerts', 'trendDown', un('low').length ? 'red' : 'ok', '재고 부족', un('low').length, '최소재고 이하 · 미확인')}
    </div>
    <div class="quick">
      <a class="btn primary" href="#/receive">${icon('inbound', 16)} 입고 등록</a>
      <button class="btn" id="q-scan">${icon('camera', 16)} 스캔 출고</button>
      <button class="btn" id="q-fefo">${icon('clock', 16)} FEFO 출고</button>
      <a class="btn" href="#/stock">${icon('boxes', 16)} 재고 현황 · 출고 · 이동</a>
      <a class="btn" href="#/excel">${icon('sheet', 16)} 엑셀 일괄등록</a>
    </div>
    <div class="cols">
      <section class="card">
        <div class="card-head"><h3>최근 기록</h3><a href="#/history" class="more">전체 보기 ${icon('arrowRight', 14)}</a></div>
        <ul class="timeline">${tx.length ? tx.map((t) => `<li>
          <span class="dot ${TYPE_COLOR[t.type] || 'gray'}"></span>
          <div><span class="badge ${TYPE_COLOR[t.type] || 'gray'}">${esc(t.type)}</span> <b>${esc(t.product_name)}</b>
            ${fmtQty(t.qty)} ${esc(t.unit)}${t.type === '소분' ? ` → ${fmtQty(t.child_qty)} ${esc(t.child_unit)}` : ''}
            <div class="muted small">${t.from_path ? esc(t.from_path) : ''}${t.to_path && t.to_path !== t.from_path ? ' → ' + esc(t.to_path) : ''}${t.note ? ' · ' + esc(t.note) : ''}</div>
            <div class="muted small">${fmtDateTime(t.created_at)} · ${esc(t.user_name)}</div></div></li>`).join('')
          : '<li class="empty">아직 기록이 없습니다. 입고부터 시작하세요.</li>'}</ul>
      </section>
      <section class="card">
        <div class="card-head"><h3>확인이 필요한 항목</h3><a href="#/alerts" class="more">경고함 ${icon('arrowRight', 14)}</a></div>
        ${urgent.length ? `<ul class="mini-alerts">${urgent.map((a) => `<li>
          <span class="mini-ico ${a.kind === 'expiring' ? 'orange' : 'red'}">${icon(a.kind === 'low' ? 'trendDown' : a.kind === 'expired' ? 'alert' : 'clock', 16)}</span>
          <div><b>${esc(a.name)}</b><div class="muted small">${a.kind === 'low'
            ? `재고 ${fmtQty(a.total)} / 최소 ${fmtQty(a.min_stock)} ${esc(a.unit)}`
            : `Lot ${esc(a.lot_no || '-')} · ${esc(fmtDate(a.expiry_date))} ${a.days_left < 0 ? `(${-a.days_left}일 지남)` : `(D-${a.days_left})`}`}</div></div></li>`).join('')}</ul>`
          : `<div class="empty-state">${icon('check', 28)}<p>확인할 경고가 없습니다.</p></div>`}
      </section>
    </div>`;
  root.querySelector('#q-fefo').addEventListener('click', async () => { if (await openFefoIssue()) render(root); });
  root.querySelector('#q-scan').addEventListener('click', async () => { if (await scanAndIssue()) render(root); });
}
