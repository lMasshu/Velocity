import { describe, expect, it } from 'vitest';
import { restrictedAccountSql, visibleAccountSql } from './accountRestriction.js';

/** Le comportement en base est vérifié par pgAccountRestriction.integration.test.ts. */
describe('prédicats SQL des comptes restreints', () => {
  it('portent sur l’alias demandé', () => {
    expect(visibleAccountSql('peer')).toContain("peer.account_status = 'active'");
    expect(visibleAccountSql('peer')).toContain('peer.suspended_until <= now()');
    expect(restrictedAccountSql('r')).toContain("r.account_status <> 'active'");
    expect(restrictedAccountSql('r')).toContain('r.suspended_until > now()');
  });

  it('refusent un alias qui ne serait pas un identifiant SQL écrit en dur', () => {
    for (const alias of ['', 'p.id', '1p', "p; DROP TABLE players; --"]) {
      expect(() => visibleAccountSql(alias), alias).toThrow(/Alias SQL invalide/);
      expect(() => restrictedAccountSql(alias), alias).toThrow(/Alias SQL invalide/);
    }
  });
});
