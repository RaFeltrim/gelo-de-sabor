/* Gelo de Sabor — Controle de Estoque (site estático, sem backend)
 *
 * SEGURANÇA: este site é estático (GitHub Pages). O login é um bloqueio
 * por perfil neste aparelho, NÃO é segurança de servidor. As senhas
 * NUNCA estão neste arquivo: apenas hashes SHA-256 são comparados.
 * Os dados ficam em localStorage neste aparelho; use Exportar/Importar
 * para sincronizar entre aparelhos. O estoque compartilhado em tempo
 * real vive no aplicativo do Muse.
 */

'use strict';

var STORAGE_KEY = 'gelo-de-sabor-v1';
var LOW_STOCK = 10;

var DEFAULT_FLAVORS = ['Morango', 'Melancia', 'Maracujá', 'Coco', 'Maçã Verde'];

/* Somente hashes SHA-256. Nenhuma senha em texto claro neste arquivo. */
var USERS = {
  pedro: {
    name: 'Pedro',
    hash: '3b97fe1d85906eb95ef47622c57fb298765d1b0af4e6366cd315782aafab82bd',
    defaultTab: 'producao',
    admin: false
  },
  gustavo: {
    name: 'Gustavo',
    hash: '19c2981f1984eac64f2de785e40557c01395c1c5becdfe5e610cee45c1fbcb10',
    defaultTab: 'venda',
    admin: false
  },
  rafa: {
    name: 'Rafa',
    hash: 'd4bef824b315fc6089c2ed42ff3ad5326d5fb7ac66d4ac575cb37365b9bc779e',
    defaultTab: 'dashboard',
    admin: true
  }
};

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

function sha256Hex(text) {
  var cryptoObj = (typeof window !== 'undefined' && window.crypto) || (typeof globalThis !== 'undefined' && globalThis.crypto);
  if (!cryptoObj || !cryptoObj.subtle) return Promise.reject(new Error('SHA-256 indisponível neste navegador.'));
  var data = new TextEncoder().encode(text);
  return cryptoObj.subtle.digest('SHA-256', data).then(function (buffer) {
    return Array.from(new Uint8Array(buffer)).map(function (b) {
      return b.toString(16).padStart(2, '0');
    }).join('');
  });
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

/* Exporta as funções puras para testes em Node (sem tocar no DOM). */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { unitPriceFor: unitPriceFor, formatBRL: formatBRL, localDateKey: localDateKey, totalStock: totalStock, movementsInPeriod: movementsInPeriod, defaultState: defaultState, sha256Hex: sha256Hex };
}

/* ---------- Estado ---------- */

var state = defaultState();
var currentUser = null;
var selectedUser = null;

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
  var key = String(username || '').trim().toLowerCase();
  var user = USERS[key];
  if (!user) return Promise.resolve({ ok: false, error: 'Usuário não encontrado.' });
  if (!password) return Promise.resolve({ ok: false, error: 'Digite a senha.' });
  return sha256Hex(password).then(function (hash) {
    if (hash !== user.hash) return { ok: false, error: 'Senha incorreta. Tente novamente.' };
    return { ok: true, user: user, key: key };
  }).catch(function () {
    return { ok: false, error: 'Não foi possível verificar a senha neste navegador.' };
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
}

function logout() {
  currentUser = null;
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

/* ---------- Produção / Venda ---------- */

function recordMovement(type, flavor, qty, unitPrice, total) {
  state.movements.push({
    id: Date.now() + '-' + Math.floor(Math.random() * 100000),
    date: new Date().toISOString(),
    type: type,
    flavor: flavor,
    qty: qty,
    unitPrice: unitPrice || null,
    total: total || null,
    user: currentUser ? currentUser.name : '—'
  });
  saveState();
}

function registerProduction(flavor, qty) {
  if (!flavor || !(flavor in state.stock)) return { ok: false, error: 'Selecione um sabor.' };
  if (!Number.isInteger(qty) || qty < 1) return { ok: false, error: 'Quantidade inválida. Digite um número inteiro maior que zero.' };
  state.stock[flavor] += qty;
  recordMovement('producao', flavor, qty, null, null);
  return { ok: true, stock: state.stock[flavor] };
}

function registerSale(flavor, qty) {
  if (!flavor || !(flavor in state.stock)) return { ok: false, error: 'Selecione um sabor.' };
  if (!Number.isInteger(qty) || qty < 1) return { ok: false, error: 'Quantidade inválida. Digite um número inteiro maior que zero.' };
  if (qty > state.stock[flavor]) {
    return { ok: false, error: 'Quantidade maior que o estoque disponível (' + state.stock[flavor] + ' un).' };
  }
  var unitPrice = unitPriceFor(qty, state.prices);
  var total = unitPrice * qty;
  state.stock[flavor] -= qty;
  recordMovement('venda', flavor, qty, unitPrice, total);
  return { ok: true, stock: state.stock[flavor], unitPrice: unitPrice, total: total };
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
      renderAll();
      showError('import-error', null);
      toast('Dados importados com sucesso.', 'success');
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

function init() {
  state = loadState();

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

  document.querySelectorAll('[data-goto]').forEach(function (el) {
    el.addEventListener('click', function () { showTab(el.getAttribute('data-goto')); });
  });
  document.addEventListener('click', function (e) {
    var target = e.target.closest ? e.target.closest('[data-goto]') : null;
    if (target) showTab(target.getAttribute('data-goto'));
  });

  $('production-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var flavor = $('prod-flavor').value;
    var qty = parseInt($('prod-qty').value, 10);
    var result = registerProduction(flavor, qty);
    if (!result.ok) { showError('prod-error', result.error); return; }
    showError('prod-error', null);
    $('prod-qty').value = '';
    renderAll();
    toast('Produção registrada: +' + qty + ' ' + flavor + ' — estoque agora é ' + result.stock + ' un.', 'success');
  });

  $('sale-flavor').addEventListener('change', updateSalePreview);
  $('sale-qty').addEventListener('input', updateSalePreview);
  $('sale-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var flavor = $('sale-flavor').value;
    var qty = parseInt($('sale-qty').value, 10);
    var result = registerSale(flavor, qty);
    if (!result.ok) { showError('sale-error', result.error); return; }
    showError('sale-error', null);
    $('sale-qty').value = '';
    renderAll();
    toast('Venda registrada: ' + qty + ' ' + flavor + ' — total ' + formatBRL(result.total) + '.', 'success');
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
    state.stock[flavor] = qty;
    recordMovement('correcao', flavor, delta, null, null);
    showError('corr-error', null);
    renderAll();
    toast('Estoque de ' + flavor + ' corrigido de ' + before + ' para ' + qty + ' un.', 'success');
  });

  $('flavor-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = $('new-flavor').value.trim();
    if (!name) return;
    if (name in state.stock) { toast('Esse sabor já existe.', 'error'); return; }
    state.stock[name] = 0;
    saveState();
    $('new-flavor').value = '';
    renderAll();
    toast('Sabor ' + name + ' adicionado com estoque zero.', 'success');
  });

  $('export-json-btn').addEventListener('click', exportJSON);
  $('export-csv-btn').addEventListener('click', exportCSV);
  $('import-file').addEventListener('change', function (e) {
    if (e.target.files && e.target.files[0]) importJSONFile(e.target.files[0]);
    e.target.value = '';
  });

  $('reset-btn').addEventListener('click', function () {
    if (!window.confirm('Apagar TODOS os dados deste aparelho? O estoque volta a zero.')) return;
    state = defaultState();
    saveState();
    renderAll();
    toast('Todos os dados foram apagados.', 'info');
  });

  /* Restaura a sessão, se houver (loading state breve e então render). */
  setTimeout(function () {
    $('loading-state').classList.add('hidden');
    var savedUser = null;
    try { savedUser = sessionStorage.getItem('gelo-de-sabor-user'); } catch (e) { /* sem sessão */ }
    if (savedUser && USERS[savedUser]) {
      enterApp(USERS[savedUser], savedUser);
    } else {
      setSelectedUser('pedro');
    }
  }, 350);
}

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('DOMContentLoaded', init);
}
