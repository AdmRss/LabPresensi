import type { Role } from '@/types';

export const roleLabels = {
  ADMIN: 'Admin',
  ASISTEN: 'Asprak',
  'ASISTEN LAB': 'Aslab',
  PRAKTIKAN: 'Praktikan',
} satisfies Record<Role, string>;
