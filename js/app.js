// 앱 시작, 로그인, 라우팅
import { CONFIG } from './config.js';
import { createBackend, isDemo } from './backend.js';
import { store, esc, $, $$, toast, modal, refreshBootstrap, refreshAlertBadge, refreshPurposes } from './ui.js';
import { icon } from './icons.js';

const ROUTES = {
  dashboard: { title: '대시보드', sub: '재고 현황과 경고를 한눈에', icon: 'dashboard', load: () => import('./pages/dashboard.js') },
  stock: { title: '재고 현황', sub: '위치별 재고 · 출고 · 이동 · 소분', icon: 'boxes', load: () => import('./pages/stock.js') },
  receive: { title: '입고', sub: '새로 들어온 물품 등록', icon: 'inbound', load: () => import('./pages/receive.js') },
  products: { title: '제품', sub: '제품별 총 재고와 최소재고', icon: 'flask', load: () => import('./pages/products.js') },
  count: { title: '실사', sub: '위치별 재고 확인 · 차이 반영', icon: 'clipboard', load: () => import('./pages/count.js') },
  history: { title: '기록', sub: '모든 입출고 이력', icon: 'history', load: () => import('./pages/history.js') },
  orders: { title: '주문', sub: '주문 요청 · 발주 · 입고', icon: 'cart', load: () => import('./pages/orders.js') },
  alerts: { title: '경고함', sub: '유효기간 · 재고 부족 확인', icon: 'bell', load: () => import('./pages/alerts.js') },
  excel: { title: '엑셀', sub: '일괄 등록 · 내보내기', icon: 'sheet', load: () => import('./pages/excel.js') },
  admin: { title: '관리', sub: '사용자 · 보관위치 · 설정', icon: 'settings', load: () => import('./pages/admin.js'), admin: true },
};

const app = $('#app');
const fullTitle = `${CONFIG.COMPANY} ${CONFIG.APP_TITLE}`;
document.title = fullTitle;

const logo = (cls = '') => `
  <picture class="logo ${cls}">
    <source srcset="img/ugenecell_logo_white.png" media="(prefers-color-scheme: dark)">
    <img src="img/ugenecell_logo.png" alt="${esc(CONFIG.COMPANY)}" width="99" height="49">
  </picture>`;

function demoBanner() {
  if (!isDemo) return '';
  return `<div class="demo-banner">${icon('alert', 15)}<span>체험 모드 · 데이터가 <b>이 브라우저에만</b> 저장됩니다. 실제 운영은 config.js에 Supabase 정보를 넣으세요.</span>
    <button class="btn xs" id="demo-reset">체험 데이터 초기화</button></div>`;
}
function bindDemoReset() {
  $('#demo-reset')?.addEventListener('click', async () => {
    if (!confirm('체험 데이터를 모두 지우고 처음 상태로 되돌릴까요?')) return;
    await store.api.resetDemo(); location.reload();
  });
}

// ---------- 로그인 / 가입 ----------
function authLayout(inner) {
  return `${demoBanner()}
    <div class="auth-page">
      <aside class="auth-hero">
        <div class="hero-inner">
          <img class="hero-logo" src="img/ugenecell_logo_white.png" alt="${esc(CONFIG.COMPANY)}" width="99" height="49">
          <h1>분자진단 연구소<br>재고관리 시스템</h1>
          <p>${esc(CONFIG.COMPANY_KO)}(${esc(CONFIG.COMPANY)} Inc.) 사내 시약 · 소모품 · 시료 관리</p>
          <ul class="hero-points">
            <li>${icon('boxes', 16)} Lot · 관리상태별 재고와 보관위치</li>
            <li>${icon('bell', 16)} 유효기간 · 재고 부족 경고 모아보기</li>
            <li>${icon('history', 16)} 사용자별 입출고 기록 추적</li>
          </ul>
        </div>
        <div class="hero-foot">© ${new Date().getFullYear()} ${esc(CONFIG.COMPANY)} Inc. · ${esc(CONFIG.COMPANY_NOTE)}</div>
      </aside>
      <main class="auth-main">${inner}</main>
    </div>`;
}

function renderLogin(mode = 'login', msg = '') {
  app.innerHTML = authLayout(`
    <div class="auth">
      ${logo('auth-logo')}
      <h2>${mode === 'signup' ? '계정 만들기' : '로그인'}</h2>
      <p class="muted">${mode === 'signup' ? '가입 후 관리자의 승인이 필요합니다.' : `${esc(CONFIG.COMPANY)} ${esc(CONFIG.APP_TITLE)}에 오신 것을 환영합니다.`}</p>
      <form id="auth-form" class="form">
        ${mode === 'signup' ? '<label>이름<input name="name" required autocomplete="name" placeholder="기록에 표시될 이름"></label>' : ''}
        <label>이메일<input name="email" type="email" required autocomplete="username" placeholder="name@company.com"></label>
        <label>비밀번호<input name="password" type="password" required minlength="6" autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}" placeholder="6자 이상"></label>
        <p class="form-error" ${msg ? '' : 'hidden'}>${esc(msg)}</p>
        <button class="btn primary block lg">${mode === 'signup' ? '가입 신청' : '로그인'}</button>
      </form>
      <p class="switch">${mode === 'signup'
        ? '이미 계정이 있나요? <a href="javascript:void 0" data-m="login">로그인</a>'
        : '처음 사용하나요? <a href="javascript:void 0" data-m="signup">가입 신청</a>'}</p>
      ${isDemo ? '<div class="demo-accounts"><b>체험 계정</b><br>admin@demo.lab / demo1234 (관리자)<br>user@demo.lab / demo1234 (일반)</div>' : ''}
    </div>`);
  bindDemoReset();
  $$('[data-m]').forEach((b) => b.addEventListener('click', () => renderLogin(b.dataset.m)));
  $('#auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target).entries());
    const btn = e.target.querySelector('button'); btn.disabled = true;
    try {
      if (mode === 'signup') {
        const r = await store.api.signUp(d.email.trim(), d.password, d.name.trim());
        if (r.needsConfirm) return renderLogin('login', '가입 신청 완료. 메일함의 인증 링크를 누른 뒤 로그인하세요.');
      } else {
        await store.api.signIn(d.email.trim(), d.password);
      }
      await start();
    } catch (err) {
      const p = $('.form-error'); p.textContent = err.message; p.hidden = false; btn.disabled = false;
    }
  });
}

function renderPending() {
  app.innerHTML = authLayout(`<div class="auth">
    ${logo('auth-logo')}
    <div class="pending-icon">${icon('clock', 28)}</div>
    <h2>승인 대기 중</h2>
    <p><b>${esc(store.me.name)}</b> (${esc(store.me.email)}) 계정은 관리자의 승인이 필요합니다.<br>관리자에게 승인을 요청한 뒤 새로고침하세요.</p>
    <div class="form-actions start"><button class="btn primary" id="re">새로고침</button><button class="btn" id="lo">로그아웃</button></div>
  </div>`);
  bindDemoReset();
  $('#re').onclick = () => start();
  $('#lo').onclick = async () => { await store.api.signOut(); start(); };
}

// ---------- 메인 화면 ----------
function renderShell() {
  const nav = Object.entries(ROUTES).filter(([, r]) => !r.admin || store.me.role === 'admin')
    .map(([k, r]) => `<a href="#/${k}" data-route="${k}">${icon(r.icon, 18)}<span>${r.title}</span>${k === 'alerts' ? '<span id="alert-badge" class="nav-badge" hidden>0</span>' : ''}${k === 'orders' ? '<span id="order-badge" class="nav-badge blue" hidden>0</span>' : ''}</a>`).join('');
  const initial = esc((store.me.name || '?').slice(0, 1));
  app.innerHTML = `
    ${demoBanner()}
    <div class="shell">
      <aside class="sidebar" id="sidebar">
        <div class="side-brand">
          <a href="#/dashboard" class="side-logo">${logo()}</a>
          <div class="side-title"><b>${esc(CONFIG.APP_TITLE)}</b><span>${esc(CONFIG.COMPANY_KO)} 분자진단</span></div>
          <button class="icon-btn side-close" id="side-close" aria-label="메뉴 닫기">${icon('close', 20)}</button>
        </div>
        <nav id="nav">${nav}</nav>
        <div class="side-foot">
          <button class="me" id="me-btn" title="이름 변경">
            <span class="avatar">${initial}</span>
            <span class="me-text"><b>${esc(store.me.name)}</b><small>${store.me.role === 'admin' ? '관리자' : '연구원'} · ${esc(store.me.email || '')}</small></span>
          </button>
          <button class="icon-btn" id="logout" title="로그아웃" aria-label="로그아웃">${icon('logout', 18)}</button>
        </div>
        <div class="side-copy">© ${esc(CONFIG.COMPANY)} Inc. · ${esc(CONFIG.COMPANY_NOTE)}</div>
      </aside>
      <div class="scrim" id="scrim"></div>
      <div class="content">
        <header class="pagebar">
          <button class="icon-btn menu-btn" id="menu-btn" aria-label="메뉴">${icon('menu', 22)}</button>
          <div class="page-head"><h1 id="page-title"></h1><p id="page-sub"></p></div>
          <a class="mobile-logo" href="#/dashboard">${logo()}</a>
        </header>
        <main id="page"></main>
      </div>
    </div>
    <datalist id="purpose-list"></datalist>
    <datalist id="unit-list">${['ea', '병', 'kit', 'box', 'pack', 'rack', 'tube', 'vial', 'plate', 'bag', 'mL', 'L', 'g', 'kg', 'µL'].map((u) => `<option value="${u}">`).join('')}</datalist>`;
  bindDemoReset();
  const side = $('#sidebar');
  const setOpen = (v) => { side.classList.toggle('open', v); $('#scrim').classList.toggle('show', v); };
  $('#menu-btn').onclick = () => setOpen(true);
  $('#side-close').onclick = () => setOpen(false);
  $('#scrim').onclick = () => setOpen(false);
  $('#nav').addEventListener('click', () => setOpen(false));
  $('#logout').onclick = async () => { await store.api.signOut(); location.hash = ''; start(); };
  $('#me-btn').onclick = async () => {
    const ok = await modal({ title: '내 이름 변경', submitLabel: '저장',
      body: `<label>이름 (기록에 표시)<input name="name" required value="${esc(store.me.name)}"></label>`,
      onSubmit: (f, d) => store.api.rpc('update_my_name', { p_name: d.name }) });
    if (ok !== undefined) { await refreshBootstrap(); renderShell(); refreshAlertBadge(); route(); }
  };
}

let routeSeq = 0;
async function route() {
  const key = (location.hash.replace(/^#\/?/, '').split('?')[0]) || 'dashboard';
  const rk = ROUTES[key] && (!ROUTES[key].admin || store.me.role === 'admin') ? key : 'dashboard';
  const r = ROUTES[rk];
  $$('#nav a').forEach((a) => a.classList.toggle('sel', a.dataset.route === rk));
  const page = $('#page');
  if (!page) return;
  $('#page-title').textContent = r.title;
  $('#page-sub').textContent = r.sub;
  const seq = ++routeSeq;
  page.innerHTML = '<div class="loading"><span class="spinner"></span>불러오는 중…</div>';
  try {
    const mod = await r.load();
    if (seq !== routeSeq) return;
    page.innerHTML = '';
    document.title = `${r.title} · ${fullTitle}`;
    await mod.render(page);
  } catch (err) {
    console.error(err);
    if (seq === routeSeq) page.innerHTML = `<div class="card"><p class="form-error">${esc(err.message)}</p></div>`;
  }
}

async function start() {
  const session = await store.api.session();
  if (!session) return renderLogin();
  const b = await refreshBootstrap();
  if (!b.me) { await store.api.signOut(); return renderLogin('login', '계정 정보를 찾을 수 없습니다.'); }
  if (!b.me.active) return renderPending();
  renderShell();
  refreshAlertBadge();
  refreshPurposes();
  route();
}

window.addEventListener('hashchange', () => { if (store.me?.active && $('#page')) route(); });

(async () => {
  app.innerHTML = `<div class="boot">${logo()}<div class="loading"><span class="spinner"></span>${isDemo ? '체험용 데이터베이스 준비 중… (처음 한 번은 10초 정도 걸릴 수 있습니다)' : '불러오는 중…'}</div></div>`;
  try {
    store.api = await createBackend();
    await start();
  } catch (err) {
    console.error(err);
    app.innerHTML = `<div class="boot"><div class="card auth"><h2>시작 오류</h2><p class="form-error">${esc(err.message)}</p>
      <p class="hint">Supabase 설정(config.js)과 schema.sql 실행 여부를 확인하세요.</p></div></div>`;
  }
})();
window.addEventListener('unhandledrejection', (e) => toast(e.reason?.message || String(e.reason), 'error'));
