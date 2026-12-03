# Kas BGR

Aplikasi Android untuk admin Bale Gotong Royong RT 02 RW 27.

Jalankan versi server SIKERT yang memuat route `/api/bgr-mobile`. URL bawaan adalah `http://iwk.gerdik.my.id` dan username bawaan adalah `admin`. Alamat bisa diganti dari layar login. Gunakan `--dart-define=BGR_SERVER_URL=https://alamat-server` untuk mengganti bawaan saat build. Sesi disimpan terenkripsi melalui Android Keystore dan dipulihkan saat aplikasi dibuka. Logout menghapus sesi tersimpan. Server memperpanjang sesi saat dipulihkan, dengan masa berlaku hingga 30 hari.

Tab Kas menerima debet dan kredit, termasuk kredit minus. Tab Donasi menyimpan rincian donatur. Donasi baru Periode 2 melalui aplikasi menambah nominal baris Debet **Donasi Gelombang 2** di rekap dan ekspor. Baris itu perlu tersedia di kas BGR. Donasi lama dan impor JSON tetap memakai nominal pembukuan yang sudah ada. Saat mengedit transaksi Gelombang 2 yang tertaut dari web, kolom nominal berisi nominal dasarnya.

Untuk membuat APK yang bisa dipasang langsung, jalankan `flutter build apk --release` dari folder ini. APK ada di `build/app/outputs/flutter-apk/app-release.apk`. Konfigurasi proyek memakai kunci debug untuk instalasi langsung.
