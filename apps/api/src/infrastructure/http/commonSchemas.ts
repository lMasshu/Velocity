import { z } from 'zod';

/** Un peu plus d'un an : couvre « l'année en cours » quel que soit le fuseau. */
const MAX_SUMMARY_SPAN_MS = 370 * 24 * 60 * 60 * 1000;

export const summaryQuerySchema = z
  .object({
    from: z
      .string({ error: 'Paramètre from obligatoire (date ISO)' })
      .datetime({ offset: true, message: 'Paramètre from invalide (date ISO)' }),
    to: z
      .string({ error: 'Paramètre to obligatoire (date ISO)' })
      .datetime({ offset: true, message: 'Paramètre to invalide (date ISO)' }),
  })
  .refine((q) => Date.parse(q.to) > Date.parse(q.from), {
    message: 'to doit être postérieur à from',
  })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= MAX_SUMMARY_SPAN_MS, {
    message: 'Période trop longue (un an maximum)',
  });

export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Données invalides';
}
