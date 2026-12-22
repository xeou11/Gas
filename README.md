# Pangkalan Gas LPG 3 Kg — Web Kasir & Kontrol Kuota KK

Aplikasi web statis (HTML, CSS, JavaScript murni tanpa proses build) untuk pencatatan penjualan **Gas LPG 3 Kg** dengan pembatasan ketat **1 tabung per 1 minggu per Kartu Keluarga (lintas seluruh NIK anggota di dalam KK tersebut)**.

Dirancang **siap langsung di-upload ke GitHub & GitHub Pages** sebagai versi sementara berbasis penyimpanan lokal (`localStorage`), lengkap dengan **Backup/Restore JSON** dan **Export CSV**, serta struktur modular yang siap ditingkatkan ke **Firebase Firestore** nanti.

## Fitur Utama

- **Pembatasan Kuota Ketat (1 Gas / 1 Minggu / KK)**
  - Pembelian atas nama NIK siapa pun (Kepala Keluarga, istri, anak, dll.) akan otomatis memeriksa kuota **Kartu Keluarga (`noKK`)** yang sama.
  - Dua mode siklus reset yang dapat dipilih di menu **Pengaturan**:
    - **Rolling 7 Hari** — kuota kembali tepat 7 × 24 jam setelah waktu pembelian terakhir KK.
    - **Reset Setiap Hari Senin (00:00)** — siklus minggu kalender Senin s.d. Minggu.
  - Panel penolakan berwarna merah menampilkan pembeli sebelumnya, NIK, nomor nota, waktu pembelian, dan hitung mundur waktu tunggu.
- **Dashboard & Grafik 7 Hari** — ringkasan stok, penjualan minggu ini, omzet hari ini, total KK/NIK, grafik batang SVG (tanpa library eksternal), dan tombol **Muat Data Contoh (Simulasi)**.
- **Transaksi Kasir & Struk Digital** — pencarian cepat KK/NIK/nama, daftar cepat KK baru langsung dari kasir, kalkulator uang kembalian, **cetak struk thermal 58mm/80mm**, dan tombol **Salin Teks WA**.
- **Data KK & NIK** — validasi wajib 16 digit angka serta pencegahan duplikasi NIK baik di dalam satu KK maupun **lintas KK lain**.
- **Riwayat Transaksi & Laporan** — filter periode & status, pembatalan transaksi (**void**) yang otomatis mengembalikan `+1` stok & membuka kuota KK, **Export CSV** (ramah Excel/UTF-8 BOM), dan **Backup/Restore JSON**.
- **Stok & Pengaturan** — restok masuk, koreksi opname fisik, log pergerakan stok, profil pangkalan, harga satuan, ambang stok menipis, serta opsi **samarkan sebagian digit NIK/KK di struk**.

## Struktur File Repository

```text
.
├── index.html                  # Halaman utama aplikasi (SPA)
├── css/
│   └── style.css               # Tampilan responsif & CSS cetak struk thermal
├── js/
│   ├── storage.js              # Layer penyimpanan localStorage + validasi backup + data contoh
│   └── app.js                  # Logika dashboard, kasir, kuota KK/NIK, laporan, & pengaturan
├── .nojekyll                   # Memastikan GitHub Pages menyajikan semua file statis apa adanya
├── .gitignore                  # Mencegah kredensial & backup data warga asli ikut ter-commit
├── firebase-config.example.js  # Template konfigurasi opsional untuk migrasi cloud nanti
├── LICENSE                     # Lisensi MIT
└── README.md                   # Dokumentasi ini
```

## Penting: Penyimpanan Sementara (`localStorage`) & Privasi Data

- Pada mode **GitHub Pages (sementara)**, seluruh data disimpan di **`localStorage` browser perangkat Anda** — tidak ada server dan tidak ada data KK/NIK warga yang dikirim ke repository GitHub publik.
- Jika browser dibersihkan atau Anda membuka web dari HP/laptop lain, data tidak otomatis berpindah. Gunakan tombol **Backup JSON** secara rutin, lalu **Restore JSON** di perangkat lain.
- **Jangan upload file `backup-*.json` atau `laporan-*.csv` asli ke GitHub publik** (sudah diblokir otomatis oleh `.gitignore`).

## Cara Upload & Aktifkan di GitHub Pages

1. Buat repository baru di GitHub (misal `pangkalan-lpg-3kg`).
2. Upload seluruh isi folder ini ke root repository (pastikan `index.html` berada di tingkat paling atas, bukan di dalam subfolder).
3. Buka tab **Settings** → **Pages**.
4. Pada bagian **Build and deployment**: pilih Source **Deploy from a branch**, Branch **`main`**, folder **`/ (root)`**, lalu klik **Save**.
5. Tunggu 1–2 menit hingga tautan GitHub Pages aktif (`https://USERNAME.github.io/pangkalan-lpg-3kg/`).

## Menjalankan Secara Lokal

Cukup klik dua kali file `index.html` di komputer Anda — aplikasi langsung berjalan karena tidak memakai ES Module atau proses build (`npm`/`bundler`).

## Rencana Upgrade ke Cloud (Firebase Firestore)

Jika nanti ingin data tersinkronisasi real-time antar beberapa HP/perangkat kasir:
1. Buat project Firebase dan aktifkan **Firestore** serta **Firebase Authentication** (wajib login agar data NIK/KK warga tidak terbuka publik).
2. Salin `firebase-config.example.js` menjadi `firebase-config.js` (otomatis diabaikan `.gitignore`).
3. Sesuaikan adapter penyimpanan pada `js/storage.js` agar membaca/menulis ke koleksi Firestore.
