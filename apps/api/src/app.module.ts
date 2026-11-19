import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { DbModule } from './db/db.module';
import { AuthGuard } from './common/guards';
import { ProblemDetailsFilter } from './common/errors';
import { AuthModule } from './modules/auth/auth.module';
import { SettingsModule } from './modules/settings/settings.service';
import { CatalogModule } from './modules/catalog/catalog.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { AddressesModule } from './modules/addresses/addresses.module';
import { AvailabilityModule } from './modules/availability/availability.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { QuotesModule } from './modules/quotes/quotes.module';
import { PaymentsModule } from './payments/payments.module';
import { AdminModule } from './modules/admin/admin.module';
import { StaffModule } from './modules/staff/staff.module';
import { SupportModule } from './modules/support/support.module';
import { HealthController } from './modules/health/health.controller';
import { StorageModule } from './common/storage';

@Module({
  imports: [
    DbModule,
    StorageModule,
    SettingsModule,
    AuthModule,
    CatalogModule,
    PricingModule,
    AddressesModule,
    AvailabilityModule,
    BookingsModule,
    QuotesModule,
    PaymentsModule,
    AdminModule,
    StaffModule,
    SupportModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
export class AppModule {}
