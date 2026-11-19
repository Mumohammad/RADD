import { formatMoneyLocalized, type Halalas } from '@buraidah/money';

export type Language = 'ar' | 'en';

/**
 * Asia/Riyadh display formatting. Timestamps stay UTC in storage; this module is
 * the only place that turns them into local text (MVP-043, ADR-006).
 */
export const RIYADH_TIME_ZONE = 'Asia/Riyadh';

const riyadhDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: RIYADH_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const riyadhTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: RIYADH_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

export function formatDateRiyadh(utcIso: string, language: Language = 'ar'): string {
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) return '';
  const [day, month, year] = riyadhDate.format(date).split('/');
  if (language === 'ar') return `${day}/${month}/${year}`;
  return `${year}-${month}-${day}`;
}

export function formatTimeRiyadh(utcIso: string, language: Language = 'ar'): string {
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) return '';
  const formatted = riyadhTime.format(date);
  return language === 'ar' ? formatted.replace(/am/i, 'ص').replace(/pm/i, 'م') : formatted;
}

export function formatDateTimeRiyadh(utcIso: string, language: Language = 'ar'): string {
  const date = formatDateRiyadh(utcIso, language);
  const time = formatTimeRiyadh(utcIso, language);
  return date && time ? `${date} · ${time}` : '';
}

/** Local day window in UTC for a Riyadh calendar date (yyyy-mm-dd). Riyadh is UTC+3 year-round. */
export function riyadhDayWindowUtc(day: string): { start: string; end: string } {
  const start = new Date(`${day}T00:00:00+03:00`);
  if (Number.isNaN(start.getTime())) throw new Error(`Invalid day: ${day}`);
  return {
    start: start.toISOString(),
    end: new Date(start.getTime() + 24 * 60 * 60 * 1000).toISOString(),
  };
}

/** Today's date in Riyadh, as yyyy-mm-dd. */
export function todayRiyadh(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: RIYADH_TIME_ZONE }).format(now);
}

export function formatSar(amount: Halalas, language: Language = 'ar'): string {
  return formatMoneyLocalized(amount, language);
}

const ar = {
  appName: 'خدمات بريدة المنزلية',
  home: 'الرئيسية',
  bookings: 'حجوزاتي',
  account: 'حسابي',
  services: 'الخدمات',
  cleaning: 'تنظيف المنازل والمكاتب',
  acCleaning: 'تنظيف المكيفات',
  bookNow: 'احجز الآن',
  continue: 'متابعة',
  confirm: 'تأكيد',
  cancel: 'إلغاء',
  retry: 'إعادة المحاولة',
  loading: 'جارٍ التحميل…',
  empty: 'لا توجد عناصر بعد',
  offline: 'لا يوجد اتصال بالإنترنت',
  permissionDenied: 'لا تملك صلاحية لهذا الإجراء',
  error: 'حدث خطأ غير متوقع',
  signIn: 'تسجيل الدخول',
  mobileNumber: 'رقم الجوال',
  otpCode: 'رمز التحقق',
  sendCode: 'إرسال الرمز',
  verify: 'تحقق',
  address: 'العنوان',
  addAddress: 'إضافة عنوان',
  mapPin: 'تحديد الموقع على الخريطة',
  manualAddress: 'إدخال العنوان يدوياً',
  chooseTime: 'اختر الموعد',
  checkout: 'الدفع',
  total: 'الإجمالي',
  subtotal: 'المجموع الفرعي',
  discount: 'الخصم',
  tax: 'ضريبة القيمة المضافة',
  paymentMethod: 'طريقة الدفع',
  payOnline: 'الدفع الإلكتروني',
  bookingConfirmed: 'تم تأكيد الحجز',
  bookingStatus: 'حالة الحجز',
  timeline: 'سجل الحجز',
  support: 'الدعم',
  privacy: 'سياسة الخصوصية',
  terms: 'الشروط والأحكام',
  cancellationPolicy: 'سياسة الإلغاء والاسترداد',
  deleteAccount: 'طلب حذف الحساب',
  quote: 'عرض السعر',
  acceptQuote: 'قبول العرض',
  declineQuote: 'رفض العرض',
  receipt: 'إيصال',
  sar: 'ر.س',
} as const;

const en: Record<keyof typeof ar, string> = {
  appName: 'Buraidah Home Services',
  home: 'Home',
  bookings: 'My bookings',
  account: 'Account',
  services: 'Services',
  cleaning: 'Home and office cleaning',
  acCleaning: 'AC cleaning',
  bookNow: 'Book now',
  continue: 'Continue',
  confirm: 'Confirm',
  cancel: 'Cancel',
  retry: 'Retry',
  loading: 'Loading…',
  empty: 'Nothing here yet',
  offline: 'No internet connection',
  permissionDenied: 'You do not have permission for this action',
  error: 'Something went wrong',
  signIn: 'Sign in',
  mobileNumber: 'Mobile number',
  otpCode: 'Verification code',
  sendCode: 'Send code',
  verify: 'Verify',
  address: 'Address',
  addAddress: 'Add address',
  mapPin: 'Pick a point on the map',
  manualAddress: 'Enter the address manually',
  chooseTime: 'Choose a time',
  checkout: 'Checkout',
  total: 'Total',
  subtotal: 'Subtotal',
  discount: 'Discount',
  tax: 'VAT',
  paymentMethod: 'Payment method',
  payOnline: 'Online payment',
  bookingConfirmed: 'Booking confirmed',
  bookingStatus: 'Booking status',
  timeline: 'Booking history',
  support: 'Support',
  privacy: 'Privacy notice',
  terms: 'Terms and conditions',
  cancellationPolicy: 'Cancellation and refund policy',
  deleteAccount: 'Request account deletion',
  quote: 'Quote',
  acceptQuote: 'Accept quote',
  declineQuote: 'Decline quote',
  receipt: 'Receipt',
  sar: 'SAR',
};

export const messages = { ar, en } as const;
export type MessageKey = keyof typeof ar;

export function t(key: MessageKey, language: Language = 'ar'): string {
  return messages[language][key];
}

export const bookingStatusLabels: Record<string, { ar: string; en: string }> = {
  draft: { ar: 'مسودة', en: 'Draft' },
  quote_requested: { ar: 'بانتظار عرض السعر', en: 'Quote requested' },
  awaiting_payment: { ar: 'بانتظار الدفع', en: 'Awaiting payment' },
  confirmed: { ar: 'مؤكد', en: 'Confirmed' },
  assigned: { ar: 'تم تعيين الفريق', en: 'Assigned' },
  en_route: { ar: 'الفريق في الطريق', en: 'En route' },
  arrived: { ar: 'وصل الفريق', en: 'Arrived' },
  in_progress: { ar: 'جارٍ التنفيذ', en: 'In progress' },
  completed: { ar: 'مكتمل', en: 'Completed' },
  cancelled_by_customer: { ar: 'ملغي من العميل', en: 'Cancelled by customer' },
  cancelled_by_company: { ar: 'ملغي من الشركة', en: 'Cancelled by company' },
  payment_failed: { ar: 'فشل الدفع', en: 'Payment failed' },
  quote_declined: { ar: 'تم رفض العرض', en: 'Quote declined' },
  issue_reported: { ar: 'مشكلة مسجلة', en: 'Issue reported' },
  refund_pending: { ar: 'بانتظار الاسترداد', en: 'Refund pending' },
  refunded: { ar: 'تم الاسترداد', en: 'Refunded' },
};

export const serviceSlugLabels: Record<string, { ar: string; en: string }> = {
  'home-office-cleaning': { ar: 'تنظيف المنازل والمكاتب', en: 'Home and office cleaning' },
  'ac-cleaning': { ar: 'تنظيف المكيفات', en: 'AC cleaning' },
};

export function bookingStatusLabel(status: string, language: Language = 'ar'): string {
  return bookingStatusLabels[status]?.[language] ?? status;
}
