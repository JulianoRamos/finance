'use client';

import { useState } from 'react';

import { ErrorNotice } from '../../../_access/fields';
import { GHOST_DESTRUCTIVE_BUTTON } from '../../../_shell/buttons';
import { ConfirmDialog, useConfirmedCommand } from '../../../_shell/confirm-dialog';
import { cancelOpenInstallmentsAction, deleteEntryAction } from '../actions';

/**
 * O botão de excluir o lançamento, à esquerda do rodapé do detalhe, que pede a confirmação. Com parcela
 * paga, a exclusão é recusada (regra 6.20): a confirmação explica o porquê, com o "Voltar", e, quando há
 * parcela em aberto, oferece cancelá-las de uma vez, com a versão lida (LLD, seção 4.6).
 */
export function DeleteEntry({
  id,
  version,
  description,
  installmentCount,
  paidCount,
  hasOpenInstallments,
}: Readonly<{
  id: string;
  version: number;
  description: string;
  installmentCount: number;
  paidCount: number;
  /** Se há parcela em aberto, conferido só quando há parcela paga. */
  hasOpenInstallments: boolean;
}>) {
  const removal = useConfirmedCommand(deleteEntryAction, { id });
  const cancellation = useConfirmedCommand(cancelOpenInstallmentsAction, { id, version });
  const { confirming, setConfirming } = removal;
  const pending = removal.pending || cancellation.pending;
  // Só a recusa do comando que rodou por último: a de um não fica na tela depois que o outro rodou.
  const [last, setLast] = useState<'removal' | 'cancellation'>('removal');
  const message = (last === 'cancellation' ? cancellation : removal).message;
  // Com parcela paga, a confirmação não exclui: explica a recusa e, com parcela em aberto, oferece cancelá-las.
  const blocked = paidCount > 0;
  const paidText =
    paidCount === 1
      ? 'Uma parcela dele já foi paga. Para excluí-lo, desfaça antes o pagamento dessa parcela, no menu dela.'
      : `${String(paidCount)} parcelas dele já foram pagas. Para excluí-lo, desfaça antes o pagamento dessas parcelas, no menu de cada uma.`;
  const cancelText = hasOpenInstallments ? ' Se ele não vai mais acontecer, cancele as parcelas em aberto.' : '';
  const deleteText = `O lançamento e ${installmentCount === 1 ? 'a parcela dele saem' : `as ${String(installmentCount)} parcelas dele saem`} dos lançamentos e dos totais do mês. A exclusão não volta.`;
  const action = blocked
    ? {
        cancelLabel: 'Voltar',
        ...(hasOpenInstallments && {
          confirmLabel: 'Cancelar as parcelas em aberto',
          onConfirm: () => {
            setLast('cancellation');
            cancellation.run();
          },
        }),
      }
    : {
        confirmLabel: 'Excluir lançamento',
        onConfirm: () => {
          setLast('removal');
          removal.run();
        },
      };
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
        description={blocked ? paidText + cancelText : deleteText}
        {...action}
      />
    </div>
  );
}
