import type { Role } from './state-machines';

/**
 * Every route declares one of these permissions. The guard denies by default.
 * Resource-level checks (ownership, assignment, zone scope) run after this.
 */
export const permissions = [
  'auth.self',
  'profile.read',
  'profile.write',
  'address.read',
  'address.write',
  'catalog.read',
  'catalog.write',
  'availability.read',
  'booking.create',
  'booking.read.own',
  'booking.read.assigned',
  'booking.read.all',
  'booking.cancel.own',
  'booking.cancel.any',
  'booking.assign',
  'booking.reschedule',
  'booking.transition',
  'pricing.preview',
  'quote.create',
  'quote.read',
  'quote.accept',
  'payment.initiate',
  'payment.read.own',
  'payment.read.all',
  'payment.refund',
  'payment.reconcile',
  'invoice.read.own',
  'invoice.read.all',
  'receipt.issue',
  'staff.jobs.read',
  'staff.transition',
  'staff.event.create',
  'staff.photo.upload',
  'dispatch.read',
  'zone.write',
  'crews.write',
  'ticket.read.own',
  'ticket.read.all',
  'ticket.write',
  'review.write',
  'review.moderate',
  'promotion.write',
  'notification.prefs.write',
  'consent.read.own',
  'account.delete.request',
  'settings.read',
  'settings.write',
  'killswitch.write',
  'featureflag.write',
  'audit.read',
  'role.write',
  'user.admin.write',
  'metrics.read',
  'finance.export',
  'comp_bookings.create',
  'privacy.request',
] as const;
export type Permission = (typeof permissions)[number];

const customerPermissions: Permission[] = [
  'auth.self',
  'profile.read',
  'profile.write',
  'address.read',
  'address.write',
  'catalog.read',
  'availability.read',
  'booking.create',
  'booking.read.own',
  'booking.cancel.own',
  'booking.reschedule',
  'pricing.preview',
  'quote.read',
  'quote.accept',
  'payment.initiate',
  'payment.read.own',
  'invoice.read.own',
  'ticket.read.own',
  'ticket.write',
  'review.write',
  'notification.prefs.write',
  'consent.read.own',
  'account.delete.request',
  'privacy.request',
];

const staffPermissions: Permission[] = [
  'auth.self',
  'catalog.read',
  'booking.read.assigned',
  'staff.jobs.read',
  'staff.transition',
  'staff.event.create',
  'staff.photo.upload',
];

const dispatcherPermissions: Permission[] = [
  'auth.self',
  'catalog.read',
  'booking.read.all',
  'booking.cancel.any',
  'booking.assign',
  'booking.reschedule',
  'booking.transition',
  'quote.create',
  'quote.read',
  'dispatch.read',
  'zone.write',
  'crews.write',
  'ticket.read.all',
  'ticket.write',
  'settings.read',
];

const financePermissions: Permission[] = [
  'auth.self',
  'booking.read.all',
  'payment.read.all',
  'payment.refund',
  'payment.reconcile',
  'invoice.read.all',
  'receipt.issue',
  'finance.export',
  'comp_bookings.create',
  'settings.read',
];

const supportPermissions: Permission[] = [
  'auth.self',
  'booking.read.all',
  'ticket.read.all',
  'ticket.write',
  'privacy.request',
  'settings.read',
];

const administratorPermissions: Permission[] = [...permissions];

export const rolePermissions: Record<Exclude<Role, 'system'>, readonly Permission[]> = {
  customer: customerPermissions,
  staff: staffPermissions,
  dispatcher: dispatcherPermissions,
  finance: financePermissions,
  support: supportPermissions,
  administrator: administratorPermissions,
};

export function hasPermission(role: Role, permission: Permission): boolean {
  if (role === 'system') return true;
  return rolePermissions[role].includes(permission);
}
