import { redirect } from 'next/navigation';
import { connection } from 'next/server';

import { type AccountChoice, listAccountChoices } from '@/api/accounts';
import { type CategoryChoice, listCategoryChoices } from '@/api/categories';
import { getEntry, listAllInstallments } from '@/api/entries';
import { listInstallmentPayments } from '@/api/installment-payments';

import { dayBefore, todayCalendarDate } from '../../../../_shell/format';
import { LoadError } from '../../../../_shell/load-error';
import { loadOrNotFound } from '../../../../_shell/load-or-not-found';
import { EntryForm } from '../../entry-form';

/** As escolhas com a atual, quando ela não está entre as ativas, para o campo não perder o valor. */
function withCurrent<T extends { readonly id: string }>(choices: readonly T[], current: T): readonly T[] {
  return choices.some((choice) => choice.id === current.id) ? choices : [current, ...choices];
}

/**
 * A edição do lançamento, no lugar do detalhe (`/entries/<id>/edit`): o formulário do registro, com os
 * dados dele, sem o "Já pago", e a prévia das parcelas, com as pagas e as canceladas, que ficam, e as em
 * aberto (LLD, seção 4.6). A categoria e a conta atuais continuam nas escolhas mesmo desativadas.
 */
export default async function EditEntry({ params }: PageProps<'/entries/[id]/edit'>) {
  await connection();
  const { id } = await params;
  const [entry, installments, payments, accounts] = await Promise.all([
    loadOrNotFound(() => getEntry(id)),
    listAllInstallments(id),
    listInstallmentPayments(id),
    listAccountChoices(),
  ]);
  if (!entry) return <LoadError>Não foi possível carregar o lançamento.</LoadError>;
  if ([installments.status, payments.status, accounts.status].includes('unauthenticated')) redirect('/login');
  // O tipo não muda na edição: só as categorias da natureza dele.
  const choices = await listCategoryChoices(entry.type);
  if (installments.status !== 'ok' || payments.status !== 'ok' || accounts.status !== 'ok' || choices.status !== 'ok') {
    return <LoadError>Não foi possível carregar as parcelas, as contas e as categorias.</LoadError>;
  }
  const [first] = installments.data;
  if (!first) return <LoadError>Não foi possível carregar as parcelas.</LoadError>;
  const paidOn = new Map(payments.data.map((payment) => [payment.installmentId, payment.date]));
  const category: CategoryChoice = {
    id: entry.categoryId,
    name: entry.categoryName,
    parentName: entry.categoryParentName,
  };
  // A conta atual é a das parcelas em aberto, que a edição refaz; sem nenhuma, a da parcela 1 (LLD, seção 4.6).
  const anchor =
    installments.data.find((installment) => installment.status !== 'canceled' && !paidOn.has(installment.id)) ?? first;
  const account: AccountChoice = { id: anchor.accountId, name: anchor.accountName, entityId: entry.entityId };
  const current = withCurrent(choices.data, category);
  const today = todayCalendarDate();
  return (
    <EntryForm
      individuals={[{ id: entry.entityId, name: entry.entityName }]}
      accounts={withCurrent(accounts.data, account)}
      categories={{
        expense: entry.type === 'expense' ? current : [],
        revenue: entry.type === 'revenue' ? current : [],
      }}
      today={today}
      yesterday={dayBefore(today)}
      edit={{
        id: entry.id,
        version: entry.version,
        type: entry.type,
        entityId: entry.entityId,
        entityName: entry.entityName,
        description: entry.description,
        categoryId: entry.categoryId,
        purpose: entry.purpose,
        occurredOn: entry.occurredOn,
        totalAmount: entry.totalAmount,
        firstDueDate: first.dueDate,
        accountId: anchor.accountId,
        installments: installments.data.map((installment) => ({
          number: installment.number,
          amount: installment.amount,
          dueDate: installment.dueDate,
          status: installment.status,
          paidOn: paidOn.get(installment.id) ?? null,
        })),
      }}
    />
  );
}
