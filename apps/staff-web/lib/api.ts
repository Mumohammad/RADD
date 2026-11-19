export const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? 'http://localhost:4000/api/v1';

export interface Session {
  accessToken: string;
  refreshToken: string;
  expiresIn?: number;
  deviceId?: string;
  user: { id: string; role: string; phone: string | null; displayName: string | null };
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
  options: { method?: string; body?: unknown; token?: string } = {},
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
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

export const STATUS_LABELS: Record<string, string> = {
  assigned: 'مُسندة',
  en_route: 'في الطريق',
  arrived: 'وصلت',
  in_progress: 'قيد التنفيذ',
  issue_reported: 'مشكلة مُبلّغة',
  completed: 'مكتملة',
  cancelled_by_customer: 'ألغاها العميل',
  cancelled_by_company: 'ألغتها الشركة',
};

export const NEXT_ACTION: Record<string, { to: string; label: string }> = {
  assigned: { to: 'en_route', label: 'بدء التوجه' },
  en_route: { to: 'arrived', label: 'تسجيل الوصول' },
  arrived: { to: 'in_progress', label: 'بدء التنفيذ' },
  in_progress: { to: 'completed', label: 'إكمال المهمة' },
};

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('ar-SA', {
    timeZone: 'Asia/Riyadh',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}
