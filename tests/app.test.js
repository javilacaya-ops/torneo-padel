'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Scheduler = require('../js/scheduler.js');
const Scoring = require('../js/scoring.js');
const Ranking = require('../js/ranking.js');
const Draw = require('../js/draw.js');
const Store = require('../js/store.js');
const Query = require('../js/query.js');
const QR = require('../js/qrcode.js');
const Share = require('../js/share.js');

test('Scheduler: no player plays twice in the same round across multiple configurations', () => {
  const configs = [
    { N: 8, courts: 1, ensureOpponents: true, groups: 1, pairMode: false },
    { N: 12, courts: 3, ensureOpponents: true, groups: 1, pairMode: false },
    { N: 16, courts: 4, ensureOpponents: true, groups: 2, pairMode: false },
    { N: 15, courts: 3, ensureOpponents: true, groups: 3, pairMode: false },
    { N: 18, courts: 4, ensureOpponents: false, groups: 3, pairMode: false },
    { N: 8, courts: 2, ensureOpponents: false, groups: 2, pairMode: true },
    { N: 10, courts: 3, ensureOpponents: false, groups: 2, pairMode: true }
  ];

  for (const cfg of configs) {
    const sched = Scheduler.buildSchedule(cfg.N, cfg.courts, cfg.ensureOpponents, cfg.groups, cfg.pairMode);
    assert.ok(sched.physRounds.length > 0, 'Debe generar rondas');
    assert.ok(sched.totalMatches > 0, 'Debe generar partidos');

    for (const round of sched.physRounds) {
      assert.equal(round.length, cfg.courts);
      const seen = new Set();
      for (const m of round) {
        if (!m) continue;
        const ps = [...m.a, ...m.b];
        assert.equal(new Set(ps).size, 4, 'Un partido debe tener 4 jugadores distintos');
        for (const p of ps) {
          assert.ok(!seen.has(p), `Jugador ${p} duplicado en la misma ronda`);
          seen.add(p);
        }
      }
    }
  }
});

test('Scheduler: multi-group fallback uses available courts when one group finishes earlier', () => {
  // 2 grupos desiguales: 7 y 6 jugadores en 3 canchas -> el grupo más grande debe ocupar canchas libres cuando el otro termina
  const sched = Scheduler.buildSchedule(13, 3, true, 2, false);
  const fullUtilizationRounds = sched.physRounds.filter((r) => r.filter(Boolean).length >= 2).length;
  assert.ok(fullUtilizationRounds >= Math.floor(sched.physRounds.length * 0.7), 'Debe aprovechar bien las canchas disponibles');
});

test('Scheduler: Mexicano dynamic rounds pair by ranking and rotate rests fairly', () => {
  const t = Store.makeTournament({ name: 'Mex 9', mode: 'mexicano', N: 9, courts: 2, games: 16, inscription: 'individual' });
  assert.equal(t.physRounds.length, 1);
  assert.equal(t.physRounds[0].filter(Boolean).length, 2);

  // Registrar resultados de ronda 1
  t.physRounds[0].forEach((m, ci) => {
    if (!m) return;
    t.scores['0-' + ci] = { ga: 12, gb: 4, wo: null };
  });

  // Identificar quién descansó en ronda 1
  const activeR1 = new Set();
  t.physRounds[0].forEach((m) => { if (m) [...m.a, ...m.b].forEach((p) => activeR1.add(p)); });
  let restedR1 = null;
  for (let i = 1; i <= 9; i++) if (!activeR1.has(i)) restedR1 = i;
  assert.ok(restedR1 !== null, 'Con 9 jugadores uno descansa en ronda 1');

  const next = Store.addMexicanoNextRound(t);
  assert.equal(next.ok, true);
  const activeR2 = new Set();
  t.physRounds[1].forEach((m) => { if (m) [...m.a, ...m.b].forEach((p) => activeR2.add(p)); });
  assert.ok(activeR2.has(restedR1), 'El jugador que descansó en ronda 1 debe jugar en ronda 2');
});

test('Scoring: strict validation of tiebreaks, super tiebreaks, and 7-0 PDF formatting', () => {
  // Tiebreak a 7
  assert.equal(Scoring.tbPointsValid(7, 6, 7, 0), true);
  assert.equal(Scoring.tbPointsValid(7, 6, 7, 5), true);
  assert.equal(Scoring.tbPointsValid(7, 6, 8, 6), true);
  assert.equal(Scoring.tbPointsValid(7, 6, 10, 8), true);
  assert.equal(Scoring.tbPointsValid(7, 6, 7, 6), false, 'Sin diferencia de 2');
  assert.equal(Scoring.tbPointsValid(7, 6, 9, 6), false, 'No puede terminar 9-6');
  assert.equal(Scoring.tbPointsValid(7, 6, 20, 0), false, 'No puede terminar 20-0');
  assert.equal(Scoring.tbPointsValid(7, 6, 5, 7), false, 'Ganador de TB no coincide con set');

  // Super tiebreak a 10
  assert.equal(Scoring.superTbValid(10, 0), true);
  assert.equal(Scoring.superTbValid(10, 8), true);
  assert.equal(Scoring.superTbValid(12, 10), true);
  assert.equal(Scoring.superTbValid(10, 9), false, 'Requiere dif de 2');
  assert.equal(Scoring.superTbValid(11, 10), false, 'Requiere dif de 2');
  assert.equal(Scoring.superTbValid(15, 5), false, 'Imposible 15-5 en super TB a 10');

  // Regresión: tiebreak 7-0 debe formatearse en texto/PDF (no omitirse por 0 falsy)
  const sc = { s1a: 7, s1b: 6, t1a: 7, t1b: 0, s2a: 6, s2b: 4, s3a: '', s3b: '' };
  const res = Scoring.computeMatchResult('regular', sc, null, 'set');
  assert.equal(res.complete, true);
  assert.equal(res.winner, 'A');
  assert.equal(res.setsA, 2);
  assert.equal(res.setsB, 0);
  const txt = Scoring.formatScoreText('regular', sc, res);
  assert.ok(txt.includes('(7-0)'), `Esperado (7-0) en "${txt}"`);

  // Duraciones realistas
  assert.equal(Scoring.defaultRoundMinutes('regular', null, 'set'), 60);
  assert.equal(Scoring.defaultRoundMinutes('regular', null, 'short'), 40);
  assert.equal(Scoring.defaultRoundMinutes('americano', 4), 20);
  assert.equal(Scoring.defaultRoundMinutes('americano', 6), 30);
});

test('Scoring & Ranking: Walkover (W.O.) works and updates standings', () => {
  const wo = Scoring.walkoverScore('regular', 'A', null, 'set');
  const res = Scoring.computeMatchResult('regular', wo, null, 'set');
  assert.equal(res.complete, true);
  assert.equal(res.winner, 'A');
  assert.equal(res.wo, 'A');
  assert.equal(res.gamesA, 12);
  assert.equal(res.gamesB, 0);
});

test('Ranking: fair GF/GC ratio when GC=0 (6-0 > 4-0 > 6-1) and filler exclusion', () => {
  const t = {
    mode: 'americano',
    N: 4,
    courts: 1,
    gamesPerMatch: 6,
    groups: 1,
    groupSizes: [4],
    rankingCriteria: 'ratio',
    fillerCountsForRepeater: false,
    players: { 1: 'Ana', 2: 'Beto', 3: 'Ceci', 4: 'Dani' },
    physRounds: [
      [{ a: [1, 2], b: [3, 4], filler: false }],
      [{ a: [1, 3], b: [2, 4], filler: true, fillerSide: 'B' }]
    ],
    scores: {
      '0-0': { ga: 6, gb: 0 },
      // En el partido de relleno, [2, 4] es la pareja repetida (side B) y NO debe recibir stats extra
      '1-0': { ga: 4, gb: 2 }
    }
  };

  const rows = Ranking.computeRanking(t);
  // Jugador 1: PJ=2 (6-0 y 4-2 => 10-2, ratio 5.0)
  // Jugador 2: PJ=1 (6-0, porque el relleno no le cuenta => ratio Infinity!)
  const p1 = rows.find((r) => r.num === 1);
  const p2 = rows.find((r) => r.num === 2);
  assert.equal(p2.pj, 1);
  assert.equal(p2.ratio, Infinity);
  assert.equal(Ranking.formatRatio(p2.ratio), '∞');
  assert.equal(rows[0].num, 2, 'Invicto sin games en contra (∞) debe superar a ratio finito 5.0');
  assert.equal(p1.pj, 2);

  // Si se activa fillerCountsForRepeater, Jugador 2 pasa a tener PJ=2
  t.fillerCountsForRepeater = true;
  const rowsWithFiller = Ranking.computeRanking(t);
  assert.equal(rowsWithFiller.find((r) => r.num === 2).pj, 2);
});

test('Ranking: Head-to-Head tiebreaker resolves 2-way tie on points', () => {
  const t = {
    mode: 'regular',
    inscription: 'pairs',
    pairsCount: 3,
    N: 6,
    courts: 1,
    setFormat: 'short',
    groups: 1,
    groupSizes: [6],
    rankingCriteria: 'points',
    pointsScheme: '3-1-0',
    players: { 1: 'A1', 2: 'A2', 3: 'B1', 4: 'B2', 5: 'C1', 6: 'C2' },
    physRounds: [
      [{ a: [1, 2], b: [3, 4], filler: false }],
      [{ a: [1, 2], b: [5, 6], filler: false }],
      [{ a: [3, 4], b: [5, 6], filler: false }]
    ],
    scores: {
      // Pareja B (3/4) gana a Pareja A (1/2) 4-3, 4-3 (diff +2)
      '0-0': { s1a: 3, s1b: 4, s2a: 3, s2b: 4 },
      // Pareja A aplasta a Pareja C 4-0, 4-0 (A termina con mejor diff que B)
      '1-0': { s1a: 4, s1b: 0, s2a: 4, s2b: 0 },
      // Pareja C gana a Pareja B? No, hagamos que C pierda con A y B pierda con C? No: queremos A y B empatados en 3 pts y C en 0 pts?
      // Si A gana a C (3 pts) y B gana a A (3 pts), C gana a B (3 pts) es triple empate.
      // Hagamos 4 parejas o que C no haya jugado contra B aún -> empate de 2 entre A y B en 3 puntos!
      '2-0': { s1a: '', s1b: '', s2a: '', s2b: '' }
    }
  };

  const rows = Ranking.computeRanking(t);
  // Ambos A y B tienen 3 pts; A tiene mejor diff (+6 vs +2), pero B venció a A directamente -> B debe quedar 1º por H2H!
  assert.equal(rows[0].pts, 3);
  assert.equal(rows[1].pts, 3);
  assert.equal(rows[0].num, 3, 'Pareja B debe liderar por enfrentamiento directo (H2H)');
  assert.equal(rows[1].num, 1);
});

test('Draw: set-based scoring, 3rd place match, cascadeClear, and Groups -> Draw (Oro/Plata)', () => {
  const dt = Draw.makeDrawTournament('Copa Club', 4, 2, { drawFormat: 'short', thirdPlace: true });
  // Semis: 1 vs 4, 2 vs 3
  dt.scores['0-0'] = { s1a: 4, s1b: 1, s2a: 4, s2b: 2 }; // gana 1, pierde 4
  dt.scores['0-1'] = { s1a: 4, s1b: 3, s2a: 2, s2b: 4, s3a: 10, s3b: 8 }; // gana 2, pierde 3
  dt.scores['1-0'] = { s1a: 4, s1b: 2, s2a: 4, s2b: 2 }; // final: gana 1
  dt.scores['3rd'] = { s1a: 4, s1b: 1, s2a: 4, s2b: 1 }; // 3er puesto: gana 4 sobre 3

  const { rows, res } = Draw.drawStats(dt);
  assert.equal(res.thirdPlace.a, 4);
  assert.equal(res.thirdPlace.b, 3);
  assert.equal(rows[0].label, 'Campeón');
  assert.equal(rows[0].num, 1);
  assert.equal(rows[1].label, 'Finalista');
  assert.equal(rows[2].label, '3er puesto');
  assert.equal(rows[2].num, 4);
  assert.equal(rows[3].label, '4to puesto');
  assert.equal(rows[3].num, 3);

  // Cambiar resultado de semi 0-0 -> debe limpiar final Y 3er puesto en cascada
  const old = Draw.resolveDraw(dt);
  dt.scores['0-0'] = { s1a: 1, s1b: 4, s2a: 1, s2b: 4 }; // ahora gana 4
  Draw.cascadeClear(dt, old);
  assert.equal(dt.scores['1-0'].s1a, '');
  assert.equal(dt.scores['3rd'].s1a, '');

  // Generación automática Grupos -> Draw Oro y Plata
  const groupT = Store.makeTournament({ name: 'Liga Grupos', mode: 'regular', inscription: 'pairs', N: 8, courts: 2, groups: 2, setFormat: 'short' });
  const gold = Draw.buildDrawFromStandings(groupT, { tier: 'gold', perGroup: 2, drawFormat: 'short', thirdPlace: true });
  const silver = Draw.buildDrawFromStandings(groupT, { tier: 'silver', perGroup: 2, drawFormat: 'short', thirdPlace: false });
  assert.equal(gold.ok, true);
  assert.equal(gold.tournament.draw.pairs, 4);
  assert.equal(silver.ok, true);
  assert.equal(silver.tournament.draw.pairs, 4);
});

test('Share & Store: compressed gzip sync round-trip + legacy Base64 compatibility + storage error handling', async () => {
  const t = Store.makeTournament({ name: 'Torneo Sábado Ñandú', mode: 'americano', N: 12, courts: 3, games: 6 });
  const encoded = await Share.encodeState(t);
  assert.ok(encoded.startsWith('v3z:') || encoded.startsWith('v3u:'));

  const rawJsonLen = JSON.stringify(t).length;
  if (encoded.startsWith('v3z:')) {
    assert.ok(encoded.length < rawJsonLen * 0.5, `Compresión esperada <50% (${encoded.length} vs ${rawJsonLen})`);
  }

  const decoded = await Share.decodeState(encoded);
  assert.equal(decoded.name, 'Torneo Sábado Ñandú');
  assert.equal(Share.isValidTournament(decoded), true);

  // Compatibilidad con código legacy Base64 de v1/v2
  const legacyCode = Buffer.from(JSON.stringify(t), 'utf8').toString('base64');
  const decodedLegacy = await Share.decodeState(legacyCode);
  assert.equal(decodedLegacy.name, 'Torneo Sábado Ñandú');

  // Manejo de error cuando localStorage lanza QuotaExceededError
  const fakeStorage = {
    setItem() { throw new Error('QuotaExceededError'); }
  };
  const saveRes = Store.saveApp({ tournaments: {}, order: [], activeId: null }, fakeStorage);
  assert.equal(saveRes.ok, false);
  assert.ok(saveRes.msg.includes('No se pudo guardar'));
});

test('Query: pending, completed, and perspective results for Individual, Pairs, and Draw', () => {
  // 1. Americano individual (5 jugadores -> incluye descansos)
  const am = Store.makeTournament({
    name: 'Americano Consulta',
    mode: 'americano',
    N: 5,
    courts: 1,
    games: 4,
    startTime: '10:00',
    names: ['José', 'María', 'Carlos', 'Sofía', 'Luis']
  });
  const compsAm = Query.getCompetitors(am);
  assert.equal(compsAm.length, 5);
  assert.equal(Query.filterCompetitors(am, 'jose').length, 1, 'Búsqueda sin acentos debe encontrar a José');

  // Completar el partido de ronda 0
  const m0 = am.physRounds[0][0];
  am.scores['0-0'] = { ga: 1, gb: 3, wo: null }; // gana B 3-1
  const winnerB = m0.b[0];
  const repB = Query.getCompetitorReport(am, 'player-' + winnerB);
  assert.equal(repB.completed.length, 1);
  assert.equal(repB.completed[0].outcome, 'win');
  assert.equal(repB.completed[0].scoreText, '3 - 1', 'Debe formatear marcador desde la perspectiva del jugador consultado');
  assert.ok(repB.pending.length >= 1, 'Debe listar partidos pendientes');
  assert.ok(repB.restingRounds.length >= 1, 'Con 5 jugadores debe reportar rondas de descanso');
  const waTxt = Query.buildCompetitorWhatsAppText(am, repB);
  assert.ok(waTxt.includes('Juegos pendientes') && waTxt.includes('Juegos realizados'));

  // 2. Regular por parejas fijas
  const reg = Store.makeTournament({
    name: 'Liga Parejas',
    mode: 'regular',
    inscription: 'pairs',
    N: 4,
    courts: 2,
    setFormat: 'short',
    names: ['Ana', 'Beto', 'Ceci', 'Dani', 'Ema', 'Fede', 'Gabi', 'Hugo']
  });
  const compsReg = Query.getCompetitors(reg);
  assert.equal(compsReg.length, 4);
  assert.equal(Query.filterCompetitors(reg, 'beto').length, 1, 'Debe buscar pareja por el nombre del segundo integrante');
  const firstMatch = reg.physRounds[0][0];
  reg.scores['0-0'] = { s1a: 4, s1b: 2, s2a: 2, s2b: 4, s3a: 10, s3b: 7, t1a: '', t1b: '', t2a: '', t2b: '', wo: null };
  const pairAId = 'pair-' + (firstMatch.a[0] % 2 === 1 ? firstMatch.a[0] : firstMatch.a[0] - 1);
  const repPairA = Query.getCompetitorReport(reg, pairAId);
  assert.equal(repPairA.completed.length, 1);
  assert.equal(repPairA.completed[0].outcome, 'win');
  assert.equal(repPairA.summary.pts, 3);
  assert.equal(repPairA.pending.length, 2);

  // 3. Draw con BYE y partido por 3er puesto
  const dt = Draw.makeDrawTournament('Copa Club', 5, 2, {
    drawFormat: 'simple',
    thirdPlace: true,
    names: ['P1', 'P2', 'P3', 'P4', 'P5']
  });
  const repSeed1 = Query.getCompetitorReport(dt, 'draw-1');
  assert.equal(repSeed1.byes.length, 1, 'Seed 1 en draw de 5 tiene 1 BYE en cuartos');
  assert.equal(repSeed1.pending.length, 1, 'Seed 1 espera rival en semifinales');
  assert.equal(repSeed1.pending[0].opponentKnown, false);
});

test('QR: ISO/IEC 18004 capacities, finder/timing patterns, and long URL fallback', () => {
  assert.equal(QR.getNumDataCodewords(1, 0), 19);
  assert.equal(QR.getNumDataCodewords(10, 0), 274);
  assert.equal(QR.getNumDataCodewords(40, 0), 2956);

  const shortQr = QR.encode('https://club.example/padel/#view=v4z:abc123', 'M');
  assert.equal(shortQr.size, shortQr.version * 4 + 17);
  // Verificar patrón finder superior izquierdo (7x7: borde oscuro, anillo claro, centro 3x3 oscuro)
  assert.equal(shortQr.modules[0][0], 1);
  assert.equal(shortQr.modules[1][1], 0);
  assert.equal(shortQr.modules[3][3], 1);
  // Verificar timing pattern en fila 6
  assert.equal(shortQr.modules[6][8], 1);
  assert.equal(shortQr.modules[6][9], 0);

  // URL larga debe degradar automáticamente de M a L si es necesario
  const longQr = QR.encode('https://club.example/padel/#view=' + 'x'.repeat(2400), 'M');
  assert.equal(longQr.ecLevel, 'L');
  assert.ok(longQr.version >= 35 && longQr.version <= 40);
});

test('Share Live View: compact v4 round-trip, QR fit, hash parsing, and WhatsApp URL', async () => {
  const t = Store.makeTournament({
    name: 'Torneo Nocturno Club',
    mode: 'americano',
    N: 16,
    courts: 3,
    games: 4,
    groups: 2,
    startTime: '19:30'
  });
  t.scores['0-0'] = { ga: 3, gb: 1, wo: null };
  t.scores['0-1'] = { ga: 2, gb: 2, wo: null };

  const v3 = await Share.encodeState(t);
  const v4 = await Share.encodeViewState(t);
  assert.ok(v4.startsWith('v4z:') || v4.startsWith('v4u:'));
  assert.ok(v4.length < v3.length, `v4 (${v4.length}) debe ser más compacto que v3 (${v3.length})`);

  const viewUrl = Share.buildViewUrl('https://mi-club.github.io/padel/', v4);
  const parsedHash = Share.parseShareHash('#' + viewUrl.split('#')[1]);
  assert.equal(parsedHash.type, 'view');
  assert.equal(parsedHash.token, v4);

  // El enlace resultante debe caber holgadamente en un código QR
  const qr = QR.encode(viewUrl, 'M');
  assert.ok(qr.version <= 25, `QR esperado compacto (<=v25), obtenido v${qr.version}`);

  const { tournament: restored, sharedAt } = await Share.decodeViewState(parsedHash.token);
  assert.equal(Share.isValidTournament(restored), true);
  assert.equal(restored.name, 'Torneo Nocturno Club');
  assert.equal(restored.groups, 2);
  assert.equal(restored.scores['0-0'].ga, 3);
  assert.equal(restored.scores['0-0'].gb, 1);
  assert.ok(sharedAt > 0);

  // Sala en vivo (#live=)
  const liveUrl = Share.buildLiveRoomUrl('https://mi-club.github.io/padel/', 'https://demo-rtdb.firebaseio.com', 't123');
  const parsedLive = Share.parseShareHash('#' + liveUrl.split('#')[1]);
  assert.equal(parsedLive.type, 'live');
  assert.equal(parsedLive.roomId, 't123');
  assert.equal(Share.normalizeLiveEndpoint(parsedLive.endpointUrl, parsedLive.roomId), 'https://demo-rtdb.firebaseio.com/padel-live/t123.json');

  // Mensaje y URL de WhatsApp
  const waMsg = Share.buildLiveShareMessage(t, viewUrl, false);
  const waUrl = Share.buildWhatsAppUrl(waMsg);
  assert.ok(waUrl.startsWith('https://wa.me/?text='));
  assert.ok(decodeURIComponent(waUrl).includes(viewUrl));
});

test('Integrity: JS syntax, manifest icons, SW precache assets, and HTML DOM IDs match', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { execFileSync } = require('node:child_process');
  const root = path.resolve(__dirname, '..');

  // 1. Sintaxis JS en todos los archivos
  const jsFiles = ['sw.js', ...fs.readdirSync(path.join(root, 'js')).map((f) => path.join('js', f))];
  for (const rel of jsFiles) {
    execFileSync(process.execPath, ['--check', path.join(root, rel)]);
  }

  // 2. manifest.json e iconos existentes
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  for (const ic of manifest.icons) {
    assert.ok(fs.existsSync(path.join(root, ic.src)), `Falta icono: ${ic.src}`);
  }

  // 3. Todos los assets declarados en sw.js existen
  const swCode = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const assetMatches = [...swCode.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);
  assert.ok(assetMatches.includes('index.html'), 'sw.js debe precachear index.html');
  for (const a of assetMatches) {
    assert.ok(fs.existsSync(path.join(root, a)), `Falta asset precacheado en sw.js: ${a}`);
  }

  // 4. Todos los getElementById de js/ui.js y js/print.js existen en index.html o en modales dinámicos
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const uiCode = fs.readFileSync(path.join(root, 'js', 'ui.js'), 'utf8');
  const printCode = fs.readFileSync(path.join(root, 'js', 'print.js'), 'utf8');
  const combinedSrc = html + '\n' + uiCode;
  const idCalls = [...(uiCode + '\n' + printCode).matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]);
  for (const id of new Set(idCalls)) {
    const re = new RegExp(`id=['"]${id}['"]|\\.id\\s*=\\s*['"]${id}['"]`);
    assert.ok(re.test(combinedSrc), `ID del DOM faltante: #${id}`);
  }
});
