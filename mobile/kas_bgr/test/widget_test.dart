import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kas_bgr/main.dart';

void main() {
  testWidgets('Menampilkan login admin kas BGR', (tester) async {
    await tester.pumpWidget(const BgrApp());
    expect(find.text('Bale Gotong Royong'), findsOneWidget);
    expect(find.text('Alamat server'), findsOneWidget);
    expect(find.text('Username'), findsOneWidget);
    expect(find.text('Password'), findsOneWidget);
    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Masuk'));
    await tester.tap(find.widgetWithText(FilledButton, 'Masuk'));
    await tester.pump();
    expect(find.text('Wajib diisi'), findsWidgets);
  });
}
