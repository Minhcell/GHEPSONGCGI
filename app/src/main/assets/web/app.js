/* Ghép Sóng CGI — giao diện */
(function () {
  'use strict';
  var AND = window.Android || null;
  var $ = function (id) { return document.getElementById(id); };

  var state = { files: [], selA: null, selB: null, R: 50, acc: 50, sig: false, buf: true,
    mode: 'circle', cMode: 'mec', rA: null, rB: null, centers: {} };
  var groups = [], lastRes = null, fitted = false;

  /* ---------- Bản đồ ---------- */
  var map = L.map('map', { zoomControl: false, attributionControl: true, preferCanvas: true }).setView([10.95, 106.85], 13);
  L.control.zoom({ position: 'topleft' }).addTo(map);
  L.control.scale({ imperial: false, position: 'topleft' }).addTo(map);
  var layers = {
    osm: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: '© Esri, OpenStreetMap' }),
    sat: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: '© Esri' })
  };
  var labelsOnSat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19 });
  layers.osm.addTo(map);
  var draw = L.featureGroup().addTo(map);

  document.querySelectorAll('#layerSw button').forEach(function (b) {
    b.onclick = function () {
      document.querySelectorAll('#layerSw button').forEach(function (x) { x.classList.remove('on'); });
      b.classList.add('on');
      map.removeLayer(layers.osm); map.removeLayer(layers.sat); map.removeLayer(labelsOnSat);
      if (b.dataset.l === 'sat') { layers.sat.addTo(map); labelsOnSat.addTo(map); } else layers.osm.addTo(map);
      draw.bringToFront && draw.bringToFront();
    };
  });

  /* ---------- Tiện ích ---------- */
  function toast(msg, ms) {
    var t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.add('hidden'); }, ms || 2500);
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmtM(m) { return !isFinite(m) ? '—' : (m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m'); }
  function fmtA(a) { return a >= 1e6 ? (a / 1e6).toFixed(3) + ' km²' : (a >= 1e4 ? (a / 1e4).toFixed(2) + ' ha (' + Math.round(a).toLocaleString('vi-VN') + ' m²)' : Math.round(a) + ' m²'); }
  function fmtS(v) { return isFinite(v) ? Math.round(v) + ' dBm' : '—'; }
  function ll(lat, lon) { return lat.toFixed(6) + ', ' + lon.toFixed(6); }
  function sigColor(v) { return !isFinite(v) ? '#64748b' : v >= -85 ? '#16a34a' : v >= -95 ? '#84cc16' : v >= -105 ? '#f59e0b' : '#dc2626'; }
  function shortCgi(k) { var m = /Cell\/eNB\s*([\w-]+)/i.exec(k); return m ? 'eNB/Cell ' + m[1] : k; }
  function decodeB64(b64) {
    var bin = atob(b64), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(u); }
    catch (e) { return new TextDecoder('windows-1258').decode(u); }
  }

  /* ---------- Lưu trạng thái ---------- */
  function saveState() {
    var s = JSON.stringify({ files: state.files.map(function (f) { return { name: f.name, text: f.text }; }),
      selA: state.selA, selB: state.selB, R: state.R, acc: state.acc, sig: state.sig, buf: state.buf,
      mode: state.mode, cMode: state.cMode, rA: state.rA, rB: state.rB, centers: state.centers });
    try { if (AND && AND.saveState) AND.saveState(s); else localStorage.setItem('gs_state', s); } catch (e) { /* bỏ qua */ }
  }
  function loadState() {
    var s = null;
    try { s = (AND && AND.loadState) ? AND.loadState() : localStorage.getItem('gs_state'); } catch (e) { s = null; }
    if (!s) return;
    try {
      var o = JSON.parse(s);
      ['selA', 'selB', 'R', 'acc', 'sig', 'buf', 'mode', 'cMode', 'rA', 'rB', 'centers'].forEach(function (k) { if (o[k] !== undefined) state[k] = o[k]; });
      (o.files || []).forEach(function (f) { addFileText(f.name, f.text, true); });
    } catch (e) { /* trạng thái hỏng thì bỏ */ }
  }

  /* ---------- Thêm / xóa file ---------- */
  function addFileText(name, text, silent) {
    try {
      var p = GS.parseCsv(text, name);
      if (!p.points.length) { if (!silent) toast('File ' + name + ' không có điểm đo nào'); return false; }
      var ex = state.files.findIndex(function (f) { return f.name === name; });
      var rec = { name: name, text: text, points: p.points, events: p.events, cgis: p.cgis };
      if (ex >= 0) state.files[ex] = rec; else state.files.push(rec);
      return true;
    } catch (e) {
      if (!silent) toast(e.message, 4000);
      return false;
    }
  }

  function afterFilesChanged() {
    state.files.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
    groups = GS.groupFiles(state.files);
    var keys = groups.map(function (g) { return g.key; });
    if (keys.indexOf(state.selA) < 0) state.selA = keys[0] || null;
    if (keys.indexOf(state.selB) < 0 || state.selB === state.selA) {
      state.selB = keys.filter(function (k) { return k !== state.selA; })[0] || null;
    }
    fitted = false;
    renderFiles(); renderSelects(); recompute(); saveState();
  }

  window.GSAddFile = function (name, b64) {
    var ok = addFileText(name, decodeB64(b64));
    if (ok) { afterFilesChanged(); toast('Đã thêm ' + name); }
  };

  $('btnAdd').onclick = function () { $('fileIn').value = ''; $('fileIn').click(); };
  $('fileIn').onchange = function (e) {
    var list = Array.prototype.slice.call(e.target.files || []);
    if (!list.length) return;
    var left = list.length, added = 0;
    list.forEach(function (f) {
      var rd = new FileReader();
      rd.onload = function () {
        var buf = new Uint8Array(rd.result), txt;
        try { txt = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (x) { txt = new TextDecoder('windows-1258').decode(buf); }
        if (addFileText(f.name || ('file' + Date.now() + '.csv'), txt)) added++;
        if (--left === 0) { afterFilesChanged(); if (added) toast('Đã thêm ' + added + ' file'); }
      };
      rd.onerror = function () { if (--left === 0) afterFilesChanged(); };
      rd.readAsArrayBuffer(f);
    });
  };

  function renderFiles() {
    var has = state.files.length > 0;
    $('empty').classList.toggle('hidden', has);
    $('files').classList.toggle('hidden', !has);
    $('pick').classList.toggle('hidden', !has);
    $('fileList').innerHTML = state.files.map(function (f, i) {
      return '<div class="fi"><div class="n"><div>' + esc(f.name) + '</div><small>' +
        esc(f.cgis.map(shortCgi).join(', ')) + ' • ' + f.points.length + ' điểm</small></div>' +
        '<button data-del="' + i + '">✕</button></div>';
    }).join('');
    $('fileList').querySelectorAll('button[data-del]').forEach(function (b) {
      b.onclick = function () { state.files.splice(+b.dataset.del, 1); afterFilesChanged(); };
    });
  }

  function renderSelects() {
    var opts = groups.map(function (g) {
      return '<option value="' + esc(g.key) + '">' + esc(shortCgi(g.key)) + ' (' + g.points.length + ')</option>';
    }).join('');
    $('selA').innerHTML = opts; $('selB').innerHTML = opts;
    if (state.selA) $('selA').value = state.selA;
    if (state.selB) $('selB').value = state.selB;
    $('rng').value = state.R; $('rVal').textContent = state.R;
    $('acc').value = state.acc; $('accVal').textContent = state.acc;
    $('chkSig').checked = state.sig; $('chkBuf').checked = state.buf;
    $('cMode').value = state.cMode;
    applyModeUi();
  }

  function applyModeUi() {
    document.querySelectorAll('#modeSw button').forEach(function (b) { b.classList.toggle('on', b.dataset.m === state.mode); });
    var c = state.mode === 'circle';
    $('circleBox').classList.toggle('hidden', !c);
    $('trackBox').classList.toggle('hidden', c);
    $('chkBufRow').classList.toggle('hidden', c);
  }
  document.querySelectorAll('#modeSw button').forEach(function (b) {
    b.onclick = function () { state.mode = b.dataset.m; applyModeUi(); fitted = false; recompute(); saveState(); };
  });
  $('cMode').onchange = function () { state.cMode = this.value; state.rA = state.rB = null; recompute(); saveState(); };
  function onR(which) {
    return function () {
      state[which] = +this.value; $(which + 'Val').textContent = state[which];
      clearTimeout(deb); deb = setTimeout(function () { recompute(); saveState(); }, 200);
    };
  }
  $('rA').oninput = onR('rA'); $('rB').oninput = onR('rB');
  $('btnAutoR').onclick = function () { state.rA = state.rB = null; recompute(); saveState(); };
  $('btnResetC').onclick = function () {
    delete state.centers[state.selA]; delete state.centers[state.selB];
    state.rA = state.rB = null; fitted = false; recompute(); saveState();
  };
  $('btnFitR').onclick = function () {
    var r = lastRes; if (!r || r.mode !== 'circle' || r.error) return;
    var sum = r.cA.r + r.cB.r, need = r.d * 1.1;
    if (sum >= need && r.state !== 'inside') { toast('Hai vòng đã giao nhau'); return; }
    var add = (need - sum) / 2;
    state.rA = Math.ceil((r.cA.r + add) / 10) * 10; state.rB = Math.ceil((r.cB.r + add) / 10) * 10;
    if (r.state === 'inside') { state.rA = state.rB = null; }
    fitted = false; recompute(); saveState();
  };

  $('selA').onchange = function () { state.selA = this.value; state.rA = state.rB = null; fitted = false; recompute(); saveState(); };
  $('selB').onchange = function () { state.selB = this.value; state.rA = state.rB = null; fitted = false; recompute(); saveState(); };
  var deb;
  $('rng').oninput = function () { state.R = +this.value; $('rVal').textContent = state.R; clearTimeout(deb); deb = setTimeout(function () { recompute(); saveState(); }, 250); };
  $('acc').oninput = function () { state.acc = +this.value; $('accVal').textContent = state.acc; clearTimeout(deb); deb = setTimeout(function () { recompute(); saveState(); }, 250); };
  $('chkSig').onchange = function () { state.sig = this.checked; redraw(); saveState(); };
  $('chkBuf').onchange = function () { state.buf = this.checked; drawResult(); saveState(); };

  /* ---------- Tính & vẽ ---------- */
  function grp(k) { return groups.filter(function (g) { return g.key === k; })[0]; }

  function recompute() {
    draw.clearLayers(); lastRes = null;
    var box = $('result');
    if (!state.files.length) { box.classList.add('hidden'); return; }
    var GA = grp(state.selA), GB = grp(state.selB);
    box.classList.remove('hidden');
    if (!GA || !GB || state.selA === state.selB) {
      box.className = 'card res-no';
      box.innerHTML = '<div class="big">Cần 2 CGI khác nhau</div>Hãy thêm file đo của CGI thứ hai, hoặc chọn CGI A và CGI B khác nhau.';
      if (GA) drawSingle(GA);
      return;
    }
    if (state.mode === 'circle') {
      var rc = GS.circleCompute(GA, GB, { accMax: state.acc, centerMode: state.cMode,
        cA: state.centers[state.selA] || null, cB: state.centers[state.selB] || null, rA: state.rA, rB: state.rB });
      rc.GA = GA; rc.GB = GB; lastRes = rc;
      syncRSliders(rc); drawCircle(); renderCircle();
      return;
    }
    var r = GS.compute(GA, GB, state.R, state.acc);
    r.GA = GA; r.GB = GB;
    lastRes = r;
    drawResult();
    renderResult();
  }

  function redraw() { if (lastRes && lastRes.mode === 'circle') drawCircle(); else drawResult(); }

  function syncRSliders(r) {
    if (r.error) return;
    [['rA', r.cA.r, r.autoA.r], ['rB', r.cB.r, r.autoB.r]].forEach(function (x) {
      var el = $(x[0]), v = Math.round(x[1]);
      if (v > +el.max) el.max = Math.ceil(v / 1000) * 1000;
      el.value = v; $(x[0] + 'Val').textContent = v;
      $(x[0] + 'Auto').textContent = '(tự động ' + Math.round(x[2]) + ' m)';
    });
  }

  /* ---------- Chế độ hai vòng tròn ---------- */
  function centerMarker(c, key, tag) {
    var m = L.marker([c.lat, c.lon], { draggable: true, zIndexOffset: 1000,
      icon: L.divIcon({ className: '', html: '<div class="ctr ' + tag.toLowerCase() + '">✥ Tâm ' + tag + '</div>', iconSize: null, iconAnchor: [30, 12] }) });
    m.on('dragend', function () {
      var p = m.getLatLng(); state.centers[key] = { lat: p.lat, lon: p.lng };
      recompute(); saveState(); toast('Đã dời tâm ' + tag);
    });
    return m;
  }

  function drawCircle() {
    draw.clearLayers();
    var r = lastRes; if (!r || r.error) return;
    L.circle([r.cA.lat, r.cA.lon], { radius: r.cA.r, color: '#2563eb', weight: 2, fillColor: '#3b82f6', fillOpacity: .13, interactive: false }).addTo(draw);
    L.circle([r.cB.lat, r.cB.lon], { radius: r.cB.r, color: '#dc2626', weight: 2, fillColor: '#ef4444', fillOpacity: .13, interactive: false }).addTo(draw);
    if (r.lens) L.geoJSON(r.lens, { style: { color: '#7e22ce', weight: 2, fillColor: '#a855f7', fillOpacity: .4 } })
      .bindPopup('<b>Vùng giao</b><br>Diện tích: ' + fmtA(r.area)).addTo(draw);
    L.polyline([[r.cA.lat, r.cA.lon], [r.cB.lat, r.cB.lon]], { color: '#334155', weight: 1.5, dashArray: '6 6', interactive: false }).addTo(draw);
    drawTrack(r.segsA, '#2563eb', 'A');
    drawTrack(r.segsB, '#dc2626', 'B');
    if (r.state === 'cross') {
      L.polyline([[r.p1.lat, r.p1.lon], [r.p2.lat, r.p2.lon]], { color: '#facc15', weight: 7, opacity: .95 })
        .bindPopup('<b>Dây cung giao</b><br>Dài ' + fmtM(r.chord)).addTo(draw);
      L.polyline([[r.lensA.lat, r.lensA.lon], [r.lensB.lat, r.lensB.lon]], { color: '#7e22ce', weight: 4, dashArray: '2 6' }).addTo(draw);
      [[r.p1, 'Giao 1'], [r.p2, 'Giao 2']].forEach(function (x) {
        L.circleMarker([x[0].lat, x[0].lon], { radius: 7, color: '#a16207', weight: 2, fillColor: '#facc15', fillOpacity: 1 })
          .bindPopup('<b>' + x[1] + '</b><br>' + ll(x[0].lat, x[0].lon)).addTo(draw);
        label(x[0].lat, x[0].lon, x[1]).addTo(draw);
      });
      L.circleMarker([r.mid.lat, r.mid.lon], { radius: 6, color: '#7e22ce', weight: 2, fillColor: '#fff', fillOpacity: 1 })
        .bindPopup('<b>Tâm vùng giao</b><br>' + ll(r.mid.lat, r.mid.lon)).addTo(draw);
    } else if (r.state === 'apart') {
      L.polyline([[r.edgeA.lat, r.edgeA.lon], [r.edgeB.lat, r.edgeB.lon]], { color: '#0f172a', weight: 3, dashArray: '8 6' }).addTo(draw);
      L.circleMarker([r.mid.lat, r.mid.lon], { radius: 6, color: '#0f172a', weight: 2, fillColor: '#fff', fillOpacity: 1 }).addTo(draw);
      label(r.mid.lat, r.mid.lon, 'Hở ' + fmtM(r.gap)).addTo(draw);
    }
    centerMarker(r.cA, state.selA, 'A').addTo(draw);
    centerMarker(r.cB, state.selB, 'B').addTo(draw);
    if (!fitted) { fitAll(); fitted = true; }
  }

  function renderCircle() {
    var r = lastRes, box = $('result'), h = '';
    if (r.error) { box.className = 'card res-no'; box.innerHTML = esc(r.error); return; }
    var A = shortCgi(r.GA.key), B = shortCgi(r.GB.key);
    if (r.state === 'cross') {
      box.className = 'card res-ok';
      h += '<div class="big">✔ Hai vòng tròn giao nhau</div>';
      h += '<div class="kv"><span><span class="dot o"></span>Dây cung giao (Giao 1 ↔ Giao 2)</span><span>' + fmtM(r.chord) + '</span></div>';
      h += '<div class="kv"><span>Bề dày vùng giao (trên đường nối tâm)</span><span>' + fmtM(r.depth) + '</span></div>';
      h += '<div class="kv"><span><span class="dot x"></span>Diện tích vùng giao</span><span>' + fmtA(r.area) + '</span></div>';
      h += '<div class="kv"><span>Chồng lấn so với vòng nhỏ</span><span>' + Math.round(r.depth / Math.min(r.cA.r, r.cB.r) * 100) + '%</span></div>';
      h += '<div class="sub">Điểm Giao 1</div>' + coordRow(r.p1.lat, r.p1.lon);
      h += '<div class="sub">Điểm Giao 2</div>' + coordRow(r.p2.lat, r.p2.lon);
      h += '<div class="sub">Tâm vùng giao (giữa dây cung)</div>' + coordRow(r.mid.lat, r.mid.lon);
      h += '<div class="kv" style="margin-top:6px"><span>Điểm đo A nằm trong vùng giao</span><span>' + r.inLensA.length + ' điểm' + (r.inLensA.length ? ' • ' + fmtS(r.sigA) : '') + '</span></div>';
      h += '<div class="kv"><span>Điểm đo B nằm trong vùng giao</span><span>' + r.inLensB.length + ' điểm' + (r.inLensB.length ? ' • ' + fmtS(r.sigB) : '') + '</span></div>';
      h += '<div class="note">Đoạn giao là dây cung vàng nối 2 điểm Giao 1 – Giao 2. Vùng tím hình thấu kính là nơi cả 2 CGI cùng phủ; máy dùng cả 2 CGI nhiều khả năng ở trong vùng này, gần dây cung nhất.</div>';
    } else if (r.state === 'inside') {
      box.className = 'card res-ok';
      h += '<div class="big">✔ Vòng ' + r.inner + ' nằm trọn trong vòng ' + (r.inner === 'A' ? 'B' : 'A') + '</div>';
      h += '<div class="kv"><span>Vùng giao = cả vòng ' + r.inner + '</span><span>' + fmtA(r.area) + '</span></div>';
      h += '<div class="sub">Tâm vòng ' + r.inner + '</div>' + coordRow(r.mid.lat, r.mid.lon);
      h += '<div class="note">Không có dây cung vì 2 đường tròn không cắt nhau. Giảm bán kính vòng lớn để thấy đoạn giao.</div>';
    } else {
      box.className = 'card res-no';
      h += '<div class="big">✖ Hai vòng tròn chưa giao nhau</div>';
      h += '<div class="kv"><span>Khoảng hở giữa 2 vòng</span><span>' + fmtM(r.gap) + '</span></div>';
      h += '<div class="kv"><span>Tổng bán kính cần để chạm nhau</span><span>' + fmtM(r.d) + '</span></div>';
      h += '<div class="sub">Điểm giữa khoảng hở</div>' + coordRow(r.mid.lat, r.mid.lon);
      h += '<div class="note">Bấm <b>Nới vừa giao (+10%)</b> để phóng to 2 vòng theo tỉ lệ cho tới khi cắt nhau, hoặc kéo thanh bán kính.</div>';
    }
    h += '<div class="sub">Chi tiết 2 vòng tròn</div>';
    h += '<div class="kv"><span>Khoảng cách 2 tâm</span><span>' + fmtM(r.d) + '</span></div>';
    h += '<div class="kv"><span><span class="dot a"></span>A: ' + esc(A) + '</span><span>R = ' + fmtM(r.cA.r) + (r.cA.moved ? ' • tâm đã dời' : '') + '</span></div>';
    h += '<div class="coord"><span style="flex:1">Tâm A: ' + ll(r.cA.lat, r.cA.lon) + '</span></div>';
    h += '<div class="kv"><span>Điểm • sóng TB / mạnh nhất A</span><span>' + r.A.length + ' • ' + fmtS(r.allSigA) + ' / ' + fmtS(r.maxSigA) + '</span></div>';
    h += '<div class="kv"><span><span class="dot b"></span>B: ' + esc(B) + '</span><span>R = ' + fmtM(r.cB.r) + (r.cB.moved ? ' • tâm đã dời' : '') + '</span></div>';
    h += '<div class="coord"><span style="flex:1">Tâm B: ' + ll(r.cB.lat, r.cB.lon) + '</span></div>';
    h += '<div class="kv"><span>Điểm • sóng TB / mạnh nhất B</span><span>' + r.B.length + ' • ' + fmtS(r.allSigB) + ' / ' + fmtS(r.maxSigB) + '</span></div>';
    if (r.outA || r.outB) h += '<div class="note">Có ' + r.outA + ' điểm A và ' + r.outB + ' điểm B nằm ngoài vòng tròn của chính nó (do đã chỉnh bán kính/tâm).</div>';
    if (r.droppedA || r.droppedB) h += '<div class="note">Đã bỏ ' + r.droppedA + ' điểm A và ' + r.droppedB + ' điểm B có sai số GPS &gt; ' + r.accMax + ' m.</div>';
    box.innerHTML = h;
    bindCoordButtons(box);
  }

  function bindCoordButtons(box) {
    box.querySelectorAll('[data-copy]').forEach(function (b) { b.onclick = function () { copyText(b.dataset.copy); }; });
    box.querySelectorAll('[data-go]').forEach(function (b) {
      b.onclick = function () {
        var c = b.dataset.go.split(',');
        map.setView([+c[0], +c[1]], Math.max(map.getZoom(), 17));
        if (AND && AND.openGeo) AND.openGeo(c[0], c[1]);
      };
    });
  }

  function drawSingle(G) {
    var segs = GS.segments(G.points);
    segs.forEach(function (s) { L.polyline(s.map(function (p) { return [p.lat, p.lon]; }), { color: '#2563eb', weight: 4 }).addTo(draw); });
    if (!fitted && draw.getLayers().length) { fitAll(); fitted = true; }
  }

  function popupHtml(p, tag) {
    return '<b>' + tag + '</b> ' + esc(shortCgi(p.cgi)) + '<br>' + esc(p.timeStr) + '<br>' + ll(p.lat, p.lon) +
      '<br>Sóng: <b>' + fmtS(p.sig) + '</b>' + (isFinite(p.q) ? ' • RSRQ ' + p.q : '') + (isFinite(p.sinr) ? ' • SINR ' + p.sinr : '') +
      (p.serv ? '<br>Phục vụ: ' + esc(p.serv) : '') + (p.pci ? '<br>PCI ' + esc(p.pci) + ' • ARFCN ' + esc(p.arfcn) : '') +
      (isFinite(p.acc) ? '<br>Sai số GPS: ' + p.acc + ' m' : '') + '<br><small>' + esc(p.file) + '</small>';
  }

  function drawTrack(segs, color, tag) {
    segs.forEach(function (s) {
      if (s.length > 1) L.polyline(s.map(function (p) { return [p.lat, p.lon]; }), { color: color, weight: 4, opacity: .9 }).addTo(draw);
      s.forEach(function (p) {
        L.circleMarker([p.lat, p.lon], {
          radius: state.sig ? 5 : 3.5, color: state.sig ? '#fff' : color, weight: state.sig ? 1 : 1,
          fillColor: state.sig ? sigColor(p.sig) : color, fillOpacity: 1
        }).bindPopup(popupHtml(p, tag)).addTo(draw);
      });
    });
  }

  function label(lat, lon, text) {
    return L.marker([lat, lon], { icon: L.divIcon({ className: '', html: '<div class="lbl">' + esc(text) + '</div>', iconSize: null, iconAnchor: [-8, 10] }), interactive: false });
  }

  function drawResult() {
    draw.clearLayers();
    var r = lastRes;
    if (!r) return;
    if (r.error) return;
    if (state.buf) {
      if (r.bufA) L.geoJSON(r.bufA, { style: { color: '#2563eb', weight: 1, fillColor: '#3b82f6', fillOpacity: .12, dashArray: '4 4' }, interactive: false }).addTo(draw);
      if (r.bufB) L.geoJSON(r.bufB, { style: { color: '#dc2626', weight: 1, fillColor: '#ef4444', fillOpacity: .12, dashArray: '4 4' }, interactive: false }).addTo(draw);
    }
    r.zones.forEach(function (z, i) {
      L.geoJSON(z.poly, { style: { color: '#7e22ce', weight: 2, fillColor: '#a855f7', fillOpacity: .35 } })
        .bindPopup('<b>Vùng giao ' + (i + 1) + '</b><br>Diện tích: ' + fmtA(z.area) + '<br>Tâm: ' + ll(z.lat, z.lon)).addTo(draw);
    });
    drawTrack(r.segsA, '#2563eb', 'A');
    drawTrack(r.segsB, '#dc2626', 'B');
    r.runsA.concat(r.runsB).forEach(function (run) {
      if (run.length > 1) L.polyline(run.map(function (p) { return [p.lat, p.lon]; }), { color: '#facc15', weight: 9, opacity: .75 }).addTo(draw);
      else L.circleMarker([run[0].lat, run[0].lon], { radius: 8, color: '#a16207', weight: 2, fillColor: '#facc15', fillOpacity: .8 }).addTo(draw);
    });
    r.zones.forEach(function (z, i) {
      L.marker([z.lat, z.lon]).bindPopup('<b>Tâm vùng giao ' + (i + 1) + '</b><br>' + ll(z.lat, z.lon)).addTo(draw);
      label(z.lat, z.lon, 'Vùng giao ' + (i + 1)).addTo(draw);
    });
    if (!r.hasInter && r.closest && r.closest.a) {
      var a = r.closest.a, b = r.closest.b;
      L.polyline([[a.lat, a.lon], [b.lat, b.lon]], { color: '#0f172a', weight: 2, dashArray: '8 6' }).addTo(draw);
      L.circleMarker([r.mid.lat, r.mid.lon], { radius: 7, color: '#0f172a', weight: 2, fillColor: '#fff', fillOpacity: 1 })
        .bindPopup('<b>Điểm giữa 2 vùng</b><br>' + ll(r.mid.lat, r.mid.lon) + '<br>Cách mỗi bên ' + fmtM(r.closest.d / 2)).addTo(draw);
      label(r.mid.lat, r.mid.lon, 'Cách ' + fmtM(r.closest.d)).addTo(draw);
    }
    var sA = r.segsA[0][0], sB = r.segsB[0][0];
    label(sA.lat, sA.lon, 'A').addTo(draw); label(sB.lat, sB.lon, 'B').addTo(draw);
    if (!fitted && draw.getLayers().length) { fitAll(); fitted = true; }
  }

  function fitAll() {
    try {
      var sheet = $('sheet'), mh = $('map').offsetHeight || 600;
      var bottom = sheet.classList.contains('full') ? 20 : Math.min((sheet.offsetHeight || 0) + 20, mh * 0.6);
      map.fitBounds(draw.getBounds(), { paddingTopLeft: [30, 60], paddingBottomRight: [30, bottom], maxZoom: 18 });
    } catch (e) { /* trống */ }
  }

  function coordRow(lat, lon) {
    var t = lat.toFixed(6) + ',' + lon.toFixed(6);
    return '<div class="coord"><code>' + t + '</code><button data-copy="' + t + '">Chép</button><button data-go="' + t + '">Mở</button></div>';
  }

  function renderResult() {
    var r = lastRes, box = $('result'), h = '';
    if (r.error) { box.className = 'card res-no'; box.innerHTML = esc(r.error); return; }
    var A = shortCgi(r.GA.key), B = shortCgi(r.GB.key);
    if (r.hasInter) {
      box.className = 'card res-ok';
      h += '<div class="big">✔ Có vùng giao nhau giữa 2 CGI</div>';
      h += '<div class="kv"><span><span class="dot x"></span>Diện tích vùng giao</span><span>' + fmtA(r.area) + '</span></div>';
      h += '<div class="kv"><span>Số vùng giao</span><span>' + r.zones.length + '</span></div>';
      h += '<div class="kv"><span><span class="dot o"></span>Đoạn A nằm trong vùng B</span><span>' + fmtM(r.ovLenA) + ' (' + r.ovA.length + ' điểm)</span></div>';
      h += '<div class="kv"><span><span class="dot o"></span>Đoạn B nằm trong vùng A</span><span>' + fmtM(r.ovLenB) + ' (' + r.ovB.length + ' điểm)</span></div>';
      if (r.ovA.length || r.ovB.length) {
        h += '<div class="kv"><span>Sóng TB trong đoạn trùng A / B</span><span>' + fmtS(r.sigA) + ' / ' + fmtS(r.sigB) + '</span></div>';
      }
      r.zones.slice(0, 5).forEach(function (z, i) {
        h += '<div class="sub">Tâm vùng giao ' + (i + 1) + ' — ' + fmtA(z.area) + '</div>' + coordRow(z.lat, z.lon);
      });
      if (r.zones.length > 5) h += '<div class="note">… còn ' + (r.zones.length - 5) + ' vùng nhỏ, xem trên bản đồ / KML.</div>';
      h += '<div class="note">Vùng giao là nơi cả 2 CGI cùng phủ sóng (theo bán kính ' + r.R + ' m quanh đường đo). Vị trí máy dùng cả 2 CGI nhiều khả năng nằm trong vùng tím.</div>';
    } else {
      box.className = 'card res-no';
      h += '<div class="big">✖ Chưa có vùng giao với bán kính ' + r.R + ' m</div>';
      h += '<div class="kv"><span>Khoảng cách gần nhất giữa 2 đường đo</span><span>' + fmtM(r.closest.d) + '</span></div>';
      h += '<div class="kv"><span>Bán kính tối thiểu để 2 vùng chạm nhau</span><span>' + fmtM(r.minR) + '</span></div>';
      h += '<div class="sub">Điểm giữa 2 vùng (ước tính vùng giáp ranh)</div>' + coordRow(r.mid.lat, r.mid.lon);
      h += '<div class="coord"><span style="flex:1">Điểm gần nhất A: ' + esc(r.closest.a.timeStr) + '</span></div>';
      h += '<div class="coord"><span style="flex:1">Điểm gần nhất B: ' + esc(r.closest.b.timeStr) + '</span></div>';
      var need = Math.min(2000, Math.ceil((r.minR + 10) / 5) * 5);
      h += '<div style="margin-top:8px"><button class="mini" id="btnTouch">Đặt bán kính ' + fmtM(need) + ' để thử giao</button></div>';
      h += '<div class="note">Hai CGI chưa có điểm đo chung. Đo thêm ở khu vực giữa 2 vùng để tìm đoạn chuyển giao thực tế.</div>';
    }
    h += '<div class="sub">Chi tiết</div>';
    h += '<div class="kv"><span><span class="dot a"></span>A: ' + esc(A) + '</span><span>' + r.A.length + ' điểm • ' + fmtM(r.lenA) + '</span></div>';
    h += '<div class="kv"><span>Sóng TB / mạnh nhất A</span><span>' + fmtS(r.allSigA) + ' / ' + fmtS(r.maxSigA) + '</span></div>';
    h += '<div class="kv"><span><span class="dot b"></span>B: ' + esc(B) + '</span><span>' + r.B.length + ' điểm • ' + fmtM(r.lenB) + '</span></div>';
    h += '<div class="kv"><span>Sóng TB / mạnh nhất B</span><span>' + fmtS(r.allSigB) + ' / ' + fmtS(r.maxSigB) + '</span></div>';
    if (r.droppedA || r.droppedB) h += '<div class="note">Đã bỏ ' + r.droppedA + ' điểm A và ' + r.droppedB + ' điểm B có sai số GPS &gt; ' + r.accMax + ' m.</div>';
    var servA = Object.keys(r.GA.serv), servB = Object.keys(r.GB.serv);
    if (servA.length || servB.length) h += '<div class="note">CGI phục vụ A: ' + esc(servA.join(', ')) + '<br>CGI phục vụ B: ' + esc(servB.join(', ')) + '</div>';
    var ev = [];
    state.files.forEach(function (f) {
      if (r.GA.files[f.name] || r.GB.files[f.name]) ev = ev.concat(f.events);
    });
    if (ev.length) {
      h += '<details style="margin-top:8px"><summary><b>Sự kiện vào/ra vùng (' + ev.length + ')</b></summary>' +
        ev.map(function (e) { return '<div class="note">' + esc(e.time) + ' — ' + esc(e.text) + '</div>'; }).join('') + '</details>';
    }
    box.innerHTML = h;
    box.querySelectorAll('[data-copy]').forEach(function (b) {
      b.onclick = function () { copyText(b.dataset.copy); };
    });
    box.querySelectorAll('[data-go]').forEach(function (b) {
      b.onclick = function () {
        var c = b.dataset.go.split(',');
        map.setView([+c[0], +c[1]], Math.max(map.getZoom(), 17));
        if (AND && AND.openGeo) AND.openGeo(c[0], c[1]);
      };
    });
    var bt = $('btnTouch');
    if (bt) bt.onclick = function () {
      state.R = Math.min(2000, Math.ceil((r.minR + 10) / 5) * 5);
      $('rng').value = state.R; $('rVal').textContent = state.R;
      recompute(); saveState();
    };
  }

  function copyText(t) {
    if (AND && AND.copy) { AND.copy(t); toast('Đã chép ' + t); return; }
    if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { toast('Đã chép ' + t); });
  }

  /* ---------- Xuất file ---------- */
  function stamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
  }
  function xmlEsc(s) { return String(s).replace(/[<>&"]/g, function (c) { return { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]; }); }
  function kmlCoords(arr) { return arr.map(function (p) { return p.lon.toFixed(7) + ',' + p.lat.toFixed(7) + ',0'; }).join(' '); }
  function ringCoords(ring) { return ring.map(function (c) { return c[0].toFixed(7) + ',' + c[1].toFixed(7) + ',0'; }).join(' '); }
  function polyKml(poly, name, style) {
    var rings = poly.geometry.coordinates;
    return '<Placemark><name>' + xmlEsc(name) + '</name><styleUrl>#' + style + '</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>' +
      ringCoords(rings[0]) + '</coordinates></LinearRing></outerBoundaryIs>' +
      rings.slice(1).map(function (r) { return '<innerBoundaryIs><LinearRing><coordinates>' + ringCoords(r) + '</coordinates></LinearRing></innerBoundaryIs>'; }).join('') +
      '</Polygon></Placemark>';
  }
  function geoPolys(f) {
    if (!f) return [];
    if (f.geometry.type === 'Polygon') return [f];
    return f.geometry.coordinates.map(function (c) { return { geometry: { coordinates: c } }; });
  }

  function buildKml(r) {
    var A = shortCgi(r.GA.key), B = shortCgi(r.GB.key), k = [];
    k.push('<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Ghép sóng ' + xmlEsc(A + ' + ' + B) + '</name>');
    k.push('<Style id="a"><LineStyle><color>ffeb6325</color><width>4</width></LineStyle><PolyStyle><color>333b82f6</color></PolyStyle></Style>');
    k.push('<Style id="b"><LineStyle><color>ff2626dc</color><width>4</width></LineStyle><PolyStyle><color>334444ef</color></PolyStyle></Style>');
    k.push('<Style id="o"><LineStyle><color>c015ccfa</color><width>9</width></LineStyle></Style>');
    k.push('<Style id="x"><LineStyle><color>ffce227e</color><width>2</width></LineStyle><PolyStyle><color>80f755a8</color></PolyStyle></Style>');
    k.push('<Folder><name>A: ' + xmlEsc(r.GA.key) + '</name>');
    r.segsA.forEach(function (s, i) { if (s.length > 1) k.push('<Placemark><name>A đoạn ' + (i + 1) + '</name><styleUrl>#a</styleUrl><LineString><tessellate>1</tessellate><coordinates>' + kmlCoords(s) + '</coordinates></LineString></Placemark>'); });
    geoPolys(r.bufA).forEach(function (p, i) { k.push(polyKml(p, 'Vùng phủ A ' + (i + 1), 'a')); });
    k.push('</Folder><Folder><name>B: ' + xmlEsc(r.GB.key) + '</name>');
    r.segsB.forEach(function (s, i) { if (s.length > 1) k.push('<Placemark><name>B đoạn ' + (i + 1) + '</name><styleUrl>#b</styleUrl><LineString><tessellate>1</tessellate><coordinates>' + kmlCoords(s) + '</coordinates></LineString></Placemark>'); });
    geoPolys(r.bufB).forEach(function (p, i) { k.push(polyKml(p, 'Vùng phủ B ' + (i + 1), 'b')); });
    k.push('</Folder><Folder><name>Kết quả giao (R=' + r.R + ' m)</name>');
    r.zones.forEach(function (z, i) {
      k.push(polyKml(z.poly, 'Vùng giao ' + (i + 1) + ' — ' + fmtA(z.area), 'x'));
      k.push('<Placemark><name>Tâm vùng giao ' + (i + 1) + '</name><Point><coordinates>' + z.lon.toFixed(7) + ',' + z.lat.toFixed(7) + ',0</coordinates></Point></Placemark>');
    });
    r.runsA.concat(r.runsB).forEach(function (s, i) { if (s.length > 1) k.push('<Placemark><name>Đoạn trùng ' + (i + 1) + '</name><styleUrl>#o</styleUrl><LineString><coordinates>' + kmlCoords(s) + '</coordinates></LineString></Placemark>'); });
    if (!r.hasInter && r.mid) {
      k.push('<Placemark><name>Khoảng cách gần nhất ' + fmtM(r.closest.d) + '</name><LineString><coordinates>' + kmlCoords([r.closest.a, r.closest.b]) + '</coordinates></LineString></Placemark>');
      k.push('<Placemark><name>Điểm giữa 2 vùng</name><Point><coordinates>' + r.mid.lon.toFixed(7) + ',' + r.mid.lat.toFixed(7) + ',0</coordinates></Point></Placemark>');
    }
    k.push('</Folder></Document></kml>');
    return k.join('\n');
  }

  function csvCell(v) { v = (v == null || (typeof v === 'number' && !isFinite(v))) ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function buildCsv(r) {
    var L1 = [];
    L1.push(['KET QUA GHEP SONG CGI'].join(','));
    L1.push(['CGI A', r.GA.key].map(csvCell).join(','));
    L1.push(['CGI B', r.GB.key].map(csvCell).join(','));
    L1.push(['Ban kinh phu (m)', r.R].join(','));
    L1.push(['Loc sai so GPS (m)', r.accMax].join(','));
    L1.push(['Co vung giao', r.hasInter ? 'CO' : 'KHONG'].join(','));
    if (r.hasInter) {
      L1.push(['Dien tich vung giao (m2)', Math.round(r.area)].join(','));
      L1.push(['Doan A trong vung B (m)', Math.round(r.ovLenA)].join(','));
      L1.push(['Doan B trong vung A (m)', Math.round(r.ovLenB)].join(','));
      r.zones.forEach(function (z, i) { L1.push(['Tam vung giao ' + (i + 1), z.lat.toFixed(6), z.lon.toFixed(6), Math.round(z.area) + ' m2'].join(',')); });
    } else {
      L1.push(['Khoang cach gan nhat (m)', Math.round(r.closest.d)].join(','));
      L1.push(['Ban kinh toi thieu de cham (m)', Math.round(r.minR)].join(','));
      L1.push(['Diem giua 2 vung', r.mid.lat.toFixed(6), r.mid.lon.toFixed(6)].join(','));
    }
    L1.push('');
    L1.push('Phia,CGI do,Thoi gian,Vi do,Kinh do,Sai so (m),Cong nghe,CGI phuc vu,PCI/PSC,ARFCN,Song (dBm),RSRQ/EcNo,SINR,Trong vung ben kia');
    function rows(side, pts, set) {
      pts.forEach(function (p) {
        L1.push([side, p.cgi, p.timeStr, p.lat.toFixed(6), p.lon.toFixed(6), p.acc, p.tech, p.serv, p.pci, p.arfcn, p.sig, p.q, p.sinr, set.has(p) ? 'CO' : ''].map(csvCell).join(','));
      });
    }
    rows('A', r.A, new Set(r.ovA)); rows('B', r.B, new Set(r.ovB));
    return '﻿' + L1.join('\r\n');
  }

  function ptKml(p, name) { return '<Placemark><name>' + xmlEsc(name) + '</name><Point><coordinates>' + p.lon.toFixed(7) + ',' + p.lat.toFixed(7) + ',0</coordinates></Point></Placemark>'; }
  function buildCircleKml(r) {
    var A = shortCgi(r.GA.key), B = shortCgi(r.GB.key), k = [];
    k.push('<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Ghép sóng (2 vòng tròn) ' + xmlEsc(A + ' + ' + B) + '</name>');
    k.push('<Style id="a"><LineStyle><color>ffeb6325</color><width>3</width></LineStyle><PolyStyle><color>333b82f6</color></PolyStyle></Style>');
    k.push('<Style id="b"><LineStyle><color>ff2626dc</color><width>3</width></LineStyle><PolyStyle><color>334444ef</color></PolyStyle></Style>');
    k.push('<Style id="o"><LineStyle><color>ff15ccfa</color><width>7</width></LineStyle></Style>');
    k.push('<Style id="x"><LineStyle><color>ffce227e</color><width>2</width></LineStyle><PolyStyle><color>80f755a8</color></PolyStyle></Style>');
    [['A', r.cA, r.segsA, 'a', r.GA.key], ['B', r.cB, r.segsB, 'b', r.GB.key]].forEach(function (x) {
      k.push('<Folder><name>' + x[0] + ': ' + xmlEsc(x[4]) + '</name>');
      k.push(polyKml(turf.circle([x[1].lon, x[1].lat], x[1].r, { units: 'meters', steps: 128 }), 'Vòng ' + x[0] + ' R=' + Math.round(x[1].r) + ' m', x[3]));
      k.push(ptKml(x[1], 'Tâm ' + x[0]));
      x[2].forEach(function (s, i) { if (s.length > 1) k.push('<Placemark><name>' + x[0] + ' đoạn ' + (i + 1) + '</name><styleUrl>#' + x[3] + '</styleUrl><LineString><tessellate>1</tessellate><coordinates>' + kmlCoords(s) + '</coordinates></LineString></Placemark>'); });
      k.push('</Folder>');
    });
    k.push('<Folder><name>Kết quả giao</name>');
    geoPolys(r.lens).forEach(function (p, i) { k.push(polyKml(p, 'Vùng giao — ' + fmtA(r.area), 'x')); });
    if (r.state === 'cross') {
      k.push('<Placemark><name>Dây cung giao ' + fmtM(r.chord) + '</name><styleUrl>#o</styleUrl><LineString><coordinates>' + kmlCoords([r.p1, r.p2]) + '</coordinates></LineString></Placemark>');
      k.push(ptKml(r.p1, 'Giao 1')); k.push(ptKml(r.p2, 'Giao 2')); k.push(ptKml(r.mid, 'Tâm vùng giao'));
    } else if (r.state === 'apart') {
      k.push('<Placemark><name>Khoảng hở ' + fmtM(r.gap) + '</name><LineString><coordinates>' + kmlCoords([r.edgeA, r.edgeB]) + '</coordinates></LineString></Placemark>');
    } else k.push(ptKml(r.mid, 'Tâm vòng ' + r.inner));
    k.push('</Folder></Document></kml>');
    return k.join('\n');
  }
  function buildCircleCsv(r) {
    var o = ['KET QUA GHEP SONG CGI - HAI VONG TRON'];
    function row(a) { o.push(a.map(csvCell).join(',')); }
    row(['CGI A', r.GA.key, 'Tam', r.cA.lat.toFixed(6), r.cA.lon.toFixed(6), 'Ban kinh (m)', Math.round(r.cA.r)]);
    row(['CGI B', r.GB.key, 'Tam', r.cB.lat.toFixed(6), r.cB.lon.toFixed(6), 'Ban kinh (m)', Math.round(r.cB.r)]);
    row(['Khoang cach 2 tam (m)', Math.round(r.d)]);
    row(['Ket qua', r.state === 'cross' ? 'CAT NHAU' : r.state === 'inside' ? 'VONG ' + r.inner + ' NAM TRONG' : 'CHUA GIAO']);
    if (r.state === 'cross') {
      row(['Day cung giao (m)', Math.round(r.chord)]);
      row(['Be day vung giao (m)', Math.round(r.depth)]);
      row(['Dien tich vung giao (m2)', Math.round(r.area)]);
      row(['Giao 1', r.p1.lat.toFixed(6), r.p1.lon.toFixed(6)]);
      row(['Giao 2', r.p2.lat.toFixed(6), r.p2.lon.toFixed(6)]);
      row(['Tam vung giao', r.mid.lat.toFixed(6), r.mid.lon.toFixed(6)]);
    } else if (r.state === 'apart') {
      row(['Khoang ho (m)', Math.round(r.gap)]);
      row(['Diem giua khoang ho', r.mid.lat.toFixed(6), r.mid.lon.toFixed(6)]);
    } else row(['Dien tich vung giao (m2)', Math.round(r.area)]);
    o.push('');
    o.push('Phia,CGI do,Thoi gian,Vi do,Kinh do,Sai so (m),Cong nghe,CGI phuc vu,PCI/PSC,ARFCN,Song (dBm),RSRQ/EcNo,SINR,Trong vung giao');
    function pts(side, arr, set) { arr.forEach(function (p) { row([side, p.cgi, p.timeStr, p.lat.toFixed(6), p.lon.toFixed(6), p.acc, p.tech, p.serv, p.pci, p.arfcn, p.sig, p.q, p.sinr, set.has(p) ? 'CO' : '']); }); }
    pts('A', r.A, new Set(r.inLensA)); pts('B', r.B, new Set(r.inLensB));
    return '\uFEFF' + o.join('\r\n');
  }

  function exportFile(kind) {
    if (!lastRes || lastRes.error) { toast('Chưa có kết quả để xuất'); return; }
    var name, mime, content;
    var circ = lastRes.mode === 'circle';
    if (kind === 'kml') { name = 'GhepSong_' + stamp() + '.kml'; mime = 'application/vnd.google-earth.kml+xml'; content = circ ? buildCircleKml(lastRes) : buildKml(lastRes); }
    else { name = 'GhepSong_' + stamp() + '.csv'; mime = 'text/csv'; content = circ ? buildCircleCsv(lastRes) : buildCsv(lastRes); }
    if (AND && AND.saveFile) { AND.saveFile(name, mime, content); return; }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: mime })); a.download = name; a.click();
  }

  /* ---------- Menu & khung dưới ---------- */
  $('btnMenu').onclick = function (e) { e.stopPropagation(); $('menu').classList.toggle('hidden'); };
  document.addEventListener('click', function () { $('menu').classList.add('hidden'); });
  $('menu').querySelectorAll('button').forEach(function (b) {
    b.onclick = function () {
      $('menu').classList.add('hidden');
      var a = b.dataset.act;
      if (a === 'kml' || a === 'csv') exportFile(a);
      else if (a === 'fit') fitAll();
      else if (a === 'clear') {
        if (!state.files.length) return;
        if (confirm('Xóa hết các file đã thêm?')) { state.files = []; afterFilesChanged(); }
      }
    };
  });
  var sizes = ['min', 'half', 'full'];
  $('grip').onclick = function () {
    var s = $('sheet'), i = sizes.findIndex(function (c) { return s.classList.contains(c); });
    s.classList.remove(sizes[i]); s.classList.add(sizes[(i + 1) % 3]);
    setTimeout(function () { map.invalidateSize(); }, 250);
  };

  window.GSToast = toast;
  loadState();
  afterFilesChanged();
  if (AND && AND.ready) AND.ready();
})();
