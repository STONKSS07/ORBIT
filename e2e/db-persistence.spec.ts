import { expect, test } from '@playwright/test';

test.describe('ORBIT IndexedDB persistence — Phase 0A', () => {
  test('kvSetMany keeps the shared IndexedDB connection usable for later operations', async ({ page }) => {
    await page.goto('/#/overview');

    const result = await page.evaluate(async () => {
      const db = await import('/src/data/db.ts');
      const prefix = `__phase0a_connection__${crypto.randomUUID()}`;
      const firstKey = `${prefix}:first`;
      const secondKey = `${prefix}:second`;
      const thirdKey = `${prefix}:third`;
      const fourthKey = `${prefix}:fourth`;

      try {
        await db.kvSetMany([
          { key: firstKey, value: { label: 'first', count: 1 } },
          { key: secondKey, value: { label: 'second', count: 2 } },
        ]);

        const first = await db.kvGet<{ label: string; count: number }>(firstKey);
        const second = await db.kvGet<{ label: string; count: number }>(secondKey);

        await db.kvSet(thirdKey, { label: 'third', count: 3 });
        const third = await db.kvGet<{ label: string; count: number }>(thirdKey);

        await db.kvDelete(secondKey);
        const deleted = await db.kvGet(secondKey);

        await db.kvSetMany([
          { key: firstKey, value: { label: 'first-updated', count: 10 } },
          { key: fourthKey, value: { label: 'fourth', count: 4 } },
        ]);
        const updated = await db.kvGet<{ label: string; count: number }>(firstKey);
        const fourth = await db.kvGet<{ label: string; count: number }>(fourthKey);

        return {
          backend: db.storageBackend(),
          first,
          second,
          third,
          deleted,
          updated,
          fourth,
        };
      } finally {
        await Promise.all([
          db.kvDelete(firstKey),
          db.kvDelete(secondKey),
          db.kvDelete(thirdKey),
          db.kvDelete(fourthKey),
        ]);
      }
    });

    expect(result.backend).toBe('indexeddb');
    expect(result.first).toEqual({ label: 'first', count: 1 });
    expect(result.second).toEqual({ label: 'second', count: 2 });
    expect(result.third).toEqual({ label: 'third', count: 3 });
    expect(result.deleted).toBeUndefined();
    expect(result.updated).toEqual({ label: 'first-updated', count: 10 });
    expect(result.fourth).toEqual({ label: 'fourth', count: 4 });
  });

  test('a synchronous clone error aborts the entire IndexedDB batch without switching backends', async ({ page }) => {
    await page.goto('/#/overview');

    const result = await page.evaluate(async () => {
      const db = await import('/src/data/db.ts');
      const prefix = `__phase0a_atomic__${crypto.randomUUID()}`;
      const firstKey = `${prefix}:first`;
      const invalidKey = `${prefix}:invalid`;
      const probeKey = `${prefix}:probe`;
      let errorName: string | null = null;

      try {
        await db.kvSetMany([
          { key: firstKey, value: { shouldNotCommit: true } },
          { key: invalidKey, value: () => 'not structured-cloneable' },
        ]);
      } catch (error) {
        errorName = (error as DOMException).name;
      }

      const first = await db.kvGet(firstKey);
      await db.kvSet(probeKey, { stillUsable: true });
      const probe = await db.kvGet(probeKey);

      await Promise.all([
        db.kvDelete(firstKey),
        db.kvDelete(invalidKey),
        db.kvDelete(probeKey),
      ]);

      return {
        backend: db.storageBackend(),
        errorName,
        first,
        probe,
      };
    });

    expect(result.errorName).toBe('DataCloneError');
    expect(result.first).toBeUndefined();
    expect(result.backend).toBe('indexeddb');
    expect(result.probe).toEqual({ stillUsable: true });
  });
});
