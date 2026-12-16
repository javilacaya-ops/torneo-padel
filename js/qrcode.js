(function (global) {
  'use strict';

  // ISO/IEC 18004 QR Code Generator (Versions 1..40, Byte mode UTF-8, EC Levels L/M/Q/H)
  const EC_LEVELS = { L: 0, M: 1, Q: 2, H: 3 };
  const EC_FORMAT_BITS = [1, 0, 3, 2]; // L=01, M=00, Q=11, H=10

  const ECC_CODEWORDS_PER_BLOCK = [
    // L
    [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    // M
    [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    // Q
    [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    // H
    [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
  ];

  const NUM_ERROR_CORRECTION_BLOCKS = [
    // L
    [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    // M
    [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    // Q
    [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    // H
    [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
  ];

  function gfMultiply(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }

  function rsComputeDivisor(degree) {
    const result = new Uint8Array(degree);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < degree; j++) {
        result[j] = gfMultiply(result[j], root);
        if (j + 1 < degree) result[j] ^= result[j + 1];
      }
      root = gfMultiply(root, 0x02);
    }
    return result;
  }

  function rsComputeRemainder(data, divisor) {
    const degree = divisor.length;
    const result = new Uint8Array(degree);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ result[0];
      for (let j = 0; j < degree - 1; j++) result[j] = result[j + 1];
      result[degree - 1] = 0;
      for (let j = 0; j < degree; j++) {
        result[j] ^= gfMultiply(divisor[j], factor);
      }
    }
    return result;
  }

  function getNumRawDataModules(ver) {
    let result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) result -= 36;
    }
    return result;
  }

  function getNumDataCodewords(ver, eclIdx) {
    return Math.floor(getNumRawDataModules(ver) / 8) -
      ECC_CODEWORDS_PER_BLOCK[eclIdx][ver] * NUM_ERROR_CORRECTION_BLOCKS[eclIdx][ver];
  }

  function getAlignmentPatternPositions(ver) {
    if (ver === 1) return [];
    const numAlign = Math.floor(ver / 7) + 2;
    const step = (ver === 32) ? 26 : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2;
    const result = [6];
    for (let pos = ver * 4 + 10; result.length < numAlign; pos -= step) {
      result.splice(1, 0, pos);
    }
    return result;
  }

  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(String(str));
    }
    const s = unescape(encodeURIComponent(String(str)));
    const arr = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) arr[i] = s.charCodeAt(i);
    return arr;
  }

  function appendBits(bitBuf, val, len) {
    for (let i = len - 1; i >= 0; i--) {
      bitBuf.push((val >>> i) & 1);
    }
  }

  function buildDataCodewords(bytes, ver, eclIdx) {
    const dataCapacityBytes = getNumDataCodewords(ver, eclIdx);
    const dataCapacityBits = dataCapacityBytes * 8;
    const charCountBits = ver <= 9 ? 8 : 16;

    const bits = [];
    // Mode indicator: Byte = 0100
    appendBits(bits, 0x4, 4);
    appendBits(bits, bytes.length, charCountBits);
    for (let i = 0; i < bytes.length; i++) {
      appendBits(bits, bytes[i], 8);
    }
    if (bits.length > dataCapacityBits) {
      throw new Error('Data too long for QR version ' + ver);
    }
    // Terminator (up to 4 zero bits)
    appendBits(bits, 0, Math.min(4, dataCapacityBits - bits.length));
    // Pad to byte boundary
    appendBits(bits, 0, (8 - (bits.length % 8)) % 8);
    // Pad bytes 0xEC, 0x11
    for (let padByte = 0xEC; bits.length < dataCapacityBits; padByte ^= 0xEC ^ 0x11) {
      appendBits(bits, padByte, 8);
    }

    const codewords = new Uint8Array(dataCapacityBytes);
    for (let i = 0; i < bits.length; i++) {
      codewords[i >>> 3] |= bits[i] << (7 - (i & 7));
    }
    return codewords;
  }

  function addEccAndInterleave(data, ver, eclIdx) {
    const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[eclIdx][ver];
    const blockEccLen = ECC_CODEWORDS_PER_BLOCK[eclIdx][ver];
    const rawCodewords = Math.floor(getNumRawDataModules(ver) / 8);
    const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
    const shortBlockLen = Math.floor(rawCodewords / numBlocks);

    const blocks = [];
    const rsDiv = rsComputeDivisor(blockEccLen);
    let k = 0;
    for (let i = 0; i < numBlocks; i++) {
      const datLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
      const dat = data.subarray(k, k + datLen);
      k += datLen;
      const ecc = rsComputeRemainder(dat, rsDiv);
      blocks.push({ dat, ecc });
    }

    const result = new Uint8Array(rawCodewords);
    let outIdx = 0;
    const maxDatLen = shortBlockLen - blockEccLen + 1;
    for (let i = 0; i < maxDatLen; i++) {
      for (let j = 0; j < numBlocks; j++) {
        if (i < blocks[j].dat.length) result[outIdx++] = blocks[j].dat[i];
      }
    }
    for (let i = 0; i < blockEccLen; i++) {
      for (let j = 0; j < numBlocks; j++) {
        result[outIdx++] = blocks[j].ecc[i];
      }
    }
    return result;
  }

  function createMatrix(size) {
    const m = new Array(size);
    for (let y = 0; y < size; y++) m[y] = new Uint8Array(size);
    return m;
  }

  function drawFunctionPatterns(modules, isFunction, ver) {
    const size = modules.length;
    const setFn = (y, x, dark) => {
      modules[y][x] = dark ? 1 : 0;
      isFunction[y][x] = 1;
    };

    // Timing patterns
    for (let i = 0; i < size; i++) {
      setFn(6, i, i % 2 === 0);
      setFn(i, 6, i % 2 === 0);
    }

    // 3 Finder patterns + separators
    const drawFinder = (cy, cx) => {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const yy = cy + dy;
          const xx = cx + dx;
          if (yy >= 0 && yy < size && xx >= 0 && xx < size) {
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            setFn(yy, xx, dist !== 2 && dist !== 4);
          }
        }
      }
    };
    drawFinder(3, 3);
    drawFinder(3, size - 4);
    drawFinder(size - 4, 3);

    // Alignment patterns
    const alignPos = getAlignmentPatternPositions(ver);
    const numAlign = alignPos.length;
    for (let i = 0; i < numAlign; i++) {
      for (let j = 0; j < numAlign; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0)) {
          continue;
        }
        const cy = alignPos[i];
        const cx = alignPos[j];
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            setFn(cy + dy, cx + dx, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
          }
        }
      }
    }

    // Reserve format info + dark module
    drawFormatBits(modules, isFunction, 0, 0);
    // Draw version info for v >= 7
    if (ver >= 7) drawVersionBits(modules, isFunction, ver);
  }

  function drawFormatBits(modules, isFunction, eclIdx, mask) {
    const size = modules.length;
    const data = (EC_FORMAT_BITS[eclIdx] << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;

    const setFn = (y, x, dark) => {
      modules[y][x] = dark ? 1 : 0;
      isFunction[y][x] = 1;
    };

    // Copy 1 (around top-left finder)
    for (let i = 0; i <= 5; i++) setFn(i, 8, (bits >>> i) & 1);
    setFn(7, 8, (bits >>> 6) & 1);
    setFn(8, 8, (bits >>> 7) & 1);
    setFn(8, 7, (bits >>> 8) & 1);
    for (let i = 9; i < 15; i++) setFn(8, 14 - i, (bits >>> i) & 1);

    // Copy 2 (top-right and bottom-left)
    for (let i = 0; i < 8; i++) setFn(8, size - 1 - i, (bits >>> i) & 1);
    for (let i = 8; i < 15; i++) setFn(size - 15 + i, 8, (bits >>> i) & 1);
    setFn(size - 8, 8, 1); // Dark module
  }

  function drawVersionBits(modules, isFunction, ver) {
    const size = modules.length;
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    const bits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = (bits >>> i) & 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      modules[a][b] = dark;
      isFunction[a][b] = 1;
      modules[b][a] = dark;
      isFunction[b][a] = 1;
    }
  }

  function drawCodewords(modules, isFunction, allCodewords) {
    const size = modules.length;
    let bitIdx = 0;
    const totalBits = allCodewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right + 1) & 2) === 0;
      for (let vert = 0; vert < size; vert++) {
        const y = upward ? (size - 1 - vert) : vert;
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          if (!isFunction[y][x] && bitIdx < totalBits) {
            modules[y][x] = (allCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
        }
      }
    }
  }

  function applyMask(modules, isFunction, mask) {
    const size = modules.length;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (isFunction[y][x]) continue;
        let invert = false;
        switch (mask) {
          case 0: invert = (y + x) % 2 === 0; break;
          case 1: invert = y % 2 === 0; break;
          case 2: invert = x % 3 === 0; break;
          case 3: invert = (y + x) % 3 === 0; break;
          case 4: invert = (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0; break;
          case 5: invert = ((y * x) % 2 + (y * x) % 3) === 0; break;
          case 6: invert = (((y * x) % 2 + (y * x) % 3) % 2) === 0; break;
          case 7: invert = (((y + x) % 2 + (y * x) % 3) % 2) === 0; break;
        }
        if (invert) modules[y][x] ^= 1;
      }
    }
  }

  function computePenaltyScore(modules) {
    const size = modules.length;
    let result = 0;

    // 1. Adjacent same-colored modules in row/col
    for (let y = 0; y < size; y++) {
      let runColor = modules[y][0], runLen = 1;
      for (let x = 1; x < size; x++) {
        if (modules[y][x] === runColor) {
          runLen++;
          if (runLen === 5) result += 3;
          else if (runLen > 5) result += 1;
        } else {
          runColor = modules[y][x];
          runLen = 1;
        }
      }
    }
    for (let x = 0; x < size; x++) {
      let runColor = modules[0][x], runLen = 1;
      for (let y = 1; y < size; y++) {
        if (modules[y][x] === runColor) {
          runLen++;
          if (runLen === 5) result += 3;
          else if (runLen > 5) result += 1;
        } else {
          runColor = modules[y][x];
          runLen = 1;
        }
      }
    }

    // 2. 2x2 blocks of same color
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = modules[y][x];
        if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) {
          result += 3;
        }
      }
    }

    // 3. Finder-like patterns 1:1:3:1:1 with 4 light modules on either side
    const checkLine = (getBit) => {
      let hits = 0;
      for (let i = 0; i <= size - 11; i++) {
        const b0 = getBit(i), b1 = getBit(i + 1), b2 = getBit(i + 2), b3 = getBit(i + 3),
          b4 = getBit(i + 4), b5 = getBit(i + 5), b6 = getBit(i + 6), b7 = getBit(i + 7),
          b8 = getBit(i + 8), b9 = getBit(i + 9), b10 = getBit(i + 10);
        if ((b0 === 1 && b1 === 0 && b2 === 1 && b3 === 1 && b4 === 1 && b5 === 0 && b6 === 1 && b7 === 0 && b8 === 0 && b9 === 0 && b10 === 0) ||
            (b0 === 0 && b1 === 0 && b2 === 0 && b3 === 0 && b4 === 1 && b5 === 0 && b6 === 1 && b7 === 1 && b8 === 1 && b9 === 0 && b10 === 1)) {
          hits++;
        }
      }
      return hits * 40;
    };
    for (let y = 0; y < size; y++) result += checkLine((i) => modules[y][i]);
    for (let x = 0; x < size; x++) result += checkLine((i) => modules[i][x]);

    // 4. Balance of dark and light modules
    let dark = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) dark += modules[y][x];
    }
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    result += Math.max(0, k) * 10;
    return result;
  }

  function encode(text, ecLevel) {
    const bytes = toUtf8Bytes(text);
    const requested = (ecLevel && EC_LEVELS[ecLevel] !== undefined) ? ecLevel : 'M';
    const tryLevels = requested === 'L' ? ['L'] : [requested, 'L'];

    let chosenVer = null;
    let chosenEcl = null;
    for (const lvl of tryLevels) {
      const eclIdx = EC_LEVELS[lvl];
      for (let v = 1; v <= 40; v++) {
        const capBits = getNumDataCodewords(v, eclIdx) * 8;
        const neededBits = 4 + (v <= 9 ? 8 : 16) + bytes.length * 8;
        if (neededBits <= capBits) {
          chosenVer = v;
          chosenEcl = lvl;
          break;
        }
      }
      if (chosenVer !== null) break;
    }

    if (chosenVer === null) {
      throw new Error('El enlace excede la capacidad máxima de un código QR (2953 bytes).');
    }

    const eclIdx = EC_LEVELS[chosenEcl];
    const dataCw = buildDataCodewords(bytes, chosenVer, eclIdx);
    const allCw = addEccAndInterleave(dataCw, chosenVer, eclIdx);

    const size = chosenVer * 4 + 17;
    const modules = createMatrix(size);
    const isFunction = createMatrix(size);
    drawFunctionPatterns(modules, isFunction, chosenVer);
    drawCodewords(modules, isFunction, allCw);

    let bestMask = 0;
    let bestPenalty = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      applyMask(modules, isFunction, mask);
      drawFormatBits(modules, isFunction, eclIdx, mask);
      const penalty = computePenaltyScore(modules);
      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestMask = mask;
      }
      applyMask(modules, isFunction, mask);
    }

    applyMask(modules, isFunction, bestMask);
    drawFormatBits(modules, isFunction, eclIdx, bestMask);

    return {
      version: chosenVer,
      ecLevel: chosenEcl,
      mask: bestMask,
      size,
      modules
    };
  }

  function renderToCanvas(canvas, text, opts) {
    opts = opts || {};
    const qr = encode(text, opts.ecLevel || 'M');
    const quiet = opts.quietZone !== undefined ? opts.quietZone : 4;
    const totalModules = qr.size + quiet * 2;
    const targetPx = opts.size || 260;
    const scale = Math.max(2, Math.floor((targetPx * (opts.dpr || 2)) / totalModules));
    const px = totalModules * scale;

    canvas.width = px;
    canvas.height = px;
    canvas.style.width = Math.min(targetPx, Math.round(px / (opts.dpr || 2))) + 'px';
    canvas.style.height = canvas.style.width;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = opts.bg || '#FFFFFF';
    ctx.fillRect(0, 0, px, px);

    ctx.fillStyle = opts.fg || '#111827';
    for (let y = 0; y < qr.size; y++) {
      const row = qr.modules[y];
      for (let x = 0; x < qr.size; x++) {
        if (row[x]) {
          ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
        }
      }
    }
    return qr;
  }

  // Genera una tarjeta PNG lista para imprimir o compartir en WhatsApp con el QR del torneo
  function createShareCardCanvas(title, subtitle, url, ecLevel) {
    const qr = encode(url, ecLevel || 'M');
    const scale = 2;
    const width = 640;
    const quiet = 4;
    const totalMod = qr.size + quiet * 2;
    const qrBox = 440;
    const modPx = Math.max(3, Math.floor(qrBox / totalMod));
    const qrDrawSize = totalMod * modPx;
    const headerH = 124;
    const footerH = 112;
    const padTop = 36;
    const height = headerH + padTop + qrDrawSize + footerH;

    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    ctx.fillStyle = '#F5F4EF';
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#1F2937';
    ctx.fillRect(0, 0, width, headerH);
    ctx.fillStyle = '#F8CF18';
    ctx.fillRect(0, headerH - 6, width, 6);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.textAlign = 'center';
    const cleanTitle = String(title || 'Torneo de Pádel');
    ctx.fillText(cleanTitle.length > 34 ? (cleanTitle.slice(0, 33) + '…') : cleanTitle, width / 2, 52);

    ctx.fillStyle = '#CBD5E1';
    ctx.font = '15px Arial, sans-serif';
    ctx.fillText(subtitle || 'Calendario · Consulta por jugador · Ranking en vivo', width / 2, 86);

    // Marco blanco del QR
    const cardPad = 18;
    const qrX = Math.round((width - qrDrawSize) / 2);
    const qrY = headerH + padTop;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(qrX - cardPad, qrY - cardPad, qrDrawSize + cardPad * 2, qrDrawSize + cardPad * 2);
    ctx.strokeStyle = '#E4E2D8';
    ctx.lineWidth = 2;
    ctx.strokeRect(qrX - cardPad, qrY - cardPad, qrDrawSize + cardPad * 2, qrDrawSize + cardPad * 2);

    // Módulos del QR
    ctx.fillStyle = '#111827';
    for (let y = 0; y < qr.size; y++) {
      const row = qr.modules[y];
      for (let x = 0; x < qr.size; x++) {
        if (row[x]) {
          ctx.fillRect(qrX + (x + quiet) * modPx, qrY + (y + quiet) * modPx, modPx, modPx);
        }
      }
    }

    ctx.fillStyle = '#1F2937';
    ctx.font = 'bold 17px Arial, sans-serif';
    ctx.fillText('Escanea el código QR con tu cámara', width / 2, qrY + qrDrawSize + 48);

    ctx.fillStyle = '#6B7280';
    ctx.font = '13px Arial, sans-serif';
    ctx.fillText('Vista solo lectura · Calendario, partidos pendientes y ranking en vivo', width / 2, qrY + qrDrawSize + 74);

    return { canvas, qr };
  }

  const api = {
    encode,
    renderToCanvas,
    createShareCardCanvas,
    getNumDataCodewords,
    getAlignmentPatternPositions
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.PadelQR = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
