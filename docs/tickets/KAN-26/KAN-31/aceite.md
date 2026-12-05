# Aceite do KAN-31

O ticket faz o contexto financeiro resolvido trazer, em cada entidade, o nível do usuário da sessão nela, `view` ou `operate` (regra 6.1), num campo novo da entidade do contexto (`level`, LLD, seção "Contexto financeiro"), lido das permissões que a autenticação já carrega. Com ele, o novo lançamento oferece só as pessoas físicas ativas do contexto em que o usuário tem `operate`, e a nova conta, só as entidades ativas em que ele tem `operate` como dona. Sem nenhuma pessoa física assim, o novo lançamento diz que o usuário só pode ver os lançamentos dessas pessoas, e não registrá-los; a nova conta diz o mesmo das contas. Os botões "Novo lançamento" e "Nova conta" continuam visíveis, e a recusa da `api` continua sendo a regra. Nada muda no schema nem na resolução do contexto.

O CA1 é um teste HTTP de integração da `api`, contra a app montada e o PostgreSQL real do `finance_test`, no arquivo do contexto financeiro: o gestor cria as entidades e o grupo e dá ao usuário do teste as permissões pela rota de usuários, com nomes únicos.

O CA2 e o CA3 rodam no Playwright, contra a `web` e a `api` de desenvolvimento. Cada teste cria o próprio usuário, as duas pessoas físicas, o grupo e o que mais precisar pela `api`, com nomes únicos, e baixa para `view` o nível do usuário numa delas, no banco de desenvolvimento, com um ajudante novo do `e2e/support`, como o `grantFamilyViewAccess` já grava permissões; depois entra no contexto do grupo pelo cookie.

## KAN-31-CA1

**Marca:** teste HTTP

**Cenário:** Dado um grupo com duas pessoas físicas, em que o usuário tem `operate` numa e `view` na outra, quando ele lê o contexto financeiro desse grupo, então a rota responde 200 com as duas entidades, pelo nome, a primeira com `level` `operate` e a segunda com `level` `view`. E, quando ele lê o contexto de cada pessoa física sozinha, então a entidade traz o mesmo nível.

**Teste previsto:** integração da `api`, `test/financial-context.int.test.ts`, "cada entidade do contexto traz o nível do usuário nela".

## KAN-31-CA2

**Marca:** teste no Playwright

**Cenário:** Dado um usuário com um grupo de duas pessoas físicas ativas, uma com `operate` e outra com `view`, com uma conta na pessoa com `operate`, no contexto desse grupo, quando ele abre o novo lançamento, então a escolha da entidade oferece só a pessoa com `operate`, que já vem escolhida, e não a com `view`. E, quando ele troca para o contexto da pessoa com `view` e abre o novo lançamento, então a tela diz que ele só pode ver os lançamentos das pessoas físicas desse contexto, e não registrá-los, sem o formulário.

**Teste previsto:** ponta a ponta no Playwright, `apps/web/e2e/entries.spec.ts`, "o novo lançamento oferece só as pessoas físicas em que o usuário opera, e explica quando não há nenhuma".

## KAN-31-CA3

**Marca:** teste no Playwright

**Cenário:** Dado o mesmo grupo do CA2, de duas pessoas físicas ativas, uma com `operate` e outra com `view`, no contexto dele, quando o usuário abre a nova conta, então a entidade dona oferecida é só a pessoa com `operate`, que já vem escolhida, e não a com `view`.

**Teste previsto:** ponta a ponta no Playwright, `apps/web/e2e/accounts.spec.ts`, "a nova conta oferece como dona só as entidades em que o usuário opera".
