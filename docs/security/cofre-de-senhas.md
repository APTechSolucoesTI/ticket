# Operação do Cofre de Senhas

## Implantação

1. Valide a migração `20261207120000_password_vault.sql` e os testes do cofre em um banco de homologação. A migração cria as tabelas e o catálogo de permissões. Verifique com um Admin e com um usuário interno sem concessão, usando dados sintéticos.
2. Gere uma chave aleatória de 32 bytes para este ambiente em um gerenciador de segredos. Configure `VAULT_ACTIVE_KEY_ID` e `VAULT_KEYS_JSON` somente na API. Use um identificador de até 48 caracteres com letras, números, hífen ou sublinhado. O JSON mapeia cada identificador para os 64 dígitos hexadecimais da chave. Por exemplo, `VAULT_ACTIVE_KEY_ID=chave-2026-12` e `VAULT_KEYS_JSON={"chave-2026-12":"<64 dígitos hexadecimais>"}` representam o formato. Guarde uma cópia protegida da chave antes de habilitar o uso.
3. Confirme o acesso público exclusivamente pelo domínio HTTPS do APTicket. O proxy do web encaminha `/backend/vault` pela rede interna. Restrinja a porta da API à rede interna e confirme que regras de borda da API se limitam às integrações necessárias. Respeite `Cache-Control: private, no-store` e mantenha desabilitada a captura de corpos HTTP de requisição ou resposta em proxy, logs, rastreamento e monitoramento.
4. Aplique as migrações pendentes do cofre antes de atualizar a API e o web. A migração `20261208120000_vault_endpoints_and_view.sql` copia endereço e porta legados para o primeiro endpoint e preserva as colunas antigas. Coordene a atualização da API com a do web, pois o novo fluxo de leitura usa uma sessão de visualização. Verifique a busca, a confirmação de senha, a revelação e a cópia com uma credencial sintética. Confirme `private, no-store`, os eventos de auditoria e o escopo de cliente a partir de um ticket.

A API continua servindo os demais módulos com a configuração do cofre ausente. As operações que exigem cifra ou decifra do cofre retornam indisponibilidade até que haja uma chave ativa válida. A confirmação usa a senha da conta interna do APTicket. O Redis limita a oito as tentativas pendentes ou malsucedidas por usuário em uma janela de 15 minutos e libera a tentativa assim que a senha é verificada. Contas sem senha cadastrada usam o fluxo de redefinição existente.

A confirmação ao abrir uma credencial autoriza aquela visualização por até cinco minutos. A autorização fica em memória no navegador e é vinculada no Redis à sessão autenticada, à credencial, à sua versão e ao ticket, quando informado. A API verifica as permissões antes de revelar ou copiar cada campo. A visualização começa com os campos ocultos e volta a ocultá-los após 30 segundos ou quando a janela perde o foco.

A migração `20261228160000_vault_equipment_links.sql` preserva o equipamento existente como principal e cria os vínculos pesquisáveis. Aplique-a antes de publicar a API e o web. Os equipamentos de uma credencial devem pertencer ao mesmo cliente. A remoção do principal pelo comando de desvincular promove o próximo equipamento indicado na confirmação, se houver.

Aplique `20261228170000_vault_credential_types.sql` depois da migração de vínculos. Aplique `20261228180000_vault_equipment_credential_types.sql` antes de atualizar a API e o web para o catálogo com access points, impressoras e switches gerenciados. As credenciais gerais aparecem como **Acessos**. Tipos descontinuados permanecem disponíveis nos detalhes e na edição dos registros que já os usam. Em caso de reversão da aplicação, preserve o schema e use uma versão que conheça os campos protegidos adicionais para continuar consultando essas credenciais. Os rollbacks bloqueiam a remoção de recursos em uso.

## Organização de credenciais

| Situação | Como cadastrar |
|---|---|
| Modem ou roteador | Use **Administração de Modens ou Roteadores** para a conta do painel e **Conexão PPPOe** para cadastrar o acesso por operadora ou link. |
| Wi-Fi | Use **Administração de Mesh / Wifi** e cadastre uma credencial por SSID, com finalidade **Corporativa**, **Visitantes** ou **IoT**. Use **Administração de Acess Point** para a conta do painel do equipamento. |
| VPN | Use **VPN por Usuário** para cada conta individual. Para uma nova chave compartilhada ou um certificado, use **Tipo Personalizado** e adicione os campos protegidos necessários. |
| Rede | Use **Administração de Rede**, **Administração de Switch Gerenciados**, **Administração de Impressoras** ou **Monitoramento de Rede**, conforme o equipamento e a finalidade. |
| Outros usos | Use **Acessos** para o cadastro livre ou **Tipo Personalizado** para nomear um tipo próprio e adicionar seus campos. |

Use o campo **Equipamentos** para adicionar os vínculos e a estrela para definir o principal.

Cada credencial aceita até 16 campos protegidos adicionais, com rótulo, formato de uma ou várias linhas e expiração própria. Campos de várias linhas aceitam certificado e chave em texto PEM ou Base64. Guarde senhas, tokens, logins e chaves nos campos protegidos. Título, finalidade, SSID, operadora, perfil e protocolo são metadados pesquisáveis.

A coluna **Próxima expiração** considera a data mais próxima entre o registro e seus campos protegidos preenchidos. O filtro de vencimento usa o mesmo critério. A auditoria identifica os campos adicionais cadastrados, substituídos, removidos, revelados ou solicitados para cópia. A data de atualização do valor registra o cadastro inicial e cada substituição. A recifragem administrativa e a transferência de cliente preservam essa data.

No Docker, também é possível montar um volume privado apenas na API, em `/run/apticket-vault`. O processo lê o arquivo opcional `/run/apticket-vault/config.env` na inicialização. Use as mesmas variáveis dentro desse arquivo, em um volume persistente protegido, com permissões de leitura restritas ao processo da API. Variáveis já injetadas no ambiente têm precedência. Preserve a cópia protegida do arquivo em armazenamento independente.

## Backup e recuperação

- Faça backup do banco, incluindo `apticket.vault_entries`, `apticket.vault_entry_equipments` e `apticket.vault_audit`, de acordo com a retenção vigente. A criptografia da infraestrutura protege o backup completo, que inclui outros dados além dos envelopes do cofre.
- Preserve o mapa de identificadores e as chaves em armazenamento secreto independente do backup do banco, com controle de acesso e registro de uso. Restaure as mesmas chaves e seus identificadores para o ponto de recuperação escolhido.
- Teste a restauração de dados e chaves em ambiente isolado autorizado. Execute a verificação abaixo e use uma credencial sintética para confirmar o fluxo de acesso. A perda de uma chave sem cópia impede recuperar os envelopes dependentes dela.
- Em caso de regressão, reverta a versão da aplicação e preserve o schema, a auditoria e as chaves. O rollback destrutivo em `supabase/rollbacks` é apropriado apenas para instalação sem registros ou eventos e bloqueia a execução com qualquer um deles presente.

## Rotação de chaves

1. Distribua a chave nova no objeto `VAULT_KEYS_JSON` de todas as réplicas da API, preservando as chaves anteriores e o identificador ativo atual. Confirme que todas as réplicas carregaram a nova configuração.
2. Altere `VAULT_ACTIVE_KEY_ID` para o novo identificador. Aguarde todas as réplicas passarem a cifrar com a chave nova antes de iniciar a recifragem.
3. Execute os comandos abaixo em uma instância administrativa da API com a mesma configuração secreta usada no ambiente. O comando `--check` percorre os envelopes, verifica a integridade e conta campos por identificador de chave. O comando `--apply` recifra os campos antigos em lotes, valida a versão de cada registro e grava o evento de rotação. A saída se limita a indicadores operacionais.

   ```sh
   node --env-file-if-exists=/run/apticket-vault/config.env dist/vault/vault-key-rotation.js --check
   node --env-file-if-exists=/run/apticket-vault/config.env dist/vault/vault-key-rotation.js --apply
   node --env-file-if-exists=/run/apticket-vault/config.env dist/vault/vault-key-rotation.js --check
   ```

4. Se houver conflitos, repita a recifragem para os registros remanescentes. Em falha de integridade ou configuração, preserve as chaves e investigue com o ambiente isolado. Reiniciar o comando é seguro após corrigir a causa.
5. Retire uma chave anterior da configuração ativa apenas quando a última verificação mostrar zero campos dependentes dela. Mantenha a cópia protegida durante toda a retenção dos backups que ainda a usam.
