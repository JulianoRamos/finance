import { HttpStatus, Inject, Injectable } from '@nestjs/common';

import {
  apiError,
  calendarDateOf,
  type CalendarMonth,
  type Clock,
  CLOCK,
  Decimal,
  type EntryPurpose,
  type EntryType,
  formatCalendarDate,
  type FinancialContextEntityRow,
  hasEntityLevel,
  type MovementDirection,
  type PageRequest,
  type PermissionLevel,
  readPage,
  requireCalendarDate,
  sql,
  textMatches,
  TransactionService,
} from '../../common/index.js';
import { AccountsService } from '../accounts/index.js';
import { type AuditEntry, AuditService } from '../audit/index.js';
import { EntitiesService } from '../entities/index.js';
import { CategoriesService } from './categories.service.js';
import type {
  Entry,
  EntryEdit,
  EntryMonthItem,
  EntryMonthPage,
  Installment,
  InstallmentCorrection,
  InstallmentPage,
  NewEntry,
} from './entries.dto.js';
import {
  dueInMonth,
  installmentStatus,
  planInstallments,
  type PlannedInstallment,
  replanOpenInstallments,
  type ReplanRefusal,
} from './installments.js';

/** O lançamento como a leitura o monta, com os nomes da categoria e do pai e o número de parcelas. */
interface EntryRow {
  readonly id: string;
  readonly entityId: string;
  readonly type: EntryType;
  readonly description: string;
  readonly categoryId: string;
  readonly categoryName: string;
  readonly categoryParentName: string | null;
  readonly purpose: EntryPurpose | null;
  readonly occurredOn: Date;
  readonly totalAmount: Decimal;
  readonly installmentCount: number;
  readonly version: number;
}

/** O lançamento como o Prisma o lê. */
type EntryRecord = Awaited<ReturnType<TransactionService['client']['entry']['findMany']>>[number];

/** A parcela como o Prisma a lê. */
type InstallmentRecord = Awaited<ReturnType<TransactionService['client']['installment']['findMany']>>[number];

/** O que a edição e as mudanças das parcelas gravam no lançamento. */
type EntryChange = Partial<Pick<EntryRecord, 'description' | 'categoryId' | 'purpose' | 'occurredOn' | 'totalAmount'>>;

/** A parcela do mês como a leitura a monta, com o lançamento dela. */
interface MonthRow {
  readonly id: string;
  readonly entryId: string;
  readonly entityId: string;
  readonly type: EntryType;
  readonly description: string;
  readonly categoryName: string;
  readonly categoryParentName: string | null;
  readonly purpose: EntryPurpose | null;
  readonly number: number;
  readonly installmentCount: number;
  readonly dueDate: Date;
  readonly amount: Decimal;
  readonly reconciledAmount: Decimal;
  readonly canceledAt: Date | null;
}

/** O que a Conciliação lê de uma parcela para pagá-la (LLD, seção 4.8). */
export interface PaymentTarget {
  readonly id: string;
  readonly entityId: string;
  /** A descrição do lançamento. */
  readonly description: string;
  readonly number: number;
  readonly installmentCount: number;
  readonly amount: Decimal;
  readonly reconciledAmount: Decimal;
  readonly direction: MovementDirection;
  /** O instante do cancelamento, ou nulo: a cancelada sai das escolhas de pagamento (LLD, seção 4.6). */
  readonly canceledAt: Date | null;
}

/**
 * A ordem da lista do mês: pelo vencimento, da mais recente para a mais antiga e, no mesmo dia, pela ordem
 * do registro, a última primeiro, também no mesmo instante (o uuidv7 do id cresce com o registro).
 */
const MONTH_ORDER = sql`due_date DESC, created_at DESC, id DESC`;

/** As colunas do lançamento `e` que a lista e o detalhe trazem: a categoria `c`, o pai `p` e o número de parcelas. */
const ENTRY_COLUMNS = sql`e.entity_id::text AS "entityId", e.type::text AS type, e.description,
  c.name AS "categoryName", p.name AS "categoryParentName", e.purpose::text AS purpose,
  (SELECT count(*)::int FROM installment WHERE entry_id = e.id) AS "installmentCount"`;

/** O lançamento `e` com a categoria `c` e o pai dela `p`, para o caminho. */
const ENTRY_WITH_CATEGORY = sql`entry e
  JOIN category c ON c.id = e.category_id
  LEFT JOIN category p ON p.id = c.parent_id`;

/** O lançamento lido com os nomes da categoria e do pai e o número de parcelas, sem o filtro. */
const ENTRY_SELECT = sql`
  SELECT e.id::text AS id, ${ENTRY_COLUMNS}, e.category_id::text AS "categoryId",
    e.occurred_on AS "occurredOn", e.total_amount AS "totalAmount", e.version
  FROM ${ENTRY_WITH_CATEGORY}`;

/** A recusa da falta do nível na entidade dona, que inclui a entidade que não existe (regra 6.1). */
function forbidden(required: PermissionLevel) {
  return apiError(
    HttpStatus.FORBIDDEN,
    'FORBIDDEN',
    required === 'view'
      ? 'Você não tem acesso à entidade deste lançamento.'
      : 'Você só pode ver os lançamentos desta entidade, e não registrá-los.',
  );
}

/** Uma recusa do lançamento por uma regra de negócio (LLD, seção 4.6). */
function refused(code: string, message: string) {
  return apiError(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
}

/** A recusa do lançamento que não existe. */
function notFound() {
  return apiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Este lançamento não existe.');
}

/** A recusa da parcela que não existe. */
function installmentNotFound() {
  return apiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Esta parcela não existe.');
}

/** A recusa da versão do lançamento que não é a atual (regra 6.20). */
function versionConflict() {
  return apiError(
    HttpStatus.CONFLICT,
    'VERSION_CONFLICT',
    'Este lançamento mudou desde que você o abriu. Recarregue para ver os dados atuais.',
  );
}

/** A recusa da edição cujas parcelas pagas e canceladas não cabem no total ou no número pedido. */
function replanRefused(refusal: ReplanRefusal) {
  return refusal === 'TOTAL_BELOW_KEPT'
    ? refused(
        refusal,
        'O total é menor que a soma das parcelas pagas e das canceladas, que ficam como estão. Aumente o total.',
      )
    : refused(
        refusal,
        'O número de parcelas não cabe as pagas e as canceladas, que mantêm o número delas, ou o que falta não dá um centavo para cada parcela em aberto. Ajuste o número de parcelas ou o total.',
      );
}

/** Se a parcela fica como está na edição do lançamento: a paga e a cancelada (LLD, seção 4.6). */
function isKept(installment: InstallmentRecord): boolean {
  return installment.canceledAt !== null || installment.reconciledAmount.greaterThan(0);
}

/** Confere o nível do usuário da requisição na entidade (regra 6.1), ou recusa com 403. */
async function requireEntityLevel(entityId: string, required: PermissionLevel): Promise<void> {
  if (!(await hasEntityLevel(entityId, required))) throw forbidden(required);
}

/** O lançamento como a rota o devolve. */
function toEntry(row: EntryRow, entityName: string): Entry {
  return {
    id: row.id,
    entityId: row.entityId,
    entityName,
    type: row.type,
    description: row.description,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    categoryParentName: row.categoryParentName,
    purpose: row.purpose,
    occurredOn: formatCalendarDate(row.occurredOn),
    totalAmount: row.totalAmount.toFixed(2),
    installmentCount: row.installmentCount,
    version: row.version,
  };
}

/**
 * O dono das tabelas `entry` e `installment`: os lançamentos de receita e de despesa das pessoas físicas,
 * com as parcelas (LLD, seção 4.6). A permissão é a da entidade dona; o nome e o tipo dela vêm das
 * Entidades, e a conta das parcelas, das Contas.
 */
@Injectable()
export class EntriesService {
  constructor(
    private readonly transactions: TransactionService,
    private readonly audit: AuditService,
    private readonly entities: EntitiesService,
    private readonly accounts: AccountsService,
    private readonly categories: CategoriesService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Registra o lançamento, na versão 1, com as parcelas mensais a partir do primeiro vencimento e o total
   * dividido em centavos, com a diferença na primeira (regra 6.21), quando o usuário tem `operate` na
   * entidade dona. A dona é uma pessoa física ativa, a categoria é ativa e da natureza do tipo, e a conta
   * é ativa e da dona.
   */
  async create(input: NewEntry): Promise<Entry> {
    const entityId = input.entityId.toLowerCase();
    await requireEntityLevel(entityId, 'operate');
    return this.transactions.run(async () => {
      // As travas seguram a desativação da dona, da categoria e da conta até o lançamento ser gravado.
      const owner = (await this.entities.summariesOf([entityId], { lock: true })).get(entityId);
      if (!owner) throw forbidden('operate');
      if (owner.type !== 'individual') {
        throw refused(
          'ENTITY_NOT_INDIVIDUAL',
          'Os lançamentos de uma empresa entram com a clínica: escolha uma pessoa física.',
        );
      }
      if (!owner.active) {
        throw refused('INACTIVE_ENTITY', 'Uma entidade desativada não recebe lançamento novo. Reative-a antes.');
      }
      const categoryId = await this.requireCategory(input.type, input.categoryId.toLowerCase());
      const accountId = await this.requireAccount(entityId, input.accountId.toLowerCase());

      const client = this.transactions.client;
      const now = this.clock.now();
      const totalAmount = new Decimal(input.totalAmount);
      const entry = await client.entry.create({
        data: {
          entityId,
          type: input.type,
          effect: input.type,
          description: input.description.trim(),
          categoryId,
          purpose: input.type === 'expense' ? (input.purpose ?? null) : null,
          occurredOn: requireCalendarDate(input.occurredOn),
          totalAmount,
          payerId: entityId,
          createdAt: now,
          updatedAt: now,
        },
      });
      const plan = planInstallments(totalAmount, input.installmentCount, requireCalendarDate(input.firstDueDate));
      // A auditoria do lançamento e das parcelas vai numa instrução só, o lançamento primeiro.
      await this.audit.recordMany([
        { action: 'create', tableName: 'entry', recordId: entry.id, entityId, before: null, after: entry },
        ...(await this.createInstallments(entry, plan, accountId, now)),
      ]);
      return toEntry(await this.read(entry.id), owner.name);
    });
  }

  /**
   * Edita o lançamento, com a versão lida, quando o usuário tem `operate` na entidade dona. A entidade e o
   * tipo não mudam, e a categoria e a conta novas têm as recusas da criação. As parcelas pagas e as
   * canceladas ficam como estão; quando o total, o número de parcelas, o primeiro vencimento ou a conta
   * mudam, as em aberto são refeitas com o que falta (LLD, seção 4.6, e regra 6.21). O lançamento passa à
   * versão seguinte.
   */
  update(id: string, input: EntryEdit): Promise<Entry> {
    return this.transactions.run(async () => {
      const entry = await this.lockEntry(id, 'operate');
      if (entry.version !== input.version) throw versionConflict();
      if (entry.type !== input.type) {
        throw refused(
          'ENTRY_TYPE_IMMUTABLE',
          'O tipo do lançamento não muda depois do registro. Para o outro tipo, registre outro lançamento.',
        );
      }
      // A categoria só é conferida quando muda, e a conta, quando as parcelas em aberto são refeitas:
      // editar a descrição de um lançamento de uma categoria ou de uma conta desativada depois continua
      // valendo (regra 6.20).
      const categoryId = input.categoryId.toLowerCase();
      if (categoryId !== entry.categoryId) await this.requireCategory(input.type, categoryId);
      const installments = await this.lockInstallments(entry.id);
      const [first] = installments;
      if (!first) throw new Error('O lançamento não tem parcelas.');
      // A conta atual é a das parcelas em aberto, que a edição refaz; sem nenhuma, a da parcela 1.
      const currentAccountId = (installments.find((installment) => !isKept(installment)) ?? first).accountId;
      const totalAmount = new Decimal(input.totalAmount);
      const firstDueDate = requireCalendarDate(input.firstDueDate);
      const accountId = input.accountId.toLowerCase();
      const changed =
        !totalAmount.equals(entry.totalAmount) ||
        input.installmentCount !== installments.length ||
        firstDueDate.getTime() !== first.dueDate.getTime() ||
        accountId !== currentAccountId;
      if (changed) {
        await this.requireAccount(entry.entityId, accountId);
        await this.replan(entry, installments, { totalAmount, firstDueDate, accountId, count: input.installmentCount });
      }
      await this.updateEntry(entry, {
        description: input.description.trim(),
        categoryId,
        purpose: input.type === 'expense' ? (input.purpose ?? null) : null,
        occurredOn: requireCalendarDate(input.occurredOn),
        totalAmount,
      });
      const owner = (await this.entities.summariesOf([entry.entityId])).get(entry.entityId);
      return toEntry(await this.read(entry.id), owner?.name ?? '');
    });
  }

  /**
   * Exclui o lançamento sem parcela paga, com as parcelas, quando o usuário tem `operate` na entidade
   * dona, com a auditoria de cada um (regra 6.20).
   */
  remove(id: string): Promise<void> {
    return this.transactions.run(async () => {
      const entry = await this.lockEntry(id, 'operate');
      const installments = await this.lockInstallments(entry.id);
      if (installments.some((installment) => installment.reconciledAmount.greaterThan(0))) {
        throw refused(
          'ENTRY_HAS_PAYMENTS',
          'Este lançamento tem parcela paga e não é excluído. Desfaça antes os pagamentos.',
        );
      }
      const client = this.transactions.client;
      await client.installment.deleteMany({ where: { entryId: entry.id } });
      await client.entry.delete({ where: { id: entry.id } });
      const entityId = entry.entityId;
      await this.audit.recordMany([
        ...installments.map((before) => ({
          action: 'delete' as const,
          tableName: 'installment',
          recordId: before.id,
          entityId,
          before,
          after: null,
        })),
        { action: 'delete', tableName: 'entry', recordId: entry.id, entityId, before: entry, after: null },
      ]);
    });
  }

  /** O lançamento do id, quando o usuário tem `view` na entidade dona. */
  async get(id: string): Promise<Entry> {
    const row = await this.readWithLevel(id);
    const owner = (await this.entities.summariesOf([row.entityId])).get(row.entityId);
    return toEntry(row, owner?.name ?? '');
  }

  /**
   * A página das parcelas do lançamento, pelo número, com a situação de cada uma (regra 6.6), quando o
   * usuário tem `view` na entidade dona.
   */
  async installments(id: string, page: PageRequest): Promise<InstallmentPage> {
    const entry = await this.readWithLevel(id);
    const client = this.transactions.client;
    const today = calendarDateOf(this.clock.now());
    return readPage(
      client,
      sql`SELECT id, number FROM installment WHERE entry_id = ${entry.id}::uuid`,
      sql`number`,
      page,
      async (ids) => this.toInstallments(await client.installment.findMany({ where: { id: { in: ids } } }), today),
    );
  }

  /**
   * Corrige o valor e o vencimento da parcela em aberto, com a versão lida do lançamento, quando o usuário
   * tem `operate` na entidade dona. Só ela muda, e o total do lançamento passa a ser a soma das parcelas,
   * na versão seguinte (LLD, seção 4.6).
   */
  correctInstallment(id: string, input: InstallmentCorrection): Promise<Installment> {
    return this.changeOpenInstallment(
      id,
      input.version,
      { amount: new Decimal(input.amount), dueDate: requireCalendarDate(input.dueDate) },
      async (entry) => {
        const { _sum } = await this.transactions.client.installment.aggregate({
          where: { entryId: entry.id },
          _sum: { amount: true },
        });
        return { totalAmount: _sum.amount ?? entry.totalAmount };
      },
    );
  }

  /**
   * Cancela a parcela em aberto, com a versão lida do lançamento, quando o usuário tem `operate` na
   * entidade dona. O cancelamento não volta; a cancelada fica no lançamento e no total dele, que passa à
   * versão seguinte (LLD, seção 4.6).
   */
  cancelInstallment(id: string, version: number): Promise<Installment> {
    return this.changeOpenInstallment(id, version, { canceledAt: this.clock.now() }, () => ({}));
  }

  /**
   * Cancela de uma vez as parcelas em aberto do lançamento, com a versão lida, quando o usuário tem
   * `operate` na entidade dona: cada uma como no cancelamento de uma parcela, com a auditoria dela. As
   * pagas e as já canceladas ficam como estão, e o lançamento passa à versão seguinte uma vez só (LLD,
   * seção 4.6).
   */
  cancelOpenInstallments(id: string, version: number): Promise<Entry> {
    return this.transactions.run(async () => {
      const entry = await this.lockEntry(id, 'operate');
      if (entry.version !== version) throw versionConflict();
      const installments = await this.lockInstallments(entry.id);
      const open = installments.filter((installment) => !isKept(installment));
      if (open.length === 0) {
        throw refused(
          'NO_OPEN_INSTALLMENTS',
          'Este lançamento não tem parcela em aberto: todas estão pagas ou canceladas.',
        );
      }
      const now = this.clock.now();
      await this.audit.recordMany(
        await this.updateInstallments(entry.entityId, open, (ids) =>
          this.transactions.client.installment.updateManyAndReturn({
            where: { id: { in: ids } },
            data: { canceledAt: now, updatedAt: now },
          }),
        ),
      );
      await this.updateEntry(entry, {});
      const owner = (await this.entities.summariesOf([entry.entityId])).get(entry.entityId);
      return toEntry(await this.read(entry.id), owner?.name ?? '');
    });
  }

  /**
   * A página das parcelas que vencem no mês, cada uma com o lançamento dela, das pessoas físicas dadas,
   * pelo vencimento, da mais recente para a mais antiga, com o filtro de tipo e a busca na descrição. As
   * empresas ficam de fora, porque os lançamentos delas entram com a clínica.
   */
  async list(filter: {
    entities: readonly FinancialContextEntityRow[];
    month: CalendarMonth;
    type?: EntryType | undefined;
    q?: string | undefined;
    page: PageRequest;
  }): Promise<EntryMonthPage> {
    const client = this.transactions.client;
    const individuals = filter.entities.filter((entity) => entity.type === 'individual');
    const names = new Map(individuals.map((entity) => [entity.id, entity.name]));
    const type = filter.type ?? null;
    const today = calendarDateOf(this.clock.now());
    const page = await readPage(
      client,
      sql`SELECT i.id, i.due_date, i.created_at FROM installment i JOIN entry e ON e.id = i.entry_id
        WHERE e.entity_id = ANY(${[...names.keys()]}::uuid[])
          AND ${dueInMonth(sql`i.due_date`, filter.month)}
          AND (${type}::text IS NULL OR e.type::text = ${type}::text)
          AND ${textMatches(sql`e.description`, filter.q)}`,
      MONTH_ORDER,
      filter.page,
      async (ids) =>
        client.$queryRaw<MonthRow[]>`
          SELECT i.id::text AS id, e.id::text AS "entryId", ${ENTRY_COLUMNS},
            i.number, i.due_date AS "dueDate", i.amount, i.reconciled_amount AS "reconciledAmount",
            i.canceled_at AS "canceledAt"
          FROM ${ENTRY_WITH_CATEGORY} JOIN installment i ON i.entry_id = e.id
          WHERE i.id = ANY(${ids}::uuid[])`,
    );
    return {
      ...page,
      items: page.items.map((row): EntryMonthItem => ({
        entryId: row.entryId,
        installmentId: row.id,
        entityId: row.entityId,
        entityName: names.get(row.entityId) ?? '',
        type: row.type,
        description: row.description,
        categoryName: row.categoryName,
        categoryParentName: row.categoryParentName,
        purpose: row.purpose,
        number: row.number,
        installmentCount: row.installmentCount,
        dueDate: formatCalendarDate(row.dueDate),
        amount: row.amount.toFixed(2),
        status: installmentStatus(row, today),
      })),
    };
  }

  /**
   * A parcela com o que o pagamento precisa, pelo id ou pelo lançamento e o número, travada até o fim da
   * transação, ou nula quando ela não existe: a trava segura outro pagamento da mesma parcela até este ser
   * gravado (regra 6.5).
   */
  async paymentTargetOf(
    which: { readonly id: string } | { readonly entryId: string; readonly number: number },
  ): Promise<PaymentTarget | null> {
    const where =
      'id' in which
        ? sql`i.id = ${which.id}::uuid`
        : sql`i.entry_id = ${which.entryId}::uuid AND i.number = ${which.number}`;
    const [row] = await this.transactions.client.$queryRaw<PaymentTarget[]>`
      SELECT i.id::text AS id, e.entity_id::text AS "entityId", e.description,
        i.number, (SELECT count(*)::int FROM installment WHERE entry_id = e.id) AS "installmentCount",
        i.amount, i.reconciled_amount AS "reconciledAmount", i.direction::text AS direction,
        i.canceled_at AS "canceledAt"
      FROM installment i JOIN entry e ON e.id = i.entry_id
      WHERE ${where}
      FOR UPDATE OF i`;
    return row ?? null;
  }

  /**
   * Soma à soma conciliada da parcela o valor dado, negativo no pagamento desfeito, com a auditoria, para a
   * Conciliação, na transação dela (LLD, seção 4.8).
   */
  async addReconciledAmount(installmentId: string, delta: Decimal): Promise<void> {
    const client = this.transactions.client;
    const before = await client.installment.findUniqueOrThrow({
      where: { id: installmentId },
      include: { entry: true },
    });
    const { entry, ...installment } = before;
    const after = await client.installment.update({
      where: { id: installmentId },
      data: { reconciledAmount: { increment: delta }, updatedAt: this.clock.now() },
    });
    await this.audit.record({
      action: 'update',
      tableName: 'installment',
      recordId: installmentId,
      entityId: entry.entityId,
      before: installment,
      after,
    });
  }

  /**
   * As parcelas do lançamento, pelo número, só com o id e o número, quando o usuário tem `view` na entidade
   * dona, ou a recusa: 404 ou 403. A Conciliação as usa para os pagamentos de um lançamento.
   */
  async installmentNumbersOf(entryId: string): Promise<{ readonly id: string; readonly number: number }[]> {
    const entry = await this.readWithLevel(entryId);
    return this.transactions.client.installment.findMany({
      where: { entryId: entry.id },
      select: { id: true, number: true },
      orderBy: { number: 'asc' },
    });
  }

  /**
   * Refaz as parcelas em aberto do lançamento travado (LLD, seção 4.6): as pagas e as canceladas ficam, e
   * as em aberto ocupam os números livres, com o que falta dividido em centavos (`replanOpenInstallments`).
   * A em aberto de um número que continua livre é atualizada; a que sobra, excluída; e a que falta, criada,
   * cada uma com a auditoria.
   */
  private async replan(
    entry: EntryRecord,
    installments: readonly InstallmentRecord[],
    target: { totalAmount: Decimal; count: number; firstDueDate: Date; accountId: string },
  ): Promise<void> {
    const result = replanOpenInstallments(
      target.totalAmount,
      target.count,
      target.firstDueDate,
      installments.filter(isKept),
    );
    if ('refusal' in result) throw replanRefused(result.refusal);
    const client = this.transactions.client;
    const now = this.clock.now();
    const entityId = entry.entityId;
    const planned = new Map(result.planned.map((installment) => [installment.number, installment]));
    const open = installments.filter((installment) => !isKept(installment));
    const extra = open.filter((installment) => !planned.has(installment.number));
    // As em aberto de um número que continua livre, cada uma com o plano dela.
    const refreshed = open.flatMap((before) => {
      const next = planned.get(before.number);
      return next ? [{ before, next }] : [];
    });
    const reused = new Set(refreshed.map(({ before }) => before.number));
    const audits: AuditEntry[] = extra.map((before) => ({
      action: 'delete',
      tableName: 'installment',
      recordId: before.id,
      entityId,
      before,
      after: null,
    }));
    if (extra.length > 0) {
      await client.installment.deleteMany({ where: { id: { in: extra.map((installment) => installment.id) } } });
    }
    if (refreshed.length > 0) {
      const updated = await this.updateInstallments(
        entityId,
        refreshed.map(({ before }) => before),
        async (ids) => {
          // Cada parcela tem o valor e o vencimento dela, que o updateMany não aceita.
          await client.$executeRaw`
            UPDATE installment i
            SET amount = v.amount, due_date = v.due_date, account_id = ${target.accountId}::uuid, updated_at = ${now}
            FROM unnest(
              ${ids}::uuid[],
              ${refreshed.map(({ next }) => next.amount.toFixed(2))}::numeric[],
              ${refreshed.map(({ next }) => formatCalendarDate(next.dueDate))}::date[]
            ) AS v(id, amount, due_date)
            WHERE i.id = v.id`;
          return client.installment.findMany({ where: { id: { in: ids } } });
        },
      );
      audits.push(...updated);
    }
    const missing = result.planned.filter((installment) => !reused.has(installment.number));
    audits.push(...(await this.createInstallments(entry, missing, target.accountId, now)));
    await this.audit.recordMany(audits);
  }

  /**
   * Atualiza as parcelas dadas numa instrução só, e não numa por parcela (são até 120), com a escrita dada,
   * que recebe os ids delas e devolve as linhas gravadas, e devolve a auditoria de cada uma, com o antes e
   * o depois, na ordem das dadas.
   */
  private async updateInstallments(
    entityId: string,
    before: readonly InstallmentRecord[],
    write: (ids: string[]) => Promise<InstallmentRecord[]>,
  ): Promise<AuditEntry[]> {
    const after = new Map((await write(before.map((row) => row.id))).map((row) => [row.id, row]));
    return before.map((row) => {
      const written = after.get(row.id);
      // As parcelas estão travadas na transação: a escrita sempre devolve cada uma.
      if (!written) throw new Error(`A parcela ${row.id} não voltou da atualização em lote.`);
      return { action: 'update', tableName: 'installment', recordId: row.id, entityId, before: row, after: written };
    });
  }

  /**
   * Cria as parcelas planejadas do lançamento, na conta dada e no sentido do tipo dele, numa instrução só,
   * e não numa por parcela (são até 120), e devolve a auditoria delas, pelo número.
   */
  private async createInstallments(
    entry: EntryRecord,
    plan: readonly PlannedInstallment[],
    accountId: string,
    now: Date,
  ): Promise<AuditEntry[]> {
    if (plan.length === 0) return [];
    const created = await this.transactions.client.installment.createManyAndReturn({
      data: plan.map((planned) => ({
        ...planned,
        entryId: entry.id,
        accountId,
        direction: entry.type === 'expense' ? 'outflow' : 'inflow',
        createdAt: now,
        updatedAt: now,
      })),
    });
    return created
      .toSorted((a, b) => a.number - b.number)
      .map((after) => ({
        action: 'create',
        tableName: 'installment',
        recordId: after.id,
        entityId: entry.entityId,
        before: null,
        after,
      }));
  }

  /**
   * As parcelas do lançamento, pelo número, travadas até o fim da transação: a trava segura o pagamento
   * delas até a mudança do lançamento ser gravada (regra 6.5).
   */
  private async lockInstallments(entryId: string): Promise<InstallmentRecord[]> {
    const client = this.transactions.client;
    await client.$queryRaw`SELECT 1 FROM installment WHERE entry_id = ${entryId}::uuid FOR UPDATE`;
    return client.installment.findMany({ where: { entryId }, orderBy: { number: 'asc' } });
  }

  /**
   * Grava os dados na parcela em aberto, com a auditoria, e o que muda no lançamento, na versão seguinte:
   * o que a correção e o cancelamento têm em comum.
   */
  private changeOpenInstallment(
    id: string,
    version: number,
    data: { amount?: Decimal; dueDate?: Date; canceledAt?: Date },
    entryChange: (entry: EntryRecord) => EntryChange | Promise<EntryChange>,
  ): Promise<Installment> {
    return this.transactions.run(async () => {
      const { installment, entry } = await this.lockOpenInstallment(id, version);
      const after = await this.transactions.client.installment.update({
        where: { id: installment.id },
        data: { ...data, updatedAt: this.clock.now() },
      });
      await this.audit.record({
        action: 'update',
        tableName: 'installment',
        recordId: installment.id,
        entityId: entry.entityId,
        before: installment,
        after,
      });
      await this.updateEntry(entry, await entryChange(entry));
      return this.installmentOf(after);
    });
  }

  /**
   * A categoria ativa e da natureza do tipo, para o lançamento, ou a recusa. A trava segura a desativação
   * dela até o lançamento ser gravado.
   */
  private async requireCategory(type: EntryType, categoryId: string): Promise<string> {
    const category = await this.categories.summaryOf(categoryId);
    if (!category) throw refused('INVALID_CATEGORY', 'A categoria escolhida não existe.');
    if (category.nature !== type) {
      throw refused(
        'CATEGORY_NATURE_MISMATCH',
        type === 'expense'
          ? 'A categoria escolhida é de receita: escolha uma categoria de despesa.'
          : 'A categoria escolhida é de despesa: escolha uma categoria de receita.',
      );
    }
    if (!category.active) {
      throw refused('INACTIVE_CATEGORY', 'A categoria escolhida está desativada. Reative-a ou escolha outra.');
    }
    return category.id;
  }

  /**
   * A conta ativa da entidade dona, para as parcelas, ou a recusa. A trava segura a desativação dela até
   * o lançamento ser gravado.
   */
  private async requireAccount(entityId: string, accountId: string): Promise<string> {
    const account = (await this.accounts.summariesOf([accountId], { lock: true })).get(accountId);
    if (account?.entityId !== entityId) {
      throw refused('INVALID_ACCOUNT', 'A conta escolhida não existe ou é de outra entidade.');
    }
    if (!account.active) {
      throw refused('INACTIVE_ACCOUNT', 'A conta escolhida está desativada. Reative-a ou escolha outra.');
    }
    return accountId;
  }

  /**
   * A parcela do id e o lançamento dela, travados até o fim da transação, quando o usuário tem `operate`
   * na entidade dona, a versão é a atual do lançamento e a parcela está em aberto, ou a recusa. A trava do
   * lançamento segura outra mudança dele, e a da parcela, o pagamento dela (regra 6.5).
   */
  private async lockOpenInstallment(
    id: string,
    version: number,
  ): Promise<{ installment: InstallmentRecord; entry: EntryRecord }> {
    const client = this.transactions.client;
    const found = await client.installment.findUnique({ where: { id }, select: { entryId: true } });
    if (!found) throw installmentNotFound();
    const entry = await this.lockEntry(found.entryId, 'operate');
    await client.$queryRaw`SELECT 1 FROM installment WHERE id = ${id}::uuid FOR UPDATE`;
    const installment = await client.installment.findUniqueOrThrow({ where: { id } });
    if (entry.version !== version) throw versionConflict();
    if (installment.canceledAt) {
      throw refused('INSTALLMENT_CANCELED', 'Esta parcela está cancelada, e o cancelamento não volta.');
    }
    if (installment.reconciledAmount.greaterThan(0)) {
      throw refused('INSTALLMENT_ALREADY_SETTLED', 'Esta parcela está paga. Para mudá-la, desfaça antes o pagamento.');
    }
    return { installment, entry };
  }

  /**
   * O lançamento do id, travado até o fim da transação, quando o usuário tem o nível na entidade dona, ou
   * a recusa: 404 ou 403.
   */
  private async lockEntry(id: string, required: PermissionLevel): Promise<EntryRecord> {
    const client = this.transactions.client;
    // A permissão vem antes da trava: quem não tem o nível não segura o lançamento até a recusa.
    const found = await client.entry.findUnique({ where: { id }, select: { entityId: true } });
    if (!found) throw notFound();
    await requireEntityLevel(found.entityId, required);
    await client.$queryRaw`SELECT 1 FROM entry WHERE id = ${id}::uuid FOR UPDATE`;
    const entry = await client.entry.findUnique({ where: { id } });
    if (!entry) throw notFound();
    return entry;
  }

  /**
   * Grava os dados no lançamento travado, cuja versão já foi conferida, na versão seguinte, com a
   * auditoria (regra 6.20).
   */
  private async updateEntry(before: EntryRecord, data: EntryChange): Promise<void> {
    const after = await this.transactions.client.entry.update({
      where: { id: before.id },
      data: { ...data, updatedAt: this.clock.now(), version: { increment: 1 } },
    });
    await this.audit.record({
      action: 'update',
      tableName: 'entry',
      recordId: before.id,
      entityId: before.entityId,
      before,
      after,
    });
  }

  /** A parcela gravada como a rota a devolve. */
  private async installmentOf(row: InstallmentRecord): Promise<Installment> {
    const [installment] = await this.toInstallments([row], calendarDateOf(this.clock.now()));
    if (!installment) throw new Error('A parcela gravada sumiu da leitura.');
    return installment;
  }

  /** As parcelas gravadas como a rota as devolve, com o nome atual da conta e a situação de hoje. */
  private async toInstallments(rows: readonly InstallmentRecord[], today: Date): Promise<Installment[]> {
    const accounts = await this.accounts.summariesOf([...new Set(rows.map((row) => row.accountId))]);
    return rows.map((row) => ({
      id: row.id,
      number: row.number,
      dueDate: formatCalendarDate(row.dueDate),
      amount: row.amount.toFixed(2),
      accountId: row.accountId,
      accountName: accounts.get(row.accountId)?.name ?? '',
      status: installmentStatus(row, today),
    }));
  }

  /** O lançamento do id, quando o usuário tem `view` na entidade dona, ou a recusa: 404 ou 403. */
  private async readWithLevel(id: string): Promise<EntryRow> {
    const row = await this.read(id);
    await requireEntityLevel(row.entityId, 'view');
    return row;
  }

  /** O lançamento do id, com os nomes da categoria e do pai e o número de parcelas, ou a recusa 404. */
  private async read(id: string): Promise<EntryRow> {
    const [row] = await this.transactions.client.$queryRaw<EntryRow[]>`${ENTRY_SELECT} WHERE e.id = ${id}::uuid`;
    if (!row) throw notFound();
    return row;
  }
}
