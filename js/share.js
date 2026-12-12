(function (global) {
  'use strict';

  function getDeps() {
    if (typeof module !== 'undefined' && module.exports) {
      return {
        scoring: require('./scoring.js'),
        ranking: require('./ranking.js'),
        draw: require('./draw.js'),
        store: require('./store.js')
      };
    }
    return {
      scoring: global.PadelScoring,
      ranking: global.PadelRanking,
      draw: global.PadelDraw,
      store: global.PadelStore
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

  // Codificación moderna UTF-8 + gzip nativo (v3z:) con fallback UTF-8 (v3u:)
  async function encodeState(obj) {
    const json = JSON.stringify(obj);
    const rawBytes = new TextEncoder().encode(json);
    if (typeof CompressionStream !== 'undefined') {
      try {
        const cs = new CompressionStream('gzip');
        const writer = cs.writable.getWriter();
        writer.write(rawBytes);
        writer.close();
        const buf = await new Response(cs.readable).arrayBuffer();
        return 'v3z:' + bytesToBase64Url(new Uint8Array(buf));
      } catch (e) {}
    }
    return 'v3u:' + bytesToBase64Url(rawBytes);
  }

  // Decodifica tanto v3z: (gzip), v3u: (utf8), JSON directo, como códigos Base64 legacy v1/v2
  async function decodeState(code) {
    const clean = String(code || '').trim();
    if (!clean) throw new Error('Código vacío');
    if (clean.startsWith('{')) {
      return JSON.parse(clean);
    }
    if (clean.startsWith('v3z:')) {
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('Este navegador no soporta descompresión gzip. Exporta como archivo JSON.');
      }
      const bytes = base64UrlToBytes(clean.slice(4));
      const ds = new DecompressionStream('gzip');
      const writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const text = await new Response(ds.readable).text();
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
    isValidTournament,
    buildRankingText,
    buildScheduleText,
    shareOrCopyText,
    downloadJson,
    exportRankingPng
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.PadelShare = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
