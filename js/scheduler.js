(function (global) {
  'use strict';

  function circleFactorization(N) {
    const others = [];
    for (let i = 1; i < N; i++) others.push(i);
    const rounds = [];
    const m = N - 1;
    for (let k = 0; k < m; k++) {
      const round = [[N, others[k % m]]];
      for (let j = 1; j <= (N / 2 - 1); j++) {
        const a = others[(k + j) % m];
        const b = others[((k - j) % m + m * 10) % m];
        round.push([a, b]);
      }
      rounds.push(round);
    }
    return rounds;
  }

  function seededRng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function opponentKey(a, b) {
    return a < b ? (a + '-' + b) : (b + '-' + a);
  }

  function splitIntoGroups(N, numGroups) {
    const base = Math.floor(N / numGroups);
    const remainder = N % numGroups;
    const sizes = Array(numGroups).fill(base);
    for (let i = 0; i < remainder; i++) sizes[i]++;
    return sizes;
  }

  function groupsFeasible(N, numGroups, pairMode) {
    if (numGroups <= 1) return true;
    const sizes = splitIntoGroups(N, numGroups);
    return Math.min(...sizes) >= (pairMode ? 2 : 4);
  }

  function groupsError(N, groups, pairMode) {
    const sizes = splitIntoGroups(N, groups);
    return pairMode
      ? 'Con ' + N + ' parejas en ' + groups + ' grupos, un grupo quedaría con solo ' + Math.min(...sizes) + ' (mínimo 2 parejas por grupo). Elige más parejas o menos grupos.'
      : 'Con ' + N + ' jugadores en ' + groups + ' grupos, un grupo quedaría con solo ' + Math.min(...sizes) + ' (mínimo 4 por grupo). Elige más jugadores o menos grupos.';
  }

  function findBestFillerPartner(p1, matches, pairUseCount) {
    let best = null;
    let bestUse = Infinity;
    for (const m of matches) {
      for (const p of [m.a, m.b]) {
        if (p[0] !== p1[0] && p[0] !== p1[1] && p[1] !== p1[0] && p[1] !== p1[1]) {
          const key = opponentKey(p[0], p[1]);
          const use = pairUseCount.get(key) || 0;
          if (use < bestUse) {
            bestUse = use;
            best = p;
          }
        }
      }
    }
    return best;
  }

  function buildMatches(queue, dropFiller) {
    const q = queue.slice();
    const matches = [];
    const leftover = [];
    const pairUseCount = new Map();
    let fillerCount = 0;
    while (q.length > 0) {
      const p1 = q.shift();
      let idx = -1;
      for (let i = 0; i < q.length; i++) {
        const p2 = q[i];
        if (p2[0] !== p1[0] && p2[0] !== p1[1] && p2[1] !== p1[0] && p2[1] !== p1[1]) {
          idx = i;
          break;
        }
      }
      if (idx === -1) {
        if (dropFiller) {
          leftover.push(p1);
          continue;
        }
        const fillerPartner = findBestFillerPartner(p1, matches, pairUseCount);
        if (fillerPartner) {
          const fk = opponentKey(fillerPartner[0], fillerPartner[1]);
          pairUseCount.set(fk, (pairUseCount.get(fk) || 0) + 1);
          // m.a es la pareja original que debía jugar; m.b es la pareja de relleno que repite.
          matches.push({ a: p1, b: fillerPartner, filler: true, fillerSide: 'B' });
          fillerCount++;
        } else {
          leftover.push(p1);
        }
      } else {
        const p2 = q.splice(idx, 1)[0];
        matches.push({ a: p1, b: p2, filler: false });
      }
    }
    return { matches, fillerCount, leftover };
  }

  function buildMatchesSmart(queue, dropFiller) {
    const coveredOpponents = new Set();
    const matches = [];
    const leftover = [];
    const pairUseCount = new Map();
    let fillerCount = 0;
    const q = queue.slice();
    while (q.length > 0) {
      const p1 = q.shift();
      let bestIdx = -1;
      let bestNew = -1;
      for (let i = 0; i < q.length; i++) {
        const p2 = q[i];
        if (p2[0] === p1[0] || p2[0] === p1[1] || p2[1] === p1[0] || p2[1] === p1[1]) continue;
        let newCount = 0;
        for (const x of p1) {
          for (const y of p2) {
            if (!coveredOpponents.has(opponentKey(x, y))) newCount++;
          }
        }
        if (newCount > bestNew) {
          bestNew = newCount;
          bestIdx = i;
          if (newCount === 4) break;
        }
      }
      if (bestIdx === -1) {
        if (dropFiller) {
          leftover.push(p1);
          continue;
        }
        const fillerPartner = findBestFillerPartner(p1, matches, pairUseCount);
        if (fillerPartner) {
          const fk = opponentKey(fillerPartner[0], fillerPartner[1]);
          pairUseCount.set(fk, (pairUseCount.get(fk) || 0) + 1);
          matches.push({ a: p1, b: fillerPartner, filler: true, fillerSide: 'B' });
          fillerCount++;
          for (const x of p1) {
            for (const y of fillerPartner) {
              coveredOpponents.add(opponentKey(x, y));
            }
          }
        } else {
          leftover.push(p1);
        }
      } else {
        const p2 = q.splice(bestIdx, 1)[0];
        matches.push({ a: p1, b: p2, filler: false });
        for (const x of p1) {
          for (const y of p2) {
            coveredOpponents.add(opponentKey(x, y));
          }
        }
      }
    }
    return { matches, fillerCount, coveredOpponents, leftover };
  }

  function computeMissingOpponentPairs(coveredOpponents, N) {
    const missing = [];
    for (let i = 1; i <= N; i++) {
      for (let j = i + 1; j <= N; j++) {
        if (!coveredOpponents.has(opponentKey(i, j))) missing.push([i, j]);
      }
    }
    return missing;
  }

  // Elige jugadores con menor carga actual para completar partidos extra (evita sobrecargar siempre a 1 y 2)
  function buildOpponentFillerMatches(missingPairs, N, existingMatches) {
    const load = new Array(N + 1).fill(0);
    if (existingMatches) {
      for (const m of existingMatches) {
        for (const p of m.a) load[p]++;
        for (const p of m.b) load[p]++;
      }
    }
    const missingSet = new Set(missingPairs.map(([a, b]) => opponentKey(a, b)));
    const extraMatches = [];
    while (missingSet.size > 0) {
      const first = missingSet.values().next().value;
      missingSet.delete(first);
      const [x, y] = first.split('-').map(Number);
      let chosen = null;
      let bestPairScore = Infinity;
      for (const k of missingSet) {
        const [p, q] = k.split('-').map(Number);
        if (p !== x && p !== y && q !== x && q !== y) {
          const s = load[p] + load[q];
          if (s < bestPairScore) {
            bestPairScore = s;
            chosen = [p, q, k];
          }
        }
      }
      let p, q;
      if (chosen) {
        p = chosen[0];
        q = chosen[1];
        missingSet.delete(chosen[2]);
      } else {
        const others = [];
        for (let k = 1; k <= N; k++) {
          if (k !== x && k !== y) others.push(k);
        }
        others.sort((a, b) => load[a] - load[b] || a - b);
        if (others.length < 2) break;
        p = others[0];
        q = others[1];
      }
      extraMatches.push({ a: [x, p], b: [y, q], filler: false, extraOpponent: true });
      load[x]++; load[y]++; load[p]++; load[q]++;
      missingSet.delete(opponentKey(x, q));
      missingSet.delete(opponentKey(p, y));
    }
    return extraMatches;
  }

  function buildGroupMatches(size, ensureOpponents, dropFiller) {
    const N = size % 2 === 0 ? size : size + 1;
    const BYE = size % 2 === 0 ? null : N;
    const megarounds = circleFactorization(N).map((r) =>
      r.filter((p) => !(BYE && (p[0] === BYE || p[1] === BYE)))
    );
    const parityMin = (size % 4 === 2 || size % 4 === 3) ? 1 : 0;

    function attempt(rounds) {
      const queue = [];
      rounds.forEach((r) => r.forEach((p) => queue.push(p)));
      if (ensureOpponents) {
        const smart = buildMatchesSmart(queue, dropFiller);
        const missing = computeMissingOpponentPairs(smart.coveredOpponents, size);
        const extra = buildOpponentFillerMatches(missing, size, smart.matches);
        return {
          matches: smart.matches.concat(extra),
          fillerCount: smart.fillerCount,
          extraOpponentCount: extra.length,
          leftover: smart.leftover
        };
      }
      const basic = buildMatches(queue, dropFiller);
      return {
        matches: basic.matches,
        fillerCount: basic.fillerCount,
        extraOpponentCount: 0,
        leftover: basic.leftover
      };
    }

    const cost = (r) => (r.fillerCount + r.leftover.length) * 1000 + r.extraOpponentCount;
    let best = attempt(megarounds);
    if (ensureOpponents && (best.extraOpponentCount > 0 || best.fillerCount + best.leftover.length > parityMin)) {
      const rnd = seededRng(size * 7919 + 17);
      for (let k = 0; k < 60; k++) {
        const order = megarounds.map((r) => r.slice());
        for (let i = order.length - 1; i > 0; i--) {
          const j = Math.floor(rnd() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
        order.forEach((r) => {
          for (let i = r.length - 1; i > 0; i--) {
            const j = Math.floor(rnd() * (i + 1));
            [r[i], r[j]] = [r[j], r[i]];
          }
        });
        const cand = attempt(order);
        if (cost(cand) < cost(best)) best = cand;
        if (best.extraOpponentCount === 0 && best.fillerCount + best.leftover.length <= parityMin) break;
      }
    }
    return best;
  }

  function buildPairGroupMatches(size) {
    const N = size % 2 === 0 ? size : size + 1;
    const GHOST = size % 2 === 0 ? null : N;
    const matches = [];
    circleFactorization(N).forEach((r) =>
      r.forEach((p) => {
        if (GHOST && (p[0] === GHOST || p[1] === GHOST)) return;
        matches.push({ a: [p[0]], b: [p[1]], filler: false });
      })
    );
    return { matches, fillerCount: 0, extraOpponentCount: 0, leftover: [] };
  }

  // Programa rondas minimizando canchas vacías (hace fallback a otros grupos) y priorizando jugadores descansados
  function buildSchedule(realN, courts, ensureOpponents, numGroups, pairMode) {
    const groups = numGroups && numGroups > 1 ? numGroups : 1;
    const sizes = splitIntoGroups(realN, groups);
    const unit = pairMode ? 2 : 1;
    const totalPlayers = realN * unit;
    const builder = (size, drop) =>
      pairMode ? buildPairGroupMatches(size) : buildGroupMatches(size, ensureOpponents, drop);

    const results = sizes.map((size) => builder(size, false));
    const crossPairs = [];
    if (!pairMode && groups > 1) {
      const withFiller = [];
      results.forEach((r, i) => {
        if (r.fillerCount === 1) withFiller.push(i);
      });
      for (let k = 0; k + 1 < withFiller.length; k += 2) {
        const x = withFiller[k];
        const y = withFiller[k + 1];
        const rx = builder(sizes[x], true);
        const ry = builder(sizes[y], true);
        if (rx.leftover.length === 1 && ry.leftover.length === 1) {
          results[x] = rx;
          results[y] = ry;
          crossPairs.push({ x, y, px: rx.leftover[0], py: ry.leftover[0] });
        }
      }
    }

    const offsets = [];
    {
      let o = 0;
      sizes.forEach((sz) => {
        offsets.push(o);
        o += sz;
      });
    }
    const mapUnit = (gi, p) => {
      if (!pairMode) return [p + offsets[gi]];
      const k = p + offsets[gi];
      return [2 * k - 1, 2 * k];
    };

    const queues = [];
    let fillerCount = 0;
    let extraOpponentCount = 0;
    sizes.forEach((size, gi) => {
      const r = results[gi];
      queues.push(
        r.matches.map((m) => ({
          a: pairMode ? mapUnit(gi, m.a[0]) : m.a.map((p) => p + offsets[gi]),
          b: pairMode ? mapUnit(gi, m.b[0]) : m.b.map((p) => p + offsets[gi]),
          filler: !!m.filler,
          fillerSide: m.filler ? (m.fillerSide || 'B') : undefined,
          extraOpponent: !!m.extraOpponent,
          group: gi
        }))
      );
      fillerCount += r.fillerCount;
      extraOpponentCount += r.extraOpponentCount;
    });

    crossPairs.forEach((c) => {
      queues[c.x].push({
        a: c.px.map((p) => p + offsets[c.x]),
        b: c.py.map((p) => p + offsets[c.y]),
        filler: false,
        extraOpponent: false,
        group: c.x,
        cross: c.y
      });
    });

    // Rastrea cuántas rondas lleva descansando cada jugador para repartir descansos justamente
    const restStreak = new Array(totalPlayers + 1).fill(0);
    const playStreak = new Array(totalPlayers + 1).fill(0);
    const physRounds = [];
    let round = 0;

    while (queues.some((q) => q.length > 0)) {
      const roundMatches = new Array(courts).fill(null);
      const usedPlayers = new Set();
      let anyFound = false;

      for (let ci = 0; ci < courts; ci++) {
        // Prioridad al grupo de turno, pero con fallback a cualquier grupo con partidos disponibles
        const groupOrder = [];
        for (let step = 0; step < groups; step++) {
          groupOrder.push((round + ci + step) % groups);
        }

        let pickedGroup = -1;
        let pickedIdx = -1;
        let bestScore = -Infinity;

        for (let ordIdx = 0; ordIdx < groupOrder.length; ordIdx++) {
          const gi = groupOrder[ordIdx];
          const q = queues[gi];
          if (q.length === 0) continue;

          let localIdx = -1;
          let localScore = -Infinity;
          for (let k = 0; k < q.length; k++) {
            const m = q[k];
            const ps = [m.a[0], m.a[1], m.b[0], m.b[1]];
            if (!ps.every((p) => !usedPlayers.has(p))) continue;
            // Mayor puntaje para jugadores que descansaron y menor para rachas largas jugando
            let sc = 0;
            for (const p of ps) {
              sc += restStreak[p] * 10 - playStreak[p] * 2;
            }
            // Preferir partidos regulares antes de relleno o extra
            if (m.filler) sc -= 3;
            if (m.extraOpponent) sc -= 2;
            if (sc > localScore) {
              localScore = sc;
              localIdx = k;
            }
          }

          if (localIdx !== -1) {
            // El grupo de turno tiene prioridad si tiene partidos válidos
            pickedGroup = gi;
            pickedIdx = localIdx;
            bestScore = localScore;
            break;
          }
        }

        if (pickedGroup !== -1 && pickedIdx !== -1) {
          const m = queues[pickedGroup].splice(pickedIdx, 1)[0];
          roundMatches[ci] = m;
          [...m.a, ...m.b].forEach((p) => usedPlayers.add(p));
          anyFound = true;
        }
      }

      if (anyFound) {
        physRounds.push(roundMatches);
        for (let p = 1; p <= totalPlayers; p++) {
          if (usedPlayers.has(p)) {
            restStreak[p] = 0;
            playStreak[p]++;
          } else {
            restStreak[p]++;
            playStreak[p] = 0;
          }
        }
      } else {
        break;
      }

      round++;
      if (round > 10000) break;
    }

    const totalMatches = physRounds.reduce((s, r) => s + r.filter(Boolean).length, 0);
    return {
      physRounds,
      totalMatches,
      fillerCount,
      extraOpponentCount,
      crossCount: crossPairs.length,
      groupSizes: sizes.map((x) => x * unit)
    };
  }

  /**
   * Genera una nueva ronda para modalidad Mexicano (individual o parejas fijas)
   * usando el ranking actual y rotando descansos de forma justa.
   */
  function buildMexicanoRound(t, rankedRows) {
    const pairMode = t.inscription === 'pairs';
    const courts = t.courts || 2;
    const totalUnits = pairMode ? (t.pairsCount || Math.floor(t.N / 2)) : t.N;

    // Contar partidos jugados por unidad (para dar prioridad a quienes descansaron)
    const playedCount = {};
    const partnerHistory = new Set();
    const matchHistory = new Set();

    for (let u = 1; u <= totalUnits; u++) playedCount[u] = 0;

    (t.physRounds || []).forEach((round) => {
      round.forEach((m) => {
        if (!m) return;
        if (pairMode) {
          const ua = Math.ceil(m.a[0] / 2);
          const ub = Math.ceil(m.b[0] / 2);
          playedCount[ua] = (playedCount[ua] || 0) + 1;
          playedCount[ub] = (playedCount[ub] || 0) + 1;
          matchHistory.add(opponentKey(ua, ub));
        } else {
          [...m.a, ...m.b].forEach((p) => { playedCount[p] = (playedCount[p] || 0) + 1; });
          partnerHistory.add(opponentKey(m.a[0], m.a[1]));
          partnerHistory.add(opponentKey(m.b[0], m.b[1]));
        }
      });
    });

    // Orden inicial por ranking (o aleatorio si es ronda 1 sin partidos jugados)
    let orderedUnits;
    if (!t.physRounds || t.physRounds.length === 0) {
      orderedUnits = [];
      for (let u = 1; u <= totalUnits; u++) orderedUnits.push(u);
      // Mezcla determinista leve o aleatoria
      for (let i = orderedUnits.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [orderedUnits[i], orderedUnits[j]] = [orderedUnits[j], orderedUnits[i]];
      }
    } else {
      orderedUnits = rankedRows.map((r) => (pairMode ? Math.ceil(r.num / 2) : r.num));
      // Completar por si faltara alguno
      for (let u = 1; u <= totalUnits; u++) {
        if (!orderedUnits.includes(u)) orderedUnits.push(u);
      }
    }

    const unitsPerMatch = pairMode ? 2 : 4;
    const maxMatches = Math.min(courts, Math.floor(totalUnits / unitsPerMatch));
    const neededUnits = maxMatches * unitsPerMatch;

    // Seleccionar quiénes juegan esta ronda: prioridad a quienes han jugado menos, desempatando por ranking
    const rankPos = {};
    orderedUnits.forEach((u, idx) => { rankPos[u] = idx; });

    const activePool = orderedUnits
      .slice()
      .sort((a, b) => (playedCount[a] || 0) - (playedCount[b] || 0) || rankPos[a] - rankPos[b])
      .slice(0, neededUnits)
      .sort((a, b) => rankPos[a] - rankPos[b]); // Re-ordenar por ranking para emparejamiento Mexicano

    const roundMatches = new Array(courts).fill(null);

    if (pairMode) {
      const remaining = activePool.slice();
      for (let ci = 0; ci < maxMatches; ci++) {
        const u1 = remaining.shift();
        // Buscar rival más cercano en ranking que no haya repetido; si todos repitieron, el más cercano
        let oppIdx = 0;
        for (let i = 0; i < remaining.length; i++) {
          if (!matchHistory.has(opponentKey(u1, remaining[i]))) {
            oppIdx = i;
            break;
          }
        }
        const u2 = remaining.splice(oppIdx, 1)[0];
        roundMatches[ci] = {
          a: [2 * u1 - 1, 2 * u1],
          b: [2 * u2 - 1, 2 * u2],
          filler: false,
          group: 0
        };
      }
    } else {
      // Mexicano clásico por bloques de 4 en ranking: (1+4 vs 2+3), probando variantes si ya fueron pareja
      for (let ci = 0; ci < maxMatches; ci++) {
        const blk = activePool.slice(ci * 4, ci * 4 + 4);
        const candidates = [
          { a: [blk[0], blk[3]], b: [blk[1], blk[2]], balancePenalty: 0 }, // Estándar Mexicano (1+4 vs 2+3)
          { a: [blk[0], blk[2]], b: [blk[1], blk[3]], balancePenalty: 1 }, // Alternativa (1+3 vs 2+4)
          { a: [blk[0], blk[1]], b: [blk[2], blk[3]], balancePenalty: 3 }  // Último recurso (1+2 vs 3+4)
        ];
        let best = candidates[0];
        let bestCost = Infinity;
        for (const cand of candidates) {
          let cost = cand.balancePenalty;
          if (partnerHistory.has(opponentKey(cand.a[0], cand.a[1]))) cost += 10;
          if (partnerHistory.has(opponentKey(cand.b[0], cand.b[1]))) cost += 10;
          if (cost < bestCost) {
            bestCost = cost;
            best = cand;
          }
        }
        roundMatches[ci] = {
          a: best.a,
          b: best.b,
          filler: false,
          group: 0
        };
      }
    }

    return roundMatches;
  }

  const api = {
    circleFactorization,
    seededRng,
    opponentKey,
    splitIntoGroups,
    groupsFeasible,
    groupsError,
    buildMatches,
    buildMatchesSmart,
    computeMissingOpponentPairs,
    buildOpponentFillerMatches,
    buildGroupMatches,
    buildPairGroupMatches,
    buildSchedule,
    buildMexicanoRound
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.PadelScheduler = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
