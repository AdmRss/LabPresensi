import type { Role } from '@/types';

export const roleLabels = {
  aslab: 'Asisten Lab',
  asprak: 'Asprak',
  praktikan: 'Praktikan',
} satisfies Record<Role, string>;
