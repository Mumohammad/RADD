import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { AddressInput } from '@buraidah/contracts';
import { InjectDb } from '../../db/db.module';
import type { Db } from '../../db/schema';
import { badRequest, notFound } from '../../common/errors';
import { CatalogService } from '../catalog/catalog.service';

interface AddressRow {
  id: string;
  label: string;
  district: string;
  street: string;
  building: string | null;
  notes: string | null;
  access_notes: string | null;
  lat: number | null;
  lng: number | null;
  zone_id: string | null;
  zone_name: string | null;
}

@Injectable()
export class AddressesService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly catalog: CatalogService,
  ) {}

  async list(customerId: string) {
    const result = await sql<AddressRow>`
      SELECT a.id, a.label, a.district, a.street, a.building, a.notes, a.access_notes,
             ST_Y(a.geom) AS lat, ST_X(a.geom) AS lng, a.zone_id, z.name_ar AS zone_name
      FROM addresses a
      LEFT JOIN zones z ON z.id = a.zone_id
      WHERE a.customer_id = ${customerId} AND a.deleted_at IS NULL
      ORDER BY a.created_at DESC
    `.execute(this.db);
    return result.rows.map((row) => this.mapAddress(row));
  }

  private mapAddress(row: AddressRow) {
    return {
      id: row.id,
      label: row.label,
      district: row.district,
      street: row.street,
      building: row.building,
      notes: row.notes,
      accessNotes: row.access_notes,
      lat: row.lat,
      lng: row.lng,
      zoneId: row.zone_id,
      zoneNameAr: row.zone_name,
      coverageConfirmed: Boolean(row.zone_id),
    };
  }

  async validatePoint(lat: number, lng: number) {
    const zone = await this.catalog.findZoneForPoint(lat, lng);
    if (!zone) {
      throw badRequest(
        'ADDRESS_OUT_OF_ZONE',
        'The pin is outside the service zones in Buraidah. Move the pin or enter the address manually.',
      );
    }
    return { insideZone: true, zone: { id: zone.id, nameAr: zone.name_ar } };
  }

  async create(customerId: string, input: AddressInput) {
    let zoneId: string | null = null;
    if (input.lat !== undefined && input.lng !== undefined) {
      const zone = await this.catalog.findZoneForPoint(input.lat, input.lng);
      if (!zone) {
        throw badRequest(
          'ADDRESS_OUT_OF_ZONE',
          'This address is outside the service zones in Buraidah',
        );
      }
      zoneId = zone.id;
    }
    const result = await sql<{ id: string; zone_id: string | null }>`
      INSERT INTO addresses (customer_id, label, district, street, building, notes, access_notes, geom, zone_id)
      VALUES (${customerId}, ${input.label}, ${input.district}, ${input.street}, ${input.building ?? null},
              ${input.notes ?? null}, ${input.accessNotes ?? null},
              ${
                input.lat !== undefined && input.lng !== undefined
                  ? sql`ST_SetSRID(ST_MakePoint(${input.lng}, ${input.lat}), 4326)`
                  : sql`NULL`
              },
              ${zoneId})
      RETURNING id, zone_id
    `.execute(this.db);
    const row = result.rows[0]!;
    return {
      id: row.id,
      zoneId: row.zone_id,
      coverageConfirmed: Boolean(row.zone_id),
      manualEntryWarningAr: row.zone_id
        ? null
        : 'لم يتم تأكيد تغطية العنوان لعدم تحديد الموقع. سيتم رفض الحجز إذا كان العنوان خارج نطاق الخدمة.',
    };
  }

  async update(customerId: string, addressId: string, input: Partial<AddressInput>) {
    const existing = await this.db
      .selectFrom('addresses')
      .select(['id'])
      .where('id', '=', addressId)
      .where('customer_id', '=', customerId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    if (!existing) throw notFound('Address not found');

    let zoneId: string | null | undefined;
    if (input.lat !== undefined && input.lng !== undefined) {
      const zone = await this.catalog.findZoneForPoint(input.lat, input.lng);
      if (!zone)
        throw badRequest(
          'ADDRESS_OUT_OF_ZONE',
          'This address is outside the service zones in Buraidah',
        );
      zoneId = zone.id;
    }

    await sql`
      UPDATE addresses SET
        label = COALESCE(${input.label ?? null}, label),
        district = COALESCE(${input.district ?? null}, district),
        street = COALESCE(${input.street ?? null}, street),
        building = COALESCE(${input.building ?? null}, building),
        notes = COALESCE(${input.notes ?? null}, notes),
        access_notes = COALESCE(${input.accessNotes ?? null}, access_notes),
        zone_id = COALESCE(${zoneId ?? null}, zone_id),
        geom = ${
          input.lat !== undefined && input.lng !== undefined
            ? sql`ST_SetSRID(ST_MakePoint(${input.lng}, ${input.lat}), 4326)`
            : sql`geom`
        },
        updated_at = now()
      WHERE id = ${addressId} AND customer_id = ${customerId} AND deleted_at IS NULL
    `.execute(this.db);
    const [address] = await this.list(customerId).then((rows) =>
      rows.filter((row) => row.id === addressId),
    );
    return address;
  }

  async remove(customerId: string, addressId: string) {
    const result = await this.db
      .updateTable('addresses')
      .set({ deleted_at: new Date() })
      .where('id', '=', addressId)
      .where('customer_id', '=', customerId)
      .returning('id')
      .executeTakeFirst();
    if (!result) throw notFound('Address not found');
    return { deleted: true };
  }
}
