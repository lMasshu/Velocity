import { describe, expect, it } from 'vitest';
import {
  decideMessageDeletion,
  decideMessageEdit,
  DELETED_MESSAGE_TEXT,
  isWithinEditWindow,
  MESSAGE_EDIT_WINDOW_MS,
  replyPreview,
  type EditableMessage,
} from './messageEditing.js';

// Caractère construit par son code : aucune séquence d'échappement dans ce fichier.
const EMOJI = String.fromCodePoint(0x1f3c3);
const LEA = '1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71';
const MAX = '0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d';
const sentAt = new Date('2026-12-06T08:12:31.402Z');
const after = (ms: number) => new Date(sentAt.getTime() + ms);
const message: EditableMessage = { senderId: LEA, body: 'Rendez-vous à 9 h', createdAt: sentAt, deletedAt: null };

describe('modification d’un message', () => {
  it('ouvre la modification pendant 15 minutes, borne exclue', () => {
    expect(MESSAGE_EDIT_WINDOW_MS).toBe(15 * 60 * 1000);
    expect(isWithinEditWindow(sentAt, after(0))).toBe(true);
    expect(isWithinEditWindow(sentAt, after(MESSAGE_EDIT_WINDOW_MS - 1))).toBe(true);
    expect(isWithinEditWindow(sentAt, after(MESSAGE_EDIT_WINDOW_MS))).toBe(false);
    // Horloge de Node en retard sur celle de la base : la modification reste ouverte.
    expect(isWithinEditWindow(sentAt, after(-5000))).toBe(true);
  });

  it('modifie son propre message dans le délai', () => {
    expect(decideMessageEdit(message, LEA, 'Rendez-vous à 10 h', after(60_000))).toBe('edit');
  });

  it('refuse après 15 minutes', () => {
    expect(decideMessageEdit(message, LEA, 'Rendez-vous à 10 h', after(MESSAGE_EDIT_WINDOW_MS))).toBe(
      'edit-window-closed',
    );
  });

  it('répond sans rien écrire pour le même texte, même après le délai (réessai)', () => {
    expect(decideMessageEdit(message, LEA, 'Rendez-vous à 9 h', after(60_000))).toBe('unchanged');
    expect(decideMessageEdit(message, LEA, 'Rendez-vous à 9 h', after(MESSAGE_EDIT_WINDOW_MS * 2))).toBe('unchanged');
  });

  it('refuse le message d’un autre avant tout autre contrôle', () => {
    expect(decideMessageEdit(message, MAX, 'Autre texte', after(0))).toBe('not-own-message');
    const deleted = { ...message, body: null, deletedAt: after(1000) };
    expect(decideMessageEdit(deleted, MAX, 'Autre texte', after(0))).toBe('not-own-message');
  });

  it('refuse un message supprimé, même dans le délai', () => {
    const deleted = { ...message, body: null, deletedAt: after(1000) };
    expect(decideMessageEdit(deleted, LEA, 'Rendez-vous à 10 h', after(2000))).toBe('message-deleted');
    expect(decideMessageEdit(deleted, LEA, 'Rendez-vous à 10 h', after(MESSAGE_EDIT_WINDOW_MS * 2))).toBe(
      'message-deleted',
    );
  });
});

describe('suppression d’un message', () => {
  it('supprime son propre message, sans limite de temps', () => {
    expect(decideMessageDeletion(message, LEA)).toBe('delete');
  });

  it('est idempotente sur un message déjà supprimé', () => {
    expect(decideMessageDeletion({ ...message, deletedAt: after(1000) }, LEA)).toBe('already-deleted');
  });

  it('refuse le message d’un autre, supprimé ou non', () => {
    expect(decideMessageDeletion(message, MAX)).toBe('not-own-message');
    expect(decideMessageDeletion({ ...message, deletedAt: after(1000) }, MAX)).toBe('not-own-message');
  });
});

describe('extrait du message cité', () => {
  it('garde 160 caractères comptés en points de code, comme LEFT(body, 160)', () => {
    expect(replyPreview('Court')).toBe('Court');
    expect(replyPreview('a'.repeat(200))).toBe('a'.repeat(160));
    expect(replyPreview(EMOJI.repeat(200))).toBe(EMOJI.repeat(160));
    expect(replyPreview(`${'a'.repeat(159)}${EMOJI}b`)).toBe(`${'a'.repeat(159)}${EMOJI}`);
  });

  it('remplace le texte d’un message supprimé par un libellé fixe', () => {
    expect(DELETED_MESSAGE_TEXT).toBe('Message supprimé');
  });
});
