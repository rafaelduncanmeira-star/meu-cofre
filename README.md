# 🔐 Meu Cofre — Guardador de Senhas

Um cofre de senhas pessoal, **criptografado no seu próprio aparelho**. Funciona
offline, instala na tela inicial do celular (é um PWA) e não depende de nenhum
servidor para funcionar.

> **Aviso importante:** a sua **senha-mestra não pode ser recuperada**. Ela é a
> única chave que abre o cofre. Se você esquecê-la, as senhas guardadas são
> perdidas para sempre — nem eu, nem ninguém, consegue recuperá-las. Anote-a num
> lugar seguro e **faça backup** (Configurações → Exportar).

---

## O que ele faz (Fase 1 — pronta ✅)

- Criar cofre com senha-mestra e medidor de força.
- Guardar, editar, buscar e excluir senhas (nome, usuário, senha, site, notas).
- **Gerador de senhas fortes** com tamanho e tipos ajustáveis.
- Copiar senha com **limpeza automática** da área de transferência em 25s.
- **Bloqueio automático** por inatividade e ao sair do app.
- Backup: exportar/importar uma cópia (que continua criptografada).
- Instalável na tela inicial (iPhone e Android) e funciona **offline**.

## Sincronização entre aparelhos (Fase 2 — pronta ✅)

As mesmas senhas no celular e no computador, com **criptografia ponta-a-ponta**:
o servidor (Supabase) guarda apenas texto cifrado — nunca as senhas em si.

- **Ativar (primeiro aparelho):** Configurações → Sincronização → *Ativar
  sincronização* → escolha um e-mail e confirme sua senha-mestra.
- **Outro aparelho:** na tela inicial, toque em *Já tenho um cofre em outro
  aparelho* e entre com o **mesmo e-mail e a mesma senha-mestra**. As senhas
  aparecem.
- Sincroniza sozinho ao abrir o cofre e após cada alteração; dá para forçar em
  *Sincronizar agora*.

> Sua senha-mestra gera duas chaves separadas: uma de **login** (que o servidor
> recebe) e uma de **criptografia** (que nunca sai do aparelho). Você usa uma
> senha só, e nem o servidor nem ninguém com acesso ao banco consegue ler as
> suas senhas.

## Próxima fase

- **Fase 3 — Publicar** numa URL com HTTPS para instalar no celular (veja
  “Colocar no seu celular”, abaixo).

---

## Como funciona a segurança

- A senha-mestra **nunca** é salva. Dela é derivada uma chave AES-256 usando
  **PBKDF2-SHA256 com 600.000 iterações** (recomendação OWASP).
- O cofre inteiro é cifrado com **AES-GCM** (criptografia autenticada: senha
  errada = falha na abertura, não devolve lixo).
- No disco (`localStorage`) só ficam: `salt`, `iv` e o **texto cifrado**. Nada
  reversível sem a senha-mestra.
- Tudo acontece no navegador; nenhuma senha sai do aparelho nesta fase.

Arquivos principais:

| Arquivo | Função |
|---|---|
| `index.html` | Estrutura das telas |
| `styles.css` | Visual (tema escuro, mobile-first) |
| `app.js` | Lógica do app |
| `crypto.js` | Criptografia (PBKDF2 + AES-GCM + chave de login) |
| `storage.js` | Salvar/carregar o cofre cifrado |
| `sync.js` | Sincronização ponta-a-ponta com o Supabase |
| `generator.js` | Gerador de senhas |
| `service-worker.js` + `manifest.webmanifest` | Suporte a PWA / offline |

---

## Rodar no seu Mac (para testar)

Um app com criptografia precisa de um servidor local (não abra o `index.html`
direto pelo Finder — o navegador bloqueia). Duas opções:

**Opção fácil:** dê dois cliques em **`abrir-cofre.command`**. Ele sobe um
servidor e abre o app no navegador.

**Opção manual (Terminal):**
```bash
cd "/Users/rafaelduncan/Documents/Apps/Guardador de senhas"
python3 -m http.server 8000
```
Depois abra <http://localhost:8000> no navegador.

## Colocar no seu celular (rápido, sem conta)

1. Acesse <https://app.netlify.com/drop> no computador.
2. Arraste a pasta **"Guardador de senhas"** para a página.
3. Em segundos você recebe um endereço `https://…netlify.app`.
4. Abra esse endereço **no iPhone** (Safari) → botão Compartilhar →
   **"Adicionar à Tela de Início"**. Pronto, vira um app com ícone.

> Com a sincronização ativada (seção acima), as senhas aparecem iguais no
> celular e no computador. Sem ativá-la, cada aparelho fica com seu próprio
> cofre local.
