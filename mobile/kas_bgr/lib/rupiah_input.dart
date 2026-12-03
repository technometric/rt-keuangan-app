import 'package:flutter/services.dart';

String groupRupiah(String digits) =>
    digits.replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => '.');

class RupiahInputFormatter extends TextInputFormatter {
  const RupiahInputFormatter({required this.allowNegative});

  final bool allowNegative;

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    if (!newValue.composing.isCollapsed) return newValue;
    final raw = newValue.text.replaceAll('.', '');
    if (!RegExp(allowNegative ? r'^-?[0-9]{0,12}$' : r'^[0-9]{0,12}$')
        .hasMatch(raw)) {
      return oldValue;
    }

    final formatted = groupRupiah(raw);
    final cursor = newValue.selection.extentOffset;
    if (cursor < 0) return newValue.copyWith(text: formatted);
    if (formatted == oldValue.text &&
        newValue.text.length == formatted.length - 1 &&
        cursor < formatted.length &&
        formatted[cursor] == '.') {
      final forward = oldValue.selection.extentOffset == cursor;
      return TextEditingValue(
        text: formatted,
        selection: TextSelection.collapsed(
          offset: forward ? cursor + 1 : cursor,
        ),
      );
    }
    final trailingDigits = newValue.text
        .substring(cursor)
        .replaceAll(RegExp(r'[^0-9]'), '')
        .length;
    var offset = formatted.length;
    var remaining = trailingDigits;
    while (offset > 0 && remaining > 0) {
      offset--;
      if (formatted[offset] != '.' && formatted[offset] != '-') remaining--;
    }
    return TextEditingValue(
      text: formatted,
      selection: TextSelection.collapsed(offset: offset),
    );
  }
}
