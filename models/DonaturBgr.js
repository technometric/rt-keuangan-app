const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  id_impor: { type: String, maxlength: 80 },
  donatur: { type: String, required: true, trim: true, maxlength: 255 },
  periode: { type: Number, required: true, min: 1, max: 999999, validate: Number.isSafeInteger },
  nominal: { type: Number, required: true, min: 1, max: 999999999999, validate: Number.isSafeInteger },
  kas_gelombang: { type: mongoose.Schema.Types.ObjectId, ref: 'TransaksiBgr' },
  dibuat_oleh: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

schema.index({ id_impor: 1 }, { unique: true, sparse: true });
schema.index({ kas_gelombang: 1 }, { sparse: true });
schema.index({ periode: 1, _id: 1 });

module.exports = mongoose.model('DonaturBgr', schema);
