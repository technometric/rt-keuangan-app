const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  id_impor: { type: String, maxlength: 80 },
  tagihan: { type: String, trim: true, maxlength: 80 },
  keterangan: { type: String, required: true, trim: true, maxlength: 255 },
  tanggal: { type: Date, required: true },
  tipe: { type: String, enum: ['debet', 'kredit'], required: true },
  nominal: {
    type: Number, required: true, min: -999999999999, max: 999999999999,
    validate(value) {
      return Number.isSafeInteger(value) && (value > 0 || (value < 0 && this.get('tipe') === 'kredit'));
    }
  },
  status: { type: String, enum: ['lunas', 'belum_lunas'], required() { return this.tipe === 'kredit'; } },
  dibuat_oleh: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

schema.index({ id_impor: 1 }, { unique: true, sparse: true });
schema.index({ tanggal: 1, _id: 1 });

module.exports = mongoose.model('TransaksiBgr', schema);
