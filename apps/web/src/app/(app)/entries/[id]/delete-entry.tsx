'use client';

import { ErrorNotice } from '../../../_access/fields';
import { GHOST_DESTRUCTIVE_BUTTON } from '../../../_shell/buttons';
import { ConfirmDialog, useConfirmedCommand } from '../../../_shell/confirm-dialog';
import { deleteEntryAction } from '../actions';

/**
 * O botão de excluir o lançamento, à esquerda do rodapé do detalhe, que pede a confirmação. Com parcela
 * paga, a exclusão é recusada (regra 6.20): a confirmação só explica o porquê, com o "Voltar".
 */
export function DeleteEntry({
  id,
  description,
  installmentCount,
  paidCount,
}: Readonly<{ id: string; description: string; installmentCount: number; paidCount: number }>) {
  const { message, pending, run, confirming, setConfirming } = useConfirmedCommand(deleteEntryAction, { id });
  // Com parcela paga, a confirmação só explica a recusa: sem o botão da ação.
  const blocked = paidCount > 0;
  const paidText =
    paidCount === 1
      ? 'Uma parcela dele já foi paga. Para excluí-lo, desfaça antes o pagamento dessa parcela, no menu dela.'
      : `${String(paidCount)} parcelas dele já foram pagas. Para excluí-lo, desfaça antes o pagamento dessas parcelas, no menu de cada uma.`;
  const deleteText = `O lançamento e ${installmentCount === 1 ? 'a parcela dele saem' : `as ${String(installmentCount)} parcelas dele saem`} dos lançamentos e dos totais do mês. A exclusão não volta.`;
  return (
    <div className="flex flex-col gap-3">
      {message && <ErrorNotice>{message}</ErrorNotice>}
      <div>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setConfirming(true);
          }}
          className={GHOST_DESTRUCTIVE_BUTTON}
        >
          Excluir lançamento
        </button>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Excluir o lançamento ${description}?`}
        description={blocked ? paidText : deleteText}
        {...(blocked ? { cancelLabel: 'Voltar' } : { confirmLabel: 'Excluir lançamento', onConfirm: run })}
      />
    </div>
  );
}
