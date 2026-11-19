import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { addressInputSchema, type AddressInput } from '@buraidah/contracts';
import { CurrentUser, RequirePermission, type AuthUser } from '../../common/auth-context';
import { zodBody } from '../../common/zod.pipe';
import { AddressesService } from './addresses.service';

const validateSchema = z.object({ lat: z.number(), lng: z.number() });
const updateSchema = addressInputSchema.innerType().partial();

@ApiTags('addresses')
@Controller('me/addresses')
export class AddressesController {
  constructor(private readonly addresses: AddressesService) {}

  @Get()
  @RequirePermission('address.read')
  list(@CurrentUser() user: AuthUser) {
    return this.addresses.list(user.id);
  }

  @Post()
  @RequirePermission('address.write')
  create(@Body(zodBody(addressInputSchema)) body: AddressInput, @CurrentUser() user: AuthUser) {
    return this.addresses.create(user.id, body);
  }

  @Post('validate')
  @RequirePermission('address.read')
  validate(@Body(zodBody(validateSchema)) body: z.infer<typeof validateSchema>) {
    return this.addresses.validatePoint(body.lat, body.lng);
  }

  @Patch(':id')
  @RequirePermission('address.write')
  update(
    @Param('id') id: string,
    @Body(zodBody(updateSchema)) body: Partial<AddressInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.addresses.update(user.id, id, body);
  }

  @Delete(':id')
  @RequirePermission('address.write')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.addresses.remove(user.id, id);
  }
}
