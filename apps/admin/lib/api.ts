export const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? 'http://localhost:4000/api/v1';

export interface Session {
  accessToken: string;
  refreshToken: string;
  expiresIn?: number;
  deviceId?: string;
  user: { id: string; role: string; email: string | null; displayName: string | null };
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string; stepUp?: string } = {},
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.stepUp ? { 'x-step-up-token': options.stepUp } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  const payload = text ? (JSON.parse(text) as unknown) : null;
  if (!response.ok) {
    const problem = payload as { detail?: string; message?: string; code?: string } | null;
    throw new ApiError(
      problem?.detail ?? problem?.message ?? 'تعذر تنفيذ الطلب',
      response.status,
      problem?.code,
    );
  }
  return payload as T;
}

export function formatSar(halalas: number): string {
  if (!Number.isInteger(halalas)) return '—';
  return new Intl.NumberFormat('ar-SA', {
    style: 'currency',
    currency: 'SAR',
    minimumFractionDigits: 2,
  }).format(halalas / 100);
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('ar-SA', {
    timeZone: 'Asia/Riyadh',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

export const STATUS_LABELS: Record<string, string> = {
  draft: 'مسودة',
  awaiting_payment: 'بانتظار الدفع',
  confirmed: 'مؤكد',
  assigned: 'مُسند',
  en_route: 'في الطريق',
  arrived: 'وصل',
  in_progress: 'قيد التنفيذ',
  issue_reported: 'مشكلة مُبلّغة',
  completed: 'مكتمل',
  cancelled_by_customer: 'ألغاه العميل',
  cancelled_by_company: 'ألغته الشركة',
  payment_failed: 'فشل الدفع',
  quote_requested: 'طلب عرض سعر',
  quote_declined: 'رفض العرض',
  refund_pending: 'بانتظار استرداد',
  refunded: 'مسترد',
};

export const TRANSITION_LABELS: Record<string, string> = {
  confirmed: 'تأكيد',
  assigned: 'إسناد',
  en_route: 'بدء التوجه',
  arrived: 'تسجيل الوصول',
  in_progress: 'بدء التنفيذ',
  completed: 'إكمال',
  issue_reported: 'تسجيل مشكلة',
  cancelled_by_company: 'إلغاء الشركة',
  refund_pending: 'فتح استرداد',
  refunded: 'تم الاسترداد',
  payment_failed: 'فشل الدفع',
};
