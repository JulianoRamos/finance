'use client';

import { Info } from 'lucide-react';
import Link from 'next/link';
import { useActionState, useState } from 'react';

import type { AccountChoice } from '@/api/accounts';
import type { CategoryChoice } from '@/api/categories';

import {
  ControlField,
  DateField,
  describedBy,
  ErrorNotice,
  FieldError,
  inputClass,
  SubmitButton,
  TextField,
} from '../../_access/fields';
import { SECONDARY_BUTTON } from '../../_shell/buttons';
import { CHOICE, CHOICE_CONTROL } from '../../_shell/choice';
import { formatCalendarDate } from '../../_shell/format';
import { INITIAL_FORM_STATE } from '../../_shell/form-state';
import { formatMoney, formatMoneyInput, fromCents, parseMoneyInput, toCents } from '../../_shell/money';
import { createEntryAction, type EntryFormState, type EntryFormValues, updateEntryAction } from './actions';
import { DateShortcuts, type ShortcutDays } from './date-shortcuts';
import { categoryPath } from '../../_shell/category-text';
import {
  dueDateLabel,
  type EntryPurpose,
  type EntryType,
  type InstallmentStatus,
  OCCURRED_ON_LABELS,
  PURPOSE_NAMES,
  TYPE_NAMES,
} from './entry-text';
import { type PreviewInstallment, previewInstallments, replanPreview } from './installment-preview';

/** Uma pessoa física que pode ser a dona do lançamento. */
export interface IndividualOption {
  readonly id: string;
  readonly name: string;
}

/** Uma parcela do lançamento editado, como a prévia a conhece, com o dia do pagamento na paga. */
export interface EditInstallment {
  readonly number: number;
  readonly amount: string;
  readonly dueDate: string;
  readonly status: InstallmentStatus;
  readonly paidOn: string | null;
}

/**
 * O lançamento que o formulário edita: o que ele mostra nos campos, a versão lida, e as parcelas, que a
 * prévia usa. O primeiro vencimento e a conta são os da parcela 1.
 */
export interface EditableEntry {
  readonly id: string;
  readonly version: number;
  readonly type: EntryType;
  readonly entityId: string;
  readonly entityName: string;
  readonly description: string;
  readonly categoryId: string;
  readonly purpose: EntryPurpose | null;
  readonly occurredOn: string;
  readonly totalAmount: string;
  readonly firstDueDate: string;
  readonly accountId: string;
  readonly installments: readonly EditInstallment[];
}

/** Quantas parcelas a prévia mostra inteira; acima disso, as três primeiras, o resumo do meio e a última. */
const PREVIEW_ALL_UP_TO = 4;

/** Uma escolha em rádio, num grupo com a legenda e o erro. */
function RadioGroup<T extends string>({
  id,
  legend,
  name,
  options,
  value,
  onChange,
  error,
  disabled = false,
}: Readonly<{
  id: string;
  legend: string;
  name: string;
  options: readonly { readonly value: T; readonly label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  error?: string | undefined;
  disabled?: boolean;
}>) {
  return (
    <fieldset aria-describedby={error ? `${id}-error` : undefined} disabled={disabled} className="flex flex-col gap-2">
      <legend className="mb-2 text-label text-ink">{legend}</legend>
      <div className="grid grid-cols-2 gap-3">
        {options.map((option) => (
          <label key={option.value} className={`${CHOICE} items-center py-2`}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => {
                onChange(option.value);
              }}
              className={`${CHOICE_CONTROL} mt-0`}
            />
            <span className="text-label text-ink">{option.label}</span>
          </label>
        ))}
      </div>
      <FieldError id={`${id}-error`} error={error} />
    </fieldset>
  );
}

/** Os valores do formulário antes do primeiro envio. */
function initialValues(individuals: readonly IndividualOption[], today: string): EntryFormValues {
  const [only] = individuals;
  return {
    type: 'expense',
    entityId: individuals.length === 1 && only ? only.id : '',
    description: '',
    totalAmount: '',
    occurredOn: '',
    categoryId: '',
    purpose: null,
    installments: false,
    installmentCount: '2',
    firstDueDate: '',
    accountId: '',
    paid: false,
    paymentAccountId: '',
    paymentDate: today,
  };
}

/** Os valores do formulário de edição antes do primeiro envio: os do lançamento. */
function editValues(entry: EditableEntry, today: string): EntryFormValues {
  return {
    type: entry.type,
    entityId: entry.entityId,
    description: entry.description,
    totalAmount: formatMoneyInput(entry.totalAmount),
    occurredOn: entry.occurredOn,
    categoryId: entry.categoryId,
    purpose: entry.purpose,
    installments: entry.installments.length > 1,
    installmentCount: String(entry.installments.length),
    firstDueDate: entry.firstDueDate,
    accountId: entry.accountId,
    paid: false,
    paymentAccountId: '',
    paymentDate: today,
  };
}

/** A parcela do lançamento editado como a prévia a mostra: a paga e a cancelada dizem isso no lugar do vencimento. */
function previewOf(installment: EditInstallment): PreviewInstallment {
  const { number, amount, dueDate } = installment;
  if (installment.status === 'canceled') return { number, amount, dueDate, note: 'cancelada' };
  if (installment.paidOn !== null)
    return { number, amount, dueDate, note: `paga em ${formatCalendarDate(installment.paidOn)}` };
  return { number, amount, dueDate };
}

/** O subtítulo da edição: a descrição, o tipo, a dona, o número de parcelas e quantas já foram pagas. */
function editSubtitle(entry: EditableEntry): string {
  const count = entry.installments.length;
  const paid = entry.installments.filter((installment) => installment.paidOn !== null).length;
  const form = count === 1 ? 'à vista' : `em ${String(count)} parcelas`;
  const paidText = paid === 0 ? '' : `, ${String(paid)} ${paid === 1 ? 'já paga' : 'já pagas'}`;
  return `${entry.description} · ${TYPE_NAMES[entry.type].toLowerCase()} de ${entry.entityName}, ${form}${paidText}.`;
}

/** As parcelas que ficam como estão na edição: as pagas e as canceladas. */
function keptOf(entry: EditableEntry): PreviewInstallment[] {
  return entry.installments.map(previewOf).filter((installment) => installment.note !== undefined);
}

/** O aviso das parcelas que ficam como estão na edição, pelas pagas e pelas canceladas. */
function keptNotice(entry: EditableEntry): string | null {
  const paid = entry.installments.filter((installment) => installment.paidOn !== null).length;
  const canceled = entry.installments.filter((installment) => installment.status === 'canceled').length;
  const parts = [
    paid > 0 && (paid === 1 ? 'a parcela paga' : `as ${String(paid)} parcelas pagas`),
    canceled > 0 && (canceled === 1 ? 'a cancelada' : `as ${String(canceled)} canceladas`),
  ].filter((part): part is string => typeof part === 'string');
  if (parts.length === 0) return null;
  const subject = parts.join(' e ');
  const verb = paid + canceled === 1 ? 'fica como está' : 'ficam como estão';
  return `${subject.charAt(0).toUpperCase()}${subject.slice(1)} ${verb}. Mudar o valor total ou o número de parcelas refaz só as parcelas em aberto, com o que falta.`;
}

/** O ordinal da parcela: "1ª parcela". */
function ordinal(number: number): string {
  return `${String(number)}ª parcela`;
}

/**
 * A prévia das parcelas do parcelado, calculada na web pela regra da api, só para mostrar: até quatro,
 * todas; acima disso, as três primeiras, quantas faltam e a última, como o protótipo.
 */
function Preview({
  installments,
  title,
  note,
}: Readonly<{ installments: readonly PreviewInstallment[]; title: string; note: string }>) {
  const last = installments.at(-1);
  const collapsed = installments.length > PREVIEW_ALL_UP_TO;
  const shown = collapsed ? installments.slice(0, PREVIEW_ALL_UP_TO - 1) : installments;
  const hidden = installments.length - shown.length - 1;
  const item = (installment: PreviewInstallment) => (
    <li key={installment.number} className="grid grid-cols-3 items-center gap-3 py-1 tabular-nums">
      <span className="text-ink">{ordinal(installment.number)}</span>
      <span className="text-body">{installment.note ?? formatCalendarDate(installment.dueDate)}</span>
      <span className="text-right text-ink">{formatMoney(installment.amount)}</span>
    </li>
  );
  return (
    <div className="flex flex-col gap-2 rounded-md bg-canvas p-4">
      <span className="text-label text-ink">{title}</span>
      <ol aria-label="Prévia das parcelas" className="flex flex-col">
        {shown.map(item)}
        {collapsed && last && (
          <>
            <li className="py-1 text-body-sm text-mute">
              e mais {hidden} parcelas de {formatMoney(last.amount)}, uma por mês
            </li>
            {item(last)}
          </>
        )}
      </ol>
      <p className="text-body-sm text-mute">{note}</p>
    </div>
  );
}

/**
 * As parcelas da prévia: na criação, as do total; na edição, as que ficam e as em aberto refeitas, quando
 * o total, o número, o primeiro vencimento ou a conta mudam, ou as de agora, quando nada disso muda, como
 * a api faz (LLD, seção 4.6).
 */
function editPreview(
  edit: EditableEntry | undefined,
  total: string,
  count: number,
  firstDueDate: string,
  accountId: string,
): PreviewInstallment[] {
  if (!edit) return previewInstallments(total, count, firstDueDate);
  const changed =
    toCents(total) !== toCents(edit.totalAmount) ||
    count !== edit.installments.length ||
    firstDueDate !== edit.firstDueDate ||
    accountId !== edit.accountId;
  return changed ? replanPreview(total, count, firstDueDate, keptOf(edit)) : edit.installments.map(previewOf);
}

/** A nota abaixo da prévia: na criação, a soma; na edição, o total e o que as em aberto dividem. */
function previewNote(
  installments: readonly PreviewInstallment[],
  total: string,
  edit: EditableEntry | undefined,
): string {
  if (!edit) {
    return `${String(installments.length)} parcelas mensais somando ${formatMoney(total)}. A diferença dos centavos fica na primeira.`;
  }
  const changedTotal =
    toCents(total) === toCents(edit.totalAmount)
      ? ''
      : `O total passou de ${formatMoney(edit.totalAmount)} para ${formatMoney(total)}. `;
  const kept = installments.filter((installment) => installment.note !== undefined);
  const open = installments.length - kept.length;
  const keptSum = fromCents(kept.reduce((cents, installment) => cents + toCents(installment.amount), 0n));
  const rest = fromCents(toCents(total) - toCents(keptSum));
  if (kept.length === 0) return `${changedTotal}${String(open)} parcelas mensais somando ${formatMoney(total)}.`;
  const keptText =
    kept.length === 1
      ? `A que fica soma ${formatMoney(keptSum)}`
      : `As ${String(kept.length)} que ficam somam ${formatMoney(keptSum)}`;
  const openText =
    open === 1
      ? `a em aberto fica com o que falta, ${formatMoney(rest)}`
      : `as ${String(open)} em aberto dividem o que falta, ${formatMoney(rest)}`;
  return `${changedTotal}${keptText} e ficam como estão; ${openText}.`;
}

/**
 * O formulário do lançamento, no lugar do detalhe (design-system.md, seção 4.1): o tipo, a pessoa física,
 * a descrição, o total, a data do fato, com os atalhos "Hoje" e "Ontem", a categoria da natureza do tipo,
 * com o caminho do pai, a finalidade, na despesa, e o pagamento, à vista ou parcelado, com a conta da
 * pessoa e a prévia das parcelas. Na criação, o "Já pago". Na edição (`edit`), o tipo e a entidade não
 * mudam, o aviso diz que as pagas e as canceladas ficam, e a prévia mostra como as parcelas vão ficar,
 * com as em aberto refeitas quando o total, o número, o primeiro vencimento ou a conta mudam. Depois de
 * uma recusa, os campos voltam ao que foi enviado.
 */
export function EntryForm({
  individuals,
  accounts,
  categories,
  today,
  yesterday,
  edit,
}: Readonly<{
  individuals: readonly IndividualOption[];
  accounts: readonly AccountChoice[];
  categories: Readonly<Record<EntryType, readonly CategoryChoice[]>>;
  today: string;
  yesterday: string;
  edit?: EditableEntry;
}>) {
  const [state, action] = useActionState<EntryFormState, FormData>(
    edit ? updateEntryAction : createEntryAction,
    INITIAL_FORM_STATE,
  );
  const sent = state.values ?? (edit ? editValues(edit, today) : initialValues(individuals, today));
  // As escolhas que mudam o resto do formulário ficam no estado, a partir do que foi enviado.
  const [type, setType] = useState<EntryType>(sent.type);
  const [entityId, setEntityId] = useState(sent.entityId);
  const [categoryId, setCategoryId] = useState(sent.categoryId);
  const [purpose, setPurpose] = useState<EntryPurpose | null>(sent.purpose);
  const [installments, setInstallments] = useState(sent.installments);
  const [total, setTotal] = useState(sent.totalAmount);
  const [count, setCount] = useState(sent.installmentCount);
  const [occurredOn, setOccurredOn] = useState(sent.occurredOn);
  const [firstDueDate, setFirstDueDate] = useState(sent.firstDueDate);
  const [accountId, setAccountId] = useState(sent.accountId);
  const [paid, setPaid] = useState(sent.paid);
  // Ao marcar o "Já pago", a conta do pagamento começa pela das parcelas, e o usuário a troca.
  const [paymentAccountId, setPaymentAccountId] = useState(sent.paymentAccountId);
  const [paymentDate, setPaymentDate] = useState(sent.paymentDate);
  const days: ShortcutDays = { today, yesterday };
  const fields = state.fields;

  const ownAccounts = accounts.filter((account) => account.entityId === entityId);
  const totalDecimal = parseMoneyInput(total);
  const preview =
    installments && totalDecimal !== null && !totalDecimal.startsWith('-') && firstDueDate !== ''
      ? editPreview(edit, totalDecimal, Number(count), firstDueDate, accountId)
      : [];
  const notice = edit ? keptNotice(edit) : null;

  return (
    <form
      action={action}
      aria-labelledby="new-title"
      className="flex flex-col gap-6 rounded-md border border-hairline bg-surface p-4 md:p-6"
    >
      <div className="flex flex-col gap-1">
        <h2 id="new-title" className="text-heading-md text-ink">
          {edit ? 'Editar lançamento' : 'Novo lançamento'}
        </h2>
        <p className="wrap-anywhere">
          {edit ? editSubtitle(edit) : 'Uma receita ou uma despesa de uma pessoa física, única ou em parcelas.'}
        </p>
      </div>
      {edit && (
        <>
          <input type="hidden" name="id" value={edit.id} />
          <input type="hidden" name="version" value={edit.version} />
          {/* O tipo e a entidade não mudam: os campos ficam desabilitados, e o valor vai oculto. */}
          <input type="hidden" name="type" value={edit.type} />
          <input type="hidden" name="entityId" value={edit.entityId} />
        </>
      )}
      {state.message && <ErrorNotice>{state.message}</ErrorNotice>}
      <RadioGroup<EntryType>
        id="new-type"
        legend="Tipo"
        name="type"
        options={[
          { value: 'expense', label: TYPE_NAMES.expense },
          { value: 'revenue', label: TYPE_NAMES.revenue },
        ]}
        value={type}
        onChange={(next) => {
          setType(next);
          // A categoria é da natureza do tipo, e a receita não tem finalidade.
          setCategoryId('');
          setPurpose(null);
        }}
        error={fields.type}
        disabled={edit !== undefined}
      />
      <div className="grid gap-6 md:grid-cols-2">
        <ControlField id="new-entity" label="Entidade" error={fields.entityId}>
          <select
            id="new-entity"
            name="entityId"
            disabled={edit !== undefined}
            value={entityId}
            onChange={(event) => {
              setEntityId(event.target.value);
              // As contas são da entidade escolhida.
              setAccountId('');
              setPaymentAccountId('');
            }}
            className={inputClass('app')}
            {...describedBy('new-entity', fields.entityId)}
          >
            {individuals.length > 1 && <option value="">Selecione</option>}
            {individuals.map((individual) => (
              <option key={individual.id} value={individual.id}>
                {individual.name}
              </option>
            ))}
          </select>
        </ControlField>
        <TextField
          id="new-description"
          name="description"
          label="Descrição"
          autoComplete="off"
          size="app"
          required={false}
          defaultValue={sent.description}
          error={fields.description}
          placeholder="Ex.: Sofá da sala"
        />
        <ControlField id="new-total" label="Valor total (R$)" error={fields.totalAmount}>
          <input
            id="new-total"
            name="totalAmount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0,00"
            value={total}
            onChange={(event) => {
              setTotal(event.target.value);
            }}
            onBlur={() => {
              // Formata ao sair do campo; o que não é um valor fica como foi digitado, para a recusa.
              if (totalDecimal !== null) setTotal(formatMoneyInput(totalDecimal));
            }}
            className={`${inputClass('app')} text-right tabular-nums`}
            {...describedBy('new-total', fields.totalAmount)}
          />
        </ControlField>
        <DateField
          id="new-occurred-on"
          name="occurredOn"
          label={OCCURRED_ON_LABELS[type]}
          autoComplete="off"
          size="app"
          required={false}
          value={occurredOn}
          onValueChange={setOccurredOn}
          error={fields.occurredOn}
          after={<DateShortcuts days={days} onPick={setOccurredOn} />}
        />
        <ControlField
          id="new-category"
          label="Categoria"
          help={`Só as categorias de ${type === 'expense' ? 'despesa' : 'receita'}.`}
          error={fields.categoryId}
        >
          <select
            id="new-category"
            name="categoryId"
            value={categoryId}
            onChange={(event) => {
              setCategoryId(event.target.value);
            }}
            className={inputClass('app')}
            {...describedBy('new-category', fields.categoryId, true)}
          >
            <option value="">Selecione</option>
            {categories[type].map((category) => (
              <option key={category.id} value={category.id}>
                {categoryPath(category.name, category.parentName)}
              </option>
            ))}
          </select>
        </ControlField>
        {type === 'expense' && (
          <RadioGroup<EntryPurpose>
            id="new-purpose"
            legend="Finalidade"
            name="purpose"
            options={[
              { value: 'personal', label: PURPOSE_NAMES.personal },
              { value: 'household', label: PURPOSE_NAMES.household },
            ]}
            value={purpose}
            onChange={setPurpose}
            error={fields.purpose}
          />
        )}
      </div>
      <div className="flex flex-col gap-6 border-t border-hairline pt-6">
        <RadioGroup<'single' | 'installments'>
          id="new-payment"
          legend="Pagamento"
          name="payment"
          options={[
            { value: 'single', label: 'À vista' },
            { value: 'installments', label: 'Parcelado' },
          ]}
          value={installments ? 'installments' : 'single'}
          onChange={(next) => {
            setInstallments(next === 'installments');
          }}
        />
        <div className="grid gap-6 md:grid-cols-3">
          {installments && (
            <ControlField id="new-installment-count" label="Número de parcelas" error={fields.installmentCount}>
              <input
                id="new-installment-count"
                name="installmentCount"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={count}
                onChange={(event) => {
                  setCount(event.target.value);
                }}
                className={`${inputClass('app')} text-right tabular-nums`}
                {...describedBy('new-installment-count', fields.installmentCount)}
              />
            </ControlField>
          )}
          <DateField
            id="new-first-due-date"
            name="firstDueDate"
            label={dueDateLabel(type, installments)}
            autoComplete="off"
            size="app"
            required={false}
            value={firstDueDate}
            onValueChange={setFirstDueDate}
            error={fields.firstDueDate}
          />
          <ControlField id="new-account" label="Conta" error={fields.accountId}>
            <select
              id="new-account"
              name="accountId"
              value={accountId}
              onChange={(event) => {
                setAccountId(event.target.value);
              }}
              className={inputClass('app')}
              {...describedBy('new-account', fields.accountId)}
            >
              <option value="">Selecione</option>
              {ownAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </ControlField>
        </div>
        {preview.length > 0 && totalDecimal !== null && (
          <Preview
            installments={preview}
            title={edit ? 'Como as parcelas vão ficar' : 'As parcelas que serão criadas'}
            note={previewNote(preview, totalDecimal, edit)}
          />
        )}
      </div>
      {notice && (
        <div className="flex items-start gap-3 rounded-md border border-accent-soft bg-accent-soft px-4 py-3 text-ink">
          <Info size={16} strokeWidth={1.5} aria-hidden="true" className="mt-1 flex-none text-link" />
          <p>{notice}</p>
        </div>
      )}
      {!edit && (
        <div className="flex flex-col gap-4 border-t border-hairline pt-6">
          <label className={CHOICE}>
            <input
              type="checkbox"
              name="paid"
              checked={paid}
              onChange={(event) => {
                setPaid(event.target.checked);
                if (event.target.checked && !paymentAccountId) setPaymentAccountId(accountId);
              }}
              className={CHOICE_CONTROL}
            />
            <span className="flex flex-col gap-1">
              <span className="text-label text-ink">{installments ? 'Primeira parcela já paga' : 'Já pago'}</span>
              <span className="text-body-sm text-body">
                Registra o pagamento como movimentação da conta e marca a parcela como liquidada.
              </span>
            </span>
          </label>
          {paid && (
            <div className="grid gap-6 md:grid-cols-2">
              <ControlField id="new-payment-account" label="Conta do pagamento" error={fields.paymentAccountId}>
                <select
                  id="new-payment-account"
                  name="paymentAccountId"
                  value={paymentAccountId}
                  onChange={(event) => {
                    setPaymentAccountId(event.target.value);
                  }}
                  className={inputClass('app')}
                  {...describedBy('new-payment-account', fields.paymentAccountId)}
                >
                  <option value="">Selecione</option>
                  {ownAccounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}
                    </option>
                  ))}
                </select>
              </ControlField>
              <DateField
                id="new-payment-date"
                name="paymentDate"
                label="Data do pagamento"
                autoComplete="off"
                size="app"
                required={false}
                value={paymentDate}
                onValueChange={setPaymentDate}
                error={fields.paymentDate}
                after={<DateShortcuts days={days} onPick={setPaymentDate} />}
              />
            </div>
          )}
        </div>
      )}
      {/* No celular, as ações ficam fixas no rodapé, acima da área segura (design-system.md, seção 6). */}
      <div className="sticky bottom-0 -mx-4 grid grid-cols-2 gap-2 border-t border-hairline bg-surface px-4 pt-3 pb-safe md:static md:mx-0 md:flex md:flex-wrap md:justify-end md:px-0 md:pt-4 md:pb-0">
        <Link href={edit ? `/entries/${edit.id}` : '/entries'} className={SECONDARY_BUTTON}>
          Cancelar
        </Link>
        <SubmitButton size="app">{edit ? 'Salvar alterações' : 'Registrar lançamento'}</SubmitButton>
      </div>
    </form>
  );
}
