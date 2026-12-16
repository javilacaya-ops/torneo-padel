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

  function normalizeSearch(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function groupBadgeText(m) {
    const L = (i) => String.fromCharCode(65 + i);
    return (m.cross !== undefined && m.cross !== null)
      ? ('Grupos ' + L(m.group || 0) + ' y ' + L(m.cross))
      : ('Grupo ' + L(m.group || 0));
  }

  function formatPerspectiveScore(mode, sc, res, side, drawFormat) {
    const { scoring } = getDeps();
    sc = sc || {};
    if (res && res.wo) {
      return res.wo === side ? 'W.O. (Victoria)' : 'W.O. (Derrota)';
    }
    const isA = side === 'A';
    if (mode === 'americano' || mode === 'mexicano') {
      if (!res || !res.complete) return 'Pendiente';
      return isA ? (sc.ga + ' - ' + sc.gb) : (sc.gb + ' - ' + sc.ga);
    }
    if (mode === 'draw' && (!drawFormat || drawFormat === 'simple')) {
      if (!scoring.hasValue(sc.a) || !scoring.hasValue(sc.b)) return 'Pendiente';
      return isA ? (sc.a + ' - ' + sc.b) : (sc.b + ' - ' + sc.a);
    }
    const tbTxt = (k) => {
      const ta = isA ? sc['t' + k + 'a'] : sc['t' + k + 'b'];
      const tb = isA ? sc['t' + k + 'b'] : sc['t' + k + 'a'];
      return (scoring.hasValue(ta) && scoring.hasValue(tb)) ? ('(' + ta + '-' + tb + ')') : '';
    };
    const s1a = isA ? sc.s1a : sc.s1b;
    const s1b = isA ? sc.s1b : sc.s1a;
    const s1 = (scoring.hasValue(s1a) && scoring.hasValue(s1b)) ? (s1a + '-' + s1b + tbTxt('1')) : '__-__';
    if (mode === 'draw' && drawFormat === 'oneSet') return s1;
    const s2a = isA ? sc.s2a : sc.s2b;
    const s2b = isA ? sc.s2b : sc.s2a;
    const s2 = (scoring.hasValue(s2a) && scoring.hasValue(s2b)) ? (s2a + '-' + s2b + tbTxt('2')) : '__-__';
    let out = s1 + ' / ' + s2;
    if (res && res.needsTiebreak) {
      const s3a = isA ? sc.s3a : sc.s3b;
      const s3b = isA ? sc.s3b : sc.s3a;
      const s3 = (scoring.hasValue(s3a) && scoring.hasValue(s3b)) ? (s3a + '-' + s3b) : '__-__';
      out += ' / TB ' + s3;
    }
    return out;
  }

  function getCompetitors(t) {
    if (!t) return [];
    const { ranking } = getDeps();
    const list = [];

    if (t.mode === 'draw') {
      const count = (t.draw && t.draw.pairs) || t.N || 0;
      for (let i = 1; i <= count; i++) {
        const name = ranking.playerName(t, i);
        list.push({
          id: 'draw-' + i,
          num: i,
          kind: 'draw',
          name,
          members: [name],
          playerIds: [i],
          group: '',
          searchText: normalizeSearch(name)
        });
      }
      return list;
    }

    if (t.inscription === 'pairs') {
      for (let i = 1; i <= t.N; i += 2) {
        const p1 = ranking.playerName(t, i);
        const p2 = ranking.playerName(t, i + 1);
        const name = p1 + ' / ' + p2;
        list.push({
          id: 'pair-' + i,
          num: i,
          kind: 'pair',
          name,
          members: [p1, p2],
          playerIds: [i, i + 1],
          group: ranking.groupLetterOf(t, i),
          searchText: normalizeSearch(name + ' ' + p1 + ' ' + p2)
        });
      }
      return list;
    }

    for (let i = 1; i <= t.N; i++) {
      const name = ranking.playerName(t, i);
      list.push({
        id: 'player-' + i,
        num: i,
        kind: 'player',
        name,
        members: [name],
        playerIds: [i],
        group: ranking.groupLetterOf(t, i),
        searchText: normalizeSearch(name)
      });
    }
    return list;
  }

  function filterCompetitors(t, queryText) {
    const all = getCompetitors(t);
    const q = normalizeSearch(queryText);
    if (!q) return all;
    return all.filter((c) => c.searchText.includes(q));
  }

  function getCompetitorReport(t, competitorId) {
    if (!t) return null;
    const { scoring, ranking, draw, store } = getDeps();
    const competitors = getCompetitors(t);
    const comp = competitors.find((c) => c.id === competitorId || String(c.num) === String(competitorId));
    if (!comp) return null;

    const pending = [];
    const completed = [];
    const byes = [];
    const restingRounds = [];

    if (t.mode === 'draw') {
      const resolved = draw.resolveDraw(t);
      const statsData = draw.drawStats(t);
      const rankIdx = statsData.rows.findIndex((r) => r.num === comp.num);
      const row = rankIdx >= 0 ? statsData.rows[rankIdx] : null;
      const drawFormat = t.drawFormat || 'simple';

      const processDrawMatch = (m, key, roundIndex, roundLabel, time) => {
        if (!m) return;
        if (m.a !== comp.num && m.b !== comp.num) return;
        const side = m.a === comp.num ? 'A' : 'B';
        const oppId = side === 'A' ? m.b : m.a;

        if (oppId === 0) {
          byes.push({
            key,
            roundIndex,
            roundLabel,
            time,
            statusText: 'Avanza directo (BYE)'
          });
          return;
        }

        const opponentKnown = oppId !== null && oppId > 0;
        const oppTeamName = opponentKnown ? ranking.playerName(t, oppId) : 'Por definir';
        const sc = (t.scores && t.scores[key]) || scoring.emptyScore('draw', drawFormat);
        const res = m.res || { complete: false, error: false, needsTiebreak: false };

        const base = {
          key,
          roundIndex,
          roundNum: roundIndex + 1,
          roundLabel,
          time,
          court: '',
          side,
          partnerName: '',
          myTeamName: comp.name,
          oppTeamName,
          opponentKnown,
          groupBadge: '',
          isFiller: false,
          countsForStats: true,
          isWo: !!(res && res.wo)
        };

        if (res.complete) {
          const outcome = res.winner === side ? 'win' : 'loss';
          const myGames = side === 'A' ? (res.gamesA || 0) : (res.gamesB || 0);
          const oppGames = side === 'A' ? (res.gamesB || 0) : (res.gamesA || 0);
          const mySets = side === 'A' ? (res.setsA || 0) : (res.setsB || 0);
          const oppSets = side === 'A' ? (res.setsB || 0) : (res.setsA || 0);
          completed.push(Object.assign(base, {
            outcome,
            scoreText: formatPerspectiveScore('draw', sc, res, side, drawFormat),
            myGames,
            oppGames,
            mySets,
            oppSets,
            statusText: outcome === 'win' ? 'Victoria' : 'Derrota'
          }));
        } else {
          const statusText = !opponentKnown
            ? 'Esperando rival'
            : (res.needsTiebreak ? 'Falta Super TB' : 'Pendiente');
          pending.push(Object.assign(base, {
            outcome: res.needsTiebreak ? 'in_progress' : 'pending',
            isInProgress: !!res.needsTiebreak,
            scoreText: res.needsTiebreak ? formatPerspectiveScore('draw', sc, res, side, drawFormat) : 'Pendiente',
            statusText
          }));
        }
      };

      resolved.rounds.forEach((round, r) => {
        const roundLabel = draw.drawRoundName(round.length);
        const time = t.startTime ? scoring.addMinutesToTime(t.startTime, r * (t.roundMinutes || 30)) : '';
        round.forEach((m, mi) => {
          processDrawMatch(m, r + '-' + mi, r, roundLabel, time);
        });
      });

      if (resolved.thirdPlace) {
        const time = t.startTime ? scoring.addMinutesToTime(t.startTime, (resolved.rounds.length - 1) * (t.roundMinutes || 30)) : '';
        processDrawMatch(resolved.thirdPlace, '3rd', resolved.rounds.length, 'Partido por el 3er puesto', time);
      }

      const wins = completed.filter((x) => x.outcome === 'win').length;
      const losses = completed.filter((x) => x.outcome === 'loss').length;
      const pf = row ? row.pf : completed.reduce((acc, x) => acc + x.myGames, 0);
      const pc = row ? row.pc : completed.reduce((acc, x) => acc + x.oppGames, 0);
      const pj = completed.length;

      return {
        competitor: comp,
        isDraw: true,
        isPair: true,
        standing: {
          position: rankIdx >= 0 ? rankIdx + 1 : null,
          total: statsData.rows.length,
          groupPosition: null,
          groupTotal: null,
          phaseLabel: row ? row.label : 'En juego',
          champion: !!(row && row.champion),
          row
        },
        pending,
        completed,
        byes,
        restingRounds,
        summary: {
          totalScheduled: pending.length + completed.length,
          pendingCount: pending.length,
          completedCount: completed.length,
          pj,
          wins,
          draws: 0,
          losses,
          gf: pf,
          gc: pc,
          diff: pf - pc,
          sf: completed.reduce((acc, x) => acc + x.mySets, 0),
          sc: completed.reduce((acc, x) => acc + x.oppSets, 0),
          pts: 0,
          winRate: pj > 0 ? Math.round((wins / pj) * 100) : 0,
          avgGf: pj > 0 ? pf / pj : 0,
          avgGc: pj > 0 ? pc / pj : 0,
          ratio: pc > 0 ? pf / pc : (pf > 0 ? Infinity : 0),
          restCount: 0,
          byeCount: byes.length
        }
      };
    }

    // Americano, Mexicano o Regular
    const isPair = t.inscription === 'pairs';
    const allRows = ranking.computeRanking(t);
    const rankIdx = allRows.findIndex((r) => r.num === comp.num);
    const row = rankIdx >= 0 ? allRows[rankIdx] : null;

    let groupPosition = null;
    let groupTotal = null;
    if ((t.groups || 1) > 1 && comp.group) {
      const gi = comp.group.charCodeAt(0) - 65;
      if (gi >= 0 && gi < t.groups) {
        const gRows = ranking.computeRanking(t, gi);
        const gIdx = gRows.findIndex((r) => r.num === comp.num);
        if (gIdx >= 0) {
          groupPosition = gIdx + 1;
          groupTotal = gRows.length;
        }
      }
    }

    const fillerCounts = !!t.fillerCountsForRepeater;
    const target = scoring.gamesOf(t);

    (t.physRounds || []).forEach((round, ri) => {
      const time = t.startTime ? scoring.addMinutesToTime(t.startTime, ri * (t.roundMinutes || 25)) : '';
      let playedThisRound = false;

      round.forEach((m, ci) => {
        if (!m) return;
        const inA = m.a.includes(comp.num);
        const inB = m.b.includes(comp.num);
        if (!inA && !inB) return;

        playedThisRound = true;
        const side = inA ? 'A' : 'B';
        const myIds = side === 'A' ? m.a : m.b;
        const oppIds = side === 'A' ? m.b : m.a;
        const partnerId = isPair ? null : myIds.find((p) => p !== comp.num);
        const partnerName = partnerId ? ranking.playerName(t, partnerId) : '';
        const myTeamName = ranking.playerName(t, myIds[0]) + ' / ' + ranking.playerName(t, myIds[1]);
        const oppTeamName = ranking.playerName(t, oppIds[0]) + ' / ' + ranking.playerName(t, oppIds[1]);
        const skipForStats = !!(m.filler && !fillerCounts && (
          (side === 'A' && m.fillerSide === 'A') ||
          (side === 'B' && (!m.fillerSide || m.fillerSide === 'B'))
        ));

        const key = ri + '-' + ci;
        const sc = (t.scores && t.scores[key]) || scoring.emptyScore(t.mode);
        const res = scoring.computeMatchResult(t.mode, sc, target, t.setFormat);
        const gBadge = (t.groups || 1) > 1 ? groupBadgeText(m) : '';

        const base = {
          key,
          roundIndex: ri,
          roundNum: ri + 1,
          roundLabel: 'Ronda ' + (ri + 1),
          time,
          court: store.courtLabel(t, ci),
          side,
          partnerName,
          myTeamName,
          oppTeamName,
          opponentKnown: true,
          groupBadge: gBadge,
          isFiller: !!m.filler,
          countsForStats: !skipForStats,
          isWo: !!(res && res.wo)
        };

        if (res.complete) {
          const outcome = res.winner === side ? 'win' : (res.winner ? 'loss' : 'draw');
          const myGames = side === 'A' ? res.gamesA : res.gamesB;
          const oppGames = side === 'A' ? res.gamesB : res.gamesA;
          const mySets = side === 'A' ? (res.setsA || 0) : (res.setsB || 0);
          const oppSets = side === 'A' ? (res.setsB || 0) : (res.setsA || 0);
          completed.push(Object.assign(base, {
            outcome,
            scoreText: formatPerspectiveScore(t.mode, sc, res, side),
            myGames,
            oppGames,
            mySets,
            oppSets,
            statusText: outcome === 'win' ? 'Victoria' : (outcome === 'loss' ? 'Derrota' : 'Empate')
          }));
        } else {
          const st = scoring.matchStatusLabel(res);
          pending.push(Object.assign(base, {
            outcome: res.needsTiebreak ? 'in_progress' : 'pending',
            isInProgress: !!res.needsTiebreak,
            scoreText: res.needsTiebreak ? formatPerspectiveScore(t.mode, sc, res, side) : 'Pendiente',
            statusText: st.text
          }));
        }
      });

      if (!playedThisRound) {
        restingRounds.push({
          roundIndex: ri,
          roundNum: ri + 1,
          roundLabel: 'Ronda ' + (ri + 1),
          time
        });
      }
    });

    const pj = row ? row.pj : completed.filter((x) => x.countsForStats).length;
    const wins = row ? row.pg : completed.filter((x) => x.countsForStats && x.outcome === 'win').length;
    const draws = row ? row.pe : completed.filter((x) => x.countsForStats && x.outcome === 'draw').length;
    const losses = row ? row.pp : completed.filter((x) => x.countsForStats && x.outcome === 'loss').length;
    const gf = row ? row.gf : 0;
    const gc = row ? row.gc : 0;
    const sf = row ? row.sf : 0;
    const scSets = row ? row.sc : 0;
    const pts = row ? row.pts : 0;
    const ratio = row ? row.ratio : (gc > 0 ? gf / gc : (gf > 0 ? Infinity : 0));

    return {
      competitor: comp,
      isDraw: false,
      isPair,
      standing: {
        position: rankIdx >= 0 ? rankIdx + 1 : null,
        total: allRows.length,
        groupPosition,
        groupTotal,
        phaseLabel: null,
        champion: false,
        row
      },
      pending,
      completed,
      byes,
      restingRounds,
      summary: {
        totalScheduled: pending.length + completed.length,
        pendingCount: pending.length,
        completedCount: completed.length,
        pj,
        wins,
        draws,
        losses,
        gf,
        gc,
        diff: gf - gc,
        sf,
        sc: scSets,
        pts,
        winRate: pj > 0 ? Math.round((wins / pj) * 100) : 0,
        avgGf: pj > 0 ? gf / pj : 0,
        avgGc: pj > 0 ? gc / pj : 0,
        ratio,
        restCount: restingRounds.length,
        byeCount: 0
      }
    };
  }

  function buildCompetitorWhatsAppText(t, report) {
    if (!t || !report) return '';
    const c = report.competitor;
    const s = report.summary;
    const st = report.standing;
    const lines = [];
    lines.push('🎾 *' + t.name + ' — Consulta*');
    lines.push('👤 *' + c.name + '*' + (c.group ? (' (Grupo ' + c.group + ')') : ''));

    if (report.isDraw) {
      lines.push('🏆 Fase: ' + (st.phaseLabel || 'En juego') + ' | PJ: ' + s.pj + ' | PG: ' + s.wins + ' | ' + s.gf + '-' + s.gc);
    } else {
      const posTxt = st.position ? ('#' + st.position + ' de ' + st.total) : '-';
      const diffTxt = (s.diff > 0 ? '+' : '') + s.diff;
      lines.push('🏆 Posición: ' + posTxt + ' | PJ: ' + s.pj + ' | G-E-P: ' + s.wins + '-' + s.draws + '-' + s.losses + ' | GF/GC: ' + s.gf + '-' + s.gc + ' (' + diffTxt + ')');
    }
    lines.push('');

    lines.push('⏳ *Juegos pendientes (' + report.pending.length + ')*');
    if (report.pending.length === 0) {
      lines.push('• Sin juegos pendientes.');
    } else {
      report.pending.forEach((m) => {
        const meta = [m.roundLabel, m.time, m.court].filter(Boolean).join(' · ');
        const partner = m.partnerName ? (' (con ' + m.partnerName + ')') : '';
        lines.push('• ' + meta + ': vs ' + m.oppTeamName + partner);
      });
    }
    lines.push('');

    lines.push('✅ *Juegos realizados (' + report.completed.length + ')*');
    if (report.completed.length === 0) {
      lines.push('• Todavía no hay juegos completados.');
    } else {
      report.completed.forEach((m) => {
        const icon = m.outcome === 'win' ? '🟢' : (m.outcome === 'loss' ? '🔴' : '🟡');
        const partner = m.partnerName ? (' (con ' + m.partnerName + ')') : '';
        lines.push(icon + ' ' + m.roundLabel + ': *' + m.scoreText + '* vs ' + m.oppTeamName + partner);
      });
    }

    return lines.join('\n').trim();
  }

  const api = {
    normalizeSearch,
    formatPerspectiveScore,
    getCompetitors,
    filterCompetitors,
    getCompetitorReport,
    buildCompetitorWhatsAppText
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.PadelQuery = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
