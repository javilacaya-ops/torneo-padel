(function () {
  'use strict';

  const Scheduler = window.PadelScheduler;
  const Scoring = window.PadelScoring;
  const Ranking = window.PadelRanking;
  const Draw = window.PadelDraw;
  const Store = window.PadelStore;
  const Query = window.PadelQuery;
  const QR = window.PadelQR;
  const Share = window.PadelShare;
  const Print = window.PadelPrint;

  let app = null;
  let prefs = Store.loadPrefs();
  let showArchived = false;
  let roundFilter = 'all'; // 'all' | 'current' | 'pending' | 'done'
  let playerFilter = '';   // '' | playerId string
  let queryCompetitorId = '';
  let querySearchText = '';
  let querySection = 'all'; // 'all' | 'pending' | 'done'
  let tvModeOpen = false;
  let readOnlyMode = false;
  let viewerTournament = null;
  let viewerSharedAt = null;
  let viewerLiveSource = null; // { endpointUrl, roomId } | null
  let viewerPollTimer = null;
  let liveAutoPushTimer = null;
  let saveDebounceTimer = null;
  let nameDebounceTimer = null;

  // Timer state
  let timerSeconds = 20 * 60;
  let timerRunning = false;
  let timerInterval = null;

  /* ============ Utilidades DOM, Toast y Modales ============ */
  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function showToast(msg, type) {
    const box = document.getElementById('toastContainer');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (type || 'info');
    el.innerHTML = '<span>' + escapeHtml(msg) + '</span>';
    box.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  function scheduleLiveAutoPush() {
    if (readOnlyMode) return;
    const t = activeTournament();
    if (!t || !t.liveSyncEnabled || !prefs.liveSyncUrl) return;
    clearTimeout(liveAutoPushTimer);
    liveAutoPushTimer = setTimeout(() => {
      Share.pushLiveSnapshot(prefs.liveSyncUrl, t.id, t).catch(() => {});
    }, 900);
  }

  function persistApp() {
    if (readOnlyMode) return;
    const res = Store.saveApp(app);
    if (!res.ok) showToast(res.msg, 'err');
    scheduleLiveAutoPush();
  }

  function scheduleSave() {
    clearTimeout(saveDebounceTimer);
    saveDebounceTimer = setTimeout(persistApp, 150);
  }

  function openModal(html, onReady) {
    const bd = document.getElementById('modalBackdrop');
    const box = document.getElementById('modalBox');
    box.innerHTML = html;
    bd.classList.remove('hidden');
    if (onReady) onReady(box, closeModal);
  }

  function closeModal() {
    document.getElementById('modalBackdrop').classList.add('hidden');
    document.getElementById('modalBox').innerHTML = '';
  }

  function confirmDialog(title, message, confirmLabel, danger) {
    return new Promise((resolve) => {
      openModal(
        '<h3>' + escapeHtml(title) + '</h3>' +
        '<div class="note" style="font-size:13px;color:var(--text);">' + escapeHtml(message) + '</div>' +
        '<div class="modal-actions">' +
          '<button type="button" class="secondary" id="mCancel">Cancelar</button>' +
          '<button type="button" class="' + (danger ? 'danger' : '') + '" id="mOk">' + escapeHtml(confirmLabel || 'Confirmar') + '</button>' +
        '</div>',
        (box, close) => {
          box.querySelector('#mCancel').addEventListener('click', () => { close(); resolve(false); });
          box.querySelector('#mOk').addEventListener('click', () => { close(); resolve(true); });
        }
      );
    });
  }

  function promptDialog(title, defaultValue, placeholder) {
    return new Promise((resolve) => {
      openModal(
        '<h3>' + escapeHtml(title) + '</h3>' +
        '<input type="text" id="mInput" value="' + escapeHtml(defaultValue || '') + '" placeholder="' + escapeHtml(placeholder || '') + '">' +
        '<div class="modal-actions">' +
          '<button type="button" class="secondary" id="mCancel">Cancelar</button>' +
          '<button type="button" id="mOk">Guardar</button>' +
        '</div>',
        (box, close) => {
          const inp = box.querySelector('#mInput');
          setTimeout(() => { inp.focus(); inp.select(); }, 30);
          inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { close(); resolve(inp.value); }
          });
          box.querySelector('#mCancel').addEventListener('click', () => { close(); resolve(null); });
          box.querySelector('#mOk').addEventListener('click', () => { close(); resolve(inp.value); });
        }
      );
    });
  }

  document.getElementById('modalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modalBackdrop') closeModal();
  });

  /* ============ Tema y Modo TV ============ */
  function applyTheme() {
    const dark = prefs.theme === 'dark';
    document.body.classList.toggle('theme-dark', dark);
    const btn = document.getElementById('btnThemeToggle');
    if (btn) btn.textContent = dark ? '☀️' : '🌙';
  }

  document.getElementById('btnThemeToggle').addEventListener('click', () => {
    prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark';
    Store.savePrefs(prefs);
    applyTheme();
  });

  function renderTvOverlay() {
    const ov = document.getElementById('tvOverlay');
    if (!tvModeOpen) { ov.classList.add('hidden'); return; }
    const t = activeTournament();
    if (!t) {
      tvModeOpen = false;
      ov.classList.add('hidden');
      showToast('Crea o selecciona un torneo primero.', 'err');
      return;
    }
    ov.classList.remove('hidden');

    let leftHtml = '';
    let rightHtml = '';

    if (t.mode === 'draw') {
      const res = Draw.resolveDraw(t);
      const { rows } = Draw.drawStats(t);
      const nm = (id) => id === null ? 'Por definir' : (id === 0 ? 'BYE' : escapeHtml(Ranking.playerName(t, id)));
      leftHtml = '<h2>Partidos del Cuadro</h2>';
      let shown = 0;
      res.rounds.forEach((round, r) => {
        const activeMatches = round.filter((m) => m.a > 0 && m.b > 0);
        if (!activeMatches.length) return;
        leftHtml += '<div style="color:#94A3B8;font-size:13px;font-weight:700;margin:10px 0 6px;">' + Draw.drawRoundName(round.length) + '</div>';
        round.forEach((m, mi) => {
          if (!(m.a > 0 && m.b > 0)) return;
          const sc = t.scores[r + '-' + mi];
          const scoreStr = m.res && m.res.complete ? Scoring.formatScoreText('draw', sc, m.res, t.drawFormat) : 'En juego / Pend.';
          leftHtml +=
            '<div class="tv-match">' +
              '<div class="tv-teams"><span>' + nm(m.a) + ' <span style="color:#94A3B8;font-weight:400;">vs</span> ' + nm(m.b) + '</span>' +
              '<span class="tv-score-pill">' + escapeHtml(scoreStr) + '</span></div>' +
            '</div>';
          shown++;
        });
      });
      if (!shown) leftHtml += '<div style="color:#94A3B8;">Sin partidos activos aún.</div>';

      rightHtml = '<h2>Clasificación Draw</h2><table class="tv-table"><thead><tr><th>#</th><th>Pareja</th><th>Fase</th><th class="num">PJ</th><th class="num">PF-PC</th></tr></thead><tbody>' +
        rows.map((r, i) => '<tr><td><b>' + (i + 1) + '</b></td><td><b>' + escapeHtml(r.name) + '</b></td><td>' + escapeHtml(r.label) + '</td><td class="num">' + r.pj + '</td><td class="num">' + r.pf + '-' + r.pc + '</td></tr>').join('') +
        '</tbody></table>';
    } else {
      const curIdx = findCurrentRoundIndex(t);
      const round = t.physRounds[curIdx] || [];
      const clock = t.startTime ? (' · ' + Scoring.addMinutesToTime(t.startTime, curIdx * (t.roundMinutes || 25))) : '';
      leftHtml = '<h2>Ronda ' + (curIdx + 1) + ' de ' + t.physRounds.length + clock + '</h2>';
      round.forEach((m, ci) => {
        if (!m) return;
        const sc = t.scores[curIdx + '-' + ci];
        const res = Scoring.computeMatchResult(t.mode, sc, Scoring.gamesOf(t), t.setFormat);
        const scoreStr = res.complete ? Scoring.formatScoreText(t.mode, sc, res) : 'EN JUEGO';
        const pA = escapeHtml(Ranking.playerName(t, m.a[0])) + ' / ' + escapeHtml(Ranking.playerName(t, m.a[1]));
        const pB = escapeHtml(Ranking.playerName(t, m.b[0])) + ' / ' + escapeHtml(Ranking.playerName(t, m.b[1]));
        leftHtml +=
          '<div class="tv-match">' +
            '<div class="tv-court">' + escapeHtml(Store.courtLabel(t, ci)) + ((t.groups || 1) > 1 ? (' · ' + groupBadgeText(m)) : '') + '</div>' +
            '<div class="tv-teams"><span>' + pA + ' <span style="color:#94A3B8;font-weight:400;">vs</span> ' + pB + '</span>' +
            '<span class="tv-score-pill">' + escapeHtml(scoreStr) + '</span></div>' +
          '</div>';
      });
      if (t.physRounds[curIdx + 1]) {
        const nextClock = t.startTime ? (' · ' + Scoring.addMinutesToTime(t.startTime, (curIdx + 1) * (t.roundMinutes || 25))) : '';
        leftHtml += '<h2 style="margin-top:16px;font-size:15px;color:#94A3B8;">Siguiente: Ronda ' + (curIdx + 2) + nextClock + '</h2>';
        t.physRounds[curIdx + 1].forEach((m, ci) => {
          if (!m) return;
          const pA = escapeHtml(Ranking.playerName(t, m.a[0])) + ' / ' + escapeHtml(Ranking.playerName(t, m.a[1]));
          const pB = escapeHtml(Ranking.playerName(t, m.b[0])) + ' / ' + escapeHtml(Ranking.playerName(t, m.b[1]));
          leftHtml += '<div style="font-size:13px;padding:4px 0;color:#CBD5E1;border-bottom:1px dashed #2B3954;"><b>' + escapeHtml(Store.courtLabel(t, ci)) + ':</b> ' + pA + ' vs ' + pB + '</div>';
        });
      }

      const rows = Ranking.computeRanking(t);
      rightHtml = '<h2>Ranking en vivo</h2><table class="tv-table"><thead><tr><th>#</th><th>' + (t.inscription === 'pairs' ? 'Pareja' : 'Jugador') + '</th><th class="num">PJ</th><th class="num">PG</th><th class="num">GF</th><th class="num">Dif</th><th class="num">' + (t.mode === 'regular' ? 'Pts' : 'GF/GC') + '</th></tr></thead><tbody>' +
        rows.slice(0, 16).map((r, i) =>
          '<tr><td><b>' + (i + 1) + '</b></td><td><b>' + escapeHtml(r.name) + '</b></td><td class="num">' + r.pj + '</td><td class="num">' + r.pg + '</td><td class="num">' + r.gf + '</td><td class="num">' + (r.diff > 0 ? '+' : '') + r.diff + '</td><td class="num"><b>' + (t.mode === 'regular' ? r.pts : Ranking.formatRatio(r.ratio)) + '</b></td></tr>'
        ).join('') + '</tbody></table>';
    }

    const prog = computeProgress(t);
    ov.innerHTML =
      '<div class="tv-header">' +
        '<div><h1>🎾 ' + escapeHtml(t.name) + '</h1><div class="tv-meta">' + modeLabel(t, true) + ' · ' + prog.done + '/' + prog.total + ' partidos completados (' + prog.pct + '%)</div></div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
          (!readOnlyMode ? '<button type="button" class="secondary" id="btnTvQr">📱 QR en vivo</button>' : '') +
          '<button type="button" class="accent" id="btnCloseTv">✕ Salir de Modo TV</button>' +
        '</div>' +
      '</div>' +
      '<div class="tv-grid">' +
        '<div class="tv-panel">' + leftHtml + '</div>' +
        '<div class="tv-panel">' + rightHtml + '</div>' +
      '</div>';

    const tvQrBtn = ov.querySelector('#btnTvQr');
    if (tvQrBtn) {
      tvQrBtn.addEventListener('click', () => openShareLiveModal());
    }
    ov.querySelector('#btnCloseTv').addEventListener('click', () => {
      tvModeOpen = false;
      ov.classList.add('hidden');
    });
  }

  document.getElementById('btnTvMode').addEventListener('click', () => {
    tvModeOpen = !tvModeOpen;
    renderTvOverlay();
  });

  /* ============ Temporizador de ronda ============ */
  function beepTimer() {
    try {
      if (navigator.vibrate) navigator.vibrate([300, 120, 300, 120, 500]);
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      [0, 0.25, 0.5].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 880;
        gain.gain.value = 0.2;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + offset);
        osc.stop(ctx.currentTime + offset + 0.18);
      });
    } catch (e) {}
  }

  function renderTimer() {
    const el = document.getElementById('timerDisplay');
    const btn = document.getElementById('btnTimerToggle');
    if (!el || !btn) return;
    const mins = Math.floor(timerSeconds / 60);
    const secs = timerSeconds % 60;
    el.textContent = String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0');
    el.classList.toggle('warn', timerSeconds <= 60 && timerSeconds > 0);
    btn.textContent = timerRunning ? '⏸ Pausar' : '▶ Iniciar';
  }

  function resetTimerToTournament() {
    stopTimer();
    const t = activeTournament();
    const mins = (t && t.roundMinutes) ? Number(t.roundMinutes) : 20;
    timerSeconds = mins * 60;
    renderTimer();
  }

  function stopTimer() {
    timerRunning = false;
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
  }

  document.getElementById('btnTimerToggle').addEventListener('click', () => {
    if (timerRunning) {
      stopTimer();
      renderTimer();
      return;
    }
    if (timerSeconds <= 0) resetTimerToTournament();
    timerRunning = true;
    renderTimer();
    timerInterval = setInterval(() => {
      if (timerSeconds > 0) {
        timerSeconds--;
        renderTimer();
        if (timerSeconds === 0) {
          stopTimer();
          renderTimer();
          beepTimer();
          showToast('⏰ ¡Tiempo de ronda finalizado!', 'info');
        }
      }
    }, 1000);
  });

  document.getElementById('btnTimerReset').addEventListener('click', resetTimerToTournament);
  document.getElementById('btnTimerPlus').addEventListener('click', () => { timerSeconds += 60; renderTimer(); });
  document.getElementById('btnTimerMinus').addEventListener('click', () => { timerSeconds = Math.max(0, timerSeconds - 60); renderTimer(); });

  /* ============ Estado activo y helpers ============ */
  function activeTournament() {
    if (readOnlyMode) return viewerTournament;
    if (!app || !app.activeId) return null;
    return app.tournaments[app.activeId] || null;
  }

  function activateTab(tabName) {
    const allowed = readOnlyMode ? ['calendario', 'consulta', 'ranking'] : ['config', 'calendario', 'consulta', 'ranking', 'sync'];
    const target = allowed.includes(tabName) ? tabName : allowed[0];
    document.querySelectorAll('.tab').forEach((x) => {
      x.classList.toggle('active', x.dataset.tab === target);
    });
    ['config', 'calendario', 'consulta', 'ranking', 'sync'].forEach((id) => {
      const el = document.getElementById('tab-' + id);
      if (el) el.classList.toggle('hidden', id !== target);
    });
  }

  function formatSharedTimestamp(ts) {
    if (!ts) return '';
    try {
      const d = new Date(ts);
      return 'Actualizado: ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' · ' + d.toLocaleDateString();
    } catch (e) {
      return '';
    }
  }

  function applyReadOnlyUi() {
    document.body.classList.toggle('read-only-mode', readOnlyMode);
    document.getElementById('viewerBanner').classList.toggle('hidden', !readOnlyMode);
    document.getElementById('tselWrap').classList.toggle('hidden', readOnlyMode);
    document.getElementById('timerCard').classList.toggle('hidden', readOnlyMode);
    document.getElementById('btnShareLive').classList.toggle('hidden', readOnlyMode);
    document.getElementById('btnLiveFromCal').classList.toggle('hidden', readOnlyMode);
    document.getElementById('btnLiveFromRank').classList.toggle('hidden', readOnlyMode);

    document.querySelectorAll('.tab').forEach((tab) => {
      const hideTab = readOnlyMode && (tab.dataset.tab === 'config' || tab.dataset.tab === 'sync');
      tab.classList.toggle('hidden', hideTab);
    });

    if (readOnlyMode && viewerTournament) {
      const badge = document.getElementById('viewerModeBadge');
      const isLive = !!viewerLiveSource;
      badge.textContent = isLive ? '📡 EN VIVO · SOLO LECTURA' : '👁️ SOLO LECTURA';
      badge.classList.toggle('live', isLive);
      document.getElementById('viewerTournamentTitle').textContent = viewerTournament.name;
      document.getElementById('viewerUpdatedLabel').textContent = formatSharedTimestamp(viewerSharedAt);
      document.getElementById('viewerSubtitle').textContent = isLive
        ? 'Se actualiza automáticamente cada 15 segundos. No requiere permisos de edición.'
        : 'Vista pública del calendario, consulta por jugador/pareja y ranking (sin permisos de modificación).';
      document.getElementById('btnViewerRefresh').classList.toggle('hidden', !isLive);
      const activeTabEl = document.querySelector('.tab.active');
      if (!activeTabEl || activeTabEl.dataset.tab === 'config' || activeTabEl.dataset.tab === 'sync') {
        activateTab('calendario');
      }
    }
  }

  function stopViewerPolling() {
    if (viewerPollTimer) {
      clearInterval(viewerPollTimer);
      viewerPollTimer = null;
    }
  }

  async function refreshLiveViewer(silent) {
    if (!viewerLiveSource) return;
    try {
      const data = await Share.fetchLiveSnapshot(viewerLiveSource.endpointUrl, viewerLiveSource.roomId);
      if (!Share.isValidTournament(data.tournament)) return;
      viewerTournament = data.tournament;
      viewerSharedAt = data.sharedAt || Date.now();
      applyReadOnlyUi();
      renderAll();
      if (!silent) showToast('Datos en vivo actualizados.', 'ok');
    } catch (err) {
      if (!silent) showToast(err.message || 'No se pudo actualizar la vista en vivo.', 'err');
    }
  }

  function enterViewerMode(tournament, sharedAt, liveSource) {
    stopViewerPolling();
    stopTimer();
    readOnlyMode = true;
    viewerTournament = tournament;
    viewerSharedAt = sharedAt || Date.now();
    viewerLiveSource = liveSource || null;
    roundFilter = 'all';
    playerFilter = '';
    queryCompetitorId = '';
    querySearchText = '';
    querySection = 'all';
    applyReadOnlyUi();
    activateTab('calendario');
    renderAll();

    if (viewerLiveSource) {
      viewerPollTimer = setInterval(() => { refreshLiveViewer(true); }, 15000);
    }
  }

  function exitViewerMode() {
    stopViewerPolling();
    readOnlyMode = false;
    viewerTournament = null;
    viewerSharedAt = null;
    viewerLiveSource = null;
    queryCompetitorId = '';
    querySearchText = '';
    try {
      if (location.hash && (location.hash.startsWith('#view=') || location.hash.startsWith('#live='))) {
        history.replaceState(null, '', location.pathname + location.search);
      }
    } catch (e) {}
    applyReadOnlyUi();
    activateTab(app && app.activeId ? 'calendario' : 'config');
    renderAll();
  }

  function groupBadgeText(m) {
    const L = (i) => String.fromCharCode(65 + i);
    return (m.cross !== undefined && m.cross !== null)
      ? ('Grupos ' + L(m.group || 0) + ' y ' + L(m.cross))
      : ('Grupo ' + L(m.group || 0));
  }

  function modeLabel(t, long) {
    if (t.mode === 'draw') {
      if (!long) return 'Draw';
      const fm = { simple: 'simple', oneSet: '1 set', short: 'short sets', regular: '2 sets + TB' }[t.drawFormat || 'simple'] || 'simple';
      return 'Draw · ' + fm;
    }
    if (t.mode === 'regular') {
      return long && t.setFormat
        ? ('Regular · ' + (t.setFormat === 'short' ? 'short set' : 'set a 6') + (t.inscription === 'pairs' ? ' · parejas' : ''))
        : 'Regular';
    }
    const g = Scoring.gamesOf(t);
    const unit = Scoring.isPointsTarget(g) ? ' pts' : ' games';
    const base = t.mode === 'mexicano' ? 'Mexicano' : 'Americano';
    return long ? (base + ' · ' + g + unit + (t.inscription === 'pairs' ? ' · parejas' : '')) : base;
  }

  function computeProgress(t) {
    if (!t) return { done: 0, total: 0, pct: 0 };
    if (t.mode === 'draw') {
      const res = Draw.resolveDraw(t);
      let total = 0, done = 0;
      res.rounds.forEach((round) => {
        round.forEach((m) => {
          if (m.a === 0 || m.b === 0) return;
          total++;
          if (m.winner && !m.auto) done++;
        });
      });
      if (res.thirdPlace) {
        total++;
        if (res.thirdPlace.winner) done++;
      }
      return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
    }
    let total = 0, done = 0;
    (t.physRounds || []).forEach((round, ri) => {
      round.forEach((m, ci) => {
        if (!m) return;
        total++;
        const sc = t.scores[ri + '-' + ci];
        const res = Scoring.computeMatchResult(t.mode, sc, Scoring.gamesOf(t), t.setFormat);
        if (res.complete) done++;
      });
    });
    return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
  }

  function findCurrentRoundIndex(t) {
    if (!t || !t.physRounds || t.physRounds.length === 0) return 0;
    for (let ri = 0; ri < t.physRounds.length; ri++) {
      const round = t.physRounds[ri];
      const hasPending = round.some((m, ci) => {
        if (!m) return false;
        const res = Scoring.computeMatchResult(t.mode, t.scores[ri + '-' + ci], Scoring.gamesOf(t), t.setFormat);
        return !res.complete;
      });
      if (hasPending) return ri;
    }
    return t.physRounds.length - 1;
  }

  function switchTournament(id) {
    if (readOnlyMode) return;
    if (app.tournaments[id]) {
      app.activeId = id;
      playerFilter = '';
      roundFilter = 'all';
      queryCompetitorId = '';
      querySearchText = '';
      persistApp();
      resetTimerToTournament();
      renderAll();
    }
  }

  /* ============ Render: Selector y Lista de Torneos ============ */
  function renderTournamentSelector() {
    const sel = document.getElementById('tournamentSelector');
    sel.innerHTML = '';
    const visibleIds = app.order.filter((id) => showArchived || !app.tournaments[id].archived || id === app.activeId);
    if (visibleIds.length === 0) {
      const opt = document.createElement('option');
      opt.textContent = 'No hay torneos activos — crea uno abajo';
      sel.appendChild(opt);
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    visibleIds.forEach((id) => {
      const t = app.tournaments[id];
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = (t.archived ? '[Archivado] ' : '') + t.name + ' (' + modeLabel(t) + ')';
      if (id === app.activeId) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  function renderTournamentList() {
    const box = document.getElementById('tournamentList');
    const countLbl = document.getElementById('tCountLabel');
    const archivedCount = app.order.filter((id) => app.tournaments[id].archived).length;
    countLbl.textContent = '(' + app.order.length + '/' + Store.MAX_TOURNAMENTS + (archivedCount ? ', ' + archivedCount + ' arch.' : '') + ')';

    const listIds = app.order.filter((id) => showArchived || !app.tournaments[id].archived);
    box.innerHTML = '';
    if (listIds.length === 0) {
      box.innerHTML = '<div class="note">' + (app.order.length === 0 ? 'Todavía no has creado ningún torneo.' : 'Todos tus torneos están archivados. Marca "Archivados" para verlos.') + '</div>';
      return;
    }

    listIds.forEach((id) => {
      const t = app.tournaments[id];
      const prog = computeProgress(t);
      const div = document.createElement('div');
      div.className = 'tlist-item' + (id === app.activeId ? ' active' : '') + (t.archived ? ' archived' : '');
      const meta = t.mode === 'draw'
        ? (t.draw.pairs + ' parejas · cuadro de ' + t.draw.size + ' · ' + prog.done + '/' + prog.total + ' jugados')
        : ((t.inscription === 'pairs' ? (t.pairsCount + ' parejas') : (t.N + ' jugadores')) + ' · ' + t.courts + ' cancha(s) · ' + t.physRounds.length + ' ronda(s) · ' + prog.pct + '%');
      div.innerHTML =
        '<div class="tname"><span>' + escapeHtml(t.name) + '</span>' +
        '<span class="badge ' + t.mode + '">' + escapeHtml(modeLabel(t, true)) + '</span>' +
        (t.archived ? '<span class="badge" style="background:var(--line);color:var(--muted);">Archivado</span>' : '') + '</div>' +
        '<div class="tmeta">' + meta + '</div>' +
        '<div class="tactions">' +
          (id !== app.activeId ? '<button type="button" class="secondary tsel-btn" data-id="' + id + '">Abrir</button>' : '') +
          '<button type="button" class="secondary tdup-btn" data-id="' + id + '">Duplicar</button>' +
          '<button type="button" class="secondary trename-btn" data-id="' + id + '">Renombrar</button>' +
          '<button type="button" class="secondary tarch-btn" data-id="' + id + '">' + (t.archived ? 'Restaurar' : 'Archivar') + '</button>' +
          '<button type="button" class="danger tdel-btn" data-id="' + id + '">Eliminar</button>' +
        '</div>';
      box.appendChild(div);
    });

    box.querySelectorAll('.tsel-btn').forEach((b) => b.addEventListener('click', () => switchTournament(b.dataset.id)));
    box.querySelectorAll('.tdup-btn').forEach((b) => b.addEventListener('click', () => {
      if (app.order.length >= Store.MAX_TOURNAMENTS) {
        showToast('Límite de ' + Store.MAX_TOURNAMENTS + ' torneos alcanzado.', 'err');
        return;
      }
      const copy = Store.duplicateTournament(app.tournaments[b.dataset.id]);
      app.tournaments[copy.id] = copy;
      app.order.push(copy.id);
      app.activeId = copy.id;
      persistApp();
      renderAll();
      showToast('Torneo duplicado con los mismos jugadores.', 'ok');
    }));
    box.querySelectorAll('.trename-btn').forEach((b) => b.addEventListener('click', async () => {
      const t = app.tournaments[b.dataset.id];
      const name = await promptDialog('Renombrar torneo', t.name, 'Nuevo nombre');
      if (name && name.trim()) {
        t.name = name.trim();
        persistApp();
        renderAll();
      }
    }));
    box.querySelectorAll('.tarch-btn').forEach((b) => b.addEventListener('click', () => {
      const t = app.tournaments[b.dataset.id];
      t.archived = !t.archived;
      persistApp();
      renderAll();
      showToast(t.archived ? 'Torneo archivado.' : 'Torneo restaurado.', 'info');
    }));
    box.querySelectorAll('.tdel-btn').forEach((b) => b.addEventListener('click', async () => {
      const t = app.tournaments[b.dataset.id];
      const ok = await confirmDialog('Eliminar torneo', '¿Eliminar "' + t.name + '" y todos sus resultados? Esta acción no se puede deshacer.', 'Eliminar', true);
      if (ok) {
        delete app.tournaments[b.dataset.id];
        app.order = app.order.filter((x) => x !== b.dataset.id);
        if (app.activeId === b.dataset.id) app.activeId = app.order[0] || null;
        persistApp();
        renderAll();
        showToast('Torneo eliminado.', 'info');
      }
    }));
  }

  /* ============ Formulario de creación ============ */
  let lastCountMode = null;
  let lastAutoMinKey = '';

  function populateCountOptions() {
    const mode = document.getElementById('newMode').value;
    const insc = document.getElementById('newInscription').value;
    const key = mode === 'draw' ? 'draw' : (insc === 'pairs' ? 'pairs' : 'ind');
    if (lastCountMode === key) return;
    lastCountMode = key;
    const sel = document.getElementById('newPlayerCount');
    const cfg = { draw: [3, 16, 8], pairs: [4, 20, 8], ind: [4, 30, 12] }[key];
    const unitTxt = key === 'ind' ? ' jugadores' : ' parejas';
    let html = '';
    for (let n = cfg[0]; n <= cfg[1]; n++) {
      html += '<option value="' + n + '"' + (n === cfg[2] ? ' selected' : '') + '>' + n + unitTxt + '</option>';
    }
    sel.innerHTML = html;
    document.getElementById('countLabel').textContent = key === 'draw'
      ? 'Parejas (cuadro hasta 16)'
      : (key === 'pairs' ? 'Parejas inscritas' : 'Jugadores inscritos');
  }

  function renderNewFormatSummary() {
    const mode = document.getElementById('newMode').value;
    const courts = Number(document.getElementById('newCourtCount').value);
    const isDraw = mode === 'draw';
    const isMex = mode === 'mexicano';
    const isReg = mode === 'regular';

    document.getElementById('inscWrap').classList.toggle('hidden', isDraw);
    document.getElementById('gamesWrap').classList.toggle('hidden', !(mode === 'americano' || isMex));
    document.getElementById('setWrap').classList.toggle('hidden', !isReg);
    document.getElementById('drawFormatWrap').classList.toggle('hidden', !isDraw);
    document.getElementById('groupsWrap').classList.toggle('hidden', isDraw || isMex);
    document.getElementById('criteriaWrap').classList.toggle('hidden', isDraw);

    populateCountOptions();

    const N = Number(document.getElementById('newPlayerCount').value);
    const games = Number(document.getElementById('newGames').value);
    const setFormat = document.getElementById('newSetFormat').value;
    const drawFormat = document.getElementById('newDrawFormat').value;
    const thirdPlace = document.getElementById('newThirdPlace').checked;
    const inscription = document.getElementById('newInscription').value;
    const pairMode = !isDraw && inscription === 'pairs';
    const groups = (!isDraw && !isMex) ? Number(document.getElementById('newGroups').value) : 1;

    // Auto-sugerir minutos realistas y criterio por defecto al cambiar de modalidad
    const autoKey = [mode, games, setFormat, drawFormat].join('|');
    if (autoKey !== lastAutoMinKey) {
      lastAutoMinKey = autoKey;
      document.getElementById('newRoundMinutes').value = Scoring.defaultRoundMinutes(mode, games, setFormat, drawFormat);
      document.getElementById('newRankingCriteria').value = isReg ? 'points' : 'gf';
    }

    const roundMins = Math.max(5, Number(document.getElementById('newRoundMinutes').value) || 20);
    const startTime = document.getElementById('newStartTime').value;
    const sumEl = document.getElementById('newFormatSummary');

    if (isDraw) {
      const S = Draw.drawSizeFor(N), byes = S - N;
      const tmp = Draw.makeDrawTournament('x', N, courts, { drawFormat, thirdPlace, roundMinutes: roundMins });
      const mins = Draw.drawMinutes(tmp, courts);
      const h = Math.floor(mins / 60), m = mins % 60;
      const endClock = startTime ? (' · fin aprox. ' + Scoring.addMinutesToTime(startTime, mins)) : '';
      sumEl.innerHTML =
        N + ' parejas &rarr; cuadro de ' + S + ' (' + Draw.drawRoundName(S / 2) + ') &middot; ' + tmp.totalMatches + ' partidos &middot; ' +
        byes + ' bye(s)<br>&asymp; ' + h + 'h' + (m ? ' ' + m + 'm' : '') + ' (' + roundMins + ' min/partido)' + endClock;
      return;
    }

    if (isMex) {
      const unitTxt = Scoring.isPointsTarget(games) ? (games + ' puntos') : (games + ' games');
      const totalUnits = pairMode ? N : N;
      const maxMatchesPerRound = Math.min(courts, Math.floor(totalUnits / (pairMode ? 2 : 4)));
      sumEl.innerHTML =
        '<b>Mexicano dinámico</b> (' + (pairMode ? (N + ' parejas') : (N + ' jugadores')) + ', ' + unitTxt + ') &rarr; ' +
        maxMatchesPerRound + ' partido(s) simultáneos por ronda.<br>Se crea con Ronda 1 y cada ronda siguiente se genera automáticamente según el ranking en vivo.';
      return;
    }

    if (groups > 1 && !Scheduler.groupsFeasible(N, groups, pairMode)) {
      sumEl.innerHTML = '<span style="color:var(--err);">' + escapeHtml(Scheduler.groupsError(N, groups, pairMode)) + '</span>';
      return;
    }

    const ensureOpponents = (mode === 'americano' && !pairMode);
    const sched = Scheduler.buildSchedule(N, courts, ensureOpponents, groups, pairMode);
    const rounds = sched.physRounds.length;
    const totalMin = rounds * roundMins;
    const h = Math.floor(totalMin / 60), m = totalMin % 60;
    const endClock = startTime ? (' · fin aprox. ' + Scoring.addMinutesToTime(startTime, totalMin)) : '';

    let html =
      (pairMode ? (N + ' parejas (' + (2 * N) + ' jugadores)') : (N + ' jugadores')) + ', ' + courts + ' cancha(s) &rarr; ' +
      sched.totalMatches + ' partidos &middot; ' + rounds + ' rondas &middot; &asymp; ' + h + 'h' + (m ? ' ' + m + 'm' : '') + endClock;
    if (groups > 1) {
      html += '<br>Grupos: ' + sched.groupSizes.map((s, i) => 'Grupo ' + String.fromCharCode(65 + i) + ' (' + (pairMode ? (s / 2) + ' par.' : s) + ')').join(', ');
    }
    if (sched.crossCount > 0) html += '<br>Incluye ' + sched.crossCount + ' partido(s) entre grupos para evitar repeticiones.';
    if (sched.fillerCount > 0) html += '<br>Incluye ' + sched.fillerCount + ' partido(s) de relleno (no suma a la pareja repetida por defecto).';
    if (sched.extraOpponentCount > 0) html += '<br>Incluye ' + sched.extraOpponentCount + ' partido(s) extra para cubrir todos los rivales.';
    sumEl.innerHTML = html;
  }

  /* ============ Render: Jugadores y Draw Setup ============ */
  function renderDrawSetup(t, grid) {
    const P = t.draw.pairs, S = t.draw.size;
    const locked = Draw.drawHasScores(t);
    const head = (txt) => {
      const h = document.createElement('div');
      h.style.cssText = 'grid-column:1 / -1;font-weight:700;font-size:12.5px;color:var(--text);margin-top:8px;';
      h.textContent = txt;
      return h;
    };
    grid.appendChild(head('Parejas participantes'));
    for (let i = 1; i <= P; i++) {
      const wrap = document.createElement('div');
      const label = document.createElement('span');
      label.className = 'pn';
      label.textContent = 'Pareja ' + i;
      const input = document.createElement('input');
      input.type = 'text';
      input.value = t.players[i];
      input.dataset.num = i;
      input.addEventListener('input', (e) => {
        t.players[e.target.dataset.num] = e.target.value || ('Pareja ' + e.target.dataset.num);
        scheduleNameRefresh(t);
      });
      wrap.appendChild(label);
      wrap.appendChild(input);
      grid.appendChild(wrap);
    }

    grid.appendChild(head('Sorteo del cuadro (' + Draw.drawRoundName(S / 2) + ')'));
    const msg = document.createElement('div');
    msg.className = 'note';
    msg.id = 'drawMsg';
    msg.style.gridColumn = '1 / -1';
    msg.textContent = locked
      ? 'Ya hay resultados cargados: para cambiar el sorteo primero borra los resultados del torneo.'
      : (S > P ? 'Elige BYE en una posición para que esa pareja pase directo.' : 'Elige qué pareja juega en cada llave.');
    grid.appendChild(msg);

    const bw = document.createElement('div');
    bw.style.cssText = 'grid-column:1 / -1;display:flex;gap:8px;flex-wrap:wrap;';
    const b1 = document.createElement('button');
    b1.type = 'button'; b1.className = 'secondary small'; b1.textContent = '🎲 Sorteo aleatorio'; b1.disabled = locked;
    const b2 = document.createElement('button');
    b2.type = 'button'; b2.className = 'secondary small'; b2.textContent = '📋 Por orden sembrado'; b2.disabled = locked;
    b1.addEventListener('click', () => { t.draw.slots = Draw.randomSlots(P, S); persistApp(); renderAll(); });
    b2.addEventListener('click', () => { t.draw.slots = Draw.defaultSlots(P, S); persistApp(); renderAll(); });
    bw.appendChild(b1); bw.appendChild(b2);
    grid.appendChild(bw);

    for (let m = 0; m < S / 2; m++) {
      const row = document.createElement('div');
      row.className = 'draw-slot';
      const lbl = document.createElement('span');
      lbl.textContent = 'P' + (m + 1);
      lbl.style.minWidth = '24px';
      row.appendChild(lbl);
      [2 * m, 2 * m + 1].forEach((pos, k) => {
        const sel = document.createElement('select');
        sel.className = 'slot-select';
        sel.dataset.pos = pos;
        sel.disabled = locked;
        sel.addEventListener('change', (e) => {
          const v = Number(e.target.value), i = Number(e.target.dataset.pos);
          const sl = t.draw.slots;
          const j = v === 0 ? sl.findIndex((x, q) => x === 0 && q !== i) : sl.indexOf(v);
          if (j >= 0 && j !== i) {
            const sw = sl.slice();
            [sw[i], sw[j]] = [sw[j], sw[i]];
            if (!Draw.slotsValid(sw)) {
              document.getElementById('drawMsg').textContent = 'No se puede: dos BYE quedarían enfrentados.';
              refreshSlotOptions(t);
              return;
            }
            t.draw.slots = sw;
          }
          persistApp();
          renderAll();
        });
        row.appendChild(sel);
        if (k === 0) { const vs = document.createElement('span'); vs.textContent = 'vs'; row.appendChild(vs); }
      });
      grid.appendChild(row);
    }
    refreshSlotOptions(t);
  }

  function refreshSlotOptions(t) {
    if (!t || t.mode !== 'draw') return;
    const P = t.draw.pairs, hasBye = t.draw.size > P;
    document.querySelectorAll('#playersGrid .slot-select').forEach((sel) => {
      const pos = Number(sel.dataset.pos);
      let html = '';
      if (hasBye) html += '<option value="0">BYE (pasa directo)</option>';
      for (let i = 1; i <= P; i++) html += '<option value="' + i + '">' + escapeHtml(Ranking.playerName(t, i)) + '</option>';
      sel.innerHTML = html;
      sel.value = String(t.draw.slots[pos]);
    });
  }

  function scheduleNameRefresh(t) {
    clearTimeout(nameDebounceTimer);
    nameDebounceTimer = setTimeout(() => {
      if (t.mode === 'draw') refreshSlotOptions(t);
      renderCalendario();
      renderRanking();
      renderPlayerFilterOptions(t);
      if (tvModeOpen) renderTvOverlay();
      persistApp();
    }, 180);
  }

  function openSubstituteModal(t, num) {
    const oldName = Ranking.playerName(t, num);
    openModal(
      '<h3>Sustituir jugador</h3>' +
      '<div class="note" style="margin-bottom:8px;">Reemplaza a <b>' + escapeHtml(oldName) + '</b> por lesión o retiro. Se guardará un registro de la sustitución en el torneo.</div>' +
      '<label class="field-lbl">Nombre del suplente</label>' +
      '<input type="text" id="subNewName" placeholder="Ej: Carlos (suplente)">' +
      '<label class="field-lbl">Motivo (opcional)</label>' +
      '<input type="text" id="subReason" placeholder="Ej: Lesión en ronda 3">' +
      '<div class="modal-actions">' +
        '<button type="button" class="secondary" id="mCancel">Cancelar</button>' +
        '<button type="button" id="mOk">Confirmar sustitución</button>' +
      '</div>',
      (box, close) => {
        const inp = box.querySelector('#subNewName');
        setTimeout(() => inp.focus(), 30);
        box.querySelector('#mCancel').addEventListener('click', close);
        box.querySelector('#mOk').addEventListener('click', () => {
          const nw = inp.value.trim();
          if (!nw) { showToast('Escribe el nombre del suplente.', 'err'); return; }
          const reason = box.querySelector('#subReason').value.trim();
          t.substitutions = t.substitutions || [];
          t.substitutions.push({
            num,
            from: oldName,
            to: nw,
            reason,
            at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          });
          t.players[num] = nw;
          persistApp();
          close();
          renderAll();
          showToast('Sustitución registrada: ' + oldName + ' → ' + nw, 'ok');
        });
      }
    );
  }

  function renderPlayersGrid() {
    const card = document.getElementById('activePlayersCard');
    const grid = document.getElementById('playersGrid');
    const subsBox = document.getElementById('subsLogBox');
    const t = activeTournament();
    if (!t) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');
    grid.innerHTML = '';

    if (t.mode === 'draw') {
      subsBox.classList.add('hidden');
      renderDrawSetup(t, grid);
      return;
    }

    const numGroups = t.groups || 1;
    function buildInput(i) {
      const wrap = document.createElement('div');
      const label = document.createElement('span');
      label.className = 'pn';
      label.textContent = t.inscription === 'pairs'
        ? ('Pareja ' + Math.ceil(i / 2) + ' · jug. ' + (i % 2 ? '1' : '2'))
        : ('Jugador ' + i);
      const row = document.createElement('div');
      row.className = 'player-input-row';
      const input = document.createElement('input');
      input.type = 'text';
      input.value = t.players[i];
      input.dataset.num = i;
      input.addEventListener('input', (e) => {
        t.players[e.target.dataset.num] = e.target.value || ('Jugador ' + e.target.dataset.num);
        scheduleNameRefresh(t);
      });
      const subBtn = document.createElement('button');
      subBtn.type = 'button';
      subBtn.className = 'secondary sub-btn';
      subBtn.title = 'Registrar sustitución por lesión/retiro';
      subBtn.textContent = '⇄';
      subBtn.addEventListener('click', () => openSubstituteModal(t, i));
      row.appendChild(input);
      row.appendChild(subBtn);
      wrap.appendChild(label);
      wrap.appendChild(row);
      return wrap;
    }

    if (numGroups <= 1) {
      for (let i = 1; i <= t.N; i++) grid.appendChild(buildInput(i));
    } else {
      for (let gi = 0; gi < numGroups; gi++) {
        const { start, end } = Ranking.groupPlayerRange(t, gi);
        const heading = document.createElement('div');
        heading.style.cssText = 'grid-column:1 / -1;font-weight:700;font-size:12.5px;color:var(--text);margin-top:8px;';
        heading.textContent = 'Grupo ' + String.fromCharCode(65 + gi) + ' (' +
          (t.inscription === 'pairs' ? (((end - start + 1) / 2) + ' parejas') : ((end - start + 1) + ' jugadores')) + ')';
        grid.appendChild(heading);
        for (let i = start; i <= end; i++) grid.appendChild(buildInput(i));
      }
    }

    if (t.substitutions && t.substitutions.length > 0) {
      subsBox.classList.remove('hidden');
      subsBox.innerHTML = '<b>Sustituciones registradas:</b><br>' +
        t.substitutions.map((s) => '• ' + escapeHtml(s.from) + ' &rarr; ' + escapeHtml(s.to) + (s.reason ? ' (' + escapeHtml(s.reason) + ')' : '') + ' [' + escapeHtml(s.at) + ']').join('<br>');
    } else {
      subsBox.classList.add('hidden');
    }
  }

  /* ============ Render: Métricas, Progreso y Filtros ============ */
  function renderMetricsAndProgress() {
    const t = activeTournament();
    const emptyEl = document.getElementById('calEmptyState');
    const contentEl = document.getElementById('calContent');
    if (!t) {
      emptyEl.classList.remove('hidden');
      contentEl.classList.add('hidden');
      return;
    }
    emptyEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    const prog = computeProgress(t);
    document.getElementById('progressLabel').textContent = 'Avance: ' + prog.done + ' de ' + prog.total + ' partidos';
    document.getElementById('progressPct').textContent = prog.pct + '%';
    document.getElementById('progressFill').style.width = prog.pct + '%';

    const box = document.getElementById('metricsBox');
    const banner = document.getElementById('fillerBanner');
    document.getElementById('roundFiltersWrap').classList.toggle('hidden', t.mode === 'draw');
    document.getElementById('drawViewBar').classList.toggle('hidden', t.mode !== 'draw');
    document.getElementById('mexicanoActionBox').classList.toggle('hidden', readOnlyMode || t.mode !== 'mexicano');

    if (t.mode === 'draw') {
      const mins = Draw.drawMinutes(t, t.courts);
      const hh = Math.floor(mins / 60), mm = mins % 60;
      const byes = t.draw.size - t.draw.pairs;
      box.innerHTML =
        '<div class="metric"><div class="lbl">Parejas</div><div class="val">' + t.draw.pairs + '</div></div>' +
        '<div class="metric"><div class="lbl">Partidos</div><div class="val">' + prog.total + '</div></div>' +
        '<div class="metric"><div class="lbl">Byes</div><div class="val">' + byes + '</div></div>' +
        '<div class="metric"><div class="lbl">Duración est.</div><div class="val">' + hh + 'h' + (mm ? (' ' + mm + 'm') : '') + '</div></div>';
      banner.classList.remove('hidden');
      banner.innerHTML = 'Draw desde ' + Draw.drawRoundName(t.draw.size / 2).toLowerCase() + ' (' + escapeHtml(modeLabel(t, true)) + ').' +
        (t.draw.thirdPlace ? ' Incluye partido por el 3er puesto.' : '');
      return;
    }

    const rounds = t.physRounds.length;
    const totalMin = rounds * (t.roundMinutes || 25);
    const h = Math.floor(totalMin / 60), m = totalMin % 60;
    box.innerHTML =
      '<div class="metric"><div class="lbl">Partidos</div><div class="val">' + t.totalMatches + '</div></div>' +
      '<div class="metric"><div class="lbl">Rondas (' + t.courts + 'c)</div><div class="val">' + rounds + '</div></div>' +
      '<div class="metric"><div class="lbl">Duración est.</div><div class="val">' + h + 'h' + (m ? (' ' + m + 'm') : '') + '</div></div>' +
      '<div class="metric"><div class="lbl">Modalidad</div><div class="val" style="font-size:13px;">' + escapeHtml(modeLabel(t)) + '</div></div>';

    const notes = [];
    if (t.crossCount > 0) notes.push('Incluye ' + t.crossCount + ' partido(s) entre grupos para evitar repeticiones.');
    if (t.fillerCount > 0) notes.push('Incluye ' + t.fillerCount + ' partido(s) de relleno (' + (t.fillerCountsForRepeater ? 'suma a ambos' : 'solo suma a la pareja titular') + ').');
    if (t.extraOpponentCount > 0) notes.push('Incluye ' + t.extraOpponentCount + ' partido(s) "Extra rival" para asegurar todos los cruces.');
    if (notes.length > 0) {
      banner.classList.remove('hidden');
      banner.innerHTML = notes.join('<br>');
    } else {
      banner.classList.add('hidden');
    }
  }

  function renderPlayerFilterOptions(t) {
    const sel = document.getElementById('playerFilterSelect');
    if (!sel || !t || t.mode === 'draw') return;
    let html = '<option value="">🔍 Todos los jugadores</option>';
    for (let i = 1; i <= t.N; i++) {
      html += '<option value="' + i + '"' + (String(i) === String(playerFilter) ? ' selected' : '') + '>' + escapeHtml(Ranking.playerName(t, i)) + '</option>';
    }
    sel.innerHTML = html;
  }

  /* ============ Render: Entradas rápidas de marcador (sin perder foco) ============ */
  function quickPillsAmericano(ri, ci, sc, target, isDraw) {
    // Para 4 o 6 games muestra todas las combinaciones; para puntos (16..32) muestra botones rápidos de margen frecuente
    const combos = [];
    if (target <= 6) {
      for (let a = target; a >= 0; a--) combos.push([a, target - a]);
    } else {
      const half = Math.floor(target / 2);
      combos.push([target, 0], [Math.round(target * 0.75), target - Math.round(target * 0.75)], [half + 2, target - (half + 2)], [half, target - half], [target - (half + 2), half + 2], [target - Math.round(target * 0.75), Math.round(target * 0.75)]);
    }
    return '<div class="quick-scores">' + combos.map(([a, b]) => {
      const sel = (String(sc.ga) === String(a) && String(sc.gb) === String(b)) ? ' selected' : '';
      return '<button type="button" class="qs-btn' + sel + '" data-qtype="am" data-round="' + ri + '" data-court="' + ci + '" data-a="' + a + '" data-b="' + b + '">' + a + '-' + b + '</button>';
    }).join('') + '</div>';
  }

  function setPresetsHtml(keyPrefix, setNum, fmt) {
    const presets = fmt === 'short'
      ? [[4, 0], [4, 1], [4, 2], [4, 3], [0, 4], [1, 4], [2, 4], [3, 4]]
      : [[6, 0], [6, 1], [6, 2], [6, 3], [6, 4], [7, 5], [7, 6]];
    return '<div class="set-presets">' + presets.map(([a, b]) =>
      '<button type="button" class="qs-btn" data-qtype="set" data-key="' + keyPrefix + '" data-set="' + setNum + '" data-a="' + a + '" data-b="' + b + '">' + a + '-' + b + '</button>'
    ).join('') + '</div>';
  }

  function regularInputsHtml(keyAttr, sc, fmt, oneSetOnly) {
    const res = oneSetOnly ? Scoring.computeMatchResult('draw', sc, null, null, 'oneSet') : Scoring.computeMatchResult('regular', sc, null, fmt);
    const maxSet = fmt === 'short' ? 4 : 7;
    const inp = (side, max) =>
      '<input type="number" inputmode="numeric" min="0" max="' + max + '" class="score-input" ' + keyAttr + ' data-side="' + side + '" value="' + (Scoring.hasValue(sc[side]) ? sc[side] : '') + '">';

    const setBlock = (k) => {
      const a = sc['s' + k + 'a'], b = sc['s' + k + 'b'];
      const showTb = Scoring.hasValue(a) && Scoring.hasValue(b) && Scoring.setIsTiebreak(Number(a), Number(b), fmt);
      const dataKey = keyAttr.match(/data-key="([^"]+)"/)[1];
      return (
        '<div class="set-row"><span class="set-lbl">Set ' + k + '</span>' +
          inp('s' + k + 'a', maxSet) + '<span>-</span>' + inp('s' + k + 'b', maxSet) +
          setPresetsHtml(dataKey, k, fmt) +
        '</div>' +
        '<div class="set-row tb tb-row-' + k + (showTb ? '' : ' hidden') + '"><span class="set-lbl">TB set ' + k + '</span>' +
          inp('t' + k + 'a', 30) + '<span>-</span>' + inp('t' + k + 'b', 30) +
          '<span class="note" style="margin:0;">(opc. a 7)</span>' +
        '</div>'
      );
    };

    if (oneSetOnly) return setBlock(1);

    return (
      setBlock(1) +
      setBlock(2) +
      '<div class="set-row tb super-tb-row' + (res.needsTiebreak ? '' : ' hidden') + '"><span class="set-lbl">Super TB</span>' +
        inp('s3a', 30) + '<span>-</span>' + inp('s3b', 30) +
        '<span class="note" style="margin:0;">(a 10, dif. 2)</span>' +
      '</div>'
    );
  }

  function renderMatchInner(t, m, ri, ci) {
    const key = ri + '-' + ci;
    const sc = t.scores[key] || Scoring.emptyScore(t.mode);
    const target = Scoring.gamesOf(t);
    const res = Scoring.computeMatchResult(t.mode, sc, target, t.setFormat);
    const st = Scoring.matchStatusLabel(res);
    const nameA = escapeHtml(Ranking.playerName(t, m.a[0])) + ' / ' + escapeHtml(Ranking.playerName(t, m.a[1]));
    const nameB = escapeHtml(Ranking.playerName(t, m.b[0])) + ' / ' + escapeHtml(Ranking.playerName(t, m.b[1]));

    let badges = '<span class="court">' + escapeHtml(Store.courtLabel(t, ci)) + '</span>';
    if ((t.groups || 1) > 1) badges += '<span class="badge americano">' + groupBadgeText(m) + '</span>';
    if (m.filler) badges += '<span class="filler">Relleno</span>';
    if (m.extraOpponent) badges += '<span class="extra-tag">Extra rival</span>';

    const woBtn = readOnlyMode
      ? (sc.wo ? '<span class="filler">W.O.</span>' : '')
      : '<button type="button" class="wo-btn' + (sc.wo ? ' active' : '') + '" data-wo-key="' + key + '">' + (sc.wo ? 'W.O. ✓' : 'W.O.') + '</button>';

    if (readOnlyMode) {
      const aWin = res.complete && res.winner === 'A' ? ' winner' : '';
      const bWin = res.complete && res.winner === 'B' ? ' winner' : '';
      const scoreTxt = res.complete
        ? Scoring.formatScoreText(t.mode, sc, res)
        : (res.needsTiebreak ? Scoring.formatScoreText(t.mode, sc, res) : 'Pendiente');
      return (
        '<div class="match-top"><div class="match-badges">' + badges + '</div>' + woBtn + '</div>' +
        '<div class="pair-line"><span class="pair-names team-a' + aWin + '">' + nameA + '</span></div>' +
        '<div class="vs">vs</div>' +
        '<div class="pair-line"><span class="pair-names team-b' + bWin + '">' + nameB + '</span></div>' +
        '<div class="ro-match-footer">' +
          '<span class="status ' + st.cls + '" style="margin:0;">' + escapeHtml(st.text) + '</span>' +
          '<span class="ro-score-pill ' + (res.complete ? 'done' : 'pending') + '">' + escapeHtml(scoreTxt) + '</span>' +
        '</div>'
      );
    }

    let body = '';
    if (t.mode === 'americano' || t.mode === 'mexicano') {
      const aWin = res.complete && res.winner === 'A' ? ' winner' : '';
      const bWin = res.complete && res.winner === 'B' ? ' winner' : '';
      body =
        '<div class="pair-line"><span class="pair-names team-a' + aWin + '">' + nameA + '</span>' +
          '<div class="score-ctl">' +
            '<button type="button" class="step-btn" data-step="-1" data-key="' + key + '" data-side="ga">−</button>' +
            '<input type="number" inputmode="numeric" min="0" max="' + target + '" class="score-input" data-key="' + key + '" data-side="ga" value="' + (Scoring.hasValue(sc.ga) ? sc.ga : '') + '">' +
            '<button type="button" class="step-btn" data-step="1" data-key="' + key + '" data-side="ga">+</button>' +
          '</div>' +
        '</div>' +
        '<div class="vs">vs</div>' +
        '<div class="pair-line"><span class="pair-names team-b' + bWin + '">' + nameB + '</span>' +
          '<div class="score-ctl">' +
            '<button type="button" class="step-btn" data-step="-1" data-key="' + key + '" data-side="gb">−</button>' +
            '<input type="number" inputmode="numeric" min="0" max="' + target + '" class="score-input" data-key="' + key + '" data-side="gb" value="' + (Scoring.hasValue(sc.gb) ? sc.gb : '') + '">' +
            '<button type="button" class="step-btn" data-step="1" data-key="' + key + '" data-side="gb">+</button>' +
          '</div>' +
        '</div>' +
        quickPillsAmericano(ri, ci, sc, target, false);
    } else {
      const aWin = res.complete && res.winner === 'A' ? ' winner' : '';
      const bWin = res.complete && res.winner === 'B' ? ' winner' : '';
      body =
        '<div class="pair-line"><span class="pair-names team-a' + aWin + '"><b>' + nameA + '</b></span></div>' +
        '<div class="vs">vs</div>' +
        '<div class="pair-line"><span class="pair-names team-b' + bWin + '"><b>' + nameB + '</b></span></div>' +
        regularInputsHtml('data-key="' + key + '"', sc, t.setFormat || 'set', false);
    }

    return (
      '<div class="match-top"><div class="match-badges">' + badges + '</div>' + woBtn + '</div>' +
      body +
      '<div class="status ' + st.cls + '">' + escapeHtml(st.text) + '</div>'
    );
  }

  // Actualiza SOLO el estado de la tarjeta del partido (sin destruir inputs -> mantiene el foco y teclado móvil!)
  function syncMatchCardDom(cardEl, t, key) {
    const sc = t.scores[key] || Scoring.emptyScore(t.mode, t.drawFormat);
    const target = Scoring.gamesOf(t);
    const res = Scoring.computeMatchResult(t.mode, sc, target, t.setFormat, t.drawFormat);
    const st = Scoring.matchStatusLabel(res);

    const statusEl = cardEl.querySelector('.status');
    if (statusEl) {
      statusEl.className = 'status ' + st.cls;
      statusEl.textContent = st.text;
    }

    const teamA = cardEl.querySelector('.team-a');
    const teamB = cardEl.querySelector('.team-b');
    if (teamA) teamA.classList.toggle('winner', !!(res.complete && res.winner === 'A'));
    if (teamB) teamB.classList.toggle('winner', !!(res.complete && res.winner === 'B'));

    const woBtn = cardEl.querySelector('.wo-btn');
    if (woBtn) {
      woBtn.classList.toggle('active', !!sc.wo);
      woBtn.textContent = sc.wo ? 'W.O. ✓' : 'W.O.';
    }

    if (t.mode === 'americano' || t.mode === 'mexicano') {
      cardEl.querySelectorAll('.qs-btn[data-qtype="am"]').forEach((btn) => {
        const isSel = String(sc.ga) === btn.dataset.a && String(sc.gb) === btn.dataset.b;
        btn.classList.toggle('selected', isSel);
      });
    } else if (t.mode === 'regular' || (t.mode === 'draw' && t.drawFormat !== 'simple')) {
      const fmt = (t.mode === 'draw' && t.drawFormat === 'short') || t.setFormat === 'short' ? 'short' : 'set';
      for (const k of ['1', '2']) {
        const tbRow = cardEl.querySelector('.tb-row-' + k);
        if (!tbRow) continue;
        const a = sc['s' + k + 'a'], b = sc['s' + k + 'b'];
        const show = Scoring.hasValue(a) && Scoring.hasValue(b) && Scoring.setIsTiebreak(Number(a), Number(b), fmt);
        tbRow.classList.toggle('hidden', !show);
      }
      const superRow = cardEl.querySelector('.super-tb-row');
      if (superRow) superRow.classList.toggle('hidden', !res.needsTiebreak);
    }

    renderMetricsAndProgress();
    renderConsulta();
    renderRanking();
    if (tvModeOpen) renderTvOverlay();
  }

  /* ============ Render: Draw (Árbol visual + Lista de marcadores) ============ */
  function renderBracketVisual(t, list) {
    const res = Draw.resolveDraw(t);
    const nm = (id) => id === null ? '<i style="color:var(--muted)">Por definir</i>' :
      (id === 0 ? '<i style="color:var(--muted)">BYE</i>' : escapeHtml(Ranking.playerName(t, id)));

    const scroll = document.createElement('div');
    scroll.className = 'bracket-scroll';
    const tree = document.createElement('div');
    tree.className = 'bracket-tree';

    res.rounds.forEach((round, r) => {
      const col = document.createElement('div');
      col.className = 'bracket-col';
      const title = document.createElement('div');
      title.className = 'bracket-col-title';
      title.textContent = Draw.drawRoundName(round.length);
      col.appendChild(title);

      round.forEach((m, mi) => {
        const key = r + '-' + mi;
        const sc = t.scores[key] || Scoring.emptyScore('draw', t.drawFormat);
        const isBye = (m.a === 0 || m.b === 0);
        const node = document.createElement('div');
        node.className = 'b-node' + (m.winner ? ' done' : (m.error ? ' err' : ''));
        node.style.cursor = (!readOnlyMode && m.a > 0 && m.b > 0) ? 'pointer' : 'default';

        let scoreA = '', scoreB = '';
        if (!isBye && m.a > 0 && m.b > 0) {
          if (sc.wo) {
            scoreA = sc.wo === 'A' ? 'W.O.' : '—';
            scoreB = sc.wo === 'B' ? 'W.O.' : '—';
          } else if (!t.drawFormat || t.drawFormat === 'simple') {
            scoreA = Scoring.hasValue(sc.a) ? sc.a : '';
            scoreB = Scoring.hasValue(sc.b) ? sc.b : '';
          } else {
            const p1 = Scoring.hasValue(sc.s1a) ? sc.s1a : '';
            const p2 = Scoring.hasValue(sc.s2a) ? ' ' + sc.s2a : '';
            const p3 = Scoring.hasValue(sc.s3a) ? ' (' + sc.s3a + ')' : '';
            const q1 = Scoring.hasValue(sc.s1b) ? sc.s1b : '';
            const q2 = Scoring.hasValue(sc.s2b) ? ' ' + sc.s2b : '';
            const q3 = Scoring.hasValue(sc.s3b) ? ' (' + sc.s3b + ')' : '';
            scoreA = (p1 + p2 + p3).trim();
            scoreB = (q1 + q2 + q3).trim();
          }
        }

        node.innerHTML =
          '<div class="b-team' + (m.winner === m.a && m.a > 0 ? ' win' : '') + '"><span>' + nm(m.a) + '</span><span class="b-score">' + escapeHtml(scoreA) + '</span></div>' +
          '<div class="b-team' + (m.winner === m.b && m.b > 0 ? ' win' : '') + '"><span>' + nm(m.b) + '</span><span class="b-score">' + escapeHtml(scoreB) + '</span></div>';

        if (!readOnlyMode && m.a > 0 && m.b > 0) {
          node.addEventListener('click', () => openDrawMatchModal(t, key, Draw.drawRoundName(round.length), m.a, m.b));
        }
        col.appendChild(node);
      });

      tree.appendChild(col);
    });

    scroll.appendChild(tree);
    list.appendChild(scroll);

    const hint = document.createElement('div');
    hint.className = 'note';
    hint.style.marginBottom = '10px';
    hint.textContent = readOnlyMode
      ? 'Vista en vivo de solo lectura del cuadro eliminatorio.'
      : 'Toca cualquier partido del árbol para cargar o editar su marcador (o cambia a "Vista Lista").';
    list.appendChild(hint);

    if (res.thirdPlace) {
      const tp = res.thirdPlace;
      const card = document.createElement('div');
      card.className = 'round';
      card.innerHTML = '<div class="round-head"><span class="rn">🥉 Partido por el 3er Puesto</span></div>';
      card.appendChild(buildDrawListMatchEl(t, '3rd', tp, '3er Puesto'));
      list.appendChild(card);
    }
  }

  function openDrawMatchModal(t, key, roundTitle, aId, bId) {
    const df = t.drawFormat || 'simple';
    const sc = Object.assign({}, Scoring.emptyScore('draw', df), t.scores[key] || {});
    const nameA = Ranking.playerName(t, aId);
    const nameB = Ranking.playerName(t, bId);

    let formHtml = '';
    if (df === 'simple') {
      formHtml =
        '<div class="pair-line"><b>' + escapeHtml(nameA) + '</b><input type="number" inputmode="numeric" min="0" max="99" class="score-input" id="dmA" value="' + (Scoring.hasValue(sc.a) ? sc.a : '') + '"></div>' +
        '<div class="vs">vs</div>' +
        '<div class="pair-line"><b>' + escapeHtml(nameB) + '</b><input type="number" inputmode="numeric" min="0" max="99" class="score-input" id="dmB" value="' + (Scoring.hasValue(sc.b) ? sc.b : '') + '"></div>';
    } else {
      const fmt = df === 'short' ? 'short' : 'set';
      formHtml =
        '<div class="pair-line"><b>' + escapeHtml(nameA) + '</b></div><div class="vs">vs</div><div class="pair-line"><b>' + escapeHtml(nameB) + '</b></div>' +
        '<div id="dmSetsBox">' + regularInputsHtml('data-key="' + key + '"', sc, fmt, df === 'oneSet') + '</div>';
    }

    openModal(
      '<h3>' + escapeHtml(roundTitle) + '</h3>' +
      formHtml +
      '<div class="note" id="dmStatus" style="margin-top:8px;"></div>' +
      '<div class="actions" style="margin-top:10px;">' +
        '<button type="button" class="secondary small" id="dmWoA">W.O. gana ' + escapeHtml(nameA.slice(0, 14)) + '</button>' +
        '<button type="button" class="secondary small" id="dmWoB">W.O. gana ' + escapeHtml(nameB.slice(0, 14)) + '</button>' +
      '</div>' +
      '<div class="modal-actions">' +
        '<button type="button" class="secondary" id="mCancel">Cancelar</button>' +
        '<button type="button" id="mSave">Guardar</button>' +
      '</div>',
      (box, close) => {
        const readDraft = () => {
          const draft = Object.assign({}, sc, { wo: null });
          if (df === 'simple') {
            const va = box.querySelector('#dmA').value;
            const vb = box.querySelector('#dmB').value;
            draft.a = va === '' ? '' : Math.max(0, Math.min(99, Math.round(Number(va))));
            draft.b = vb === '' ? '' : Math.max(0, Math.min(99, Math.round(Number(vb))));
          } else {
            box.querySelectorAll('#dmSetsBox .score-input').forEach((inp) => {
              const v = inp.value;
              draft[inp.dataset.side] = v === '' ? '' : Math.max(0, Math.min(Number(inp.max) || 30, Math.round(Number(v))));
            });
          }
          return draft;
        };

        const refreshModalStatus = () => {
          const d = readDraft();
          const r = Scoring.computeMatchResult('draw', d, null, null, df);
          const st = Scoring.matchStatusLabel(r);
          const stEl = box.querySelector('#dmStatus');
          stEl.className = 'status ' + st.cls;
          stEl.style.textAlign = 'left';
          stEl.textContent = st.text;
          if (df !== 'simple') {
            const fmt = df === 'short' ? 'short' : 'set';
            for (const k of ['1', '2']) {
              const tbRow = box.querySelector('.tb-row-' + k);
              if (!tbRow) continue;
              const a = d['s' + k + 'a'], b = d['s' + k + 'b'];
              tbRow.classList.toggle('hidden', !(Scoring.hasValue(a) && Scoring.hasValue(b) && Scoring.setIsTiebreak(Number(a), Number(b), fmt)));
            }
            const superRow = box.querySelector('.super-tb-row');
            if (superRow) superRow.classList.toggle('hidden', !r.needsTiebreak);
          }
        };

        box.addEventListener('input', refreshModalStatus);
        box.addEventListener('click', (e) => {
          const btn = e.target.closest('.qs-btn[data-qtype="set"]');
          if (!btn) return;
          const k = btn.dataset.set;
          const iA = box.querySelector('.score-input[data-side="s' + k + 'a"]');
          const iB = box.querySelector('.score-input[data-side="s' + k + 'b"]');
          if (iA && iB) { iA.value = btn.dataset.a; iB.value = btn.dataset.b; refreshModalStatus(); }
        });

        const applyScore = (newSc) => {
          const old = Draw.resolveDraw(t);
          t.scores[key] = newSc;
          Draw.cascadeClear(t, old);
          persistApp();
          close();
          renderAll();
        };

        box.querySelector('#dmWoA').addEventListener('click', () => applyScore(Scoring.walkoverScore('draw', 'A', null, null, df)));
        box.querySelector('#dmWoB').addEventListener('click', () => applyScore(Scoring.walkoverScore('draw', 'B', null, null, df)));
        box.querySelector('#mCancel').addEventListener('click', close);
        box.querySelector('#mSave').addEventListener('click', () => applyScore(readDraft()));
        refreshModalStatus();
      }
    );
  }

  function buildDrawListMatchEl(t, key, m, badgeText) {
    const df = t.drawFormat || 'simple';
    const sc = t.scores[key] || Scoring.emptyScore('draw', df);
    const canScore = m.a > 0 && m.b > 0;
    const isBye = (m.a === 0 || m.b === 0);
    const nm = (id, win) => id === null ? '<i style="color:var(--muted)">Por definir</i>' :
      (id === 0 ? '<i style="color:var(--muted)">BYE</i>' : (win ? '<b style="color:var(--ok)">' + escapeHtml(Ranking.playerName(t, id)) + '</b>' : escapeHtml(Ranking.playerName(t, id))));

    const mdiv = document.createElement('div');
    mdiv.className = 'match';
    mdiv.dataset.matchKey = key;

    let status;
    if (isBye) status = { cls: 'ok', text: 'Pasa directo (BYE): ' + Ranking.playerName(t, m.winner) };
    else if (m.winner) status = { cls: 'ok', text: (key === '3rd' ? '3er puesto: ' : 'Avanza: ') + Ranking.playerName(t, m.winner) + (sc.wo ? ' (W.O.)' : '') };
    else if (m.error) status = Scoring.matchStatusLabel(m.res);
    else if (canScore) status = Scoring.matchStatusLabel(m.res);
    else status = { cls: 'pending', text: 'Esperando rivales' };

    const woBtn = (!readOnlyMode && canScore)
      ? '<button type="button" class="wo-btn' + (sc.wo ? ' active' : '') + '" data-wo-key="' + key + '">' + (sc.wo ? 'W.O. ✓' : 'W.O.') + '</button>'
      : (sc.wo ? '<span class="filler">W.O.</span>' : '');

    let inner = '<div class="match-top"><span class="court">' + escapeHtml(badgeText) + '</span>' + woBtn + '</div>';
    if (readOnlyMode) {
      const scoreTxt = isBye
        ? 'BYE'
        : (canScore ? (m.res && m.res.complete ? Scoring.formatScoreText('draw', sc, m.res, df) : 'Pendiente') : 'Por definir');
      inner +=
        '<div class="pair-line"><span class="pair-names">' + nm(m.a, m.winner === m.a && m.a > 0) + '</span></div>' +
        '<div class="vs">vs</div>' +
        '<div class="pair-line"><span class="pair-names">' + nm(m.b, m.winner === m.b && m.b > 0) + '</span></div>' +
        '<div class="ro-match-footer">' +
          '<span class="status ' + status.cls + '" style="margin:0;">' + escapeHtml(status.text) + '</span>' +
          '<span class="ro-score-pill ' + (m.winner && !isBye ? 'done' : 'pending') + '">' + escapeHtml(scoreTxt) + '</span>' +
        '</div>';
      mdiv.innerHTML = inner;
      return mdiv;
    }
    if (df === 'simple' || !canScore) {
      const line = (id, side) =>
        '<div class="pair-line"><span class="pair-names">' + nm(id, m.winner === id && id > 0) + '</span>' +
        (canScore ? '<input type="number" inputmode="numeric" min="0" max="99" class="score-input draw-inp" data-key="' + key + '" data-side="' + side + '" value="' + (Scoring.hasValue(sc[side]) ? sc[side] : '') + '">' : '') + '</div>';
      inner += line(m.a, 'a') + '<div class="vs">vs</div>' + line(m.b, 'b');
    } else {
      const fmt = df === 'short' ? 'short' : 'set';
      inner +=
        '<div class="pair-line"><span class="pair-names team-a">' + nm(m.a, m.winner === m.a) + '</span></div>' +
        '<div class="vs">vs</div>' +
        '<div class="pair-line"><span class="pair-names team-b">' + nm(m.b, m.winner === m.b) + '</span></div>' +
        regularInputsHtml('data-key="' + key + '"', sc, fmt, df === 'oneSet');
    }
    inner += '<div class="status ' + status.cls + '">' + escapeHtml(status.text) + '</div>';
    mdiv.innerHTML = inner;
    return mdiv;
  }

  function renderBracketList(t, list) {
    const res = Draw.resolveDraw(t);
    let num = 0;
    res.rounds.forEach((round, r) => {
      const div = document.createElement('div');
      div.className = 'round';
      div.innerHTML = '<div class="round-head"><span class="rn">' + Draw.drawRoundName(round.length) + '</span><span class="rt">' + round.length + ' partido(s)</span></div>';
      round.forEach((m, mi) => {
        const isBye = (m.a === 0 || m.b === 0);
        div.appendChild(buildDrawListMatchEl(t, r + '-' + mi, m, isBye ? 'BYE' : ('Partido ' + (++num))));
      });
      list.appendChild(div);
    });
    if (res.thirdPlace) {
      const div = document.createElement('div');
      div.className = 'round';
      div.innerHTML = '<div class="round-head"><span class="rn">🥉 Partido por el 3er Puesto</span></div>';
      div.appendChild(buildDrawListMatchEl(t, '3rd', res.thirdPlace, '3er Puesto'));
      list.appendChild(div);
    }
  }

  /* ============ Render: Calendario completo ============ */
  function renderCalendario() {
    const list = document.getElementById('roundsList');
    const t = activeTournament();
    list.innerHTML = '';
    if (!t) return;

    if (t.mode === 'draw') {
      list.classList.remove('rounds-grid');
      if (prefs.drawView === 'list') renderBracketList(t, list);
      else renderBracketVisual(t, list);
      return;
    }

    list.classList.add('rounds-grid');
    const currentIdx = findCurrentRoundIndex(t);
    const pFilterNum = playerFilter ? Number(playerFilter) : null;
    let renderedCount = 0;

    t.physRounds.forEach((round, ri) => {
      const matchesInRound = [];
      round.forEach((m, ci) => {
        if (!m) return;
        const sc = t.scores[ri + '-' + ci];
        const res = Scoring.computeMatchResult(t.mode, sc, Scoring.gamesOf(t), t.setFormat);
        if (roundFilter === 'current' && ri !== currentIdx) return;
        if (roundFilter === 'pending' && res.complete) return;
        if (roundFilter === 'done' && !res.complete) return;
        if (pFilterNum && !m.a.includes(pFilterNum) && !m.b.includes(pFilterNum)) return;
        matchesInRound.push({ m, ci });
      });

      const activePlayers = new Set();
      round.forEach((m) => { if (!m) return; [...m.a, ...m.b].forEach((p) => activePlayers.add(p)); });
      const playerRestsThisRound = pFilterNum && !activePlayers.has(pFilterNum);

      if (matchesInRound.length === 0) {
        if (playerRestsThisRound && roundFilter === 'all') {
          const restCard = document.createElement('div');
          restCard.className = 'round';
          const clock = t.startTime ? ('<span class="round-time">' + Scoring.addMinutesToTime(t.startTime, ri * (t.roundMinutes || 25)) + '</span>') : '';
          restCard.innerHTML =
            '<div class="round-head"><span class="rn">Ronda ' + (ri + 1) + clock + '</span><span class="rt">Descanso</span></div>' +
            '<div class="note">🪑 ' + escapeHtml(Ranking.playerName(t, pFilterNum)) + ' descansa en esta ronda.</div>';
          list.appendChild(restCard);
          renderedCount++;
        }
        return;
      }

      const div = document.createElement('div');
      div.className = 'round' + (ri === currentIdx ? ' current-round' : '');
      const clock = t.startTime ? ('<span class="round-time">' + Scoring.addMinutesToTime(t.startTime, ri * (t.roundMinutes || 25)) + '</span>') : '';
      const head = document.createElement('div');
      head.className = 'round-head';
      head.innerHTML = '<span class="rn">Ronda ' + (ri + 1) + clock + '</span><span class="rt">' + round.filter(Boolean).length + ' cancha(s)</span>';
      div.appendChild(head);

      if (!pFilterNum) {
        const resting = [];
        for (let i = 1; i <= t.N; i++) {
          if (!activePlayers.has(i)) resting.push(Ranking.playerName(t, i));
        }
        if (resting.length > 0) {
          const restDiv = document.createElement('div');
          restDiv.className = 'note';
          restDiv.style.marginBottom = '6px';
          restDiv.textContent = 'Descansan: ' + resting.join(', ');
          div.appendChild(restDiv);
        }
      }

      matchesInRound.forEach(({ m, ci }) => {
        const mdiv = document.createElement('div');
        mdiv.className = 'match';
        mdiv.dataset.matchKey = ri + '-' + ci;
        mdiv.innerHTML = renderMatchInner(t, m, ri, ci);
        div.appendChild(mdiv);
      });

      list.appendChild(div);
      renderedCount++;
    });

    if (renderedCount === 0) {
      list.innerHTML = '<div class="card empty-state"><div class="es-title">Sin partidos en este filtro</div><div class="note">Prueba seleccionando "Todas" o limpiando el filtro de jugador.</div></div>';
    }
  }

  /* ============ Delegación de eventos en #roundsList (cero pérdida de foco!) ============ */
  const roundsListEl = document.getElementById('roundsList');

  roundsListEl.addEventListener('input', (e) => {
    if (readOnlyMode) return;
    const inp = e.target.closest('.score-input');
    if (!inp) return;
    const t = activeTournament();
    if (!t) return;
    const key = inp.dataset.key;
    const side = inp.dataset.side;
    const cardEl = inp.closest('.match');
    if (!t.scores[key]) t.scores[key] = Scoring.emptyScore(t.mode, t.drawFormat);

    const raw = inp.value;
    const max = Number(inp.max) || 99;
    let val = '';
    if (raw !== '') {
      val = Math.max(0, Math.min(max, Math.round(Number(raw))));
    }
    t.scores[key].wo = null;
    t.scores[key][side] = val;

    // Autocompletado inteligente del rival en Americano / Mexicano SIN perder foco
    if ((t.mode === 'americano' || t.mode === 'mexicano') && (side === 'ga' || side === 'gb')) {
      const target = Scoring.gamesOf(t);
      const otherSide = side === 'ga' ? 'gb' : 'ga';
      if (val !== '' && val >= 0 && val <= target) {
        const comp = target - val;
        t.scores[key][otherSide] = comp;
        const otherInp = cardEl && cardEl.querySelector('.score-input[data-side="' + otherSide + '"]');
        if (otherInp) otherInp.value = String(comp);
      } else if (val === '') {
        t.scores[key][otherSide] = '';
        const otherInp = cardEl && cardEl.querySelector('.score-input[data-side="' + otherSide + '"]');
        if (otherInp) otherInp.value = '';
      }
    }

    if (t.mode === 'draw') {
      const old = Draw.resolveDraw(t);
      const prevWinners = old.rounds.flat().map((m) => m.winner).join(',');
      Draw.cascadeClear(t, old);
      const cur = Draw.resolveDraw(t);
      const nextWinners = cur.rounds.flat().map((m) => m.winner).join(',');
      scheduleSave();
      if (prevWinners !== nextWinners) {
        // Solo reconstruye la lista si cambió un ganador de ronda (para propagar a siguiente ronda)
        const sy = window.scrollY;
        renderCalendario();
        renderMetricsAndProgress();
        renderRanking();
        window.scrollTo(0, sy);
      } else if (cardEl) {
        syncMatchCardDom(cardEl, t, key);
      }
      return;
    }

    scheduleSave();
    if (cardEl) syncMatchCardDom(cardEl, t, key);
  });

  roundsListEl.addEventListener('click', (e) => {
    if (readOnlyMode) return;
    const t = activeTournament();
    if (!t) return;

    // Botón W.O.
    const woBtn = e.target.closest('.wo-btn');
    if (woBtn) {
      const key = woBtn.dataset.woKey;
      openWalkoverModal(t, key);
      return;
    }

    // Botones rápidos Americano / Mexicano
    const qsAm = e.target.closest('.qs-btn[data-qtype="am"]');
    if (qsAm) {
      const key = qsAm.dataset.round + '-' + qsAm.dataset.court;
      const a = Number(qsAm.dataset.a), b = Number(qsAm.dataset.b);
      t.scores[key] = { ga: a, gb: b, wo: null };
      const cardEl = qsAm.closest('.match');
      if (cardEl) {
        const iA = cardEl.querySelector('.score-input[data-side="ga"]');
        const iB = cardEl.querySelector('.score-input[data-side="gb"]');
        if (iA) iA.value = String(a);
        if (iB) iB.value = String(b);
        syncMatchCardDom(cardEl, t, key);
      }
      persistApp();
      return;
    }

    // Botones stepper [-] [+]
    const stepBtn = e.target.closest('.step-btn');
    if (stepBtn) {
      const key = stepBtn.dataset.key;
      const side = stepBtn.dataset.side;
      const delta = Number(stepBtn.dataset.step);
      const target = Scoring.gamesOf(t);
      const sc = t.scores[key] || Scoring.emptyScore(t.mode);
      const cur = Scoring.hasValue(sc[side]) ? Number(sc[side]) : (delta > 0 ? 0 : target);
      const next = Math.max(0, Math.min(target, cur + delta));
      const otherSide = side === 'ga' ? 'gb' : 'ga';
      t.scores[key] = {
        ga: side === 'ga' ? next : (target - next),
        gb: side === 'gb' ? next : (target - next),
        wo: null
      };
      const cardEl = stepBtn.closest('.match');
      if (cardEl) {
        const iA = cardEl.querySelector('.score-input[data-side="ga"]');
        const iB = cardEl.querySelector('.score-input[data-side="gb"]');
        if (iA) iA.value = String(t.scores[key].ga);
        if (iB) iB.value = String(t.scores[key].gb);
        syncMatchCardDom(cardEl, t, key);
      }
      persistApp();
      return;
    }

    // Presets de sets en Regular / Draw sets
    const qsSet = e.target.closest('.qs-btn[data-qtype="set"]');
    if (qsSet) {
      const key = qsSet.dataset.key;
      const k = qsSet.dataset.set;
      const a = Number(qsSet.dataset.a), b = Number(qsSet.dataset.b);
      if (!t.scores[key]) t.scores[key] = Scoring.emptyScore(t.mode, t.drawFormat);
      // Si ya estaba puesto a-b, al volver a tocar invierte b-a para rapidez
      const same = String(t.scores[key]['s' + k + 'a']) === String(a) && String(t.scores[key]['s' + k + 'b']) === String(b);
      const fa = same ? b : a;
      const fb = same ? a : b;
      t.scores[key].wo = null;
      t.scores[key]['s' + k + 'a'] = fa;
      t.scores[key]['s' + k + 'b'] = fb;
      const cardEl = qsSet.closest('.match');
      if (cardEl) {
        const iA = cardEl.querySelector('.score-input[data-side="s' + k + 'a"]');
        const iB = cardEl.querySelector('.score-input[data-side="s' + k + 'b"]');
        if (iA) iA.value = String(fa);
        if (iB) iB.value = String(fb);
        if (t.mode === 'draw') {
          const old = Draw.resolveDraw(t);
          Draw.cascadeClear(t, old);
          persistApp();
          renderAll();
        } else {
          syncMatchCardDom(cardEl, t, key);
          persistApp();
        }
      }
    }
  });

  function openWalkoverModal(t, key) {
    let labelA = 'Pareja 1', labelB = 'Pareja 2';
    if (t.mode === 'draw') {
      const res = Draw.resolveDraw(t);
      const m = key === '3rd' ? res.thirdPlace : (() => { const [r, mi] = key.split('-').map(Number); return res.rounds[r][mi]; })();
      if (m) {
        labelA = Ranking.playerName(t, m.a);
        labelB = Ranking.playerName(t, m.b);
      }
    } else {
      const [ri, ci] = key.split('-').map(Number);
      const m = t.physRounds[ri] && t.physRounds[ri][ci];
      if (m) {
        labelA = Ranking.playerName(t, m.a[0]) + ' / ' + Ranking.playerName(t, m.a[1]);
        labelB = Ranking.playerName(t, m.b[0]) + ' / ' + Ranking.playerName(t, m.b[1]);
      }
    }

    openModal(
      '<h3>Registrar Walkover (W.O.)</h3>' +
      '<div class="note" style="margin-bottom:10px;">Elige qué pareja gana por incomparecencia o lesión del rival.</div>' +
      '<div class="actions" style="flex-direction:column;">' +
        '<button type="button" id="woWinA">🏆 Gana por W.O.: ' + escapeHtml(labelA) + '</button>' +
        '<button type="button" id="woWinB">🏆 Gana por W.O.: ' + escapeHtml(labelB) + '</button>' +
        '<button type="button" class="danger" id="woClear">Limpiar marcador / quitar W.O.</button>' +
      '</div>' +
      '<div class="modal-actions"><button type="button" class="secondary" id="mCancel">Cerrar</button></div>',
      (box, close) => {
        const apply = (side) => {
          const old = t.mode === 'draw' ? Draw.resolveDraw(t) : null;
          t.scores[key] = side
            ? Scoring.walkoverScore(t.mode, side, Scoring.gamesOf(t), t.setFormat, t.drawFormat)
            : Scoring.emptyScore(t.mode, t.drawFormat);
          if (t.mode === 'draw') Draw.cascadeClear(t, old);
          persistApp();
          close();
          renderAll();
        };
        box.querySelector('#woWinA').addEventListener('click', () => apply('A'));
        box.querySelector('#woWinB').addEventListener('click', () => apply('B'));
        box.querySelector('#woClear').addEventListener('click', () => apply(null));
        box.querySelector('#mCancel').addEventListener('click', close);
      }
    );
  }

  /* ============ Render: Ranking ============ */
  function rankTableHtml(t, rows, heading, showGroup) {
    const isPair = t.inscription === 'pairs' || (rows[0] && rows[0].isPair);
    const showSets = t.mode === 'regular';
    const criteria = t.rankingCriteria || Ranking.defaultRankingCriteria(t.mode);
    const critLabels = {
      points: 'Puntos (PG/PE) → H2H → Dif. sets → Dif. games',
      gf: 'Total games/puntos (GF) → H2H → Dif → PG',
      avg: 'Promedio por partido (GF/PJ) → H2H → Dif',
      ratio: 'Relación GF/GC (∞ primero) → H2H → Dif'
    };

    let html = '<div class="card">';
    html += '<h2>' + escapeHtml(heading || (isPair ? 'Clasificación por parejas' : 'Clasificación individual')) + '</h2>';
    html += '<div class="table-wrap"><table class="rank"><thead><tr>' +
      '<th>#</th><th>' + (isPair ? 'Pareja' : 'Jugador') + '</th>' +
      (showGroup ? '<th>Gr.</th>' : '') +
      '<th class="num">PJ</th><th class="num">PG</th><th class="num">PP</th>' +
      (showSets ? '<th class="num">Sets</th>' : '') +
      '<th class="num">GF</th><th class="num">GC</th><th class="num">Dif</th>' +
      '<th class="num">Pts</th><th class="num">Prom</th><th class="num">GF/GC</th>' +
      '</tr></thead><tbody>';

    rows.forEach((r, idx) => {
      const posClass = idx === 0 ? 'pos p1' : (idx === 1 ? 'pos p2' : (idx === 2 ? 'pos p3' : 'pos'));
      const compId = (isPair ? 'pair-' : 'player-') + r.num;
      html +=
        '<tr><td><span class="' + posClass + '">' + (idx + 1) + '</span></td>' +
        '<td><button type="button" class="rank-name-link" data-query-id="' + compId + '" title="Ver juegos pendientes y resultados">' + escapeHtml(r.name) + '</button></td>' +
        (showGroup ? '<td>' + escapeHtml(r.group || '') + '</td>' : '') +
        '<td class="num">' + r.pj + '</td>' +
        '<td class="num">' + r.pg + '</td>' +
        '<td class="num">' + r.pp + '</td>' +
        (showSets ? ('<td class="num">' + r.sf + '-' + r.sc + '</td>') : '') +
        '<td class="num"><b>' + r.gf + '</b></td>' +
        '<td class="num">' + r.gc + '</td>' +
        '<td class="num">' + (r.diff > 0 ? '+' : '') + r.diff + '</td>' +
        '<td class="num"><b>' + r.pts + '</b></td>' +
        '<td class="num">' + r.avg.toFixed(1) + '</td>' +
        '<td class="num">' + Ranking.formatRatio(r.ratio) + '</td></tr>';
    });

    html += '</tbody></table></div>' +
      '<div class="note" style="margin-top:8px;">Orden: ' + (critLabels[criteria] || critLabels.gf) + '.</div></div>';
    return html;
  }

  function drawRankingHtml(t) {
    const { rows } = Draw.drawStats(t);
    const champ = rows.find((r) => r.champion);
    let html = '<div class="card"><h2>Resultado del Draw</h2>';
    html += champ
      ? '<div style="font-size:15px;margin-bottom:8px;">🏆 Campeón: <b>' + escapeHtml(champ.name) + '</b></div>'
      : '<div class="note" style="margin-bottom:8px;">El campeón se define al completar la final.</div>';
    html += '<div class="table-wrap"><table class="rank"><thead><tr><th>#</th><th>Pareja</th><th>Fase</th><th class="num">PJ</th><th class="num">PG</th><th class="num">PF</th><th class="num">PC</th></tr></thead><tbody>';
    rows.forEach((r, idx) => {
      const posClass = idx === 0 ? 'pos p1' : (idx === 1 ? 'pos p2' : (idx === 2 ? 'pos p3' : 'pos'));
      html += '<tr><td><span class="' + posClass + '">' + (idx + 1) + '</span></td><td><button type="button" class="rank-name-link" data-query-id="draw-' + r.num + '" title="Ver juegos pendientes y resultados">' + escapeHtml(r.name) + '</button></td><td>' + escapeHtml(r.label) + '</td>' +
        '<td class="num">' + r.pj + '</td><td class="num">' + r.pg + '</td><td class="num">' + r.pf + '</td><td class="num">' + r.pc + '</td></tr>';
    });
    html += '</tbody></table></div><div class="note" style="margin-top:8px;">Ordenado por fase alcanzada (sin contar BYEs en PJ).</div></div>';
    return html;
  }

  function renderRanking() {
    const t = activeTournament();
    const emptyEl = document.getElementById('rankEmptyState');
    const contentEl = document.getElementById('rankContent');
    const container = document.getElementById('rankingContainer');

    if (!t) {
      emptyEl.classList.remove('hidden');
      contentEl.classList.add('hidden');
      return;
    }
    emptyEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    const isDraw = t.mode === 'draw';
    document.getElementById('rankControlsCard').classList.toggle('hidden', readOnlyMode || isDraw);
    document.getElementById('playoffCard').classList.toggle('hidden', readOnlyMode || isDraw);

    if (isDraw) {
      container.innerHTML = drawRankingHtml(t);
      return;
    }

    document.getElementById('liveCriteriaSelect').value = t.rankingCriteria || Ranking.defaultRankingCriteria(t.mode);
    const fillerWrap = document.getElementById('fillerCountOptWrap');
    fillerWrap.classList.toggle('hidden', !(t.fillerCount > 0));
    document.getElementById('chkFillerCounts').checked = !!t.fillerCountsForRepeater;

    const numGroups = t.groups || 1;
    if (numGroups <= 1) {
      container.innerHTML = rankTableHtml(t, Ranking.computeRanking(t), null, false);
    } else {
      let html = rankTableHtml(t, Ranking.computeRanking(t), 'Ranking general (todos los grupos)', true);
      for (let gi = 0; gi < numGroups; gi++) {
        html += rankTableHtml(t, Ranking.computeRanking(t, gi), 'Grupo ' + String.fromCharCode(65 + gi), false);
      }
      container.innerHTML = html;
    }
  }

  /* ============ Render: Módulo de Consulta (por jugador / pareja) ============ */
  function renderQueryMatchCard(m, isDone) {
    const cls = isDone ? m.outcome : (m.isInProgress ? 'in_progress' : 'pending');
    const outcomeText = isDone
      ? (m.outcome === 'win' ? 'Victoria' : (m.outcome === 'loss' ? 'Derrota' : 'Empate'))
      : m.statusText;
    const metaParts = [escapeHtml(m.roundLabel)];
    if (m.time) metaParts.push('<span class="round-time" style="margin-left:0;">' + escapeHtml(m.time) + '</span>');
    if (m.court) metaParts.push('<span class="court">' + escapeHtml(m.court) + '</span>');
    if (m.groupBadge) metaParts.push('<span class="badge americano">' + escapeHtml(m.groupBadge) + '</span>');

    const partnerHtml = m.partnerName
      ? '<div class="q-partner-line">Compañero: <b>' + escapeHtml(m.partnerName) + '</b></div>'
      : '';
    const oppHtml = m.opponentKnown
      ? '<div class="q-vs-line">vs ' + escapeHtml(m.oppTeamName) + '</div>'
      : '<div class="q-vs-line" style="color:var(--muted);font-style:italic;">vs Por definir</div>';

    let notes = '';
    if (m.isWo) notes += '<span class="q-note-chip">W.O.</span> ';
    if (m.isFiller) {
      notes += '<span class="q-note-chip">' + (m.countsForStats ? 'Relleno (suma al ranking)' : 'Relleno (no suma al ranking)') + '</span>';
    }

    const scorePill = isDone
      ? '<div class="q-score-pill ' + cls + '">' + escapeHtml(m.scoreText) + '</div>'
      : '<div class="q-score-pill">' + escapeHtml(m.isInProgress ? m.scoreText : 'Pendiente') + '</div>';

    return (
      '<div class="q-match-card ' + cls + '">' +
        '<div class="q-match-meta">' +
          '<div class="q-meta-left">' + metaParts.join(' ') + '</div>' +
          '<span class="q-outcome ' + cls + '">' + escapeHtml(outcomeText) + '</span>' +
        '</div>' +
        '<div class="q-match-body">' +
          '<div class="q-teams-col">' + partnerHtml + oppHtml + (notes ? ('<div>' + notes + '</div>') : '') + '</div>' +
          scorePill +
        '</div>' +
      '</div>'
    );
  }

  function renderConsulta() {
    const t = activeTournament();
    const emptyEl = document.getElementById('queryEmptyState');
    const contentEl = document.getElementById('queryContent');
    const sel = document.getElementById('queryCompetitorSelect');
    const summaryEl = document.getElementById('querySummaryCard');
    const matchesEl = document.getElementById('queryMatchesContainer');
    const searchInput = document.getElementById('querySearchInput');

    if (!t) {
      emptyEl.classList.remove('hidden');
      contentEl.classList.add('hidden');
      return;
    }
    emptyEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    const isPairView = t.mode === 'draw' || t.inscription === 'pairs';
    document.getElementById('queryHeadingLabel').textContent = isPairView ? 'Consulta por pareja' : 'Consulta por jugador';
    document.getElementById('querySelectLabel').textContent = isPairView ? 'Seleccionar pareja' : 'Seleccionar jugador';
    if (searchInput.value !== querySearchText) searchInput.value = querySearchText;

    const filtered = Query.filterCompetitors(t, querySearchText);
    if (filtered.length === 0) {
      sel.innerHTML = '<option value="">Sin coincidencias</option>';
      document.getElementById('qCountPending').textContent = '0';
      document.getElementById('qCountDone').textContent = '0';
      summaryEl.innerHTML = '';
      matchesEl.innerHTML = '<div class="card empty-state"><div class="es-title">Sin coincidencias</div><div class="note">No hay ' + (isPairView ? 'parejas' : 'jugadores') + ' que coincidan con "' + escapeHtml(querySearchText) + '".</div></div>';
      return;
    }

    if (!filtered.some((c) => c.id === queryCompetitorId)) {
      queryCompetitorId = filtered[0].id;
    }

    sel.innerHTML = filtered.map((c) => {
      const grp = c.group ? (' (Gr. ' + c.group + ')') : '';
      return '<option value="' + escapeHtml(c.id) + '"' + (c.id === queryCompetitorId ? ' selected' : '') + '>' + escapeHtml(c.name + grp) + '</option>';
    }).join('');

    const report = Query.getCompetitorReport(t, queryCompetitorId);
    if (!report) {
      summaryEl.innerHTML = '';
      matchesEl.innerHTML = '';
      return;
    }

    document.getElementById('qCountPending').textContent = String(report.pending.length);
    document.getElementById('qCountDone').textContent = String(report.completed.length);

    document.querySelectorAll('#querySectionPills .pill').forEach((p) => {
      p.classList.toggle('active', p.dataset.qsec === querySection);
    });

    // Tarjeta resumen del jugador / pareja
    const s = report.summary;
    const st = report.standing;
    const rankChipText = report.isDraw
      ? ('🏆 ' + (st.phaseLabel || 'En juego'))
      : ('🏆 #' + (st.position || '-') + ' de ' + st.total + (st.groupPosition ? (' · Gr.' + report.competitor.group + ' #' + st.groupPosition) : ''));
    const diffStr = (s.diff > 0 ? '+' : '') + s.diff;
    const subParts = [modeLabel(t, true)];
    if (report.competitor.group) subParts.push('Grupo ' + report.competitor.group);
    if (s.restCount > 0) subParts.push(s.restCount + ' descanso(s)');
    if (s.byeCount > 0) subParts.push(s.byeCount + ' BYE');

    const fourthKpi = report.isDraw
      ? '<div class="q-kpi"><div class="k-lbl">Puntos F/C</div><div class="k-val">' + s.gf + ' - ' + s.gc + '</div><div class="k-sub">Dif: ' + diffStr + '</div></div>'
      : (t.mode === 'regular'
        ? '<div class="q-kpi"><div class="k-lbl">Puntos / Sets</div><div class="k-val">' + s.pts + ' pts</div><div class="k-sub">Sets ' + s.sf + '-' + s.sc + ' · Dif ' + diffStr + '</div></div>'
        : '<div class="q-kpi"><div class="k-lbl">Games F/C</div><div class="k-val">' + s.gf + ' - ' + s.gc + '</div><div class="k-sub">Dif ' + diffStr + ' · Prom ' + s.avgGf.toFixed(1) + '</div></div>');

    summaryEl.innerHTML =
      '<div class="q-hero">' +
        '<div class="q-hero-top">' +
          '<div>' +
            '<div class="q-hero-name">' + escapeHtml(report.competitor.name) + '</div>' +
            '<div class="q-hero-sub">' + escapeHtml(subParts.join(' · ')) + '</div>' +
          '</div>' +
          '<div class="q-rank-chip">' + escapeHtml(rankChipText) + '</div>' +
        '</div>' +
        '<div class="q-kpis">' +
          '<div class="q-kpi pending"><div class="k-lbl">Juegos pendientes</div><div class="k-val">' + s.pendingCount + '</div><div class="k-sub">de ' + s.totalScheduled + ' totales</div></div>' +
          '<div class="q-kpi done"><div class="k-lbl">Juegos realizados</div><div class="k-val">' + s.completedCount + '</div><div class="k-sub">PJ ranking: ' + s.pj + '</div></div>' +
          '<div class="q-kpi"><div class="k-lbl">Balance (G-E-P)</div><div class="k-val">' + s.wins + '-' + s.draws + '-' + s.losses + '</div><div class="k-sub">Efectividad: ' + s.winRate + '%</div></div>' +
          fourthKpi +
        '</div>' +
      '</div>';

    // Contenido según sub-sección seleccionada
    let outHtml = '';

    if (querySection === 'pending') {
      outHtml += '<div class="q-section-head"><span>⏳ Juegos pendientes (' + report.pending.length + ')</span></div>';
      if (report.pending.length === 0) {
        outHtml += '<div class="card empty-state"><div class="es-title">Sin juegos pendientes</div><div class="note">' + escapeHtml(report.competitor.name) + ' ya completó todos sus partidos programados.</div></div>';
      } else {
        outHtml += '<div class="q-match-list">' + report.pending.map((m) => renderQueryMatchCard(m, false)).join('') + '</div>';
      }
      if (report.restingRounds.length > 0) {
        outHtml += '<div class="card" style="margin-top:10px;"><div class="note" style="margin:0;">🪑 <b>Descansos:</b> ' +
          report.restingRounds.map((r) => escapeHtml(r.roundLabel + (r.time ? (' (' + r.time + ')') : ''))).join(', ') +
        '</div></div>';
      }
    } else if (querySection === 'done') {
      outHtml += '<div class="q-section-head"><span>✅ Juegos realizados (' + report.completed.length + ')</span></div>';
      if (report.completed.length === 0) {
        outHtml += '<div class="card empty-state"><div class="es-title">Aún no hay juegos realizados</div><div class="note">Cuando se carguen marcadores aparecerán aquí con su resultado.</div></div>';
      } else {
        outHtml += '<div class="q-match-list">' + report.completed.map((m) => renderQueryMatchCard(m, true)).join('') + '</div>';
      }
      if (report.byes.length > 0) {
        outHtml += '<div class="card" style="margin-top:10px;"><div class="note" style="margin:0;">🎟️ <b>Avances por BYE:</b> ' +
          report.byes.map((b) => escapeHtml(b.roundLabel)).join(', ') +
        '</div></div>';
      }
    } else {
      // Vista completa: Resultados y resumen + próximos juegos pendientes
      outHtml += '<div class="card"><h2>📊 Tabla de resultados</h2>';
      if (report.completed.length === 0) {
        outHtml += '<div class="note">Todavía no se han registrado resultados para ' + escapeHtml(report.competitor.name) + '.</div>';
      } else {
        outHtml += '<div class="table-wrap"><table class="rank"><thead><tr>' +
          '<th>Ronda</th>' +
          (!report.isPair ? '<th>Compañero</th>' : '') +
          '<th>Rival</th>' +
          '<th class="num">Marcador</th>' +
          '<th class="num">Res.</th>' +
          '</tr></thead><tbody>';
        report.completed.forEach((m) => {
          const badge = m.outcome === 'win'
            ? '<span class="q-outcome win">G</span>'
            : (m.outcome === 'loss' ? '<span class="q-outcome loss">P</span>' : '<span class="q-outcome draw">E</span>');
          outHtml += '<tr>' +
            '<td>' + escapeHtml(m.roundLabel) + (m.court ? ('<div class="note" style="margin:0;font-size:10px;">' + escapeHtml(m.court) + '</div>') : '') + '</td>' +
            (!report.isPair ? ('<td>' + escapeHtml(m.partnerName || '-') + '</td>') : '') +
            '<td>' + escapeHtml(m.oppTeamName) + (m.isFiller ? ' <span class="note">(Relleno)</span>' : '') + '</td>' +
            '<td class="num"><b>' + escapeHtml(m.scoreText) + '</b></td>' +
            '<td class="num">' + badge + '</td>' +
            '</tr>';
        });
        outHtml += '</tbody></table></div>';
        outHtml += '<div class="note" style="margin-top:8px;">Totales ranking: <b>PJ ' + s.pj + '</b> · PG ' + s.wins + ' · PE ' + s.draws + ' · PP ' + s.losses +
          ' · GF/GC ' + s.gf + '-' + s.gc + ' (' + diffStr + ')' +
          (!report.isDraw ? (' · Ratio ' + Ranking.formatRatio(s.ratio)) : '') + '.</div>';
      }
      outHtml += '</div>';

      outHtml += '<div class="q-section-head"><span>⏳ Próximos juegos pendientes (' + report.pending.length + ')</span></div>';
      if (report.pending.length === 0) {
        outHtml += '<div class="card"><div class="note" style="margin:0;">✅ No quedan juegos pendientes para ' + escapeHtml(report.competitor.name) + '.</div></div>';
      } else {
        outHtml += '<div class="q-match-list">' + report.pending.map((m) => renderQueryMatchCard(m, false)).join('') + '</div>';
      }

      if (report.restingRounds.length > 0) {
        outHtml += '<div class="card" style="margin-top:10px;"><div class="note" style="margin:0;">🪑 <b>Rondas de descanso:</b> ' +
          report.restingRounds.map((r) => escapeHtml(r.roundLabel + (r.time ? (' (' + r.time + ')') : ''))).join(', ') +
        '</div></div>';
      }
    }

    matchesEl.innerHTML = outHtml;
  }

  function openConsultaForCompetitor(compId) {
    querySearchText = '';
    queryCompetitorId = compId;
    querySection = 'all';
    activateTab('consulta');
    renderConsulta();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ============ Modal: Compartir QR y Link en vivo (Solo Lectura / WhatsApp) ============ */
  async function openShareLiveModal() {
    const t = activeTournament();
    if (!t) {
      showToast('Crea o selecciona un torneo primero.', 'err');
      return;
    }

    const prog = computeProgress(t);
    const subtitle = modeLabel(t, true) + ' · ' + prog.done + '/' + prog.total + ' partidos';

    openModal(
      '<h3>📱 Compartir vista en vivo (Solo lectura)</h3>' +
      '<div class="note">Cualquier persona que escanee este QR o abra el link podrá ver el <b>calendario</b>, <b>consultar sus juegos</b> y el <b>ranking</b> sin poder modificar nada.</div>' +
      '<div class="qr-canvas-wrap">' +
        '<canvas id="liveQrCanvas" width="240" height="240"></canvas>' +
        '<div class="qr-caption" id="liveQrCaption">Generando código QR...</div>' +
      '</div>' +
      '<div id="liveLocalWarn" class="qr-warn hidden"></div>' +
      '<div class="actions" style="margin-top:8px;">' +
        '<button type="button" class="btn-whatsapp" id="btnLiveSendWa">💬 Enviar por WhatsApp</button>' +
        '<button type="button" id="btnLiveCopyLink">📋 Copiar link</button>' +
      '</div>' +
      '<div class="actions" style="margin-top:6px;">' +
        '<button type="button" class="secondary" id="btnLiveDownloadQr">⬇️ Descargar QR (PNG)</button>' +
        '<button type="button" class="secondary" id="btnLivePreviewRo">👁️ Probar solo lectura</button>' +
      '</div>' +
      '<label class="field-lbl" for="liveShareLinkInput">Enlace compartible (solo lectura)</label>' +
      '<div class="qr-link-row">' +
        '<input type="text" id="liveShareLinkInput" readonly value="">' +
      '</div>' +
      '<details class="qr-details" id="liveBaseUrlDetails">' +
        '<summary>🌐 URL pública de la app (si abres localmente)</summary>' +
        '<div class="note" style="margin-bottom:6px;">Si abres el archivo desde tu PC (<code>file://</code> o <code>localhost</code>), pega aquí la URL pública donde subiste la app (GitHub Pages, Netlify o IP de tu red local) para que el QR funcione en otros celulares.</div>' +
        '<input type="text" id="liveBaseUrlInput" placeholder="Ej: https://tu-club.github.io/torneo-padel/" value="' + escapeHtml(prefs.publicBaseUrl || '') + '">' +
        '<div class="actions" style="margin-top:6px;"><button type="button" class="small secondary" id="btnApplyBaseUrl">Aplicar URL base</button></div>' +
      '</details>' +
      '<details class="qr-details" id="liveAutoSyncDetails"' + (t.liveSyncEnabled ? ' open' : '') + '>' +
        '<summary>⚡ Actualización automática en vivo (opcional)</summary>' +
        '<div class="note" style="margin-bottom:6px;">El link instantáneo ya funciona sin servidor (muestra los datos actuales). Si deseas que un <b>mismo QR/link se actualice solo</b> en los celulares mientras cargas marcadores, conecta una URL de Firebase Realtime Database (plan gratuito) o un endpoint JSON con permiso PUT/GET.</div>' +
        '<label class="field-lbl" style="margin-top:4px;">URL de Firebase RTDB / Endpoint JSON</label>' +
        '<input type="text" id="liveSyncUrlInput" placeholder="https://tu-proyecto-default-rtdb.firebaseio.com" value="' + escapeHtml(prefs.liveSyncUrl || '') + '">' +
        '<div class="actions" style="margin-top:8px;">' +
          '<button type="button" class="small accent" id="btnEnableLiveSync">📡 Publicar sala en vivo</button>' +
          (t.liveSyncEnabled ? '<button type="button" class="small secondary" id="btnDisableLiveSync">Usar link instantáneo</button>' : '') +
        '</div>' +
        '<div class="note" id="liveSyncStatus" style="margin-top:6px;"></div>' +
      '</details>' +
      '<div class="modal-actions">' +
        '<button type="button" class="secondary" id="mCloseLive">Cerrar</button>' +
      '</div>',
      async (box, close) => {
        let currentShareUrl = '';
        let currentIsLiveAuto = false;

        const rebuildQrAndLink = async () => {
          const baseInfo = Share.resolveBaseUrl(prefs.publicBaseUrl);
          const warnEl = box.querySelector('#liveLocalWarn');
          const detailsEl = box.querySelector('#liveBaseUrlDetails');
          if (baseInfo.isLocalWarning) {
            warnEl.classList.remove('hidden');
            warnEl.innerHTML = baseInfo.isFile
              ? '⚠️ Estás abriendo la app como archivo local (<code>file://</code>). Para que otros celulares puedan abrir el QR/link desde WhatsApp, aloja esta carpeta (ej. GitHub Pages / Netlify / red Wi-Fi) e ingresa la URL pública abajo.'
              : 'ℹ️ Estás en <code>localhost</code>. Para compartir con otros celulares, usa la IP de tu Wi-Fi o la URL pública donde alojes la app.';
            detailsEl.open = true;
          } else {
            warnEl.classList.add('hidden');
          }

          if (t.liveSyncEnabled && prefs.liveSyncUrl) {
            currentShareUrl = Share.buildLiveRoomUrl(baseInfo.url, prefs.liveSyncUrl, t.id);
            currentIsLiveAuto = true;
          } else {
            const token = await Share.encodeViewState(t);
            currentShareUrl = Share.buildViewUrl(baseInfo.url, token);
            currentIsLiveAuto = false;
          }

          const inp = box.querySelector('#liveShareLinkInput');
          inp.value = currentShareUrl;

          const canvas = box.querySelector('#liveQrCanvas');
          const caption = box.querySelector('#liveQrCaption');
          try {
            const qr = QR.renderToCanvas(canvas, currentShareUrl, { size: 240, ecLevel: 'M' });
            caption.textContent = (currentIsLiveAuto ? '📡 Sala en vivo automática' : '👁️ Snapshot solo lectura') +
              ' · QR v' + qr.version + ' (' + currentShareUrl.length + ' chars)';
          } catch (err) {
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            caption.textContent = '⚠️ Enlace demasiado largo para QR (' + currentShareUrl.length + ' chars). Usa "Enviar por WhatsApp" o "Sala en vivo".';
          }
        };

        await rebuildQrAndLink();

        box.querySelector('#liveShareLinkInput').addEventListener('click', (e) => e.target.select());

        box.querySelector('#btnLiveCopyLink').addEventListener('click', async () => {
          const inp = box.querySelector('#liveShareLinkInput');
          inp.select();
          try {
            await navigator.clipboard.writeText(currentShareUrl);
            showToast('Link solo lectura copiado al portapapeles.', 'ok');
          } catch (e) {
            document.execCommand('copy');
            showToast('Link copiado.', 'ok');
          }
        });

        box.querySelector('#btnLiveSendWa').addEventListener('click', async () => {
          const msg = Share.buildLiveShareMessage(t, currentShareUrl, currentIsLiveAuto);
          const waUrl = Share.buildWhatsAppUrl(msg);
          window.open(waUrl, '_blank', 'noopener');
          try { await navigator.clipboard.writeText(msg); } catch (e) {}
          showToast('Abriendo WhatsApp con el enlace solo lectura.', 'ok');
        });

        box.querySelector('#btnLiveDownloadQr').addEventListener('click', () => {
          try {
            Share.exportQrCardPng(t, currentShareUrl, subtitle);
            showToast('Tarjeta QR descargada como imagen PNG.', 'ok');
          } catch (err) {
            showToast(err.message || 'No se pudo generar la imagen QR.', 'err');
          }
        });

        box.querySelector('#btnLivePreviewRo').addEventListener('click', async () => {
          try {
            const token = await Share.encodeViewState(t);
            const decoded = await Share.decodeViewState(token);
            close();
            if (tvModeOpen) {
              tvModeOpen = false;
              document.getElementById('tvOverlay').classList.add('hidden');
            }
            enterViewerMode(decoded.tournament, decoded.sharedAt, null);
            showToast('Vista previa solo lectura activada. Toca "Abrir mi app" para volver.', 'info');
          } catch (err) {
            showToast('No se pudo abrir la vista previa.', 'err');
          }
        });

        box.querySelector('#btnApplyBaseUrl').addEventListener('click', async () => {
          prefs.publicBaseUrl = box.querySelector('#liveBaseUrlInput').value.trim();
          Store.savePrefs(prefs);
          await rebuildQrAndLink();
          showToast('URL base actualizada y QR regenerado.', 'ok');
        });

        box.querySelector('#btnEnableLiveSync').addEventListener('click', async () => {
          const urlVal = box.querySelector('#liveSyncUrlInput').value.trim();
          const stEl = box.querySelector('#liveSyncStatus');
          if (!urlVal || !/^https?:\/\//i.test(urlVal)) {
            stEl.textContent = 'Ingresa una URL válida que comience con https://';
            return;
          }
          stEl.textContent = 'Publicando torneo en vivo...';
          try {
            await Share.pushLiveSnapshot(urlVal, t.id, t);
            prefs.liveSyncUrl = urlVal;
            Store.savePrefs(prefs);
            t.liveSyncEnabled = true;
            Store.saveApp(app);
            stEl.textContent = '✅ Sala en vivo publicada. Los cambios futuros se subirán automáticamente.';
            await rebuildQrAndLink();
            showToast('Sala en vivo activada.', 'ok');
          } catch (err) {
            stEl.textContent = '❌ ' + (err.message || 'Error al publicar en el servidor.');
          }
        });

        const disBtn = box.querySelector('#btnDisableLiveSync');
        if (disBtn) {
          disBtn.addEventListener('click', async () => {
            t.liveSyncEnabled = false;
            Store.saveApp(app);
            await rebuildQrAndLink();
            showToast('Volviste al modo de enlace instantáneo (sin servidor).', 'info');
          });
        }

        box.querySelector('#mCloseLive').addEventListener('click', close);
      }
    );
  }

  function renderAll() {
    if (!readOnlyMode) {
      renderTournamentSelector();
      renderTournamentList();
      renderNewFormatSummary();
      renderPlayersGrid();
    }
    renderMetricsAndProgress();
    const t = activeTournament();
    if (t) renderPlayerFilterOptions(t);
    renderCalendario();
    renderConsulta();
    renderRanking();
    if (tvModeOpen) renderTvOverlay();
  }

  /* ============ Modales de utilidades (Pegar lista, Canchas/Hora, Playoffs) ============ */
  document.getElementById('btnPastePlayers').addEventListener('click', () => {
    const t = activeTournament();
    if (!t) return;
    const total = t.N;
    const curList = [];
    for (let i = 1; i <= total; i++) curList.push(t.players[i]);
    openModal(
      '<h3>Pegar lista de ' + (t.mode === 'draw' ? 'parejas' : 'jugadores') + '</h3>' +
      '<div class="note" style="margin-bottom:8px;">Escribe o pega un nombre por línea (ideal desde WhatsApp). Se limpian numeraciones automáticamente. Se asignarán hasta ' + total + ' nombres.</div>' +
      '<textarea id="pasteArea" class="sync-box" style="min-height:170px;">' + escapeHtml(curList.join('\n')) + '</textarea>' +
      '<div class="modal-actions">' +
        '<button type="button" class="secondary" id="mCancel">Cancelar</button>' +
        '<button type="button" id="mApply">Aplicar lista</button>' +
      '</div>',
      (box, close) => {
        const ta = box.querySelector('#pasteArea');
        setTimeout(() => { ta.focus(); ta.select(); }, 30);
        box.querySelector('#mCancel').addEventListener('click', close);
        box.querySelector('#mApply').addEventListener('click', () => {
          const lines = ta.value
            .split(/\r?\n/)
            .map((l) => l.replace(/^\s*[-•*]?\s*\d*[\.\)\-:]?\s*/, '').trim())
            .filter(Boolean);
          if (lines.length === 0) { showToast('No se encontraron nombres válidos.', 'err'); return; }
          const fallback = t.mode === 'draw' ? 'Pareja ' : 'Jugador ';
          for (let i = 1; i <= total; i++) {
            t.players[i] = lines[i - 1] || (fallback + i);
          }
          persistApp();
          close();
          renderAll();
          showToast('Se cargaron ' + Math.min(lines.length, total) + ' nombres.', 'ok');
        });
      }
    );
  });

  document.getElementById('btnShufflePlayers').addEventListener('click', async () => {
    const t = activeTournament();
    if (!t) return;
    const prog = computeProgress(t);
    if (prog.done > 0) {
      const ok = await confirmDialog('Mezclar jugadores', 'Ya hay ' + prog.done + ' partido(s) cargados. Mezclar los nombres cambiará quién aparece en los partidos ya registrados. ¿Continuar?', 'Mezclar igual', true);
      if (!ok) return;
    }
    const arr = [];
    for (let i = 1; i <= t.N; i++) arr.push(t.players[i]);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    for (let i = 1; i <= t.N; i++) t.players[i] = arr[i - 1];
    persistApp();
    renderAll();
    showToast('Orden mezclado aleatoriamente.', 'ok');
  });

  document.getElementById('btnEditScheduleMeta').addEventListener('click', () => {
    const t = activeTournament();
    if (!t) return;
    let courtsHtml = '';
    for (let c = 1; c <= t.courts; c++) {
      courtsHtml +=
        '<label class="field-lbl">Nombre de Cancha ' + c + '</label>' +
        '<input type="text" class="court-name-inp" data-c="' + c + '" value="' + escapeHtml((t.courtNames && t.courtNames[c]) || '') + '" placeholder="Cancha ' + c + ' (ej. Central Techada)">';
    }
    openModal(
      '<h3>Canchas y horarios</h3>' +
      '<div class="form-grid">' +
        '<div><label class="field-lbl">Hora de inicio</label><input type="time" id="editStartTime" value="' + escapeHtml(t.startTime || '') + '"></div>' +
        '<div><label class="field-lbl">Minutos / ronda</label><input type="number" id="editRoundMins" min="5" max="180" value="' + (t.roundMinutes || 25) + '" style="width:100%;"></div>' +
      '</div>' +
      courtsHtml +
      '<div class="modal-actions">' +
        '<button type="button" class="secondary" id="mCancel">Cancelar</button>' +
        '<button type="button" id="mSave">Guardar</button>' +
      '</div>',
      (box, close) => {
        box.querySelector('#mCancel').addEventListener('click', close);
        box.querySelector('#mSave').addEventListener('click', () => {
          t.startTime = box.querySelector('#editStartTime').value;
          t.roundMinutes = Math.max(5, Number(box.querySelector('#editRoundMins').value) || 25);
          t.courtNames = t.courtNames || {};
          box.querySelectorAll('.court-name-inp').forEach((inp) => {
            t.courtNames[inp.dataset.c] = inp.value.trim();
          });
          persistApp();
          resetTimerToTournament();
          close();
          renderAll();
          showToast('Canchas y horarios actualizados.', 'ok');
        });
      }
    );
  });

  // Generar Fase Final (Draw Oro / Plata) desde Grupos o Tabla General
  document.getElementById('btnOpenPlayoffModal').addEventListener('click', () => {
    const t = activeTournament();
    if (!t || t.mode === 'draw') return;
    const numGroups = t.groups || 1;
    const isPairs = t.inscription === 'pairs';
    openModal(
      '<h3>🏆 Generar Fase Final (Draw)</h3>' +
      '<div class="note" style="margin-bottom:8px;">Crea un nuevo torneo de eliminación directa tomando las posiciones actuales de <b>' + escapeHtml(t.name) + '</b>.</div>' +
      '<label class="field-lbl">Cuadro a generar</label>' +
      '<select id="pfTier">' +
        '<option value="gold">Cuadro Oro (mejores clasificados)</option>' +
        '<option value="silver">Cuadro Plata / Consolación (resto)</option>' +
        '<option value="both">Ambos (crear Oro + Plata)</option>' +
      '</select>' +
      (numGroups > 1
        ? ('<label class="field-lbl">Clasificados por grupo para Oro</label><select id="pfPerGroup"><option value="1">Top 1 por grupo</option><option value="2" selected>Top 2 por grupo</option><option value="3">Top 3 por grupo</option><option value="4">Top 4 por grupo</option></select>')
        : ('<label class="field-lbl">Clasificados totales para Oro</label><select id="pfTotal"><option value="4">Top 4</option><option value="8" selected>Top 8</option><option value="16">Top 16</option></select>')) +
      (!isPairs
        ? '<label style="display:flex;align-items:center;gap:6px;margin-top:8px;font-size:12.5px;cursor:pointer;"><input type="checkbox" id="pfPairUp" checked style="width:auto;"> Armar parejas sembradas (1º+último, 2º+penúltimo...)</label>'
        : '') +
      '<label class="field-lbl">Formato de partido del Draw</label>' +
      '<select id="pfFormat">' +
        '<option value="simple">Score simple</option>' +
        '<option value="oneSet">1 Set a 6 games</option>' +
        '<option value="short"' + (t.setFormat === 'short' ? ' selected' : '') + '>2 Short sets a 4 + Super TB</option>' +
        '<option value="regular"' + (t.mode === 'regular' && t.setFormat !== 'short' ? ' selected' : '') + '>2 Sets a 6 + Super TB</option>' +
      '</select>' +
      '<label style="display:flex;align-items:center;gap:6px;margin-top:8px;font-size:12.5px;cursor:pointer;"><input type="checkbox" id="pfThird" checked style="width:auto;"> Incluir partido por el 3er puesto</label>' +
      '<div class="modal-actions">' +
        '<button type="button" class="secondary" id="mCancel">Cancelar</button>' +
        '<button type="button" class="accent" id="mCreate">Generar cuadro</button>' +
      '</div>',
      (box, close) => {
        box.querySelector('#mCancel').addEventListener('click', close);
        box.querySelector('#mCreate').addEventListener('click', () => {
          const tier = box.querySelector('#pfTier').value;
          const perGroup = box.querySelector('#pfPerGroup') ? Number(box.querySelector('#pfPerGroup').value) : 2;
          const totalQualifiers = box.querySelector('#pfTotal') ? Number(box.querySelector('#pfTotal').value) : 8;
          const pairUpIndividuals = box.querySelector('#pfPairUp') ? box.querySelector('#pfPairUp').checked : false;
          const drawFormat = box.querySelector('#pfFormat').value;
          const thirdPlace = box.querySelector('#pfThird').checked;

          const tiers = tier === 'both' ? ['gold', 'silver'] : [tier];
          if (app.order.length + tiers.length > Store.MAX_TOURNAMENTS) {
            showToast('No hay espacio suficiente (máx. ' + Store.MAX_TOURNAMENTS + ' torneos).', 'err');
            return;
          }

          let firstCreatedId = null;
          for (const tr of tiers) {
            const res = Draw.buildDrawFromStandings(t, { tier: tr, perGroup, totalQualifiers, pairUpIndividuals, drawFormat, thirdPlace });
            if (!res.ok) {
              showToast((tr === 'silver' ? 'Cuadro Plata: ' : 'Cuadro Oro: ') + res.msg, 'err');
              continue;
            }
            app.tournaments[res.tournament.id] = res.tournament;
            app.order.push(res.tournament.id);
            if (!firstCreatedId) firstCreatedId = res.tournament.id;
          }

          if (firstCreatedId) {
            app.activeId = firstCreatedId;
            persistApp();
            close();
            renderAll();
            document.querySelector('.tab[data-tab="calendario"]').click();
            showToast('¡Fase Final generada correctamente!', 'ok');
          }
        });
      }
    );
  });

  /* ============ Eventos globales ============ */
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      activateTab(tab.dataset.tab);
      if (tab.dataset.tab === 'consulta') renderConsulta();
    });
  });

  // Eventos del módulo de Consulta
  document.getElementById('querySearchInput').addEventListener('input', (e) => {
    querySearchText = e.target.value;
    renderConsulta();
  });

  document.getElementById('queryCompetitorSelect').addEventListener('change', (e) => {
    queryCompetitorId = e.target.value;
    renderConsulta();
  });

  document.getElementById('querySectionPills').addEventListener('click', (e) => {
    const pill = e.target.closest('.pill');
    if (!pill) return;
    querySection = pill.dataset.qsec || 'all';
    renderConsulta();
  });

  document.getElementById('btnShareQueryWa').addEventListener('click', async () => {
    const t = activeTournament();
    if (!t || !queryCompetitorId) return;
    const report = Query.getCompetitorReport(t, queryCompetitorId);
    if (!report) return;
    const text = Query.buildCompetitorWhatsAppText(t, report);
    const res = await Share.shareOrCopyText(t.name + ' - ' + report.competitor.name, text);
    if (res.ok && res.method === 'clipboard') showToast('Consulta copiada para pegar en WhatsApp.', 'ok');
  });

  // Clic en un jugador / pareja desde el Ranking para saltar directo a su ficha en Consulta
  document.getElementById('rankingContainer').addEventListener('click', (e) => {
    const btn = e.target.closest('.rank-name-link');
    if (!btn || !btn.dataset.queryId) return;
    openConsultaForCompetitor(btn.dataset.queryId);
  });

  // Botones para compartir QR / Link en vivo (solo lectura)
  document.getElementById('btnShareLive').addEventListener('click', () => openShareLiveModal());
  document.getElementById('btnLiveFromCal').addEventListener('click', () => openShareLiveModal());
  document.getElementById('btnLiveFromRank').addEventListener('click', () => openShareLiveModal());

  // Botones del banner de Modo Solo Lectura
  document.getElementById('btnViewerRefresh').addEventListener('click', () => refreshLiveViewer(false));
  document.getElementById('btnExitViewer').addEventListener('click', () => exitViewerMode());

  document.getElementById('btnGoCreateFromCal').addEventListener('click', () => {
    document.querySelector('.tab[data-tab="config"]').click();
    document.getElementById('newTournamentName').focus();
  });

  document.getElementById('tournamentSelector').addEventListener('change', (e) => switchTournament(e.target.value));
  document.getElementById('chkShowArchived').addEventListener('change', (e) => {
    showArchived = e.target.checked;
    renderTournamentSelector();
    renderTournamentList();
  });

  ['newPlayerCount', 'newCourtCount', 'newMode', 'newGroups', 'newGames', 'newSetFormat', 'newInscription', 'newDrawFormat', 'newThirdPlace', 'newStartTime', 'newRoundMinutes']
    .forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', renderNewFormatSummary);
    });

  document.getElementById('btnCreateTournament').addEventListener('click', () => {
    const statusEl = document.getElementById('createStatus');
    if (app.order.length >= Store.MAX_TOURNAMENTS) {
      statusEl.textContent = 'Ya tienes ' + Store.MAX_TOURNAMENTS + ' torneos guardados. Elimina uno primero.';
      return;
    }
    const mode = document.getElementById('newMode').value;
    const N = Number(document.getElementById('newPlayerCount').value);
    const courts = Number(document.getElementById('newCourtCount').value);
    const inscription = document.getElementById('newInscription').value;
    const groups = (mode === 'americano' || mode === 'regular') ? Number(document.getElementById('newGroups').value) : 1;
    const pairMode = (mode !== 'draw') && inscription === 'pairs';
    if (groups > 1 && !Scheduler.groupsFeasible(N, groups, pairMode)) {
      statusEl.textContent = Scheduler.groupsError(N, groups, pairMode);
      return;
    }

    const critVal = document.getElementById('newRankingCriteria').value;
    const rankingCriteria = critVal === 'points2' ? 'points' : critVal;
    const pointsScheme = critVal === 'points2' ? '2-1-0' : '3-1-0';

    const t = Store.makeTournament({
      name: document.getElementById('newTournamentName').value.trim() || ('Torneo ' + (app.order.length + 1)),
      mode,
      N,
      courts,
      groups,
      games: Number(document.getElementById('newGames').value),
      setFormat: document.getElementById('newSetFormat').value,
      drawFormat: document.getElementById('newDrawFormat').value,
      thirdPlace: document.getElementById('newThirdPlace').checked,
      inscription,
      startTime: document.getElementById('newStartTime').value,
      roundMinutes: Number(document.getElementById('newRoundMinutes').value),
      rankingCriteria,
      pointsScheme
    });

    app.tournaments[t.id] = t;
    app.order.push(t.id);
    app.activeId = t.id;
    persistApp();
    statusEl.textContent = '';
    document.getElementById('newTournamentName').value = '';
    resetTimerToTournament();
    renderAll();
    document.querySelector('.tab[data-tab="calendario"]').click();
    showToast('Torneo "' + t.name + '" creado.', 'ok');
  });

  document.getElementById('btnResetScores').addEventListener('click', async () => {
    const t = activeTournament();
    if (!t) return;
    const ok = await confirmDialog('Borrar resultados', '¿Borrar todos los marcadores de "' + t.name + '"? (Mantiene jugadores y calendario).', 'Borrar resultados', true);
    if (!ok) return;
    Object.keys(t.scores).forEach((key) => { t.scores[key] = Scoring.emptyScore(t.mode, t.drawFormat); });
    persistApp();
    renderAll();
    showToast('Resultados reiniciados.', 'info');
  });

  // Filtros de calendario
  document.getElementById('roundFilterPills').addEventListener('click', (e) => {
    const pill = e.target.closest('.pill');
    if (!pill) return;
    roundFilter = pill.dataset.filter;
    document.querySelectorAll('#roundFilterPills .pill').forEach((p) => p.classList.toggle('active', p === pill));
    renderCalendario();
  });

  document.getElementById('playerFilterSelect').addEventListener('change', (e) => {
    playerFilter = e.target.value;
    renderCalendario();
  });

  // Switcher vista Draw (Árbol / Lista)
  document.getElementById('drawViewBar').addEventListener('click', (e) => {
    const pill = e.target.closest('.pill');
    if (!pill) return;
    prefs.drawView = pill.dataset.dview;
    Store.savePrefs(prefs);
    document.querySelectorAll('#drawViewBar .pill').forEach((p) => p.classList.toggle('active', p === pill));
    renderCalendario();
  });

  // Mexicano: siguiente ronda
  document.getElementById('btnNextMexicanoRound').addEventListener('click', () => {
    const t = activeTournament();
    if (!t || t.mode !== 'mexicano') return;
    const res = Store.addMexicanoNextRound(t);
    if (!res.ok) { showToast(res.msg, 'err'); return; }
    persistApp();
    renderAll();
    showToast('Ronda ' + (res.roundIndex + 1) + ' generada según el ranking actual.', 'ok');
  });

  // Ranking controles en vivo
  document.getElementById('liveCriteriaSelect').addEventListener('change', (e) => {
    const t = activeTournament();
    if (!t) return;
    t.rankingCriteria = e.target.value;
    persistApp();
    renderRanking();
    if (tvModeOpen) renderTvOverlay();
  });

  document.getElementById('chkFillerCounts').addEventListener('change', (e) => {
    const t = activeTournament();
    if (!t) return;
    t.fillerCountsForRepeater = e.target.checked;
    persistApp();
    renderMetricsAndProgress();
    renderRanking();
  });

  // PDF, PNG y WhatsApp
  document.getElementById('btnPdfSchedule').addEventListener('click', () => Print.printSchedule(activeTournament()));
  document.getElementById('btnPdfRanking').addEventListener('click', () => Print.printRanking(activeTournament()));
  document.getElementById('btnPngRanking').addEventListener('click', () => {
    const t = activeTournament();
    if (!t) return;
    Share.exportRankingPng(t);
    showToast('Imagen PNG del ranking descargada.', 'ok');
  });

  document.getElementById('btnShareSchedule').addEventListener('click', async () => {
    const t = activeTournament();
    if (!t) return;
    const onlyCur = (roundFilter === 'current' && t.mode !== 'draw') ? findCurrentRoundIndex(t) : null;
    const text = Share.buildScheduleText(t, onlyCur);
    const res = await Share.shareOrCopyText(t.name + ' - Calendario', text);
    if (res.ok && res.method === 'clipboard') showToast('Calendario copiado para pegar en WhatsApp.', 'ok');
  });

  document.getElementById('btnShareRanking').addEventListener('click', async () => {
    const t = activeTournament();
    if (!t) return;
    const text = Share.buildRankingText(t);
    const res = await Share.shareOrCopyText(t.name + ' - Ranking', text);
    if (res.ok && res.method === 'clipboard') showToast('Ranking copiado para pegar en WhatsApp.', 'ok');
  });

  /* ============ Sincronizar y Respaldo JSON ============ */
  document.getElementById('btnExport').addEventListener('click', async () => {
    const t = activeTournament();
    const st = document.getElementById('exportStatus');
    if (!t) { st.textContent = 'No hay torneo activo para exportar.'; return; }
    const code = await Share.encodeState(t);
    const box = document.getElementById('exportBox');
    box.value = code;
    box.classList.remove('hidden');
    document.getElementById('exportActions').classList.remove('hidden');
    st.textContent = 'Código comprimido generado (' + code.length + ' caracteres) para "' + t.name + '".';
  });

  document.getElementById('btnCopyExport').addEventListener('click', async () => {
    const box = document.getElementById('exportBox');
    box.select();
    try {
      await navigator.clipboard.writeText(box.value);
      showToast('Código copiado al portapapeles.', 'ok');
    } catch (e) {
      document.execCommand('copy');
      showToast('Texto seleccionado para copiar.', 'info');
    }
  });

  document.getElementById('btnShareCode').addEventListener('click', async () => {
    const t = activeTournament();
    const box = document.getElementById('exportBox');
    if (!box.value) return;
    const res = await Share.shareOrCopyText((t ? t.name : 'Torneo') + ' (código)', box.value);
    if (res.ok && res.method === 'clipboard') showToast('Código copiado al portapapeles.', 'ok');
  });

  document.getElementById('btnExportJsonFile').addEventListener('click', () => {
    const t = activeTournament();
    if (!t) { showToast('No hay torneo activo.', 'err'); return; }
    const safe = t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'torneo';
    Share.downloadJson(t, safe + '.padel.json');
    showToast('Archivo JSON descargado.', 'ok');
  });

  async function importTournamentObject(parsed) {
    const st = document.getElementById('importStatus');
    if (!Share.isValidTournament(parsed)) {
      st.textContent = 'Los datos no corresponden a un torneo válido.';
      return;
    }
    Store.normalizeTournament(parsed);
    const existingIdx = app.order.findIndex((id) => app.tournaments[id].name === parsed.name);
    if (existingIdx >= 0) {
      const ok = await confirmDialog('Reemplazar torneo', 'Ya tienes un torneo llamado "' + parsed.name + '". ¿Reemplazarlo con los datos recibidos?', 'Reemplazar', false);
      if (!ok) return;
      const oldId = app.order[existingIdx];
      parsed.id = oldId;
      app.tournaments[oldId] = parsed;
      app.activeId = oldId;
    } else {
      if (app.order.length >= Store.MAX_TOURNAMENTS) {
        st.textContent = 'Ya tienes ' + Store.MAX_TOURNAMENTS + ' torneos guardados. Elimina uno primero.';
        return;
      }
      if (!parsed.id || app.tournaments[parsed.id]) {
        parsed.id = 't' + Date.now() + Math.floor(Math.random() * 10000);
      }
      app.tournaments[parsed.id] = parsed;
      app.order.push(parsed.id);
      app.activeId = parsed.id;
    }
    persistApp();
    renderAll();
    st.textContent = 'Torneo "' + parsed.name + '" importado correctamente.';
    document.getElementById('importBox').value = '';
    showToast('Torneo importado.', 'ok');
  }

  document.getElementById('btnImport').addEventListener('click', async () => {
    const raw = document.getElementById('importBox').value;
    const st = document.getElementById('importStatus');
    if (!raw.trim()) { st.textContent = 'Pega primero el código recibido.'; return; }
    try {
      const parsed = await Share.decodeState(raw);
      await importTournamentObject(parsed);
    } catch (e) {
      st.textContent = 'El código no es válido o está incompleto.';
    }
  });

  document.getElementById('btnImportJsonFile').addEventListener('click', () => {
    document.getElementById('fileImportInput').click();
  });

  document.getElementById('fileImportInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = await Share.decodeState(reader.result);
        await importTournamentObject(parsed);
      } catch (err) {
        showToast('No se pudo leer el archivo seleccionado.', 'err');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  document.getElementById('btnBackupAll').addEventListener('click', () => {
    const stamp = new Date().toISOString().slice(0, 10);
    Share.downloadJson({ version: 2, exportedAt: new Date().toISOString(), app }, 'respaldo-torneos-padel-' + stamp + '.json');
    showToast('Respaldo completo descargado.', 'ok');
  });

  document.getElementById('btnRestoreAll').addEventListener('click', () => {
    document.getElementById('fileRestoreAllInput').click();
  });

  document.getElementById('fileRestoreAllInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const data = JSON.parse(reader.result);
        const restored = data && data.app && data.app.tournaments ? data.app : (data && data.tournaments ? data : null);
        if (!restored || !Array.isArray(restored.order)) {
          showToast('Archivo de respaldo no válido.', 'err');
          return;
        }
        const ok = await confirmDialog('Restaurar respaldo completo', 'Esto reemplazará tus torneos actuales con ' + restored.order.length + ' torneo(s) del respaldo. ¿Continuar?', 'Restaurar', true);
        if (!ok) return;
        restored.order = restored.order.filter((id) => !!restored.tournaments[id]);
        restored.order.forEach((id) => Store.normalizeTournament(restored.tournaments[id]));
        if (!restored.activeId || !restored.tournaments[restored.activeId]) {
          restored.activeId = restored.order[0] || null;
        }
        app = restored;
        persistApp();
        renderAll();
        showToast('Respaldo restaurado correctamente.', 'ok');
      } catch (err) {
        showToast('Error al leer el archivo de respaldo.', 'err');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  async function checkShareHash() {
    const parsed = Share.parseShareHash(location.hash);
    if (!parsed) return false;
    try {
      if (parsed.type === 'view') {
        const data = await Share.decodeViewState(parsed.token);
        if (!Share.isValidTournament(data.tournament)) {
          showToast('El enlace compartido no contiene un torneo válido.', 'err');
          return false;
        }
        enterViewerMode(data.tournament, data.sharedAt, null);
        return true;
      }
      if (parsed.type === 'live') {
        const data = await Share.fetchLiveSnapshot(parsed.endpointUrl, parsed.roomId);
        if (!Share.isValidTournament(data.tournament)) {
          showToast('La sala en vivo no contiene un torneo válido.', 'err');
          return false;
        }
        enterViewerMode(data.tournament, data.sharedAt, {
          endpointUrl: parsed.endpointUrl,
          roomId: parsed.roomId
        });
        return true;
      }
    } catch (err) {
      showToast(err.message || 'No se pudo cargar el enlace compartido.', 'err');
    }
    return false;
  }

  /* ============ Inicialización y Service Worker ============ */
  async function init() {
    applyTheme();
    app = Store.loadApp();
    // Restaurar preferencia de vista Draw
    document.querySelectorAll('#drawViewBar .pill').forEach((p) => {
      p.classList.toggle('active', p.dataset.dview === (prefs.drawView || 'bracket'));
    });
    resetTimerToTournament();
    applyReadOnlyUi();
    renderAll();

    await checkShareHash();
    window.addEventListener('hashchange', () => { checkShareHash(); });

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').then((reg) => {
          reg.addEventListener('updatefound', () => {
            const nw = reg.installing;
            if (!nw) return;
            nw.addEventListener('statechange', () => {
              if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                document.getElementById('updateBanner').classList.remove('hidden');
              }
            });
          });
        }).catch(() => {});
      });
    }

    document.getElementById('btnReloadApp').addEventListener('click', () => location.reload());
  }

  init();
})();
