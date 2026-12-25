import { Places } from '@platform/http/places';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('places', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const taken = async (places: Places, withinMs = 1_000) => {
    const leave = await places.take(withinMs);

    if (!leave) {
      throw new Error('there was no place');
    }

    return leave;
  };

  it('lets in as many as there are places, and the others in the order they came', async () => {
    const places = new Places(2);
    const first = await taken(places);
    const second = await taken(places);
    const entered: string[] = [];
    const entering = ['third', 'fourth'].map(async (name) => {
      const leave = await taken(places);
      entered.push(name);

      return leave;
    });

    await vi.advanceTimersByTimeAsync(10);
    expect(entered).toEqual([]);

    first();
    await vi.advanceTimersByTimeAsync(0);
    expect(entered).toEqual(['third']);

    second();
    await Promise.all(entering);
    expect(entered).toEqual(['third', 'fourth']);
  });

  it('turns away who waited too long, and does not keep a place for them', async () => {
    const places = new Places(1);
    const leave = await taken(places);
    const waiting = places.take(1_000);

    await vi.advanceTimersByTimeAsync(1_000);
    await expect(waiting).resolves.toBeNull();

    leave();
    await expect(places.take(0)).resolves.not.toBeNull();
  });

  it('frees a place once, however often it is left', async () => {
    const places = new Places(1);
    const leave = await taken(places);
    leave();
    leave();
    await taken(places);

    const another = places.take(1_000);
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(another).resolves.toBeNull();
  });
});
