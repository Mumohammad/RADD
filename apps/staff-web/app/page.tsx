'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  api,
  ApiError,
  formatDateTime,
  NEXT_ACTION,
  STATUS_LABELS,
  type Session,
} from '../lib/api';

interface JobSummary {
  id: string;
  bookingNumber: string;
  status: string;
  slotStart: string;
  slotEnd: string;
  durationMinutes: number;
  window: { open: boolean; opensAt: string; closesAt: string };
}

interface JobDetail extends JobSummary {
  notes: string | null;
  items: Array<{ descriptionAr: string; quantity: number; kind: string }>;
  checklist: Array<{
    id: string;
    key: string;
    labelAr: string;
    phase: string;
    photoRequired: boolean;
    done: boolean;
  }>;
  photos: Array<{ id: string; phase: string }>;
  address: {
    label?: string;
    district?: string;
    street?: string;
    building?: string;
    notes?: string;
  } | null;
  customerPhone: string | null;
  contactVisible: boolean;
  rulesAr: string;
}

type Scope = 'today' | 'upcoming' | 'all';

const SESSION_KEY = 'buraidah.staff.session';
const DEVICE_KEY = 'buraidah.staff.device';

function browserDeviceId(): string {
  const existing = window.sessionStorage.getItem(DEVICE_KEY);
  if (existing) return existing;
  const created = crypto.randomUUID();
  window.sessionStorage.setItem(DEVICE_KEY, created);
  return created;
}

function storeSession(session: Session): Session {
  const stored = { ...session, deviceId: session.deviceId ?? browserDeviceId() };
  window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(stored));
  return stored;
}

export default function StaffPage() {
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    window.localStorage.removeItem(SESSION_KEY);
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Session;
        if (parsed.user.role === 'staff') setSession(parsed);
      } catch {
        window.sessionStorage.removeItem(SESSION_KEY);
      }
    }
  }, []);

  useEffect(() => {
    if (!session) return;
    const refreshIn = Math.max(30, (session.expiresIn ?? 900) - 120) * 1_000;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const refreshed = await api<Session>('/auth/refresh', {
            method: 'POST',
            body: {
              refreshToken: session.refreshToken,
              deviceId: session.deviceId ?? browserDeviceId(),
            },
          });
          if (!cancelled) setSession(storeSession({ ...refreshed, deviceId: session.deviceId }));
        } catch {
          if (cancelled) return;
          window.sessionStorage.removeItem(SESSION_KEY);
          setSession(null);
        }
      })();
    }, refreshIn);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [session]);

  const signOut = async () => {
    if (session) {
      try {
        await api('/auth/logout', { method: 'POST', token: session.accessToken });
      } catch {
        // Local sign-out must still succeed when the API is unreachable.
      }
    }
    window.sessionStorage.removeItem(SESSION_KEY);
    window.sessionStorage.removeItem(DEVICE_KEY);
    setSession(null);
  };

  if (!session) {
    return <Login onSignedIn={(next) => setSession(storeSession(next))} />;
  }

  const displayName = session.user.displayName ?? session.user.phone ?? 'عضو الفريق';

  return (
    <>
      <header className="topbar">
        <div className="staff-brand">
          <span className="brand-mark" aria-hidden="true">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 21V9M12 9C12 9 8.5 8.2 7 4.5C11 4.5 12 9 12 9ZM12 13C12 13 8.2 12.6 5.5 9.5C9.6 8.4 12 13 12 13ZM12 17C12 17 15.5 16.5 18.5 13C14.2 12 12 17 12 17ZM12 11C12 11 14.8 10.4 17 7.2C13.5 6.2 12 11 12 11Z"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path d="M5 21h14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </span>
          <div>
            <strong>رضا — الميدان</strong>
            <span>مهام الفريق · بريدة</span>
          </div>
        </div>
        <div className="row">
          <span className="shift-chip">
            <span className="live-dot" /> وردية اليوم
          </span>
          <span className="user-name">{displayName}</span>
          <span className="avatar">{displayName.trim().charAt(0)}</span>
          <button className="secondary" onClick={() => void signOut()}>
            خروج
          </button>
        </div>
      </header>
      <main className="shell">
        <Jobs session={session} />
      </main>
    </>
  );
}

function Login({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const requestCode = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await api<{ sent: boolean; devCode?: string }>('/auth/otp/request', {
        method: 'POST',
        body: { phone },
      });
      setDevCode(response.devCode ?? null);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'تعذر إرسال الرمز');
    } finally {
      setBusy(false);
    }
  };

  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const session = await api<Session>('/auth/otp/verify', {
        method: 'POST',
        body: { phone, code, deviceId: browserDeviceId() },
      });
      if (session.user.role !== 'staff') {
        setError('هذا الحساب ليس حساب فني.');
        return;
      }
      onSignedIn(session);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'تعذر التحقق');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <span className="login-mark" aria-hidden="true">
        <svg width="25" height="25" viewBox="0 0 24 24" fill="none">
          <path
            d="M12 21V9M12 9C12 9 8.5 8.2 7 4.5C11 4.5 12 9 12 9ZM12 13C12 13 8.2 12.6 5.5 9.5C9.6 8.4 12 13 12 13ZM12 17C12 17 15.5 16.5 18.5 13C14.2 12 12 17 12 17ZM12 11C12 11 14.8 10.4 17 7.2C13.5 6.2 12 11 12 11Z"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M5 21h14" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </span>
      <p className="eyebrow">تطبيق الميدان</p>
      <h1>دخول الفريق</h1>
      <p className="muted">يُرسل رمز تحقق إلى رقم الجوال المسجل. في التطوير يظهر الرمز هنا فقط.</p>
      <div className="stack">
        <div>
          <label htmlFor="phone">رقم الجوال</label>
          <input
            id="phone"
            dir="ltr"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        <button className="secondary" onClick={() => void requestCode()} disabled={busy}>
          {busy ? 'جارٍ الإرسال…' : 'إرسال رمز التحقق'}
        </button>
        {devCode ? (
          <p className="notice">
            رمز التطوير: <strong dir="ltr">{devCode}</strong>
          </p>
        ) : null}
        <form className="stack" onSubmit={verify}>
          <div>
            <label htmlFor="code">رمز التحقق</label>
            <input
              id="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              dir="ltr"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              pattern="\d{6}"
              required
            />
          </div>
          {error ? <p className="error">{error}</p> : null}
          <button type="submit" disabled={busy || code.length !== 6}>
            فتح مهام اليوم
          </button>
        </form>
      </div>
    </main>
  );
}

function jobStatusClass(status: string): string {
  if (['completed'].includes(status)) return 'pill success';
  if (['cancelled_by_customer', 'cancelled_by_company'].includes(status)) return 'pill warn';
  if (['en_route', 'arrived', 'in_progress', 'assigned'].includes(status)) return 'pill active';
  return 'pill';
}

function Jobs({ session }: { session: Session }) {
  const [scope, setScope] = useState<Scope>('today');
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [selected, setSelected] = useState<JobDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [completionCode, setCompletionCode] = useState('');
  const [eventType, setEventType] = useState('access_problem');
  const [eventNote, setEventNote] = useState('');

  const loadJobs = useCallback(async () => {
    setError(null);
    try {
      const response = await api<JobSummary[]>(`/staff/jobs?scope=${scope}`, {
        token: session.accessToken,
      });
      setJobs(response);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'تعذر تحميل المهام');
    }
  }, [session.accessToken, scope]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const open = async (id: string) => {
    setError(null);
    try {
      const detail = await api<JobDetail>(`/staff/jobs/${id}`, { token: session.accessToken });
      setSelected(detail);
      setCompletionCode('');
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'تعذر تحميل المهمة');
    }
  };

  const transition = async (to: string) => {
    if (!selected) return;
    try {
      await api(`/staff/jobs/${selected.id}/transitions`, {
        method: 'POST',
        token: session.accessToken,
        body: { to, ...(to === 'completed' ? { completionCode } : {}) },
      });
      setNotice('تم تحديث حالة المهمة.');
      await open(selected.id);
      await loadJobs();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'تعذر تحديث الحالة');
    }
  };

  const toggleChecklist = async (key: string, done: boolean) => {
    if (!selected) return;
    try {
      await api(`/staff/jobs/${selected.id}/checklist/${key}`, {
        method: 'POST',
        token: session.accessToken,
        body: { done },
      });
      await open(selected.id);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'تعذر تحديث قائمة التحقق');
    }
  };

  const reportEvent = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    try {
      await api(`/staff/jobs/${selected.id}/events`, {
        method: 'POST',
        token: session.accessToken,
        body: { type: eventType, note: eventNote },
      });
      setEventNote('');
      setNotice('تم إبلاغ المشرف.');
      await open(selected.id);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'تعذر إرسال البلاغ');
    }
  };

  const action = selected ? NEXT_ACTION[selected.status] : undefined;
  const scopeLabel = scope === 'today' ? 'اليوم' : scope === 'upcoming' ? 'قادمة' : 'في السجل';

  return (
    <>
      <header className="page-intro">
        <div>
          <p className="eyebrow">وردية الميدان</p>
          <h1>مهامك، بترتيب واضح.</h1>
          <p>افتح المهمة لرؤية العنوان وقائمة التحقق وخطوة التنفيذ التالية.</p>
        </div>
        <div className="shift-summary">
          <strong>{jobs.length}</strong>
          <span>
            مهمة {scopeLabel}
            <br />
            {jobs.filter((job) => job.window.open).length} نافذة مفتوحة
          </span>
        </div>
      </header>

      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="notice">{notice}</p> : null}
      <section className="split">
        <div className="card">
          <div className="card-head">
            <div>
              <h2>قائمة المهام</h2>
              <p>اختر مهمة لعرض تفاصيلها.</p>
            </div>
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as Scope)}
              aria-label="نطاق المهام"
              style={{ width: 125, minHeight: 38 }}
            >
              <option value="today">اليوم</option>
              <option value="upcoming">القادمة</option>
              <option value="all">الكل</option>
            </select>
          </div>
          <ul className="jobs">
            {jobs.map((job) => (
              <li
                key={job.id}
                data-active={selected?.id === job.id}
                onClick={() => void open(job.id)}
              >
                <div className="job-row">
                  <strong>{job.bookingNumber}</strong>
                  <span className={jobStatusClass(job.status)}>
                    {STATUS_LABELS[job.status] ?? job.status}
                  </span>
                </div>
                <div className="job-meta">
                  <span>{formatDateTime(job.slotStart)}</span>
                  <span className="divider" />
                  <span>{job.durationMinutes} دقيقة</span>
                </div>
                <div className={`job-window ${job.window.open ? 'open' : ''}`}>
                  <span className="live-dot" style={{ width: 5, height: 5, boxShadow: 'none' }} />
                  {job.window.open ? 'نافذة العمل مفتوحة' : 'خارج نافذة العمل'}
                </div>
              </li>
            ))}
            {jobs.length === 0 ? (
              <li className="empty-state" style={{ cursor: 'default' }}>
                <span className="empty-icon" aria-hidden="true">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="3" y="5" width="18" height="16" rx="3" />
                    <path d="M8 3v4M16 3v4M3 10h18M9 15l2 2 4-4" />
                  </svg>
                </span>
                لا مهام في هذا النطاق.
              </li>
            ) : null}
          </ul>
        </div>

        <div className="card detail-card">
          {!selected ? (
            <div className="empty-state">
              <span className="empty-icon" aria-hidden="true">
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 21V9M12 9C12 9 8.5 8.2 7 4.5C11 4.5 12 9 12 9ZM12 13C12 13 8.2 12.6 5.5 9.5C9.6 8.4 12 13 12 13ZM12 17C12 17 15.5 16.5 18.5 13C14.2 12 12 17 12 17Z" />
                </svg>
              </span>
              اختر مهمة من القائمة لعرض العنوان، البنود، وخطوة التنفيذ التالية.
            </div>
          ) : (
            <div className="stack">
              <div className="detail-title">
                <div>
                  <p className="eyebrow">تفاصيل المهمة</p>
                  <h2>{selected.bookingNumber}</h2>
                  <p className="muted">
                    {formatDateTime(selected.slotStart)} · {selected.durationMinutes} دقيقة
                  </p>
                </div>
                <span className={jobStatusClass(selected.status)}>
                  {STATUS_LABELS[selected.status] ?? selected.status}
                </span>
              </div>

              <p className="notice">{selected.rulesAr}</p>

              {selected.contactVisible && selected.address ? (
                <div className="detail-block">
                  <h3>العنوان والوصول</h3>
                  <div className="address-card">
                    <p>
                      {selected.address.label} — {selected.address.district}،{' '}
                      {selected.address.street}
                      {selected.address.building ? `، مبنى ${selected.address.building}` : ''}
                    </p>
                    {selected.address.notes ? (
                      <p className="muted">ملاحظة: {selected.address.notes}</p>
                    ) : null}
                    {selected.customerPhone ? (
                      <a className="phone" href={`tel:${selected.customerPhone}`} dir="ltr">
                        {selected.customerPhone}
                      </a>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="detail-block">
                  <h3>العنوان والوصول</h3>
                  <div className="address-card locked">
                    <p className="muted">
                      يظهر العنوان والهاتف داخل نافذة العمل فقط. تُفتح النافذة قبل الموعد.
                    </p>
                  </div>
                </div>
              )}

              <div className="detail-block">
                <h3>بنود العمل</h3>
                <ul className="items">
                  {selected.items.map((item, index) => (
                    <li key={index}>
                      <span>{item.descriptionAr}</span>
                      <span className="qty">×{item.quantity}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="detail-block">
                <h3>قائمة التحقق</h3>
                {selected.checklist.map((item) => (
                  <label key={item.id} className="check">
                    <input
                      type="checkbox"
                      checked={item.done}
                      onChange={(e) => void toggleChecklist(item.key, e.target.checked)}
                    />
                    <span>
                      {item.labelAr}{' '}
                      <span className="muted">({item.phase === 'before' ? 'قبل' : 'بعد'})</span>
                    </span>
                  </label>
                ))}
              </div>

              <div className="detail-block">
                <h3>الصور</h3>
                <p className="muted">
                  الصور المسجلة: {selected.photos.length}. رفع الصور إلى التخزين غير موصول في هذه
                  النسخة، وتتطلب الصور قبل بدء التنفيذ وبعد الإكمال.
                </p>
              </div>

              {action ? (
                <div className="action-bar">
                  {action.to === 'completed' ? (
                    <div>
                      <label htmlFor="completion">رمز إكمال العميل</label>
                      <input
                        id="completion"
                        inputMode="numeric"
                        value={completionCode}
                        onChange={(e) => setCompletionCode(e.target.value)}
                        pattern="\d{6}"
                        placeholder="6 أرقام"
                        dir="ltr"
                      />
                    </div>
                  ) : null}
                  <button
                    onClick={() => void transition(action.to)}
                    disabled={action.to === 'completed' && completionCode.length !== 6}
                  >
                    {action.label}
                  </button>
                </div>
              ) : null}

              <form className="issue-form" onSubmit={reportEvent}>
                <h3>بلاغ للمشرف</h3>
                <select value={eventType} onChange={(e) => setEventType(e.target.value)}>
                  <option value="access_problem">مشكلة وصول</option>
                  <option value="extra_work">عمل إضافي</option>
                  <option value="damage">تلف</option>
                  <option value="safety_concern">سلامة</option>
                  <option value="unreachable_customer">تعذر الوصول للعميل</option>
                  <option value="cannot_complete">تعذر الإكمال</option>
                </select>
                <input
                  value={eventNote}
                  onChange={(e) => setEventNote(e.target.value)}
                  placeholder="اكتب وصفاً قصيراً…"
                  required
                  minLength={3}
                />
                <button type="submit" className="secondary">
                  إرسال البلاغ
                </button>
              </form>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
