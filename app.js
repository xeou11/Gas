/* =====================================================================
   app.js — Logika Utama Pangkalan Gas LPG 3 Kg
   Aturan inti: 1 tabung / 1 minggu / 1 KK (berlaku lintas seluruh NIK anggota)
   ===================================================================== */
(function () {
  'use strict';

  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  let state = window.LPGStorage.load();
  let currentView = 'dashboard';
  let kkFilter = 'all';
  let selectedBuyer = null; // { kk, member }
  let activeReceiptTx = null;
  let pendingConfirmFn = null;
  let pendingRestoreState = null;
  let countdownInterval = null;

  const VIEW_TITLES = {
    dashboard: 'Dashboard',
    kasir: 'Transaksi Kasir',
    kk: 'Data KK & NIK',
    riwayat: 'Riwayat & Laporan',
    pengaturan: 'Stok & Pengaturan'
  };

  /* -------------------- Utility Helpers -------------------- */

  function $(id) {
    return document.getElementById(id);
  }

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function onlyDigits(str, maxLen) {
    const clean = String(str || '').replace(/\D+/g, '');
    return maxLen ? clean.slice(0, maxLen) : clean;
  }

  function formatRupiah(num) {
    const n = Number(num) || 0;
    return 'Rp' + Math.round(n).toLocaleString('id-ID');
  }

  function formatDateTime(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatFullDateTime(ms) {
    const d = new Date(ms);
    return d.toLocaleString('id-ID', {
      weekday: 'long',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatShortDate(d) {
    return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
  }

  function maskId(idStr) {
    const s = String(idStr || '');
    if (s.length < 10) return s;
    return s.slice(0, 6) + '******' + s.slice(-4);
  }

  function displayId(idStr, forReceipt) {
    if (forReceipt && state.settings.maskIdOnReceipt) return maskId(idStr);
    return String(idStr || '-');
  }

  function generateId(prefix) {
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function dateKeyLocal(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function getMondayStart(dateObj) {
    const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate(), 0, 0, 0, 0);
    const day = d.getDay(); // 0=Minggu, 1=Senin
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    return d;
  }

  function generateNota() {
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const prefix = 'LPG-' + yy + mm + dd + '-';
    let maxSeq = 0;
    state.transactions.forEach(function (tx) {
      if (tx.nota && tx.nota.startsWith(prefix)) {
        const num = parseInt(tx.nota.slice(prefix.length), 10);
        if (!isNaN(num) && num > maxSeq) maxSeq = num;
      }
    });
    return prefix + String(maxSeq + 1).padStart(4, '0');
  }

  function modeLabel() {
    return state.settings.quotaMode === 'monday_reset' ? 'Reset Senin 00:00' : 'Rolling 7 Hari';
  }

  function showToast(msg, type) {
    const wrap = $('toast-container');
    const el = document.createElement('div');
    el.className = 'toast ' + (type || 'ok');
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(function () { el.remove(); }, 260);
    }, 3200);
  }

  function persist() {
    const res = window.LPGStorage.save(state);
    if (!res.ok) {
      showToast('Gagal menyimpan data: ' + res.error, 'err');
      $('storage-error-banner').hidden = false;
    }
    return res.ok;
  }

  /* -------------------- Core Quota Rule (1 Gas / 1 Minggu / 1 KK) -------------------- */

  function getLatestSuccessTxForKK(noKK) {
    let latest = null;
    let latestMs = -1;
    for (let i = 0; i < state.transactions.length; i++) {
      const tx = state.transactions[i];
      if (tx.noKK === noKK && tx.status === 'sukses') {
        const tMs = new Date(tx.createdAt).getTime();
        if (!isNaN(tMs) && tMs > latestMs) {
          latestMs = tMs;
          latest = tx;
        }
      }
    }
    return latest;
  }

  function checkQuota(noKK, refDate) {
    const now = refDate ? refDate : new Date();
    const nowMs = now.getTime();
    const lastTx = getLatestSuccessTxForKK(noKK);

    if (!lastTx) {
      return { allowed: true, lastTx: null, nextEligibleMs: null, remainingMs: 0 };
    }

    const lastMs = new Date(lastTx.createdAt).getTime();
    if (state.settings.quotaMode === 'monday_reset') {
      const mondayStart = getMondayStart(now);
      const nextMonday = new Date(mondayStart.getFullYear(), mondayStart.getMonth(), mondayStart.getDate() + 7, 0, 0, 0, 0);
      if (lastMs >= mondayStart.getTime()) {
        return {
          allowed: false,
          lastTx: lastTx,
          nextEligibleMs: nextMonday.getTime(),
          remainingMs: Math.max(0, nextMonday.getTime() - nowMs)
        };
      }
      return { allowed: true, lastTx: lastTx, nextEligibleMs: null, remainingMs: 0 };
    }

    // Default: rolling7 (tepat 7 x 24 jam)
    const nextMs = lastMs + WEEK_MS;
    if (nowMs < nextMs) {
      return {
        allowed: false,
        lastTx: lastTx,
        nextEligibleMs: nextMs,
        remainingMs: nextMs - nowMs
      };
    }
    return { allowed: true, lastTx: lastTx, nextEligibleMs: null, remainingMs: 0 };
  }

  function formatCountdown(ms) {
    if (ms <= 0) return 'Sudah dapat membeli';
    const totalSec = Math.floor(ms / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const parts = [];
    if (days > 0) parts.push(days + ' hari');
    parts.push(String(hours).padStart(2, '0') + ' jam');
    parts.push(String(mins).padStart(2, '0') + ' mnt');
    parts.push(String(secs).padStart(2, '0') + ' dtk');
    return parts.join(' ');
  }

  function computeNextEligibleForNewPurchase(txIso) {
    const d = new Date(txIso);
    if (state.settings.quotaMode === 'monday_reset') {
      const m = getMondayStart(d);
      return new Date(m.getFullYear(), m.getMonth(), m.getDate() + 7, 0, 0, 0, 0).getTime();
    }
    return d.getTime() + WEEK_MS;
  }

  function findKK(noKK) {
    return state.kkList.find(function (k) { return k.noKK === noKK; }) || null;
  }

  function countAllNik() {
    return state.kkList.reduce(function (acc, k) {
      return acc + (Array.isArray(k.anggota) ? k.anggota.length : 0);
    }, 0);
  }

  /* -------------------- Modals & Confirm -------------------- */

  function openModal(id) {
    const el = $(id);
    if (el) el.hidden = false;
  }

  function closeModal(id) {
    const el = $(id);
    if (el) el.hidden = true;
    if (id === 'modal-confirm') pendingConfirmFn = null;
    if (id === 'modal-restore') pendingRestoreState = null;
  }

  function askConfirm(title, message, okLabel, okClass, onConfirm) {
    $('modal-confirm-title').textContent = title;
    $('modal-confirm-msg').textContent = message;
    const btn = $('modal-confirm-ok');
    btn.textContent = okLabel || 'Lanjutkan';
    btn.className = 'btn ' + (okClass || 'btn-primary');
    pendingConfirmFn = onConfirm;
    openModal('modal-confirm');
  }

  /* -------------------- Navigation & Header -------------------- */

  function switchView(viewName) {
    if (!VIEW_TITLES[viewName]) return;
    currentView = viewName;

    document.querySelectorAll('.nav-item').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    document.querySelectorAll('.view').forEach(function (sec) {
      sec.classList.toggle('active', sec.id === 'view-' + viewName);
    });

    $('topbar-title').textContent = VIEW_TITLES[viewName];
    closeSidebarMobile();
    renderAll();

    if (viewName === 'kasir') {
      setTimeout(function () {
        const inp = $('kasir-search-input');
        if (inp) inp.focus();
      }, 60);
    }
  }

  function openSidebarMobile() {
    $('sidebar').classList.add('open');
    $('sidebar-backdrop').hidden = false;
  }

  function closeSidebarMobile() {
    $('sidebar').classList.remove('open');
    $('sidebar-backdrop').hidden = true;
  }

  function renderChrome() {
    $('sidebar-store-name').textContent = state.settings.storeName || 'Pangkalan LPG 3 Kg';
    $('topbar-mode-chip').textContent = modeLabel();
    $('topbar-date').textContent = new Date().toLocaleDateString('id-ID', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    });

    const stok = state.stock;
    $('sidebar-stock-num').textContent = stok;
    const badge = $('sidebar-stock-badge');
    if (stok <= 0) {
      badge.textContent = 'Habis';
      badge.className = 'badge badge-danger';
    } else if (stok <= state.settings.minStock) {
      badge.textContent = 'Menipis';
      badge.className = 'badge badge-warn';
    } else {
      badge.textContent = 'Aman';
      badge.className = 'badge badge-ok';
    }
  }

  /* -------------------- Render Dashboard -------------------- */

  function renderDashboard() {
    const isEmpty = state.kkList.length === 0 && state.transactions.length === 0;
    $('empty-onboarding-card').hidden = !isEmpty;

    const now = new Date();
    const todayKey = dateKeyLocal(now);
    const weekStartMs = state.settings.quotaMode === 'monday_reset'
      ? getMondayStart(now).getTime()
      : now.getTime() - WEEK_MS;

    const stok = state.stock;
    const stokCard = $('kpi-stock-card');
    stokCard.classList.toggle('is-empty', stok <= 0);
    stokCard.classList.toggle('is-low', stok > 0 && stok <= state.settings.minStock);
    $('kpi-stok').textContent = stok;
    $('kpi-stok-meta').textContent = stok <= 0
      ? 'Stok kosong — perlu restok'
      : stok <= state.settings.minStock
        ? 'Menipis (batas \u2264 ' + state.settings.minStock + ' tabung)'
        : 'Tabung siap dijual';

    let weekQty = 0;
    let todayQty = 0;
    let todayRev = 0;
    state.transactions.forEach(function (tx) {
      if (tx.status !== 'sukses') return;
      const d = new Date(tx.createdAt);
      if (d.getTime() >= weekStartMs) weekQty += tx.qty;
      if (dateKeyLocal(d) === todayKey) {
        todayQty += tx.qty;
        todayRev += tx.total;
      }
    });

    $('kpi-week-sales').textContent = weekQty;
    $('kpi-week-meta').textContent = state.settings.quotaMode === 'monday_reset'
      ? 'Sejak Senin minggu ini'
      : '7 hari terakhir';
    $('kpi-today-rev').textContent = formatRupiah(todayRev);
    $('kpi-today-meta').textContent = todayQty + ' tabung terjual hari ini';
    $('kpi-kk-count').textContent = state.kkList.length;
    $('kpi-nik-meta').textContent = countAllNik() + ' NIK anggota tercatat';

    // Quota summary
    let usedCount = 0;
    state.kkList.forEach(function (k) {
      if (!checkQuota(k.noKK, now).allowed) usedCount++;
    });
    const totalKK = state.kkList.length;
    const eligibleCount = totalKK - usedCount;
    const pct = totalKK > 0 ? Math.round((usedCount / totalKK) * 100) : 0;
    $('quota-summary-sub').textContent = 'Mode: ' + modeLabel() + ' (' + pct + '% KK sudah beli)';
    $('quota-progress-fill').style.width = pct + '%';
    $('qs-eligible').textContent = eligibleCount + ' KK';
    $('qs-used').textContent = usedCount + ' KK';

    renderSalesChart();
    renderRecentList($('dashboard-recent-list'), state.transactions.slice().sort(sortByDateDesc).slice(0, 5), false);
  }

  function sortByDateDesc(a, b) {
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  }

  function renderSalesChart() {
    const days = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      days.push({
        key: dateKeyLocal(d),
        label: i === 0 ? 'Hari ini' : formatShortDate(d),
        qty: 0,
        rev: 0
      });
    }

    const dayMap = {};
    days.forEach(function (item) { dayMap[item.key] = item; });
    let total7 = 0;
    state.transactions.forEach(function (tx) {
      if (tx.status !== 'sukses') return;
      const k = dateKeyLocal(new Date(tx.createdAt));
      if (dayMap[k]) {
        dayMap[k].qty += tx.qty;
        dayMap[k].rev += tx.total;
        total7 += tx.qty;
      }
    });

    $('chart-total-chip').textContent = total7 + ' tabung';

    const maxVal = Math.max(4, ...days.map(function (x) { return x.qty; }));
    const W = 640;
    const H = 228;
    const padL = 34;
    const padR = 16;
    const padT = 22;
    const padB = 40;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const slotW = innerW / days.length;
    const barW = Math.min(46, slotW * 0.56);

    let gridLines = '';
    const steps = 4;
    for (let s = 0; s <= steps; s++) {
      const val = Math.round((maxVal / steps) * s);
      const y = padT + innerH - (innerH * (s / steps));
      gridLines += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" stroke="#e2e8f0" stroke-dasharray="3,3" />' +
        '<text x="' + (padL - 8) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" font-size="10.5" fill="#64748b">' + val + '</text>';
    }

    let bars = '';
    days.forEach(function (item, idx) {
      const h = (item.qty / maxVal) * innerH;
      const x = padL + idx * slotW + (slotW - barW) / 2;
      const y = padT + innerH - h;
      const fill = idx === 6 ? '#059669' : '#34d399';
      const valLabel = item.qty > 0
        ? '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (y - 6).toFixed(1) + '" text-anchor="middle" font-size="11.5" font-weight="700" fill="#0f172a">' + item.qty + '</text>'
        : '';
      bars += '<g>' +
        '<title>' + esc(item.label) + ': ' + item.qty + ' tabung (' + esc(formatRupiah(item.rev)) + ')</title>' +
        '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(2, h).toFixed(1) + '" rx="6" fill="' + (item.qty > 0 ? fill : '#e2e8f0') + '"></rect>' +
        valLabel +
        '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (H - 14) + '" text-anchor="middle" font-size="11" fill="' + (idx === 6 ? '#0f172a' : '#64748b') + '" font-weight="' + (idx === 6 ? '700' : '500') + '">' + esc(item.label) + '</text>' +
        '</g>';
    });

    $('sales-chart').innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Grafik penjualan harian">' + gridLines + bars + '</svg>';
  }

  function renderRecentList(container, items, compact) {
    if (!items.length) {
      container.innerHTML = '<div class="empty-inline">Belum ada transaksi.</div>';
      return;
    }
    container.innerHTML = items.map(function (tx) {
      const isVoid = tx.status === 'batal';
      return '<div class="recent-item' + (isVoid ? ' is-void' : '') + '">' +
        '<div class="recent-info">' +
          '<div class="recent-name">' + esc(tx.namaPembeli) + ' <span class="badge ' + (isVoid ? 'badge-danger' : 'badge-ok') + '">' + (isVoid ? 'Batal' : 'Sukses') + '</span></div>' +
          '<div class="recent-meta">' + esc(tx.nota) + (compact ? '' : ' &bull; ' + esc(formatDateTime(tx.createdAt))) + '</div>' +
        '</div>' +
        '<div class="recent-right">' +
          '<strong>' + esc(formatRupiah(tx.total)) + '</strong>' +
          '<div class="recent-meta">' + (isVoid ? 'Stok kembali' : '1 tabung') + '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  /* -------------------- Render Kasir -------------------- */

  function renderKasir() {
    $('kasir-stok-val').textContent = state.stock + ' tabung';
    $('kasir-harga-val').textContent = formatRupiah(state.settings.price);
    $('kasir-mode-val').textContent = modeLabel();
    $('kasir-stock-warning').hidden = state.stock > 0;

    const todayKey = dateKeyLocal(new Date());
    const todayItems = state.transactions
      .filter(function (tx) { return dateKeyLocal(new Date(tx.createdAt)) === todayKey; })
      .sort(sortByDateDesc);
    const todayOk = todayItems.filter(function (tx) { return tx.status === 'sukses'; });
    const todayRev = todayOk.reduce(function (s, t) { return s + t.total; }, 0);

    $('kasir-today-qty').textContent = todayOk.length + ' tabung';
    $('kasir-today-rev').textContent = formatRupiah(todayRev);
    renderRecentList($('kasir-today-list'), todayItems.slice(0, 5), true);

    renderKasirSearchResults();
    renderKasirCheckoutPanel();
  }

  function renderKasirSearchResults() {
    const rawQ = ($('kasir-search-input').value || '').trim().toLowerCase();
    $('kasir-search-clear').hidden = rawQ.length === 0;
    const box = $('kasir-search-results');

    if (state.kkList.length === 0) {
      box.innerHTML = '<div class="empty-inline">Belum ada data KK terdaftar. Klik <strong>+ Daftar KK Baru</strong> di atas untuk mendaftarkan warga.</div>';
      return;
    }

    const qDigits = rawQ.replace(/\D+/g, '');
    const useDigits = /^\d+$/.test(rawQ) || qDigits.length >= 4;
    const matches = [];

    state.kkList.forEach(function (kk) {
      const members = Array.isArray(kk.anggota) ? kk.anggota : [];
      const kkHit = rawQ === '' ||
        (useDigits && kk.noKK.includes(qDigits)) ||
        kk.namaKepala.toLowerCase().includes(rawQ) ||
        (kk.alamat && kk.alamat.toLowerCase().includes(rawQ));

      if (kkHit && rawQ === '') {
        // Saat kosong, tampilkan maksimal 6 KK pertama agar ringkas
        if (members.length > 0) matches.push({ kk: kk, member: members[0] });
      } else {
        let addedMember = false;
        members.forEach(function (m) {
          const mHit = m.nama.toLowerCase().includes(rawQ) || (useDigits && m.nik.includes(qDigits));
          if (mHit) {
            matches.push({ kk: kk, member: m });
            addedMember = true;
          }
        });
        if (kkHit && !addedMember && members.length > 0) {
          matches.push({ kk: kk, member: members[0] });
        }
      }
    });

    const limited = rawQ === '' ? matches.slice(0, 6) : matches.slice(0, 12);
    if (!limited.length) {
      box.innerHTML = '<div class="empty-inline">Tidak ditemukan NIK, No. KK, atau nama yang cocok. Klik <strong>+ Daftar KK Baru</strong> jika pembeli belum terdaftar.</div>';
      return;
    }

    box.innerHTML = limited.map(function (entry) {
      const kk = entry.kk;
      const m = entry.member;
      const quota = checkQuota(kk.noKK);
      const isSelected = selectedBuyer && selectedBuyer.kk.noKK === kk.noKK && selectedBuyer.member.nik === m.nik;
      const cls = 'result-row' + (quota.allowed ? '' : ' is-blocked') + (isSelected ? ' is-selected' : '');
      const statusBadge = quota.allowed
        ? '<span class="badge badge-ok">Boleh Beli</span>'
        : '<span class="badge badge-danger">Kuota Habis</span>';

      return '<button type="button" class="' + cls + '" data-select-kk="' + esc(kk.noKK) + '" data-select-nik="' + esc(m.nik) + '">' +
        '<div>' +
          '<div class="result-name">' + esc(m.nama) + ' <span class="badge badge-neutral">' + esc(m.hubungan || 'Anggota') + '</span></div>' +
          '<div class="result-meta">NIK: <span class="mono">' + esc(m.nik) + '</span> &bull; KK: <span class="mono">' + esc(kk.noKK) + '</span> (Kepala: ' + esc(kk.namaKepala) + ')</div>' +
        '</div>' +
        statusBadge +
      '</button>';
    }).join('');
  }

  function selectBuyer(noKK, nik) {
    const kk = findKK(noKK);
    if (!kk) return;
    const member = (kk.anggota || []).find(function (m) { return m.nik === nik; }) || kk.anggota[0];
    if (!member) return;
    selectedBuyer = { kk: kk, member: member };
    renderKasirSearchResults();
    renderKasirCheckoutPanel();
  }

  function stopCountdown() {
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
  }

  function renderKasirCheckoutPanel() {
    stopCountdown();
    const panel = $('kasir-checkout-panel');
    if (!selectedBuyer) {
      panel.hidden = true;
      panel.innerHTML = '';
      return;
    }

    // Refresh KK reference in case edited
    const kk = findKK(selectedBuyer.kk.noKK);
    if (!kk) {
      selectedBuyer = null;
      panel.hidden = true;
      return;
    }
    const member = (kk.anggota || []).find(function (m) { return m.nik === selectedBuyer.member.nik; }) || kk.anggota[0];
    selectedBuyer = { kk: kk, member: member };

    const quota = checkQuota(kk.noKK);
    const price = state.settings.price;
    panel.hidden = false;

    const memberChips = (kk.anggota || []).map(function (m) {
      const active = m.nik === member.nik;
      return '<button type="button" class="member-chip' + (active ? ' current' : '') + '" data-switch-nik="' + esc(m.nik) + '" title="Ganti anggota pembeli">' +
        esc(m.nama) + ' (' + esc(m.hubungan) + ')' +
      '</button>';
    }).join('');

    if (!quota.allowed) {
      const prev = quota.lastTx;
      const diffMember = prev.nik !== member.nik;
      panel.innerHTML =
        '<div class="verify-panel blocked">' +
          '<div class="verify-head">' +
            '<div>' +
              '<h2 class="verify-title">' +
                '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/></svg>' +
                'TRANSAKSI DITOLAK &mdash; KUOTA KK SUDAH TERPAKAI' +
              '</h2>' +
              '<p class="verify-desc">' +
                (diffMember
                  ? 'NIK <strong>' + esc(member.nama) + '</strong> berada dalam <strong>1 Kartu Keluarga</strong> dengan <strong>' + esc(prev.namaPembeli) + '</strong> yang sudah membeli gas pada periode ini.'
                  : '<strong>' + esc(prev.namaPembeli) + '</strong> (KK ini) sudah membeli 1 tabung pada periode aktif.') +
              '</p>' +
            '</div>' +
            '<span class="badge badge-danger">' + esc(modeLabel()) + '</span>' +
          '</div>' +
          '<div class="verify-grid">' +
            '<div class="info-box"><small>No. Kartu Keluarga</small><strong class="mono">' + esc(kk.noKK) + '</strong></div>' +
            '<div class="info-box"><small>Pembeli Sebelumnya</small><strong>' + esc(prev.namaPembeli) + ' (' + esc(prev.hubungan || 'Anggota') + ')</strong></div>' +
            '<div class="info-box"><small>NIK Pembeli Sebelumnya</small><strong class="mono">' + esc(prev.nik) + '</strong></div>' +
            '<div class="info-box"><small>Waktu &amp; No. Nota</small><strong>' + esc(formatDateTime(prev.createdAt)) + ' &bull; ' + esc(prev.nota) + '</strong></div>' +
          '</div>' +
          '<div class="countdown-box">' +
            '<div>' +
              '<div class="cell-sub">Boleh membeli kembali pada:</div>' +
              '<strong>' + esc(formatFullDateTime(quota.nextEligibleMs)) + '</strong>' +
            '</div>' +
            '<div class="text-right">' +
              '<div class="cell-sub">Sisa waktu tunggu:</div>' +
              '<div class="countdown-timer" id="kasir-countdown">' + esc(formatCountdown(quota.remainingMs)) + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="member-chips">' + memberChips + '</div>' +
        '</div>' +
        '<div class="btn-group wrap">' +
          '<button type="button" class="btn btn-outline" id="btn-show-prev-receipt" data-receipt-id="' + esc(prev.id) + '">Lihat Struk Sebelumnya</button>' +
          '<button type="button" class="btn btn-outline" id="btn-clear-selected">Pilih Pembeli Lain</button>' +
        '</div>';

      countdownInterval = setInterval(function () {
        const el = $('kasir-countdown');
        if (!el) { stopCountdown(); return; }
        const left = quota.nextEligibleMs - Date.now();
        if (left <= 0) {
          stopCountdown();
          renderKasir();
        } else {
          el.textContent = formatCountdown(left);
        }
      }, 1000);
      return;
    }

    const noStock = state.stock <= 0;
    panel.innerHTML =
      '<div class="verify-panel ok">' +
        '<div class="verify-head">' +
          '<div>' +
            '<h2 class="verify-title">' +
              '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4"><circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/></svg>' +
              'KUOTA TERSEDIA &mdash; BOLEH MEMBELI 1 TABUNG' +
            '</h2>' +
            '<p class="verify-desc">Klik nama anggota di bawah jika yang datang mengambil tabung adalah anggota KK lain.</p>' +
          '</div>' +
          '<span class="badge badge-ok">1 Tabung / KK</span>' +
        '</div>' +
        '<div class="verify-grid">' +
          '<div class="info-box"><small>Pembeli Terpilih</small><strong>' + esc(member.nama) + ' (' + esc(member.hubungan || 'Anggota') + ')</strong></div>' +
          '<div class="info-box"><small>NIK Pembeli</small><strong class="mono">' + esc(member.nik) + '</strong></div>' +
          '<div class="info-box"><small>No. Kartu Keluarga</small><strong class="mono">' + esc(kk.noKK) + '</strong></div>' +
          '<div class="info-box"><small>Kepala Keluarga &amp; Alamat</small><strong>' + esc(kk.namaKepala) + (kk.alamat ? ' &mdash; ' + esc(kk.alamat) : '') + '</strong></div>' +
        '</div>' +
        '<div class="member-chips">' + memberChips + '</div>' +
      '</div>' +
      (noStock ? '<div class="alert-inline alert-danger" style="margin-bottom:12px;">Stok gas saat ini <strong>0 tabung</strong>. Tambah stok di menu Stok &amp; Pengaturan sebelum menyelesaikan transaksi.</div>' : '') +
      '<form id="form-checkout" class="cash-box">' +
        '<div class="summary-pay">' +
          '<div>' +
            '<strong>1 &times; Gas LPG 3 Kg (Subsidi)</strong>' +
            '<div class="cell-sub">Jumlah terkunci maksimal 1 tabung per transaksi</div>' +
          '</div>' +
          '<div class="summary-pay-val text-emerald">' + esc(formatRupiah(price)) + '</div>' +
        '</div>' +
        '<div class="form-row-2">' +
          '<div class="field">' +
            '<label for="cash-input">Uang Diterima (Rp)</label>' +
            '<input type="number" id="cash-input" class="input" min="' + price + '" step="500" value="' + price + '" required />' +
          '</div>' +
          '<div class="field">' +
            '<label for="tx-note-input">Catatan Transaksi (Opsional)</label>' +
            '<input type="text" id="tx-note-input" class="input" placeholder="Misal: Titip tetangga" />' +
          '</div>' +
        '</div>' +
        '<div class="denom-row">' +
          '<button type="button" class="denom-btn" data-cash="' + price + '">Uang Pas</button>' +
          '<button type="button" class="denom-btn" data-cash="20000">Rp20.000</button>' +
          '<button type="button" class="denom-btn" data-cash="25000">Rp25.000</button>' +
          '<button type="button" class="denom-btn" data-cash="50000">Rp50.000</button>' +
          '<button type="button" class="denom-btn" data-cash="100000">Rp100.000</button>' +
        '</div>' +
        '<div class="summary-pay">' +
          '<span class="cell-sub" style="font-size:13.5px;font-weight:600;">Kembalian</span>' +
          '<strong id="change-output" class="summary-pay-val">Rp0</strong>' +
        '</div>' +
        '<div class="btn-group wrap">' +
          '<button type="submit" id="btn-submit-checkout" class="btn btn-primary btn-lg" ' + (noStock ? 'disabled' : '') + '>Proses Transaksi &amp; Cetak Struk</button>' +
          '<button type="button" class="btn btn-outline btn-lg" id="btn-clear-selected">Batal</button>' +
        '</div>' +
      '</form>';

    updateChangeDisplay();
  }

  function updateChangeDisplay() {
    const inp = $('cash-input');
    const out = $('change-output');
    const btn = $('btn-submit-checkout');
    if (!inp || !out) return;
    const price = state.settings.price;
    const cash = Number(inp.value) || 0;
    const diff = cash - price;
    if (diff < 0) {
      out.textContent = 'Kurang ' + formatRupiah(Math.abs(diff));
      out.className = 'summary-pay-val text-rose';
      if (btn) btn.disabled = true;
    } else {
      out.textContent = formatRupiah(diff);
      out.className = 'summary-pay-val';
      if (btn) btn.disabled = state.stock <= 0;
    }
  }

  function handleCheckoutSubmit(e) {
    e.preventDefault();
    if (!selectedBuyer) return;
    if (state.stock <= 0) {
      showToast('Stok habis! Silakan tambah stok dulu.', 'err');
      return;
    }
    const kk = findKK(selectedBuyer.kk.noKK);
    if (!kk) {
      showToast('Data KK tidak ditemukan.', 'err');
      return;
    }
    const quota = checkQuota(kk.noKK);
    if (!quota.allowed) {
      showToast('Transaksi ditolak! Kuota KK sudah terpakai minggu ini.', 'err');
      renderKasirCheckoutPanel();
      return;
    }

    const price = state.settings.price;
    const cash = Number($('cash-input').value) || 0;
    if (cash < price) {
      showToast('Uang diterima kurang dari harga tabung.', 'err');
      return;
    }

    const note = ($('tx-note-input').value || '').trim();
    const nowIso = new Date().toISOString();
    const tx = {
      id: generateId('tx'),
      nota: generateNota(),
      createdAt: nowIso,
      noKK: kk.noKK,
      namaKepala: kk.namaKepala,
      nik: selectedBuyer.member.nik,
      namaPembeli: selectedBuyer.member.nama,
      hubungan: selectedBuyer.member.hubungan || 'Anggota',
      qty: 1,
      price: price,
      total: price,
      cash: cash,
      change: cash - price,
      note: note,
      status: 'sukses'
    };

    const beforeStock = state.stock;
    state.stock -= 1;
    state.transactions.unshift(tx);
    state.stockLogs.unshift({
      id: generateId('sl'),
      type: 'keluar',
      qty: -1,
      before: beforeStock,
      after: state.stock,
      note: 'Penjualan ' + tx.nota + ' (' + tx.namaPembeli + ')',
      createdAt: nowIso
    });

    persist();
    showToast('Transaksi ' + tx.nota + ' berhasil disimpan!', 'ok');
    renderAll();
    openReceiptModal(tx);
  }

  /* -------------------- Receipt Modal & WhatsApp Text -------------------- */

  function openReceiptModal(tx) {
    activeReceiptTx = tx;
    const s = state.settings;
    const nextMs = computeNextEligibleForNewPurchase(tx.createdAt);
    const isVoid = tx.status === 'batal';

    const html =
      '<div class="rcpt-center">' +
        '<div class="rcpt-title">' + esc(s.storeName) + '</div>' +
        (s.storeReg ? '<div>Reg: ' + esc(s.storeReg) + '</div>' : '') +
        (s.storeAddress ? '<div>' + esc(s.storeAddress) + '</div>' : '') +
        (s.storePhone ? '<div>HP/WA: ' + esc(s.storePhone) + '</div>' : '') +
      '</div>' +
      (isVoid ? '<div class="rcpt-void-stamp">TRANSAKSI DIBATALKAN</div>' : '') +
      '<hr class="rcpt-hr" />' +
      '<div class="rcpt-row"><span>No. Nota</span><strong>' + esc(tx.nota) + '</strong></div>' +
      '<div class="rcpt-row"><span>Tanggal</span><strong>' + esc(formatDateTime(tx.createdAt)) + '</strong></div>' +
      '<div class="rcpt-row"><span>Pembeli</span><strong>' + esc(tx.namaPembeli) + '</strong></div>' +
      '<div class="rcpt-row"><span>NIK</span><strong class="mono">' + esc(displayId(tx.nik, true)) + '</strong></div>' +
      '<div class="rcpt-row"><span>No. KK</span><strong class="mono">' + esc(displayId(tx.noKK, true)) + '</strong></div>' +
      '<hr class="rcpt-hr" />' +
      '<div class="rcpt-row"><span>Gas LPG 3 Kg (&times;1)</span><strong>' + esc(formatRupiah(tx.price)) + '</strong></div>' +
      '<hr class="rcpt-hr" />' +
      '<div class="rcpt-row"><strong>TOTAL</strong><strong>' + esc(formatRupiah(tx.total)) + '</strong></div>' +
      '<div class="rcpt-row"><span>Tunai</span><span>' + esc(formatRupiah(tx.cash)) + '</span></div>' +
      '<div class="rcpt-row"><span>Kembalian</span><span>' + esc(formatRupiah(tx.change)) + '</span></div>' +
      (tx.note ? '<div style="margin-top:6px;">Catatan: ' + esc(tx.note) + '</div>' : '') +
      (isVoid
        ? '<div class="rcpt-next">Dibatalkan: ' + esc(formatDateTime(tx.cancelledAt)) + (tx.cancelReason ? '<br/>Alasan: ' + esc(tx.cancelReason) : '') + '</div>'
        : '<div class="rcpt-next">Batas 1 tabung / KK / minggu.<br/>Boleh beli lagi mulai:<br/><strong>' + esc(formatFullDateTime(nextMs)) + '</strong></div>') +
      '<div class="rcpt-center" style="margin-top:10px;font-size:11px;">' + esc(s.receiptFooter) + '</div>';

    $('receiptPrintArea').innerHTML = html;
    openModal('modal-struk');
  }

  function buildReceiptWaText(tx) {
    const s = state.settings;
    const nextMs = computeNextEligibleForNewPurchase(tx.createdAt);
    const lines = [
      '*' + s.storeName + '*',
      s.storeAddress ? s.storeAddress : null,
      '------------------------',
      'No. Nota : ' + tx.nota,
      'Waktu    : ' + formatDateTime(tx.createdAt),
      'Status   : ' + (tx.status === 'batal' ? 'DIBATALKAN' : 'SUKSES'),
      'Pembeli  : ' + tx.namaPembeli,
      'NIK      : ' + displayId(tx.nik, true),
      'No. KK   : ' + displayId(tx.noKK, true),
      '------------------------',
      '1x Gas LPG 3 Kg : ' + formatRupiah(tx.total),
      'Tunai           : ' + formatRupiah(tx.cash),
      'Kembalian       : ' + formatRupiah(tx.change),
      '------------------------',
      tx.status === 'batal'
        ? 'Alasan batal: ' + (tx.cancelReason || '-')
        : 'Pembelian berikutnya untuk KK ini mulai:\n' + formatFullDateTime(nextMs),
      '',
      s.receiptFooter
    ].filter(function (x) { return x !== null; });
    return lines.join('\n');
  }

  /* -------------------- Render & CRUD Data KK & NIK -------------------- */

  function renderKKTable() {
    const q = ($('kk-search-input').value || '').trim().toLowerCase();
    const qDigits = q.replace(/\D+/g, '');
    const useDigits = /^\d+$/.test(q) || qDigits.length >= 4;
    const body = $('kk-table-body');

    const rows = state.kkList.filter(function (kk) {
      const quota = checkQuota(kk.noKK);
      if (kkFilter === 'eligible' && !quota.allowed) return false;
      if (kkFilter === 'used' && quota.allowed) return false;
      if (!q) return true;
      if (useDigits && kk.noKK.includes(qDigits)) return true;
      if (kk.namaKepala.toLowerCase().includes(q)) return true;
      if ((kk.alamat || '').toLowerCase().includes(q)) return true;
      return (kk.anggota || []).some(function (m) {
        return m.nama.toLowerCase().includes(q) || (useDigits && m.nik.includes(qDigits));
      });
    });

    if (!rows.length) {
      body.innerHTML = '';
      $('kk-empty-state').hidden = false;
      return;
    }

    $('kk-empty-state').hidden = true;
    body.innerHTML = rows.map(function (kk) {
      const quota = checkQuota(kk.noKK);
      const statusHtml = quota.allowed
        ? '<span class="badge badge-ok">Boleh Beli</span>'
        : '<span class="badge badge-danger">Terpakai</span><div class="cell-sub">Buka: ' + esc(formatShortDate(new Date(quota.nextEligibleMs))) + '</div>';
      const lastTxHtml = quota.lastTx
        ? '<div>' + esc(formatDateTime(quota.lastTx.createdAt)) + '</div><div class="cell-sub">oleh ' + esc(quota.lastTx.namaPembeli) + '</div>'
        : '<span class="text-muted">Belum pernah</span>';

      const membersHtml = (kk.anggota || []).map(function (m) {
        return '<div class="member-tag-item">' +
          '<span class="mono">' + esc(m.nik) + '</span>' +
          '<strong>' + esc(m.nama) + '</strong>' +
          '<span class="cell-sub">(' + esc(m.hubungan || 'Anggota') + ')</span>' +
        '</div>';
      }).join('');

      return '<tr>' +
        '<td>' +
          '<div class="cell-title mono">' + esc(kk.noKK) + '</div>' +
          '<div>' + esc(kk.namaKepala) + '</div>' +
          '<div class="cell-sub">' + esc(kk.alamat || '-') + (kk.noHP ? ' &bull; ' + esc(kk.noHP) : '') + '</div>' +
        '</td>' +
        '<td><div class="member-tag-list">' + membersHtml + '</div></td>' +
        '<td>' + statusHtml + '</td>' +
        '<td>' + lastTxHtml + '</td>' +
        '<td class="text-right">' +
          '<div class="row-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" data-kk-buy="' + esc(kk.noKK) + '">Kasir</button>' +
            '<button type="button" class="btn btn-outline btn-sm" data-kk-edit="' + esc(kk.noKK) + '">Edit</button>' +
            '<button type="button" class="btn btn-danger-outline btn-sm" data-kk-del="' + esc(kk.noKK) + '">Hapus</button>' +
          '</div>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  function addMemberRow(member) {
    const m = member || { nik: '', nama: '', hubungan: 'Anggota' };
    const row = document.createElement('div');
    row.className = 'member-row';
    const opts = ['Kepala Keluarga', 'Istri', 'Suami', 'Anak', 'Orang Tua', 'Famili Lain', 'Anggota'];
    const optHtml = opts.map(function (o) {
      return '<option value="' + esc(o) + '"' + (m.hubungan === o ? ' selected' : '') + '>' + esc(o) + '</option>';
    }).join('');
    row.innerHTML =
      '<input type="text" class="input input-sm mono m-nik" inputmode="numeric" maxlength="16" placeholder="NIK 16 digit" value="' + esc(m.nik) + '" />' +
      '<input type="text" class="input input-sm m-nama" placeholder="Nama lengkap" value="' + esc(m.nama) + '" />' +
      '<select class="input input-sm m-hub">' + optHtml + '</select>' +
      '<button type="button" class="icon-btn text-rose btn-rem-member" title="Hapus baris" aria-label="Hapus anggota">&times;</button>';
    $('kk-members-list').appendChild(row);
  }

  function openKKModal(existingKK) {
    $('kk-form-error').hidden = true;
    $('kk-members-list').innerHTML = '';

    if (existingKK) {
      $('modal-kk-title').textContent = 'Edit Kartu Keluarga';
      $('kk-edit-original').value = existingKK.noKK;
      $('kk-no').value = existingKK.noKK;
      $('kk-no').readOnly = true;
      $('kk-kepala').value = existingKK.namaKepala;
      $('kk-phone').value = existingKK.noHP || '';
      $('kk-alamat').value = existingKK.alamat || '';
      (existingKK.anggota || []).forEach(addMemberRow);
    } else {
      $('modal-kk-title').textContent = 'Tambah Kartu Keluarga Baru';
      $('kk-edit-original').value = '';
      $('kk-no').value = '';
      $('kk-no').readOnly = false;
      $('kk-kepala').value = '';
      $('kk-phone').value = '';
      $('kk-alamat').value = '';
      addMemberRow({ nik: '', nama: '', hubungan: 'Kepala Keluarga' });
    }
    updateKKDigitCounter();
    openModal('modal-kk');
  }

  function updateKKDigitCounter() {
    const val = onlyDigits($('kk-no').value, 16);
    $('kk-no').value = val;
    $('kk-no-count').textContent = val.length + ' / 16 digit';
    $('kk-no-count').style.color = val.length === 16 ? '#059669' : '#64748b';
  }

  function showKKFormError(msg) {
    const box = $('kk-form-error');
    box.textContent = msg;
    box.hidden = false;
  }

  function handleKKSubmit(e) {
    e.preventDefault();
    const editingOrig = $('kk-edit-original').value;
    const noKK = onlyDigits($('kk-no').value, 16);
    const namaKepala = ($('kk-kepala').value || '').trim();
    const noHP = ($('kk-phone').value || '').trim();
    const alamat = ($('kk-alamat').value || '').trim();

    if (!/^\d{16}$/.test(noKK)) {
      return showKKFormError('Nomor KK wajib tepat 16 digit angka.');
    }
    if (!namaKepala) {
      return showKKFormError('Nama Kepala Keluarga wajib diisi.');
    }
    if (!editingOrig && findKK(noKK)) {
      return showKKFormError('Nomor KK ' + noKK + ' sudah terdaftar.');
    }

    const rowEls = Array.from($('kk-members-list').querySelectorAll('.member-row'));
    if (rowEls.length === 0) {
      return showKKFormError('Tambahkan minimal 1 anggota keluarga (NIK).');
    }

    const members = [];
    const localNikSet = new Set();

    // Peta semua NIK milik KK lain untuk mencegah duplikasi lintas KK
    const otherNikOwner = {};
    state.kkList.forEach(function (k) {
      if (k.noKK === editingOrig) return;
      (k.anggota || []).forEach(function (m) {
        otherNikOwner[m.nik] = k.noKK + ' (' + k.namaKepala + ')';
      });
    });

    for (let i = 0; i < rowEls.length; i++) {
      const nik = onlyDigits(rowEls[i].querySelector('.m-nik').value, 16);
      const nama = (rowEls[i].querySelector('.m-nama').value || '').trim();
      const hubungan = rowEls[i].querySelector('.m-hub').value;

      if (!/^\d{16}$/.test(nik)) {
        return showKKFormError('Baris anggota #' + (i + 1) + ': NIK wajib tepat 16 digit angka.');
      }
      if (!nama) {
        return showKKFormError('Baris anggota #' + (i + 1) + ': Nama lengkap wajib diisi.');
      }
      if (localNikSet.has(nik)) {
        return showKKFormError('NIK ' + nik + ' duplikat di dalam form KK ini.');
      }
      if (otherNikOwner[nik]) {
        return showKKFormError('NIK ' + nik + ' sudah terdaftar di KK lain: ' + otherNikOwner[nik] + '. Satu NIK hanya boleh berada di satu KK.');
      }
      localNikSet.add(nik);
      members.push({ nik: nik, nama: nama, hubungan: hubungan });
    }

    if (editingOrig) {
      const idx = state.kkList.findIndex(function (k) { return k.noKK === editingOrig; });
      if (idx >= 0) {
        state.kkList[idx] = Object.assign({}, state.kkList[idx], {
          namaKepala: namaKepala,
          noHP: noHP,
          alamat: alamat,
          anggota: members
        });
      }
      showToast('Data KK ' + noKK + ' berhasil diperbarui.', 'ok');
    } else {
      const newKK = {
        noKK: noKK,
        namaKepala: namaKepala,
        noHP: noHP,
        alamat: alamat,
        anggota: members,
        createdAt: new Date().toISOString()
      };
      state.kkList.unshift(newKK);
      showToast('KK baru ' + noKK + ' berhasil ditambahkan.', 'ok');
      if (currentView === 'kasir') {
        selectedBuyer = { kk: newKK, member: members[0] };
      }
    }

    persist();
    closeModal('modal-kk');
    renderAll();
  }

  /* -------------------- Render Riwayat & Export CSV -------------------- */

  function getFilteredTransactions() {
    const q = ($('hist-search-input').value || '').trim().toLowerCase();
    const qDigits = q.replace(/\D+/g, '');
    const period = $('hist-period-filter').value;
    const status = $('hist-status-filter').value;
    const now = new Date();
    const todayKey = dateKeyLocal(now);
    const mondayStart = getMondayStart(now).getTime();
    const fromVal = $('hist-date-from').value;
    const toVal = $('hist-date-to').value;

    return state.transactions.filter(function (tx) {
      if (status !== 'all' && tx.status !== status) return false;

      const d = new Date(tx.createdAt);
      const tMs = d.getTime();
      if (period === 'today' && dateKeyLocal(d) !== todayKey) return false;
      if (period === '7d' && tMs < now.getTime() - WEEK_MS) return false;
      if (period === 'week' && tMs < mondayStart) return false;
      if (period === 'month' && (d.getMonth() !== now.getMonth() || d.getFullYear() !== now.getFullYear())) return false;
      if (period === 'custom') {
        if (fromVal) {
          const start = new Date(fromVal + 'T00:00:00').getTime();
          if (tMs < start) return false;
        }
        if (toVal) {
          const end = new Date(toVal + 'T23:59:59.999').getTime();
          if (tMs > end) return false;
        }
      }

      if (!q) return true;
      return (tx.nota || '').toLowerCase().includes(q) ||
        (tx.namaPembeli || '').toLowerCase().includes(q) ||
        (tx.namaKepala || '').toLowerCase().includes(q) ||
        (qDigits && ((tx.nik || '').includes(qDigits) || (tx.noKK || '').includes(qDigits)));
    }).sort(sortByDateDesc);
  }

  function renderRiwayat() {
    $('hist-custom-dates').hidden = $('hist-period-filter').value !== 'custom';
    const items = getFilteredTransactions();

    const okItems = items.filter(function (x) { return x.status === 'sukses'; });
    const voidItems = items.filter(function (x) { return x.status === 'batal'; });
    const totalQty = okItems.reduce(function (s, x) { return s + x.qty; }, 0);
    const totalRev = okItems.reduce(function (s, x) { return s + x.total; }, 0);

    $('hist-sum-ok').textContent = okItems.length;
    $('hist-sum-qty').textContent = totalQty;
    $('hist-sum-rev').textContent = formatRupiah(totalRev);
    $('hist-sum-void').textContent = voidItems.length;

    const body = $('hist-table-body');
    if (!items.length) {
      body.innerHTML = '';
      $('hist-empty-state').hidden = false;
      return;
    }

    $('hist-empty-state').hidden = true;
    body.innerHTML = items.map(function (tx) {
      const isVoid = tx.status === 'batal';
      return '<tr>' +
        '<td>' +
          '<div class="cell-title mono">' + esc(tx.nota) + '</div>' +
          '<div class="cell-sub">' + esc(formatDateTime(tx.createdAt)) + '</div>' +
        '</td>' +
        '<td>' +
          '<div class="cell-title">' + esc(tx.namaPembeli) + '</div>' +
          '<div class="cell-sub mono">' + esc(tx.nik) + '</div>' +
        '</td>' +
        '<td>' +
          '<div class="mono">' + esc(tx.noKK) + '</div>' +
          '<div class="cell-sub">' + esc(tx.namaKepala || '-') + '</div>' +
        '</td>' +
        '<td>' +
          '<strong>' + esc(formatRupiah(tx.total)) + '</strong>' +
          '<div class="cell-sub">1 tabung</div>' +
        '</td>' +
        '<td>' +
          (isVoid
            ? '<span class="badge badge-danger">Dibatalkan</span><div class="cell-sub">' + esc(tx.cancelReason || '-') + '</div>'
            : '<span class="badge badge-ok">Sukses</span>') +
        '</td>' +
        '<td class="text-right">' +
          '<div class="row-actions">' +
            '<button type="button" class="btn btn-outline btn-sm" data-tx-receipt="' + esc(tx.id) + '">Struk</button>' +
            (isVoid ? '' : '<button type="button" class="btn btn-danger-outline btn-sm" data-tx-void="' + esc(tx.id) + '">Batalkan</button>') +
          '</div>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  function csvEscape(val) {
    let s = String(val == null ? '' : val);
    // Cegah formula injection di spreadsheet
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportCSV() {
    const items = getFilteredTransactions();
    if (!items.length) {
      showToast('Tidak ada data transaksi untuk diekspor.', 'warn');
      return;
    }
    const headers = ['No. Nota', 'Waktu', 'No. KK', 'Kepala Keluarga', 'NIK Pembeli', 'Nama Pembeli', 'Hubungan', 'Qty', 'Harga', 'Total', 'Tunai', 'Kembalian', 'Status', 'Catatan', 'Alasan Batal'];
    const lines = [headers.map(csvEscape).join(',')];
    items.forEach(function (tx) {
      lines.push([
        tx.nota,
        formatDateTime(tx.createdAt),
        "'" + tx.noKK, // prefix kutip agar 16 digit tidak jadi notasi ilmiah di Excel
        tx.namaKepala || '',
        "'" + tx.nik,
        tx.namaPembeli,
        tx.hubungan || '',
        tx.qty,
        tx.price,
        tx.total,
        tx.cash,
        tx.change,
        tx.status,
        tx.note || '',
        tx.cancelReason || ''
      ].map(csvEscape).join(','));
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    triggerDownload(blob, 'laporan-lpg3kg-' + dateKeyLocal(new Date()) + '.csv');
    showToast('File CSV berhasil diunduh (' + items.length + ' baris).', 'ok');
  }

  function backupJSON() {
    const payload = Object.assign({}, state, { exportedAt: new Date().toISOString() });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    triggerDownload(blob, 'backup-pangkalan-lpg-' + dateKeyLocal(new Date()) + '.json');
    showToast('Backup JSON berhasil diunduh.', 'ok');
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /* -------------------- Void Transaction -------------------- */

  function openVoidModal(txId) {
    const tx = state.transactions.find(function (t) { return t.id === txId; });
    if (!tx || tx.status === 'batal') return;
    $('void-tx-id').value = tx.id;
    $('void-reason').value = '';
    $('void-tx-summary').textContent = 'Nota ' + tx.nota + ' — ' + tx.namaPembeli + ' (' + formatRupiah(tx.total) + ')';
    openModal('modal-void');
  }

  function handleVoidSubmit(e) {
    e.preventDefault();
    const id = $('void-tx-id').value;
    const reason = ($('void-reason').value || '').trim();
    const tx = state.transactions.find(function (t) { return t.id === id; });
    if (!tx || tx.status === 'batal') return;

    const nowIso = new Date().toISOString();
    tx.status = 'batal';
    tx.cancelledAt = nowIso;
    tx.cancelReason = reason;

    const beforeStock = state.stock;
    state.stock += tx.qty;
    state.stockLogs.unshift({
      id: generateId('sl'),
      type: 'batal',
      qty: tx.qty,
      before: beforeStock,
      after: state.stock,
      note: 'Batal ' + tx.nota + (reason ? ' (' + reason + ')' : ''),
      createdAt: nowIso
    });

    persist();
    closeModal('modal-void');
    showToast('Transaksi ' + tx.nota + ' dibatalkan. Stok & kuota KK pulih.', 'ok');
    renderAll();
  }

  /* -------------------- Render Stok & Pengaturan -------------------- */

  function renderPengaturan() {
    const s = state.settings;
    const stok = state.stock;
    $('set-stock-num').textContent = stok;
    $('set-stock-threshold-info').textContent = 'Batas peringatan menipis: \u2264 ' + s.minStock + ' tabung';
    const badge = $('set-stock-status');
    if (stok <= 0) {
      badge.textContent = 'Habis';
      badge.className = 'badge badge-danger';
    } else if (stok <= s.minStock) {
      badge.textContent = 'Menipis';
      badge.className = 'badge badge-warn';
    } else {
      badge.textContent = 'Aman';
      badge.className = 'badge badge-ok';
    }

    // Sync form only when user isn't actively typing? Safe when switching views/actions
    if (!document.activeElement || !document.activeElement.closest('#form-settings')) {
      $('set-store-name').value = s.storeName;
      $('set-store-reg').value = s.storeReg;
      $('set-store-phone').value = s.storePhone;
      $('set-store-address').value = s.storeAddress;
      $('set-price').value = s.price;
      $('set-min-stock').value = s.minStock;
      $('set-receipt-footer').value = s.receiptFooter;
      $('set-mask-id').checked = Boolean(s.maskIdOnReceipt);
      document.querySelectorAll('input[name="quotaMode"]').forEach(function (r) {
        r.checked = r.value === s.quotaMode;
      });
    }

    $('storage-usage-text').textContent = window.LPGStorage.getUsageKB() + ' KB';

    const logs = state.stockLogs.slice().sort(sortByDateDesc).slice(0, 30);
    const body = $('stock-log-body');
    if (!logs.length) {
      body.innerHTML = '<tr><td colspan="5" class="empty-inline">Belum ada riwayat pergerakan stok.</td></tr>';
      return;
    }

    const typeMap = {
      masuk: ['Masuk', 'badge-ok'],
      keluar: ['Keluar', 'badge-neutral'],
      batal: ['Batal/Retur', 'badge-warn'],
      koreksi: ['Opname', 'badge-danger']
    };
    body.innerHTML = logs.map(function (l) {
      const meta = typeMap[l.type] || ['Info', 'badge-neutral'];
      const diffTxt = l.qty > 0 ? '+' + l.qty : String(l.qty);
      return '<tr>' +
        '<td>' + esc(formatDateTime(l.createdAt)) + '</td>' +
        '<td><span class="badge ' + meta[1] + '">' + meta[0] + '</span></td>' +
        '<td><strong>' + esc(diffTxt) + '</strong></td>' +
        '<td>' + esc(l.after) + '</td>' +
        '<td>' + esc(l.note || '-') + '</td>' +
      '</tr>';
    }).join('');
  }

  function handleRestockSubmit(e) {
    e.preventDefault();
    const qty = Math.floor(Number($('restock-qty').value) || 0);
    const note = ($('restock-note').value || '').trim();
    if (qty <= 0) {
      showToast('Jumlah restok harus lebih dari 0.', 'err');
      return;
    }
    const before = state.stock;
    state.stock += qty;
    state.stockLogs.unshift({
      id: generateId('sl'),
      type: 'masuk',
      qty: qty,
      before: before,
      after: state.stock,
      note: note || 'Restok masuk',
      createdAt: new Date().toISOString()
    });
    persist();
    $('restock-qty').value = '';
    $('restock-note').value = '';
    showToast('Stok berhasil ditambah +' + qty + ' tabung.', 'ok');
    renderAll();
  }

  function handleOpnameSubmit(e) {
    e.preventDefault();
    const actual = Math.floor(Number($('opname-qty').value));
    const note = ($('opname-note').value || '').trim();
    if (isNaN(actual) || actual < 0) {
      showToast('Masukkan angka stok fisik yang valid (minimal 0).', 'err');
      return;
    }
    const before = state.stock;
    const diff = actual - before;
    state.stock = actual;
    state.stockLogs.unshift({
      id: generateId('sl'),
      type: 'koreksi',
      qty: diff,
      before: before,
      after: actual,
      note: note || 'Penyesuaian / opname fisik',
      createdAt: new Date().toISOString()
    });
    persist();
    $('opname-qty').value = '';
    $('opname-note').value = '';
    showToast('Stok fisik diperbarui menjadi ' + actual + ' tabung.', 'ok');
    renderAll();
  }

  function handleSettingsSubmit(e) {
    e.preventDefault();
    const checkedMode = document.querySelector('input[name="quotaMode"]:checked');
    state.settings = {
      storeName: ($('set-store-name').value || '').trim() || 'Pangkalan Gas LPG 3 Kg',
      storeReg: ($('set-store-reg').value || '').trim(),
      storePhone: ($('set-store-phone').value || '').trim(),
      storeAddress: ($('set-store-address').value || '').trim(),
      price: Math.max(1000, Number($('set-price').value) || 18000),
      minStock: Math.max(1, Math.floor(Number($('set-min-stock').value) || 10)),
      quotaMode: checkedMode && checkedMode.value === 'monday_reset' ? 'monday_reset' : 'rolling7',
      maskIdOnReceipt: $('set-mask-id').checked,
      receiptFooter: ($('set-receipt-footer').value || '').trim() || 'Terima kasih.'
    };
    persist();
    showToast('Pengaturan pangkalan berhasil disimpan.', 'ok');
    renderAll();
  }

  function triggerLoadDemo() {
    const apply = function () {
      state = window.LPGStorage.buildDemoState();
      selectedBuyer = null;
      persist();
      showToast('Data contoh (simulasi) berhasil dimuat!', 'ok');
      renderAll();
    };
    if (state.kkList.length > 0 || state.transactions.length > 0) {
      askConfirm(
        'Muat Data Contoh?',
        'Tindakan ini akan mengganti data saat ini dengan 9 KK contoh dan transaksi simulasi. Lanjutkan?',
        'Ya, Muat Contoh',
        'btn-primary',
        apply
      );
    } else {
      apply();
    }
  }

  function renderAll() {
    renderChrome();
    if (currentView === 'dashboard') renderDashboard();
    if (currentView === 'kasir') renderKasir();
    if (currentView === 'kk') renderKKTable();
    if (currentView === 'riwayat') renderRiwayat();
    if (currentView === 'pengaturan') renderPengaturan();
  }

  /* -------------------- Event Binding -------------------- */

  function bindEvents() {
    // Sidebar nav
    $('main-nav').addEventListener('click', function (e) {
      const btn = e.target.closest('.nav-item');
      if (btn && btn.dataset.view) switchView(btn.dataset.view);
    });
    $('btn-open-sidebar').addEventListener('click', openSidebarMobile);
    $('btn-close-sidebar').addEventListener('click', closeSidebarMobile);
    $('sidebar-backdrop').addEventListener('click', closeSidebarMobile);
    $('topbar-quick-kasir').addEventListener('click', function () { switchView('kasir'); });

    // Dashboard actions
    $('btn-banner-backup').addEventListener('click', backupJSON);
    $('btn-load-demo-home').addEventListener('click', triggerLoadDemo);
    $('btn-add-kk-home').addEventListener('click', function () { openKKModal(null); });
    document.addEventListener('click', function (e) {
      const jump = e.target.closest('[data-jump]');
      if (jump) switchView(jump.dataset.jump);

      const closeBtn = e.target.closest('[data-close-modal]');
      if (closeBtn) closeModal(closeBtn.dataset.closeModal);

      // Click outside modal content closes modal
      if (e.target.classList && e.target.classList.contains('modal-backdrop')) {
        closeModal(e.target.id);
      }
    });

    // Kasir search & delegation
    $('kasir-search-input').addEventListener('input', renderKasirSearchResults);
    $('kasir-search-clear').addEventListener('click', function () {
      $('kasir-search-input').value = '';
      selectedBuyer = null;
      renderKasirSearchResults();
      renderKasirCheckoutPanel();
      $('kasir-search-input').focus();
    });
    $('btn-kasir-add-kk').addEventListener('click', function () { openKKModal(null); });

    $('kasir-search-results').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-select-kk]');
      if (btn) selectBuyer(btn.dataset.selectKk, btn.dataset.selectNik);
    });

    $('kasir-checkout-panel').addEventListener('click', function (e) {
      const sw = e.target.closest('[data-switch-nik]');
      if (sw && selectedBuyer) {
        selectBuyer(selectedBuyer.kk.noKK, sw.dataset.switchNik);
        return;
      }
      const denom = e.target.closest('[data-cash]');
      if (denom && $('cash-input')) {
        $('cash-input').value = denom.dataset.cash;
        updateChangeDisplay();
        return;
      }
      const prevBtn = e.target.closest('#btn-show-prev-receipt');
      if (prevBtn) {
        const tx = state.transactions.find(function (t) { return t.id === prevBtn.dataset.receiptId; });
        if (tx) openReceiptModal(tx);
        return;
      }
      if (e.target.closest('#btn-clear-selected')) {
        selectedBuyer = null;
        renderKasirSearchResults();
        renderKasirCheckoutPanel();
      }
    });

    $('kasir-checkout-panel').addEventListener('input', function (e) {
      if (e.target.id === 'cash-input') updateChangeDisplay();
    });

    $('kasir-checkout-panel').addEventListener('submit', function (e) {
      if (e.target.id === 'form-checkout') handleCheckoutSubmit(e);
    });

    // KK view
    $('btn-add-kk').addEventListener('click', function () { openKKModal(null); });
    $('kk-search-input').addEventListener('input', renderKKTable);
    $('kk-filter-pills').addEventListener('click', function (e) {
      const pill = e.target.closest('.pill');
      if (!pill) return;
      kkFilter = pill.dataset.filter;
      document.querySelectorAll('#kk-filter-pills .pill').forEach(function (p) {
        p.classList.toggle('active', p === pill);
      });
      renderKKTable();
    });

    $('kk-table-body').addEventListener('click', function (e) {
      const buyBtn = e.target.closest('[data-kk-buy]');
      if (buyBtn) {
        const kk = findKK(buyBtn.dataset.kkBuy);
        if (kk && kk.anggota && kk.anggota[0]) {
          selectedBuyer = { kk: kk, member: kk.anggota[0] };
          switchView('kasir');
        }
        return;
      }
      const editBtn = e.target.closest('[data-kk-edit]');
      if (editBtn) {
        const kk = findKK(editBtn.dataset.kkEdit);
        if (kk) openKKModal(kk);
        return;
      }
      const delBtn = e.target.closest('[data-kk-del]');
      if (delBtn) {
        const noKK = delBtn.dataset.kkDel;
        const kk = findKK(noKK);
        if (!kk) return;
        const hasTx = state.transactions.some(function (t) { return t.noKK === noKK; });
        askConfirm(
          'Hapus Data KK?',
          'Hapus KK ' + noKK + ' (' + kk.namaKepala + ')?' + (hasTx ? ' Riwayat transaksi lama tetap tersimpan agar laporan keuangan akurat.' : ''),
          'Ya, Hapus',
          'btn-danger',
          function () {
            state.kkList = state.kkList.filter(function (k) { return k.noKK !== noKK; });
            if (selectedBuyer && selectedBuyer.kk.noKK === noKK) selectedBuyer = null;
            persist();
            showToast('Data KK berhasil dihapus.', 'ok');
            renderAll();
          }
        );
      }
    });

    // KK modal form
    $('kk-no').addEventListener('input', updateKKDigitCounter);
    $('btn-add-member-row').addEventListener('click', function () { addMemberRow(null); });
    $('kk-members-list').addEventListener('input', function (e) {
      if (e.target.classList.contains('m-nik')) {
        e.target.value = onlyDigits(e.target.value, 16);
      }
    });
    $('kk-members-list').addEventListener('click', function (e) {
      if (e.target.closest('.btn-rem-member')) {
        const rows = $('kk-members-list').querySelectorAll('.member-row');
        if (rows.length <= 1) {
          showKKFormError('Minimal harus ada 1 anggota NIK di dalam KK.');
          return;
        }
        e.target.closest('.member-row').remove();
      }
    });
    $('form-kk').addEventListener('submit', handleKKSubmit);

    // Riwayat view
    $('hist-search-input').addEventListener('input', renderRiwayat);
    $('hist-period-filter').addEventListener('change', renderRiwayat);
    $('hist-status-filter').addEventListener('change', renderRiwayat);
    $('hist-date-from').addEventListener('change', renderRiwayat);
    $('hist-date-to').addEventListener('change', renderRiwayat);
    $('btn-export-csv').addEventListener('click', exportCSV);
    $('btn-backup-json').addEventListener('click', backupJSON);
    $('btn-restore-json').addEventListener('click', function () { $('restore-file-input').click(); });

    $('hist-table-body').addEventListener('click', function (e) {
      const rBtn = e.target.closest('[data-tx-receipt]');
      if (rBtn) {
        const tx = state.transactions.find(function (t) { return t.id === rBtn.dataset.txReceipt; });
        if (tx) openReceiptModal(tx);
        return;
      }
      const vBtn = e.target.closest('[data-tx-void]');
      if (vBtn) openVoidModal(vBtn.dataset.txVoid);
    });

    // Receipt modal
    $('btn-print-struk').addEventListener('click', function () { window.print(); });
    $('btn-copy-wa').addEventListener('click', function () {
      if (!activeReceiptTx) return;
      const text = buildReceiptWaText(activeReceiptTx);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          showToast('Teks struk WhatsApp disalin ke clipboard.', 'ok');
        }).catch(function () {
          fallbackCopy(text);
        });
      } else {
        fallbackCopy(text);
      }
    });

    // Void modal
    $('form-void').addEventListener('submit', handleVoidSubmit);

    // Pengaturan view
    $('form-restock').addEventListener('submit', handleRestockSubmit);
    $('form-opname').addEventListener('submit', handleOpnameSubmit);
    $('form-settings').addEventListener('submit', handleSettingsSubmit);
    $('btn-set-backup').addEventListener('click', backupJSON);
    $('btn-set-restore').addEventListener('click', function () { $('restore-file-input').click(); });
    $('btn-set-demo').addEventListener('click', triggerLoadDemo);
    $('btn-set-reset').addEventListener('click', function () {
      askConfirm(
        'Hapus Semua Data?',
        'Seluruh data KK, NIK, riwayat transaksi, log stok, dan pengaturan akan dihapus permanen dari browser ini. Pastikan Anda sudah Backup JSON!',
        'Hapus Permanen',
        'btn-danger',
        function () {
          state = window.LPGStorage.defaultState();
          selectedBuyer = null;
          persist();
          showToast('Semua data berhasil dikosongkan.', 'warn');
          renderAll();
        }
      );
    });

    // Confirm modal ok
    $('modal-confirm-ok').addEventListener('click', function () {
      const fn = pendingConfirmFn;
      closeModal('modal-confirm');
      if (typeof fn === 'function') fn();
    });

    // Restore file input
    $('restore-file-input').addEventListener('change', function (e) {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        try {
          const parsed = JSON.parse(String(reader.result || ''));
          const check = window.LPGStorage.validateBackupObject(parsed);
          if (!check.ok) {
            showToast(check.error, 'err');
            return;
          }
          pendingRestoreState = check.state;
          const sum = check.summary;
          $('restore-preview-summary').innerHTML =
            '<div class="side-stat"><span>Data KK</span><strong>' + sum.kkCount + ' KK</strong></div>' +
            '<div class="side-stat"><span>Total NIK</span><strong>' + sum.nikCount + ' NIK</strong></div>' +
            '<div class="side-stat"><span>Riwayat Transaksi</span><strong>' + sum.txCount + ' transaksi</strong></div>' +
            '<div class="side-stat"><span>Stok Tersedia</span><strong>' + sum.stock + ' tabung</strong></div>' +
            (sum.exportedAt ? '<div class="side-stat"><span>Tanggal Backup</span><strong>' + esc(formatDateTime(sum.exportedAt)) + '</strong></div>' : '');
          openModal('modal-restore');
        } catch (err) {
          showToast('File bukan JSON yang valid.', 'err');
        }
      };
      reader.readAsText(file);
    });

    $('btn-confirm-restore').addEventListener('click', function () {
      if (!pendingRestoreState) return;
      state = pendingRestoreState;
      pendingRestoreState = null;
      selectedBuyer = null;
      persist();
      closeModal('modal-restore');
      showToast('Data backup berhasil di-restore!', 'ok');
      renderAll();
    });

    // Cross-tab sync
    window.addEventListener('storage', function (e) {
      if (e.key === window.LPGStorage.STORAGE_KEY) {
        state = window.LPGStorage.load();
        renderAll();
        showToast('Data disinkronkan dari tab lain.', 'ok');
      }
    });

    // Keyboard Escape closes top modal
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        ['modal-confirm', 'modal-restore', 'modal-void', 'modal-struk', 'modal-kk'].forEach(function (id) {
          if (!$(id).hidden) closeModal(id);
        });
      }
    });
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast('Teks struk WhatsApp disalin.', 'ok');
    } catch (e) {
      showToast('Gagal menyalin otomatis. Salin manual dari struk.', 'warn');
    }
    ta.remove();
  }

  /* -------------------- Init -------------------- */

  function init() {
    if (!window.LPGStorage.isStorageAvailable()) {
      $('storage-error-banner').hidden = false;
    }
    bindEvents();
    renderAll();
  }

  init();
})();
