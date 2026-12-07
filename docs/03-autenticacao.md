# 3. Autenticação e acesso

## Princípios

- Login com **CPF + senha**. Não exige e-mail corporativo.
- O CPF **não é senha** e os 4 últimos dígitos **não liberam nada**: o primeiro acesso exige um **código de uso único entregue pelo RH**, além de CPF e matrícula.
- Mensagens de erro **genéricas** ("CPF ou senha incorretos.") — não revelam se o CPF existe.
- Tempo mínimo de resposta em falhas (~400 ms) para reduzir enumeração por tempo.
- Sessão curta (token de 30 min renovado em uso), encerramento por **15 min de inatividade** e sessão restrita à aba, a menos que o colaborador marque "manter conectado".

## Primeiro acesso

```
Colaborador                         Edge "acesso"                          Banco
 │ CPF + matrícula + código ───────▶ HMAC(CPF) → acesso_localizar()
 │                                   acesso_conferir_matricula()
 │                                   codigo_conferir() (consome tentativa; máx. 5)
 │                                   token_emitir() (15 min, uso único) ──▶ codigos_verificacao
 │ ◀────────── token + primeiro nome
 │ nova senha + token ─────────────▶ validarSenha() → auth.admin.createUser(e-mail sintético)
 │                                   insert usuarios (rollback: deleteUser se falhar)
 │                                   signInWithPassword → sessão
 │ ◀────────── sessão (setSession no app)
```

Elegibilidade: vínculo ativo, de férias ou afastado; desligado só até `acesso_desligados_dias` (90) após o desligamento.

### Código de ativação (RH)
- Emitido em **Colaboradores** (individual ou em lote, até 200) ou na ficha do colaborador.
- Formato `XXXX-XXXX` com alfabeto sem caracteres ambíguos (sem 0/O, 1/I/L), ~39 bits, **uso único**, expira em 72 h (configurável), **máximo de 5 tentativas**.
- O banco guarda apenas o **HMAC** do código. Ele aparece na tela **uma única vez** (há folha de impressão com um recorte por colaborador). Emitir um novo invalida o anterior.
- Também serve para **redefinir senha** quando o colaborador já tem conta.

### Política de senha
Mínimo 6 caracteres (um PIN numérico de 6+ dígitos é aceito, pensando no público operacional), máximo 72. Recusa repetições (`111111`), sequências (`123456`, `abcdef`), senhas comuns e fragmentos do CPF/matrícula no cadastro inicial. Armazenamento: bcrypt pelo Supabase Auth.

## Login (`auth-login`)

1. Valida o formato do CPF e verifica bloqueios (por IP: 30 falhas/15 min; por CPF: 5 falhas/15 min, **bloqueio progressivo** 15 min → 30 → 60 … até 24 h).
2. Localiza o usuário pelo HMAC do CPF e faz `signInWithPassword` no servidor com o e-mail sintético.
3. Depois da senha correta, confere se o usuário está ativo e elegível (desligado fora do prazo, desativado pelo RH) — nesse caso encerra a sessão e responde 403.
4. Registra `login_sucesso`/`login_falha`/`login_bloqueado` em `historico_acessos` (sem CPF; IP e user-agent truncado).

## Recuperação de senha

| Caminho | Como funciona | Situação |
|---|---|---|
| **Código do RH** | Colaborador procura o RH, que emite um código de redefinição. Mesmo fluxo do primeiro acesso. | Implementado |
| **SMS** | Somente para celular **previamente validado** em "Meus dados". OTP de 6 dígitos, 10 min, 3 envios/hora. Resposta sempre genérica. | Implementado; **exige credenciais Twilio**. Sem elas o portal mostra "SMS indisponível" e orienta procurar o RH — não há simulação. |

Após redefinir, as demais sessões do usuário são revogadas.

## Encerramento e desativação

- **Sair**: encerra a sessão local. **Inatividade**: aviso na tela de login.
- **Desativação pelo RH** (`admin-acesso` → `definir-status`): bane o usuário no Auth (impede renovação do token) e marca `usuarios.ativo = false`, o que zera as permissões no RLS **na hora**. Não é possível desativar a si mesmo; desativar um RH/admin exige `usuarios.gerenciar`.

## Primeiro administrador

O RH precisa entrar para importar a planilha. Use `scripts/bootstrap_admin.py` (ver [08-implantacao.md](08-implantacao.md#6-primeiro-administrador)).
