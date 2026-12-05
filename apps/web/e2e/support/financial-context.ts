import type { BrowserContext } from '@playwright/test';

/** Grava no navegador o contexto financeiro escolhido, como o seletor faz, na forma do cabeçalho. */
export async function enterFinancialContext(
  context: BrowserContext,
  baseURL: string,
  reference: string,
): Promise<void> {
  await context.addCookies([{ name: 'financial_context', value: reference, url: baseURL, httpOnly: true }]);
}
