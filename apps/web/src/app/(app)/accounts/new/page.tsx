import { redirect } from 'next/navigation';

import { currentFinancialContext, operableEntities } from '@/api/financial-context';

import { ChangeContextNotice } from '../../../_shell/change-context-notice';
import { LoadError } from '../../../_shell/load-error';
import { AccountForm } from '../account-form';

/**
 * A criação de uma conta, no lugar do detalhe, com o item dela no topo da lista. A entidade dona é
 * escolhida entre as ativas do contexto financeiro em que o usuário tem `operate`, e a única já vem
 * escolhida. Sem nenhuma ativa, como num grupo vazio, ou sem nenhuma em que ele opere, a tela diz o motivo e
 * oferece a troca do contexto.
 */
export default async function NewAccount() {
  const context = await currentFinancialContext();
  if (context.status === 'unauthenticated') redirect('/login');
  if (context.status === 'unavailable') return <LoadError>Não foi possível carregar as entidades.</LoadError>;
  const owners = operableEntities(context);
  if (owners.status === 'ok') return <AccountForm owners={owners.entities} />;
  return owners.status === 'none' ? (
    <ChangeContextNotice
      title="Nova conta"
      reason="O contexto escolhido não tem nenhuma entidade ativa."
      hint="A conta é de uma entidade do contexto. Troque o contexto para um que tenha a dona da conta."
    />
  ) : (
    <ChangeContextNotice
      title="Nova conta"
      reason="Você só pode ver as contas das entidades deste contexto, e não cadastrá-las."
      hint="Troque o contexto para um que tenha uma entidade em que você possa cadastrar a conta."
    />
  );
}
