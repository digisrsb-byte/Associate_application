export type ImportDomain = 'it' | 'gst';

export type FieldDef = {
  key: string;
  label: string;
  required: boolean;
  sensitive?: boolean;
  aliases: string[];
  /**
   * Aliases matched only when the whole heading equals them. Used for generic
   * words (e.g. "amount") that must not capture longer, more specific headings
   * such as "Total Amount".
   */
  exactAliases?: string[];
  /**
   * Words that disqualify a heading from a looser (contains / truncated) match
   * for this field — e.g. a heading containing "recd" is never a fees column.
   * An exact alias match is never blocked.
   */
  excludeTokens?: string[];
};

export const IT_FIELDS: FieldDef[] = [
  {
    key: 'pan',
    label: 'PAN / Client ID',
    required: false,
    aliases: ['pan', 'client id', 'client id (pan)', 'clientid'],
  },
  {
    key: 'name',
    label: 'Name',
    required: false,
    aliases: ['name', 'client name', 'client name (latest)'],
  },
  {
    key: 'password',
    label: 'Portal Password',
    required: false,
    sensitive: true,
    aliases: [
      'password',
      'passwords',
      'passward',
      'passwards',
      'portal password',
      'it password',
    ],
  },
  {
    key: 'assessmentYear',
    label: 'Assessment Year',
    required: false,
    aliases: [
      'assessment year',
      'ay',
      'a.y.',
      'a.y',
      'year',
      'asst year',
      'asst. year',
      'assessment yr',
      'fin year',
      'financial year',
    ],
  },
  {
    key: 'phone',
    label: 'Mobile / Phone',
    required: false,
    aliases: [
      'mobile',
      'mobile (primary)',
      'phone',
      'primary mobile',
      'mob no',
      'mob. no',
      'mobile no',
      'mobile number',
      'mob',
    ],
  },
  {
    key: 'otherMobiles',
    label: 'Other Mobile(s)',
    required: false,
    aliases: ['other mobile', 'other mobile(s)', 'other mobiles'],
  },
  {
    key: 'nameVariants',
    label: 'Name Variants',
    required: false,
    aliases: ['name variants', 'name variants (if differ)'],
  },
  {
    key: 'filingDate',
    label: 'Filing Date',
    required: false,
    aliases: [
      'filing date',
      'filing da',
      'date of filing',
      'filed on',
      'filing',
    ],
  },
  {
    key: 'fees',
    label: 'Fees / Amount Billed',
    required: false,
    aliases: [
      'amount billed',
      'fees',
      'fee',
      'billed',
      'amount',
      'amou',
    ],
    excludeTokens: [
      'received', 'receive', 'recd', 'receipt', 'receipts', 'paid', 'payment',
      'balance', 'balanc', 'outstanding', 'due', 'pending', 'unpaid', 'date', 'mode',
    ],
  },
  {
    key: 'received',
    label: 'Received',
    required: false,
    aliases: [
      'received',
      'receive',
      'amount received',
      'amount recd',
      'amt recd',
      'recd',
      'received amount',
      'amount paid',
      'amt paid',
      'paid amount',
      'receipts',
    ],
    excludeTokens: [
      'date', 'mode', 'type', 'balance', 'balanc', 'outstanding', 'due', 'pending', 'unpaid',
    ],
  },
  {
    key: 'outstanding',
    label: 'Outstanding / Balance',
    required: false,
    aliases: ['outstanding', 'balance', 'balanc', 'due', 'pending', 'unpaid'],
    excludeTokens: ['date', 'received', 'recd'],
  },
  {
    key: 'paymentType',
    label: 'Payment Mode',
    required: false,
    aliases: [
      'payment mode',
      'payment type',
      'mode',
      'bank/cash',
      'bank / cash',
      'bank cash',
      'bank/ca',
    ],
  },
  {
    key: 'paymentReceiveDate',
    label: 'Payment Date',
    required: false,
    aliases: [
      'payment date',
      'payment receive date',
      'received date',
      'date',
    ],
  },
  {
    key: 'referenceNumber',
    label: 'Reference',
    required: false,
    aliases: [
      'reference',
      'rference',
      'ref no',
      'reference no',
      'reference number',
    ],
  },
  {
    key: 'companyName',
    label: 'Company Name',
    required: false,
    aliases: ['company name', 'company', 'firm name', 'firm'],
  },
];

export const GST_FIELDS: FieldDef[] = [
  {
    key: 'userId',
    label: 'User ID / Portal ID',
    required: false,
    aliases: ['user id', 'userid', 'portal user id', 'gstin', 'login id'],
  },
  {
    key: 'companyName',
    label: 'Company Name',
    required: false,
    aliases: ['company name', 'name', 'trade name'],
  },
  {
    key: 'month',
    label: 'GST Month / Period',
    required: false,
    aliases: ['month', 'gst month', 'period', 'return period'],
  },
  {
    key: 'phone',
    label: 'Phone',
    required: false,
    aliases: ['phone', 'mobile'],
  },
  {
    key: 'referenceNumber',
    label: 'Reference No',
    required: false,
    aliases: ['ref no', 'reference no', 'reference number'],
  },
  {
    key: 'remark',
    label: 'Remark',
    required: false,
    aliases: ['remark', 'remarks', 'notes'],
  },
  {
    key: 'password',
    label: 'Portal Password',
    required: false,
    sensitive: true,
    aliases: ['password', 'portal password'],
  },
  {
    key: 'fees',
    label: 'Fees',
    required: false,
    aliases: [
      'fees',
      'fee',
      'amount billed',
      'professional fee',
      'professional fees',
      'service fee',
      'service fees',
      'fees amount',
      'fee amount',
      'billed amount',
      'bill amount',
      'billing amount',
      'invoice amount',
    ],
    exactAliases: ['amount', 'billing', 'billed', 'charges', 'professional charges', 'service charges', 'bill'],
    excludeTokens: [
      'received', 'receive', 'recd', 'receipt', 'receipts', 'paid', 'interest', 'tax',
      'balance', 'outstanding', 'due', 'pending', 'unpaid', 'date',
    ],
  },
  {
    key: 'interest',
    label: 'Interest',
    required: false,
    aliases: ['interest'],
    excludeTokens: ['rate', 'received', 'recd', 'date'],
  },
  {
    key: 'tax',
    label: 'Tax',
    required: false,
    aliases: ['tax'],
    excludeTokens: ['taxable', 'received', 'recd', 'date', 'rate', 'id', 'no'],
  },
  {
    key: 'total',
    label: 'Total',
    required: false,
    aliases: ['total', 'total amount', 'grand total', 'total billed', 'net total', 'invoice total', 'total bill'],
    excludeTokens: [
      'fee', 'fees', 'interest', 'tax', 'recd', 'received', 'receive', 'receipt',
      'paid', 'balance', 'outstanding', 'due', 'pending', 'unpaid',
    ],
  },
  {
    key: 'totalReceived',
    label: 'Total Received',
    required: false,
    aliases: [
      'total recd',
      'total received',
      'company total recd',
      'received',
      'amount received',
      'amount recd',
      'received amount',
      'collected',
    ],
    excludeTokens: ['date', 'mode', 'type', 'balance', 'outstanding', 'due', 'pending', 'unpaid'],
  },
  {
    key: 'gstin',
    label: 'GSTIN (optional)',
    required: false,
    aliases: ['gstin', 'gstin / uin'],
  },
];

export function fieldsForDomain(domain: ImportDomain): FieldDef[] {
  return domain === 'it' ? IT_FIELDS : GST_FIELDS;
}
