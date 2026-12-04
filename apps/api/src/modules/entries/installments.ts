import { type CalendarMonth, Decimal, formatCalendarDate, type Sql, sql } from '../../common/index.js';

// As regras das parcelas de um lançamento, como funções puras (LLD, seção 4.6, e regras 6.6 e 6.21).

/**
 * O total dividido em `count` parcelas, em centavos: cada uma recebe a parte inteira da divisão, e a
 * diferença fica na primeira (regra 6.21).
 */
export function splitAmount(total: Decimal, count: number): Decimal[] {
  const cents = total.times(100);
  const share = cents.dividedToIntegerBy(count);
  const first = cents.minus(share.times(count - 1));
  return [first, ...Array.from({ length: count - 1 }, () => share)].map((part) => part.dividedBy(100));
}

/**
 * O vencimento da parcela `number`: ela vence `number`−1 meses depois do primeiro vencimento, no mesmo dia,
 * ou no último dia do mês que não tem esse dia (LLD, seção 4.6). As datas são de calendário, a meia-noite
 * UTC do dia.
 */
function dueDateOf(first: Date, number: number): Date {
  const year = first.getUTCFullYear();
  const month = first.getUTCMonth() + number - 1;
  // O dia 0 do mês seguinte é o último dia do mês.
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(first.getUTCDate(), lastDay)));
}

/** Uma parcela planejada: o número, o valor e o vencimento. */
export interface PlannedInstallment {
  readonly number: number;
  readonly amount: Decimal;
  readonly dueDate: Date;
}

/**
 * As parcelas mensais de um lançamento novo: o total dividido em centavos (`splitAmount`), a partir do
 * primeiro vencimento.
 */
export function planInstallments(total: Decimal, count: number, firstDueDate: Date): PlannedInstallment[] {
  return splitAmount(total, count).map((amount, index) => ({
    number: index + 1,
    amount,
    dueDate: dueDateOf(firstDueDate, index + 1),
  }));
}

/** Uma parcela que fica como está na edição do lançamento, a paga ou a cancelada: o número e o valor. */
export interface KeptInstallment {
  readonly number: number;
  readonly amount: Decimal;
}

/** A recusa da edição do lançamento quando as parcelas que ficam não cabem no total ou no número pedido. */
export type ReplanRefusal = 'TOTAL_BELOW_KEPT' | 'INSTALLMENT_COUNT_BELOW_KEPT';

/**
 * As parcelas em aberto refeitas na edição do lançamento (LLD, seção 4.6): as que ficam mantêm o número
 * delas, e as em aberto ocupam os números livres de 1 a `count`, cada uma com o vencimento do número a
 * partir do primeiro, e o que falta (o total menos as que ficam) dividido em centavos, com a diferença na
 * primeira delas (regra 6.21). Recusa o total menor que as que ficam, e o número que não as cabe, que não
 * deixa nenhuma em aberto para o que falta, ou que deixa mais em aberto que os centavos dele.
 */
export function replanOpenInstallments(
  total: Decimal,
  count: number,
  firstDueDate: Date,
  kept: readonly KeptInstallment[],
): { readonly planned: PlannedInstallment[] } | { readonly refusal: ReplanRefusal } {
  const remaining = kept.reduce((sum, installment) => sum.minus(installment.amount), total);
  if (remaining.isNegative()) return { refusal: 'TOTAL_BELOW_KEPT' };
  if (kept.some((installment) => installment.number > count)) return { refusal: 'INSTALLMENT_COUNT_BELOW_KEPT' };
  const used = new Set(kept.map((installment) => installment.number));
  const free = Array.from({ length: count }, (_, index) => index + 1).filter((number) => !used.has(number));
  if (free.length === 0) return remaining.isZero() ? { planned: [] } : { refusal: 'INSTALLMENT_COUNT_BELOW_KEPT' };
  if (remaining.times(100).lessThan(free.length)) return { refusal: 'INSTALLMENT_COUNT_BELOW_KEPT' };
  const amounts = splitAmount(remaining, free.length);
  return {
    planned: free.map((number, index) => ({
      number,
      amount: amounts[index] ?? new Decimal(0),
      dueDate: dueDateOf(firstDueDate, number),
    })),
  };
}

/** A situação da parcela, calculada na leitura (regra 6.6). A parcial entra com a importação. */
export const InstallmentStatus = {
  expected: 'expected',
  overdue: 'overdue',
  settled: 'settled',
  canceled: 'canceled',
} as const;
export type InstallmentStatus = (typeof InstallmentStatus)[keyof typeof InstallmentStatus];

/** O que a situação lê da parcela: o valor, a soma conciliada, o vencimento e o cancelamento. */
interface InstallmentState {
  readonly amount: Decimal;
  readonly reconciledAmount: Decimal;
  readonly dueDate: Date;
  readonly canceledAt: Date | null;
}

/**
 * Cancelada quando tem o cancelamento, antes de tudo; liquidada quando a soma conciliada é o valor; em
 * aberto, vencida quando o vencimento é anterior a hoje, e prevista a partir de hoje (regra 6.6).
 */
export function installmentStatus(installment: InstallmentState, today: Date): InstallmentStatus {
  if (installment.canceledAt) return 'canceled';
  if (installment.reconciledAmount.equals(installment.amount)) return 'settled';
  return installment.dueDate < today ? 'overdue' : 'expected';
}

/** A condição da parcela, pela coluna do vencimento dada, que vence no mês. */
export function dueInMonth(dueDate: Sql, month: CalendarMonth): Sql {
  return sql`${dueDate} >= ${formatCalendarDate(month.start)}::date AND ${dueDate} < ${formatCalendarDate(month.next)}::date`;
}
