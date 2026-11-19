import { describe, expect, it } from 'vitest';
import {
  bookingMachine,
  canTransition,
  machines,
  paymentMachine,
  quoteMachine,
  refundMachine,
  type Role,
  type StateMachine,
} from './state-machines';
import { hasPermission, rolePermissions } from './permissions';

const roles: Role[] = [
  'customer',
  'staff',
  'dispatcher',
  'finance',
  'administrator',
  'support',
  'system',
];

function assertMatrix<S extends string>(machine: StateMachine<S>): void {
  for (const from of machine.states) {
    for (const to of machine.states) {
      for (const role of roles) {
        const definition = machine.transitions.find((item) => item.from === from && item.to === to);
        const reason = definition?.reasonRequired ? 'documented reason' : undefined;
        const result = canTransition(machine, from, to, role, reason);
        if (!definition) {
          expect(result.ok, `${machine.name} ${from} -> ${to} must be illegal`).toBe(false);
          expect(result.code).toBe('ILLEGAL_TRANSITION');
        } else if (!definition.actors.includes(role)) {
          expect(result.ok, `${machine.name} ${from} -> ${to} by ${role} must be denied`).toBe(
            false,
          );
          expect(result.code).toBe('ACTOR_NOT_ALLOWED');
        } else {
          expect(result.ok, `${machine.name} ${from} -> ${to} by ${role} must be allowed`).toBe(
            true,
          );
        }
      }
    }
  }
}

describe('generated legality matrices (MVP-047, MVP-049)', () => {
  it.each(Object.values(machines))('$name has no undefined states', (machine) => {
    expect(machine.states).toContain(machine.initial);
    for (const transition of machine.transitions) {
      expect(machine.states).toContain(transition.from);
      expect(machine.states).toContain(transition.to);
    }
  });

  it('booking matrix matches the definition for every state, target and actor', () =>
    assertMatrix(bookingMachine));
  it('quote matrix matches the definition for every state, target and actor', () =>
    assertMatrix(quoteMachine));
  it('payment matrix matches the definition for every state, target and actor', () =>
    assertMatrix(paymentMachine));
  it('refund matrix matches the definition for every state, target and actor', () =>
    assertMatrix(refundMachine));

  it('requires a reason where the definition demands one', () => {
    expect(canTransition(bookingMachine, 'draft', 'cancelled_by_customer', 'customer').code).toBe(
      'REASON_REQUIRED',
    );
    expect(
      canTransition(bookingMachine, 'draft', 'cancelled_by_customer', 'customer', 'changed mind')
        .ok,
    ).toBe(true);
  });

  it('prevents staff from assigning crews and customers from starting jobs', () => {
    expect(canTransition(bookingMachine, 'confirmed', 'assigned', 'staff').code).toBe(
      'ACTOR_NOT_ALLOWED',
    );
    expect(canTransition(bookingMachine, 'assigned', 'en_route', 'customer').code).toBe(
      'ACTOR_NOT_ALLOWED',
    );
  });

  it('only allows a completed booking to open a refund', () => {
    for (const to of bookingMachine.states) {
      const allowed = to === 'refund_pending';
      expect(
        canTransition(bookingMachine, 'completed', to, 'administrator', 'documented reason').ok,
      ).toBe(allowed);
    }
  });
});

describe('role permissions (MVP-135)', () => {
  it('gives administrators every permission', () => {
    for (const permission of rolePermissions.administrator) {
      expect(hasPermission('administrator', permission)).toBe(true);
    }
  });

  it('keeps dispatchers out of finance, tickets-out-of-scope and audit', () => {
    expect(hasPermission('dispatcher', 'payment.refund')).toBe(false);
    expect(hasPermission('dispatcher', 'audit.read')).toBe(false);
    expect(hasPermission('dispatcher', 'booking.read.all')).toBe(true);
  });

  it('keeps customers to their own bookings', () => {
    expect(hasPermission('customer', 'booking.read.own')).toBe(true);
    expect(hasPermission('customer', 'booking.read.all')).toBe(false);
    expect(hasPermission('customer', 'staff.jobs.read')).toBe(false);
  });

  it('denies staff prices and payment data', () => {
    expect(hasPermission('staff', 'payment.read.all')).toBe(false);
    expect(hasPermission('staff', 'invoice.read.all')).toBe(false);
    expect(hasPermission('staff', 'staff.jobs.read')).toBe(true);
  });
});
