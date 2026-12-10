/* Ghép Sóng CGI — phần tính toán (đọc CSV, nhóm theo CGI, tìm đoạn trùng / vùng giao). */
(function (root) {
  'use strict';
  var T = root.turf;

  function norm(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();
  }

  function splitCsvLine(line) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (q) {
        if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',' || c === ';' || c === '\t') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out.map(function (s) { return s.trim(); });
  }

  var COLS = {
    doan: ['doan', 'segment'],
    cgi: ['cgi do', 'cgi', 'target'],
    time: ['thoi gian', 'time', 'thoigian'],
    lat: ['vi do', 'lat', 'latitude', 'vido'],
    lon: ['kinh do', 'lon', 'lng', 'longitude', 'kinhdo'],
    acc: ['sai so (m)', 'sai so', 'accuracy'],
    spd: ['toc do (km/h)', 'toc do', 'speed'],
    tech: ['cong nghe', 'tech'],
    serv: ['cgi phuc vu', 'serving'],
    pci: ['pci/psc', 'pci'],
    arfcn: ['arfcn', 'earfcn'],
    sig: ['song (dbm)', 'song', 'rsrp', 'dbm'],
    q: ['rsrq/ecno', 'rsrq'],
    sinr: ['sinr']
  };

  function mapHeader(cells) {
    var n = cells.map(norm), idx = {};
    Object.keys(COLS).forEach(function (k) {
      var names = COLS[k];
      for (var a = 0; a < names.length && idx[k] === undefined; a++) {
        for (var i = 0; i < n.length; i++) if (n[i] === names[a]) { idx[k] = i; break; }
      }
      if (idx[k] === undefined) {
        for (var b = 0; b < names.length && idx[k] === undefined; b++) {
          for (var j = 0; j < n.length; j++) if (n[j].indexOf(names[b]) === 0) { idx[k] = j; break; }
        }
      }
    });
    return idx;
  }

  function num(v) {
    if (v === undefined || v === null || v === '') return NaN;
    return parseFloat(String(v).replace(',', '.'));
  }

  function parseTime(s) {
    if (!s) return NaN;
    var m = /(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s);
    if (m) return new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime();
    m = /(\d{1,2})\/(\d{1,2})\/(\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s);
    if (m) return new Date(+m[3], m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)).getTime();
    var t = Date.parse(s);
    return isNaN(t) ? NaN : t;
  }

  /** Đọc 1 file CSV xuất từ Đo Sóng CGI. Trả về {points, events, cgis} */
  function parseCsv(text, fileName) {
    text = String(text || '').replace(/^﻿/, '');
    var lines = text.split(/\r?\n/);
    var hi = -1, idx = null;
    for (var i = 0; i < Math.min(lines.length, 30); i++) {
      var c = splitCsvLine(lines[i]);
      var m = mapHeader(c);
      if (m.lat !== undefined && m.lon !== undefined) { hi = i; idx = m; break; }
    }
    if (hi < 0) throw new Error('Không thấy cột Vĩ độ / Kinh độ trong file ' + fileName);
    var pts = [], events = [], inEv = false;
    for (var r = hi + 1; r < lines.length; r++) {
      var line = lines[r];
      if (!line.trim()) continue;
      if (/^\s*su kien\s*$/i.test(norm(line))) { inEv = true; continue; }
      if (inEv) {
        var k = line.indexOf(',');
        if (k > 0) events.push({ time: line.slice(0, k).trim(), text: line.slice(k + 1).trim(), file: fileName });
        continue;
      }
      var c2 = splitCsvLine(line);
      var lat = num(c2[idx.lat]), lon = num(c2[idx.lon]);
      if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) continue;
      function g(k) { return idx[k] === undefined ? '' : (c2[idx[k]] || ''); }
      pts.push({
        lat: lat, lon: lon,
        doan: g('doan'), cgi: g('cgi').replace(/\s+/g, ' ').trim(),
        timeStr: g('time'), t: parseTime(g('time')),
        acc: num(g('acc')), spd: num(g('spd')), tech: g('tech'), serv: g('serv'),
        pci: g('pci'), arfcn: g('arfcn'), sig: num(g('sig')), q: num(g('q')), sinr: num(g('sinr')),
        file: fileName
      });
    }
    var cg = {};
    pts.forEach(function (p) { if (!p.cgi) p.cgi = fileName; cg[p.cgi] = (cg[p.cgi] || 0) + 1; });
    return { points: pts, events: events, cgis: Object.keys(cg) };
  }

  /** Gom điểm của mọi file theo CGI đo */
  function groupFiles(files) {
    var g = {}, order = [];
    files.forEach(function (f) {
      f.points.forEach(function (p) {
        if (!g[p.cgi]) { g[p.cgi] = { key: p.cgi, points: [], files: {}, serv: {} }; order.push(p.cgi); }
        var G = g[p.cgi];
        G.points.push(p); G.files[f.name] = 1;
        if (p.serv) G.serv[p.serv] = (G.serv[p.serv] || 0) + 1;
      });
    });
    return order.map(function (k) {
      var G = g[k];
      G.points.sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
      G.fileNames = Object.keys(G.files);
      return G;
    });
  }

  function distM(a, b) {
    var la = (a.lat + b.lat) / 2 * Math.PI / 180;
    var dx = (b.lon - a.lon) * Math.cos(la) * 111320;
    var dy = (b.lat - a.lat) * 110574;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /** Chia điểm thành các đoạn liền mạch (đổi đoạn/đổi file/mất tín hiệu lâu/nhảy xa) */
  function segments(pts, maxGapS, maxJumpM) {
    maxGapS = maxGapS || 120; maxJumpM = maxJumpM || 500;
    var segs = [], cur = [];
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], prev = cur[cur.length - 1];
      if (prev && (p.file !== prev.file || p.doan !== prev.doan ||
          (isFinite(p.t) && isFinite(prev.t) && (p.t - prev.t) / 1000 > maxGapS) ||
          distM(p, prev) > maxJumpM)) {
        segs.push(cur); cur = [];
      }
      cur.push(p);
    }
    if (cur.length) segs.push(cur);
    return segs;
  }

  function segLength(seg) {
    var s = 0;
    for (var i = 1; i < seg.length; i++) s += distM(seg[i - 1], seg[i]);
    return s;
  }

  function segFeature(seg) {
    var coords = [], last = null;
    seg.forEach(function (p) {
      var c = [p.lon, p.lat];
      if (!last || last[0] !== c[0] || last[1] !== c[1]) coords.push(c);
      last = c;
    });
    return coords.length >= 2 ? T.lineString(coords) : T.point(coords[0]);
  }

  function unionAll(feats) {
    feats = feats.filter(Boolean);
    if (!feats.length) return null;
    if (feats.length === 1) return feats[0];
    try { return T.union(T.featureCollection(feats)); }
    catch (e) {
      var u = feats[0];
      for (var i = 1; i < feats.length; i++) {
        try { u = T.union(T.featureCollection([u, feats[i]])) || u; } catch (e2) { /* bỏ qua mảnh lỗi */ }
      }
      return u;
    }
  }

  function bufferTrack(segs, R) {
    var parts = segs.map(function (s) {
      try { return T.buffer(segFeature(s), R, { units: 'meters', steps: 12 }); } catch (e) { return null; }
    });
    return unionAll(parts);
  }

  function polysOf(f) {
    if (!f || !f.geometry) return [];
    if (f.geometry.type === 'Polygon') return [T.polygon(f.geometry.coordinates)];
    if (f.geometry.type === 'MultiPolygon') return f.geometry.coordinates.map(function (c) { return T.polygon(c); });
    return [];
  }

  function inside(p, poly) {
    return poly ? T.booleanPointInPolygon(T.point([p.lon, p.lat]), poly) : false;
  }

  function avg(arr, k) {
    var s = 0, n = 0;
    arr.forEach(function (p) { if (isFinite(p[k])) { s += p[k]; n++; } });
    return n ? s / n : NaN;
  }
  function maxOf(arr, k) {
    var m = -Infinity;
    arr.forEach(function (p) { if (isFinite(p[k]) && p[k] > m) m = p[k]; });
    return m === -Infinity ? NaN : m;
  }

  function filterAcc(pts, accMax) {
    var keep = pts.filter(function (p) { return !isFinite(p.acc) || p.acc <= accMax; });
    return keep;
  }

  /** Các đoạn điểm của A nằm trong vùng phủ của B */
  function overlapRuns(segsA, bufB) {
    var runs = [];
    segsA.forEach(function (seg) {
      var cur = [];
      seg.forEach(function (p) {
        if (inside(p, bufB)) cur.push(p);
        else if (cur.length) { runs.push(cur); cur = []; }
      });
      if (cur.length) runs.push(cur);
    });
    return runs;
  }

  function closestPair(A, B) {
    var best = { d: Infinity, a: null, b: null };
    var step = (A.length * B.length > 4e6) ? Math.ceil(Math.sqrt(A.length * B.length / 4e6)) : 1;
    for (var i = 0; i < A.length; i += step) {
      for (var j = 0; j < B.length; j += step) {
        var d = distM(A[i], B[j]);
        if (d < best.d) best = { d: d, a: A[i], b: B[j] };
      }
    }
    return best;
  }

  /**
   * Tính đoạn giao nhau giữa 2 CGI.
   * R: bán kính phủ quanh đường đo (m); accMax: bỏ điểm sai số GPS lớn hơn (m).
   */
  function compute(GA, GB, R, accMax) {
    var A = filterAcc(GA.points, accMax), B = filterAcc(GB.points, accMax);
    var res = { R: R, accMax: accMax, A: A, B: B, droppedA: GA.points.length - A.length, droppedB: GB.points.length - B.length };
    if (!A.length || !B.length) { res.error = 'Một trong hai CGI không còn điểm nào sau khi lọc sai số GPS.'; return res; }
    var segsA = segments(A), segsB = segments(B);
    res.segsA = segsA; res.segsB = segsB;
    res.lenA = segsA.reduce(function (s, x) { return s + segLength(x); }, 0);
    res.lenB = segsB.reduce(function (s, x) { return s + segLength(x); }, 0);
    res.bufA = bufferTrack(segsA, R);
    res.bufB = bufferTrack(segsB, R);

    var inter = null;
    if (res.bufA && res.bufB) {
      try { inter = T.intersect(T.featureCollection([res.bufA, res.bufB])); } catch (e) { inter = null; }
    }
    res.inter = inter;
    res.zones = polysOf(inter).map(function (pg) {
      var c = T.centerOfMass(pg).geometry.coordinates;
      if (!T.booleanPointInPolygon(T.point(c), pg)) c = T.pointOnFeature(pg).geometry.coordinates;
      return { poly: pg, area: T.area(pg), lat: c[1], lon: c[0] };
    }).sort(function (x, y) { return y.area - x.area; });
    res.area = res.zones.reduce(function (s, z) { return s + z.area; }, 0);

    res.runsA = overlapRuns(segsA, res.bufB);
    res.runsB = overlapRuns(segsB, res.bufA);
    res.ovA = [].concat.apply([], res.runsA);
    res.ovB = [].concat.apply([], res.runsB);
    res.ovLenA = res.runsA.reduce(function (s, x) { return s + segLength(x); }, 0);
    res.ovLenB = res.runsB.reduce(function (s, x) { return s + segLength(x); }, 0);
    res.sigA = avg(res.ovA, 'sig'); res.sigB = avg(res.ovB, 'sig');
    res.allSigA = avg(A, 'sig'); res.allSigB = avg(B, 'sig');
    res.maxSigA = maxOf(A, 'sig'); res.maxSigB = maxOf(B, 'sig');

    var cp = closestPair(A, B);
    res.closest = cp;
    res.minR = cp.d / 2;
    res.mid = cp.a ? { lat: (cp.a.lat + cp.b.lat) / 2, lon: (cp.a.lon + cp.b.lon) / 2 } : null;
    res.hasInter = res.zones.length > 0;
    return res;
  }

  root.GS = {
    parseCsv: parseCsv, groupFiles: groupFiles, compute: compute,
    distM: distM, segments: segments, segLength: segLength, norm: norm
  };
})(typeof window !== 'undefined' ? window : globalThis);
