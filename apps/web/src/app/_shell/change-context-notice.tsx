'use client';

import { ArrowRightLeft } from 'lucide-react';

import { SECONDARY_BUTTON } from './buttons';
import { useContextSelector } from './context-selector';

/**
 * O aviso de um cadastro que o contexto financeiro não permite, no lugar do formulário: diz o motivo, o que
 * fazer, e abre o seletor de contexto.
 */
export function ChangeContextNotice({
  title,
  reason,
  hint,
}: Readonly<{ title: string; reason: string; hint: string }>) {
  const contextSelector = useContextSelector();
  return (
    <section
      aria-labelledby="new-title"
      className="flex flex-col items-start gap-3 rounded-md border border-hairline bg-surface p-4 md:p-6"
    >
      <h2 id="new-title" className="text-heading-md text-ink">
        {title}
      </h2>
      <p>{reason}</p>
      <p className="text-body-sm text-mute">{hint}</p>
      <button
        type="button"
        className={SECONDARY_BUTTON}
        onClick={() => {
          contextSelector.setOpen(true);
        }}
      >
        <ArrowRightLeft size={16} strokeWidth={1.5} aria-hidden="true" />
        Trocar o contexto
      </button>
    </section>
  );
}
