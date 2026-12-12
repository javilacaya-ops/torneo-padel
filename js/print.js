(function (global) {
  'use strict';

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function groupBadgeText(m) {
    const L = (i) => String.fromCharCode(65 + i);
    return (m.cross !== undefined && m.cross !== null)
      ? ('Grupos ' + L(m.group || 0) + ' y ' + L(m.cross))
      : ('Grupo ' + L(m.group || 0));
  }

  function printHtml(bodyHtml) {
    const root = document.getElementById('printRoot');
    if (!root) return;
    root.innerHTML = bodyHtml;
    setTimeout(() => { window.print(); }, 60);
  }

  function printSchedule(t) {
    const scoring = global.PadelScoring;
    const ranking = global.PadelRanking;
    const draw = global.PadelDraw;
    const store = global.PadelStore;

    if (!t) return;
    if (t.mode === 'draw') {
      const res = draw.resolveDraw(t);
      const nmP = (id) => id === null ? 'Por definir' : (id === 0 ? 'BYE' : escapeHtml(ranking.playerName(t, id)));
      let rh = '', num = 0;
      res.rounds.forEach((round, r) => {
        rh += '<div class="pr-round"><h3>' + draw.drawRoundName(round.length) + '</h3>';
        round.forEach((m, mi) => {
          const sc = t.scores[r + '-' + mi];
          const bye = (m.a === 0 || m.b === 0);
          const scoreText = bye ? 'Pasa directo' : scoring.formatScoreText('draw', sc, m.res, t.drawFormat);
          rh += '<div class="pr-match"><span class="pr-court">' + (bye ? 'Bye' : 'Partido ' + (++num)) + '</span>' +
            '<span class="pr-score">' + escapeHtml(scoreText) + '</span><br><b>' + nmP(m.a) + '</b> vs <b>' + nmP(m.b) + '</b>' +
            (m.winner ? ' &rarr; avanza <b>' + nmP(m.winner) + '</b>' : '') + '</div>';
        });
        rh += '</div>';
      });
      if (res.thirdPlace) {
        const tp = res.thirdPlace;
        const scoreText = scoring.formatScoreText('draw', t.scores['3rd'], tp.res, t.drawFormat);
        rh += '<div class="pr-round"><h3>Partido por el 3er Puesto</h3>' +
          '<div class="pr-match"><span class="pr-court">3er Puesto</span>' +
          '<span class="pr-score">' + escapeHtml(scoreText) + '</span><br><b>' + nmP(tp.a) + '</b> vs <b>' + nmP(tp.b) + '</b>' +
          (tp.winner ? ' &rarr; 3er puesto: <b>' + nmP(tp.winner) + '</b>' : '') + '</div></div>';
      }
      printHtml(
        '<h1>Cuadro del Draw — ' + escapeHtml(t.name) + '</h1>' +
        '<div class="pr-meta">Eliminación directa &middot; ' + t.draw.pairs + ' parejas &middot; cuadro de ' + t.draw.size +
        ' &middot; ' + (t.draw.size - t.draw.pairs) + ' bye(s)</div>' + rh
      );
      return;
    }

    let roundsHtml = '';
    t.physRounds.forEach((round, ri) => {
      const activePlayers = new Set();
      round.forEach((m) => { if (!m) return; [...m.a, ...m.b].forEach((p) => activePlayers.add(p)); });
      const resting = [];
      for (let i = 1; i <= t.N; i++) {
        if (!activePlayers.has(i)) resting.push(escapeHtml(ranking.playerName(t, i)));
      }
      const clock = t.startTime ? (' &middot; ' + scoring.addMinutesToTime(t.startTime, ri * (t.roundMinutes || 25))) : '';
      roundsHtml += '<div class="pr-round"><h3>Ronda ' + (ri + 1) + clock + '</h3>';
      if (resting.length > 0) {
        roundsHtml += '<div class="pr-resting">Descansan: ' + resting.join(', ') + '</div>';
      }
      round.forEach((m, ci) => {
        if (!m) return;
        const sc = t.scores[ri + '-' + ci];
        const res = scoring.computeMatchResult(t.mode, sc, scoring.gamesOf(t), t.setFormat);
        const scoreText = scoring.formatScoreText(t.mode, sc, res);
        roundsHtml +=
          '<div class="pr-match"><span class="pr-court">' + escapeHtml(store.courtLabel(t, ci)) + '</span>' +
          ((t.groups || 1) > 1 ? '<span class="pr-court" style="color:#1F5FA8;">' + groupBadgeText(m) + '</span>' : '') +
          (m.filler ? '<span class="pr-filler">(Relleno)</span>' : '') +
          (m.extraOpponent ? '<span class="pr-filler" style="color:#1F5FA8;">(Extra rival)</span>' : '') +
          '<span class="pr-score">' + escapeHtml(scoreText) + '</span><br>' +
          '<b>' + escapeHtml(ranking.playerName(t, m.a[0])) + ' / ' + escapeHtml(ranking.playerName(t, m.a[1])) + '</b> vs ' +
          '<b>' + escapeHtml(ranking.playerName(t, m.b[0])) + ' / ' + escapeHtml(ranking.playerName(t, m.b[1])) + '</b></div>';
      });
      roundsHtml += '</div>';
    });

    const isPairs = t.inscription === 'pairs';
    const modeTxt = t.mode === 'regular' ? 'Regular' : (t.mode === 'mexicano' ? 'Mexicano' : 'Americano');
    const body =
      '<h1>Calendario de Partidos — ' + escapeHtml(t.name) + '</h1>' +
      '<div class="pr-meta">' + modeTxt + ' &middot; ' +
      (isPairs ? (t.pairsCount + ' parejas (' + t.N + ' jugadores)') : (t.N + ' jugadores')) + ' &middot; ' +
      t.courts + ' cancha(s) &middot; ' + t.totalMatches + ' partidos &middot; ' + t.physRounds.length + ' rondas' +
      (t.startTime ? (' &middot; inicio ' + escapeHtml(t.startTime)) : '') + '</div>' + roundsHtml;

    printHtml(body);
  }

  function printRanking(t) {
    const scoring = global.PadelScoring;
    const ranking = global.PadelRanking;
    const draw = global.PadelDraw;

    if (!t) return;
    if (t.mode === 'draw') {
      const { rows } = draw.drawStats(t);
      const trs = rows.map((r, idx) =>
        '<tr><td>' + (idx + 1) + '</td><td>' + escapeHtml(r.name) + '</td><td>' + escapeHtml(r.label) + '</td>' +
        '<td class="num">' + r.pj + '</td><td class="num">' + r.pg + '</td>' +
        '<td class="num">' + r.pf + '</td><td class="num">' + r.pc + '</td></tr>'
      ).join('');
      printHtml(
        '<h1>Resultado final del Draw — ' + escapeHtml(t.name) + '</h1>' +
        '<div class="pr-meta">' + t.draw.pairs + ' parejas &middot; generado el ' + new Date().toLocaleString() + '</div>' +
        '<table><thead><tr><th>#</th><th>Pareja</th><th>Fase</th><th class="num">PJ</th><th class="num">PG</th><th class="num">PF</th><th class="num">PC</th></tr></thead><tbody>' + trs + '</tbody></table>'
      );
      return;
    }

    const numGroups = t.groups || 1;
    const isPairs = t.inscription === 'pairs';
    const showSets = t.mode === 'regular';

    const buildTable = (rows, showGroup) => {
      const trs = rows.map((r, idx) =>
        '<tr><td>' + (idx + 1) + '</td><td>' + escapeHtml(r.name) + '</td>' +
        (showGroup ? '<td>' + escapeHtml(r.group || '') + '</td>' : '') +
        '<td class="num">' + r.pj + '</td><td class="num">' + r.pg + '</td><td class="num">' + r.pp + '</td>' +
        (showSets ? ('<td class="num">' + r.sf + '-' + r.sc + '</td>') : '') +
        '<td class="num">' + r.gf + '</td><td class="num">' + r.gc + '</td>' +
        '<td class="num">' + (r.diff > 0 ? '+' : '') + r.diff + '</td>' +
        '<td class="num">' + r.pts + '</td>' +
        '<td class="num">' + ranking.formatRatio(r.ratio) + '</td></tr>'
      ).join('');
      return '<table><thead><tr><th>#</th><th>' + (isPairs ? 'Pareja' : 'Jugador') + '</th>' +
        (showGroup ? '<th>Gr.</th>' : '') +
        '<th class="num">PJ</th><th class="num">PG</th><th class="num">PP</th>' +
        (showSets ? '<th class="num">Sets</th>' : '') +
        '<th class="num">GF</th><th class="num">GC</th><th class="num">Dif</th>' +
        '<th class="num">Pts</th><th class="num">GF/GC</th></tr></thead><tbody>' + trs + '</tbody></table>';
    };

    let tables = '';
    if (numGroups <= 1) {
      tables = buildTable(ranking.computeRanking(t), false);
    } else {
      tables += '<h2>Ranking general (todos los grupos)</h2>' + buildTable(ranking.computeRanking(t), true);
      for (let gi = 0; gi < numGroups; gi++) {
        tables += '<h2>Grupo ' + String.fromCharCode(65 + gi) + '</h2>' + buildTable(ranking.computeRanking(t, gi), false);
      }
    }

    const title = isPairs ? 'Ranking por Parejas' : 'Ranking Individual';
    const modeTxt = t.mode === 'regular' ? 'Regular' : (t.mode === 'mexicano' ? 'Mexicano' : 'Americano');
    const body =
      '<h1>' + title + ' — ' + escapeHtml(t.name) + '</h1>' +
      '<div class="pr-meta">' + modeTxt + ' &middot; ' +
      (isPairs ? (t.pairsCount + ' parejas') : (t.N + ' jugadores')) +
      ((t.mode === 'americano' || t.mode === 'mexicano') ? (' &middot; ' + scoring.gamesOf(t) + (scoring.isPointsTarget(scoring.gamesOf(t)) ? ' pts' : ' games')) : '') +
      (numGroups > 1 ? (' &middot; ' + numGroups + ' grupos') : '') +
      ' &middot; generado el ' + new Date().toLocaleString() + '</div>' +
      tables +
      '<div class="pr-meta" style="margin-top:10px;">PJ = jugados · PG = ganados · PP = perdidos · GF/GC = relación games a favor / en contra.</div>';

    printHtml(body);
  }

  global.PadelPrint = { printSchedule, printRanking };
})(typeof window !== 'undefined' ? window : globalThis);
