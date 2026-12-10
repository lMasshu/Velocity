import type { AdminRange } from '../../../../core/ports/adminRepository.js';

// Utilitaires partagés par les modules du dépôt d'administration.

export function rangeToDays(range: AdminRange): number {
  switch (range) {
    case '7d':
      return 7;
    case '30d':
      return 30;
    case '90d':
      return 90;
  }
}

export function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, '\\$&');
}
