/**
 * SAMPLE seed data for local development and staging only.
 * Every seeded row is labelled SAMPLE. The script refuses to run in production
 * and refuses to overwrite a non-empty database (use pnpm db:reset locally).
 */
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { loadConfig } from '../config';
import { generateTotp, hashPassword } from '../modules/auth/crypto';

const SAMPLE_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const SAMPLE_ADMIN_PASSWORD = 'SampleAdmin!2026';

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.isProduction) {
    console.error('Seed refused: SAMPLE data must never be loaded in production (MVP-142).');
    process.exit(1);
  }
  const client = new Client({
    connectionString: config.DATABASE_URL,
    ssl: config.DATABASE_SSL
      ? {
          rejectUnauthorized: true,
          ...(config.DATABASE_SSL_CA ? { ca: readFileSync(config.DATABASE_SSL_CA, 'utf8') } : {}),
        }
      : undefined,
  });
  await client.connect();
  try {
    const existing = await client.query<{ count: string }>('SELECT count(*) FROM users');
    if (Number(existing.rows[0]?.count ?? 0) > 0) {
      console.error(
        'Database is not empty. Run pnpm db:reset for local, then migrate and seed again.',
      );
      process.exit(1);
    }
    await client.query('BEGIN');
    const passwordHash = await hashPassword(SAMPLE_ADMIN_PASSWORD);

    const zoneIds = await seedZones(client);
    const categoryId = await one(
      client,
      `INSERT INTO service_categories (slug, name_ar, name_en, sort, is_sample) VALUES ('cleaning', 'تنظيف', 'Cleaning', 1, true) RETURNING id`,
    );
    const taxId = await one(
      client,
      `INSERT INTO tax_rates (name_ar, rate_bps, mode, effective_from, status, is_sample) VALUES ('ضريبة القيمة المضافة — SAMPLE', 1500, 'exclusive', '2020-07-01T00:00:00Z', 'published', true) RETURNING id`,
    );
    const policyId = await one(
      client,
      `INSERT INTO cancellation_policies (slug, name_ar, free_cancel_hours, company_cancel_refund_bps, late_cancel_refund_bps, is_sample) VALUES ('standard', 'سياسة الإلغاء القياسية — SAMPLE', 24, 10000, 0, true) RETURNING id`,
    );

    const cleaningId = await one(
      client,
      `INSERT INTO services (category_id, slug, name_ar, name_en, description_ar, description_en, inclusions_ar, exclusions_ar,
        pricing_model, base_price_halalas, unit_label_ar, duration_minutes, buffer_minutes, prep_instructions_ar,
        cancellation_policy_id, tax_rate_id, required_skill, equipment, max_quantity, requires_photo_before, status, is_sample)
       VALUES ($1, 'home-office-cleaning', 'تنظيف المنازل والمكاتب — SAMPLE', 'Home and office cleaning',
        'تنظيف شامل للمنزل أو المكتب يشمل الأرضيات والأسطح والحمامات. تُحدد الغرف عند الحجز.',
        'Comprehensive home or office cleaning including floors, surfaces and bathrooms.',
        ARRAY['غرف المعيشة والنوم', 'المطبخ من الخارج', 'الحمامات', 'الأرضيات والأسطح'],
        ARRAY['التنظيف العميق خلف الأثاث الثقيل', 'إزالة مخلفات البناء', 'تنظيف السجاد بالغسيل'],
        'quantity_tier', 15000, 'غرفة', 120, 30, 'أوضح عدد الغرف وأزل الأشياء الشخصية الثمينة قبل الوصول.',
        $2, $3, 'cleaning', ARRAY['vacuum', 'mop', 'cleaning_kit'], 8, true, 'published', true) RETURNING id`,
      [categoryId, policyId, taxId],
    );
    const acId = await one(
      client,
      `INSERT INTO services (category_id, slug, name_ar, name_en, description_ar, description_en, inclusions_ar, exclusions_ar,
        pricing_model, base_price_halalas, unit_label_ar, duration_minutes, buffer_minutes, prep_instructions_ar,
        cancellation_policy_id, tax_rate_id, required_skill, equipment, max_quantity, requires_photo_before, status, is_sample)
       VALUES ($1, 'ac-cleaning', 'تنظيف المكيفات — SAMPLE', 'AC cleaning',
        'تنظيف وحدات التكييف الداخلية مع فحص المرشحات وشفط الأتربة.',
        'Cleaning indoor AC units, filter inspection and dust extraction.',
        ARRAY['تنظيف الوحدة الداخلية', 'شفط الأتربة', 'فحص المرشح'],
        ARRAY['إصلاح الأعطال أو تعبئة الفريون', 'تنظيف الوحدات الخارجية على السطح'],
        'per_unit', 12000, 'وحدة', 60, 30, 'أزل الحاجز حول المكيف وأبلغنا بأي عطل سابق.',
        $2, $3, 'ac', ARRAY['ac_cleaning_kit', 'ladder', 'vacuum'], 12, true, 'published', true) RETURNING id`,
      [categoryId, policyId, taxId],
    );

    for (const zoneId of Object.values(zoneIds)) {
      await client.query(
        'INSERT INTO service_zones (service_id, zone_id) VALUES ($1, $2), ($3, $4)',
        [cleaningId, zoneId, acId, zoneId],
      );
    }

    await seedOptions(client, cleaningId, [
      ['variant', 'apartment', 'شقة', 0, 0, 0],
      ['variant', 'villa', 'فيلا', 0, 5000, 30],
      ['addon', 'fridge', 'تنظيف الثلاجة', 3000, 0, 15],
      ['addon', 'oven', 'تنظيف الفرن', 4000, 0, 15],
      ['addon', 'balcony', 'تنظيف الشرفة', 2500, 0, 10],
    ]);
    await seedOptions(client, acId, [
      ['variant', 'split', 'مكيف سبليت', 0, 0, 0],
      ['variant', 'window', 'مكيف شباك', 0, -1000, 0],
      ['variant', 'central', 'مكيف مركزي', 0, 8000, 30],
      ['addon', 'sanitize', 'تعقيم إضافي', 5000, 0, 10],
      ['addon', 'gas_check', 'فحص الغاز', 8000, 0, 15],
    ]);

    await client.query(
      `INSERT INTO price_rules (service_id, kind, effective_from, version, status, config, is_sample)
       VALUES ($1, 'tier', now() - interval '1 day', 1, 'published', $2, true)`,
      [
        cleaningId,
        JSON.stringify({
          mode: 'all_units',
          tiers: [
            { min: 1, max: 2, unitPriceHalalas: 15000 },
            { min: 3, max: 5, unitPriceHalalas: 13000 },
            { min: 6, max: 8, unitPriceHalalas: 12000 },
          ],
        }),
      ],
    );
    await client.query(
      `INSERT INTO price_rules (service_id, kind, effective_from, version, status, config, is_sample)
       VALUES ($1, 'minimum', now() - interval '1 day', 1, 'published', $2, true)`,
      [cleaningId, JSON.stringify({ amountHalalas: 15000, labelAr: 'الحد الأدنى للطلب' })],
    );
    await client.query(
      `INSERT INTO price_rules (service_id, kind, effective_from, version, status, config, is_sample)
       VALUES ($1, 'minimum', now() - interval '1 day', 1, 'published', $2, true)`,
      [acId, JSON.stringify({ amountHalalas: 24000, labelAr: 'الحد الأدنى لطلب المكيفات' })],
    );

    await seedSettings(client);
    await seedConsent(client);
    await seedPromotion(client);

    const admin = await seedUser(client, {
      email: 'admin@sample.local',
      phone: '+966500000010',
      role: 'administrator',
      passwordHash,
      name: 'مدير النظام — SAMPLE',
    });
    const dispatcher = await seedUser(client, {
      email: 'dispatcher@sample.local',
      phone: '+966500000003',
      role: 'dispatcher',
      passwordHash,
      name: 'موظف توزيع — SAMPLE',
    });
    await seedUser(client, {
      email: 'finance@sample.local',
      phone: '+966500000004',
      role: 'finance',
      passwordHash,
      name: 'موظف مالية — SAMPLE',
    });
    await seedUser(client, {
      email: 'support@sample.local',
      phone: '+966500000005',
      role: 'support',
      passwordHash,
      name: 'موظف دعم — SAMPLE',
    });
    const system = await seedUser(client, {
      email: 'system@sample.local',
      phone: '+966500000011',
      role: 'administrator',
      passwordHash,
      name: 'حساب النظام — SAMPLE',
      system: true,
    });
    await client.query(
      `UPDATE system_settings SET value = to_jsonb($1::text) WHERE key = 'system_user_id'`,
      [system],
    );

    const customer = await seedUser(client, {
      phone: '+966500000001',
      role: 'customer',
      name: 'عميل تجريبي — SAMPLE',
    });
    await seedUser(client, {
      phone: '+966500000009',
      role: 'customer',
      name: 'عميل تجريبي ثانٍ — SAMPLE',
    });

    const staffIds: string[] = [];
    const staffSeed = [
      ['+966500000002', 'EMP-SAMPLE-01', 'فني تنظيف — SAMPLE', ['cleaning']],
      ['+966500000006', 'EMP-SAMPLE-02', 'فني تنظيف — SAMPLE', ['cleaning']],
      ['+966500000007', 'EMP-SAMPLE-03', 'فني مكيفات — SAMPLE', ['ac']],
      ['+966500000008', 'EMP-SAMPLE-04', 'فني تنظيف ومكيفات — SAMPLE', ['cleaning', 'ac']],
    ] as const;
    for (const [phone, code, name, skills] of staffSeed) {
      const id = await seedUser(client, { phone, role: 'staff', name });
      await client.query(
        `INSERT INTO staff_profiles (user_id, employee_code, full_name_ar, skills, active)
         VALUES ($1, $2, $3, $4, true)`,
        [id, code, name, skills],
      );
      staffIds.push(id);
    }

    await client.query(
      'INSERT INTO dispatcher_zones (user_id, zone_id) VALUES ($1, $2), ($1, $3)',
      [dispatcher, zoneIds.central, zoneIds.north],
    );

    const vehicleIds: string[] = [];
    for (const [plate, model] of [
      ['SAMPLE-1001', 'Toyota Hiace'],
      ['SAMPLE-1002', 'Isuzu NPR'],
      ['SAMPLE-1003', 'Toyota Hilux'],
      ['SAMPLE-1004', 'Ford Transit'],
    ]) {
      vehicleIds.push(
        await one(
          client,
          `INSERT INTO vehicles (plate, model, is_sample) VALUES ($1, $2, true) RETURNING id`,
          [plate, model],
        ),
      );
    }

    const crews: Array<[string, string, string[], string[]]> = [
      ['فريق الوسط — SAMPLE', zoneIds.central, ['cleaning', 'ac'], [staffIds[0]!, staffIds[2]!]],
      ['فريق الوسط ٢ — SAMPLE', zoneIds.central, ['cleaning'], [staffIds[1]!]],
      ['فريق الشمال — SAMPLE', zoneIds.north, ['cleaning', 'ac'], [staffIds[3]!]],
      ['فريق الجنوب — SAMPLE', zoneIds.south, ['cleaning'], [staffIds[0]!]],
    ];
    for (let index = 0; index < crews.length; index += 1) {
      const [name, zoneId, skills, members] = crews[index]!;
      const crewId = await one(
        client,
        `INSERT INTO crews (name_ar, zone_id, vehicle_id, skills, is_sample)
         VALUES ($1, $2, $3, $4, true) RETURNING id`,
        [name, zoneId, vehicleIds[index] ?? null, skills],
      );
      for (const member of members) {
        await client.query('INSERT INTO crew_members (crew_id, staff_id) VALUES ($1, $2)', [
          crewId,
          member,
        ]);
      }
      await seedAvailability(client, crewId);
    }

    await client.query(
      `INSERT INTO addresses (customer_id, label, district, street, building, notes, geom, zone_id, is_sample)
       VALUES ($1, 'المنزل — SAMPLE', 'الصفراء', 'شارع الأمير سلطان', '12', 'اتصل عند الوصول',
               ST_SetSRID(ST_MakePoint(43.9750, 26.3260), 4326), $2, true)`,
      [customer, zoneIds.central],
    );
    await client.query(
      `INSERT INTO addresses (customer_id, label, district, street, building, notes, geom, zone_id, is_sample)
       VALUES ($1, 'العمل — SAMPLE', 'النهضة', 'طريق الملك عبدالعزيز', '8', null,
               ST_SetSRID(ST_MakePoint(43.9700, 26.3800), 4326), $2, true)`,
      [customer, zoneIds.north],
    );

    await client.query('COMMIT');
    const totp = generateTotp(SAMPLE_TOTP_SECRET);
    console.log('\nSAMPLE data loaded (all rows labelled SAMPLE).');
    console.log(
      'Admin dashboard: admin@sample.local / dispatcher@sample.local / finance@sample.local / support@sample.local',
    );
    console.log(`Password: ${SAMPLE_ADMIN_PASSWORD}`);
    console.log(`TOTP secret: ${SAMPLE_TOTP_SECRET}  current code: ${totp}`);
    console.log(
      'Customer/staff phones: +966500000001 customer, +966500000002 staff, +966500000003 dispatcher.',
    );
    console.log(
      'OTP is written to the API log (log adapter) in development. Never use this data in production.\n',
    );
    void admin;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function one(client: Client, text: string, values: unknown[] = []): Promise<string> {
  const result = await client.query<{ id: string }>(text, values);
  return result.rows[0]!.id;
}

async function seedZones(
  client: Client,
): Promise<{ central: string; north: string; south: string }> {
  const insert = async (slug: string, nameAr: string, wkt: string) =>
    one(
      client,
      `INSERT INTO zones (slug, name_ar, name_en, status, boundary, is_sample)
       VALUES ($1, $2, $3, 'published', ST_SetSRID(ST_GeomFromText($4), 4326), true) RETURNING id`,
      [slug, nameAr, slug, wkt],
    );
  return {
    central: await insert(
      'buraidah-central',
      'وسط بريدة — SAMPLE',
      'POLYGON((43.94 26.30, 44.02 26.30, 44.02 26.36, 43.94 26.36, 43.94 26.30))',
    ),
    north: await insert(
      'buraidah-north',
      'شمال بريدة — SAMPLE',
      'POLYGON((43.94 26.36, 44.02 26.36, 44.02 26.42, 43.94 26.42, 43.94 26.36))',
    ),
    south: await insert(
      'buraidah-south',
      'جنوب بريدة — SAMPLE',
      'POLYGON((43.94 26.24, 44.02 26.24, 44.02 26.30, 43.94 26.30, 43.94 26.24))',
    ),
  };
}

async function seedOptions(
  client: Client,
  serviceId: string,
  rows: Array<[string, string, string, number, number, number]>,
) {
  let sort = 0;
  for (const [kind, slug, nameAr, price, delta, duration] of rows) {
    await client.query(
      `INSERT INTO service_options (service_id, kind, slug, name_ar, price_halalas, price_delta_halalas, duration_delta_minutes, sort, is_sample)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)`,
      [serviceId, kind, slug, nameAr, price, delta, duration, sort++],
    );
  }
}

async function seedSettings(client: Client) {
  const settings: Array<[string, unknown, string]> = [
    ['min_app_version', '1.0.0', 'أقل إصدار مسموح للتطبيق'],
    ['daily_cap_global', 15, 'الحد اليومي للحجوزات (المرحلة التجريبية)'],
    ['booking_horizon_days', 30, 'أقصى مدة مستقبلية للحجز'],
    ['lead_time_minutes', 120, 'أقل مهلة قبل الموعد'],
    ['slot_hold_ttl_minutes', 10, 'مدة حجز الموعد المؤقت'],
    [
      'work_hours',
      { open: '09:00', close: '19:00', days: [0, 1, 2, 3, 4, 6] },
      'ساعات العمل (الجمعة مغلق)',
    ],
    ['killswitch.bookings', false, 'إيقاف الحجوزات فوراً'],
    ['killswitch.payments', false, 'إيقاف المدفوعات فوراً'],
    ['killswitch.zones_paused', false, 'إيقاف كل المناطق'],
    ['refund_second_approver_threshold_halalas', 50000, 'حد الموافقة الثانية للاسترداد'],
    [
      'custom_quote_approval_threshold_halalas',
      200000,
      'حد موافقة المدير على بنود عرض السعر المخصصة',
    ],
    [
      'refund_matrix',
      {
        customer_before_free_hours: 'full',
        customer_after_free_hours: 'policy_late_bps',
        company_cancel: 'full',
        noteAr: 'يتطلب اعتماد المالية والمحاسب. الأرقام تجريبية.',
      },
      'مصفوفة الاسترداد — تتطلب اعتماد المحاسب',
    ],
    ['system_user_id', null, 'حساب النظام للاسترداد التلقائي'],
    ['tax_invoice_enabled', false, 'لا تصدر فاتورة ضريبية حتى الاعتماد'],
    ['terms_legal_review', 'pending', 'مراجعة قانونية مطلوبة قبل الإطلاق'],
  ];
  for (const [key, value, description] of settings) {
    await client.query(
      `INSERT INTO system_settings (key, value, description_ar) VALUES ($1, $2::jsonb, $3)`,
      [key, JSON.stringify(value), description],
    );
  }
  const flags: Array<[string, boolean, string]> = [
    ['approved_payment_terms', false, 'شروط سداد معتمدة — معطلة في MVP'],
    ['tax_invoice_enabled', false, 'الفواتير الضريبية — تتطلب اعتماد المحاسب'],
    ['quotes_enabled', true, 'عروض الأسعار'],
    ['staff_offline_queue', false, 'طابور العمل دون اتصال — المرحلة القادمة'],
    ['reconciliation_alerting', true, 'تنبيهات المطابقة'],
  ];
  for (const [key, enabled, description] of flags) {
    await client.query(
      `INSERT INTO feature_flags (key, enabled, description_ar) VALUES ($1, $2, $3)`,
      [key, enabled, description],
    );
  }
}

async function seedConsent(client: Client) {
  const docs: Array<[string, string, string, string]> = [
    [
      'privacy',
      '1.0',
      'سياسة الخصوصية — SAMPLE',
      'نجمع الحد الأدنى من البيانات اللازمة لإتمام الحجز وتنفيذ الخدمة. هذه مسودة تجريبية تتطلب مراجعة قانونية قبل الإطلاق، ولا تشكل التزاماً نظامياً.',
    ],
    [
      'terms',
      '1.0',
      'الشروط والأحكام — SAMPLE',
      'هذه شروط تجريبية لبيئة الاختبار فقط. تحدد الشركة النطاق والمسؤوليات والتزامات العميل، وتتطلب اعتماد المستشار القانوني.',
    ],
    [
      'cancellation',
      '1.0',
      'سياسة الإلغاء والاسترداد — SAMPLE',
      'تُطبق سياسة الإلغاء المعلنة عند الحجز. الأرقام تجريبية وتتطلب اعتماد المحاسب والمسؤول عن العمل.',
    ],
  ];
  for (const [kind, version, title, body] of docs) {
    await client.query(
      `INSERT INTO consent_documents (kind, version, title_ar, body_ar, status, effective_at)
       VALUES ($1, $2, $3, $4, 'approved', now())`,
      [kind, version, title, body],
    );
  }
}

async function seedPromotion(client: Client) {
  await client.query(
    `INSERT INTO promotions (code, kind, value_bps, min_subtotal_halalas, max_discount_halalas, starts_at, ends_at, max_uses, is_sample)
     VALUES ('SAMPLE10', 'percent', 1000, 10000, 5000, now() - interval '1 day', now() + interval '90 days', 100, true)`,
  );
}

async function seedUser(
  client: Client,
  input: {
    phone?: string;
    email?: string;
    role: 'customer' | 'dispatcher' | 'finance' | 'support' | 'administrator' | 'staff';
    passwordHash?: string;
    name: string;
    system?: boolean;
  },
): Promise<string> {
  const id = await one(
    client,
    `INSERT INTO users (phone, email, role, password_hash, totp_secret, status, is_sample)
     VALUES ($1, $2, $3, $4, $5, 'active', true) RETURNING id`,
    [
      input.phone ?? null,
      input.email ?? null,
      input.role,
      input.passwordHash ?? null,
      input.role === 'customer' || input.role === 'staff' ? null : SAMPLE_TOTP_SECRET,
    ],
  );
  if (input.role === 'customer') {
    await client.query(`INSERT INTO customer_profiles (user_id, full_name_ar) VALUES ($1, $2)`, [
      id,
      input.name,
    ]);
  }
  if (input.role !== 'staff' || input.system) {
    // Every user gets preferences; staff profiles are created separately.
  }
  await client.query('INSERT INTO notification_preferences (user_id) VALUES ($1)', [id]);
  return id;
}

async function seedAvailability(client: Client, crewId: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' });
  for (let offset = 0; offset < 14; offset += 1) {
    const day = formatter.format(new Date(Date.now() + offset * 24 * 60 * 60 * 1000));
    const weekday = new Date(`${day}T12:00:00+03:00`).getUTCDay();
    if (weekday === 5) continue; // Friday closed
    await client.query(
      `INSERT INTO availability_slots (crew_id, starts_at, ends_at, is_sample)
       VALUES ($1, $2::timestamptz, $3::timestamptz, true)`,
      [crewId, `${day}T09:00:00+03:00`, `${day}T19:00:00+03:00`],
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
