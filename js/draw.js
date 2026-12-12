(function (global) {
  'use strict';

  function getScoring() {
    if (typeof module !== 'undefined' && module.exports) return require('./scoring.js');
    return global.PadelScoring;
  }

  function getRanking() {
    if (typeof module !== 'undefined' && module.exports) return require('./ranking.js');
    return global.PadelRanking;
  }

  function seedOrder(S) {
    let o = [1, 2];
    while (o.length < S) {
      const n = o.length * 2;
      o = o.flatMap((x) => [x, n + 1 - x]);
    }
    return o;
  }

  function drawSizeFor(P) {
    let S = 4;
    while (S < P) S *= 2;
    return S;
  }

  function defaultSlots(P, S) {
    return seedOrder(S).map((sd) => (sd <= P ? sd : 0));
  }

  function randomSlots(P, S) {
    const perm = [];
    for (let i = 1; i <= P; i++) perm.push(i);
    for (let i = perm.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }
    return seedOrder(S).map((sd) => (sd <= P ? perm[sd - 1] : 0));
  }

  function slotsValid(slots) {
    for (let m = 0; m < slots.length / 2; m++) {
      if (slots[2 * m] === 0 && slots[2 * m + 1] === 0) return false;
    }
    return true;
  }

  function drawRoundName(matches) {
    return ({
      1: 'Final',
      2: 'Semifinales',
      4: 'Cuartos de final',
      8: 'Octavos de final',
      16: 'Dieciseisavos'
    })[matches] || ('Ronda de ' + (matches * 2));
  }

  function drawHasScores(t) {
    const scoring = getScoring();
    return Object.keys(t.scores || {}).some((k) => {
      const sc = t.scores[k];
      if (!sc) return false;
      if (sc.wo) return true;
      return scoring.hasValue(sc.a) || scoring.hasValue(sc.b) ||
        scoring.hasValue(sc.s1a) || scoring.hasValue(sc.s1b) ||
        scoring.hasValue(sc.s2a) || scoring.hasValue(sc.s2b);
    });
  }

  // Resuelve todo el cuadro eliminatorio y el partido opcional por 3er puesto
  function resolveDraw(t) {
    const scoring = getScoring();
    const S = t.draw.size;
    const slots = t.draw.slots;
    const drawFormat = t.drawFormat || 'simple';
    const rounds = [];
    let count = S / 2;
    let r = 0;

    while (count >= 1) {
      const round = [];
      for (let m = 0; m < count; m++) {
        let a, b;
        if (r === 0) {
          a = slots[2 * m];
          b = slots[2 * m + 1];
        } else {
          a = rounds[r - 1][2 * m].winner;
          b = rounds[r - 1][2 * m + 1].winner;
        }
        const sc = (t.scores && t.scores[r + '-' + m]) || scoring.emptyScore('draw', drawFormat);
        let winner = null;
        let loser = null;
        let auto = false;
        let error = false;
        let res = { complete: false, error: false, needsTiebreak: false };

        if (a === 0 && b === 0) {
          winner = 0;
          auto = true;
        } else if (a === 0 && b > 0) {
          winner = b;
          auto = true;
        } else if (b === 0 && a > 0) {
          winner = a;
          auto = true;
        } else if (a > 0 && b > 0) {
          res = scoring.computeMatchResult('draw', sc, null, null, drawFormat);
          error = !!res.error;
          if (res.complete && res.winner) {
            winner = res.winner === 'A' ? a : b;
            loser = res.winner === 'A' ? b : a;
          }
        }
        round.push({ a, b, winner, loser, auto, error, res });
      }
      rounds.push(round);
      count = count / 2;
      r++;
    }

    // Partido opcional por 3er puesto (perdedores de semifinales)
    let thirdPlace = null;
    if (t.draw.thirdPlace && rounds.length >= 2) {
      const semi = rounds[rounds.length - 2];
      const a = semi[0] && semi[0].loser ? semi[0].loser : null;
      const b = semi[1] && semi[1].loser ? semi[1].loser : null;
      const sc = (t.scores && t.scores['3rd']) || scoring.emptyScore('draw', drawFormat);
      let winner = null, loser = null, error = false;
      let res = { complete: false, error: false, needsTiebreak: false };
      if (a > 0 && b > 0) {
        res = scoring.computeMatchResult('draw', sc, null, null, drawFormat);
        error = !!res.error;
        if (res.complete && res.winner) {
          winner = res.winner === 'A' ? a : b;
          loser = res.winner === 'A' ? b : a;
        }
      }
      thirdPlace = { a, b, winner, loser, auto: false, error, res };
    }

    return { rounds, thirdPlace };
  }

  function cascadeClear(t, old) {
    const scoring = getScoring();
    const drawFormat = t.drawFormat || 'simple';
    const R = old.rounds.length;
    for (let r = 1; r < R; r++) {
      const cur = resolveDraw(t);
      cur.rounds[r].forEach((m, mi) => {
        const o = old.rounds[r][mi];
        if (m.a !== o.a || m.b !== o.b) {
          t.scores[r + '-' + mi] = scoring.emptyScore('draw', drawFormat);
        }
      });
    }
    if (t.draw.thirdPlace && old.thirdPlace) {
      const cur = resolveDraw(t);
      if (cur.thirdPlace && (cur.thirdPlace.a !== old.thirdPlace.a || cur.thirdPlace.b !== old.thirdPlace.b)) {
        t.scores['3rd'] = scoring.emptyScore('draw', drawFormat);
      }
    }
  }

  function drawStats(t) {
    const ranking = getRanking();
    const res = resolveDraw(t);
    const P = t.draw.pairs;
    const st = {};
    for (let i = 1; i <= P; i++) {
      st[i] = {
        num: i,
        name: ranking.playerName(t, i),
        pj: 0, pg: 0, pp: 0,
        pf: 0, pc: 0,
        elimRound: null,
        champion: false,
        thirdPlaceResult: null // '3rd' | '4th'
      };
    }

    res.rounds.forEach((round, r) => {
      round.forEach((m) => {
        if (m.winner === null || m.winner === 0) return;
        if (!m.auto && m.res && m.res.complete) {
          const ga = m.res.gamesA || 0;
          const gb = m.res.gamesB || 0;
          st[m.a].pj++; st[m.b].pj++;
          st[m.a].pf += ga; st[m.a].pc += gb;
          st[m.b].pf += gb; st[m.b].pc += ga;
          if (m.winner === m.a) { st[m.a].pg++; st[m.b].pp++; }
          else { st[m.b].pg++; st[m.a].pp++; }
        }
        const loser = m.a === m.winner ? m.b : m.a;
        if (loser > 0) st[loser].elimRound = r;
        if (r === res.rounds.length - 1 && m.winner > 0) st[m.winner].champion = true;
      });
    });

    if (res.thirdPlace && res.thirdPlace.winner > 0) {
      const tp = res.thirdPlace;
      if (tp.res && tp.res.complete) {
        const ga = tp.res.gamesA || 0;
        const gb = tp.res.gamesB || 0;
        st[tp.a].pj++; st[tp.b].pj++;
        st[tp.a].pf += ga; st[tp.a].pc += gb;
        st[tp.b].pf += gb; st[tp.b].pc += ga;
        if (tp.winner === tp.a) { st[tp.a].pg++; st[tp.b].pp++; }
        else { st[tp.b].pg++; st[tp.a].pp++; }
      }
      st[tp.winner].thirdPlaceResult = '3rd';
      if (tp.loser > 0) st[tp.loser].thirdPlaceResult = '4th';
    }

    const finalDone = res.rounds.length > 0 && res.rounds[res.rounds.length - 1][0].winner > 0;
    const rows = Object.values(st).map((x) => {
      let label, key;
      if (x.champion) {
        label = 'Campeón';
        key = 0;
      } else if (x.thirdPlaceResult === '3rd') {
        label = '3er puesto';
        key = 2.1;
      } else if (x.thirdPlaceResult === '4th') {
        label = '4to puesto';
        key = 2.2;
      } else if (x.elimRound === null) {
        label = 'En competencia';
        // Mientras el torneo está en juego, quienes siguen vivos van arriba; si ya hay campeón, quedan debajo del campeón
        key = finalDone ? 0.5 : 0.1;
      } else {
        const matches = res.rounds[x.elimRound].length;
        label = ({
          1: 'Finalista',
          2: 'Semifinalista',
          4: 'Cuartofinalista',
          8: 'Octavofinalista',
          16: 'Dieciseisavos'
        })[matches] || 'Eliminado';
        key = Math.log2(matches) + 1;
      }
      x.label = label;
      x.key = key;
      x.diff = x.pf - x.pc;
      x.ratio = x.pc > 0 ? (x.pf / x.pc) : (x.pf > 0 ? Infinity : 0);
      return x;
    });

    rows.sort((p, q) => {
      if (p.key !== q.key) return p.key - q.key;
      if (p.pg !== q.pg) return q.pg - p.pg;
      if (p.ratio !== q.ratio) {
        if (p.ratio === Infinity) return -1;
        if (q.ratio === Infinity) return 1;
        return q.ratio - p.ratio;
      }
      return (q.pf - q.pc) - (p.pf - p.pc) || q.pf - p.pf;
    });

    return { rows, res };
  }

  function drawMinutes(t, courts) {
    const scoring = getScoring();
    const res = resolveDraw(t);
    const perMatch = t.roundMinutes || scoring.defaultRoundMinutes('draw', null, null, t.drawFormat || 'simple');
    let total = 0;
    res.rounds.forEach((round) => {
      const real = round.filter((m) => !(m.a === 0 || m.b === 0)).length;
      if (real > 0) total += Math.ceil(real / (courts || 1)) * perMatch;
    });
    if (t.draw.thirdPlace) total += perMatch;
    return total;
  }

  function makeDrawTournament(name, P, courts, opts) {
    const scoring = getScoring();
    opts = opts || {};
    const S = drawSizeFor(P);
    const slots = opts.slots ? opts.slots.slice() : defaultSlots(P, S);
    const drawFormat = opts.drawFormat || 'simple';
    const thirdPlace = !!opts.thirdPlace && S >= 4;
    const players = {};
    for (let i = 1; i <= P; i++) {
      players[i] = (opts.names && opts.names[i - 1]) ? opts.names[i - 1] : ('Pareja ' + i);
    }
    const roundMinutes = opts.roundMinutes || scoring.defaultRoundMinutes('draw', null, null, drawFormat);
    const totalMatches = (P - 1) + (thirdPlace ? 1 : 0);
    const t = {
      id: 't' + Date.now() + Math.floor(Math.random() * 10000),
      name: name || 'Draw',
      mode: 'draw',
      drawFormat,
      N: P,
      courts: courts || 2,
      gamesPerMatch: null,
      setFormat: null,
      groups: 1,
      groupSizes: [P],
      startTime: opts.startTime || '',
      roundMinutes,
      courtNames: opts.courtNames || {},
      players,
      physRounds: [],
      totalMatches,
      fillerCount: 0,
      extraOpponentCount: 0,
      archived: false,
      draw: { size: S, pairs: P, slots, thirdPlace },
      scores: {}
    };
    for (let r = 0, c = S / 2; c >= 1; r++, c /= 2) {
      for (let m = 0; m < c; m++) {
        t.scores[r + '-' + m] = scoring.emptyScore('draw', drawFormat);
      }
    }
    if (thirdPlace) {
      t.scores['3rd'] = scoring.emptyScore('draw', drawFormat);
    }
    return t;
  }

  /**
   * Genera automáticamente un cuadro final (Oro o Plata) a partir de la tabla actual
   * de un torneo de grupos (o tabla general), cruzando 1º Grupo A vs 2º Grupo B, etc.
   */
  function buildDrawFromStandings(sourceTournament, config) {
    const ranking = getRanking();
    config = config || {};
    const tier = config.tier || 'gold'; // 'gold' | 'silver'
    const perGroup = Number(config.perGroup) || 2;
    const drawFormat = config.drawFormat || (sourceTournament.mode === 'regular' ? (sourceTournament.setFormat === 'short' ? 'short' : 'regular') : 'simple');
    const thirdPlace = !!config.thirdPlace;
    const numGroups = sourceTournament.groups || 1;
    const isPairs = sourceTournament.inscription === 'pairs';

    let seededEntries = [];

    if (numGroups > 1) {
      const groupTables = [];
      for (let gi = 0; gi < numGroups; gi++) {
        groupTables.push(ranking.computeRanking(sourceTournament, gi));
      }
      if (tier === 'gold') {
        // Sembrado en serpiente / cruce de grupos: todos los 1º, luego los 2º en orden inverso, etc.
        for (let rank = 0; rank < perGroup; rank++) {
          const indices = [];
          for (let gi = 0; gi < numGroups; gi++) indices.push(gi);
          if (rank % 2 === 1) indices.reverse();
          for (const gi of indices) {
            const row = groupTables[gi][rank];
            if (row) seededEntries.push(row);
          }
        }
      } else {
        // Cuadro Plata / Consolación: del puesto perGroup en adelante
        const maxLen = Math.max(...groupTables.map((gt) => gt.length));
        for (let rank = perGroup; rank < maxLen; rank++) {
          const indices = [];
          for (let gi = 0; gi < numGroups; gi++) indices.push(gi);
          if ((rank - perGroup) % 2 === 1) indices.reverse();
          for (const gi of indices) {
            const row = groupTables[gi][rank];
            if (row) seededEntries.push(row);
          }
        }
      }
    } else {
      const table = ranking.computeRanking(sourceTournament);
      const count = Number(config.totalQualifiers) || Math.min(8, table.length);
      seededEntries = tier === 'gold' ? table.slice(0, count) : table.slice(count);
    }

    // Si el origen era individual, armar parejas sembradas (1º+Nº, 2º+(N-1)º) o usar nombres individuales según config
    let names = [];
    if (!isPairs && config.pairUpIndividuals && seededEntries.length >= 6) {
      const usable = seededEntries.length - (seededEntries.length % 2);
      const pairCount = Math.min(16, usable / 2);
      for (let i = 0; i < pairCount; i++) {
        names.push(seededEntries[i].name + ' / ' + seededEntries[usable - 1 - i].name);
      }
    } else {
      names = seededEntries.slice(0, 16).map((r) => r.name);
    }

    if (names.length < 3) {
      return { ok: false, msg: 'Se necesitan al menos 3 clasificados para generar este cuadro.' };
    }

    const tierLabel = tier === 'silver' ? 'Cuadro Plata' : 'Fase Final (Oro)';
    const title = (config.name && config.name.trim()) || (sourceTournament.name + ' — ' + tierLabel);
    const tournament = makeDrawTournament(title, names.length, sourceTournament.courts || 2, {
      names,
      drawFormat,
      thirdPlace,
      startTime: sourceTournament.startTime || '',
      courtNames: Object.assign({}, sourceTournament.courtNames || {})
    });
    return { ok: true, tournament };
  }

  const api = {
    seedOrder,
    drawSizeFor,
    defaultSlots,
    randomSlots,
    slotsValid,
    drawRoundName,
    drawHasScores,
    resolveDraw,
    cascadeClear,
    drawStats,
    drawMinutes,
    makeDrawTournament,
    buildDrawFromStandings
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.PadelDraw = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
