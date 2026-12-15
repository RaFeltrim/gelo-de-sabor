/* Gelo de Sabor — Controle de Estoque (Supabase Realtime + fallback local)
 *
 * FONTE DA VERDADE: Supabase (projeto gelo-de-sabor, região sa-east-1).
 * - Tabelas: flavors (id, name, stock), movements (id, flavor_id, type,
 *   qty, unit_price_cents, total_cents, user_name, created_at) e
 *   settings (id, retail_cents, wholesale_cents, wholesale_min_qty).
 * - Realtime: qualquer mudança nessas 3 tabelas recarrega a tela de
 *   todos os aparelhos conectados — uma venda do Gustavo aparece na
 *   hora no celular do Pedro.
 * - A chave usada aqui é a ANON (pública, do cliente). Ela NÃO é um
 *   segredo de servidor: nunca use a service_role no frontend.
 * - RLS: as 3 tabelas têm Row Level Security com políticas só para
 *   usuários autenticados (Supabase Auth). Sem login, a chave anon
 *   não lê nem escreve nada. SQL em supabase/rls.sql.
 * - Tipos no banco: movements.type aceita só 'production' e 'sale'
 *   (check constraint). Correção de estoque NÃO gera linha de
 *   movimento no banco: ela só atualiza o estoque do sabor e fica
 *   registrada no histórico local do aparelho (correção é ajuste de
 *   contagem, não produção nem venda — não pode inflar o relatório).
 * - Fallback offline: sem conexão, o app usa o localStorage deste
 *   aparelho e enfileira os movimentos; quando voltar a conectar,
 *   tenta enviar a fila pendente ao Supabase.
 * - Login: Supabase Auth (e-mail interno por perfil + senha). Nenhuma
 *   senha nem hash neste arquivo; a sessão fica salva no aparelho.
 */

'use strict';

/* Chave anon pública do cliente Supabase (segura para embutir no app;
 * a service_role NUNCA vai para o frontend). Permite override via
 * window.__SUPABASE_URL__ / window.__SUPABASE_ANON_KEY__ quando um
 * build injeta variáveis de ambiente. */
var SUPABASE_URL = (typeof window !== 'undefined' && window.__SUPABASE_URL__) || 'https://pbhwjtcaclvchrsqctyq.supabase.co';
var SUPABASE_ANON_KEY = (typeof window !== 'undefined' && window.__SUPABASE_ANON_KEY__) || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBiaHdqdGNhY2x2Y2hyc3FjdHlxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2MDUyNjMsImV4cCI6MjExMjE4MTI2M30.WsgZkj7uBWq82XrhvccGaWNwATQOc_MTVOTTFTQzOTk';

var STORAGE_KEY = 'gelo-de-sabor-v1';
var CORRECTIONS_KEY = 'gelo-de-sabor-corrections-v1';
var PENDING_KEY = 'gelo-de-sabor-pending-v1';
var LOW_STOCK = 10;

var DEFAULT_FLAVORS = ['Morango', 'Melancia', 'Maracujá', 'Coco', 'Maçã Verde'];

/* Perfis e seus e-mails internos no Supabase Auth (criados no dashboard). */
var USERS = {
  pedro: {
    name: 'Pedro',
    email: 'pedro@gelo-de-sabor.com.br',
    defaultTab: 'producao',
    admin: false
  },
  gustavo: {
    name: 'Gustavo',
    email: 'gustavo@gelo-de-sabor.com.br',
    defaultTab: 'venda',
    admin: false
  },
  rafa: {
    name: 'Rafa',
    email: 'rafael@gelo-de-sabor.com.br',
    defaultTab: 'dashboard',
    admin: true
  },
  /* Apelido do admin: "Rafael" entra na mesma conta que "Rafa". */
  rafael: {
    name: 'Rafael',
    email: 'rafael@gelo-de-sabor.com.br',
    defaultTab: 'dashboard',
    admin: true
  }
};

function normalizeUsername(username) {
  return String(username || '').trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '');
}

function userKeyForEmail(email) {
  var keys = Object.keys(USERS);
  for (var i = 0; i < keys.length; i++) {
    if (USERS[keys[i]].email === email) return keys[i];
  }
  return null;
}

/* ---------- Funções puras (testáveis) ---------- */

function unitPriceFor(qty, prices) {
  if (qty > prices.limit) return prices.wholesale;
  return prices.retail;
}

function formatBRL(value) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

function localDateKey(date) {
  var d = date || new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function formatDateTime(iso) {
  var d = new Date(iso);
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function defaultState() {
  var stock = {};
  DEFAULT_FLAVORS.forEach(function (f) { stock[f] = 0; });
  return {
    stock: stock,
    prices: { retail: 1.50, wholesale: 1.00, limit: 30 },
    movements: []
  };
}

function totalStock(state) {
  return Object.keys(state.stock).reduce(function (acc, f) { return acc + state.stock[f]; }, 0);
}

function movementsInPeriod(movements, period) {
  if (period === 'all') return movements;
  var now = new Date();
  if (period === 'today') {
    var today = localDateKey(now);
    return movements.filter(function (m) { return localDateKey(new Date(m.date)) === today; });
  }
  var cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  return movements.filter(function (m) { return new Date(m.date) >= cutoff; });
}

/* Mapeamento banco <-> app. O banco usa 'production'/'sale'; o app,
 * 'producao'/'venda'. Correção não existe no banco (ver cabeçalho). */
function dbTypeToApp(dbType) {
  if (dbType === 'production') return 'producao';
  if (dbType === 'sale') return 'venda';
  return dbType;
}

function appTypeToDb(appType) {
  if (appType === 'producao') return 'production';
  if (appType === 'venda') return 'sale';
  return null; /* 'correcao' não tem equivalente no banco */
}

function dbMovementToApp(row, flavorNameById) {
  return {
    id: row.id,
    date: row.created_at,
    type: dbTypeToApp(row.type),
    flavor: flavorNameById[row.flavor_id] || '—',
    qty: row.qty,
    unitPrice: row.unit_price_cents != null ? row.unit_price_cents / 100 : null,
    total: row.total_cents != null ? row.total_cents / 100 : null,
    user: row.user_name || '—'
  };
}

/* Exporta as funções puras para testes em Node (sem tocar no DOM). */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { unitPriceFor: unitPriceFor, formatBRL: formatBRL, localDateKey: localDateKey, totalStock: totalStock, movementsInPeriod: movementsInPeriod, defaultState: defaultState, normalizeUsername: normalizeUsername, userKeyForEmail: userKeyForEmail, dbTypeToApp: dbTypeToApp, appTypeToDb: appTypeToDb, dbMovementToApp: dbMovementToApp };
}

/* ---------- Estado ---------- */

var state = defaultState();
var currentUser = null;
var selectedUser = null;
var flavorIds = {}; /* nome -> uuid no Supabase */
var online = false; /* true quando o Supabase é a fonte da verdade */
var sb = null; /* cliente Supabase, ou null se a lib não carregou */
var reloadTimer = null;
var retryTimer = null;
var realtimeSubscribed = false;

if (typeof window !== 'undefined' && window.supabase && window.supabase.createClient) {
  try {
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  } catch (e) {
    sb = null;
  }
}

/* ---------- Cache local (fallback offline) ---------- */

function loadState() {
  try {
    var raw = (typeof localStorage !== 'undefined') ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return defaultState();
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.stock !== 'object' || !parsed.prices || !Array.isArray(parsed.movements)) return defaultState();
    return parsed;
  } catch (e) {
    return defaultState();
  }
}

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* armazenamento indisponível */ }
}

function loadLocalCorrections() {
  try {
    var raw = (typeof localStorage !== 'undefined') ? localStorage.getItem(CORRECTIONS_KEY) : null;
    if (!raw) return [];
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function appendLocalCorrection(movement) {
  try {
    var list = loadLocalCorrections();
    list.push(movement);
    localStorage.setItem(CORRECTIONS_KEY, JSON.stringify(list.slice(-200)));
  } catch (e) { /* armazenamento indisponível */ }
}

function loadPending() {
  try {
    var raw = (typeof localStorage !== 'undefined') ? localStorage.getItem(PENDING_KEY) : null;
    if (!raw) return [];
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function savePending(list) {
  try { localStorage.setItem(PENDING_KEY, JSON.stringify(list)); } catch (e) { /* armazenamento indisponível */ }
}

function queuePending(item) {
  var list = loadPending();
  list.push(item);
  savePending(list);
}

/* ---------- Supabase ---------- */

function setSyncStatus(mode) {
  var el = document.getElementById('sync-status');
  if (!el) return;
  el.classList.remove('online', 'offline');
  if (mode === 'online') {
    el.textContent = 'Sincronizado • tempo real';
    el.classList.add('online');
  } else if (mode === 'syncing') {
    el.textContent = 'Sincronizando…';
  } else {
    el.textContent = 'Offline • dados locais';
    el.classList.add('offline');
  }
}

function scheduleReload() {
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = setTimeout(function () {
    loadFromSupabase(true).then(function (ok) {
      if (ok) renderAll();
    }).catch(function () { /* mantém o estado atual */ });
  }, 400);
}

function subscribeRealtime() {
  if (!sb || realtimeSubscribed) return;
  realtimeSubscribed = true;
  try {
    sb.channel('gelo-de-sabor')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'flavors' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'movements' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, scheduleReload)
      .subscribe(function (status) {
        if (status === 'SUBSCRIBED') setSyncStatus('online');
      });
  } catch (e) { /* Realtime indisponível: o app segue com reload manual */ }
}

/* Carrega tudo do Supabase e reconstrói o estado. Semeia os 5 sabores
 * e as configurações padrão se as tabelas estiverem vazias. */
function loadFromSupabase(silent) {
  if (!sb) return Promise.resolve(false);
  return Promise.all([
    sb.from('flavors').select('*').order('name'),
    sb.from('movements').select('*').order('created_at', { ascending: false }).limit(500),
    sb.from('settings').select('*').eq('id', 1).maybeSingle()
  ]).then(function (results) {
    var flavorsRes = results[0];
    var movementsRes = results[1];
    var settingsRes = results[2];
    if (flavorsRes.error || movementsRes.error || settingsRes.error) {
      throw new Error((flavorsRes.error || movementsRes.error || settingsRes.error).message);
    }
    return seedIfNeeded(flavorsRes.data || [], settingsRes.data).then(function () {
      return Promise.all([
        sb.from('flavors').select('*').order('name'),
        sb.from('movements').select('*').order('created_at', { ascending: false }).limit(500),
        sb.from('settings').select('*').eq('id', 1).maybeSingle()
      ]);
    });
  }).then(function (results) {
    var flavors = results[0].data || [];
    var movements = results[1].data || [];
    var settings = results[2].data;
    var stock = {};
    var nameById = {};
    flavorIds = {};
    flavors.forEach(function (f) {
      stock[f.name] = f.stock || 0;
      flavorIds[f.name] = f.id;
      nameById[f.id] = f.name;
    });
    DEFAULT_FLAVORS.forEach(function (f) {
      if (!(f in stock)) stock[f] = 0;
    });
    var appMovements = movements.map(function (m) { return dbMovementToApp(m, nameById); });
    /* Correções locais (só existem neste aparelho) entram no histórico. */
    var seen = {};
    appMovements.forEach(function (m) { seen[m.id] = true; });
    loadLocalCorrections().forEach(function (m) {
      if (!seen[m.id]) appMovements.push(m);
    });
    appMovements.sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
    state = {
      stock: stock,
      prices: settings ? {
        retail: (settings.retail_cents != null ? settings.retail_cents : 150) / 100,
        wholesale: (settings.wholesale_cents != null ? settings.wholesale_cents : 100) / 100,
        limit: settings.wholesale_min_qty || 30
      } : { retail: 1.50, wholesale: 1.00, limit: 30 },
      movements: appMovements
    };
    online = true;
    setSyncStatus('online');
    saveState();
    return true;
  }).catch(function (err) {
    if (!silent) throw err;
    return false;
  });
}

function seedIfNeeded(flavors, settings) {
  var jobs = [];
  var existing = {};
  flavors.forEach(function (f) { existing[f.name] = true; });
  var missing = DEFAULT_FLAVORS.filter(function (f) { return !existing[f]; });
  if (missing.length) {
    jobs.push(sb.from('flavors').insert(missing.map(function (f) { return { name: f, stock: 0 }; })));
  }
  if (!settings) {
    jobs.push(sb.from('settings').insert({ id: 1, retail_cents: 150, wholesale_cents: 100, wholesale_min_qty: 30 }));
  }
  if (!jobs.length) return Promise.resolve();
  return Promise.all(jobs).then(function (results) {
    results.forEach(function (r) { if (r.error) throw new Error(r.error.message); });
  });
}

function sbGetFlavor(name) {
  return sb.from('flavors').select('*').eq('name', name).maybeSingle().then(function (res) {
    if (res.error) throw new Error(res.error.message);
    return res.data;
  });
}

function sbInsertMovement(flavorId, dbType, qty, unitPriceCents, totalCents, userName, date) {
  var row = {
    flavor_id: flavorId,
    type: dbType,
    qty: qty,
    unit_price_cents: unitPriceCents,
    total_cents: totalCents,
    user_name: userName
  };
  if (date) row.created_at = date;
  return sb.from('movements').insert(row).select().single().then(function (res) {
    if (res.error) throw new Error(res.error.message);
    return res.data;
  });
}

function sbUpdateStock(flavorId, newStock) {
  return sb.from('flavors').update({ stock: newStock }).eq('id', flavorId).then(function (res) {
    if (res.error) throw new Error(res.error.message);
  });
}

/* Envia a fila de movimentos feitos offline. Devoluções: quantos foram
 * enviados e quantos falharam (ex.: venda maior que o estoque atual). */
function flushPending() {
  var pending = loadPending();
  if (!pending.length || !sb) return Promise.resolve({ sent: 0, failed: 0 });
  var chain = Promise.resolve({ sent: 0, failed: 0 });
  pending.forEach(function (item) {
    chain = chain.then(function (acc) {
      if (item.type === 'correcao') {
        var flavor = flavorIds[item.flavor];
        if (!flavor) return acc;
        return sbUpdateStock(flavor, item.qty).then(function () {
          return { sent: acc.sent + 1, failed: acc.failed };
        }).catch(function () {
          return { sent: acc.sent, failed: acc.failed + 1 };
        });
      }
      return sbGetFlavor(item.flavor).then(function (row) {
        if (!row) throw new Error('sabor não encontrado');
        var current = row.stock || 0;
        var dbType = appTypeToDb(item.type);
        if (!dbType) throw new Error('tipo sem equivalente no banco');
        if (item.type === 'venda' && item.qty > current) throw new Error('estoque insuficiente');
        var newStock = item.type === 'venda' ? current - item.qty : current + item.qty;
        return sbInsertMovement(row.id, dbType, item.qty, item.unitPriceCents, item.totalCents, item.user, item.date)
          .then(function () { return sbUpdateStock(row.id, newStock); })
          .then(function () { return { sent: acc.sent + 1, failed: acc.failed }; });
      }).catch(function () {
        return { sent: acc.sent, failed: acc.failed + 1 };
      });
    });
  });
  return chain.then(function (acc) {
    if (acc.failed === 0) savePending([]);
    else savePending(loadPending().slice(acc.sent + acc.failed));
    return acc;
  });
}

/* ---------- Utilidades de DOM ---------- */

function $(id) { return document.getElementById(id); }
function esc(text) {
  return String(text).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function toast(message, kind) {
  var box = $('toasts');
  if (!box) return;
  var el = document.createElement('div');
  el.className = 'toast' + (kind ? ' ' + kind : '');
  el.textContent = message;
  box.appendChild(el);
  setTimeout(function () { el.remove(); }, 4500);
}

function showError(id, message) {
  var el = $(id);
  if (!el) return;
  if (message) { el.textContent = message; el.classList.remove('hidden'); }
  else { el.textContent = ''; el.classList.add('hidden'); }
}

/* ---------- Login ---------- */

function setSelectedUser(key) {
  selectedUser = key;
  ['pedro', 'gustavo'].forEach(function (k) {
    var btn = $('btn-' + k);
    if (btn) btn.classList.toggle('selected', k === key);
  });
  if (key) $('username-field').classList.add('hidden');
}

function showOtherUser() {
  selectedUser = null;
  ['pedro', 'gustavo'].forEach(function (k) {
    var btn = $('btn-' + k);
    if (btn) btn.classList.remove('selected');
  });
  $('username-field').classList.remove('hidden');
  $('username').focus();
}

function doLogin(username, password) {
  var key = normalizeUsername(username);
  var user = USERS[key];
  if (!user) return Promise.resolve({ ok: false, error: 'Usuário não encontrado.' });
  if (!password) return Promise.resolve({ ok: false, error: 'Digite a senha.' });
  if (!sb || !sb.auth) {
    return Promise.resolve({ ok: false, error: 'Sem conexão para entrar. Conecte à internet e tente de novo.' });
  }
  return sb.auth.signInWithPassword({ email: user.email, password: password })
    .then(function (res) {
      if (res.error) {
        var msg = /invalid login credentials/i.test(res.error.message || '')
          ? 'Senha incorreta. Tente novamente.'
          : 'Não foi possível entrar agora. Tente novamente.';
        return { ok: false, error: msg };
      }
      return { ok: true, user: user, key: key };
    })
    .catch(function () {
      return { ok: false, error: 'Sem conexão para entrar. Conecte à internet e tente de novo.' };
    });
}

function enterApp(user, key) {
  currentUser = { key: key, name: user.name, admin: user.admin };
  try { sessionStorage.setItem('gelo-de-sabor-user', key); } catch (e) { /* sem sessão */ }
  $('login-view').classList.add('hidden');
  $('app-view').classList.remove('hidden');
  $('current-user-name').textContent = user.name;
  $('tab-admin').classList.toggle('hidden', !user.admin);
  showTab(user.defaultTab);
  renderAll();
  startOnline();
}

function logout() {
  currentUser = null;
  online = false;
  if (sb && sb.auth) sb.auth.signOut().catch(function () { /* sessão local já limpa */ });
  try { sessionStorage.removeItem('gelo-de-sabor-user'); } catch (e) { /* sem sessão */ }
  $('app-view').classList.add('hidden');
  $('login-view').classList.remove('hidden');
  var pw = $('password');
  if (pw) pw.value = '';
  showError('login-error', null);
}

/* ---------- Abas ---------- */

function showTab(tab) {
  ['dashboard', 'producao', 'venda', 'admin'].forEach(function (t) {
    var section = $('section-' + t);
    var tabBtn = $('tab-' + t);
    if (section) section.classList.toggle('hidden', t !== tab);
    if (tabBtn) tabBtn.classList.toggle('active', t === tab);
  });
  if (tab === 'admin') renderReport();
  if (tab === 'dashboard') renderDashboard();
}

/* ---------- Renderização ---------- */

function stockBadge(qty) {
  if (qty === 0) return '<span class="badge badge-danger">Esgotado</span>';
  if (qty <= LOW_STOCK) return '<span class="badge badge-warn">Estoque baixo</span>';
  return '<span class="badge badge-ok">Em estoque</span>';
}

function stockGridHTML() {
  return Object.keys(state.stock).map(function (flavor) {
    var qty = state.stock[flavor];
    return '<div class="stock-card">' +
      '<div class="flavor">' + esc(flavor) + '</div>' +
      '<div class="qty num">' + qty + ' un</div>' +
      '<div>' + stockBadge(qty) + '</div>' +
      '</div>';
  }).join('');
}

function movementRowHTML(m) {
  var sign = (m.type === 'venda' || m.qty < 0) ? '−' : '+';
  var qtyShown = Math.abs(m.qty);
  var label = m.type === 'producao' ? 'Produção' : (m.type === 'venda' ? 'Venda' : 'Correção');
  var value = '';
  if (m.type === 'venda') value = formatBRL(m.total || 0);
  return '<tr>' +
    '<td>' + esc(formatDateTime(m.date)) + '</td>' +
    '<td>' + esc(label) + '</td>' +
    '<td>' + esc(m.flavor) + '</td>' +
    '<td class="num">' + sign + qtyShown + '</td>' +
    '<td class="num">' + esc(value) + '</td>' +
    '<td>' + esc(m.user || '—') + '</td>' +
    '</tr>';
}

function movementsTableHTML(movements) {
  if (!movements.length) {
    return '<div class="state-box"><h3>Nenhuma movimentação ainda</h3>' +
      '<p>Quando alguém produzir ou vender, o histórico aparece aqui.</p>' +
      '<button type="button" class="btn" data-goto="producao">Registrar produção</button></div>';
  }
  return '<div class="table-wrap"><table><thead><tr>' +
    '<th>Data</th><th>Tipo</th><th>Sabor</th><th class="num">Qtd.</th><th class="num">Total</th><th>Usuário</th>' +
    '</tr></thead><tbody>' + movements.map(movementRowHTML).join('') + '</tbody></table></div>';
}

function renderDashboard() {
  var today = movementsInPeriod(state.movements, 'today');
  var producedToday = today.filter(function (m) { return m.type === 'producao'; })
    .reduce(function (a, m) { return a + m.qty; }, 0);
  var soldToday = today.filter(function (m) { return m.type === 'venda'; })
    .reduce(function (a, m) { return a + m.qty; }, 0);
  var revenueToday = today.filter(function (m) { return m.type === 'venda'; })
    .reduce(function (a, m) { return a + (m.total || 0); }, 0);
  var lowCount = Object.keys(state.stock).filter(function (f) { return state.stock[f] <= LOW_STOCK; }).length;

  $('stats-grid').innerHTML =
    statHTML('Estoque total', totalStock(state) + ' un', Object.keys(state.stock).length + ' sabores') +
    statHTML('Produzidos hoje', producedToday + ' un', 'Produção do dia') +
    statHTML('Vendidos hoje', soldToday + ' un', 'Vendas do dia') +
    statHTML('Receita hoje', formatBRL(revenueToday), lowCount + ' sabor(es) com estoque baixo');

  $('stock-grid').innerHTML = stockGridHTML();
  $('price-retail').value = state.prices.retail.toFixed(2);
  $('price-wholesale').value = state.prices.wholesale.toFixed(2);
  $('price-limit').value = state.prices.limit;
  $('price-limit-label').textContent = state.prices.limit;
  $('price-limit-label-2').textContent = state.prices.limit + 1;

  var recent = state.movements.slice().sort(function (a, b) { return new Date(b.date) - new Date(a.date); }).slice(0, 10);
  $('recent-movements').innerHTML = movementsTableHTML(recent);
}

function statHTML(label, value, sub) {
  return '<div class="stat"><div class="stat-label">' + esc(label) + '</div>' +
    '<div class="stat-value num">' + esc(value) + '</div>' +
    '<div class="stat-sub">' + esc(sub) + '</div></div>';
}

function renderStockGrids() {
  ['stock-grid-prod', 'stock-grid-sale'].forEach(function (id) {
    var el = $(id);
    if (el) el.innerHTML = stockGridHTML();
  });
}

function renderReport() {
  var period = $('report-period') ? $('report-period').value : 'today';
  var list = movementsInPeriod(state.movements, period);
  var byFlavor = {};
  Object.keys(state.stock).forEach(function (f) {
    byFlavor[f] = { produced: 0, sold: 0, revenue: 0 };
  });
  list.forEach(function (m) {
    if (!byFlavor[m.flavor]) byFlavor[m.flavor] = { produced: 0, sold: 0, revenue: 0 };
    if (m.type === 'producao') byFlavor[m.flavor].produced += m.qty;
    if (m.type === 'venda') {
      byFlavor[m.flavor].sold += m.qty;
      byFlavor[m.flavor].revenue += (m.total || 0);
    }
  });
  var rows = Object.keys(byFlavor).map(function (f) {
    var r = byFlavor[f];
    return '<tr><td>' + esc(f) + '</td>' +
      '<td class="num">' + r.produced + '</td>' +
      '<td class="num">' + r.sold + '</td>' +
      '<td class="num">' + formatBRL(r.revenue) + '</td>' +
      '<td class="num">' + state.stock[f] + '</td></tr>';
  }).join('');
  var totalProduced = list.filter(function (m) { return m.type === 'producao'; }).reduce(function (a, m) { return a + m.qty; }, 0);
  var totalSold = list.filter(function (m) { return m.type === 'venda'; }).reduce(function (a, m) { return a + m.qty; }, 0);
  var totalRevenue = list.filter(function (m) { return m.type === 'venda'; }).reduce(function (a, m) { return a + (m.total || 0); }, 0);
  $('report-table-wrap').innerHTML =
    '<table><thead><tr><th>Sabor</th><th class="num">Produzido</th><th class="num">Vendido</th><th class="num">Receita</th><th class="num">Estoque</th></tr></thead>' +
    '<tbody>' + rows + '</tbody>' +
    '<tfoot><tr><td><strong>Total</strong></td><td class="num"><strong>' + totalProduced + '</strong></td>' +
    '<td class="num"><strong>' + totalSold + '</strong></td>' +
    '<td class="num"><strong>' + formatBRL(totalRevenue) + '</strong></td>' +
    '<td class="num"><strong>' + totalStock(state) + '</strong></td></tr></tfoot></table>';

  var all = state.movements.slice().sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
  $('full-history').innerHTML = movementsTableHTML(all);
}

function fillFlavorSelects() {
  var flavors = Object.keys(state.stock);
  ['prod-flavor', 'sale-flavor', 'corr-flavor'].forEach(function (id) {
    var sel = $(id);
    if (!sel) return;
    var current = sel.value;
    sel.innerHTML = flavors.map(function (f) {
      return '<option value="' + esc(f) + '"' + (f === current ? ' selected' : '') + '>' + esc(f) + '</option>';
    }).join('');
  });
}

function renderAll() {
  fillFlavorSelects();
  renderDashboard();
  renderStockGrids();
  renderReport();
  updateSalePreview();
}

/* ---------- Produção / Venda (Supabase, com fallback local) ---------- */

function recordMovementLocal(type, flavor, qty, unitPrice, total) {
  var movement = {
    id: 'local-' + Date.now() + '-' + Math.floor(Math.random() * 100000),
    date: new Date().toISOString(),
    type: type,
    flavor: flavor,
    qty: qty,
    unitPrice: unitPrice || null,
    total: total || null,
    user: currentUser ? currentUser.name : '—'
  };
  state.movements.push(movement);
  saveState();
  return movement;
}

function registerProduction(flavor, qty) {
  if (!flavor || !(flavor in state.stock)) return Promise.resolve({ ok: false, error: 'Selecione um sabor.' });
  if (!Number.isInteger(qty) || qty < 1) return Promise.resolve({ ok: false, error: 'Quantidade inválida. Digite um número inteiro maior que zero.' });
  if (!online || !sb) {
    state.stock[flavor] += qty;
    var local = recordMovementLocal('producao', flavor, qty, null, null);
    queuePending({ type: 'producao', flavor: flavor, qty: qty, unitPriceCents: null, totalCents: null, user: currentUser ? currentUser.name : '—', date: local.date });
    return Promise.resolve({ ok: true, stock: state.stock[flavor], offline: true });
  }
  return sbGetFlavor(flavor).then(function (row) {
    if (!row) throw new Error('Sabor não encontrado no banco.');
    var newStock = (row.stock || 0) + qty;
    var userName = currentUser ? currentUser.name : '—';
    return sbInsertMovement(row.id, 'production', qty, null, null, userName)
      .then(function (inserted) { return sbUpdateStock(row.id, newStock).then(function () { return inserted; }); })
      .then(function (inserted) {
        state.stock[flavor] = newStock;
        state.movements.unshift(dbMovementToApp(inserted, { [row.id]: flavor }));
        saveState();
        return { ok: true, stock: newStock };
      });
  }).catch(function (err) {
    return loadFromSupabase(true).then(function () {
      return { ok: false, error: 'Não foi possível registrar no banco (' + (err && err.message ? err.message : 'erro de rede') + '). O estoque foi recarregado — tente novamente.' };
    });
  });
}

function registerSale(flavor, qty) {
  if (!flavor || !(flavor in state.stock)) return Promise.resolve({ ok: false, error: 'Selecione um sabor.' });
  if (!Number.isInteger(qty) || qty < 1) return Promise.resolve({ ok: false, error: 'Quantidade inválida. Digite um número inteiro maior que zero.' });
  var unitPrice = unitPriceFor(qty, state.prices);
  var total = unitPrice * qty;
  if (!online || !sb) {
    if (qty > state.stock[flavor]) {
      return Promise.resolve({ ok: false, error: 'Quantidade maior que o estoque disponível (' + state.stock[flavor] + ' un).' });
    }
    state.stock[flavor] -= qty;
    var local = recordMovementLocal('venda', flavor, qty, unitPrice, total);
    queuePending({ type: 'venda', flavor: flavor, qty: qty, unitPriceCents: Math.round(unitPrice * 100), totalCents: Math.round(total * 100), user: currentUser ? currentUser.name : '—', date: local.date });
    return Promise.resolve({ ok: true, stock: state.stock[flavor], unitPrice: unitPrice, total: total, offline: true });
  }
  return sbGetFlavor(flavor).then(function (row) {
    if (!row) throw new Error('Sabor não encontrado no banco.');
    var current = row.stock || 0;
    if (qty > current) {
      state.stock[flavor] = current;
      return { ok: false, error: 'Quantidade maior que o estoque disponível (' + current + ' un).' };
    }
    var newStock = current - qty;
    var userName = currentUser ? currentUser.name : '—';
    return sbInsertMovement(row.id, 'sale', qty, Math.round(unitPrice * 100), Math.round(total * 100), userName)
      .then(function (inserted) { return sbUpdateStock(row.id, newStock).then(function () { return inserted; }); })
      .then(function (inserted) {
        state.stock[flavor] = newStock;
        state.movements.unshift(dbMovementToApp(inserted, { [row.id]: flavor }));
        saveState();
        return { ok: true, stock: newStock, unitPrice: unitPrice, total: total };
      });
  }).catch(function (err) {
    if (err && err.message && err.message.indexOf('estoque disponível') === 0) return { ok: false, error: err.message };
    return loadFromSupabase(true).then(function () {
      return { ok: false, error: 'Não foi possível registrar no banco (' + (err && err.message ? err.message : 'erro de rede') + '). O estoque foi recarregado — tente novamente.' };
    });
  });
}

function updateSalePreview() {
  var flavor = $('sale-flavor') ? $('sale-flavor').value : null;
  var qty = $('sale-qty') ? parseInt($('sale-qty').value, 10) : NaN;
  var submit = $('sale-submit');
  if (!flavor || !Number.isInteger(qty) || qty < 1) {
    $('sale-unit-price').textContent = '—';
    $('sale-price-type').textContent = '—';
    $('sale-total').textContent = '—';
    $('sale-stock-after').textContent = '—';
    if (submit) submit.disabled = false;
    showError('sale-error', null);
    return;
  }
  var unitPrice = unitPriceFor(qty, state.prices);
  var type = qty > state.prices.limit ? 'Atacado' : 'Varejo';
  $('sale-unit-price').textContent = formatBRL(unitPrice);
  $('sale-price-type').textContent = type;
  $('sale-total').textContent = formatBRL(unitPrice * qty);
  var stock = state.stock[flavor] || 0;
  $('sale-stock-after').textContent = (stock - qty) + ' un';
  if (qty > stock) {
    showError('sale-error', 'Quantidade maior que o estoque disponível (' + stock + ' un).');
    if (submit) submit.disabled = true;
  } else {
    showError('sale-error', null);
    if (submit) submit.disabled = false;
  }
}

/* ---------- Exportar / Importar ---------- */

function downloadFile(filename, content, mime) {
  var blob = new Blob([content], { type: mime });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}

function exportJSON() {
  downloadFile('gelo-de-sabor-backup.json', JSON.stringify(state, null, 2), 'application/json');
  toast('Backup JSON exportado.', 'info');
}

function exportCSV() {
  var lines = ['data;tipo;sabor;quantidade;preco_unitario;total;usuario'];
  state.movements.forEach(function (m) {
    lines.push([
      m.date,
      m.type,
      '"' + String(m.flavor).replace(/"/g, '""') + '"',
      m.qty,
      m.unitPrice != null ? String(m.unitPrice).replace('.', ',') : '',
      m.total != null ? String(m.total).replace('.', ',') : '',
      m.user || ''
    ].join(';'));
  });
  downloadFile('gelo-de-sabor-movimentacoes.csv', lines.join('\n'), 'text/csv;charset=utf-8');
  toast('CSV exportado.', 'info');
}

function importJSONFile(file) {
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var parsed = JSON.parse(String(reader.result));
      if (!parsed || typeof parsed.stock !== 'object' || !parsed.prices || !Array.isArray(parsed.movements)) {
        throw new Error('formato inválido');
      }
      state = parsed;
      saveState();
      showError('import-error', null);
      if (!online || !sb) {
        renderAll();
        toast('Dados importados para este aparelho (offline).', 'success');
        return;
      }
      /* Empurra o backup para o Supabase: estoque, preços e os
       * movimentos de produção/venda (correções ficam só no local). */
      var flavorJobs = Object.keys(state.stock).map(function (name) {
        var id = flavorIds[name];
        if (id) return sbUpdateStock(id, state.stock[name]);
        return sb.from('flavors').insert({ name: name, stock: state.stock[name] });
      });
      var settingsJob = sb.from('settings').upsert({
        id: 1,
        retail_cents: Math.round(state.prices.retail * 100),
        wholesale_cents: Math.round(state.prices.wholesale * 100),
        wholesale_min_qty: state.prices.limit
      });
      var movementJobs = state.movements.filter(function (m) {
        return (m.type === 'producao' || m.type === 'venda') && flavorIds[m.flavor];
      }).map(function (m) {
        return sbInsertMovement(flavorIds[m.flavor], appTypeToDb(m.type), m.qty,
          m.unitPrice != null ? Math.round(m.unitPrice * 100) : null,
          m.total != null ? Math.round(m.total * 100) : null,
          m.user, m.date).catch(function () { return null; });
      });
      Promise.all(flavorJobs.concat([settingsJob]).concat(movementJobs)).then(function () {
        return loadFromSupabase(true);
      }).then(function () {
        renderAll();
        toast('Dados importados e enviados ao banco compartilhado.', 'success');
      }).catch(function () {
        renderAll();
        toast('Importado localmente, mas nem tudo foi enviado ao banco. Recarregue a página.', 'error');
      });
    } catch (e) {
      showError('import-error', 'Arquivo inválido. Importe um backup JSON gerado por este aplicativo e tente novamente.');
    }
  };
  reader.onerror = function () {
    showError('import-error', 'Não foi possível ler o arquivo. Tente novamente.');
  };
  reader.readAsText(file);
}

/* ---------- Inicialização (navegador) ---------- */

function goOnline() {
  return loadFromSupabase(false).then(function (ok) {
    if (!ok) return false;
    subscribeRealtime();
    return flushPending().then(function (res) {
      if (res.sent > 0) toast(res.sent + ' movimento(s) offline enviado(s) ao banco.', 'info');
      if (res.failed > 0) toast(res.failed + ' movimento(s) offline não puderam ser enviados (estoque insuficiente).', 'error');
      return loadFromSupabase(true);
    }).then(function () { return true; });
  });
}

/* Só conecta depois do login: com RLS, anon não lê as tabelas e uma
 * carga vazia apagaria o cache local. */
function startOnline() {
  if (!sb) { setSyncStatus('offline'); return; }
  setSyncStatus('syncing');
  goOnline().then(function (ok) {
    if (ok) { renderAll(); return; }
    online = false;
    setSyncStatus('offline');
    renderAll();
    toast('Sem conexão com o banco — usando dados salvos neste aparelho.', 'info');
  }).catch(function () {
    online = false;
    setSyncStatus('offline');
    renderAll();
  });
}

function init() {
  state = loadState();
  setSyncStatus('syncing');

  $('btn-pedro').addEventListener('click', function () { setSelectedUser('pedro'); $('password').focus(); });
  $('btn-gustavo').addEventListener('click', function () { setSelectedUser('gustavo'); $('password').focus(); });
  $('other-user-btn').addEventListener('click', showOtherUser);

  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    showError('login-error', null);
    var username = selectedUser || $('username').value;
    var password = $('password').value;
    var btn = $('login-submit');
    btn.disabled = true;
    btn.textContent = 'Verificando...';
    doLogin(username, password).then(function (result) {
      btn.disabled = false;
      btn.textContent = 'Entrar';
      if (!result.ok) { showError('login-error', result.error); return; }
      toast('Bem-vindo(a), ' + result.user.name + '.', 'success');
      enterApp(result.user, result.key);
    });
  });

  $('logout-btn').addEventListener('click', logout);

  document.querySelectorAll('.tab').forEach(function (tab) {
    tab.addEventListener('click', function () { showTab(tab.getAttribute('data-tab')); });
  });

  document.addEventListener('click', function (e) {
    var target = e.target.closest ? e.target.closest('[data-goto]') : null;
    if (target) showTab(target.getAttribute('data-goto'));
  });

  $('production-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var flavor = $('prod-flavor').value;
    var qty = parseInt($('prod-qty').value, 10);
    var btn = e.target.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    registerProduction(flavor, qty).then(function (result) {
      if (btn) btn.disabled = false;
      if (!result.ok) { showError('prod-error', result.error); return; }
      showError('prod-error', null);
      $('prod-qty').value = '';
      renderAll();
      toast('Produção registrada: +' + qty + ' ' + flavor + ' — estoque agora é ' + result.stock + ' un.' + (result.offline ? ' (offline — será sincronizado)' : ''), 'success');
    });
  });

  $('sale-flavor').addEventListener('change', updateSalePreview);
  $('sale-qty').addEventListener('input', updateSalePreview);
  $('sale-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var flavor = $('sale-flavor').value;
    var qty = parseInt($('sale-qty').value, 10);
    var btn = $('sale-submit');
    if (btn) btn.disabled = true;
    registerSale(flavor, qty).then(function (result) {
      if (btn) btn.disabled = false;
      if (!result.ok) { showError('sale-error', result.error); renderAll(); return; }
      showError('sale-error', null);
      $('sale-qty').value = '';
      renderAll();
      toast('Venda registrada: ' + qty + ' ' + flavor + ' — total ' + formatBRL(result.total) + '.' + (result.offline ? ' (offline — será sincronizado)' : ''), 'success');
    });
  });

  $('price-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var retail = parseFloat($('price-retail').value);
    var wholesale = parseFloat($('price-wholesale').value);
    var limit = parseInt($('price-limit').value, 10);
    if (!(retail >= 0) || !(wholesale >= 0) || !Number.isInteger(limit) || limit < 1) {
      toast('Preços inválidos. Confira os valores.', 'error');
      return;
    }
    state.prices = { retail: retail, wholesale: wholesale, limit: limit };
    saveState();
    if (online && sb) {
      sb.from('settings').upsert({
        id: 1,
        retail_cents: Math.round(retail * 100),
        wholesale_cents: Math.round(wholesale * 100),
        wholesale_min_qty: limit
      }).then(function (res) {
        if (res.error) toast('Preços salvos localmente, mas não no banco: ' + res.error.message, 'error');
      });
    }
    renderAll();
    toast('Preços salvos: varejo ' + formatBRL(retail) + ', atacado ' + formatBRL(wholesale) + ' acima de ' + limit + ' un.', 'success');
  });

  $('report-period').addEventListener('change', renderReport);

  $('correction-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var flavor = $('corr-flavor').value;
    var qty = parseInt($('corr-qty').value, 10);
    if (!flavor || !Number.isInteger(qty) || qty < 0) {
      showError('corr-error', 'Quantidade inválida.');
      return;
    }
    var before = state.stock[flavor];
    var delta = qty - before;
    var corr = {
      id: 'local-' + Date.now() + '-' + Math.floor(Math.random() * 100000),
      date: new Date().toISOString(),
      type: 'correcao',
      flavor: flavor,
      qty: delta,
      unitPrice: null,
      total: null,
      user: currentUser ? currentUser.name : '—'
    };
    var applyLocal = function () {
      state.stock[flavor] = qty;
      state.movements.unshift(corr);
      appendLocalCorrection(corr);
      saveState();
      showError('corr-error', null);
      renderAll();
      toast('Estoque de ' + flavor + ' corrigido de ' + before + ' para ' + qty + ' un.', 'success');
    };
    if (online && sb && flavorIds[flavor]) {
      sbUpdateStock(flavorIds[flavor], qty).then(applyLocal).catch(function (err) {
        showError('corr-error', 'Não foi possível corrigir no banco: ' + (err && err.message ? err.message : 'erro de rede'));
      });
    } else {
      queuePending({ type: 'correcao', flavor: flavor, qty: qty });
      applyLocal();
    }
  });

  $('flavor-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = $('new-flavor').value.trim();
    if (!name) return;
    if (name in state.stock) { toast('Esse sabor já existe.', 'error'); return; }
    var addLocal = function () {
      state.stock[name] = 0;
      saveState();
      $('new-flavor').value = '';
      renderAll();
      toast('Sabor ' + name + ' adicionado com estoque zero.', 'success');
    };
    if (online && sb) {
      sb.from('flavors').insert({ name: name, stock: 0 }).select().single().then(function (res) {
        if (res.error) { toast('Não foi possível adicionar o sabor: ' + res.error.message, 'error'); return; }
        flavorIds[name] = res.data.id;
        addLocal();
      });
    } else {
      addLocal();
    }
  });

  $('export-json-btn').addEventListener('click', exportJSON);
  $('export-csv-btn').addEventListener('click', exportCSV);
  $('import-file').addEventListener('change', function (e) {
    if (e.target.files && e.target.files[0]) importJSONFile(e.target.files[0]);
    e.target.value = '';
  });

  $('reset-btn').addEventListener('click', function () {
    if (!window.confirm('Apagar TODOS os dados? O estoque volta a zero.')) return;
    var doLocalReset = function () {
      state = defaultState();
      try { localStorage.removeItem(CORRECTIONS_KEY); localStorage.removeItem(PENDING_KEY); } catch (e) { /* sem armazenamento */ }
      saveState();
      renderAll();
      toast('Todos os dados foram apagados.', 'info');
    };
    if (online && sb) {
      Promise.all([
        sb.from('movements').delete().neq('id', '00000000-0000-0000-0000-000000000000'),
        sb.from('flavors').delete().neq('id', '00000000-0000-0000-0000-000000000000')
      ]).then(function () {
        return sb.from('settings').upsert({ id: 1, retail_cents: 150, wholesale_cents: 100, wholesale_min_qty: 30 });
      }).then(function () {
        return loadFromSupabase(true);
      }).then(function () {
        doLocalReset();
        renderAll();
      }).catch(function (err) {
        toast('Não foi possível apagar no banco: ' + (err && err.message ? err.message : 'erro de rede'), 'error');
      });
    } else {
      doLocalReset();
    }
  });

  /* Restaura a sessão do Supabase Auth salva no aparelho; sem sessão,
   * fica na tela de login (nada é lido do banco antes de entrar). */
  setSelectedUser('pedro');
  if (sb && sb.auth) {
    sb.auth.getSession().then(function (res) {
      var session = res && res.data ? res.data.session : null;
      var email = session && session.user ? session.user.email : null;
      var key = email ? userKeyForEmail(email) : null;
      $('loading-state').classList.add('hidden');
      if (key) enterApp(USERS[key], key);
    }).catch(function () {
      $('loading-state').classList.add('hidden');
    });
    retryTimer = setInterval(function () {
      if (currentUser && !online && sb) {
        goOnline().then(function (ok) {
          if (ok) { renderAll(); toast('Conexão com o banco restabelecida — dados sincronizados.', 'success'); }
        }).catch(function () { /* continua offline */ });
      }
    }, 30000);
  } else {
    setSyncStatus('offline');
    $('loading-state').classList.add('hidden');
    renderAll();
  }
}

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('DOMContentLoaded', init);
}
