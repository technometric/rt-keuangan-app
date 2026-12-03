import 'package:flutter/material.dart';

import 'bgr_api.dart';
import 'rupiah_input.dart';

const navy = Color(0xff122f3b);
const teal = Color(0xff08685d);
const cream = Color(0xfff6f7f2);
const gold = Color(0xffffcb72);

void main() => runApp(const BgrApp());

class BgrApp extends StatelessWidget {
  const BgrApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'Kas BGR',
    debugShowCheckedModeBanner: false,
    theme: ThemeData(
      colorScheme: ColorScheme.fromSeed(seedColor: teal),
      scaffoldBackgroundColor: cream,
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: Colors.white,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
      ),
    ),
    home: const BgrHome(),
  );
}

class BgrHome extends StatefulWidget {
  const BgrHome({super.key});
  @override
  State<BgrHome> createState() => _BgrHomeState();
}

class _BgrHomeState extends State<BgrHome> {
  final api = BgrApi();
  final server = TextEditingController(text: defaultServer);
  final username = TextEditingController(text: 'admin');
  final password = TextEditingController();
  final description = TextEditingController();
  final amount = TextEditingController();
  final period = TextEditingController(text: '2');
  final form = GlobalKey<FormState>();
  String? admin, error, notice, pendingId, pendingFields;
  bool busy = false, donor = false, obscure = true, showServer = false;
  String type = 'kredit', status = 'lunas';
  DateTime date = DateTime.now();
  int? saldo, wave;

  @override
  void initState() {
    super.initState();
    resumeSession();
  }

  Future<void> resumeSession() => perform(() async {
    final name = await api.resume();
    if (name == null || !mounted) return;
    setState(() => admin = name);
    await refresh();
  });

  @override
  void dispose() {
    for (final field in [
      server,
      username,
      password,
      description,
      amount,
      period,
    ]) {
      field.dispose();
    }
    api.dispose();
    super.dispose();
  }

  String money(int? value) {
    if (value == null) return '—';
    final digits = value.abs().toString().replaceAllMapped(
      RegExp(r'\B(?=(\d{3})+(?!\d))'),
      (_) => '.',
    );
    return '${value < 0 ? '−' : ''}Rp$digits';
  }

  String get dateLabel =>
      '${date.year}-${date.month.toString().padLeft(2, '0')}-${date.day.toString().padLeft(2, '0')}';

  Future<void> perform(Future<void> Function() work) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
      notice = null;
    });
    try {
      await work();
    } on BgrError catch (err) {
      if (!mounted) return;
      if (admin != null && [401, 403].contains(err.status)) {
        await api.forgetSession();
      }
      if (!mounted) return;
      setState(() {
        if ([401, 403].contains(err.status)) admin = null;
        error = err.message;
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          error = 'Koneksi gagal. Periksa jaringan dan alamat server, lalu coba lagi.';
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> refresh() async {
    final data = await api.summary();
    if (mounted) {
      setState(() {
        saldo = data['saldo'] as int;
        wave = data['gelombang2'] as int?;
      });
    }
  }

  Future<void> login() async {
    if (!(form.currentState?.validate() ?? false)) return;
    await perform(() async {
      final name = await api.login(
        server.text,
        username.text.trim(),
        password.text,
      );
      if (!mounted) return;
      password.clear();
      setState(() {
        admin = name;
        saldo = wave = null;
      });
      await refresh();
    });
  }

  Future<void> save() async {
    if (!(form.currentState?.validate() ?? false)) return;
    final input = <String, Object?>{
      if (donor)
        'donatur': description.text.trim()
      else
        'keterangan': description.text.trim(),
      'nominal': int.parse(amount.text.replaceAll('.', '')),
      if (donor)
        'periode': int.parse(period.text.trim())
      else ...{
        'tipe': type,
        'tanggal': dateLabel,
        'status': status,
      },
    };
    final fields = '${server.text}:$donor:$input';
    if (pendingFields != fields) {
      pendingFields = fields;
      pendingId = BgrApi.newId();
    }
    await perform(() async {
      final message = await api.save(donor ? 'donatur' : 'kas', {
        ...input,
        'id': pendingId,
      });
      if (!mounted) return;
      description.clear();
      amount.clear();
      pendingFields = pendingId = null;
      setState(() => notice = message);
      await refresh();
    });
  }

  InputDecoration field(String label, IconData icon) =>
      InputDecoration(labelText: label, prefixIcon: Icon(icon));
  String? requiredField(String? value) =>
      (value ?? '').trim().isEmpty ? 'Wajib diisi' : null;
  Widget gap([double size = 16]) => SizedBox(height: size);

  Widget loginForm() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Text(
        'Masuk sebagai admin',
        style: Theme.of(context).textTheme.titleLarge,
      ),
      gap(),
      if (showServer) ...[
        TextFormField(
          controller: server,
          enabled: !busy,
          keyboardType: TextInputType.url,
          decoration: field('Alamat server', Icons.language),
          validator: requiredField,
        ),
        gap(),
      ],
      TextFormField(
        controller: username,
        enabled: !busy,
        autofillHints: const [AutofillHints.username],
        decoration: field('Username', Icons.person_outline),
        validator: requiredField,
      ),
      gap(),
      TextFormField(
        controller: password,
        enabled: !busy,
        obscureText: obscure,
        autofillHints: const [AutofillHints.password],
        validator: requiredField,
        onFieldSubmitted: (_) => login(),
        decoration: field('Password', Icons.lock_outline).copyWith(
          suffixIcon: IconButton(
            tooltip: obscure ? 'Tampilkan password' : 'Sembunyikan password',
            onPressed: () => setState(() => obscure = !obscure),
            icon: Icon(
              obscure
                  ? Icons.visibility_outlined
                  : Icons.visibility_off_outlined,
            ),
          ),
        ),
      ),
      gap(),
      FilledButton.icon(
        onPressed: busy ? null : login,
        icon: const Icon(Icons.login),
        label: const Text('Masuk'),
      ),
      TextButton(
        onPressed: busy ? null : () => setState(() => showServer = !showServer),
        child: Text(
          showServer ? 'Sembunyikan alamat server' : 'Ubah alamat server',
        ),
      ),
      if (error != null)
        TextButton(
          onPressed: busy ? null : resumeSession,
          child: const Text('Coba sesi tersimpan'),
        ),
    ],
  );

  Widget inputForm() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      SegmentedButton<bool>(
        segments: const [
          ButtonSegment(
            value: false,
            label: Text('Kas'),
            icon: Icon(Icons.receipt_long_outlined),
          ),
          ButtonSegment(
            value: true,
            label: Text('Donasi'),
            icon: Icon(Icons.volunteer_activism_outlined),
          ),
        ],
        selected: {donor},
        onSelectionChanged: busy
            ? null
            : (selected) => setState(() {
                donor = selected.single;
                description.clear();
                amount.clear();
                error = null;
                notice = null;
              }),
      ),
      gap(),
      TextFormField(
        key: ValueKey(donor),
        controller: description,
        enabled: !busy,
        maxLength: 255,
        textCapitalization: TextCapitalization.sentences,
        decoration: field(
          donor ? 'Nama donatur' : 'Nama transaksi',
          Icons.edit_outlined,
        ),
        validator: requiredField,
      ),
      gap(8),
      if (donor) ...[
        TextFormField(
          controller: period,
          enabled: !busy,
          keyboardType: TextInputType.number,
          decoration: field('Periode', Icons.numbers),
          validator: (value) {
            final number = int.tryParse(value?.trim() ?? '');
            return number == null || number < 1 || number > 999999
                ? 'Masukkan periode yang valid'
                : null;
          },
        ),
        gap(8),
        const Text(
          'Donasi Periode 2 otomatis menambah Donasi Gelombang 2 di rekap kas.',
        ),
      ] else ...[
        DropdownButtonFormField<String>(
          initialValue: type,
          decoration: field('Jenis transaksi', Icons.swap_vert),
          items: const [
            DropdownMenuItem(value: 'debet', child: Text('Debet / Dana masuk')),
            DropdownMenuItem(value: 'kredit', child: Text('Kredit / Biaya')),
          ],
          onChanged: busy ? null : (value) => setState(() => type = value!),
        ),
        gap(),
        OutlinedButton.icon(
          icon: const Icon(Icons.calendar_today_outlined),
          label: Text(dateLabel),
          onPressed: busy
              ? null
              : () async {
                  final result = await showDatePicker(
                    context: context,
                    initialDate: date,
                    firstDate: DateTime(2000),
                    lastDate: DateTime(2100),
                  );
                  if (result != null && mounted) setState(() => date = result);
                },
        ),
        if (type == 'kredit') ...[
          gap(),
          DropdownButtonFormField<String>(
            initialValue: status,
            decoration: field('Status kredit', Icons.fact_check_outlined),
            items: const [
              DropdownMenuItem(value: 'lunas', child: Text('Lunas')),
              DropdownMenuItem(
                value: 'belum_lunas',
                child: Text('Belum lunas'),
              ),
            ],
            onChanged: busy ? null : (value) => setState(() => status = value!),
          ),
        ],
      ],
      gap(),
      TextFormField(
        controller: amount,
        inputFormatters: [
          RupiahInputFormatter(allowNegative: !donor && type == 'kredit'),
        ],
        enabled: !busy,
        keyboardType: TextInputType.number,
        decoration: field('Nominal (Rp)', Icons.payments_outlined).copyWith(
          suffixIcon: !donor && type == 'kredit'
              ? TextButton(
                  onPressed: busy
                      ? null
                      : () => amount.text = amount.text.startsWith('-')
                            ? amount.text.substring(1)
                            : '-${amount.text}',
                  child: const Text('+ / −'),
                )
              : null,
        ),
        validator: (value) {
          final text = (value ?? '').replaceAll('.', '');
          final pattern = !donor && type == 'kredit'
              ? r'^-?[1-9][0-9]{0,11}$'
              : r'^[1-9][0-9]{0,11}$';
          return RegExp(pattern).hasMatch(text)
              ? null
              : 'Masukkan nominal rupiah utuh';
        },
      ),
      gap(),
      FilledButton.icon(
        onPressed: busy ? null : save,
        icon: const Icon(Icons.check_circle_outline),
        label: Text(donor ? 'Simpan donasi' : 'Simpan transaksi'),
      ),
    ],
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      backgroundColor: cream,
      title: const Text(
        'Kas BGR',
        style: TextStyle(fontWeight: FontWeight.w800, color: navy),
      ),
      actions: [
        if (admin != null) ...[
          IconButton(
            tooltip: 'Muat ulang rekap',
            onPressed: busy ? null : () => perform(refresh),
            icon: const Icon(Icons.refresh),
          ),
          IconButton(
            tooltip: 'Keluar',
            onPressed: busy
                ? null
                : () => perform(() async {
                    try {
                      await api.logout();
                    } finally {
                      if (mounted) setState(() => admin = null);
                    }
                  }),
            icon: const Icon(Icons.logout),
          ),
        ],
      ],
    ),
    body: SafeArea(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 540),
          child: ListView(
            padding: const EdgeInsets.fromLTRB(18, 8, 18, 28),
            children: [
              Container(
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(24),
                  gradient: const LinearGradient(colors: [navy, teal]),
                ),
                padding: const EdgeInsets.all(22),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Icon(
                      Icons.holiday_village_outlined,
                      color: gold,
                      size: 35,
                    ),
                    gap(12),
                    const Text(
                      'Bale Gotong Royong',
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 25,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      admin == null ? 'RT 02 RW 27' : 'Admin · $admin',
                      style: const TextStyle(color: gold),
                    ),
                    if (admin != null) ...[
                      gap(18),
                      Wrap(
                        spacing: 28,
                        runSpacing: 12,
                        children: [
                          metric('Saldo akhir donasi', saldo),
                          metric('Donasi Gelombang 2', wave),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
              gap(),
              if (busy) const LinearProgressIndicator(),
              if (error != null || notice != null) ...[
                Card(
                  color: error != null
                      ? const Color(0xffffe3dc)
                      : const Color(0xffd8f6e9),
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Text(error ?? notice!),
                  ),
                ),
                gap(8),
              ],
              Card(
                margin: EdgeInsets.zero,
                color: Colors.white,
                child: Padding(
                  padding: const EdgeInsets.all(18),
                  child: Form(
                    key: form,
                    child: admin == null ? loginForm() : inputForm(),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );

  Widget metric(String title, int? value) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(title, style: const TextStyle(color: Colors.white70)),
      Text(
        money(value),
        style: const TextStyle(
          color: Colors.white,
          fontWeight: FontWeight.bold,
          fontSize: 20,
        ),
      ),
    ],
  );
}
