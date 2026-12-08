export const PRIVACY_KINDS = [
  'access', 'rectification', 'erasure', 'restriction',
  'objection', 'portability', 'withdrawal',
] as const;

export type PrivacyKind = typeof PRIVACY_KINDS[number];
export const PRIVACY_DECISIONS = ['needs_information', 'extended', 'completed', 'refused', 'erasing'] as const;
export type PrivacyDecision = typeof PRIVACY_DECISIONS[number];

export interface PrivacyRequest {
  id: string;
  kind: PrivacyKind;
  detail: string;
  status: 'awaiting_confirmation' | 'received' | PrivacyDecision;
  createdAt: string;
  dueAt: string;
  response: string | null;
  supplement: string | null;
  exportExpiresAt: string | null;
}

export interface OfficerPrivacyRequest extends PrivacyRequest {
  playerId: string;
  username: string;
}

export interface PrivacyRepository {
  listMine(playerId: string): Promise<PrivacyRequest[]>;
  submit(
    playerId: string, kind: PrivacyKind, detail: string, confirmationHash: string | null,
  ): Promise<'created' | 'confirmation_pending' | 'already_open'>;
  confirm(playerId: string, hash: string): Promise<boolean>;
  addSupplement(playerId: string, id: string, message: string): Promise<boolean>;
  readExport(playerId: string, id: string): Promise<string | null>;
  listForOfficer(actorId: string): Promise<OfficerPrivacyRequest[] | null>;
  respond(
    actorId: string, id: string, decision: PrivacyDecision, response: string, exportedJson: string | null,
  ): Promise<'saved' | 'forbidden' | 'unavailable'>;
}
