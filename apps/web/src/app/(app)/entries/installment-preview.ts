// A prévia das parcelas do formulário, calculada na web pela mesma regra da api, só para mostrar: quem
// grava as parcelas é a api (LLD, seção 4.6, e regra 6.21).

import { fromCents, toCents } from '../../_shell/money';

/**
 * Uma parcela da prévia: o número, o vencimento `AAAA-MM-DD` e o valor, em string decimal. Na edição, a
 * paga e a cancelada, que ficam como estão, trazem no lugar do vencimento o que a prévia diz delas.
 */
export interface PreviewInstallment {
  readonly number: number;
  readonly dueDate: string;
  readonly amount: string;
  readonly note?: string;
}

/** O maior número de parcelas de um lançamento (LLD, seção 4.6). */
export const MAX_INSTALLMENTS = 120;

/** O vencimento da parcela `number`: `number`−1 meses depois do primeiro, no mesmo dia, ou no último do mês. */
function dueDateOf(first: string, number: number): string {
  const [year = 0, month = 1, day = 1] = first.split('-').map(Number);
  const target = month - 1 + number - 1;
  const lastDay = new Date(Date.UTC(year, target + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, target, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

/**
 * As parcelas mensais do total (string decimal positiva) a partir do primeiro vencimento: o total dividido
 * em centavos, com a diferença na primeira. Vazia quando o número não é de 1 a 120 ou passa do total em
 * centavos, que a api recusaria.
 */
export function previewInstallments(total: string, count: number, firstDueDate: string): PreviewInstallment[] {
  const cents = toCents(total);
  if (!Number.isInteger(count) || count < 1 || count > MAX_INSTALLMENTS || cents < BigInt(count)) return [];
  return splitCents(cents, count).map((amount, index) => ({
    number: index + 1,
    dueDate: dueDateOf(firstDueDate, index + 1),
    amount,
  }));
}

/** Os centavos divididos em `count` partes, como strings decimais, com a diferença na primeira (regra 6.21). */
function splitCents(cents: bigint, count: number): string[] {
  const share = cents / BigInt(count);
  const first = cents - share * BigInt(count - 1);
  return Array.from({ length: count }, (_, index) => fromCents(index === 0 ? first : share));
}

/**
 * As parcelas depois da edição do lançamento, pela regra da api (LLD, seção 4.6): as que ficam (as pagas
 * e as canceladas) mantêm o número delas, e as em aberto ocupam os números livres de 1 a `count`, com o
 * vencimento de cada número e o que falta (o total menos as que ficam) dividido em centavos, com a
 * diferença na primeira delas. Vazia quando a api recusaria: o total menor que as que ficam, ou o número
 * que não as cabe com o que falta.
 */
export function replanPreview(
  total: string,
  count: number,
  firstDueDate: string,
  kept: readonly PreviewInstallment[],
): PreviewInstallment[] {
  if (!Number.isInteger(count) || count < 1 || count > MAX_INSTALLMENTS) return [];
  const remaining = kept.reduce((cents, installment) => cents - toCents(installment.amount), toCents(total));
  if (remaining < 0n || kept.some((installment) => installment.number > count)) return [];
  const used = new Set(kept.map((installment) => installment.number));
  const free = Array.from({ length: count }, (_, index) => index + 1).filter((number) => !used.has(number));
  if (free.length === 0) return remaining === 0n ? [...kept] : [];
  if (remaining < BigInt(free.length)) return [];
  const amounts = splitCents(remaining, free.length);
  const open = free.map((number, index) => ({
    number,
    dueDate: dueDateOf(firstDueDate, number),
    amount: amounts[index] ?? '0.00',
  }));
  return [...kept, ...open].toSorted((a, b) => a.number - b.number);
}
