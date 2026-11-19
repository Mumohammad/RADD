import { Module } from '@nestjs/common';
import { DemoPaymentProvider, PAYMENT_PROVIDER } from './provider';
import { PaymentsService } from './payments.service';
import { PaymentsController } from './payments.controller';

@Module({
  providers: [
    {
      provide: PAYMENT_PROVIDER,
      // Fails app start in production, which is the intended hard stop (ADR-008).
      useFactory: () => new DemoPaymentProvider(),
    },
    PaymentsService,
  ],
  controllers: [PaymentsController],
  exports: [PaymentsService],
})
export class PaymentsModule {}
