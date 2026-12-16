(function (global) {
  'use strict';

  const MODE_LIST = ['americano', 'mexicano', 'regular', 'draw'];

  function getDeps() {
    if (typeof module !== 'undefined' && module.exports) {
      return {
        scoring: require('./scoring.js'),
        ranking: require('./ranking.js'),
        draw: require('./draw.js'),
        store: require('./store.js'),
        qr: require('./qrcode.js')
      };
    }
    return {
      scoring: global.PadelScoring,
      ranking: global.PadelRanking,
      draw: global.PadelDraw,
      store: global.PadelStore,
      qr: global.PadelQR
    };
  }

  function bytesToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToBytes(str) {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function gzipEncodeBase64Url(rawBytes) {
    if (typeof CompressionStream !== 'undefined') {
      try {
        const cs = new CompressionStream('gzip');
        const writer = cs.writable.getWriter();
        writer.write(rawBytes);
        writer.close();
        const buf = await new Response(cs.readable).arrayBuffer();
        return { compressed: true, encoded: bytesToBase64Url(new Uint8Array(buf)) };
      } catch (e) {}
    }
    return { compressed: false, encoded: bytesToBase64Url(rawBytes) };
  }

  async function gzipDecodeBase64Url(str) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Este navegador no soporta descompresión gzip. Exporta como archivo JSON.');
    }
    const bytes = base64UrlToBytes(str);
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    return new Response(ds.readable).text();
  }

  // Codificación moderna UTF-8 + gzip nativo (v3z:) con fallback UTF-8 (v3u:)
  async function encodeState(obj) {
    const json = JSON.stringify(obj);
    const rawBytes = new TextEncoder().encode(json);
    const res = await gzipEncodeBase64Url(rawBytes);
    return (res.compressed ? 'v3z:' : 'v3u:') + res.encoded;
  }

  // Decodifica tanto v3z: (gzip), v3u: (utf8), v4z:/v4u:, JSON directo, como códigos Base64 legacy v1/v2
  async function decodeState(code) {
    const clean = String(code || '').trim();
    if (!clean) throw new Error('Código vacío');
    if (clean.startsWith('{')) {
      return JSON.parse(clean);
    }
    if (clean.startsWith('v4z:')) {
      const text = await gzipDecodeBase64Url(clean.slice(4));
      return expandTournament(JSON.parse(text)).tournament;
    }
    if (clean.startsWith('v4u:')) {
      const bytes = base64UrlToBytes(clean.slice(4));
      return expandTournament(JSON.parse(new TextDecoder().decode(bytes))).tournament;
    }
    if (clean.startsWith('v3z:')) {
      const text = await gzipDecodeBase64Url(clean.slice(4));
      return JSON.parse(text);
    }
    if (clean.startsWith('v3u:')) {
      const bytes = base64UrlToBytes(clean.slice(4));
      return JSON.parse(new TextDecoder().decode(bytes));
    }
    // Compatibilidad retroactiva con códigos Base64 v1/v2
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  // Compacta un torneo a formato v4 mínimo para generar links y QR codes mucho más cortos y fáciles de escanear
  function compactTournament(t) {
    const { scoring, ranking } = getDeps();
    const modeIdx = Math.max(0, MODE_LIST.indexOf(t.mode || 'americano'));
    const playersArr = [];
    for (let i = 1; i <= t.N; i++) {
      playersArr.push((t.players && t.players[i]) || ((t.mode === 'draw' ? 'Pareja ' : 'Jugador ') + i));
    }

    const compact = {
      v: 4,
      ts: Math.floor(Date.now() / 1000),
      n: t.name || 'Torneo',
      m: modeIdx,
      c: t.courts || 2,
      p: playersArr
    };

    if (t.gamesPerMatch) compact.g = t.gamesPerMatch;
    if (t.setFormat && t.setFormat !== 'set') compact.sf = t.setFormat;
    if (t.drawFormat && t.drawFormat !== 'simple') compact.df = t.drawFormat;
    if (t.inscription === 'pairs') compact.in = 1;
    if ((t.groups || 1) > 1 && Array.isArray(t.groupSizes)) compact.gs = t.groupSizes;
    if (t.startTime) compact.st = t.startTime;
    if (t.roundMinutes) compact.rm = t.roundMinutes;
    if (t.courtNames && Object.keys(t.courtNames).length > 0) {
      const cn = {};
      Object.keys(t.courtNames).forEach((k) => {
        if (t.courtNames[k] && t.courtNames[k].trim()) cn[k] = t.courtNames[k].trim();
      });
      if (Object.keys(cn).length > 0) compact.cn = cn;
    }
    const defCrit = ranking.defaultRankingCriteria(t.mode || 'americano');
    if (t.rankingCriteria && t.rankingCriteria !== defCrit) compact.rc = t.rankingCriteria;
    if (t.pointsScheme && t.pointsScheme !== '3-1-0') compact.ps = t.pointsScheme;
    if (t.fillerCountsForRepeater) compact.fc = 1;

    if (t.mode === 'draw' && t.draw) {
      compact.dr = {
        s: t.draw.size,
        p: t.draw.pairs,
        sl: t.draw.slots,
        tp: t.draw.thirdPlace ? 1 : 0
      };
    } else {
      compact.r = (t.physRounds || []).map((round) =>
        round.map((m) => {
          if (!m) return 0;
          let flags = 0;
          if (m.filler) flags |= 1;
          if (m.fillerSide === 'A') flags |= 2;
          if (m.extraOpponent) flags |= 4;
          const grp = m.group || 0;
          const hasCross = m.cross !== undefined && m.cross !== null;
          if (hasCross) return [m.a[0], m.a[1], m.b[0], m.b[1], flags, grp, m.cross];
          if (grp) return [m.a[0], m.a[1], m.b[0], m.b[1], flags, grp];
          if (flags) return [m.a[0], m.a[1], m.b[0], m.b[1], flags];
          return [m.a[0], m.a[1], m.b[0], m.b[1]];
        })
      );
    }

    const scOut = {};
    const scores = t.scores || {};
    Object.keys(scores).forEach((key) => {
      const sc = scores[key];
      if (!sc || typeof sc !== 'object') return;
      if ((t.mode === 'americano' || t.mode === 'mexicano') && !sc.wo) {
        if (scoring.hasValue(sc.ga) || scoring.hasValue(sc.gb)) {
          scOut[key] = [scoring.hasValue(sc.ga) ? sc.ga : '', scoring.hasValue(sc.gb) ? sc.gb : ''];
        }
        return;
      }
      if (t.mode === 'draw' && (!t.drawFormat || t.drawFormat === 'simple') && !sc.wo) {
        if (scoring.hasValue(sc.a) || scoring.hasValue(sc.b)) {
          scOut[key] = [scoring.hasValue(sc.a) ? sc.a : '', scoring.hasValue(sc.b) ? sc.b : ''];
        }
        return;
      }
      const trimmed = {};
      Object.keys(sc).forEach((k) => {
        if (scoring.hasValue(sc[k])) trimmed[k] = sc[k];
      });
      if (Object.keys(trimmed).length > 0) scOut[key] = trimmed;
    });
    if (Object.keys(scOut).length > 0) compact.sc = scOut;

    return compact;
  }

  function expandTournament(c) {
    const { scoring, ranking, store } = getDeps();
    if (!c || typeof c !== 'object') throw new Error('Datos inválidos');
    // Si ya es un torneo completo (v1/v2/v3)
    if (c.v !== 4) {
      const t = store.normalizeTournament(Object.assign({}, c));
      return { tournament: t, sharedAt: c.sharedAt || null };
    }

    const mode = MODE_LIST[c.m] || 'americano';
    const playersArr = Array.isArray(c.p) ? c.p : [];
    const N = playersArr.length;
    const players = {};
    for (let i = 1; i <= N; i++) {
      players[i] = playersArr[i - 1] || ((mode === 'draw' ? 'Pareja ' : 'Jugador ') + i);
    }

    const isPairs = c.in === 1;
    const groupSizes = Array.isArray(c.gs) && c.gs.length > 1 ? c.gs : [N];
    const drawFormat = c.df || 'simple';
    const setFormat = mode === 'regular' ? (c.sf || 'set') : null;

    const t = {
      id: 'shared-' + (c.ts || Date.now()),
      name: c.n || 'Torneo',
      mode,
      N,
      courts: c.c || 2,
      gamesPerMatch: (mode === 'americano' || mode === 'mexicano') ? (c.g || 4) : null,
      setFormat,
      drawFormat: mode === 'draw' ? drawFormat : undefined,
      groups: groupSizes.length,
      groupSizes,
      inscription: isPairs ? 'pairs' : 'individual',
      pairsCount: isPairs ? Math.floor(N / 2) : null,
      startTime: c.st || '',
      roundMinutes: c.rm || scoring.defaultRoundMinutes(mode, c.g, setFormat, drawFormat),
      courtNames: c.cn || {},
      rankingCriteria: c.rc || ranking.defaultRankingCriteria(mode),
      pointsScheme: c.ps || '3-1-0',
      fillerCountsForRepeater: !!c.fc,
      archived: false,
      substitutions: [],
      players,
      physRounds: [],
      totalMatches: 0,
      fillerCount: 0,
      extraOpponentCount: 0,
      scores: {}
    };

    if (mode === 'draw' && c.dr) {
      t.draw = {
        size: c.dr.s,
        pairs: c.dr.p,
        slots: c.dr.sl,
        thirdPlace: !!c.dr.tp
      };
      t.totalMatches = (t.draw.pairs - 1) + (t.draw.thirdPlace ? 1 : 0);
      for (let r = 0, cnt = t.draw.size / 2; cnt >= 1; r++, cnt /= 2) {
        for (let m = 0; m < cnt; m++) {
          t.scores[r + '-' + m] = scoring.emptyScore('draw', drawFormat);
        }
      }
      if (t.draw.thirdPlace) t.scores['3rd'] = scoring.emptyScore('draw', drawFormat);
    } else {
      let totalMatches = 0;
      let fillerCount = 0;
      let extraOpponentCount = 0;
      t.physRounds = (c.r || []).map((round, ri) =>
        round.map((entry, ci) => {
          if (!entry || !Array.isArray(entry)) return null;
          const flags = entry[4] || 0;
          const m = {
            a: [entry[0], entry[1]],
            b: [entry[2], entry[3]],
            group: entry[5] || 0,
            filler: !!(flags & 1),
            extraOpponent: !!(flags & 4)
          };
          if (flags & 2) m.fillerSide = 'A';
          if (entry.length >= 7 && entry[6] !== null && entry[6] !== undefined) m.cross = entry[6];
          t.scores[ri + '-' + ci] = scoring.emptyScore(mode);
          totalMatches++;
          if (m.filler) fillerCount++;
          if (m.extraOpponent) extraOpponentCount++;
          return m;
        })
      );
      t.totalMatches = totalMatches;
      t.fillerCount = fillerCount;
      t.extraOpponentCount = extraOpponentCount;
    }

    const scIn = c.sc || {};
    Object.keys(scIn).forEach((key) => {
      const val = scIn[key];
      const base = scoring.emptyScore(mode, drawFormat);
      if (Array.isArray(val)) {
        if (mode === 'americano' || mode === 'mexicano') {
          base.ga = val[0];
          base.gb = val[1];
        } else if (mode === 'draw') {
          base.a = val[0];
          base.b = val[1];
        }
        t.scores[key] = base;
      } else if (val && typeof val === 'object') {
        t.scores[key] = Object.assign(base, val);
      }
    });

    store.normalizeTournament(t);
    return { tournament: t, sharedAt: c.ts ? c.ts * 1000 : null };
  }

  async function encodeViewState(t) {
    const compact = compactTournament(t);
    const rawBytes = new TextEncoder().encode(JSON.stringify(compact));
    const res = await gzipEncodeBase64Url(rawBytes);
    return (res.compressed ? 'v4z:' : 'v4u:') + res.encoded;
  }

  async function decodeViewState(token) {
    const clean = String(token || '').trim();
    if (!clean) throw new Error('Enlace de vista vacío');
    if (clean.startsWith('v4z:')) {
      const text = await gzipDecodeBase64Url(clean.slice(4));
      return expandTournament(JSON.parse(text));
    }
    if (clean.startsWith('v4u:')) {
      const bytes = base64UrlToBytes(clean.slice(4));
      return expandTournament(JSON.parse(new TextDecoder().decode(bytes)));
    }
    const parsed = await decodeState(clean);
    return expandTournament(parsed);
  }

  function resolveBaseUrl(customBaseUrl, loc) {
    const custom = String(customBaseUrl || '').trim().split('#')[0];
    if (custom && /^https?:\/\//i.test(custom)) {
      const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(custom);
      return { url: custom, isLocalWarning: isLocal, isFile: false };
    }
    const locationObj = loc || (typeof location !== 'undefined' ? location : null);
    if (!locationObj) {
      return { url: 'https://tu-torneo-padel.app/', isLocalWarning: true, isFile: false };
    }
    if (locationObj.protocol === 'http:' || locationObj.protocol === 'https:') {
      const cleanUrl = locationObj.origin + locationObj.pathname;
      const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/i.test(locationObj.hostname);
      return { url: cleanUrl, isLocalWarning: isLocal, isFile: false };
    }
    return {
      url: String(locationObj.href || '').split('#')[0] || 'index.html',
      isLocalWarning: true,
      isFile: locationObj.protocol === 'file:'
    };
  }

  function buildViewUrl(baseUrl, token) {
    const cleanBase = String(baseUrl || '').split('#')[0];
    return cleanBase + '#view=' + token;
  }

  function buildLiveRoomUrl(baseUrl, endpointUrl, roomId) {
    const cleanBase = String(baseUrl || '').split('#')[0];
    const payload = JSON.stringify({ u: endpointUrl, id: roomId });
    const bytes = new TextEncoder().encode(payload);
    return cleanBase + '#live=' + bytesToBase64Url(bytes);
  }

  function parseShareHash(hashStr) {
    const raw = String(hashStr || '').replace(/^#/, '').trim();
    if (!raw) return null;
    if (raw.startsWith('view=')) {
      const token = decodeURIComponent(raw.slice(5)).trim();
      return token ? { type: 'view', token } : null;
    }
    if (raw.startsWith('live=')) {
      try {
        const b64 = decodeURIComponent(raw.slice(5)).trim();
        const bytes = base64UrlToBytes(b64);
        const cfg = JSON.parse(new TextDecoder().decode(bytes));
        if (cfg && cfg.u) {
          return { type: 'live', endpointUrl: String(cfg.u), roomId: String(cfg.id || '') };
        }
      } catch (e) {}
    }
    return null;
  }

  function normalizeLiveEndpoint(baseEndpoint, roomId) {
    const raw = String(baseEndpoint || '').trim();
    if (!raw || !/^https?:\/\//i.test(raw)) return '';
    if (raw.endsWith('.json')) return raw;
    const cleanBase = raw.replace(/\/+$/, '');
    const safeId = String(roomId || 'torneo').replace(/[^a-zA-Z0-9_-]/g, '');
    return cleanBase + '/padel-live/' + safeId + '.json';
  }

  async function pushLiveSnapshot(endpointUrl, roomId, t) {
    const targetUrl = normalizeLiveEndpoint(endpointUrl, roomId);
    if (!targetUrl) throw new Error('URL de sincronización en vivo no válida.');
    const payload = compactTournament(t);
    const resp = await fetch(targetUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!resp.ok) {
      throw new Error('Error HTTP ' + resp.status + ' al publicar el torneo en vivo.');
    }
    return { ok: true, targetUrl, sharedAt: payload.ts * 1000 };
  }

  async function fetchLiveSnapshot(endpointUrl, roomId) {
    const targetUrl = normalizeLiveEndpoint(endpointUrl, roomId);
    if (!targetUrl) throw new Error('URL de sala en vivo no válida.');
    const sep = targetUrl.includes('?') ? '&' : '?';
    const resp = await fetch(targetUrl + sep + '_t=' + Date.now(), { cache: 'no-store' });
    if (!resp.ok) throw new Error('No se pudo cargar el torneo en vivo (HTTP ' + resp.status + ').');
    const data = await resp.json();
    if (!data) throw new Error('La sala en vivo aún no tiene datos publicados.');
    return expandTournament(data);
  }

  function buildWhatsAppUrl(text) {
    return 'https://wa.me/?text=' + encodeURIComponent(String(text || ''));
  }

  function buildLiveShareMessage(t, shareUrl, isLiveAuto) {
    const lines = [
      '🎾 *' + t.name + ' — Calendario y Ranking en vivo*',
      isLiveAuto
        ? '📡 Vista en vivo con actualización automática (solo lectura).'
        : '👁️ Vista de solo lectura: consulta el calendario, tus juegos pendientes, realizados y el ranking.',
      '',
      '👉 Abre el enlace aquí:',
      shareUrl
    ];
    return lines.join('\n');
  }

  function isValidTournament(obj) {
    if (!obj || typeof obj !== 'object') return false;
    if (typeof obj.N !== 'number' || obj.N < 3 || obj.N > 100) return false;
    if (typeof obj.courts !== 'number' || obj.courts < 1 || obj.courts > 16) return false;
    if (!obj.players || typeof obj.players !== 'object') return false;
    if (!obj.scores || typeof obj.scores !== 'object') return false;
    if (!['americano', 'mexicano', 'regular', 'draw'].includes(obj.mode)) return false;
    if (obj.mode === 'draw') {
      return !!(obj.draw && Array.isArray(obj.draw.slots) && typeof obj.draw.size === 'number' && typeof obj.draw.pairs === 'number');
    }
    return Array.isArray(obj.physRounds);
  }

  function buildRankingText(t) {
    const { ranking, draw } = getDeps();
    if (t.mode === 'draw') {
      const { rows } = draw.drawStats(t);
      const lines = ['🎾 *' + t.name + ' — Resultado Draw*', ''];
      const medals = ['🥇', '🥈', '🥉'];
      rows.forEach((r, idx) => {
        const prefix = medals[idx] || ((idx + 1) + '.');
        lines.push(prefix + ' ' + r.name + ' — ' + r.label + ' (PJ:' + r.pj + ' | ' + r.pf + '-' + r.pc + ')');
      });
      return lines.join('\n');
    }

    const lines = ['🎾 *' + t.name + ' — Ranking*', ''];
    const medals = ['🥇', '🥈', '🥉'];
    const renderBlock = (rows, heading) => {
      if (heading) lines.push('*' + heading + '*');
      rows.forEach((r, idx) => {
        const prefix = medals[idx] || ((idx + 1) + '.');
        const diff = (r.diff > 0 ? '+' : '') + r.diff;
        const ptsTxt = t.mode === 'regular' ? (' | ' + r.pts + ' pts') : '';
        lines.push(prefix + ' ' + r.name + ' — PJ:' + r.pj + ' PG:' + r.pg + ' GF:' + r.gf + ' Dif:' + diff + ptsTxt);
      });
      lines.push('');
    };

    const numGroups = t.groups || 1;
    if (numGroups <= 1) {
      renderBlock(ranking.computeRanking(t));
    } else {
      for (let gi = 0; gi < numGroups; gi++) {
        renderBlock(ranking.computeRanking(t, gi), 'Grupo ' + String.fromCharCode(65 + gi));
      }
    }
    return lines.join('\n').trim();
  }

  function buildScheduleText(t, onlyRoundIndex) {
    const { scoring, ranking, draw, store } = getDeps();
    if (t.mode === 'draw') {
      const res = draw.resolveDraw(t);
      const nm = (id) => id === null ? 'Por definir' : (id === 0 ? 'BYE' : ranking.playerName(t, id));
      const lines = ['🎾 *' + t.name + ' — Cuadro Draw*', ''];
      res.rounds.forEach((round, r) => {
        lines.push('*' + draw.drawRoundName(round.length) + '*');
        round.forEach((m, mi) => {
          const sc = t.scores[r + '-' + mi];
          const scoreStr = (m.a === 0 || m.b === 0) ? 'BYE' : scoring.formatScoreText('draw', sc, m.res, t.drawFormat);
          lines.push('• ' + nm(m.a) + ' vs ' + nm(m.b) + '  [' + scoreStr + ']');
        });
        lines.push('');
      });
      if (res.thirdPlace) {
        const tp = res.thirdPlace;
        const scoreStr = scoring.formatScoreText('draw', t.scores['3rd'], tp.res, t.drawFormat);
        lines.push('*3er Puesto*');
        lines.push('• ' + nm(tp.a) + ' vs ' + nm(tp.b) + '  [' + scoreStr + ']');
      }
      return lines.join('\n').trim();
    }

    const lines = ['🎾 *' + t.name + ' — Calendario*', ''];
    t.physRounds.forEach((round, ri) => {
      if (onlyRoundIndex !== undefined && onlyRoundIndex !== null && ri !== onlyRoundIndex) return;
      const clock = t.startTime ? (' · ' + scoring.addMinutesToTime(t.startTime, ri * (t.roundMinutes || 25))) : '';
      lines.push('*Ronda ' + (ri + 1) + clock + '*');
      round.forEach((m, ci) => {
        if (!m) return;
        const sc = t.scores[ri + '-' + ci];
        const res = scoring.computeMatchResult(t.mode, sc, scoring.gamesOf(t), t.setFormat);
        const scoreStr = res.complete ? scoring.formatScoreText(t.mode, sc, res) : 'Pendiente';
        const pA = ranking.playerName(t, m.a[0]) + ' / ' + ranking.playerName(t, m.a[1]);
        const pB = ranking.playerName(t, m.b[0]) + ' / ' + ranking.playerName(t, m.b[1]);
        lines.push('• ' + store.courtLabel(t, ci) + ': ' + pA + ' vs ' + pB + ' [' + scoreStr + ']');
      });
      lines.push('');
    });
    return lines.join('\n').trim();
  }

  async function shareOrCopyText(title, text) {
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title, text });
        return { ok: true, method: 'share' };
      } catch (e) {
        if (e && e.name === 'AbortError') return { ok: false, aborted: true };
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true, method: 'clipboard' };
    } catch (e) {
      return { ok: false, text };
    }
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 300);
  }

  function downloadJson(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    downloadBlob(blob, filename);
  }

  function exportQrCardPng(t, shareUrl, subtitle) {
    const { qr } = getDeps();
    if (!qr || !t || !shareUrl) return;
    const { canvas } = qr.createShareCardCanvas(t.name, subtitle, shareUrl, 'M');
    canvas.toBlob((blob) => {
      if (!blob) return;
      const safeName = t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'torneo';
      downloadBlob(blob, 'qr-envivo-' + safeName + '.png');
    }, 'image/png');
  }

  // Exportación de imagen PNG nítida (2x HiDPI) del Ranking para WhatsApp/Instagram
  function exportRankingPng(t) {
    const { ranking, draw } = getDeps();
    const scale = 2;
    const width = 760;
    const pad = 28;
    const isDraw = t.mode === 'draw';
    const rows = isDraw ? draw.drawStats(t).rows : ranking.computeRanking(t);
    const rowH = 38;
    const headerH = 112;
    const footerH = 44;
    const tableHeadH = 36;
    const height = headerH + tableHeadH + Math.max(1, rows.length) * rowH + footerH;

    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    // Fondo
    ctx.fillStyle = '#F5F4EF';
    ctx.fillRect(0, 0, width, height);

    // Cabecera
    ctx.fillStyle = '#1F2937';
    ctx.fillRect(0, 0, width, headerH);
    ctx.fillStyle = '#F8CF18';
    ctx.fillRect(0, headerH - 6, width, 6);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.fillText(t.name, pad, 46);

    ctx.fillStyle = '#CBD5E1';
    ctx.font = '14px Arial, sans-serif';
    const sub = isDraw
      ? ('Cuadro Draw · ' + t.draw.pairs + ' parejas')
      : (t.mode.toUpperCase() + ' · ' + (t.inscription === 'pairs' ? (t.pairsCount + ' parejas') : (t.N + ' jugadores')) + ' · ' + new Date().toLocaleDateString());
    ctx.fillText(sub, pad, 74);

    // Cabecera de tabla
    let y = headerH + 24;
    ctx.fillStyle = '#6B7280';
    ctx.font = 'bold 13px Arial, sans-serif';
    ctx.fillText('#', pad, y);
    ctx.fillText(isDraw || t.inscription === 'pairs' ? 'PAREJA' : 'JUGADOR', pad + 42, y);
    ctx.textAlign = 'right';
    if (isDraw) {
      ctx.fillText('FASE', width - pad - 140, y);
      ctx.fillText('PJ', width - pad - 85, y);
      ctx.fillText('PF', width - pad - 42, y);
      ctx.fillText('PC', width - pad, y);
    } else {
      ctx.fillText('PJ', width - pad - 230, y);
      ctx.fillText('PG', width - pad - 185, y);
      ctx.fillText('GF', width - pad - 140, y);
      ctx.fillText('GC', width - pad - 95, y);
      ctx.fillText('DIF', width - pad - 48, y);
      ctx.fillText(t.mode === 'regular' ? 'PTS' : 'GF/GC', width - pad, y);
    }
    ctx.textAlign = 'left';

    // Filas
    y = headerH + tableHeadH;
    rows.forEach((r, idx) => {
      ctx.fillStyle = idx % 2 === 0 ? '#FFFFFF' : '#FAFAF7';
      ctx.fillRect(pad - 8, y, width - (pad - 8) * 2, rowH - 2);

      // Medalla / posición
      const cy = y + (rowH - 2) / 2;
      ctx.beginPath();
      ctx.arc(pad + 10, cy, 12, 0, Math.PI * 2);
      ctx.fillStyle = idx === 0 ? '#F8CF18' : (idx === 1 ? '#CBD5E1' : (idx === 2 ? '#E7C7A3' : '#E5E7EB'));
      ctx.fill();
      ctx.fillStyle = '#111827';
      ctx.font = 'bold 12px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(idx + 1), pad + 10, cy + 4);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#111827';
      ctx.font = idx < 3 ? 'bold 15px Arial, sans-serif' : '14px Arial, sans-serif';
      const maxName = r.name.length > 32 ? (r.name.slice(0, 31) + '…') : r.name;
      ctx.fillText(maxName, pad + 42, cy + 5);

      ctx.textAlign = 'right';
      ctx.font = '14px Arial, sans-serif';
      ctx.fillStyle = '#374151';
      if (isDraw) {
        ctx.fillText(r.label, width - pad - 140, cy + 5);
        ctx.fillText(String(r.pj), width - pad - 85, cy + 5);
        ctx.fillText(String(r.pf), width - pad - 42, cy + 5);
        ctx.fillText(String(r.pc), width - pad, cy + 5);
      } else {
        ctx.fillText(String(r.pj), width - pad - 230, cy + 5);
        ctx.fillText(String(r.pg), width - pad - 185, cy + 5);
        ctx.fillText(String(r.gf), width - pad - 140, cy + 5);
        ctx.fillText(String(r.gc), width - pad - 95, cy + 5);
        ctx.fillText((r.diff > 0 ? '+' : '') + r.diff, width - pad - 48, cy + 5);
        ctx.font = 'bold 14px Arial, sans-serif';
        ctx.fillStyle = '#1F2937';
        ctx.fillText(t.mode === 'regular' ? String(r.pts) : ranking.formatRatio(r.ratio), width - pad, cy + 5);
      }
      ctx.textAlign = 'left';
      y += rowH;
    });

    // Footer
    ctx.fillStyle = '#6B7280';
    ctx.font = '12px Arial, sans-serif';
    ctx.fillText('Generado con Control de Torneo de Pádel', pad, height - 16);

    canvas.toBlob((blob) => {
      if (!blob) return;
      const safeName = t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ranking';
      downloadBlob(blob, 'ranking-' + safeName + '.png');
    }, 'image/png');
  }

  const api = {
    encodeState,
    decodeState,
    compactTournament,
    expandTournament,
    encodeViewState,
    decodeViewState,
    resolveBaseUrl,
    buildViewUrl,
    buildLiveRoomUrl,
    parseShareHash,
    normalizeLiveEndpoint,
    pushLiveSnapshot,
    fetchLiveSnapshot,
    buildWhatsAppUrl,
    buildLiveShareMessage,
    isValidTournament,
    buildRankingText,
    buildScheduleText,
    shareOrCopyText,
    downloadJson,
    exportQrCardPng,
    exportRankingPng
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.PadelShare = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
