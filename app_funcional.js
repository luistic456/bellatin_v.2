/* ====================================================
   KARDEX VIRTUAL — app_funcional.js  v2
   ==================================================== */

// ── Estado Global ──────────────────────────────────────
const State = {
  sheetURL:     localStorage.getItem('kardex_sheetURL') || '',
  rawRows:      [],
  filteredRows: [],
  headers:      [],
  diasCols:     [],
  mes:  new Date().getMonth() + 1,
  anio: new Date().getFullYear(),

  // Cache de datos para modo offline
  cachedData:   null,

  // Auto-refresco
  refreshTimer:    null,
  refreshInterval: 0,
  refreshSecondsLeft: 0,
  countdownTimer: null,
};

// ── Toast Notifications ────────────────────────────────
function toast(msg, tipo = 'info', duracion = 3500) {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${tipo}`;
  const iconos = { ok: '✅', error: '❌', info: 'ℹ️' };
  el.innerHTML = `<span>${iconos[tipo] || 'ℹ️'}</span><span>${msg}</span>`;
  container.appendChild(el);
  setTimeout(() => {
    el.style.animation = 'toastOut 0.3s ease forwards';
    setTimeout(() => el.remove(), 300);
  }, duracion);
}

// ── Parser CSV Robusto (RFC 4180) ──────────────────────
// Maneja campos con comas, saltos de línea y comillas dentro de comillas
function csvToArray(str) {
  const rows = [];
  let row = [], field = '', inQuotes = false, i = 0;

  while (i < str.length) {
    const ch  = str[i];
    const nxt = str[i + 1];

    if (inQuotes) {
      if (ch === '"' && nxt === '"') { field += '"'; i += 2; continue; } // comilla escapada
      if (ch === '"') { inQuotes = false; i++; continue; }               // cierre de comilla
      field += ch;
    } else {
      if (ch === '"') { inQuotes = true; i++; continue; }                // apertura comilla
      if (ch === ',') { row.push(field.trim()); field = ''; i++; continue; }
      if (ch === '\n' || (ch === '\r' && nxt === '\n')) {
        row.push(field.trim());
        if (row.some(c => c !== '')) rows.push(row);
        row = []; field = '';
        i += (ch === '\r') ? 2 : 1;
        continue;
      }
      if (ch === '\r') { i++; continue; }
      field += ch;
    }
    i++;
  }
  // última fila
  row.push(field.trim());
  if (row.some(c => c !== '')) rows.push(row);

  return rows;
}

// ── URL Utils ──────────────────────────────────────────
function extraerIDyGID(url) {
  const match = url.match(/\/d\/([a-zA-Z0-9-_]+)/);
  if (!match) return null;
  const id = match[1];
  const gidMatch = url.match(/[#&?]gid=(\d+)/);
  const gid = gidMatch ? gidMatch[1] : '0';
  return { id, gid };
}

function construirURLsCSV(url) {
  if (!url) return [];
  if (url.includes('output=csv') && !url.includes('/d/')) return [url];
  const info = extraerIDyGID(url);
  if (!info) return [];
  const { id, gid } = info;
  return [
    `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`,
    `https://docs.google.com/spreadsheets/d/${id}/export?format=csv`,
    `https://docs.google.com/spreadsheets/d/${id}/pub?output=csv&gid=${gid}`,
    `https://docs.google.com/spreadsheets/d/${id}/pub?output=csv`,
  ];
}

function esCSVValido(texto) {
  if (!texto || texto.length < 5) return false;
  const inicio = texto.trimStart().slice(0, 100).toLowerCase();
  if (inicio.startsWith('<!doctype') || inicio.startsWith('<html')) return false;
  if (inicio.includes('<title>sign in</title>') || inicio.includes('accounts.google')) return false;
  return true;
}

// ── Fetch con Proxies CORS ─────────────────────────────
async function fetchConProxy(urlOriginal) {
  const variantes = construirURLsCSV(urlOriginal);
  if (!variantes.length) throw new Error('Enlace de Google Sheets no reconocido.');

  const metodos = [
    // 1. allorigins (más confiable)
    async (url) => {
      const r = await fetch(`https://api.allorigins.win/get?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`allorigins ${r.status}`);
      const j = await r.json();
      return j.contents || '';
    },
    // 2. corsproxy.io
    async (url) => {
      const r = await fetch(`https://corsproxy.io/?${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`corsproxy ${r.status}`);
      return r.text();
    },
    // 3. fetch directo
    async (url) => {
      const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    },
  ];

  let lastError;
  for (const metodo of metodos) {
    for (const url of variantes) {
      try {
        const txt = await metodo(url);
        if (esCSVValido(txt)) return txt;
      } catch (e) {
        lastError = e;
      }
    }
  }

  throw new Error(
    'No se pudo acceder al Google Sheet. ' +
    'Asegúrate de que esté en "Compartir → Cualquiera con el enlace puede VER". ' +
    '(' + (lastError?.message || 'desconocido') + ')'
  );
}

// ── UI Utils ───────────────────────────────────────────
function mostrarError(msg) {
  const el = document.getElementById('modalError');
  el.textContent = msg;
  el.classList.remove('hidden');
}
function ocultarError() {
  document.getElementById('modalError').classList.add('hidden');
}
function setStatus(msg, tipo = 'info') {
  const el = document.getElementById('statusMsg');
  if (!el) return;
  el.textContent = msg;
  el.style.color = tipo === 'ok' ? '#4CAF50' : tipo === 'error' ? '#E53935' : '#888';
}
function setLoadingMsg(msg) {
  const el = document.getElementById('loadingMsg');
  if (el) el.textContent = msg;
}

// ── Modo Oscuro ────────────────────────────────────────
function initDarkMode() {
  const saved = localStorage.getItem('kardex_dark');
  if (saved === '1' || (!saved && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
    document.body.classList.add('dark-mode');
    document.getElementById('btnDarkMode').textContent = '☀️';
  }
}
document.getElementById('btnDarkMode').addEventListener('click', () => {
  const dark = document.body.classList.toggle('dark-mode');
  localStorage.setItem('kardex_dark', dark ? '1' : '0');
  document.getElementById('btnDarkMode').textContent = dark ? '☀️' : '🌙';
  toast(dark ? 'Modo oscuro activado' : 'Modo claro activado', 'info', 2000);
});

// ── Auto-refresco ──────────────────────────────────────
function iniciarAutoRefresh(minutos) {
  // Limpiar timers anteriores
  clearInterval(State.refreshTimer);
  clearInterval(State.countdownTimer);
  State.refreshInterval = minutos;

  const countdownEl = document.getElementById('refreshCountdown');
  if (!minutos) {
    countdownEl.classList.add('hidden');
    return;
  }

  countdownEl.classList.remove('hidden');
  State.refreshSecondsLeft = minutos * 60;

  const actualizarCountdown = () => {
    if (State.refreshSecondsLeft <= 0) return;
    const m = Math.floor(State.refreshSecondsLeft / 60);
    const s = State.refreshSecondsLeft % 60;
    countdownEl.textContent = `🔄 ${m}:${String(s).padStart(2,'0')}`;
    State.refreshSecondsLeft--;
  };
  actualizarCountdown();
  State.countdownTimer = setInterval(actualizarCountdown, 1000);

  State.refreshTimer = setInterval(async () => {
    if (!State.sheetURL) return;
    setStatus('Actualizando datos...', 'info');
    try {
      const txt = await fetchConProxy(State.sheetURL);
      if (!esCSVValido(txt)) throw new Error('Respuesta no válida');
      const rows = csvToArray(txt);
      if (rows.length >= 2) {
        procesarDatos(rows);
        toast('Datos actualizados automáticamente', 'ok', 2500);
        const ahora = new Date().toLocaleString('es-PE');
        document.getElementById('ultimaActualizacion').textContent = `Actualizado: ${ahora}`;
      }
    } catch (e) {
      toast('Error al auto-actualizar: ' + e.message, 'error');
    }
    // Reiniciar countdown
    State.refreshSecondsLeft = minutos * 60;
  }, minutos * 60 * 1000);
}

document.getElementById('autoRefreshSelect').addEventListener('change', function() {
  const min = parseInt(this.value);
  iniciarAutoRefresh(min);
  if (min) toast(`Auto-refresco: cada ${min} minutos`, 'info', 2500);
});

// ── Init Año ───────────────────────────────────────────
function initAnio() {
  const sel = document.getElementById('anioSelect');
  const actual = new Date().getFullYear();
  for (let y = actual - 2; y <= actual + 1; y++) {
    const opt = document.createElement('option');
    opt.value = y; opt.textContent = y;
    if (y === actual) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.value = State.anio;
}

// ── Eventos principales ────────────────────────────────
document.getElementById('btnConectar').addEventListener('click', () => {
  document.getElementById('inputSheetURL').value = State.sheetURL;
  ocultarError();
  document.getElementById('modalConexion').classList.remove('hidden');
  setTimeout(() => document.getElementById('inputSheetURL').focus(), 100);
});

document.getElementById('btnCancelarModal').addEventListener('click', () => {
  document.getElementById('modalConexion').classList.add('hidden');
});

// Cerrar modal con Escape
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    document.getElementById('modalConexion').classList.add('hidden');
  }
});

document.getElementById('btnCargarSheet').addEventListener('click', async () => {
  const url = document.getElementById('inputSheetURL').value.trim();
  if (!url) { mostrarError('Por favor ingresa un enlace válido.'); return; }
  if (!url.includes('docs.google.com/spreadsheets')) {
    mostrarError('El enlace no parece ser de Google Sheets. Verifica la URL.');
    return;
  }
  ocultarError();
  document.getElementById('modalConexion').classList.add('hidden');
  State.sheetURL = url;
  localStorage.setItem('kardex_sheetURL', url);
  await cargarDatos(url);
});

// Recargar datos sin re-ingresar URL
document.getElementById('btnRecargar').addEventListener('click', async () => {
  if (!State.sheetURL) return;
  await cargarDatos(State.sheetURL);
});

// Filtros reactivos en tiempo real
['filtroProducto', 'filtroCod'].forEach(id => {
  document.getElementById(id).addEventListener('input', aplicarFiltros);
});
['filtroSede', 'filtroTurno', 'filtroConteo'].forEach(id => {
  document.getElementById(id).addEventListener('change', aplicarFiltros);
});

document.getElementById('btnLimpiar').addEventListener('click', () => {
  document.getElementById('filtroSede').value     = '';
  document.getElementById('filtroCod').value      = '';
  document.getElementById('filtroProducto').value = '';
  document.getElementById('filtroTurno').value    = '';
  document.getElementById('filtroConteo').value   = '';
  State.filteredRows = [...State.rawRows];
  renderTabla(State.filteredRows);
  setStatus(`${State.rawRows.length} filas cargadas`, 'ok');
});

document.getElementById('mesSelect').addEventListener('change', function() {
  State.mes = parseInt(this.value);
  if (State.rawRows.length) renderTabla(State.filteredRows);
});
document.getElementById('anioSelect').addEventListener('change', function() {
  State.anio = parseInt(this.value);
  if (State.rawRows.length) renderTabla(State.filteredRows);
});

// Exportar CSV
document.getElementById('btnExport').addEventListener('click', exportarCSV);

// ── Carga de Datos ─────────────────────────────────────
async function cargarDatos(urlOriginal) {
  mostrarLoader(true);
  setLoadingMsg('Conectando con Google Sheets...');
  setStatus('Cargando...', 'info');

  try {
    setLoadingMsg('Descargando datos...');
    const texto = await fetchConProxy(urlOriginal);

    setLoadingMsg('Procesando filas...');
    const rows = csvToArray(texto);

    if (rows.length < 2) throw new Error('La hoja parece vacía o sin datos válidos.');

    // Guardar en caché local
    try {
      localStorage.setItem('kardex_cache', JSON.stringify({ url: urlOriginal, data: rows, ts: Date.now() }));
    } catch { /* localStorage lleno, ignorar */ }

    procesarDatos(rows);
    mostrarLoader(false);
    document.getElementById('tablaContainer').classList.remove('hidden');
    document.getElementById('emptyState').classList.add('hidden');
    document.getElementById('btnRecargar').style.display = 'inline-block';
    document.getElementById('btnExport').classList.remove('hidden');

    const ahora = new Date().toLocaleString('es-PE');
    document.getElementById('ultimaActualizacion').textContent = `Actualizado: ${ahora}`;
    setStatus(`${State.rawRows.length} filas cargadas`, 'ok');
    toast(`${State.rawRows.length} filas cargadas correctamente`, 'ok');

  } catch (e) {
    mostrarLoader(false);
    setStatus('Error: ' + e.message, 'error');
    toast('Error al cargar: ' + e.message, 'error', 6000);

    // Intentar cargar desde caché
    try {
      const cached = JSON.parse(localStorage.getItem('kardex_cache') || 'null');
      if (cached && cached.data && cached.url === urlOriginal) {
        const minAtras = Math.round((Date.now() - cached.ts) / 60000);
        procesarDatos(cached.data);
        mostrarLoader(false);
        document.getElementById('tablaContainer').classList.remove('hidden');
        document.getElementById('emptyState').classList.add('hidden');
        document.getElementById('btnExport').classList.remove('hidden');
        toast(`Mostrando datos en caché (hace ${minAtras} min)`, 'info', 5000);
        setStatus(`Caché: ${State.rawRows.length} filas (hace ${minAtras} min)`, 'info');
        return;
      }
    } catch { /* sin caché */ }

    document.getElementById('emptyState').classList.remove('hidden');
  }
}

function mostrarLoader(visible) {
  document.getElementById('loadingSpinner').classList.toggle('hidden', !visible);
  document.getElementById('tablaContainer').classList.toggle('hidden', visible);
}

// ── Procesamiento de Datos ─────────────────────────────
function procesarDatos(rows) {
  // Detectar fila de encabezados
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const row = rows[i].map(c => c.toUpperCase());
    if (row.some(c => ['COD', 'PRODUCTO', 'PRODUCT', 'SEDE', 'TURNO'].includes(c))) {
      headerRowIdx = i;
      break;
    }
  }

  const headerRow = rows[headerRowIdx].map(c => c.trim());
  State.headers = headerRow;

  const idx = {
    sede:     buscarCol(headerRow, ['SEDE']),
    cod:      buscarCol(headerRow, ['COD', 'CODE', 'CÓDIGO']),
    producto: buscarCol(headerRow, ['PRODUCTO', 'PRODUCT', 'NOMBRE']),
    medida:   buscarCol(headerRow, ['MEDIDA', 'UNIDAD', 'UNIT']),
    saldo:    buscarCol(headerRow, ['SALDO']),
    turno:    buscarCol(headerRow, ['TURNO', 'SHIFT']),
    conteo:   buscarCol(headerRow, ['CONTEO', 'TIPO', 'MOVIMIENTO']),
    total:    buscarCol(headerRow, ['TOTAL']),
    stock:    buscarCol(headerRow, ['STOCK']),
  };

  const diasCols = [];
  headerRow.forEach((h, i) => {
    const n = parseInt(h);
    if (!isNaN(n) && n >= 1 && n <= 31) diasCols.push({ idx: i, dia: n });
  });

  State.rawRows = [];
  for (let i = headerRowIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every(c => !c)) continue;

    const obj = {
      rowIndex: i,
      sede:     get(row, idx.sede),
      cod:      get(row, idx.cod),
      producto: get(row, idx.producto),
      medida:   get(row, idx.medida),
      saldo:    get(row, idx.saldo),
      turno:    get(row, idx.turno),
      conteo:   get(row, idx.conteo),
      total:    get(row, idx.total),
      stock:    get(row, idx.stock),
      dias:     {},
      rawRow:   row,
    };

    diasCols.forEach(({ idx: ci, dia }) => {
      obj.dias[dia] = get(row, ci);
    });

    State.rawRows.push(obj);
  }

  State.filteredRows = [...State.rawRows];
  State.diasCols = diasCols;

  // Poblar filtro de sedes
  const sedes = [...new Set(State.rawRows.map(r => r.sede).filter(Boolean))];
  const selSede = document.getElementById('filtroSede');
  selSede.innerHTML = '<option value="">Todas</option>';
  sedes.forEach(s => {
    const opt = document.createElement('option');
    opt.value = s; opt.textContent = s;
    selSede.appendChild(opt);
  });

  renderTabla(State.filteredRows);
  actualizarCards();
  document.getElementById('summaryCards').style.display = 'flex';
}

function buscarCol(headers, posibles) {
  for (const p of posibles) {
    const i = headers.findIndex(h => h.toUpperCase().trim() === p || h.toUpperCase().includes(p));
    if (i !== -1) return i;
  }
  return -1;
}
function get(row, idx) {
  if (idx < 0 || idx >= row.length) return '';
  return (row[idx] || '').trim();
}

// ── Filtros ────────────────────────────────────────────
function aplicarFiltros() {
  const sede    = document.getElementById('filtroSede').value.toLowerCase();
  const cod     = document.getElementById('filtroCod').value.toLowerCase().trim();
  const prod    = document.getElementById('filtroProducto').value.toLowerCase().trim();
  const turno   = document.getElementById('filtroTurno').value.toLowerCase();
  const conteo  = document.getElementById('filtroConteo').value.toLowerCase();

  State.filteredRows = State.rawRows.filter(r => {
    const okSede   = !sede   || (r.sede    || '').toLowerCase() === sede;
    const okCod    = !cod    || (r.cod     || '').toLowerCase().includes(cod);
    const okProd   = !prod   || (r.producto|| '').toLowerCase().includes(prod);
    const okTurno  = !turno  || (r.turno   || '').toLowerCase().includes(turno);
    const okConteo = !conteo || (r.conteo  || '').toLowerCase().includes(conteo);
    return okSede && okCod && okProd && okTurno && okConteo;
  });

  renderTabla(State.filteredRows);
  setStatus(`${State.filteredRows.length} de ${State.rawRows.length} filas`, 'ok');
}

// ── Renderizado de Tabla ───────────────────────────────
function renderTabla(rows) {
  const head = document.getElementById('tablaHead');
  const body = document.getElementById('tablaBody');
  head.innerHTML = '';
  body.innerHTML = '';

  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="99" style="padding:40px;text-align:center;color:#aaa;">Sin resultados para los filtros aplicados</td></tr>';
    return;
  }

  const diasDisp = State.diasCols.filter(d => d.dia >= 1 && d.dia <= diasEnMes(State.mes, State.anio));

  // ─ Calcular valor máximo para highlight ─
  let maxVal = 0;
  rows.forEach(r => {
    diasDisp.forEach(({ dia }) => {
      const v = parseFloat(r.dias[dia]) || 0;
      if (v > maxVal) maxVal = v;
    });
  });
  const umbralHigh = maxVal > 0 ? maxVal * 0.6 : Infinity;

  // ─ Encabezado fila 1 ─
  const trH1 = document.createElement('tr');
  ['SEDE','COD','PRODUCTO','MEDIDA','SALDO','TURNO','CONTEO',
   ...diasDisp.map(d => d.dia),
   'TOTAL','STOCK'
  ].forEach((h, i) => {
    const th = document.createElement('th');
    th.textContent = h;
    if (i === diasDisp.length + 7) th.style.background = '#1565C0';
    if (i === diasDisp.length + 8) th.style.background = '#B71C1C';
    trH1.appendChild(th);
  });
  head.appendChild(trH1);

  // ─ Cuerpo con rowspan en SEDE, COD y PRODUCTO ─
  // Calcular rowspans
  const rowspanMap = {}; // key "sede|cod" → {sedeSpan, prodSpan, startRow}
  let i = 0;
  while (i < rows.length) {
    const r = rows[i];
    const key = `${r.sede}|${r.cod}|${r.producto}`;
    let span = 1;
    while (i + span < rows.length) {
      const nr = rows[i + span];
      if (nr.sede === r.sede && nr.cod === r.cod && nr.producto === r.producto) span++;
      else break;
    }
    rowspanMap[i] = span;
    i += span;
  }

  rows.forEach((row, ri) => {
    const tr = document.createElement('tr');
    const turno  = (row.turno  || '').toLowerCase();
    const conteo = (row.conteo || '').toLowerCase();
    const esMañana  = turno.includes('ma');
    const esTarde   = turno.includes('tarde');
    const esIngreso = conteo.includes('ingreso');
    const esSalida  = conteo.includes('salida');
    const esSaldo   = (row.saldo || '').toUpperCase() === 'SALDO' && !row.turno;

    if (esSaldo)          tr.className = 'fila-saldo';
    else if (esIngreso)   tr.className = esMañana ? 'fila-ingreso-manana' : 'fila-ingreso-tarde';
    else if (esSalida)    tr.className = esMañana ? 'fila-salida-manana'  : 'fila-salida-tarde';

    // SEDE — con rowspan
    if (rowspanMap[ri] !== undefined) {
      const tdSede = document.createElement('td');
      tdSede.textContent = row.sede || '';
      tdSede.className = 'td-sede';
      tdSede.rowSpan = rowspanMap[ri];
      tr.appendChild(tdSede);
    }

    // COD — con rowspan
    if (rowspanMap[ri] !== undefined) {
      tdTxtRS(tr, row.cod, 'td-cod', rowspanMap[ri]);
      tdTxtRS(tr, row.producto, 'td-producto', rowspanMap[ri]);
    }

    // MEDIDA, SALDO
    tdTxt(tr, row.medida);
    tdTxt(tr, row.saldo);

    // TURNO
    const tdTurno = document.createElement('td');
    tdTurno.textContent = row.turno || '';
    tdTurno.className = esTarde ? 'td-turno-tarde' : 'td-turno-manana';
    tr.appendChild(tdTurno);

    // CONTEO
    const tdConteo = document.createElement('td');
    tdConteo.textContent = row.conteo || '';
    tdConteo.className = esIngreso ? 'td-conteo-ingreso' : esSalida ? 'td-conteo-salida' : '';
    tr.appendChild(tdConteo);

    // Días
    diasDisp.forEach(({ dia }) => {
      const val = row.dias[dia] || '';
      const td = document.createElement('td');
      td.textContent = val;
      const numVal = parseFloat(val) || 0;
      if (!val || val === '0') {
        td.className = 'td-cero';
      } else {
        td.className = 'td-num';
        if (numVal >= umbralHigh) td.className += ' td-high';
      }
      tr.appendChild(td);
    });

    // TOTAL
    const tdTotal = document.createElement('td');
    tdTotal.textContent = row.total || '';
    tdTotal.className = 'td-total';
    tr.appendChild(tdTotal);

    // STOCK
    const tdStock = document.createElement('td');
    tdStock.textContent = row.stock || '';
    tdStock.className = 'td-stock';
    tr.appendChild(tdStock);

    body.appendChild(tr);
  });
}

function tdTxt(tr, text, cls = '') {
  const td = document.createElement('td');
  td.textContent = text || '';
  if (cls) td.className = cls;
  tr.appendChild(td);
}

function tdTxtRS(tr, text, cls, rowSpan) {
  const td = document.createElement('td');
  td.textContent = text || '';
  if (cls) td.className = cls;
  if (rowSpan > 1) td.rowSpan = rowSpan;
  tr.appendChild(td);
}

function diasEnMes(mes, anio) {
  return new Date(anio, mes, 0).getDate();
}

// ── Cards Resumen ──────────────────────────────────────
function actualizarCards() {
  const rows = State.rawRows;
  const productos = new Set(rows.map(r => r.cod).filter(Boolean));
  let ingresos = 0, salidas = 0;

  rows.forEach(r => {
    const conteo = (r.conteo || '').toLowerCase();
    const total  = parseFloat(r.total) || 0;
    if (conteo.includes('ingreso')) ingresos += total;
    if (conteo.includes('salida'))  salidas  += total;
  });

  // Stock: último valor por producto
  const stockPorProd = {};
  rows.forEach(r => {
    if (r.cod && r.stock) stockPorProd[r.cod] = parseFloat(r.stock) || 0;
  });
  const stock = Object.values(stockPorProd).reduce((a, b) => a + b, 0);

  document.getElementById('cardProductos').textContent = productos.size;
  document.getElementById('cardIngresos').textContent  = ingresos.toLocaleString('es-PE');
  document.getElementById('cardSalidas').textContent   = salidas.toLocaleString('es-PE');
  document.getElementById('cardStock').textContent     = stock.toLocaleString('es-PE');
}

// ── Exportar CSV ───────────────────────────────────────
function exportarCSV() {
  const rows = State.filteredRows;
  if (!rows.length) { toast('No hay datos para exportar', 'error'); return; }

  const diasDisp = State.diasCols.filter(d => d.dia >= 1 && d.dia <= diasEnMes(State.mes, State.anio));
  const cabecera = ['SEDE','COD','PRODUCTO','MEDIDA','SALDO','TURNO','CONTEO',
                    ...diasDisp.map(d => d.dia), 'TOTAL','STOCK'];

  const lineas = [cabecera.join(',')];
  rows.forEach(r => {
    const fila = [
      r.sede, r.cod, r.producto, r.medida, r.saldo, r.turno, r.conteo,
      ...diasDisp.map(({ dia }) => r.dias[dia] || '0'),
      r.total, r.stock
    ].map(v => `"${String(v||'').replace(/"/g,'""')}"`);
    lineas.push(fila.join(','));
  });

  const blob = new Blob(['\uFEFF' + lineas.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url;
  a.download = `kardex_${State.mes}_${State.anio}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  toast(`CSV exportado: ${rows.length} filas`, 'ok');
}

// ── Caché y arranque ───────────────────────────────────
async function init() {
  initAnio();
  initDarkMode();
  document.getElementById('mesSelect').value = State.mes;

  if (State.sheetURL) {
    setStatus('Reconectando...', 'info');

    // Mostrar caché inmediatamente mientras carga
    try {
      const cached = JSON.parse(localStorage.getItem('kardex_cache') || 'null');
      if (cached && cached.data && cached.url === State.sheetURL) {
        procesarDatos(cached.data);
        document.getElementById('tablaContainer').classList.remove('hidden');
        document.getElementById('emptyState').classList.add('hidden');
        document.getElementById('btnExport').classList.remove('hidden');
        document.getElementById('btnRecargar').style.display = 'inline-block';
        const minAtras = Math.round((Date.now() - cached.ts) / 60000);
        setStatus(`Caché cargada (hace ${minAtras} min), actualizando...`, 'info');
      }
    } catch { /* sin caché */ }

    await cargarDatos(State.sheetURL);
  }
}

init();