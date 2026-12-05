import { redirect } from 'next/navigation';
import { connection } from 'next/server';

import { listAccountChoices } from '@/api/accounts';
import { listCategoryChoices } from '@/api/categories';
import { currentFinancialContext, operableEntities } from '@/api/financial-context';

import { ChangeContextNotice } from '../../../_shell/change-context-notice';
import { dayBefore, todayCalendarDate } from '../../../_shell/format';
import { LoadError } from '../../../_shell/load-error';
import { EntryForm } from '../entry-form';

/**
 * O registro de um lançamento, no lugar do detalhe, com o item dele no topo da lista. A entidade é uma das
 * pessoas físicas ativas do contexto financeiro, e a única já vem escolhida; a conta, uma das ativas dela; e
 * a categoria, uma das ativas da natureza do tipo. Só entram as pessoas físicas em que o usuário tem
 * `operate`. Sem nenhuma pessoa física, como no contexto de uma empresa (os lançamentos dela entram com a
 * clínica), ou sem nenhuma em que ele opere, a tela diz o motivo e oferece a troca do contexto.
 */
export default async function NewEntry() {
  await connection();
  const [context, accounts, expense, revenue] = await Promise.all([
    currentFinancialContext(),
    listAccountChoices(),
    listCategoryChoices('expense'),
    listCategoryChoices('revenue'),
  ]);
  if (context.status === 'unauthenticated' || accounts.status === 'unauthenticated') redirect('/login');
  if (context.status === 'unavailable') return <LoadError>Não foi possível carregar as entidades.</LoadError>;
  const individuals = operableEntities(context, (entity) => entity.type === 'individual');
  if (individuals.status === 'none') {
    return (
      <ChangeContextNotice
        title="Novo lançamento"
        reason="O contexto escolhido não tem nenhuma pessoa física ativa."
        hint="Os lançamentos são das pessoas físicas; os de uma empresa entram com a clínica. Troque o contexto para um que tenha a pessoa física do lançamento."
      />
    );
  }
  if (individuals.status === 'view-only') {
    return (
      <ChangeContextNotice
        title="Novo lançamento"
        reason="Você só pode ver os lançamentos das pessoas físicas deste contexto, e não registrá-los."
        hint="Troque o contexto para um que tenha uma pessoa física em que você possa registrar o lançamento."
      />
    );
  }
  if (accounts.status !== 'ok' || expense.status !== 'ok' || revenue.status !== 'ok') {
    return <LoadError>Não foi possível carregar as contas e as categorias.</LoadError>;
  }
  const today = todayCalendarDate();
  return (
    <EntryForm
      individuals={individuals.entities}
      accounts={accounts.data}
      categories={{ expense: expense.data, revenue: revenue.data }}
      today={today}
      yesterday={dayBefore(today)}
    />
  );
}
