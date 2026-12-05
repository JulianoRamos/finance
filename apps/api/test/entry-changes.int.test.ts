import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { omit, PrismaService } from '../src/common/index.js';
import {
  authedRequest,
  buildTestApp,
  getCurrentSession,
  newSession,
  TestClock,
  uniqueName,
  uniquePrefix,
} from './support/app.js';

/** Um lançamento, só com o que os testes das mudanças usam. */
interface Entry {
  readonly id: string;
  readonly totalAmount: string;
  readonly installmentCount: number;
  readonly version: number;
}

/** Uma parcela, como o contrato a descreve. */
interface Installment {
  readonly id: string;
  readonly number: number;
  readonly dueDate: string;
  readonly amount: string;
  readonly accountId: string;
  readonly accountName: string;
  readonly status: 'expected' | 'overdue' | 'settled' | 'canceled';
}

/** Uma página, como o contrato a descreve. */
interface Page<T> {
  readonly total: number;
  readonly items: T[];
}

describe('Mudanças dos lançamentos', () => {
  const clock = new TestClock();
  let app: INestApplication<Server>;

  beforeAll(async () => {
    app = await buildTestApp(clock);
  });

  afterAll(async () => {
    await app.close();
  });

  /** Um pedido com o token da sessão e, quando dado, o identificador da requisição. */
  function authed(token: string, method: 'get' | 'post' | 'put' | 'delete', url: string, requestId?: string) {
    return authedRequest(app, token, method, url, requestId);
  }

  /**
   * Um usuário novo com `operate` numa pessoa física com uma conta ativa, de saldo inicial zero em
   * 01/11/2026, e uma categoria de despesa, de nomes únicos.
   */
  async function newOwner() {
    const token = await newSession(app);
    const person = (
      await authed(token, 'post', '/v1/entities')
        .send({ type: 'individual', name: uniqueName('Mudança') })
        .expect(201)
    ).body as { id: string };
    const account = (
      await authed(token, 'post', '/v1/accounts')
        .send({
          entityId: person.id,
          name: uniqueName('Nubank'),
          type: 'checking',
          institution: 'nubank',
          isReserve: false,
          openingBalance: '0.00',
          openingBalanceDate: '2026-11-01',
        })
        .expect(201)
    ).body as { id: string; name: string };
    const expense = (
      await authed(token, 'post', '/v1/categories')
        .send({ name: `${uniquePrefix()} Casa`, nature: 'expense' })
        .expect(201)
    ).body as { id: string };
    return { token, person, account, expense };
  }

  type Owner = Awaited<ReturnType<typeof newOwner>>;

  /** O corpo de uma despesa de R$ 300,00 em 3 parcelas, com o primeiro vencimento em 10/11/2026. */
  function expenseBody(owner: Owner, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      entityId: owner.person.id,
      type: 'expense',
      description: uniqueName('Sofá'),
      categoryId: owner.expense.id,
      purpose: 'household',
      occurredOn: '2026-11-01',
      totalAmount: '300.00',
      installmentCount: 3,
      firstDueDate: '2026-11-10',
      accountId: owner.account.id,
      ...overrides,
    };
  }

  /** Registra a despesa e a devolve, na versão 1. */
  async function newExpense(owner: Owner, overrides: Record<string, unknown> = {}): Promise<Entry> {
    return (await authed(owner.token, 'post', '/v1/entries').send(expenseBody(owner, overrides)).expect(201))
      .body as Entry;
  }

  /** O lançamento, pelo detalhe. */
  async function entryOf(token: string, entryId: string): Promise<Entry> {
    return (await authed(token, 'get', `/v1/entries/${entryId}`).expect(200)).body as Entry;
  }

  /** As parcelas do lançamento, todas numa página. */
  async function installmentsOf(token: string, entryId: string): Promise<Installment[]> {
    return (
      (await authed(token, 'get', `/v1/entries/${entryId}/installments`).query({ pageSize: '100' }).expect(200))
        .body as Page<Installment>
    ).items;
  }

  /** A parcela do número dado, ou a falha do teste. */
  function numbered(installments: readonly Installment[], number: number): Installment {
    const found = installments.find((installment) => installment.number === number);
    if (!found) throw new Error(`O lançamento não tem a parcela ${String(number)}.`);
    return found;
  }

  /** Paga a parcela na conta da pessoa, em 05/11/2026. */
  async function payInstallment(owner: Owner, installmentId: string, requestId?: string): Promise<void> {
    await authed(owner.token, 'post', '/v1/installment-payments', requestId)
      .send({ installmentId, accountId: owner.account.id, date: '2026-11-05' })
      .expect(201);
  }

  /** O pedido de corrigir a parcela. */
  function correct(token: string, installmentId: string, body: Record<string, unknown>, requestId?: string) {
    return authed(token, 'put', `/v1/installments/${installmentId}`, requestId).send(body);
  }

  /** O pedido de cancelar a parcela. */
  function cancel(token: string, installmentId: string, version: number, requestId?: string) {
    return authed(token, 'post', `/v1/installments/${installmentId}/cancellation`, requestId).send({ version });
  }

  it(
    'corrige só a parcela em aberto, com o total como a soma das parcelas, e recusa a paga e a cancelada',
    { tags: ['@KAN-30-CA1'] },
    async () => {
      clock.set(new Date('2026-11-15T12:00:00Z'));
      const owner = await newOwner();
      const { token, account } = owner;
      const entry = await newExpense(owner);
      const before = await installmentsOf(token, entry.id);
      await payInstallment(owner, numbered(before, 1).id);

      const corrected = (
        await correct(token, numbered(before, 2).id, { version: 1, amount: '120.50', dueDate: '2026-12-20' }).expect(
          200,
        )
      ).body as Installment;
      expect(corrected).toEqual({
        id: numbered(before, 2).id,
        number: 2,
        dueDate: '2026-12-20',
        amount: '120.50',
        accountId: account.id,
        accountName: account.name,
        status: 'expected',
      });
      const after = await installmentsOf(token, entry.id);
      expect(numbered(after, 3)).toEqual(numbered(before, 3));
      expect(await entryOf(token, entry.id)).toMatchObject({ totalAmount: '320.50', version: 2 });

      const settled = await correct(token, numbered(before, 1).id, {
        version: 2,
        amount: '90.00',
        dueDate: '2026-11-10',
      }).expect(422);
      expect(settled.body).toMatchObject({ code: 'INSTALLMENT_ALREADY_SETTLED' });

      await cancel(token, numbered(before, 3).id, 2).expect(200);
      const canceled = await correct(token, numbered(before, 3).id, {
        version: 3,
        amount: '90.00',
        dueDate: '2027-01-10',
      }).expect(422);
      expect(canceled.body).toMatchObject({ code: 'INSTALLMENT_CANCELED' });
      expect(await entryOf(token, entry.id)).toMatchObject({ totalAmount: '320.50', version: 3 });
    },
  );

  it('cancela uma parcela em aberto, que não volta, e as outras continuam', { tags: ['@KAN-30-CA2'] }, async () => {
    clock.set(new Date('2026-11-05T12:00:00Z'));
    const owner = await newOwner();
    const { token } = owner;
    const entry = await newExpense(owner);
    const before = await installmentsOf(token, entry.id);

    const canceled = (await cancel(token, numbered(before, 2).id, 1).expect(200)).body as Installment;
    expect(canceled).toEqual({ ...numbered(before, 2), status: 'canceled' });
    const after = await installmentsOf(token, entry.id);
    expect(after.map((installment) => [installment.number, installment.status])).toEqual([
      [1, 'expected'],
      [2, 'canceled'],
      [3, 'expected'],
    ]);
    expect(await entryOf(token, entry.id)).toMatchObject({ totalAmount: '300.00', version: 2 });

    const again = await cancel(token, numbered(before, 2).id, 2).expect(422);
    expect(again.body).toMatchObject({ code: 'INSTALLMENT_CANCELED' });
    expect(numbered(await installmentsOf(token, entry.id), 2).status).toBe('canceled');
    expect(await entryOf(token, entry.id)).toMatchObject({ version: 2 });
  });

  it('recusa pagar uma parcela cancelada', { tags: ['@KAN-30-CA6'] }, async () => {
    clock.set(new Date('2026-11-05T12:00:00Z'));
    const owner = await newOwner();
    const { token, account } = owner;
    const entry = await newExpense(owner, { totalAmount: '200.00', installmentCount: 2 });
    const second = numbered(await installmentsOf(token, entry.id), 2);
    await cancel(token, second.id, 1).expect(200);

    const refused = await authed(token, 'post', '/v1/installment-payments')
      .send({ installmentId: second.id, accountId: account.id, date: '2026-11-05' })
      .expect(422);
    expect(refused.body).toMatchObject({ code: 'INSTALLMENT_CANCELED' });
    const payments = (await authed(token, 'get', '/v1/installment-payments').query({ entryId: entry.id }).expect(200))
      .body as Page<unknown>;
    expect(payments.total).toBe(0);
    const movements = (await authed(token, 'get', `/v1/accounts/${account.id}/movements`).expect(200))
      .body as Page<unknown>;
    expect(movements.total).toBe(0);
  });

  /** O pedido de editar o lançamento, com o corpo da despesa e o que mudar. */
  function edit(owner: Owner, entryId: string, body: Record<string, unknown>, requestId?: string) {
    return authed(owner.token, 'put', `/v1/entries/${entryId}`, requestId).send(
      omit(expenseBody(owner, body), 'entityId'),
    );
  }

  it(
    'a edição mantém as pagas e refaz as em aberto com o que falta, e recusa a versão antiga',
    { tags: ['@KAN-30-CA3'] },
    async () => {
      clock.set(new Date('2026-11-15T12:00:00Z'));
      const owner = await newOwner();
      const { token, account } = owner;
      const description = uniqueName('Geladeira');
      const entry = await newExpense(owner, { description });
      await payInstallment(owner, numbered(await installmentsOf(token, entry.id), 1).id);
      const paid = numbered(await installmentsOf(token, entry.id), 1);

      const edited = (
        await edit(owner, entry.id, { description, version: 1, totalAmount: '400.01', installmentCount: 4 }).expect(200)
      ).body as Entry;
      expect(edited).toMatchObject({ id: entry.id, totalAmount: '400.01', installmentCount: 4, version: 2 });
      const after = await installmentsOf(token, entry.id);
      expect(numbered(after, 1)).toEqual({ ...paid, amount: '100.00', status: 'settled' });
      expect(after.map(({ number, amount, dueDate, accountId }) => ({ number, amount, dueDate, accountId }))).toEqual([
        { number: 1, amount: '100.00', dueDate: '2026-11-10', accountId: account.id },
        { number: 2, amount: '100.01', dueDate: '2026-12-10', accountId: account.id },
        { number: 3, amount: '100.00', dueDate: '2027-01-10', accountId: account.id },
        { number: 4, amount: '100.00', dueDate: '2027-02-10', accountId: account.id },
      ]);

      const stale = await edit(owner, entry.id, {
        description: uniqueName('Outra'),
        version: 1,
        totalAmount: '500.00',
        installmentCount: 5,
      }).expect(409);
      expect(stale.body).toMatchObject({ code: 'VERSION_CONFLICT' });
      expect(await entryOf(token, entry.id)).toMatchObject({ totalAmount: '400.01', installmentCount: 4, version: 2 });
      expect(await installmentsOf(token, entry.id)).toEqual(after);
    },
  );

  it(
    'exclui o lançamento sem pagamento, recusa o com parcela paga, e as mudanças ficam na auditoria',
    { tags: ['@KAN-30-CA4'] },
    async () => {
      clock.set(new Date('2026-11-05T12:00:00Z'));
      const owner = await newOwner();
      const { token, person } = owner;
      const session = (await getCurrentSession(app, token).expect(200)).body as { user: { id: string } };
      const unpaid = await newExpense(owner, { totalAmount: '200.00', installmentCount: 2 });
      const [first, second] = await installmentsOf(token, unpaid.id);
      const paid = await newExpense(owner, { totalAmount: '200.00', installmentCount: 2 });
      const paidInstallments = await installmentsOf(token, paid.id);
      await payInstallment(owner, numbered(paidInstallments, 1).id);
      const requests = {
        correct: randomUUID(),
        cancel: randomUUID(),
        edit: randomUUID(),
        remove: randomUUID(),
        refused: randomUUID(),
      };

      await correct(
        token,
        first?.id ?? '',
        { version: 1, amount: '150.00', dueDate: '2026-11-20' },
        requests.correct,
      ).expect(200);
      await cancel(token, second?.id ?? '', 2, requests.cancel).expect(200);
      await edit(owner, paid.id, { version: 1, totalAmount: '300.00', installmentCount: 3 }, requests.edit).expect(200);
      const edited = await installmentsOf(token, paid.id);
      await authed(token, 'delete', `/v1/entries/${unpaid.id}`, requests.remove).expect(204);
      await authed(token, 'get', `/v1/entries/${unpaid.id}`).expect(404);
      const refused = await authed(token, 'delete', `/v1/entries/${paid.id}`, requests.refused).expect(422);
      expect(refused.body).toMatchObject({ code: 'ENTRY_HAS_PAYMENTS' });
      expect(await entryOf(token, paid.id)).toMatchObject({ totalAmount: '300.00', installmentCount: 3 });

      const audit = await app.get(PrismaService).auditLog.findMany({
        where: { requestId: { in: Object.values(requests) } },
        orderBy: { id: 'asc' },
      });
      const by = { userId: session.user.id, entityId: person.id };
      expect(
        audit.map(({ action, tableName, recordId, userId, requestId, entityId }) => ({
          action,
          tableName,
          recordId,
          userId,
          requestId,
          entityId,
        })),
      ).toEqual([
        { ...by, requestId: requests.correct, action: 'update', tableName: 'installment', recordId: first?.id },
        { ...by, requestId: requests.correct, action: 'update', tableName: 'entry', recordId: unpaid.id },
        { ...by, requestId: requests.cancel, action: 'update', tableName: 'installment', recordId: second?.id },
        { ...by, requestId: requests.cancel, action: 'update', tableName: 'entry', recordId: unpaid.id },
        {
          ...by,
          requestId: requests.edit,
          action: 'update',
          tableName: 'installment',
          recordId: numbered(edited, 2).id,
        },
        {
          ...by,
          requestId: requests.edit,
          action: 'create',
          tableName: 'installment',
          recordId: numbered(edited, 3).id,
        },
        { ...by, requestId: requests.edit, action: 'update', tableName: 'entry', recordId: paid.id },
        { ...by, requestId: requests.remove, action: 'delete', tableName: 'installment', recordId: first?.id },
        { ...by, requestId: requests.remove, action: 'delete', tableName: 'installment', recordId: second?.id },
        { ...by, requestId: requests.remove, action: 'delete', tableName: 'entry', recordId: unpaid.id },
      ]);
      const canceled = audit.find((row) => row.requestId === requests.cancel && row.tableName === 'installment');
      expect([canceled?.before, canceled?.after]).toEqual([
        expect.objectContaining({ canceledAt: null }),
        expect.objectContaining({ canceledAt: expect.any(String) as string }),
      ]);
      const removed = audit.find((row) => row.requestId === requests.remove && row.tableName === 'entry');
      expect([removed?.before, removed?.after]).toEqual([expect.objectContaining({ id: unpaid.id }), null]);
    },
  );

  /** O pedido de cancelar de uma vez as parcelas em aberto do lançamento. */
  function cancelOpen(token: string, entryId: string, version: number, requestId?: string) {
    return authed(token, 'post', `/v1/entries/${entryId}/open-installments-cancellation`, requestId).send({ version });
  }

  /**
   * Uma despesa de R$ 400,00 em 4 parcelas de R$ 100,00, com a parcela 1 paga e a 2 cancelada, na versão 2.
   */
  async function partlyPaidExpense(owner: Owner): Promise<{ entry: Entry; before: Installment[] }> {
    const entry = await newExpense(owner, { totalAmount: '400.00', installmentCount: 4 });
    const created = await installmentsOf(owner.token, entry.id);
    await payInstallment(owner, numbered(created, 1).id);
    await cancel(owner.token, numbered(created, 2).id, 1).expect(200);
    return { entry, before: await installmentsOf(owner.token, entry.id) };
  }

  it(
    'cancela de uma vez as parcelas em aberto, mantém as pagas e as canceladas, e recusa a versão antiga e o lançamento sem parcela em aberto',
    { tags: ['@KAN-32-CA1'] },
    async () => {
      clock.set(new Date('2026-11-05T12:00:00Z'));
      const owner = await newOwner();
      const { token } = owner;
      const { entry, before } = await partlyPaidExpense(owner);
      expect(await entryOf(token, entry.id)).toMatchObject({ version: 2 });

      const canceled = (await cancelOpen(token, entry.id, 2).expect(200)).body as Entry;
      expect(canceled).toMatchObject({ id: entry.id, totalAmount: '400.00', installmentCount: 4, version: 3 });
      const after = await installmentsOf(token, entry.id);
      expect(numbered(after, 1)).toEqual(numbered(before, 1));
      expect(after.map((installment) => [installment.number, installment.status])).toEqual([
        [1, 'settled'],
        [2, 'canceled'],
        [3, 'canceled'],
        [4, 'canceled'],
      ]);

      const again = await cancelOpen(token, entry.id, 3).expect(422);
      expect(again.body).toMatchObject({ code: 'NO_OPEN_INSTALLMENTS' });
      expect(await entryOf(token, entry.id)).toMatchObject({ version: 3 });

      const other = await newExpense(owner, { totalAmount: '200.00', installmentCount: 2 });
      await edit(owner, other.id, { totalAmount: '200.00', installmentCount: 2, version: 1 }).expect(200);
      const stale = await cancelOpen(token, other.id, 1).expect(409);
      expect(stale.body).toMatchObject({ code: 'VERSION_CONFLICT' });
      expect((await installmentsOf(token, other.id)).map((installment) => installment.status)).toEqual([
        'expected',
        'expected',
      ]);
      expect(await entryOf(token, other.id)).toMatchObject({ version: 2 });
    },
  );

  it('cada parcela cancelada de uma vez fica na auditoria do pedido', { tags: ['@KAN-32-CA2'] }, async () => {
    clock.set(new Date('2026-11-05T12:00:00Z'));
    const owner = await newOwner();
    const { token, person } = owner;
    const session = (await getCurrentSession(app, token).expect(200)).body as { user: { id: string } };
    const { entry, before } = await partlyPaidExpense(owner);
    const requestId = randomUUID();

    await cancelOpen(token, entry.id, 2, requestId).expect(200);

    const audit = await app.get(PrismaService).auditLog.findMany({ where: { requestId }, orderBy: { id: 'asc' } });
    const by = { userId: session.user.id, entityId: person.id, requestId, action: 'update' };
    expect(audit).toMatchObject([
      ...[3, 4].map((number) => ({
        ...by,
        tableName: 'installment',
        recordId: numbered(before, number).id,
        before: { canceledAt: null },
        after: { canceledAt: expect.any(String) as string },
      })),
      { ...by, tableName: 'entry', recordId: entry.id, before: { version: 2 }, after: { version: 3 } },
    ]);
  });
});
