# Cofre de Senhas do APTicket

## Finalidade e acesso

Usuários internos do APTicket armazenam credenciais de clientes para executar atividades como manutenção de domínio, rede ou servidor durante um atendimento. Cada credencial tem um cliente e pode ter um equipamento desse mesmo cliente. A entrada contextual de um ticket abre o cofre do cliente daquele ticket. A área central e as abas de Cliente e Equipamento atendem às demais consultas.

O acesso será configurado em **Configurações → Permissões e acessos → Papéis ou Permissões**, pelo módulo `cofre_senhas`.

| Ação | Acesso |
| --- | --- |
| `view` | Consultar metadados e opções de filtro autorizadas |
| `create` | Cadastrar credencial |
| `edit` | Editar, desvincular equipamento e transferir entre clientes autorizados |
| `reveal` | Revelar ou copiar um campo protegido |
| `delete` | Excluir credencial com confirmação |
| `audit` | Consultar trilha de auditoria |

O papel **Admin de sistema** terá todas as ações no próprio tenant, seguindo a regra atual do catálogo. Papéis e permissões individuais internos usam o fluxo atual de concessão e revogação. Usuários dos papéis padrão Agente e Solicitante começam sem acesso ao cofre, inclusive em novos tenants. A sessão do Portal do Cliente permanece fora dessas rotas.

Para cada operação, a API resolve a identidade e o tenant pelo guard existente, exige `cofre_senhas:view` e a ação específica e verifica `clientes:view`. Com equipamento associado ou consultado, também exige `equipamentos:view`. As consultas filtram cliente, equipamento e registro pelos vínculos e pelo tenant da sessão. Usuários com permissão do cofre podem atuar sobre os clientes que o modelo atual do APTicket lhes permite visualizar dentro do tenant. A decisão segue a matriz existente de autorização por módulo e tenant.

[Catálogo atual](../../../apps/web/src/lib/permission-catalog.ts) · [Guard de sessão](../../../apps/api/src/auth/supabase-auth.guard.ts) · [Regra do Admin](../../../supabase/migrations/20261023103945_split_supplier_contract_permissions.sql)

## Abordagem

O cofre será um módulo de `apps/api`. A camada NestJS controla a sessão, a autorização, a confirmação de senha e a cifra. O PostgreSQL garante integridade dos vínculos e atomicidade de registros e auditoria. O frontend usa o cliente do backend pelo proxy `/backend`, com a sessão atual do APTicket.

A arquitetura já usa AES-256-GCM para credenciais de integrações. O cofre terá um envelope dedicado, com identificação de chave, tratamento estrito de integridade e contexto autenticado, pois o decifrador de integrações ainda aceita formatos legados. O Supabase Vault, usado pela configuração do Banco Inter, é uma alternativa para armazenar valores protegidos. O envelope na API permite controle explícito da versão da chave e dos dados autenticados de cada registro e campo, com o Postgres armazenando apenas o ciphertext desses campos.

[Criptografia existente](../../../apps/api/src/crypto/secrets.service.ts) · [Configuração do Inter](../../../supabase/migrations/20260914231956_scope_inter_by_operating_company.sql) · [Proxy existente](../../../apps/web/src/routes/backend/$.ts)

## Persistência e ciclo de vida

- **Metadados.** UUID, tenant, cliente, equipamento opcional, título, categoria, endereço, porta, tags, expiração, criador e editor com timestamps. Categorias são E-mail, Site, Aplicativo, Servidor, Rede, Banco de dados, API e Outro. A expiração usa data civil na interface e serve como acompanhamento. A classificação inclui vencida, vence nos próximos 30 dias, válida e sem expiração. Credenciais vencidas continuam disponíveis a usuários autorizados.
- **Conteúdo protegido.** Login, senha/segredo e notas usam envelopes separados. Pelo menos um envelope de senha ou de notas é obrigatório. O banco recebe ciphertext e metadados de cifra. A página, a busca genérica e a resposta de edição usam uma projeção explícita de metadados e indicadores de presença. As tabelas do cofre têm RLS e permissões restritas ao servidor.
- **Vínculos.** A FK composta de cliente usa o ID e o tenant. A FK tripla de equipamento usa ID, tenant e cliente. O equipamento pode ser nulo. A combinação referenciada ganha chave única, e as FKs restringem atualizações da chave e exclusões. Isso protege também alterações feitas pela tela existente de Equipamentos e elimina a corrida entre mudança de titularidade e novo vínculo.
- **Desvínculo.** O operador pode remover explicitamente o equipamento da credencial com permissão de edição. A operação preserva o cliente e é auditada. Ao tentar excluir ou transferir um equipamento ainda vinculado, o cadastro mostra orientação para resolver os vínculos no cofre antes de repetir a ação.
- **Transferência.** Uma ação explícita valida o registro de origem e o novo cliente dentro do mesmo tenant. O usuário confirma a senha atual. O destino começa sem equipamento e pode aceitar um equipamento do novo cliente. Os campos protegidos são cifrados novamente com o contexto do destino. A gravação valida a versão do registro, atualiza o vínculo e grava a auditoria na mesma transação.
- **Exclusão.** A credencial é removida definitivamente após confirmação, com evento auditado preservado sem valores confidenciais. A FK impede excluir um cliente com registros ativos. A auditoria mantém IDs históricos, mesmo depois de excluir a credencial ou o cliente. Backups cifrados seguem a política de retenção do ambiente.

## API, criptografia e auditoria

- **Rotas.** Criar listagem, detalhe de metadados, criação, edição, exclusão, desvínculo, transferência, revelação, cópia e consulta de auditoria no módulo NestJS. Listagem e auditoria usam paginação no servidor, totais, parâmetros validados e ordenação por whitelist. Filtros de credenciais incluem cliente, equipamento, categoria, título, tags e expiração. O conteúdo protegido fica fora das consultas de busca.
- **Confirmação da conta.** Revelar, copiar, criar conteúdo protegido, substituir/remover campo protegido e transferir usam confirmação na própria operação com a senha atual do perfil. A API reutiliza bcrypt e o limitador distribuído existente. Perfil sem senha cadastrada usa o fluxo existente de redefinição antes de acessar operações sensíveis. O módulo usa a sessão atual e a versão de sessão já validada pelo guard.
- **Cifra.** Usar AES-256-GCM do Node com IV aleatório de 12 bytes em cada cifragem e tag autenticadora de 16 bytes. O envelope guarda versão de formato, versão da chave, IV, tag e ciphertext. AAD liga tenant, cliente, credencial, campo e versão de formato. Chaves exclusivas do cofre ficam em configuração secreta da API. Apenas a chave ativa cifra novas operações. Chaves anteriores permanecem disponíveis para leitura durante a rotação. Configuração ausente ou inválida, formato inválido, chave ausente e violação de integridade retornam erro genérico. As operações de proteção falham fechadas.
- **Retorno sensível.** Respostas de conteúdo protegido usam HTTPS na entrada pública e `Cache-Control: private, no-store`. Requisições sensíveis enviam valores no corpo. Logs, erros, analytics e auditoria usam somente dados permitidos. Os erros de validação omitem o payload, inclusive campos não reconhecidos. Chaves e conteúdo protegido ficam fora de mensagens de diagnóstico.
- **Auditoria.** Eventos de criação, edição, revelação, solicitação de cópia, exclusão, desvínculo, transferência e negativa autenticada têm ator, instante, ação, tenant, registro, cliente e contexto de ticket verificado quando houver. Edições registram os nomes dos campos alterados. Positivos são gravados antes de liberar conteúdo protegido ou no mesmo commit da mutação. A auditoria é restrita e append-only no acesso de aplicação. A cópia registra a disponibilização autorizada à interface. O sucesso da gravação na área de transferência é conhecido pelo navegador e só então produz o toast.
- **Escopo histórico.** A trilha é consultável com `cofre_senhas:view`, `cofre_senhas:audit` e `clientes:view` no tenant do evento. Filtros de cliente usam o vínculo no momento da operação. Na transferência, o filtro pode encontrar o mesmo evento pela origem ou pelo destino autorizados e o contexto de ticket se refere à origem. IDs históricos de cliente e de registro permanecem consultáveis após exclusão. Dados de equipamento e ticket exigem a permissão de leitura correspondente. A auditoria preserva somente atributos de origem disponibilizados de forma confiável pela infraestrutura.
- **Concorrência.** Mutações com versões obsoletas falham com conflito. O cadastro pode repetir a mesma solicitação após perda de resposta, usando um identificador local para evitar duplicidade. Revelação e cópia só retornam o conteúdo se a auditoria e a verificação de versão, sessão e escopo forem bem-sucedidas. A API registra negativos de sessão verificada sem transformar IDs de outros tenants em confirmação de existência. Sessões inválidas são rejeitadas pelo guard antes da resolução de identidade.

## Interface e atendimento

- Rota autenticada `/password-vault` com link “Cofre de Senhas” na navegação interna. A tabela reutiliza `PageHeader`, `ConfigurableTable` remota, seletores, `LoadingState`, `EmptyState` e `ErrorState`. O controle de paginação fica no topo. Configuração de colunas segue a persistência de metadados existente.
- Abas do cofre nas fichas persistidas de Cliente e Equipamento. A aba usa capacidades próprias e o vínculo persistido. Os formulários de credencial não se aninham aos formulários de cadastro. Trocar o cliente de uma nova credencial limpa o equipamento no ato. Editar cliente de credencial existente passa pelo fluxo de transferência.
- No detalhe de ticket, o atalho “Cofre do cliente” abre a listagem filtrada pelo cliente. O contexto pode carregar o ID do ticket, validado pelo backend contra `tickets:view`, tenant e cliente, para atribuição de operações à trilha da manutenção. O ticket guarda seu próprio atendimento, e a credencial continua pertencendo ao cliente.
- Visualização de segredo começa oculta. O comando “Revelar” confirma a senha atual e exibe o campo por até 30 segundos, com opção de ocultar antes. “Copiar” é um comando separado e mantém o conteúdo da tela oculto se ainda não foi revelado. Ao sair do diálogo ou perder a identidade da sessão, os valores em memória são descartados. Valores protegidos ficam em estado efêmero do fluxo e fora de TanStack Query, da URL e do armazenamento do navegador.
- A edição comunica que campo protegido em branco mantém o conteúdo atual. O usuário pode substituir ou solicitar remoção explícita de cada campo. O formulário impede remover o último segredo/nota. O backend aplica a mesma regra.
- O gerador usa `crypto.getRandomValues` com seleção sem viés para o conjunto escolhido, comprimento configurável e grupos de caracteres. O resultado preenche o campo da credencial como edição local. A interface confirma cópia efetiva com texto que orienta sobre a área de transferência.
- A área central oferece “Auditoria” a usuários autorizados. A lista paginada mostra instante, ator, ação, referências autorizadas e, quando aplicável, os nomes dos campos alterados.

## Entrega e validação

A entrega inclui migrações e rollback compatível com a suíte SQL, API, interface, integração de permissões, testes e runbook. O runbook cobre configuração de chave dedicada, TLS, ausência de cache, rollout por etapas, backup de dados e chaves em armazenamentos protegidos, recuperação testada e rotação com chaves coexistentes. A publicação em ambiente ativo é uma etapa posterior ao desenvolvimento.

- **Operação.** A rotação ativa uma nova chave mantendo as anteriores disponíveis. Uma rotina administrativa em lote recifra envelopes antigos no backend com verificação de versão e preserva a auditoria de negócio. A rotina exibe contagens por versão, que servem para verificar o fim da migração antes de retirar uma chave do ambiente ativo. As chaves necessárias aos backups ficam protegidas durante a retenção. Para instalações com dados, o rollback da aplicação preserva o schema e o rollback destrutivo do schema é bloqueado enquanto houver credenciais ou eventos.
- **Banco.** pgTAP com clientes do mesmo tenant e de outro tenant, equipamento obrigatório no mesmo cliente quando informado, tentativa direta pelo Data API, impedimento de cascata/reatribuição, desvínculo, transferência, isolamento de auditoria, conteúdo armazenado em cifra e verificação do Admin e do seed padrão.
- **API.** Chamadas com e sem permissão, permissão parcial, sessão inválida, senha incorreta e limite, conflitos de edição, versão antiga da chave, chave ausente, IVs novos e integridade do envelope/AAD. Confirmar que listagem, detalhe de metadados, erros e auditoria omitem conteúdo protegido e que revelação/cópia auditam com no-store.
- **UI.** Navegação e abas, escopo da manutenção pelo ticket, reset de equipamento, criação, filtros e paginação, máscara inicial, temporizador, cópia, edição sem substituir senha, remoção explícita, estados de permissão e ergonomia por teclado, viewport e tema.
- **Regressão.** Typecheck, lint, builds, suíte da API e testes relevantes do frontend/SQL. Usar dados sintéticos.

O escopo inicial é o cofre interno e os fluxos acima. Compartilhamento, exportação aberta, autofill externo, envio de credenciais, anexos e histórico de versões individuais ficam para outras entregas. Os campos legados de licença do cadastro de equipamentos permanecem fora da migração deste módulo.
