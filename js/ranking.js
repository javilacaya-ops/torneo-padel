(function (global) {
  'use strict';

  function getScoring() {
    if (typeof module !== 'undefined' && module.exports) return require('./scoring.js');
    return global.PadelScoring;
  }

  function playerName(t, num) {
    return (t && t.players && t.players[num]) ? t.players[num] : ('Jugador ' + num);
  }

  function groupPlayerRange(t, gi) {
    const sizes = t.groupSizes && t.groupSizes.length ? t.groupSizes : [t.N];
    let offset = 0;
    for (let i = 0; i < gi; i++) offset += sizes[i];
    return { start: offset + 1, end: offset + sizes[gi] };
  }

  function groupLetterOf(t, num) {
    if (!t.groupSizes || t.groupSizes.length <= 1) return '';
    for (let gi = 0; gi < t.groupSizes.length; gi++) {
      const r = groupPlayerRange(t, gi);
      if (num >= r.start && num <= r.end) return String.fromCharCode(65 + gi);
    }
    return '';
  }

  function defaultRankingCriteria(mode) {
    if (mode === 'regular') return 'points';
    return 'gf';
  }

  function formatRatio(r) {
    if (r === Infinity) return '∞';
    if (!Number.isFinite(r)) return '0.00';
    return r.toFixed(2);
  }

  function compareRatio(a, b) {
    if (a.ratio === Infinity && b.ratio === Infinity) {
      return b.gf - a.gf;
    }
    if (a.ratio === Infinity) return -1;
    if (b.ratio === Infinity) return 1;
    if (b.ratio !== a.ratio) return b.ratio - a.ratio;
    return b.gf - a.gf;
  }

  /**
   * Calcula clasificación completa con:
   * - PJ, PG, PE, PP, Sets (SF/SC/SDif), Games/Puntos (GF/GC/Dif), Puntos, Promedio (GF/PJ), Ratio (GF/GC justo con ∞)
   * - Respeto a `fillerCountsForRepeater` (por defecto false: la pareja de relleno no gana ni pierde stats extra)
   * - Desempate Head-to-Head (enfrentamiento directo) en empates de 2 competidores en modalidad de parejas o puntos
   */
  function computeRanking(t, groupIndex, overrideCriteria) {
    const scoring = getScoring();
    let playerIds;
    if (groupIndex === undefined || groupIndex === null || !t.groupSizes || t.groupSizes.length <= 1) {
      playerIds = [];
      for (let i = 1; i <= t.N; i++) playerIds.push(i);
    } else {
      const { start, end } = groupPlayerRange(t, groupIndex);
      playerIds = [];
      for (let i = start; i <= end; i++) playerIds.push(i);
    }

    const ptsWin = (t.pointsScheme === '2-1-0') ? 2 : 3;
    const ptsDraw = 1;
    const fillerCounts = !!t.fillerCountsForRepeater;
    const stats = {};
    playerIds.forEach((i) => {
      stats[i] = { pj: 0, pg: 0, pe: 0, pp: 0, sf: 0, sc: 0, gf: 0, gc: 0, pts: 0 };
    });

    // Mapa Head-to-Head para desempates directos: h2h[idA][idB] = balance victorias (idA - idB)
    const h2h = {};
    const addH2H = (idA, idB, delta) => {
      if (!h2h[idA]) h2h[idA] = {};
      h2h[idA][idB] = (h2h[idA][idB] || 0) + delta;
    };

    const isPairMode = t.inscription === 'pairs';
    const unitIdOf = (p) => (isPairMode ? (p % 2 === 1 ? p : p - 1) : p);

    (t.physRounds || []).forEach((round, ri) => {
      round.forEach((m, ci) => {
        if (!m) return;
        if (groupIndex !== undefined && groupIndex !== null && (m.group || 0) !== groupIndex && m.cross !== groupIndex) return;
        const sc = t.scores[ri + '-' + ci];
        const res = scoring.computeMatchResult(t.mode, sc, scoring.gamesOf(t), t.setFormat);
        if (!res.complete) return;

        const skipSideA = m.filler && !fillerCounts && m.fillerSide === 'A';
        const skipSideB = m.filler && !fillerCounts && (!m.fillerSide || m.fillerSide === 'B');

        if (!skipSideA) {
          m.a.forEach((p) => {
            if (!stats[p]) return;
            const s = stats[p];
            s.pj += 1;
            s.gf += res.gamesA;
            s.gc += res.gamesB;
            s.sf += (res.setsA || 0);
            s.sc += (res.setsB || 0);
            if (res.winner === 'A') { s.pg += 1; s.pts += ptsWin; }
            else if (res.winner === 'B') { s.pp += 1; }
            else { s.pe += 1; s.pts += ptsDraw; }
          });
        }

        if (!skipSideB) {
          m.b.forEach((p) => {
            if (!stats[p]) return;
            const s = stats[p];
            s.pj += 1;
            s.gf += res.gamesB;
            s.gc += res.gamesA;
            s.sf += (res.setsB || 0);
            s.sc += (res.setsA || 0);
            if (res.winner === 'B') { s.pg += 1; s.pts += ptsWin; }
            else if (res.winner === 'A') { s.pp += 1; }
            else { s.pe += 1; s.pts += ptsDraw; }
          });
        }

        if (!skipSideA && !skipSideB && res.winner) {
          if (isPairMode) {
            const ua = unitIdOf(m.a[0]);
            const ub = unitIdOf(m.b[0]);
            addH2H(ua, ub, res.winner === 'A' ? 1 : -1);
            addH2H(ub, ua, res.winner === 'B' ? 1 : -1);
          } else {
            for (const pa of m.a) {
              for (const pb of m.b) {
                addH2H(pa, pb, res.winner === 'A' ? 1 : -1);
                addH2H(pb, pa, res.winner === 'B' ? 1 : -1);
              }
            }
          }
        }
      });
    });

    const rows = playerIds.map((i) => {
      const s = stats[i];
      const ratio = s.gc > 0 ? (s.gf / s.gc) : (s.gf > 0 ? Infinity : 0);
      const avg = s.pj > 0 ? (s.gf / s.pj) : 0;
      return {
        num: i,
        group: groupLetterOf(t, i),
        name: playerName(t, i),
        pj: s.pj,
        pg: s.pg,
        pe: s.pe,
        pp: s.pp,
        sf: s.sf,
        sc: s.sc,
        sdiff: s.sf - s.sc,
        gf: s.gf,
        gc: s.gc,
        diff: s.gf - s.gc,
        pts: s.pts,
        avg,
        ratio,
        isPair: false
      };
    });

    let out = rows;
    if (isPairMode) {
      out = rows
        .filter((r) => r.num % 2 === 1)
        .map((r) => Object.assign({}, r, {
          name: playerName(t, r.num) + ' / ' + playerName(t, r.num + 1),
          isPair: true
        }));
    }

    const criteria = overrideCriteria || t.rankingCriteria || defaultRankingCriteria(t.mode);

    function primaryComparator(a, b) {
      if (criteria === 'points') {
        return (b.pts - a.pts) || (b.pg - a.pg) || (b.sdiff - a.sdiff) || (b.diff - a.diff) || (b.gf - a.gf) || compareRatio(a, b);
      }
      if (criteria === 'avg') {
        return (b.avg - a.avg) || (b.diff - a.diff) || (b.pg - a.pg) || compareRatio(a, b);
      }
      if (criteria === 'ratio') {
        return compareRatio(a, b) || (b.diff - a.diff) || (b.pg - a.pg) || (b.gf - a.gf);
      }
      // 'gf' (default Americano / Mexicano)
      return (b.gf - a.gf) || (b.diff - a.diff) || (b.pg - a.pg) || compareRatio(a, b);
    }

    out.sort(primaryComparator);

    // Desempate Head-to-Head cuando exactamente 2 competidores quedan empatados en el criterio principal
    const mainMetric = (r) => {
      if (criteria === 'points') return r.pts;
      if (criteria === 'avg') return Math.round(r.avg * 10000);
      if (criteria === 'ratio') return r.ratio === Infinity ? 'INF' : Math.round(r.ratio * 10000);
      return r.gf;
    };

    for (let i = 0; i < out.length - 1; i++) {
      const mCur = mainMetric(out[i]);
      const mNext = mainMetric(out[i + 1]);
      if (mCur === mNext) {
        const prevSame = i > 0 && mainMetric(out[i - 1]) === mCur;
        const nextSame = i + 2 < out.length && mainMetric(out[i + 2]) === mCur;
        if (!prevSame && !nextSame) {
          const a = out[i], b = out[i + 1];
          const direct = (h2h[a.num] && h2h[a.num][b.num]) || 0;
          if (direct < 0) {
            out[i] = b;
            out[i + 1] = a;
          }
        }
      }
    }

    return out;
  }

  const api = {
    playerName,
    groupPlayerRange,
    groupLetterOf,
    defaultRankingCriteria,
    formatRatio,
    computeRanking
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.PadelRanking = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
