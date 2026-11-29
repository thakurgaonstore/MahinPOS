/**
 * Utility formatters for Bengali currency, numbers, and dates
 */

export const formatCurrency = (amount) => {
  const num = Number(amount) || 0;
  return '৳ ' + num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

export const formatNumber = (num) => {
  const n = Number(num) || 0;
  return n.toLocaleString('en-IN');
};

export const formatDate = (dateInput) => {
  if (!dateInput) return '';
  const d = dateInput.toDate ? dateInput.toDate() : new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
};

export const formatDateTime = (dateInput) => {
  if (!dateInput) return '';
  const d = dateInput.toDate ? dateInput.toDate() : new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
};

const BN_WORDS_0_TO_99 = [
  '', 'এক', 'দুই', 'তিন', 'চার', 'পাঁচ', 'ছয়', 'সাত', 'আট', 'নয়',
  'দশ', 'এগারো', 'বারো', 'তেরো', 'চৌদ্দ', 'পনেরো', 'ষোলো', 'সতেরো', 'আঠারো', 'উনিশ',
  'বিশ', 'একুশ', 'বাইশ', 'তেইশ', 'চব্বিশ', 'পঁচিশ', 'ছাব্বিশ', 'সাতাশ', 'আটাশ', 'ঊনত্রিশ',
  'ত্রিশ', 'একত্রিশ', 'বত্রিশ', 'তেত্রিশ', 'চৌত্রিশ', 'পঁয়ত্রিশ', 'ছত্রিশ', 'সাঁইত্রিশ', 'আটত্রিশ', 'ঊনচল্লিশ',
  'চল্লিশ', 'একচল্লিশ', 'বিয়াল্লিশ', 'তেতাল্লিশ', 'চুয়াল্লিশ', 'পঁয়তাল্লিশ', 'ছেচল্লিশ', 'সাতচল্লিশ', 'আটচল্লিশ', 'ঊনপঞ্চাশ',
  'পঞ্চাশ', 'একান্ন', 'বাহান্ন', 'তিপ্পান্ন', 'চুয়ান্ন', 'পঞ্চান্ন', 'ছাপ্পান্ন', 'সাতান্ন', 'আটান্ন', 'ঊনষাট',
  'ষাট', 'একষট্টি', 'বাষট্টি', 'তেষট্টি', 'চৌষট্টি', 'পঁয়ষট্টি', 'ছেষট্টি', 'সাতষট্টি', 'আটষট্টি', 'ঊনসত্তর',
  'সত্তর', 'একাত্তর', 'বাহাত্তর', 'তিয়াত্তর', 'চুয়াত্তর', 'পঁচাত্তর', 'ছিয়াত্তর', 'সাতাত্তর', 'আটাত্তর', 'ঊনআশি',
  'আশি', 'একাশি', 'বিরাশি', 'তিরাশি', 'চুরাশি', 'পঁচাশি', 'ছিয়াশি', 'সাতাশি', 'আটাশি', 'ঊননব্বই',
  'নব্বই', 'একানব্বই', 'বিরানব্বই', 'তিরানব্বই', 'চুরানব্বই', 'পঁচানব্বই', 'ছিয়ানব্বই', 'সাতানব্বই', 'আটানব্বই', 'নিরানব্বই'
];

function convertIntegerToBengaliWords(num) {
  if (num === 0) return '';
  const parts = [];

  const crore = Math.floor(num / 10000000);
  num %= 10000000;
  if (crore > 0) {
    parts.push(`${crore > 99 ? convertIntegerToBengaliWords(crore) : BN_WORDS_0_TO_99[crore]} কোটি`);
  }

  const lakh = Math.floor(num / 100000);
  num %= 100000;
  if (lakh > 0) {
    parts.push(`${BN_WORDS_0_TO_99[lakh]} লক্ষ`);
  }

  const thousand = Math.floor(num / 1000);
  num %= 1000;
  if (thousand > 0) {
    parts.push(`${BN_WORDS_0_TO_99[thousand]} হাজার`);
  }

  const hundred = Math.floor(num / 100);
  num %= 100;
  if (hundred > 0) {
    parts.push(`${BN_WORDS_0_TO_99[hundred]} শত`);
  }

  if (num > 0) {
    parts.push(BN_WORDS_0_TO_99[num]);
  }

  return parts.join(' ').trim();
}

/**
 * Convert number to Bengali Words for Cash Memo, Invoices & Payroll Slips
 */
export const numberToBengaliWords = (amount) => {
  const num = Number(amount) || 0;
  if (num <= 0) return 'শূন্য টাকা মাত্র';

  const integerPart = Math.floor(num);
  const poishaPart = Math.round((num - integerPart) * 100);

  const takaWords = integerPart > 0 ? `${convertIntegerToBengaliWords(integerPart)} টাকা` : '';
  const poishaWords = poishaPart > 0 && poishaPart <= 99 ? ` ${BN_WORDS_0_TO_99[poishaPart]} পয়সা` : '';

  if (!takaWords && poishaWords) {
    return `${poishaWords.trim()} মাত্র`;
  }
  return `${takaWords}${poishaWords} মাত্র`.trim();
};
