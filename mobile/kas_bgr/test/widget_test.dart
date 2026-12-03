import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kas_bgr/main.dart';

void main() {
  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('kas_bgr/session'), (
          call,
        ) async {
          expect(call.method, 'read');
          return null;
        });
  });

  testWidgets('Menampilkan login admin kas BGR', (tester) async {
    await tester.pumpWidget(const BgrApp());
    expect(find.text('Bale Gotong Royong'), findsOneWidget);
    await tester.pumpAndSettle();
    expect(find.text('Alamat server'), findsNothing);
    expect(find.text('admin'), findsOneWidget);
    await tester.ensureVisible(find.text('Ubah alamat server'));
    await tester.tap(find.text('Ubah alamat server'));
    await tester.pumpAndSettle();
    expect(find.text('Alamat server'), findsOneWidget);
    expect(find.text('http://iwk.gerdik.my.id'), findsOneWidget);
    expect(find.text('Username'), findsOneWidget);
    expect(find.text('Password'), findsOneWidget);
    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Masuk'));
    await tester.tap(find.widgetWithText(FilledButton, 'Masuk'));
    await tester.pump();
    expect(find.text('Wajib diisi'), findsWidgets);
  });
}
