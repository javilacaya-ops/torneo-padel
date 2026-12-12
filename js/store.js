(function (global) {
  'use strict';

  const STORAGE_KEY = 'padel-app-state-v2';
  const OLD_STORAGE_KEY = 'padel-tournament-state-v1';
  const PREFS_KEY = 'padel-app-prefs-v1';
  const MAX_TOURNAMENTS = 50;

  function getDeps() {
    if (typeof module !== 'undefined' && module.exports) {
      return {
        scheduler: require('./scheduler.js'),
        scoring: require('./scoring.js'),
        ranking: require('./ranking.js'),
        draw: require('./draw.js')
      };
    }
    return {
      scheduler: global.PadelScheduler,
      scoring: global.PadelScoring,
      ranking: global.PadelRanking,
      draw: global.PadelDraw
    };
  }

  function makeTournament(opts) {
    const { scheduler, scoring, ranking, draw } = getDeps();
    const mode = opts.mode || 'americano';
    const name = (opts.name && opts.name.trim()) || 'Torneo';
    const courts = Math.max(1, Math.min(8, Number(opts.courts) || 2));
    const startTime = opts.startTime || '';
    const courtNames = opts.courtNames ? Object.assign({}, opts.courtNames) : {};

    if (mode === 'draw') {
      return draw.makeDrawTournament(name, Number(opts.N) || 8, courts, {
        drawFormat: opts.drawFormat || 'simple',
        thirdPlace: !!opts.thirdPlace,
        startTime,
        roundMinutes: Number(opts.roundMinutes) || undefined,
        courtNames,
        names: opts.names
      });
    }

    const inscription = opts.inscription === 'pairs' ? 'pairs' : 'individual';
    const pairMode = inscription === 'pairs';
    const inputCount = Number(opts.N) || (pairMode ? 8 : 16);
    const gamesPerMatch = (mode === 'americano' || mode === 'mexicano') ? (Number(opts.games) || 4) : null;
    const setFormat = mode === 'regular' ? (opts.setFormat === 'short' ? 'short' : 'set') : null;
    const roundMinutes = Number(opts.roundMinutes) || scoring.defaultRoundMinutes(mode, gamesPerMatch, setFormat);
    const rankingCriteria = opts.rankingCriteria || ranking.defaultRankingCriteria(mode);
    const pointsScheme = opts.pointsScheme || '3-1-0';
    const fillerCountsForRepeater = !!opts.fillerCountsForRepeater;

    if (mode === 'mexicano') {
      const pairsCount = pairMode ? inputCount : null;
      const totalPlayers = pairMode ? inputCount * 2 : inputCount;
      const players = {};
      for (let i = 1; i <= totalPlayers; i++) {
        players[i] = (opts.names && opts.names[i - 1]) ? opts.names[i - 1] : ('Jugador ' + i);
      }
      const t = {
        id: 't' + Date.now() + Math.floor(Math.random() * 10000),
        name,
        mode: 'mexicano',
        N: totalPlayers,
        courts,
        gamesPerMatch,
        setFormat: null,
        groups: 1,
        groupSizes: [totalPlayers],
        inscription,
        pairsCount,
        startTime,
        roundMinutes,
        courtNames,
        rankingCriteria,
        pointsScheme,
        fillerCountsForRepeater: false,
        archived: false,
        substitutions: [],
        players,
        physRounds: [],
        totalMatches: 0,
        fillerCount: 0,
        extraOpponentCount: 0,
        crossCount: 0,
        scores: {}
      };
      // Generar ronda 1 inicial
      const r1 = scheduler.buildMexicanoRound(t, []);
      t.physRounds.push(r1);
      r1.forEach((m, ci) => {
        if (!m) return;
        t.scores['0-' + ci] = scoring.emptyScore('mexicano');
        t.totalMatches++;
      });
      return t;
    }

    // Americano o Regular
    const ensureOpponents = (mode === 'americano' && !pairMode);
    const numGroups = Number(opts.groups) > 1 ? Number(opts.groups) : 1;
    const sched = scheduler.buildSchedule(inputCount, courts, ensureOpponents, numGroups, pairMode);
    const pairsCount = pairMode ? inputCount : null;
    const totalPlayers = pairMode ? inputCount * 2 : inputCount;
    const players = {};
    for (let i = 1; i <= totalPlayers; i++) {
      players[i] = (opts.names && opts.names[i - 1]) ? opts.names[i - 1] : ('Jugador ' + i);
    }
    const scores = {};
    sched.physRounds.forEach((round, ri) => {
      round.forEach((m, ci) => {
        if (!m) return;
        scores[ri + '-' + ci] = scoring.emptyScore(mode);
      });
    });

    return {
      id: 't' + Date.now() + Math.floor(Math.random() * 10000),
      name,
      mode,
      N: totalPlayers,
      courts,
      gamesPerMatch,
      setFormat,
      groups: numGroups,
      groupSizes: sched.groupSizes,
      inscription,
      pairsCount,
      startTime,
      roundMinutes,
      courtNames,
      rankingCriteria,
      pointsScheme,
      fillerCountsForRepeater,
      archived: false,
      substitutions: [],
      players,
      physRounds: sched.physRounds,
      totalMatches: sched.totalMatches,
      fillerCount: sched.fillerCount,
      extraOpponentCount: sched.extraOpponentCount,
      crossCount: sched.crossCount || 0,
      scores
    };
  }

  function normalizeTournament(t) {
    const { scoring, ranking } = getDeps();
    if (!t || typeof t !== 'object') return t;
    if (!t.courtNames) t.courtNames = {};
    if (!t.substitutions) t.substitutions = [];
    if (t.archived === undefined) t.archived = false;
    if (t.startTime === undefined) t.startTime = '';
    if (!t.roundMinutes) {
      t.roundMinutes = scoring.defaultRoundMinutes(t.mode, t.gamesPerMatch, t.setFormat, t.drawFormat);
    }
    if (t.mode === 'draw') {
      if (!t.drawFormat) t.drawFormat = 'simple';
      if (t.draw && t.draw.thirdPlace === undefined) t.draw.thirdPlace = false;
    } else {
      if (!t.rankingCriteria) t.rankingCriteria = ranking.defaultRankingCriteria(t.mode);
      if (!t.pointsScheme) t.pointsScheme = '3-1-0';
      if (t.fillerCountsForRepeater === undefined) t.fillerCountsForRepeater = false;
    }
    return t;
  }

  function loadApp(storage) {
    const ls = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!ls) return { tournaments: {}, order: [], activeId: null };
    try {
      const raw = ls.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.tournaments && Array.isArray(parsed.order)) {
          parsed.order = parsed.order.filter((id) => !!parsed.tournaments[id]);
          parsed.order.forEach((id) => normalizeTournament(parsed.tournaments[id]));
          if (!parsed.activeId || !parsed.tournaments[parsed.activeId]) {
            parsed.activeId = parsed.order[0] || null;
          }
          return parsed;
        }
      }
    } catch (e) {}

    // Migración desde v1
    try {
      const oldRaw = ls.getItem(OLD_STORAGE_KEY);
      if (oldRaw) {
        const old = JSON.parse(oldRaw);
        if (old && old.N && old.physRounds) {
          const t = normalizeTournament({
            id: 't' + Date.now(),
            name: 'Torneo 1',
            mode: 'americano',
            N: old.N,
            courts: old.courts || 2,
            gamesPerMatch: 4,
            groups: 1,
            groupSizes: [old.N],
            players: old.players,
            physRounds: old.physRounds,
            totalMatches: old.totalMatches,
            fillerCount: old.fillerCount || 0,
            extraOpponentCount: 0,
            scores: old.scores || {}
          });
          return { tournaments: { [t.id]: t }, order: [t.id], activeId: t.id };
        }
      }
    } catch (e) {}

    return { tournaments: {}, order: [], activeId: null };
  }

  function saveApp(appState, storage) {
    const ls = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!ls) return { ok: false, msg: 'Almacenamiento local no disponible.' };
    try {
      ls.setItem(STORAGE_KEY, JSON.stringify(appState));
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        msg: 'No se pudo guardar en el navegador (espacio lleno o modo privado). Exporta un respaldo JSON para no perder datos.'
      };
    }
  }

  function loadPrefs(storage) {
    const ls = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    const defaults = { theme: 'light', drawView: 'bracket' };
    if (!ls) return defaults;
    try {
      const raw = ls.getItem(PREFS_KEY);
      if (raw) return Object.assign(defaults, JSON.parse(raw));
    } catch (e) {}
    return defaults;
  }

  function savePrefs(prefs, storage) {
    const ls = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!ls) return;
    try { ls.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) {}
  }

  function addMexicanoNextRound(t) {
    const { scheduler, scoring, ranking } = getDeps();
    if (!t || t.mode !== 'mexicano') return { ok: false, msg: 'Solo aplica a modalidad Mexicano.' };
    const ranked = ranking.computeRanking(t);
    const nextRound = scheduler.buildMexicanoRound(t, ranked);
    const ri = t.physRounds.length;
    t.physRounds.push(nextRound);
    let added = 0;
    nextRound.forEach((m, ci) => {
      if (!m) return;
      t.scores[ri + '-' + ci] = scoring.emptyScore('mexicano');
      added++;
    });
    t.totalMatches = (t.totalMatches || 0) + added;
    return { ok: true, roundIndex: ri };
  }

  function duplicateTournament(src, newName) {
    const names = [];
    for (let i = 1; i <= src.N; i++) names.push(src.players[i]);
    const isPairs = src.inscription === 'pairs';
    return makeTournament({
      name: newName || (src.name + ' (copia)'),
      mode: src.mode,
      N: src.mode === 'draw' ? src.draw.pairs : (isPairs ? src.pairsCount : src.N),
      courts: src.courts,
      groups: src.groups,
      games: src.gamesPerMatch,
      setFormat: src.setFormat,
      drawFormat: src.drawFormat,
      thirdPlace: src.draw ? src.draw.thirdPlace : false,
      inscription: src.inscription || 'individual',
      startTime: src.startTime || '',
      roundMinutes: src.roundMinutes,
      courtNames: src.courtNames,
      rankingCriteria: src.rankingCriteria,
      pointsScheme: src.pointsScheme,
      fillerCountsForRepeater: src.fillerCountsForRepeater,
      names
    });
  }

  function courtLabel(t, ci) {
    if (t && t.courtNames && t.courtNames[ci + 1] && t.courtNames[ci + 1].trim()) {
      return t.courtNames[ci + 1].trim();
    }
    return 'Cancha ' + (ci + 1);
  }

  const api = {
    STORAGE_KEY,
    OLD_STORAGE_KEY,
    MAX_TOURNAMENTS,
    makeTournament,
    normalizeTournament,
    loadApp,
    saveApp,
    loadPrefs,
    savePrefs,
    addMexicanoNextRound,
    duplicateTournament,
    courtLabel
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.PadelStore = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
