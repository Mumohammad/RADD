'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  api,
  ApiError,
  formatDateTime,
  formatSar,
  STATUS_LABELS,
  TRANSITION_LABELS,
  type Session,
} from '../lib/api';

type Tab = 'overview' | 'bookings' | 'dispatch' | 'finance' | 'audit' | 'settings';

interface Overview {
  statusCounts: Record<string, number>;
  ledgerNetHalalas: number;
  openTickets: number;
  pendingRefunds: number;
  generatedAt: string;
}

interface BookingSummary {
  id: string;
  bookingNumber: string;
  status: string;
  totalHalalas: number;
  slotStart: string;
  slotEnd: string;
  durationMinutes: number;
  zoneNameAr: string | null;
}

interface BookingDetail extends BookingSummary {
  customerId: string;
  totals: {
    subtotalHalalas: number;
    discountHalalas: number;
    taxHalalas: number;
    totalHalalas: number;
  };
  items: Array<{ id: string; descriptionAr: string; quantity: number; lineTotalHalalas: number }>;
  allowedTransitions: string[];
  assignments: Array<{ id: string; crewNameAr: string; status: string }>;
  timeline: Array<{ to: string; actorRole: string; reason: string | null; at: string }>;
  receipt: { number: string; totalHalalas: number } | null;
  refunds: Array<{ id: string; amountHalalas: number; status: string }>;
  address: { district?: string; street?: string; label?: string } | null;
}

interface Queues {
  unassigned: BookingSummary[];
  late: BookingSummary[];
  quoteRequests: BookingSummary[];
  paymentFailed: BookingSummary[];
  openIssues: BookingSummary[];
  atRisk: BookingSummary[];
}

interface Crew {
  id: string;
  nameAr: string;
  zoneNameAr: string;
  skills: string[];
  active: boolean;
}

interface Refund {
  id: string;
  bookingId: string;
  amountHalalas: number;
  status: string;
  reason: string;
  createdAt: string;
}

interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorRole: string;
  actorEmail: string | null;
  createdAt: string;
}

interface SettingsView {
  settings: Array<{ key: string; value: unknown; descriptionAr: string | null }>;
  flags: Array<{ key: string; enabled: boolean; descriptionAr: string }>;
}

type IconName =
  | 'overview'
  | 'bookings'
  | 'dispatch'
  | 'finance'
  | 'audit'
  | 'settings'
  | 'logout'
  | 'calendar'
  | 'money'
  | 'refund'
  | 'ticket'
  | 'check'
  | 'shield'
  | 'spark';

const TABS: Array<{ id: Tab; label: string; icon: IconName; eyebrow: string; hint: string }> = [
  {
    id: 'overview',
    label: 'نظرة عامة',
    icon: 'overview',
    eyebrow: 'غرفة العمليات',
    hint: 'صورة حية للحجوزات والتحصيل وما يحتاج انتباهك اليوم.',
  },
  {
    id: 'bookings',
    label: 'الحجوزات',
    icon: 'bookings',
    eyebrow: 'دورة الطلب',
    hint: 'ابحث في الحجوزات، راجع التفاصيل، وحرّك الطلب عبر حالاته المسموحة.',
  },
  {
    id: 'dispatch',
    label: 'التوزيع',
    icon: 'dispatch',
    eyebrow: 'الفريق والميدان',
    hint: 'قوائم العمل التي تحتاج تدخلاً، والفرق المتاحة في مناطق بريدة.',
  },
  {
    id: 'finance',
    label: 'المالية والاسترداد',
    icon: 'finance',
    eyebrow: 'التحصيل والضبط',
    hint: 'كل استرداد يحتاج تحققاً ثانياً، ولا يعتمده طالبه بنفسه.',
  },
  {
    id: 'audit',
    label: 'سجل التدقيق',
    icon: 'audit',
    eyebrow: 'الأثر والمساءلة',
    hint: 'سجل ملحق فقط: لا تعديل ولا حذف، لكل إجراء مالي أو تشغيلي.',
  },
  {
    id: 'settings',
    label: 'الإعدادات',
    icon: 'settings',
    eyebrow: 'ضبط التشغيل',
    hint: 'مفاتيح التشغيل وأعلام الميزات المعتمدة — للقراءة في هذه النسخة.',
  },
];

const ROLE_LABELS: Record<string, string> = {
  administrator: 'مدير النظام',
  finance: 'المالية',
  dispatcher: 'التوزيع',
  staff: 'الفريق',
  customer: 'العميل',
};

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, React.ReactNode> = {
    overview: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="2" />
        <rect x="14" y="3" width="7" height="7" rx="2" />
        <rect x="3" y="14" width="7" height="7" rx="2" />
        <rect x="14" y="14" width="7" height="7" rx="2" />
      </>
    ),
    bookings: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="3" />
        <path d="M8 3v4M16 3v4M3 10h18" />
        <path d="M8 14h3M8 17h6" />
      </>
    ),
    dispatch: (
      <>
        <circle cx="6" cy="18" r="2.5" />
        <circle cx="18" cy="6" r="2.5" />
        <path d="M8.5 18h4a4 4 0 0 0 4-4V8.5" />
        <path d="M13 11l3.5-3.5M16.5 11L13 7.5" />
      </>
    ),
    finance: (
      <>
        <rect x="3" y="6" width="18" height="13" rx="3" />
        <path d="M3 10h18M16 15h2" />
      </>
    ),
    audit: (
      <>
        <path d="M12 3l7 3v5c0 4.4-2.9 8.2-7 10-4.1-1.8-7-5.6-7-10V6l7-3z" />
        <path d="M9 12l2 2 4-4" />
      </>
    ),
    settings: (
      <>
        <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
        <circle cx="15" cy="7" r="2.5" />
        <circle cx="9" cy="17" r="2.5" />
      </>
    ),
    logout: (
      <>
        <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
        <path d="M10 8l-4 4 4 4M6 12h10" />
      </>
    ),
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="3" />
        <path d="M8 3v4M16 3v4M3 10h18" />
      </>
    ),
    money: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7v10M9.5 9.5h4a2 2 0 1 1 0 4h-3a2 2 0 1 0 0 4H15" />
      </>
    ),
    refund: (
      <>
        <path d="M4 10a8 8 0 1 1 2.3 7.5" />
        <path d="M4 5v5h5" />
      </>
    ),
    ticket: (
      <>
        <path d="M4 7a3 3 0 0 0 3-3h10a3 3 0 0 0 3 3v3a2 2 0 0 0 0 4v3a3 3 0 0 0-3 3H7a3 3 0 0 0-3-3v-3a2 2 0 0 0 0-4V7z" />
        <path d="M13 5v14" strokeDasharray="2 3" />
      </>
    ),
    check: <path d="M5 12.5l4.5 4.5L19 7" />,
    shield: (
      <>
        <path d="M12 3l7 3v5c0 4.4-2.9 8.2-7 10-4.1-1.8-7-5.6-7-10V6l7-3z" />
        <path d="M9 12l2 2 4-4" />
      </>
    ),
    spark: (
      <>
        <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

function statusClass(status: string): string {
  if (['cancelled_by_customer', 'cancelled_by_company', 'payment_failed'].includes(status))
    return 'pill danger';
  if (['awaiting_payment', 'quote_requested', 'issue_reported', 'refund_pending'].includes(status))
    return 'pill warn';
  if (['completed', 'refunded'].includes(status)) return 'pill success';
  if (['assigned', 'en_route', 'arrived', 'in_progress'].includes(status)) return 'pill active';
  return 'pill';
}

function riyadhNow(): Date {
  return new Date();
}

function formatRiyadhDate(date: Date): string {
  return new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    timeZone: 'Asia/Riyadh',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(date);
}

function formatRiyadhClock(date: Date): string {
  return new Intl.DateTimeFormat('ar-SA-u-nu-latn', {
    timeZone: 'Asia/Riyadh',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function greetingFor(date: Date | null): string {
  if (!date) return 'أهلاً بك';
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Riyadh',
      hour: '2-digit',
      hour12: false,
    }).format(date),
  );
  if (hour < 12) return 'صباح الخير';
  if (hour < 17) return 'طاب يومك';
  return 'مساء الخير';
}

const SESSION_KEY = 'buraidah.admin.session';
const DEVICE_KEY = 'buraidah.admin.device';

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

export default function AdminPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    // Remove sessions left by older builds that persisted tokens across browser restarts.
    window.localStorage.removeItem(SESSION_KEY);
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (raw) {
      try {
        setSession(JSON.parse(raw) as Session);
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
          setError('انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.');
        }
      })();
    }, refreshIn);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [session]);

  useEffect(() => {
    setNow(riyadhNow());
    const timer = window.setInterval(() => setNow(riyadhNow()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const signIn = (next: Session) => {
    setSession(storeSession({ ...next, deviceId: browserDeviceId() }));
  };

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

  if (!session) return <Login onSignedIn={signIn} />;

  const meta = TABS.find((item) => item.id === tab) ?? TABS[0];
  const displayName = session.user.displayName ?? session.user.email ?? 'فريق رضا';
  const initial = displayName.trim().charAt(0).toUpperCase();

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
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
          <div className="brand-copy">
            <strong>رضا</strong>
            <span>خدمات المنازل · بريدة</span>
          </div>
        </div>

        <p className="nav-label">مساحة العمل</p>
        <nav className="nav" role="tablist" aria-label="أقسام لوحة التشغيل">
          {TABS.map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => {
                setTab(item.id);
                setError(null);
                setNotice(null);
              }}
            >
              <Icon name={item.icon} size={18} />
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="system-card">
            <div className="row">
              <span className="live-dot" />
              <strong>بيئة التطوير</strong>
            </div>
            <p>بيانات SAMPLE فقط. لا تُستخدم لبيانات عملاء حقيقيين.</p>
          </div>
          <div className="user-card">
            <span className="avatar">{initial}</span>
            <div className="user-meta">
              <strong>{displayName}</strong>
              <span>{ROLE_LABELS[session.user.role] ?? session.user.role}</span>
            </div>
            <button
              className="icon-button"
              onClick={() => void signOut()}
              aria-label="تسجيل الخروج"
            >
              <Icon name="logout" size={16} />
            </button>
          </div>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div className="crumb">
            <span>لوحة التشغيل</span>
            <span aria-hidden="true">/</span>
            <strong>{meta.label}</strong>
          </div>
          <div className="top-actions">
            <span className="live-pill">
              <span className="live-dot" />
              بيئة التطوير
            </span>
            <span className="clock" aria-label="توقيت الرياض">
              {now ? `${formatRiyadhClock(now)} · الرياض` : 'الرياض'}
            </span>
            <div className="top-user">
              <span className="avatar">{initial}</span>
              <strong>{ROLE_LABELS[session.user.role] ?? session.user.role}</strong>
            </div>
          </div>
        </header>

        <main className="canvas">
          <header className="page-head">
            <div>
              <p className="eyebrow">{meta.eyebrow}</p>
              <h1>{meta.label}</h1>
              <p className="sub">{meta.hint}</p>
            </div>
            <span className="date-chip">
              <Icon name="calendar" size={15} />
              {now ? formatRiyadhDate(now) : 'بريدة، القصيم'}
            </span>
          </header>

          {error ? <p className="error">{error}</p> : null}
          {notice ? <p className="notice">{notice}</p> : null}
          <div className="stack-lg">
            {tab === 'overview' ? (
              <OverviewTab session={session} onError={setError} now={now} />
            ) : null}
            {tab === 'bookings' ? (
              <BookingsTab session={session} onError={setError} onNotice={setNotice} />
            ) : null}
            {tab === 'dispatch' ? <DispatchTab session={session} onError={setError} /> : null}
            {tab === 'finance' ? (
              <FinanceTab session={session} onError={setError} onNotice={setNotice} />
            ) : null}
            {tab === 'audit' ? <AuditTab session={session} onError={setError} /> : null}
            {tab === 'settings' ? <SettingsTab session={session} onError={setError} /> : null}
          </div>
        </main>
      </div>
    </div>
  );
}

function Login({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const session = await api<Session>('/auth/admin/login', {
        method: 'POST',
        body: { email, password, totpCode, deviceId: browserDeviceId() },
      });
      onSignedIn(session);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'تعذر تسجيل الدخول');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth">
      <aside className="auth-panel">
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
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
          رضا
        </div>
        <div className="auth-copy">
          <p>لوحة تشغيل بريدة</p>
          <h1>تشغيل هادئ. يوم منظم.</h1>
          <span>
            كل حجز، فريق، وريال في مكانه. صُممت اللوحة لتمنح المشرف صورة واضحة قبل أن يتحرك.
          </span>
        </div>
        <ul className="auth-features">
          <li>
            <Icon name="shield" size={16} /> صلاحيات دقيقة وتحقق ثانٍ للعمليات الحساسة
          </li>
          <li>
            <Icon name="check" size={16} /> سجل تدقيق ملحق لا يقبل التعديل أو الحذف
          </li>
          <li>
            <Icon name="spark" size={16} /> أسعار ومواعيد محسوبة في الخادم فقط
          </li>
        </ul>
      </aside>

      <section className="auth-card">
        <p className="eyebrow">دخول آمن</p>
        <h2>أهلاً بعودتك</h2>
        <p className="muted">سجّل الدخول بكلمة المرور ورمز التحقق اللذين أُعدّا لحسابك.</p>
        <form className="stack" onSubmit={submit}>
          <div>
            <label htmlFor="email">البريد الإلكتروني</label>
            <input
              id="email"
              type="email"
              dir="ltr"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="password">كلمة المرور</label>
            <input
              id="password"
              type="password"
              dir="ltr"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={12}
            />
          </div>
          <div>
            <label htmlFor="totp">رمز التحقق (6 أرقام)</label>
            <input
              id="totp"
              inputMode="numeric"
              autoComplete="one-time-code"
              dir="ltr"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              pattern="\d{6}"
              required
            />
          </div>
          {error ? <p className="error">{error}</p> : null}
          <button type="submit" disabled={busy}>
            {busy ? 'جارٍ التحقق…' : 'دخول لوحة التشغيل'}
          </button>
        </form>
        {process.env.NEXT_PUBLIC_DEMO_MODE === 'true' ? (
          <p className="demo-note">
            <strong>بيانات تجريبية:</strong> admin@sample.local · كلمة المرور SampleAdmin!2026 · رمز
            TOTP من سرّ البذرة. غيّرها قبل أي استخدام حقيقي.
          </p>
        ) : null}
      </section>
    </main>
  );
}

function OverviewTab({
  session,
  onError,
  now,
}: {
  session: Session;
  onError: (message: string | null) => void;
  now: Date | null;
}) {
  const [data, setData] = useState<Overview | null>(null);
  useEffect(() => {
    api<Overview>('/admin/overview', { token: session.accessToken })
      .then(setData)
      .catch((cause: unknown) => {
        onError(cause instanceof ApiError ? cause.message : 'تعذر تحميل النظرة العامة');
      });
  }, [session.accessToken, onError]);

  if (!data) {
    return (
      <>
        <div className="hero skeleton-hero" aria-hidden="true" />
        <div className="kpi-grid">
          {[0, 1, 2].map((key) => (
            <div key={key} className="card skeleton-card" aria-hidden="true" />
          ))}
        </div>
        <p className="muted" role="status">
          جارٍ تحميل صورة التشغيل…
        </p>
      </>
    );
  }

  const statuses = Object.entries(data.statusCounts).sort((a, b) => b[1] - a[1]);
  const totalBookings = statuses.reduce((sum, [, count]) => sum + count, 0);
  const maxCount = Math.max(1, ...statuses.map(([, count]) => count));
  const confirmed = data.statusCounts.confirmed ?? 0;
  const field = ['assigned', 'en_route', 'arrived', 'in_progress', 'issue_reported'].reduce(
    (sum, status) => sum + (data.statusCounts[status] ?? 0),
    0,
  );
  const attention = data.pendingRefunds + data.openTickets;
  const firstName = (session.user.displayName ?? 'فريق رضا').split(' ')[0];

  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">{now ? formatRiyadhDate(now) : 'اليوم'} · بريدة</p>
          <h2>
            {greetingFor(now)}، {firstName}.
          </h2>
          <p>
            هذه هي صورة التشغيل الآن: ما تم تحصيله، ما ينتظر قراراً، وما يحتاج انتباهك قبل أن يتحول
            إلى تأخير.
          </p>
          <div className="hero-meta">
            <span className="hero-chip">
              <Icon name="bookings" size={13} /> <strong>{totalBookings}</strong> حجزاً في السجل
            </span>
            <span className="hero-chip">
              <Icon name="calendar" size={13} /> آخر تحديث {formatDateTime(data.generatedAt)}
            </span>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <svg viewBox="0 0 240 220" fill="none">
            <circle cx="152" cy="60" r="34" stroke="currentColor" strokeOpacity=".5" />
            <path d="M40 190h168" stroke="currentColor" strokeOpacity=".18" />
            <path
              d="M120 190V91m0 0c0 0-20-4-29-25 23 0 29 25 29 25Zm0 30c0 0-22-2-37-20 25-7 37 20 37 20Zm0 28c0 0 21-3 39-23-27-6-39 23-39 23Zm0-44c0 0 17-4 30-23-21-6-30 23-30 23Z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M62 68c0-9 7-16 16-16M54 88c0-17 13-30 30-30"
              stroke="currentColor"
              strokeOpacity=".35"
              strokeLinecap="round"
            />
            <circle cx="187" cy="139" r="3" fill="currentColor" />
            <circle cx="70" cy="150" r="2" fill="currentColor" fillOpacity=".5" />
          </svg>
        </div>
      </section>

      <section className="kpi-grid">
        <article className="card kpi">
          <div className="kpi-top">
            <span>صافي الحركة المالية</span>
            <span className="icon-chip">
              <Icon name="money" size={17} />
            </span>
          </div>
          <p className="stat">{formatSar(data.ledgerNetHalalas)}</p>
          <p className="kpi-foot">من دفتر القيود، محسوب بالهللة دون كسور عشرية.</p>
        </article>
        <article className="card kpi">
          <div className="kpi-top">
            <span>الاستردادات المعلقة</span>
            <span className="icon-chip">
              <Icon name="refund" size={17} />
            </span>
          </div>
          <p className="stat">{data.pendingRefunds}</p>
          <p className="kpi-foot">
            {data.pendingRefunds > 0 ? 'تحتاج موافقة ثانية قبل الصرف.' : 'لا طلبات تنتظر قراراً.'}
          </p>
        </article>
        <article className="card kpi">
          <div className="kpi-top">
            <span>تذاكر الدعم المفتوحة</span>
            <span className="icon-chip">
              <Icon name="ticket" size={17} />
            </span>
          </div>
          <p className="stat">{data.openTickets}</p>
          <p className="kpi-foot">
            {data.openTickets > 0 ? 'راجعها ضمن قوائم التوزيع والمشاكل.' : 'لا تذاكر مفتوحة الآن.'}
          </p>
        </article>
      </section>

      <section className="overview-lower">
        <article className="card">
          <header className="card-head">
            <div>
              <h2>توزيع الحجوزات</h2>
              <p>قراءة سريعة لأين يقف كل طلب في دورة حياته.</p>
            </div>
            <span className="count-chip">{totalBookings}</span>
          </header>
          {statuses.length === 0 ? (
            <div className="empty-state">
              <span className="icon-chip">
                <Icon name="bookings" size={18} />
              </span>
              <p>لا توجد حجوزات بعد. ستظهر هنا مباشرة بعد أول طلب.</p>
            </div>
          ) : (
            <ul className="status-bars">
              {statuses.map(([status, count]) => {
                const share = Math.round((count / totalBookings) * 100);
                const tone = statusClass(status).replace('pill', '').trim();
                return (
                  <li key={status}>
                    <div className="status-bar-head">
                      <span>{STATUS_LABELS[status] ?? status}</span>
                      <strong>
                        {count} · {share}%
                      </strong>
                    </div>
                    <div className="bar-track">
                      <div
                        className={`bar-fill ${tone === 'warn' ? 'amber' : tone === 'danger' ? 'amber' : ''}`}
                        style={{ width: `${Math.max(3, (count / maxCount) * 100)}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </article>

        <aside className="card">
          <header className="card-head">
            <div>
              <h3>جاهزية اليوم</h3>
              <p>الأرقام التي تستحق نظرة قبل بدء الوردية.</p>
            </div>
            <span className="icon-chip">
              <Icon name="shield" size={17} />
            </span>
          </header>
          <ul className="readiness">
            <li>
              <span className="icon-chip">
                <Icon name="check" size={14} />
              </span>
              حجوزات مؤكدة
              <strong>{confirmed}</strong>
            </li>
            <li>
              <span className="icon-chip">
                <Icon name="dispatch" size={14} />
              </span>
              فرق في الميدان
              <strong>{field}</strong>
            </li>
            <li>
              <span className="icon-chip">
                <Icon name="ticket" size={14} />
              </span>
              عناصر تحتاج تدخلاً
              <strong>{attention}</strong>
            </li>
          </ul>
          <p className="side-note">
            تُحسب هذه المؤشرات من حالات الحجز ودفتر القيود. لا تُعرض أرقام تقديرية أو بيانات خارج
            الخادم.
          </p>
        </aside>
      </section>
    </>
  );
}

function BookingsTab({
  session,
  onError,
  onNotice,
}: {
  session: Session;
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
}) {
  const [items, setItems] = useState<BookingSummary[]>([]);
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<BookingDetail | null>(null);
  const [suggestions, setSuggestions] = useState<
    Array<{ crewId: string; nameAr: string; workload: number }>
  >([]);

  const load = useCallback(async () => {
    onError(null);
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (query) params.set('q', query);
    try {
      const response = await api<{ items: BookingSummary[] }>(
        `/admin/bookings?${params.toString()}`,
        {
          token: session.accessToken,
        },
      );
      setItems(response.items);
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : 'تعذر تحميل الحجوزات');
    }
  }, [session.accessToken, status, query, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const open = async (id: string) => {
    onError(null);
    try {
      const detail = await api<BookingDetail>(`/admin/bookings/${id}`, {
        token: session.accessToken,
      });
      setSelected(detail);
      const suggested = await api<Array<{ crewId: string; nameAr: string; workload: number }>>(
        `/admin/dispatch/suggestions?bookingId=${id}`,
        { token: session.accessToken },
      );
      setSuggestions(suggested);
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : 'تعذر تحميل تفاصيل الحجز');
    }
  };

  const transition = async (to: string) => {
    if (!selected) return;
    const reason = window.prompt(`سبب الانتقال إلى «${TRANSITION_LABELS[to] ?? to}» (اختياري)`);
    if (reason === null) return;
    try {
      await api(`/admin/bookings/${selected.id}/transition`, {
        method: 'POST',
        token: session.accessToken,
        body: { to, ...(reason ? { reason } : {}) },
      });
      onNotice('تم تحديث حالة الحجز.');
      await open(selected.id);
      await load();
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : 'تعذر تحديث الحالة');
    }
  };

  const assign = async (crewId: string) => {
    if (!selected) return;
    try {
      await api(`/admin/bookings/${selected.id}/assign`, {
        method: 'POST',
        token: session.accessToken,
        body: { crewId, startsAt: selected.slotStart, reason: 'إسناد من لوحة التوزيع' },
      });
      onNotice('تم إسناد الفريق وإرسال إشعارات التشغيل.');
      await open(selected.id);
      await load();
    } catch (cause) {
      onError(
        cause instanceof ApiError ? cause.message : 'تعذر الإسناد (قد يكون هناك تعارض في الجدول)',
      );
    }
  };

  return (
    <div className="split">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>سجل الحجوزات</h2>
            <p>{items.length} حجزاً مطابقاً للتصفية الحالية.</p>
          </div>
          <div className="toolbar">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              aria-label="تصفية الحالة"
            >
              <option value="">كل الحالات</option>
              {Object.entries(STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="رقم الحجز"
              aria-label="بحث برقم الحجز"
              style={{ width: 150 }}
            />
            <button className="secondary" onClick={() => void load()}>
              تحديث
            </button>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>الرقم</th>
              <th>الموعد</th>
              <th>المنطقة</th>
              <th>الإجمالي</th>
              <th>الحالة</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="clickable" onClick={() => void open(item.id)}>
                <td>{item.bookingNumber}</td>
                <td>{formatDateTime(item.slotStart)}</td>
                <td>{item.zoneNameAr ?? '—'}</td>
                <td>{formatSar(item.totalHalalas)}</td>
                <td>
                  <span className={statusClass(item.status)}>
                    {STATUS_LABELS[item.status] ?? item.status}
                  </span>
                </td>
              </tr>
            ))}
            {items.length === 0 ? (
              <tr>
                <td colSpan={5} className="muted">
                  لا توجد حجوزات مطابقة.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>

      <aside className="card">
        {!selected ? (
          <div className="empty-state">
            <span className="icon-chip">
              <Icon name="bookings" size={18} />
            </span>
            <p>اختر حجزاً من السجل لعرض التفاصيل، الفريق، والإجراءات المسموحة.</p>
          </div>
        ) : (
          <div className="stack">
            <div className="row spread">
              <div>
                <p className="eyebrow">تفاصيل الحجز</p>
                <h2 style={{ margin: 0 }}>{selected.bookingNumber}</h2>
              </div>
              <span className={statusClass(selected.status)}>
                {STATUS_LABELS[selected.status] ?? selected.status}
              </span>
            </div>
            <p className="muted">
              {formatDateTime(selected.slotStart)} · {selected.durationMinutes} دقيقة ·{' '}
              {selected.zoneNameAr ?? 'بدون منطقة'}
            </p>
            {selected.address ? (
              <p>
                {selected.address.label} — {selected.address.district}، {selected.address.street}
              </p>
            ) : null}
            <div className="detail-block">
              <h3>الإجمالي</h3>
              <strong className="detail-amount">{formatSar(selected.totals.totalHalalas)}</strong>
              <p className="muted">
                قبل الضريبة {formatSar(selected.totals.subtotalHalalas)} · الخصم{' '}
                {formatSar(selected.totals.discountHalalas)} · الضريبة{' '}
                {formatSar(selected.totals.taxHalalas)}
              </p>
            </div>
            <ul style={{ paddingInlineStart: '1.1rem', margin: 0 }}>
              {selected.items.map((item) => (
                <li key={item.id}>
                  {item.descriptionAr} × {item.quantity} — {formatSar(item.lineTotalHalalas)}
                </li>
              ))}
            </ul>

            <div className="detail-block">
              <h3>الفريق</h3>
              {selected.assignments.length > 0 ? (
                <ul style={{ paddingInlineStart: '1.1rem' }}>
                  {selected.assignments.map((assignment) => (
                    <li key={assignment.id}>{assignment.crewNameAr}</li>
                  ))}
                </ul>
              ) : (
                <p className="muted">لم يُسند بعد.</p>
              )}
              {selected.status === 'confirmed' && suggestions.length > 0 ? (
                <ul style={{ paddingInlineStart: 0, listStyle: 'none' }} className="stack">
                  {suggestions.map((crew) => (
                    <li key={crew.crewId} className="suggestion">
                      <span>
                        {crew.nameAr} <span className="muted">({crew.workload} مهمة قادمة)</span>
                      </span>
                      <button onClick={() => void assign(crew.crewId)}>إسناد</button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <div className="detail-block">
              <h3>الإجراءات المسموحة</h3>
              <div className="row">
                {selected.allowedTransitions.map((to) => (
                  <button key={to} className="secondary" onClick={() => void transition(to)}>
                    {TRANSITION_LABELS[to] ?? to}
                  </button>
                ))}
              </div>
            </div>

            <div className="detail-block">
              <h3>الخط الزمني</h3>
              <ul className="timeline">
                {selected.timeline.map((entry, index) => (
                  <li key={`${entry.at}-${index}`}>
                    {STATUS_LABELS[entry.to] ?? entry.to} — {entry.actorRole}
                    <span className="muted"> · {formatDateTime(entry.at)}</span>
                  </li>
                ))}
              </ul>
            </div>
            {selected.receipt ? (
              <p className="notice">
                إيصال {selected.receipt.number} بمبلغ {formatSar(selected.receipt.totalHalalas)}
              </p>
            ) : null}
          </div>
        )}
      </aside>
    </div>
  );
}

function DispatchTab({
  session,
  onError,
}: {
  session: Session;
  onError: (message: string | null) => void;
}) {
  const [queues, setQueues] = useState<Queues | null>(null);
  const [crews, setCrews] = useState<Crew[]>([]);

  useEffect(() => {
    Promise.all([
      api<Queues>('/admin/dispatch/queues', { token: session.accessToken }),
      api<Crew[]>('/admin/crews', { token: session.accessToken }),
    ])
      .then(([nextQueues, nextCrews]) => {
        setQueues(nextQueues);
        setCrews(nextCrews);
      })
      .catch((cause: unknown) =>
        onError(cause instanceof ApiError ? cause.message : 'تعذر تحميل قوائم التوزيع'),
      );
  }, [session.accessToken, onError]);

  if (!queues) return <p className="muted">جارٍ التحميل…</p>;
  const sections: Array<[string, BookingSummary[]]> = [
    ['بانتظار الإسناد', queues.unassigned],
    ['متأخرة', queues.late],
    ['طلبات عروض السعر', queues.quoteRequests],
    ['فشل الدفع', queues.paymentFailed],
    ['مشاكل مفتوحة', queues.openIssues],
    ['معرضة للخطر خلال 24 ساعة', queues.atRisk],
  ];

  return (
    <div className="stack">
      <section className="queue-grid">
        {sections.map(([label, rows]) => (
          <article key={label} className="card queue-card">
            <div className="card-head">
              <h3>{label}</h3>
              <span className="count-chip">{rows.length}</span>
            </div>
            <p className="stat">{rows.length}</p>
            <ul>
              {rows.slice(0, 3).map((row) => (
                <li key={row.id}>
                  {row.bookingNumber} · {formatDateTime(row.slotStart)}
                </li>
              ))}
              {rows.length === 0 ? <li>لا عناصر في هذه القائمة.</li> : null}
            </ul>
          </article>
        ))}
      </section>
      <section className="card">
        <div className="card-head">
          <div>
            <h2>الفرق والمناطق</h2>
            <p>المهارات والمناطق المعتمدة لكل فريق تشغيل.</p>
          </div>
          <span className="count-chip">{crews.length}</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>الفريق</th>
              <th>المنطقة</th>
              <th>المهارات</th>
              <th>نشط</th>
            </tr>
          </thead>
          <tbody>
            {crews.map((crew) => (
              <tr key={crew.id}>
                <td>{crew.nameAr}</td>
                <td>{crew.zoneNameAr}</td>
                <td>{crew.skills.join('، ')}</td>
                <td>{crew.active ? 'نعم' : 'لا'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function FinanceTab({
  session,
  onError,
  onNotice,
}: {
  session: Session;
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
}) {
  const [refunds, setRefunds] = useState<Refund[]>([]);
  const [bookingId, setBookingId] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [stepUpToken, setStepUpToken] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRefunds(await api<Refund[]>('/admin/refunds', { token: session.accessToken }));
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : 'تعذر تحميل الاستردادات');
    }
  }, [session.accessToken, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const verify = async (): Promise<string | null> => {
    if (stepUpToken) return stepUpToken;
    if (!session.user.email) return null;
    try {
      const response = await api<{ stepUpToken: string }>('/auth/step-up', {
        method: 'POST',
        token: session.accessToken,
        body: { email: session.user.email, password, totpCode },
      });
      setStepUpToken(response.stepUpToken);
      setPassword('');
      setTotpCode('');
      return response.stepUpToken;
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : 'تعذر التحقق من الهوية');
      return null;
    }
  };

  const requestRefund = async (event: React.FormEvent) => {
    event.preventDefault();
    const token = await verify();
    if (!token) return;
    try {
      await api('/admin/refunds', {
        method: 'POST',
        token: session.accessToken,
        stepUp: token,
        body: { bookingId, amountHalalas: Number(amount), reason },
      });
      onNotice('تم تسجيل طلب الاسترداد؛ لا يُصرف دون موافقة ثانية.');
      await load();
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : 'تعذر طلب الاسترداد');
    }
  };

  const decide = async (id: string, approve: boolean) => {
    const token = await verify();
    if (!token) return;
    try {
      await api(`/admin/refunds/${id}/approve`, {
        method: 'POST',
        token: session.accessToken,
        stepUp: token,
        body: { approve, reason: approve ? 'موافقة من لوحة المالية' : 'رفض من لوحة المالية' },
      });
      onNotice(approve ? 'تم اعتماد الاسترداد.' : 'تم رفض الاسترداد.');
      await load();
    } catch (cause) {
      onError(cause instanceof ApiError ? cause.message : 'تعذر اعتماد الاسترداد');
    }
  };

  return (
    <div className="split">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>الاستردادات</h2>
            <p>{refunds.length} طلباً في السجل المالي.</p>
          </div>
          <span className="icon-chip">
            <Icon name="refund" size={17} />
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th>المبلغ</th>
              <th>الحالة</th>
              <th>السبب</th>
              <th>التاريخ</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {refunds.map((refund) => (
              <tr key={refund.id}>
                <td className="refund-amount">{formatSar(refund.amountHalalas)}</td>
                <td>
                  <span className={refund.status === 'requested' ? 'pill warn' : 'pill success'}>
                    {refund.status === 'requested' ? 'بانتظار الاعتماد' : refund.status}
                  </span>
                </td>
                <td>{refund.reason}</td>
                <td>{formatDateTime(refund.createdAt)}</td>
                <td>
                  {refund.status === 'requested' ? (
                    <div className="row">
                      <button onClick={() => void decide(refund.id, true)}>اعتماد</button>
                      <button className="secondary" onClick={() => void decide(refund.id, false)}>
                        رفض
                      </button>
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
            {refunds.length === 0 ? (
              <tr>
                <td colSpan={5} className="muted">
                  لا استردادات.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>
      <section className="card">
        <div className="card-head">
          <div>
            <h2>طلب استرداد</h2>
            <p>يتطلب تحققاً ثانياً (كلمة المرور + TOTP). لا يمكن لطالب الاسترداد اعتماده بنفسه.</p>
          </div>
          <span className="icon-chip">
            <Icon name="shield" size={17} />
          </span>
        </div>
        <form className="stack" onSubmit={requestRefund}>
          <div>
            <label htmlFor="bookingId">معرّف الحجز</label>
            <input
              id="bookingId"
              value={bookingId}
              onChange={(e) => setBookingId(e.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="amount">المبلغ بالهللة</label>
            <input
              id="amount"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="reason">السبب</label>
            <input
              id="reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              minLength={3}
            />
          </div>
          <div>
            <label htmlFor="password">كلمة المرور للتحقق</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="totp">رمز التحقق</label>
            <input
              id="totp"
              inputMode="numeric"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              pattern="\d{6}"
              required
            />
          </div>
          <button type="submit">تسجيل الطلب</button>
        </form>
      </section>
    </div>
  );
}

function AuditTab({ session, onError }: { session: Session; onError: (message: string) => void }) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  useEffect(() => {
    api<AuditEntry[]>('/admin/audit-logs?limit=100', { token: session.accessToken })
      .then(setEntries)
      .catch((cause: unknown) =>
        onError(cause instanceof ApiError ? cause.message : 'تعذر تحميل سجل التدقيق'),
      );
  }, [session.accessToken, onError]);

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>سجل التدقيق</h2>
          <p>السجل غير قابل للتعديل أو الحذف؛ يعرض آخر 100 حدث.</p>
        </div>
        <span className="pill success">ملحق فقط</span>
      </div>
      <table>
        <thead>
          <tr>
            <th>الإجراء</th>
            <th>الكيان</th>
            <th>الدور</th>
            <th>المستخدم</th>
            <th>الوقت</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id}>
              <td>{entry.action}</td>
              <td>
                {entry.entityType}
                {entry.entityId ? (
                  <span className="muted"> · {entry.entityId.slice(0, 8)}</span>
                ) : null}
              </td>
              <td>{entry.actorRole}</td>
              <td>{entry.actorEmail ?? '—'}</td>
              <td>{formatDateTime(entry.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function SettingsTab({
  session,
  onError,
}: {
  session: Session;
  onError: (message: string) => void;
}) {
  const [data, setData] = useState<SettingsView | null>(null);
  useEffect(() => {
    api<SettingsView>('/admin/settings', { token: session.accessToken })
      .then(setData)
      .catch((cause: unknown) =>
        onError(cause instanceof ApiError ? cause.message : 'تعذر تحميل الإعدادات'),
      );
  }, [session.accessToken, onError]);

  const serialized = useMemo(() => data?.settings ?? [], [data]);
  if (!data) return <p className="muted">جارٍ التحميل…</p>;
  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>مفاتيح التشغيل</h2>
            <p>التعديل يتطلب تحققاً ثانياً، وكل تغيير يُسجّل في سجل التدقيق.</p>
          </div>
          <span className="pill">للقراءة</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>المفتاح</th>
              <th>القيمة</th>
              <th>الوصف</th>
            </tr>
          </thead>
          <tbody>
            {serialized.map((setting) => (
              <tr key={setting.key}>
                <td>{setting.key}</td>
                <td dir="ltr">{JSON.stringify(setting.value)}</td>
                <td>{setting.descriptionAr ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="card">
        <div className="card-head">
          <div>
            <h2>أعلام الميزات</h2>
            <p>{data.flags.length} علماً مضبوطاً على مستوى الخادم.</p>
          </div>
        </div>
        <ul className="readiness">
          {data.flags.map((flag) => (
            <li key={flag.key}>
              <span className="icon-chip">
                <Icon name={flag.enabled ? 'check' : 'settings'} size={14} />
              </span>
              <span>
                {flag.key} — {flag.descriptionAr}
              </span>
              <span className={flag.enabled ? 'pill success' : 'pill warn'}>
                {flag.enabled ? 'مفعل' : 'معطل'}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
