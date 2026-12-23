import { describe, expect, it } from 'vitest';
import { RankingService } from '../server/ranking-service';
import { OnlineService } from '../server/online-service';
import { AccountService } from '../server/account-service';
import { createOnlineApp } from '../server/app';
import { replayRecord } from '../src/match-record';
import { createPlayerProgression, levelProgress, xpForLevel } from '../src/progression';
import { MemoryOnlineRepository } from './helpers/online-repository';

const now = Date.parse('2026-10-25T12:00:00Z');
const a = '00000000-0000-0000-0000-000000000001';
const b = '00000000-0000-0000-0000-000000000002';

describe('clasificación compartida', () => {
  it('conserva las mejores posiciones previas aunque la posición actual empeore', async () => {
    const repository = new MemoryOnlineRepository();
    const accounts = new AccountService(repository);
    const first = createPlayerProgression();
    first.ratings.machine = 980;
    first.matches['2026-10-20T10:00:00Z'] = {
      mode: 'machine',
      difficulty: 0,
      metrics: {},
      completedAt: '2026-10-20T10:00:00Z',
      result: 1,
    };
    first.matches['2026-10-24T10:00:00Z'] = {
      mode: 'machine',
      difficulty: 0,
      metrics: {},
      completedAt: '2026-10-24T10:00:00Z',
      result: 0,
    };
    const second = createPlayerProgression();
    second.ratings.machine = 1040;
    second.matches['2026-10-23T10:00:00Z'] = {
      mode: 'machine',
      difficulty: 0,
      metrics: {},
      completedAt: '2026-10-23T10:00:00Z',
      result: 1,
    };
    for (const [id, progress] of [
      [a, first],
      [b, second],
    ] as const) {
      await accounts.request(id, {
        kind: 'save',
        revision: 0,
        data: { 'hexagonal:progression:v1': JSON.stringify(progress) },
      });
    }
    const service = new RankingService(repository, () => now);
    const profile = await service.ownProfile(a);
    expect(profile.positions?.machine).toBe(2);
    expect(profile.records.machine).toMatchObject({ monthlyPosition: 1, historicalPosition: 1 });
    expect(profile.positions?.online).toBeNull();
    expect(profile.records.online.monthlyPosition).toBeNull();
  });
  it('comparte perfiles sincronizados, filtra fechas y pagina sin exponer los guardados', async () => {
    const repository = new MemoryOnlineRepository();
    const accounts = new AccountService(repository);
    for (let i = 0; i < 53; i++) {
      const progress = createPlayerProgression();
      progress.ratings.machine = 1200;
      progress.matches['2026-10-25T10:00:00Z'] = {
        mode: 'machine',
        metrics: {},
        difficulty: 1,
        result: 1,
        completedAt: '2026-10-25T10:00:00Z',
      };
      progress.matches['2026-08-01T10:00:00Z'] = {
        mode: 'machine',
        metrics: {},
        difficulty: 1,
        result: 0,
        completedAt: '2026-08-01T10:00:00Z',
      };
      await accounts.request(String(i).padStart(3, '0'), {
        kind: 'save',
        revision: 0,
        data: {
          'hexagonal:user-profile:v1': JSON.stringify({ name: `Jugador ${i}` }),
          'hexagonal:progression:v1': JSON.stringify(progress),
          'atlas-match-history-v1': JSON.stringify('private-save'),
        },
      });
    }
    const service = new RankingService(repository, () => now);
    const first = await service.list({ mode: 'machine', period: 'all', page: 0 });
    const last = await service.list({ mode: 'machine', period: 'all', page: 1 });
    expect(first).toMatchObject({ total: 53, pageSize: 50 });
    expect(first.entries).toHaveLength(50);
    expect(last.entries).toHaveLength(3);
    const lastProfile = await service.profile(last.entries[0]!.playerId!);
    expect(lastProfile.positions?.machine).toBe(51);
    expect(lastProfile.records.machine).toMatchObject({
      monthlyPosition: 51,
      historicalPosition: 51,
    });
    expect(last.entries[0]).toMatchObject({
      position: 51,
      name: 'Jugador 50',
      played: 2,
      wins: 1,
      losses: 1,
      rating: 1200,
    });
    expect(Object.keys(first.entries[0]!).sort()).toEqual(
      [
        'position',
        'name',
        'played',
        'wins',
        'draws',
        'losses',
        'rating',
        'playerId',
        'profile',
        'xp',
      ].sort(),
    );
    const month = await service.list({ mode: 'machine', period: 'month', page: 0 });
    expect(month.entries[0]).toMatchObject({ played: 1, wins: 1, losses: 0, rating: 1020 });
    expect((await service.list({ mode: 'online', period: 'all', page: 0 })).total).toBe(0);
  });

  it('usa resultados y Elo del servidor para ambos jugadores, también con registros anteriores', async () => {
    const repository = new MemoryOnlineRepository();
    let clock = now;
    for (const id of [a, b]) repository.accounts.set(id, { revision: 1, data: {} });
    const online = new OnlineService(repository, () => clock);
    await online.request(a, { kind: 'search', name: 'Cian' });
    const state = await online.request(b, { kind: 'search', name: 'Ámbar' });
    if (state.status !== 'playing') throw new Error('Debe haber partida');
    const players = repository.matches.get(state.matchId)!.players;
    const startingPlayer = replayRecord(state.record).activePlayer;
    const loser = players[startingPlayer];
    const winner = players[1 - startingPlayer]!;
    const loserName = loser === a ? 'Cian' : 'Ámbar';
    const winnerName = winner === b ? 'Ámbar' : 'Cian';
    // Let any opening countdown expire while the first turn is still active.
    clock += 60_000;
    await online.request(loser, { kind: 'resign', matchId: state.matchId });
    const progress = createPlayerProgression();
    progress.xp = xpForLevel(15);
    progress.matches['2026-10-25T10:00:00Z'] = {
      mode: 'machine',
      difficulty: 1,
      metrics: {},
      completedAt: '2026-10-25T10:00:00Z',
      result: 1,
    };
    const saved = await new AccountService(repository).request(winner, {
      kind: 'save',
      revision: 1,
      data: { 'hexagonal:progression:v1': JSON.stringify(progress) },
    });
    repository.players.set('unregistered', {
      id: 'unregistered',
      name: 'Invitado',
      elo: 3000,
      played: 1,
    });
    const service = new RankingService(repository, () => clock);
    const query = { mode: 'online', period: 'all', page: 0 } as const;
    const result = await service.list(query);
    expect(result.entries).toMatchObject([
      {
        name: winnerName,
        position: 1,
        played: 1,
        wins: 1,
        rating: 1020,
        xp: JSON.parse(saved.data['hexagonal:progression:v1']!).xp,
      },
      { name: loserName, position: 2, played: 1, losses: 1, rating: 980, xp: 0 },
    ]);
    expect(result.entries[0]).not.toHaveProperty('id');
    for (const period of ['all', 'month'] as const) {
      const onlineRanking = await service.list({ ...query, period });
      const machineRanking = await service.list({ ...query, mode: 'machine', period });
      const { playerId, xp } = onlineRanking.entries[0]!;
      expect(machineRanking.entries[0]).toMatchObject({ playerId, xp });
      expect(levelProgress(xp!).tier + 1).toBe(3);
    }
    // Duplicate polls and a forged cloud rating cannot add victories or alter Elo.
    await online.request(winner, { kind: 'state' });
    const forged = createPlayerProgression();
    forged.ratings.online = 99999;
    forged.matches.fake = {
      mode: 'online',
      metrics: {},
      difficulty: 0,
      completedAt: new Date(clock).toISOString(),
      result: 1,
    };
    await new AccountService(repository).request(loser, {
      kind: 'save',
      revision: 1,
      data: { 'hexagonal:progression:v1': JSON.stringify(forged) },
    });
    const entries = (await service.list(query)).entries;
    expect(entries.map(({ rating }) => rating)).toEqual([1020, 980]);
    const publicProfile = await service.profile(entries[1].playerId!);
    expect(publicProfile.statistics.online).toMatchObject({ played: 1, wins: 0, losses: 1 });
    expect(publicProfile.progression.ratings.online).toBe(980);
    expect(publicProfile.positions).toEqual({ online: 2, machine: null });
    expect(publicProfile.records.online).toMatchObject({
      monthlyPosition: 2,
      historicalPosition: 2,
    });
    expect((await service.ownProfile(loser)).positions).toEqual(publicProfile.positions);
    expect(JSON.stringify(publicProfile)).not.toContain('fake');
    const match = repository.matches.get(state.matchId)!;
    // Legacy records use updatedAt, which the game engine writes with the system clock.
    match.record.updatedAt = new Date(clock).toISOString();
    delete match.rankingResult;
    expect((await service.list(query)).entries.map(({ wins, losses }) => [wins, losses])).toEqual([
      [1, 0],
      [0, 1],
    ]);
    clock = Date.parse('2027-01-01T12:00:00Z');
    expect((await service.list({ ...query, period: 'month' })).entries).toEqual([]);
    match.ranked = false;
    repository.players.clear();
    expect((await service.list(query)).entries).toEqual([]);
  });

  it('limita la consulta a cuentas registradas desde distintos clientes y rechaza filtros inválidos', async () => {
    const repository = new MemoryOnlineRepository();
    const progress = createPlayerProgression();
    progress.matches['2026-10-25T10:00:00Z'] = {
      mode: 'machine',
      metrics: {},
      difficulty: 1,
      result: 1,
      completedAt: '2026-10-25T10:00:00Z',
    };
    await new AccountService(repository).request(a, {
      kind: 'save',
      revision: 0,
      data: {
        'hexagonal:user-profile:v1': JSON.stringify({ name: 'Perfil compartido' }),
        'hexagonal:progression:v1': JSON.stringify(progress),
      },
    });
    const app = await createOnlineApp({
      service: new OnlineService(repository),
      rankings: new RankingService(repository, () => now),
      origin: 'https://example.com',
      authenticate: async (token) =>
        token === 'account'
          ? { id: a, isAnonymous: false }
          : token === 'guest'
            ? { id: b, isAnonymous: true }
            : null,
    });
    try {
      const first = await app.inject({
        method: 'GET',
        url: '/api/ranking?mode=machine&period=month&page=0',
        headers: { authorization: 'Bearer account' },
      });
      const second = await app.inject({
        method: 'GET',
        url: '/api/ranking?mode=machine&period=month&page=0',
        headers: { authorization: 'Bearer account' },
      });
      expect((await app.inject({ method: 'GET', url: '/api/ranking' })).statusCode).toBe(401);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/ranking',
            headers: { authorization: 'Bearer guest' },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/api/ranking',
            headers: { authorization: 'Bearer expired' },
          })
        ).statusCode,
      ).toBe(401);
      const playerId = first.json().entries[0].playerId;
      expect(playerId).toMatch(/^[a-f0-9]{64}$/);
      for (const [token, status] of [
        ['account', 200],
        ['guest', 403],
        ['expired', 401],
      ] as const) {
        const profile = await app.inject({
          method: 'GET',
          url: '/api/ranking?playerId=' + playerId,
          headers: { authorization: 'Bearer ' + token },
        });
        expect(profile.statusCode).toBe(status);
        const ownProfile = await app.inject({
          method: 'GET',
          url: '/api/ranking?playerId=me',
          headers: { authorization: 'Bearer ' + token },
        });
        expect(ownProfile.statusCode).toBe(status);
        if (status === 200) expect(ownProfile.json()).toEqual(profile.json());
        if (status === 200) {
          expect(profile.headers['cache-control']).toBe('no-store');
          expect(profile.json()).toMatchObject({
            profile: { name: 'Perfil compartido', emblem: 'fortress', color: 'cyan' },
            statistics: { machine: { played: 1, wins: 1 } },
          });
          expect(Object.keys(profile.json()).sort()).toEqual([
            'positions',
            'profile',
            'progression',
            'records',
            'statistics',
          ]);
          expect(profile.json().progression.matches).toBeUndefined();
          expect(profile.body).not.toContain(a);
        }
      }
      for (const id of ['invalid', 'f'.repeat(64)]) {
        expect(
          (
            await app.inject({
              method: 'GET',
              url: '/api/ranking?playerId=' + id,
              headers: { authorization: 'Bearer account' },
            })
          ).statusCode,
        ).toBe(404);
      }
      expect(first.statusCode).toBe(200);
      expect(first.headers['cache-control']).toBe('no-store');
      expect(first.json()).toEqual(second.json());
      expect(first.json().entries).toMatchObject([
        { name: 'Perfil compartido', played: 1, wins: 1 },
      ]);
      for (const query of [
        'mode=local',
        'period=year',
        'page=-1',
        'page=1.5',
        'page=9007199254740992',
      ])
        expect(
          (
            await app.inject({
              method: 'GET',
              url: `/api/ranking?${query}`,
              headers: { authorization: 'Bearer account' },
            })
          ).statusCode,
        ).toBe(400);
    } finally {
      await app.close();
    }
  });
});
