/* =====================================================================
   storage.js — Persistence Layer (localStorage v1)
   Dirancang agar siap langsung jalan di GitHub Pages (tanpa server/API key),
   sekaligus mudah dimigrasikan ke Firebase Firestore di masa mendatang.
   ===================================================================== */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'pangkalan_lpg3kg_v1';
  const SCHEMA_VERSION = 1;

  function defaultSettings() {
    return {
      storeName: 'Pangkalan Gas LPG 3 Kg',
      storeReg: '',
      storePhone: '',
      storeAddress: '',
      price: 18000,
      minStock: 10,
      quotaMode: 'rolling7', // 'rolling7' | 'monday_reset'
      maskIdOnReceipt: false,
      receiptFooter: 'Terima kasih. LPG 3 Kg bersubsidi khusus warga berhak.'
    };
  }

  function defaultState() {
    return {
      version: SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      settings: defaultSettings(),
      stock: 0,
      kkList: [],
      transactions: [],
      stockLogs: []
    };
  }

  function isStorageAvailable() {
    try {
      const testKey = '__lpg_test__';
      global.localStorage.setItem(testKey, '1');
      global.localStorage.removeItem(testKey);
      return true;
    } catch (e) {
      return false;
    }
  }

  function sanitizeState(raw) {
    const base = defaultState();
    if (!raw || typeof raw !== 'object') return base;

    const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    base.settings = {
      storeName: String(s.storeName || base.settings.storeName).trim(),
      storeReg: String(s.storeReg || '').trim(),
      storePhone: String(s.storePhone || '').trim(),
      storeAddress: String(s.storeAddress || '').trim(),
      price: Math.max(1000, Number(s.price) || base.settings.price),
      minStock: Math.max(1, Math.floor(Number(s.minStock) || base.settings.minStock)),
      quotaMode: s.quotaMode === 'monday_reset' ? 'monday_reset' : 'rolling7',
      maskIdOnReceipt: Boolean(s.maskIdOnReceipt),
      receiptFooter: String(s.receiptFooter || base.settings.receiptFooter).trim()
    };

    base.stock = Math.max(0, Math.floor(Number(raw.stock) || 0));
    base.kkList = Array.isArray(raw.kkList) ? raw.kkList : [];
    base.transactions = Array.isArray(raw.transactions) ? raw.transactions : [];
    base.stockLogs = Array.isArray(raw.stockLogs) ? raw.stockLogs : [];
    base.updatedAt = raw.updatedAt || new Date().toISOString();
    return base;
  }

  function load() {
    if (!isStorageAvailable()) return defaultState();
    try {
      const text = global.localStorage.getItem(STORAGE_KEY);
      if (!text) return defaultState();
      return sanitizeState(JSON.parse(text));
    } catch (e) {
      console.error('Gagal membaca localStorage:', e);
      return defaultState();
    }
  }

  function save(state) {
    if (!isStorageAvailable()) return { ok: false, error: 'localStorage diblokir browser' };
    try {
      state.version = SCHEMA_VERSION;
      state.updatedAt = new Date().toISOString();
      const serialized = JSON.stringify(state);
      global.localStorage.setItem(STORAGE_KEY, serialized);
      return { ok: true, bytes: serialized.length };
    } catch (e) {
      console.error('Gagal menyimpan localStorage:', e);
      return { ok: false, error: e && e.message ? e.message : 'Penyimpanan penuh' };
    }
  }

  function getUsageKB() {
    if (!isStorageAvailable()) return 0;
    try {
      const text = global.localStorage.getItem(STORAGE_KEY) || '';
      return Math.round((text.length * 2) / 1024 * 10) / 10;
    } catch (e) {
      return 0;
    }
  }

  function validateBackupObject(obj) {
    if (!obj || typeof obj !== 'object') {
      return { ok: false, error: 'Format JSON tidak valid.' };
    }
    if (!Array.isArray(obj.kkList) || !Array.isArray(obj.transactions)) {
      return { ok: false, error: 'Struktur backup tidak lengkap (kkList / transactions tidak ditemukan).' };
    }
    const clean = sanitizeState(obj);
    return {
      ok: true,
      state: clean,
      summary: {
        kkCount: clean.kkList.length,
        nikCount: clean.kkList.reduce((acc, k) => acc + (Array.isArray(k.anggota) ? k.anggota.length : 0), 0),
        txCount: clean.transactions.length,
        stock: clean.stock,
        exportedAt: obj.exportedAt || obj.updatedAt || null
      }
    };
  }

  function pad(n, len) {
    return String(n).padStart(len, '0');
  }

  function buildDemoState() {
    const now = Date.now();
    const hour = 60 * 60 * 1000;
    const day = 24 * hour;

    const kkList = [
      {
        noKK: '3201011205180001',
        namaKepala: 'Budi Santoso',
        alamat: 'Jl. Melati No. 12, RT 01/RW 02',
        noHP: '081234560001',
        anggota: [
          { nik: '3201011504850001', nama: 'Budi Santoso', hubungan: 'Kepala Keluarga' },
          { nik: '3201015208880002', nama: 'Siti Aminah', hubungan: 'Istri' },
          { nik: '3201011002120003', nama: 'Rizky Pratama', hubungan: 'Anak' }
        ],
        createdAt: new Date(now - 30 * day).toISOString()
      },
      {
        noKK: '3201011408190002',
        namaKepala: 'Slamet Riyadi',
        alamat: 'Jl. Kenanga No. 5, RT 02/RW 02',
        noHP: '081234560002',
        anggota: [
          { nik: '3201010506790004', nama: 'Slamet Riyadi', hubungan: 'Kepala Keluarga' },
          { nik: '3201014809820005', nama: 'Wahyuni', hubungan: 'Istri' }
        ],
        createdAt: new Date(now - 28 * day).toISOString()
      },
      {
        noKK: '3201012203200003',
        namaKepala: 'Hendra Wijaya',
        alamat: 'Gg. Mawar II No. 8, RT 03/RW 01',
        noHP: '081234560003',
        anggota: [
          { nik: '3201011911900006', nama: 'Hendra Wijaya', hubungan: 'Kepala Keluarga' },
          { nik: '3201016103920007', nama: 'Dewi Lestari', hubungan: 'Istri' }
        ],
        createdAt: new Date(now - 26 * day).toISOString()
      },
      {
        noKK: '3201010701170004',
        namaKepala: 'Agus Setiawan',
        alamat: 'Jl. Flamboyan No. 21, RT 04/RW 02',
        noHP: '081234560004',
        anggota: [
          { nik: '3201011402810008', nama: 'Agus Setiawan', hubungan: 'Kepala Keluarga' },
          { nik: '3201015505840009', nama: 'Rina Marlina', hubungan: 'Istri' }
        ],
        createdAt: new Date(now - 25 * day).toISOString()
      },
      {
        noKK: '3201011910160005',
        namaKepala: 'Suparno',
        alamat: 'Jl. Dahlia No. 3, RT 01/RW 03',
        noHP: '081234560005',
        anggota: [
          { nik: '3201010203700010', nama: 'Suparno', hubungan: 'Kepala Keluarga' },
          { nik: '3201014407730011', nama: 'Sri Rahayu', hubungan: 'Istri' }
        ],
        createdAt: new Date(now - 22 * day).toISOString()
      },
      {
        noKK: '3201013004210006',
        namaKepala: 'Dedi Kurniawan',
        alamat: 'Jl. Anggrek No. 17, RT 02/RW 03',
        noHP: '081234560006',
        anggota: [
          { nik: '3201012808930012', nama: 'Dedi Kurniawan', hubungan: 'Kepala Keluarga' },
          { nik: '3201016712950013', nama: 'Nadia Putri', hubungan: 'Istri' }
        ],
        createdAt: new Date(now - 20 * day).toISOString()
      },
      {
        noKK: '3201011109150007',
        namaKepala: 'Joko Susilo',
        alamat: 'Jl. Kamboja No. 9, RT 03/RW 03',
        noHP: '081234560007',
        anggota: [
          { nik: '3201011201760014', nama: 'Joko Susilo', hubungan: 'Kepala Keluarga' },
          { nik: '3201015011790015', nama: 'Endang Sri', hubungan: 'Istri' }
        ],
        createdAt: new Date(now - 18 * day).toISOString()
      },
      {
        noKK: '3201012506220008',
        namaKepala: 'Rudi Hartono',
        alamat: 'Jl. Teratai No. 14, RT 04/RW 01',
        noHP: '081234560008',
        anggota: [
          { nik: '3201010909870016', nama: 'Rudi Hartono', hubungan: 'Kepala Keluarga' },
          { nik: '3201015304890017', nama: 'Fitri Handayani', hubungan: 'Istri' }
        ],
        createdAt: new Date(now - 15 * day).toISOString()
      },
      {
        noKK: '3201010812140009',
        namaKepala: 'Taufik Hidayat',
        alamat: 'Gg. Cempaka No. 6, RT 01/RW 01',
        noHP: '081234560009',
        anggota: [
          { nik: '3201012106820018', nama: 'Taufik Hidayat', hubungan: 'Kepala Keluarga' },
          { nik: '3201016402860019', nama: 'Yuni Astuti', hubungan: 'Istri' }
        ],
        createdAt: new Date(now - 12 * day).toISOString()
      }
    ];

    const price = 18000;
    function mkNota(ts, seq) {
      const d = new Date(ts);
      return 'LPG-' + String(d.getFullYear()).slice(-2) + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2) + '-' + pad(seq, 4);
    }

    // Semua transaksi contoh tetap mematuhi aturan ketat 1 tabung/minggu/KK
    const transactions = [
      {
        id: 'tx-demo-1',
        nota: mkNota(now - 1 * hour, 2),
        createdAt: new Date(now - 1 * hour).toISOString(),
        noKK: kkList[0].noKK,
        namaKepala: kkList[0].namaKepala,
        nik: kkList[0].anggota[1].nik,
        namaPembeli: kkList[0].anggota[1].nama,
        hubungan: kkList[0].anggota[1].hubungan,
        qty: 1,
        price,
        total: price,
        cash: 20000,
        change: 2000,
        note: 'Pembelian rutin (atas nama istri)',
        status: 'sukses'
      },
      {
        id: 'tx-demo-2',
        nota: mkNota(now - 1 * day - 2 * hour, 1),
        createdAt: new Date(now - 1 * day - 2 * hour).toISOString(),
        noKK: kkList[1].noKK,
        namaKepala: kkList[1].namaKepala,
        nik: kkList[1].anggota[0].nik,
        namaPembeli: kkList[1].anggota[0].nama,
        hubungan: kkList[1].anggota[0].hubungan,
        qty: 1,
        price,
        total: price,
        cash: 50000,
        change: 32000,
        note: '',
        status: 'sukses'
      },
      {
        id: 'tx-demo-3',
        nota: mkNota(now - 2 * day - 1 * hour, 1),
        createdAt: new Date(now - 2 * day - 1 * hour).toISOString(),
        noKK: kkList[2].noKK,
        namaKepala: kkList[2].namaKepala,
        nik: kkList[2].anggota[0].nik,
        namaPembeli: kkList[2].anggota[0].nama,
        hubungan: kkList[2].anggota[0].hubungan,
        qty: 1,
        price,
        total: price,
        cash: 20000,
        change: 2000,
        note: '',
        status: 'sukses'
      },
      {
        id: 'tx-demo-4',
        nota: mkNota(now - 3 * day - 3 * hour, 1),
        createdAt: new Date(now - 3 * day - 3 * hour).toISOString(),
        noKK: kkList[3].noKK,
        namaKepala: kkList[3].namaKepala,
        nik: kkList[3].anggota[1].nik,
        namaPembeli: kkList[3].anggota[1].nama,
        hubungan: kkList[3].anggota[1].hubungan,
        qty: 1,
        price,
        total: price,
        cash: 18000,
        change: 0,
        note: 'Uang pas',
        status: 'sukses'
      },
      {
        id: 'tx-demo-5',
        nota: mkNota(now - 4 * day - 2 * hour, 1),
        createdAt: new Date(now - 4 * day - 2 * hour).toISOString(),
        noKK: kkList[4].noKK,
        namaKepala: kkList[4].namaKepala,
        nik: kkList[4].anggota[0].nik,
        namaPembeli: kkList[4].anggota[0].nama,
        hubungan: kkList[4].anggota[0].hubungan,
        qty: 1,
        price,
        total: price,
        cash: 20000,
        change: 2000,
        note: '',
        status: 'sukses'
      },
      {
        id: 'tx-demo-6',
        nota: mkNota(now - 5 * day - 4 * hour, 1),
        createdAt: new Date(now - 5 * day - 4 * hour).toISOString(),
        noKK: kkList[5].noKK,
        namaKepala: kkList[5].namaKepala,
        nik: kkList[5].anggota[0].nik,
        namaPembeli: kkList[5].anggota[0].nama,
        hubungan: kkList[5].anggota[0].hubungan,
        qty: 1,
        price,
        total: price,
        cash: 20000,
        change: 2000,
        note: '',
        status: 'batal',
        cancelledAt: new Date(now - 5 * day - 3 * hour).toISOString(),
        cancelReason: 'Salah pilih pembeli (simulasi void)'
      },
      {
        id: 'tx-demo-7',
        nota: mkNota(now - 8 * day, 1),
        createdAt: new Date(now - 8 * day).toISOString(),
        noKK: kkList[6].noKK,
        namaKepala: kkList[6].namaKepala,
        nik: kkList[6].anggota[0].nik,
        namaPembeli: kkList[6].anggota[0].nama,
        hubungan: kkList[6].anggota[0].hubungan,
        qty: 1,
        price,
        total: price,
        cash: 20000,
        change: 2000,
        note: 'Sudah lewat 7 hari — boleh beli lagi',
        status: 'sukses'
      }
    ];

    const stockLogs = [
      { id: 'sl-demo-1', type: 'masuk',  qty: 50, before: 0,  after: 50, note: 'Stok awal kiriman agen (simulasi)', createdAt: new Date(now - 10 * day).toISOString() },
      { id: 'sl-demo-2', type: 'keluar', qty: -1, before: 50, after: 49, note: 'Penjualan ' + transactions[6].nota, createdAt: transactions[6].createdAt },
      { id: 'sl-demo-3', type: 'keluar', qty: -1, before: 49, after: 48, note: 'Penjualan ' + transactions[5].nota, createdAt: transactions[5].createdAt },
      { id: 'sl-demo-4', type: 'batal',  qty: 1,  before: 48, after: 49, note: 'Pembatalan ' + transactions[5].nota, createdAt: transactions[5].cancelledAt },
      { id: 'sl-demo-5', type: 'keluar', qty: -1, before: 49, after: 48, note: 'Penjualan ' + transactions[4].nota, createdAt: transactions[4].createdAt },
      { id: 'sl-demo-6', type: 'keluar', qty: -1, before: 48, after: 47, note: 'Penjualan ' + transactions[3].nota, createdAt: transactions[3].createdAt },
      { id: 'sl-demo-7', type: 'keluar', qty: -1, before: 47, after: 46, note: 'Penjualan ' + transactions[2].nota, createdAt: transactions[2].createdAt },
      { id: 'sl-demo-8', type: 'keluar', qty: -1, before: 46, after: 45, note: 'Penjualan ' + transactions[1].nota, createdAt: transactions[1].createdAt },
      { id: 'sl-demo-9', type: 'keluar', qty: -1, before: 45, after: 44, note: 'Penjualan ' + transactions[0].nota, createdAt: transactions[0].createdAt }
    ];

    return {
      version: SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      settings: Object.assign(defaultSettings(), {
        storeName: 'Pangkalan LPG 3 Kg (Contoh)',
        storeReg: 'SIM-001',
        storePhone: '081234567890',
        storeAddress: 'Jl. Contoh Raya No. 10'
      }),
      stock: 44,
      kkList,
      transactions,
      stockLogs
    };
  }

  global.LPGStorage = {
    STORAGE_KEY,
    SCHEMA_VERSION,
    isStorageAvailable,
    defaultSettings,
    defaultState,
    load,
    save,
    getUsageKB,
    validateBackupObject,
    buildDemoState
  };
})(window);
