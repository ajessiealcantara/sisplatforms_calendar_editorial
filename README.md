# Calendário editorial · SiS

Gerenciador do calendário de posts do LinkedIn institucional do SiS:

- calendário mensal (segunda: artigo · terça a quinta: posts · sexta: livre), lista por semana e painel de aprovações;
- categorias editáveis (começa com Posts, Artigos de Blog e Porta-voz) para separar e filtrar o calendário;
- prévia no estilo LinkedIn, com copy, imagem única, carrossel de imagens, vídeo ou PDF;
- dois perfis de acesso: **Conteúdo** (cria, edita, anexa mídias, envia para aprovação) e **Liderança** (vê tudo, aprova ou pede ajustes com comentário);
- comentários e histórico de alterações em cada post.

Na primeira vez em que alguém entra, o sistema carrega os 22 posts de dezembro de 2026 e janeiro de 2027, todos na categoria Posts.

## Estrutura

```
public/index.html                  interface (HTML, CSS e JS, sem etapa de build)
netlify/functions/api/api.mjs      API: login, posts, aprovações e mídias
netlify/functions/api/seed.mjs     posts iniciais
netlify.toml                       configuração da Netlify
package.json                       dependência: @netlify/blobs
```

Os posts e as mídias ficam no **Netlify Blobs** do próprio site (stores `calendario-posts` e `calendario-midia`). Não há banco de dados nem serviço externo.

## Publicar na Netlify

> Este projeto tem uma função de servidor. Por isso, ele **não funciona** se você arrastar a pasta para o Netlify Drop. Publique pelo GitHub (opção A) ou pela Netlify CLI (opção B).

### Opção A — pelo GitHub (recomendada)

1. Crie um repositório no GitHub e envie o conteúdo desta pasta.
2. Na Netlify: **Add new project → Import an existing project →** escolha o repositório. Os campos de build já vêm do `netlify.toml`, não precisa mudar nada.
3. Antes do primeiro acesso, vá em **Project configuration → Environment variables** e crie:
   - `EDITOR_PASSWORD`: senha da equipe de conteúdo;
   - `APPROVER_PASSWORD`: senha da liderança;
   - `AUTH_SECRET` (opcional, recomendado): um texto longo e aleatório usado para assinar as sessões.
4. Faça um novo deploy (**Deploys → Trigger deploy**), porque a Netlify só aplica as variáveis no deploy seguinte.

### Opção B — pela Netlify CLI

```bash
npm install -g netlify-cli
cd sis-calendario-editorial
npm install
netlify login
netlify init                      # cria o site e liga esta pasta a ele
netlify env:set EDITOR_PASSWORD  "senha-da-equipe"
netlify env:set APPROVER_PASSWORD "senha-da-lideranca"
netlify env:set AUTH_SECRET       "um-texto-longo-e-aleatorio"
netlify deploy --build --prod
```

Para testar no seu computador antes de publicar, rode `netlify dev` e abra o endereço que aparece no terminal.

## Uso

- **Categorias:** use a barra de categorias, acima dos filtros, para ver uma categoria por vez. Em "Gerenciar categorias" (perfil Conteúdo) você cria, renomeia e muda a cor de cada categoria e define:
  - **Autor na prévia:** o nome que aparece no topo da prévia (por exemplo, "SiS" ou o nome da porta-voz);
  - **Tipo de prévia:** "Post do LinkedIn" ou "Artigo" (com capa, título e texto corrido).

  Uma categoria só pode ser excluída quando não tem posts. A segunda-feira do calendário sugere a primeira categoria com prévia de artigo (Artigos de Blog).

- **Entrar:** cada pessoa digita o próprio nome (aparece nos comentários) e a senha do seu perfil. A sessão dura 30 dias.
- **Mídias:** abra o post e use "Adicionar imagens, vídeo ou PDF". Para carrossel, envie as imagens na ordem dos cards; dá para reordenar com as setas. Formatos aceitos: JPG, PNG, WEBP, GIF, MP4, MOV, WEBM e PDF, até 500 MB por arquivo. Imagens acima de 3,8 MB são reduzidas automaticamente para no máximo 2400 px. Vídeos sobem em partes de 4 MB, com barra de progresso.
- **Vídeo:** prefira MP4 (H.264). É o formato que todos os navegadores reproduzem e o que o LinkedIn recomenda.
- **Sem arte anexada:** a prévia mostra o texto dos cards (campo "Copy do criativo", separado por "CARD 1", "CARD 2"…).
- **Aprovação:** a liderança aprova ou pede ajustes (o pedido de ajustes exige um comentário). Se o conteúdo ou as mídias de um post aprovado mudarem, ele volta para "Aguardando aprovação". Mudar só a data mantém a aprovação.
- **Reagendar:** no calendário, a equipe de conteúdo pode arrastar um post para outro dia.
- **Status:** Rascunho → Aguardando aprovação → Ajustes solicitados / Aprovado → Publicado.

## Buscadores

O site não aparece no Google. Todas as respostas levam o cabeçalho `X-Robots-Tag: noindex, nofollow`, e a página tem a meta tag equivalente. Os posts e as mídias só são entregues para quem entrou com senha. Não crie um `robots.txt` bloqueando o site: o bloqueio impede o Google de ler o `noindex`.

## Trocar senhas

Altere `EDITOR_PASSWORD` ou `APPROVER_PASSWORD` nas variáveis de ambiente e faça um novo deploy. Se `AUTH_SECRET` não estiver definido, trocar uma senha também encerra as sessões abertas. Se estiver definido, troque também o `AUTH_SECRET` para encerrar as sessões.
