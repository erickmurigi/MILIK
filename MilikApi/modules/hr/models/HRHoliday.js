import mongoose from 'mongoose';

const holidaySchema = new mongoose.Schema(
  {
    company:  { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    name:     { type: String, required: true, trim: true },
    date:     { type: Date, required: true },
    // When true, this date is treated as a holiday every year on the same month/day,
    // regardless of which year `date` itself was originally saved with.
    recurringYearly: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

holidaySchema.index({ company: 1, date: 1 });
holidaySchema.index({ company: 1, isActive: 1 });

export default mongoose.model('HRHoliday', holidaySchema);
