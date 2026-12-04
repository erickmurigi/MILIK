import React from 'react';
import AppSelect from '../../common/AppSelect';
import { inputClass, labelClass } from './BillingUi';
import { PAYMENT_TERM_OPTIONS, isDayTermType } from '../../../utils/paymentTerms';

const INHERIT = '__inherit';

// Payment terms: rule + days (or day of month). With `inheritLabel`, a blank value means
// "use the default" (client terms / company default) and the select offers it first.
// value: { days: string, type: string } — days '' = inherit.
const PaymentTermsField = ({ value, onChange, inheritLabel = '', disabled = false, label = 'Payment terms', className = '' }) => {
  const inheriting = Boolean(inheritLabel) && (value.days === '' || value.days == null);
  const options = inheritLabel ? [{ value: INHERIT, label: inheritLabel }, ...PAYMENT_TERM_OPTIONS] : PAYMENT_TERM_OPTIONS;
  const dayType = isDayTermType(value.type);

  const pickRule = (v) => {
    if (v === INHERIT) return onChange({ days: '', type: 'net' });
    const toDayType = isDayTermType(v);
    let days = value.days;
    if (days === '' || days == null || toDayType !== dayType) days = toDayType ? '5' : '30';
    onChange({ days: String(days), type: v || 'net' });
  };
  const setDays = (raw) => {
    const digits = raw.replace(/[^0-9]/g, '').slice(0, 3);
    onChange({ ...value, days: dayType && Number(digits) > 31 ? '31' : digits });
  };

  return (
    <div className={className}>
      <label className={labelClass}>{label}</label>
      <div className="flex gap-1">
        <div className="min-w-0 flex-1">
          <AppSelect size="sm" value={inheriting ? INHERIT : (value.type || 'net')} onChange={pickRule} options={options} disabled={disabled} />
        </div>
        {!inheriting && (
          <input
            className={`${inputClass} !w-16 shrink-0 text-right`}
            inputMode="numeric"
            value={value.days}
            onChange={(e) => setDays(e.target.value)}
            disabled={disabled}
            title={dayType ? 'Day of the month (1–31)' : 'Number of days'}
            placeholder={dayType ? 'Day' : 'Days'}
          />
        )}
      </div>
    </div>
  );
};

export default PaymentTermsField;
