import { expect, type Page, test } from '@playwright/test';

import { daysAgo } from './support/accounts';
import { openTestEntry, shown, type TestEntryOptions } from './support/entries';
import { uniqueOrigin } from './support/users';

/**
 * Abre o detalhe de uma despesa de teste numa tela da largura dada, em que as parcelas são a lista estreita,
 * e devolve a lista das parcelas, achada pelo nome, e a região do detalhe.
 */
async function openNarrowEntry(page: Page, baseURL: string, width: number, options: TestEntryOptions) {
  await page.setViewportSize({ width, height: 900 });
  await page.setExtraHTTPHeaders({ 'X-Forwarded-For': uniqueOrigin() });
  const { entry } = await openTestEntry(page, baseURL, undefined, options);
  const { description } = entry;
  const detail = page.getByRole('region', { name: description });
  const list = detail.getByRole('list', { name: `Parcelas do lançamento ${description}` });
  await expect(list).toBeVisible();
  return { description, detail, list };
}

test(
  'no celular, o usuário paga uma parcela pelo menu da lista e desfaz o pagamento',
  { tag: '@KAN-33-CA1' },
  async ({ page, baseURL }) => {
    const { list } = await openNarrowEntry(page, baseURL ?? '', 390, {
      totalAmount: '400.00',
      installmentCount: 2,
      occurredOn: daysAgo(10),
      firstDueDate: daysAgo(5),
    });
    const first = list.getByRole('listitem').nth(0);
    await expect(first).toContainText('Vencida');

    await first.getByRole('button', { name: 'Ações da parcela 1' }).click();
    await page.getByRole('menuitem', { name: 'Marcar como paga' }).click();
    const dialog = page.getByRole('dialog', { name: 'Marcar a parcela 1 como paga' });
    await dialog.getByRole('button', { name: 'Marcar como paga' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(first).toContainText('Liquidada');
    await expect(first).toContainText(`Pago em ${shown(daysAgo(0))}`);

    await first.getByRole('button', { name: 'Ações da parcela 1' }).click();
    await page.getByRole('menuitem', { name: 'Desfazer pagamento' }).click();
    const confirmation = page.getByRole('alertdialog', { name: 'Desfazer o pagamento da parcela 1?' });
    await confirmation.getByRole('button', { name: 'Desfazer pagamento' }).click();
    await expect(confirmation).toHaveCount(0);
    await expect(first).toContainText('Vencida');
  },
);

test(
  'no tablet, o usuário corrige uma parcela e cancela outra pelo menu da lista, e a cancelada fica sem o menu',
  { tag: ['@KAN-33-CA2', '@KAN-33-CA3'] },
  async ({ page, baseURL }) => {
    const { description, detail, list } = await openNarrowEntry(page, baseURL ?? '', 768, {
      totalAmount: '300.00',
      installmentCount: 3,
      firstDueDate: daysAgo(-5),
    });
    const items = list.getByRole('listitem');

    await items.nth(2).getByRole('button', { name: 'Ações da parcela 3' }).click();
    await page.getByRole('menuitem', { name: 'Corrigir valor ou vencimento' }).click();
    const correction = page.getByRole('dialog', { name: 'Corrigir a parcela 3' });
    await correction.getByLabel('Valor (R$)').fill('150,00');
    await correction.getByRole('button', { name: 'Salvar parcela' }).click();
    await expect(correction).toHaveCount(0);
    await expect(detail.getByRole('definition').first()).toHaveText('R$ 350,00');
    await expect(items.nth(2)).toContainText('R$ 150,00');

    await items.nth(1).getByRole('button', { name: 'Ações da parcela 2' }).click();
    await page.getByRole('menuitem', { name: 'Cancelar parcela' }).click();
    const cancellation = page.getByRole('alertdialog', { name: `Cancelar a parcela 2 de ${description}?` });
    await cancellation.getByRole('button', { name: 'Cancelar parcela' }).click();
    await expect(cancellation).toHaveCount(0);
    await expect(items.nth(1)).toContainText('Cancelada');

    await expect(items).toHaveCount(3);
    await expect(list.getByRole('button', { name: 'Ações da parcela 1' })).toBeVisible();
    await expect(list.getByRole('button', { name: 'Ações da parcela 3' })).toBeVisible();
    await expect(list.getByRole('button', { name: 'Ações da parcela 2' })).toHaveCount(0);
  },
);
