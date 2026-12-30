import { rest } from '../../test-utils/msw';
import { server } from '../../test-utils/server';
import { API_BASE, initTestClient } from '../../test-utils/cf-client';
import { cfResponse } from '../../test-utils/cf-response';
import * as api from '@/services/cloudflare';

const accountId = 'acct123';

beforeAll(async () => {
  await initTestClient();
});

describe('Accounts', () => {
  it('getAccounts hits GET /accounts', async () => {
    const accounts = [{ id: 'acct123', name: 'My Account', type: 'standard' }];
    server.use(
      rest.get(`${API_BASE}/accounts`, (_req, res, ctx) => res(ctx.json(cfResponse(accounts))))
    );

    const res = await api.getAccounts();
    expect(res.result).toEqual(accounts);
  });

  it('getAccountMembers hits GET /accounts/:id/members with page and per_page', async () => {
    const members = [{ id: 'm1', user: { email: 'a@b.com' }, status: 'accepted', roles: [] }];
    server.use(
      rest.get(`${API_BASE}/accounts/${accountId}/members`, (req, res, ctx) => {
        expect(req.url.searchParams.get('page')).toBe('2');
        expect(req.url.searchParams.get('per_page')).toBe('50');
        return res(ctx.json(cfResponse(members)));
      })
    );

    const res = await api.getAccountMembers(accountId, 2);
    expect(res.result).toEqual(members);
  });

  it('getAccountMembers defaults to page 1', async () => {
    server.use(
      rest.get(`${API_BASE}/accounts/${accountId}/members`, (req, res, ctx) => {
        expect(req.url.searchParams.get('page')).toBe('1');
        return res(ctx.json(cfResponse([])));
      })
    );

    await api.getAccountMembers(accountId);
  });

  it('getAccountRoles hits GET /accounts/:id/roles', async () => {
    const roles = [{ id: 'r1', name: 'Admin', description: 'Full access', permissions: {} }];
    server.use(
      rest.get(`${API_BASE}/accounts/${accountId}/roles`, (_req, res, ctx) => res(ctx.json(cfResponse(roles))))
    );

    const res = await api.getAccountRoles(accountId);
    expect(res.result).toEqual(roles);
  });

  it('getAccountPermissionGroups hits GET /accounts/:id/iam/permission_groups', async () => {
    const groups = [{ id: 'pg1', name: 'DNS Write', meta: { category: 'DNS', scopes: 'com.cloudflare.api.account.zone' } }];
    server.use(
      rest.get(`${API_BASE}/accounts/${accountId}/iam/permission_groups`, (req, res, ctx) => {
        expect(req.url.searchParams.get('name')).toBe('DNS');
        return res(ctx.json(cfResponse(groups)));
      })
    );

    const res = await api.getAccountPermissionGroups(accountId, { name: 'DNS' });
    expect(res.result).toEqual(groups);
  });

  it('getAccountResourceGroups hits GET /accounts/:id/iam/resource_groups', async () => {
    const groups = [
      { id: 'rg1', name: `com.cloudflare.api.account.${accountId}`, scope: { key: `com.cloudflare.api.account.${accountId}`, objects: [{}] } },
    ];
    server.use(
      rest.get(`${API_BASE}/accounts/${accountId}/iam/resource_groups`, (_req, res, ctx) => res(ctx.json(cfResponse(groups))))
    );

    const res = await api.getAccountResourceGroups(accountId);
    expect(res.result).toEqual(groups);
  });

  it('inviteAccountMemberWithPolicies posts email and policies', async () => {
    const policies = [
      { access: 'allow' as const, permission_groups: [{ id: 'pg1' }], resource_groups: [{ id: 'rg1' }] },
    ];
    const member = { id: 'm3', user: { email: 'p@example.com' }, status: 'pending', policies };
    server.use(
      rest.post(`${API_BASE}/accounts/${accountId}/members`, async (req, res, ctx) => {
        expect(await req.json()).toEqual({ email: 'p@example.com', policies });
        return res(ctx.json(cfResponse(member)));
      })
    );

    const res = await api.inviteAccountMemberWithPolicies(accountId, { email: 'p@example.com', policies });
    expect(res.result).toEqual(member);
  });

  it('updateAccountMemberPolicies puts { policies } (no policy id sent)', async () => {
    const policies = [
      { access: 'allow' as const, permission_groups: [{ id: 'pg1' }, { id: 'pg2' }], resource_groups: [{ id: 'rg1' }] },
    ];
    server.use(
      rest.put(`${API_BASE}/accounts/${accountId}/members/m1`, async (req, res, ctx) => {
        const body = await req.json();
        expect(body).toEqual({ policies });
        expect(body.policies[0].id).toBeUndefined();
        return res(ctx.json(cfResponse({ id: 'm1', policies })));
      })
    );

    const res = await api.updateAccountMemberPolicies(accountId, 'm1', policies);
    expect((res.result as any).id).toBe('m1');
  });

  it('inviteAccountMember posts email, roles and status', async () => {
    const invite = { email: 'new@example.com', roles: ['r1'], status: 'pending' as const };
    const member = { id: 'm2', user: { email: invite.email }, status: 'pending', roles: ['r1'] };
    server.use(
      rest.post(`${API_BASE}/accounts/${accountId}/members`, async (req, res, ctx) => {
        expect(await req.json()).toEqual(invite);
        return res(ctx.json(cfResponse(member)));
      })
    );

    const res = await api.inviteAccountMember(accountId, invite);
    expect(res.result).toEqual(member);
  });

  it('updateAccountMemberRoles puts full role objects', async () => {
    const roles = [{ id: 'r1', name: 'Admin', description: 'Full access', permissions: {} }];
    const member = { id: 'm1', user: { email: 'a@b.com' }, status: 'accepted', roles };
    server.use(
      rest.put(`${API_BASE}/accounts/${accountId}/members/m1`, async (req, res, ctx) => {
        expect(await req.json()).toEqual({ roles });
        return res(ctx.json(cfResponse(member)));
      })
    );

    const res = await api.updateAccountMemberRoles(accountId, 'm1', roles as any);
    expect(res.result).toEqual(member);
  });

  it('removeAccountMember hits DELETE /accounts/:id/members/:memberId', async () => {
    server.use(
      rest.delete(`${API_BASE}/accounts/${accountId}/members/m1`, (_req, res, ctx) => res(ctx.json(cfResponse({ id: 'm1' }))))
    );

    const res = await api.removeAccountMember(accountId, 'm1');
    expect(res.result).toEqual({ id: 'm1' });
  });
});
