import type { Ticket, Zone } from './types';

export type Access = 'in' | 'free' | 'out';

export function accessOf(zone: Zone, ticket: Ticket): Access {
  if (zone.free) return 'free';
  return ticket.covers.includes(zone.id) ? 'in' : 'out';
}
