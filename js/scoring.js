(function (global) {
  'use strict';

  function defaultRoundMinutes(mode, gamesPerMatch, setFormat, drawFormat) {
    if (mode === 'draw') {
      if (drawFormat === 'regular') return 60;
      if (drawFormat === 'short') return 40;
      if (drawFormat === 'oneSet') return 35;
      return 30;
    }
    if (mode === 'regular') {
      return setFormat === 'short' ? 40 : 60;
    }
    // americano / mexicano
    const g = Number(gamesPerMatch) || 4;
    if (g >= 28) return 22;
    if (g >= 16) return 16;
    if (g >= 6) return 30;
    return 20;
  }

  function isPointsTarget(target) {
    return Number(target) >= 12;
  }

  function gamesOf(t) {
    return (t && t.gamesPerMatch) ? Number(t.gamesPerMatch) : 4;
  }

  function emptyScore(mode, drawFormat) {
    if (mode === 'draw') {
      const df = drawFormat || 'simple';
      if (df === 'regular' || df === 'short') {
        return { s1a: '', s1b: '', s2a: '', s2b: '', s3a: '', s3b: '', t1a: '', t1b: '', t2a: '', t2b: '', wo: null };
      }
      if (df === 'oneSet') {
        return { s1a: '', s1b: '', t1a: '', t1b: '', wo: null };
      }
      return { a: '', b: '', wo: null };
    }
    if (mode === 'regular') {
      return { s1a: '', s1b: '', s2a: '', s2b: '', s3a: '', s3b: '', t1a: '', t1b: '', t2a: '', t2b: '', wo: null };
    }
    // americano / mexicano
    return { ga: '', gb: '', wo: null };
  }

  function setValid(a, b, fmt) {
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) return false;
    const hi = Math.max(a, b);
    const lo = Math.min(a, b);
    if (fmt === 'short') {
      // Short set a 4: 4-0, 4-1, 4-2 o 4-3 (tiebreak si empatan 3-3)
      return hi === 4 && lo <= 3;
    }
    // Set clásico a 6: 6-0..6-4, 7-5 o 7-6 (tiebreak si empatan 6-6)
    return (hi === 6 && lo <= 4) || (hi === 7 && (lo === 5 || lo === 6));
  }

  function setIsTiebreak(a, b, fmt) {
    const hi = Math.max(a, b);
    const lo = Math.min(a, b);
    return fmt === 'short' ? (hi === 4 && lo === 3) : (hi === 7 && lo === 6);
  }

  // Tiebreak de set (a 7 con diferencia de 2): 7-0..7-5, o >=8 con diferencia exacta de 2 (8-6, 9-7...)
  function tbPointsValid(sa, sb, ta, tb) {
    const na = Number(ta);
    const nb = Number(tb);
    if (!Number.isInteger(na) || !Number.isInteger(nb) || na < 0 || nb < 0) return false;
    const hi = Math.max(na, nb);
    const lo = Math.min(na, nb);
    const validScore = (hi === 7 && lo <= 5) || (hi > 7 && hi - lo === 2);
    if (!validScore) return false;
    return (na > nb) === (Number(sa) > Number(sb));
  }

  // Super tiebreak (a 10 con diferencia de 2): 10-0..10-8, o >=11 con diferencia exacta de 2 (11-9, 12-10...)
  function superTbValid(a, b) {
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) return false;
    const hi = Math.max(a, b);
    const lo = Math.min(a, b);
    return (hi === 10 && lo <= 8) || (hi > 10 && hi - lo === 2);
  }

  function hasValue(v) {
    return v !== '' && v !== null && v !== undefined;
  }

  function walkoverScore(mode, winnerSide, games, setFormat, drawFormat) {
    const g = Number(games) || 4;
    if (mode === 'americano' || mode === 'mexicano') {
      return {
        ga: winnerSide === 'A' ? g : 0,
        gb: winnerSide === 'B' ? g : 0,
        wo: winnerSide
      };
    }
    if (mode === 'draw') {
      const df = drawFormat || 'simple';
      if (df === 'simple') {
        return { a: winnerSide === 'A' ? 6 : 0, b: winnerSide === 'B' ? 6 : 0, wo: winnerSide };
      }
      if (df === 'oneSet') {
        return { s1a: winnerSide === 'A' ? 6 : 0, s1b: winnerSide === 'B' ? 6 : 0, t1a: '', t1b: '', wo: winnerSide };
      }
      const maxG = df === 'short' ? 4 : 6;
      return {
        s1a: winnerSide === 'A' ? maxG : 0, s1b: winnerSide === 'B' ? maxG : 0,
        s2a: winnerSide === 'A' ? maxG : 0, s2b: winnerSide === 'B' ? maxG : 0,
        s3a: '', s3b: '', t1a: '', t1b: '', t2a: '', t2b: '', wo: winnerSide
      };
    }
    // regular
    const maxG = setFormat === 'short' ? 4 : 6;
    return {
      s1a: winnerSide === 'A' ? maxG : 0, s1b: winnerSide === 'B' ? maxG : 0,
      s2a: winnerSide === 'A' ? maxG : 0, s2b: winnerSide === 'B' ? maxG : 0,
      s3a: '', s3b: '', t1a: '', t1b: '', t2a: '', t2b: '', wo: winnerSide
    };
  }

  function computeRegularLikeResult(sc, setFormat) {
    const fmt = setFormat || 'set';
    for (const k of ['1', '2']) {
      const a = sc['s' + k + 'a'];
      const b = sc['s' + k + 'b'];
      if (hasValue(a) && hasValue(b)) {
        const na = Number(a);
        const nb = Number(b);
        if (!setValid(na, nb, fmt)) {
          return { complete: false, error: true, badSet: fmt, needsTiebreak: false };
        }
        const ta = sc['t' + k + 'a'];
        const tb = sc['t' + k + 'b'];
        if (setIsTiebreak(na, nb, fmt) && (hasValue(ta) || hasValue(tb))) {
          if (!hasValue(ta) || !hasValue(tb) || !tbPointsValid(na, nb, ta, tb)) {
            return { complete: false, error: true, badTb: true, needsTiebreak: false };
          }
        }
      }
    }

    if (!hasValue(sc.s1a) || !hasValue(sc.s1b) || !hasValue(sc.s2a) || !hasValue(sc.s2b)) {
      return { complete: false, error: false, needsTiebreak: false };
    }

    const n1a = Number(sc.s1a), n1b = Number(sc.s1b);
    const n2a = Number(sc.s2a), n2b = Number(sc.s2b);
    if (n1a === n1b || n2a === n2b) {
      return { complete: false, error: true, needsTiebreak: false };
    }

    const w1 = n1a > n1b ? 'A' : 'B';
    const w2 = n2a > n2b ? 'A' : 'B';
    let gamesA = n1a + n2a;
    let gamesB = n1b + n2b;
    let setsA = (w1 === 'A' ? 1 : 0) + (w2 === 'A' ? 1 : 0);
    let setsB = (w1 === 'B' ? 1 : 0) + (w2 === 'B' ? 1 : 0);

    if (w1 === w2) {
      return { complete: true, error: false, needsTiebreak: false, gamesA, gamesB, setsA, setsB, winner: w1, wo: sc.wo || null };
    }

    // 1-1: requiere super tiebreak a 10 con diferencia de 2
    if (!hasValue(sc.s3a) || !hasValue(sc.s3b)) {
      return { complete: false, error: false, needsTiebreak: true, gamesA, gamesB, setsA, setsB };
    }
    const n3a = Number(sc.s3a), n3b = Number(sc.s3b);
    if (!superTbValid(n3a, n3b)) {
      return { complete: false, error: true, badSuperTb: true, needsTiebreak: true, gamesA, gamesB, setsA, setsB };
    }
    const w3 = n3a > n3b ? 'A' : 'B';
    if (w3 === 'A') { gamesA += 1; setsA += 1; } else { gamesB += 1; setsB += 1; }
    return { complete: true, error: false, needsTiebreak: true, gamesA, gamesB, setsA, setsB, winner: w3, wo: sc.wo || null };
  }

  function computeOneSetResult(sc) {
    if (!hasValue(sc.s1a) || !hasValue(sc.s1b)) {
      return { complete: false, error: false, needsTiebreak: false };
    }
    const n1a = Number(sc.s1a), n1b = Number(sc.s1b);
    if (!setValid(n1a, n1b, 'set')) {
      return { complete: false, error: true, badSet: 'set', needsTiebreak: false };
    }
    const ta = sc.t1a, tb = sc.t1b;
    if (setIsTiebreak(n1a, n1b, 'set') && (hasValue(ta) || hasValue(tb))) {
      if (!hasValue(ta) || !hasValue(tb) || !tbPointsValid(n1a, n1b, ta, tb)) {
        return { complete: false, error: true, badTb: true, needsTiebreak: false };
      }
    }
    const w = n1a > n1b ? 'A' : 'B';
    return {
      complete: true, error: false, needsTiebreak: false,
      gamesA: n1a, gamesB: n1b,
      setsA: w === 'A' ? 1 : 0, setsB: w === 'B' ? 1 : 0,
      winner: w, wo: sc.wo || null
    };
  }

  function computeMatchResult(mode, sc, games, setFormat, drawFormat) {
    sc = sc || {};
    const target = Number(games) || 4;

    // Walkover explícito siempre es válido y completo
    if (sc.wo === 'A' || sc.wo === 'B') {
      const woObj = walkoverScore(mode, sc.wo, target, setFormat, drawFormat);
      if (mode === 'americano' || mode === 'mexicano') {
        return { complete: true, error: false, needsTiebreak: false, gamesA: woObj.ga, gamesB: woObj.gb, setsA: 0, setsB: 0, winner: sc.wo, wo: sc.wo };
      }
      if (mode === 'draw' && (!drawFormat || drawFormat === 'simple')) {
        return { complete: true, error: false, needsTiebreak: false, gamesA: woObj.a, gamesB: woObj.b, setsA: 0, setsB: 0, winner: sc.wo, wo: sc.wo };
      }
      if (mode === 'draw' && drawFormat === 'oneSet') {
        return { complete: true, error: false, needsTiebreak: false, gamesA: woObj.s1a, gamesB: woObj.s1b, setsA: sc.wo === 'A' ? 1 : 0, setsB: sc.wo === 'B' ? 1 : 0, winner: sc.wo, wo: sc.wo };
      }
      return {
        complete: true, error: false, needsTiebreak: false,
        gamesA: woObj.s1a + woObj.s2a, gamesB: woObj.s1b + woObj.s2b,
        setsA: sc.wo === 'A' ? 2 : 0, setsB: sc.wo === 'B' ? 2 : 0,
        winner: sc.wo, wo: sc.wo
      };
    }

    if (mode === 'americano' || mode === 'mexicano') {
      if (!hasValue(sc.ga) || !hasValue(sc.gb)) {
        return { complete: false, error: false, needsTiebreak: false };
      }
      const a = Number(sc.ga), b = Number(sc.gb);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a + b !== target) {
        return { complete: false, error: true, needsTiebreak: false, games: target, isPoints: isPointsTarget(target) };
      }
      return {
        complete: true, error: false, needsTiebreak: false,
        gamesA: a, gamesB: b, setsA: 0, setsB: 0,
        winner: a > b ? 'A' : (b > a ? 'B' : null), wo: null
      };
    }

    if (mode === 'draw') {
      const df = drawFormat || 'simple';
      if (df === 'regular') return computeRegularLikeResult(sc, 'set');
      if (df === 'short') return computeRegularLikeResult(sc, 'short');
      if (df === 'oneSet') return computeOneSetResult(sc);
      // simple
      if (!hasValue(sc.a) || !hasValue(sc.b)) {
        return { complete: false, error: false, needsTiebreak: false };
      }
      const na = Number(sc.a), nb = Number(sc.b);
      if (!Number.isInteger(na) || !Number.isInteger(nb) || na < 0 || nb < 0 || na === nb) {
        return { complete: false, error: true, drawTie: na === nb, needsTiebreak: false };
      }
      return {
        complete: true, error: false, needsTiebreak: false,
        gamesA: na, gamesB: nb, setsA: 0, setsB: 0,
        winner: na > nb ? 'A' : 'B', wo: null
      };
    }

    // regular
    return computeRegularLikeResult(sc, setFormat || 'set');
  }

  function matchStatusLabel(res) {
    if (res.complete) {
      return res.wo ? { cls: 'ok', text: 'Registrado (W.O.)' } : { cls: 'ok', text: 'Registrado' };
    }
    if (res.badSet) {
      return {
        cls: 'err',
        text: res.badSet === 'short'
          ? 'Set inválido: usa 4-0, 4-1, 4-2 o 4-3 (tiebreak)'
          : 'Set inválido: usa 6-0 a 6-4, 7-5 o 7-6 (tiebreak)'
      };
    }
    if (res.badTb) {
      return { cls: 'err', text: 'Tiebreak inválido (a 7 con dif. de 2, ej. 7-5 o 8-6, acorde al ganador)' };
    }
    if (res.badSuperTb) {
      return { cls: 'err', text: 'Super tiebreak inválido (a 10 con dif. de 2, ej. 10-8 o 12-10)' };
    }
    if (res.drawTie) {
      return { cls: 'err', text: 'Empate no permitido: debe haber un ganador' };
    }
    if (res.error) {
      if (res.games) {
        const unit = res.isPoints ? 'puntos' : 'games';
        return { cls: 'err', text: 'Marcador inválido: debe sumar ' + res.games + ' ' + unit };
      }
      return { cls: 'err', text: 'Marcador inválido' };
    }
    if (res.needsTiebreak) {
      return { cls: 'pending', text: 'Falta super tiebreak a 10 (1 set cada uno)' };
    }
    return { cls: 'pending', text: 'Pendiente' };
  }

  // Corrige el bug del 0 falsy en tiebreaks
  function formatScoreText(mode, sc, res, drawFormat) {
    sc = sc || {};
    if (res && res.wo) {
      return 'W.O. (' + (res.wo === 'A' ? 'Pareja 1' : 'Pareja 2') + ')';
    }
    if (mode === 'americano' || mode === 'mexicano') {
      return (res && res.complete) ? (sc.ga + ' - ' + sc.gb) : '___ - ___';
    }
    if (mode === 'draw' && (!drawFormat || drawFormat === 'simple')) {
      return (hasValue(sc.a) && hasValue(sc.b)) ? (sc.a + ' - ' + sc.b) : '___ - ___';
    }
    const tbTxt = (k) => {
      const ta = sc['t' + k + 'a'];
      const tb = sc['t' + k + 'b'];
      return (hasValue(ta) && hasValue(tb)) ? ('(' + ta + '-' + tb + ')') : '';
    };
    const s1 = (hasValue(sc.s1a) && hasValue(sc.s1b)) ? (sc.s1a + '-' + sc.s1b + tbTxt('1')) : '__-__';
    if (mode === 'draw' && drawFormat === 'oneSet') return s1;
    const s2 = (hasValue(sc.s2a) && hasValue(sc.s2b)) ? (sc.s2a + '-' + sc.s2b + tbTxt('2')) : '__-__';
    let out = s1 + ' / ' + s2;
    if (res && res.needsTiebreak) {
      const s3 = (hasValue(sc.s3a) && hasValue(sc.s3b)) ? (sc.s3a + '-' + sc.s3b) : '__-__';
      out += ' / TB ' + s3;
    }
    return out;
  }

  function addMinutesToTime(startTimeStr, addMinutes) {
    if (!startTimeStr || !/^\d{1,2}:\d{2}$/.test(startTimeStr)) return '';
    const [hh, mm] = startTimeStr.split(':').map(Number);
    const total = (hh * 60 + mm + addMinutes) % (24 * 60);
    const nh = Math.floor(total / 60);
    const nm = total % 60;
    return String(nh).padStart(2, '0') + ':' + String(nm).padStart(2, '0');
  }

  const api = {
    defaultRoundMinutes,
    isPointsTarget,
    gamesOf,
    emptyScore,
    setValid,
    setIsTiebreak,
    tbPointsValid,
    superTbValid,
    hasValue,
    walkoverScore,
    computeMatchResult,
    matchStatusLabel,
    formatScoreText,
    addMinutesToTime
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.PadelScoring = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
