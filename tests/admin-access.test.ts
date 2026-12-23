import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { AdminService } from '../server/admin-service';
import { createOnlineApp } from '../server/app';
import { OnlineService } from '../server/online-service';
import { replayRecord } from '../src/match-record';
import { MemoryOnlineRepository } from './helpers/online-repository';

const adminId = '00000000-0000-4000-8000-000000000001';
const playerId = '00000000-0000-4000-8000-000000000002';
const sessionId = '00000000-0000-4000-8000-000000000003';
const visitorId = '00000000-0000-4000-8000-000000000004';
const origin = 'https://example.test';

describe('estadísticas de partidas', () => {
  function report(
    rows: { bucket: number; owner: string; opponent: string | null; matches: number }[],
    period = '30d',
  ) {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows })
      .mockResolvedValueOnce({ rows: [{ firstObservedAt: null }] });
    return new AdminService({ query } as unknown as Pool).matchStats(period);
  }

  it('asocia un invitado distinto a cada cuenta y lo conserva entre días', async () => {
    const data = await report([
      { bucket: 0, owner: 'Rold88', opponent: 'guest', matches: 6 },
      { bucket: 1, owner: 'Rold88', opponent: 'guest', matches: 4 },
      { bucket: 1, owner: 'Lumalisan', opponent: 'guest', matches: 5 },
    ]);
    expect(data).toMatchObject({ matches: 15, players: 4, previousMatches: 0, previousPlayers: 0 });
    expect(data.buckets).toHaveLength(30);
    expect(data.buckets.slice(0, 3).map((b) => b.matches)).toEqual([6, 9, 0]);
  });

  it('deduplica entre modalidades, excluye a la máquina y separa el período anterior', async () => {
    const data = await report(
      [
        { bucket: -1, owner: playerId, opponent: null, matches: 5 },
        { bucket: 0, owner: playerId, opponent: null, matches: 2 },
        { bucket: 8, owner: adminId, opponent: playerId, matches: 1 },
        { bucket: 23, owner: playerId, opponent: adminId, matches: 1 },
      ],
      '24h',
    );
    expect(data).toMatchObject({ matches: 4, players: 2, previousMatches: 5, previousPlayers: 1 });
    expect(data.buckets).toHaveLength(24);
    expect(data.buckets.at(-1)?.end).toBe(data.end);
  });

  it('rechaza períodos desconocidos', async () => {
    await expect(report([], '8d')).rejects.toThrow('Período no válido');
  });
});

describe('administración privada', () => {
  it.each([
    ['42883', 503, 'migraciones'],
    ['42501', 503, 'permisos'],
    ['23503', 409, 'datos vinculados'],
    ['57014', 503, 'ocupada'],
    ['XX000', 503, 'registros del servidor'],
  ] as const)(
    'explica el fallo de eliminación %s sin revelar datos internos',
    async (code, status, message) => {
      const app = await createOnlineApp({
        service: new OnlineService(new MemoryOnlineRepository()),
        origin,
        admin: new AdminService({} as Pool),
        adminUserId: adminId,
        authenticate: async () => ({ id: adminId, isAnonymous: false }),
        async deleteManagedAccount() {
          throw Object.assign(new Error('detalle privado'), { code });
        },
      });
      try {
        const result = await app.inject({
          method: 'DELETE',
          url: '/api/admin?id=' + playerId,
          headers: { origin, authorization: 'Bearer admin' },
        });
        expect(result.statusCode).toBe(status);
        expect(result.json().error).toContain(message);
        expect(result.body).not.toContain('detalle privado');
      } finally {
        await app.close();
      }
    },
  );

  it('protege datos y eliminaciones con la identidad verificada y comprueba el origen', async () => {
    const admin = new AdminService({} as Pool);
    const users = vi.spyOn(admin, 'users').mockResolvedValue({ entries: [], hasMore: false });
    const visit = vi.spyOn(admin, 'visit').mockResolvedValue(undefined);
    const remove = vi.fn(async () => {});
    const app = await createOnlineApp({
      service: new OnlineService(new MemoryOnlineRepository()),
      origin,
      admin,
      adminUserId: adminId,
      deleteManagedAccount: remove,
      async authenticate(token) {
        if (token === 'bad') return null;
        return { id: token === 'player' ? playerId : adminId, isAnonymous: token === 'guest' };
      },
    });
    const headers = (token: string) => ({ origin, authorization: 'Bearer ' + token });
    const url = '/api/admin?view=users';
    try {
      expect((await app.inject(url)).statusCode).toBe(401);
      expect((await app.inject({ url, headers: headers('bad') })).statusCode).toBe(401);
      for (const token of ['player', 'guest']) {
        expect((await app.inject({ url, headers: headers(token) })).statusCode).toBe(403);
        expect(
          (
            await app.inject({
              method: 'DELETE',
              url: '/api/admin?id=' + playerId,
              headers: headers(token),
            })
          ).statusCode,
        ).toBe(403);
      }
      expect(users).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      const result = await app.inject({ url, headers: headers('admin') });
      expect(result.statusCode).toBe(200);
      expect(result.headers['cache-control']).toBe('no-store');
      expect(users).toHaveBeenCalledWith('registeredAt', 'desc', '0');
      expect(
        (
          await app.inject({
            method: 'DELETE',
            url: '/api/admin?id=' + playerId,
            headers: headers('admin'),
          })
        ).statusCode,
      ).toBe(204);
      expect(remove).toHaveBeenCalledExactlyOnceWith(playerId);
      const capture = {
        method: 'POST' as const,
        url: '/api/visit',
        payload: { id: sessionId, visitorId, userId: adminId },
      };
      expect((await app.inject(capture)).statusCode).toBe(403);
      expect((await app.inject({ ...capture, headers: { origin } })).statusCode).toBe(204);
      expect((await app.inject({ ...capture, headers: headers('player') })).statusCode).toBe(204);
      expect(visit.mock.calls).toEqual([
        [sessionId, visitorId, null],
        [sessionId, visitorId, playerId],
      ]);
    } finally {
      await app.close();
    }
  });

  it('cierra como abandono una partida que aún está en el sorteo y liquida el resultado una vez', async () => {
    const repository = new MemoryOnlineRepository();
    const service = new OnlineService(repository);
    await service.request(adminId, { kind: 'search', name: 'Cian' });
    const rival = await service.request(playerId, { kind: 'search', name: 'Ámbar' });
    if (rival.status !== 'playing') throw new Error('No se creó la partida.');
    await repository.transaction('match:' + rival.matchId, async (tx) => {
      const match = (await tx.match(rival.matchId))!;
      expect(match.opening).toBeDefined();
      await service.closeMatchForAccountDeletion(tx, match, playerId);
      await service.closeMatchForAccountDeletion(tx, match, playerId);
    });
    const match = repository.matches.get(rival.matchId)!;
    expect(match.settled).toBe(true);
    expect(match.opening).toBeUndefined();
    expect(replayRecord(match.record).outcome).toEqual({
      type: 'win',
      reason: 'resignation',
      winner: match.players.indexOf(adminId),
    });
    expect(repository.players.get(adminId)?.played).toBe(1);
  });
});
