import { expect, type Page, test } from '@playwright/test';

import { createTestAccount, daysAgo } from './support/accounts';
import { callAsUser, createTestIndividual, postAsUser, uniqueName } from './support/entities';
import { openTestEntry } from './support/entries';
import { createTestUser, signIn, uniqueOrigin } from './support/users';

test(
  'o usuário corrige uma parcela, cancela outra e edita o lançamento, vendo a prévia das em aberto',
  { tag: '@KAN-30-CA5' },
  async ({ page, baseURL }) => {
    // Larga o bastante para o detalhe mostrar a tabela das parcelas, com o menu de cada uma.
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.setExtraHTTPHeaders({ 'X-Forwarded-For': uniqueOrigin() });
    const user = await createTestUser();
    const person = await createTestIndividual(user, uniqueName('Ana Mudanças'));
    const account = await createTestAccount(user, person);
    const category = await postAsUser(
      user,
      '/v1/categories',
      { name: uniqueName('Casa E2E'), nature: 'expense' },
      'da categoria de teste',
    );
    const description = uniqueName('Sofá E2E');
    const entry = await postAsUser(
      user,
      '/v1/entries',
      {
        entityId: person.id,
        type: 'expense',
        description,
        categoryId: category.id,
        purpose: 'household',
        occurredOn: daysAgo(0),
        totalAmount: '300.00',
        installmentCount: 3,
        firstDueDate: daysAgo(-5),
        accountId: account.id,
      },
      'do lançamento de teste',
    );
    await signIn(page.context(), user, baseURL ?? '');
    await page
      .context()
      .addCookies([{ name: 'financial_context', value: `entity:${person.id}`, url: baseURL ?? '', httpOnly: true }]);

    await page.goto(`/entries/${entry.id}`);
    const detail = page.getByRole('region', { name: description });
    const rows = detail.getByRole('table').getByRole('row');
    await rows.nth(3).getByRole('button', { name: 'Ações da parcela 3' }).click();
    await page.getByRole('menuitem', { name: 'Corrigir valor ou vencimento' }).click();
    const correction = page.getByRole('dialog', { name: 'Corrigir a parcela 3' });
    await correction.getByLabel('Valor (R$)').fill('150,00');
    await correction.getByRole('button', { name: 'Salvar parcela' }).click();
    await expect(correction).toHaveCount(0);
    await expect(detail.getByRole('definition').first()).toHaveText('R$ 350,00');

    await rows.nth(2).getByRole('button', { name: 'Ações da parcela 2' }).click();
    await page.getByRole('menuitem', { name: 'Cancelar parcela' }).click();
    const cancellation = page.getByRole('alertdialog', { name: `Cancelar a parcela 2 de ${description}?` });
    await cancellation.getByRole('button', { name: 'Cancelar parcela' }).click();
    await expect(cancellation).toHaveCount(0);
    await expect(rows.nth(2)).toContainText('Cancelada');

    await detail.getByRole('link', { name: 'Editar lançamento' }).click();
    const form = page.getByRole('form', { name: 'Editar lançamento' });
    await form.getByLabel('Número de parcelas').fill('4');
    const preview = form.getByRole('list', { name: 'Prévia das parcelas' });
    await expect(preview.getByRole('listitem')).toHaveText([
      /1ª parcela.*R\$\s83,34/,
      /2ª parcela.*cancelada.*R\$\s100,00/,
      /3ª parcela.*R\$\s83,33/,
      /4ª parcela.*R\$\s83,33/,
    ]);
    await form.getByRole('button', { name: 'Salvar alterações' }).click();

    const edited = page.getByRole('region', { name: description });
    await expect(edited.getByRole('table').getByRole('row')).toHaveCount(5);
    await expect(edited.getByRole('table').getByRole('row').nth(2)).toContainText('Cancelada');
  },
);

/** Uma parcela, só com o que os testes usam. */
interface TestInstallment {
  readonly id: string;
  readonly number: number;
}

/**
 * Entra com um usuário novo e uma despesa do total e do número de parcelas dados, com a parcela 1 paga e as
 * parcelas de `canceled` canceladas, feitas pela api, e abre o detalhe da despesa numa tela larga, com a
 * tabela das parcelas.
 */
async function openPaidExpense(
  page: Page,
  baseURL: string,
  { totalAmount, installmentCount, canceled }: { totalAmount: string; installmentCount: number; canceled: number[] },
): Promise<{ description: string }> {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.setExtraHTTPHeaders({ 'X-Forwarded-For': uniqueOrigin() });
  const { entry } = await openTestEntry(page, baseURL, undefined, {
    totalAmount,
    installmentCount,
    firstDueDate: daysAgo(-5),
    prepare: async ({ user, entry: { id }, account }) => {
      const { items } = (await callAsUser(user, 'GET', `/v1/entries/${id}/installments?pageSize=100`)) as {
        items: TestInstallment[];
      };
      const numbered = (number: number) => items.find((installment) => installment.number === number)?.id ?? '';
      await postAsUser(
        user,
        '/v1/installment-payments',
        { installmentId: numbered(1), accountId: account.id, date: daysAgo(0) },
        'do pagamento de teste',
      );
      for (const number of canceled) {
        // Cada cancelamento passa o lançamento à versão seguinte: o próximo usa a versão lida.
        const { version } = (await callAsUser(user, 'GET', `/v1/entries/${id}`)) as { version: number };
        await callAsUser(user, 'POST', `/v1/installments/${numbered(number)}/cancellation`, { body: { version } });
      }
    },
  });
  return { description: entry.description };
}

test(
  'na confirmação de excluir um lançamento com parcela paga, o usuário cancela as parcelas em aberto',
  { tag: '@KAN-32-CA3' },
  async ({ page, baseURL }) => {
    const { description } = await openPaidExpense(page, baseURL ?? '', {
      totalAmount: '300.00',
      installmentCount: 3,
      canceled: [],
    });
    const detail = page.getByRole('region', { name: description });

    await detail.getByRole('button', { name: 'Excluir lançamento' }).click();
    const confirmation = page.getByRole('alertdialog', { name: `Excluir o lançamento ${description}?` });
    await expect(confirmation).toContainText('Uma parcela dele já foi paga.');
    await expect(confirmation).toContainText('Se ele não vai mais acontecer, cancele as parcelas em aberto.');
    await confirmation.getByRole('button', { name: 'Cancelar as parcelas em aberto' }).click();

    await expect(confirmation).toHaveCount(0);
    const rows = detail.getByRole('table').getByRole('row');
    await expect(rows.nth(1)).toContainText('Liquidada');
    await expect(rows.nth(2)).toContainText('Cancelada');
    await expect(rows.nth(3)).toContainText('Cancelada');
    await expect(detail.getByRole('button', { name: 'Excluir lançamento' })).toBeFocused();
  },
);

test(
  'sem parcela em aberto, a confirmação de excluir só explica a recusa',
  { tag: '@KAN-32-CA4' },
  async ({ page, baseURL }) => {
    const { description } = await openPaidExpense(page, baseURL ?? '', {
      totalAmount: '200.00',
      installmentCount: 2,
      canceled: [2],
    });
    const detail = page.getByRole('region', { name: description });
    await expect(detail.getByRole('table').getByRole('row').nth(2)).toContainText('Cancelada');

    await detail.getByRole('button', { name: 'Excluir lançamento' }).click();
    const confirmation = page.getByRole('alertdialog', { name: `Excluir o lançamento ${description}?` });
    await expect(confirmation).toContainText('Uma parcela dele já foi paga.');
    await expect(confirmation).not.toContainText('cancele as parcelas em aberto');
    await expect(confirmation.getByRole('button')).toHaveText(['Voltar']);
  },
);
