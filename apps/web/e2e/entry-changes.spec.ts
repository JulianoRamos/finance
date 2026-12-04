import { expect, test } from '@playwright/test';

import { createTestAccount, daysAgo } from './support/accounts';
import { createTestIndividual, postAsUser, uniqueName } from './support/entities';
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
