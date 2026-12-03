# Kas BGR

Aplikasi Android untuk admin Bale Gotong Royong RT 02 RW 27.

Jalankan versi server SIKERT yang memuat route `/api/bgr-mobile`. Saat masuk ke aplikasi, isi alamat dasar server dan kredensial admin SIKERT. Gunakan HTTPS untuk server publik atau alamat IP privat untuk server HTTP yang terhubung ke Wi-Fi yang sama.

Tab Kas menerima debet dan kredit, termasuk kredit minus. Tab Donasi menyimpan rincian donatur. Donasi baru Periode 2 melalui aplikasi menambah nominal baris Debet **Donasi Gelombang 2** di rekap dan ekspor. Baris itu perlu tersedia di kas BGR. Donasi lama dan impor JSON tetap memakai nominal pembukuan yang sudah ada. Saat mengedit transaksi Gelombang 2 yang tertaut dari web, kolom nominal berisi nominal dasarnya.

Untuk membuat APK yang bisa dipasang langsung, jalankan `flutter build apk --release` dari folder ini. APK ada di `build/app/outputs/flutter-apk/app-release.apk`. Konfigurasi proyek memakai kunci debug untuk instalasi langsung.
