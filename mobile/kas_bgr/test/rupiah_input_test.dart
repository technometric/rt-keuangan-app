import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kas_bgr/rupiah_input.dart';

void main() {
  const credit = RupiahInputFormatter(allowNegative: true);
  const debit = RupiahInputFormatter(allowNegative: false);
  const empty = TextEditingValue.empty;

  test('Kelompok ribuan untuk input dan tempel', () {
    expect(
      debit.formatEditUpdate(empty, const TextEditingValue(text: '1000')).text,
      '1.000',
    );
    expect(
      credit
          .formatEditUpdate(empty, const TextEditingValue(text: '-1.500000'))
          .text,
      '-1.500.000',
    );
    expect(
      debit.formatEditUpdate(empty, const TextEditingValue(text: '-1000')),
      empty,
    );
  });

  test('Backspace dapat melewati titik ribuan', () {
    final value = debit.formatEditUpdate(
      const TextEditingValue(
        text: '1.000',
        selection: TextSelection.collapsed(offset: 2),
      ),
      const TextEditingValue(
        text: '1000',
        selection: TextSelection.collapsed(offset: 1),
      ),
    );
    expect(value.text, '1.000');
    expect(value.selection.extentOffset, 1);
  });
}
