# Cofre de Senhas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar um cofre interno integrado a Clientes, Equipamentos, Tickets e às permissões do APTicket.

**Architecture:** A API NestJS autentica, confirma a senha atual e cifra cada campo protegido. O PostgreSQL restringe vínculos e grava alteração e auditoria atomicamente. A interface reutiliza a navegação, a tabela configurável e os formulários internos.

**Tech Stack:** TypeScript, NestJS, Supabase/PostgreSQL, Redis, React, TanStack Router e componentes do APTicket.

**Spec:** [Cofre de Senhas](../specs/2026-12-07-cofre-de-senhas-design.md)

## Global Constraints

- `cofre_senhas` oferece `view`, `create`, `edit`, `reveal`, `delete` e `audit`. Admin de sistema recebe todas as ações. Os papéis padrão começam sem acesso.
- Toda rota exige sessão interna. Escopo derivado da sessão e das permissões `clientes:view`, `equipamentos:view` e `tickets:view` conforme o vínculo.
- AES-256-GCM com IV de 12 bytes, tag de 16 bytes e AAD por tenant, cliente, registro e campo. A API usa `VAULT_ACTIVE_KEY_ID` e `VAULT_KEYS_JSON`.
- Respostas com `Cache-Control: private, no-store`. Segredos em memória local por até 30 segundos na revelação, sem cache persistente.
- Credenciais vencidas continuam disponíveis. Alerta a partir de 30 dias. A paginação aparece no topo.

## Review Focus

- Equipamento de outro cliente ou tenant resulta em rejeição, inclusive em alterações concorrentes de titularidade.
- Alteração de registro após leitura do envelope resulta em conflito sem entrega de conteúdo.
- Falha da auditoria impede a mutação ou a liberação de um segredo.
- Campo protegido em branco preserva o valor, enquanto remoção explícita do último segredo ou nota é rejeitada.
- Navegar entre tickets, credenciais ou sessões descarta segredos revelados e respostas pendentes.

### 1. Banco, autorização e auditoria

Arquivos em `supabase/migrations`, `supabase/rollbacks`, `supabase/tests` e `packages/shared-types/src/database.ts`.

- [x] Escrever teste pgTAP de permissões, FK composta, escopo, conflito, auditoria atômica e ACL. Verificar falha antes da migração.
- [x] Criar `apticket.vault_entries` e `apticket.vault_audit` com acesso exclusivo pelo servidor, checks e chaves compostas.
- [x] Criar `vault_apply(_tenant_id uuid, _actor_id uuid, _action text, _entry_id uuid, _expected_version integer, _payload jsonb, _ticket_id uuid, _session_version integer)`. Operações `create|edit|detach|transfer|delete|reveal|copy|rotate` validam escopo e versão dentro da transação.
- [x] Atualizar catálogo e seed. Manter rollback sem perda de dados e tipos Supabase tipados. Executar verificações SQL em PostgreSQL local.

### 2. API, cifra e recuperação

Arquivos em `apps/api/src/vault`, registro em `apps/api/src/app.module.ts` e runbook em `docs/security`.

- [x] Testar round-trip, IV, integridade, AAD, chave antiga e chave indisponível. Verificar falha antes de implementar.
- [x] Implementar `VaultCryptography.encrypt(value, context)` e `decrypt(envelope, context)`. Adicionar confirmação via bcrypt e limite Redis de 8 tentativas/15 minutos.
- [x] Expor `/vault/entries`, `/vault/entries/:id`, `/vault/entries/:id/{reveal,copy,detach,transfer}`, `/vault/options` e `/vault/audit`. Usar esquemas Zod, filtro do tenant, projeções explícitas, erros sem valores e auditoria de negativas.
- [x] Testar autorização parcial, ticket/cliente inválidos, falha de auditoria, conflitos e cabeçalhos. Implementar operação de recifragem em lote e orientar rollout, backup, recuperação e retirada de chaves.

### 3. Interface do cofre e pontos de entrada

Arquivos em `apps/web/src/components/vault`, `apps/web/src/routes/_authenticated/password-vault.tsx`, catálogos e telas de Clientes, Equipamentos e Tickets.

- [x] Testar gerador, parâmetros de contexto e regras de rascunho antes de implementar.
- [x] Criar listagem remota, filtros, indicadores, edição, transferência, desvínculo, auditoria e revelação/cópia independentes. Usar `VaultPanel` para a área central e as abas.
- [x] Registrar navegação e permissões, integrar link de ticket e tratar erros de vínculo nos cadastros existentes. Usar IDs dos registros persistidos.
- [x] Verificar tipos, testes, lint, builds, fluxo com teclado e comportamento responsivo.

## Verificação do ambiente

62 verificações locais de SQL passaram com PostgreSQL descartável, incluindo migração, reaplicação e proteção do rollback. A suíte completa do Supabase em Docker fica para execução em ambiente com Docker. O ESLint do web usou `endOfLine: auto` para acomodar os finais de linha do checkout no Windows.
