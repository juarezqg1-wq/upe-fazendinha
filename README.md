# UPE Fazendinha — Gestão Integrada (GitHub Pages + Firebase, plano gratuito)

Painel da reunião de início de turno da UPE Fazendinha (ArcelorMittal),
reescrito para **várias pessoas usarem ao mesmo tempo, no Android e no
Windows, pelo navegador** — sem servidor Python, sem SQLite e sem salvar
os dados dentro do arquivo HTML.

> Versão Firebase, feita em 06/12/2026 a partir do protótipo
> multiusuário em `../upe-fazendinha-multiuser/` (Python + SQLite, 25/25
> testes) e da V5.8.11. Não é ainda o sistema definitivo da empresa:
> leia “O que falta” antes de usar na reunião.

## Como funciona

```
Android / Windows (navegador ou PWA, pelo link do GitHub Pages)
        │  HTTPS
        ▼
  GitHub Pages  ── serve só os arquivos estáticos (HTML/CSS/JS, ~30 KB)
        │
        ▼
  Firebase Realtime Database (plano Spark, gratuito)
        │  listeners em tempo real: o que um muda aparece na hora
        │  para todos os outros, sem recarregar a página
        ▼
  Firebase Auth anônimo + senha da equipe (hash PBKDF2 no banco)
```

| Antes (HTML V5.8.10 / V5.8.11) | Agora (esta versão) |
|---|---|
| Dados no `localStorage` de um computador e embutidos no HTML ao salvar | Dados no Firebase Realtime Database |
| Arquivo cresce a cada mudança e trava o navegador | `index.html` tem 9 KB e **não cresce** — os dados vão para o Firebase |
| Cada computador vê só os seus dados | Todos veem o mesmo quadro, em tempo real |
| Duas pessoas editando = uma sobrescreve a outra sem aviso | Concorrência otimista: edição com versão velha é recusada na transação e mostra o texto atual, sem perder nada |
| Senha escrita no código (V5.8.10) | Senha definida no primeiro uso, guardada só como hash PBKDF2 no banco |

## O que foi construído

```
upe-fazendinha-firebase/
├── index.html                  # 9 KB — a página; nenhum dado embutido nela
├── app.js                      # cliente: 4 painéis, Firebase, trava de senha, CSV, modo TV
├── logic.js                    # lógica pura (vencimento, dashboard, conflito, CSV) — testada
├── firebase-config.js          # ÚNICO arquivo a preencher (config do seu projeto Firebase)
├── firebase-config.example.js  # exemplo fictício de como fica a config
├── database.rules.json         # regras do Realtime Database — PUBLICAR no console
├── style.css                   # layout claro corporativo, laranja ArcelorMittal
├── manifest.json / sw.js / icon.svg   # PWA (instalável no Android/Windows, com HTTPS)
├── furnace-types.json          # tipos de forno FR 01–FR 38 (extraídos da V5.8.11)
├── discharge-seed.json         # cronograma de descarga dez/2026 (68 marcações, 38 fornos)
├── .nojekyll / .gitignore
├── tests/test_logic.mjs        # testes da lógica (sem Firebase)
└── README.md                   # este arquivo
```

### Funcionalidade preservada

- **4 painéis:** Quadro Principal (FR 01–FR 38 + QM + EXT 01–09), Plano do
  Dia (por data/turma; setores Civil, Elétrica, Mecânica, Operação,
  Segurança), Kanban de Produção (por data planejada), Comunicações (com
  confirmação de leitura).
- **Post-its:** texto, responsável, autor, turma, data, data prevista,
  prazo em dias (padrão 7), atualização/retorno, concluir.
- **Alertas:** vencidos (banner + célula pulsando em vermelho), descarga
  do dia (célula pulsando em verde — dez/2026 semeado na primeira
  abertura), forno livre, acesso proibido (com motivo e operador; liberar
  exige a senha).
- **Dashboard:** KPIs (ativos por painel, vencidos, fornos livres,
  descarga de hoje), busca, filtros, relógio ao vivo, modo TV.
- **Auditoria:** criação/edição/exclusão/restrição/liberação/troca de
  senha registradas com autor e horário, lidas do Firebase (últimas 100).
- **Exportação:** CSV gerado no navegador (botão “Excel (CSV)”) — o XLSX
  da V5.8.11 não foi reimplementado aqui (ver “O que falta”).
- **Senha de autorização:** definida no primeiro uso, hash PBKDF2 com
  salt (200.000 iterações, SHA-256) guardado em `meta/admin` no banco.
  **Nada da senha antiga da V5.8.10 está neste código.** A sessão
  destravada fica só em `sessionStorage` — fechar a aba trava de novo.

### Estrutura dos dados no Firebase

```
/notes/{id}            {board, slot, text, responsible, author, shift,
                        date, planned_for, deadline_days, completed,
                        follow_up, created_at, updated_at, version, deleted}
/restrictions/{slot}   {reason, operator, active, created_at, updated_at}
/acks/{noteId}/{user}  {at}
/audit/{pushId}        {at, user, action, note_id, detail}
/discharge/{data}/{forno}  true
/meta/admin            {passwordHash, createdAt, updatedAt}
/meta/seed             {dischargeSeeded, version, seededAt, months}
```

## Setup passo a passo (o que o Juarez ainda precisa fazer)

Nada aqui foi publicado. Nenhum projeto Firebase e nenhum repositório
GitHub foram criados — esses passos usam as contas dele e precisam da
aprovação dele para o nome/visibilidade do repositório.

### A. Criar o projeto Firebase (plano Spark, gratuito, sem cartão)

1. Abra <https://console.firebase.google.com> e clique em **Criar projeto**.
   Nome sugerido: `upe-fazendinha`. Desative o Google Analytics (não é
   necessário) e crie o projeto.
2. No menu **Build > Realtime Database**, clique em **Criar banco de
   dados**. Escolha a região mais próxima (ex.: `us-central1`) e inicie
   em **modo bloqueado** (locked mode).
3. No menu **Build > Authentication > Sign-in method**, ative
   **Anonymous** (Anônimo). Sem isso, o app não consegue entrar e as
   regras negam tudo — o painel mostra o erro na tela.
4. Em **Configurações do projeto > Seus apps**, clique no ícone **Web
   (`</>`)**, registre o app (nome sugerido: `upe-fazendinha-web`) e
   copie a configuração que aparece (`apiKey`, `authDomain`,
   `databaseURL`, `projectId`, `storageBucket`, `messagingSenderId`,
   `appId`).
5. Publique as regras do banco: em **Realtime Database > Regras**, apague
   o conteúdo, cole o arquivo `database.rules.json` desta pasta e clique
   em **Publicar**. Sem isso, o banco fica com as regras padrão e o app
   não lê nem escreve nada.
6. **Segurança da chave:** a `apiKey` da configuração web não é uma
   senha, mas restrinja-a: no Google Cloud Console > APIs e serviços >
   Credenciais, edite a chave do navegador e limite os referenciadores
   HTTP ao seu domínio do GitHub Pages (ex.:
   `https://juarezqg1-wq.github.io/*`). Isso impede que outro site use a
   sua chave.

### B. Preencher a configuração e subir para o GitHub

1. Copie `firebase-config.example.js` para `firebase-config.js` (o
   arquivo já existe nesta pasta com os valores de exemplo) e substitua
   cada `COLE_AQUI_...` pelo valor copiado no passo A.4. Não coloque
   nenhuma senha neste arquivo.
2. Crie o repositório no GitHub (nome sugerido: `upe-fazendinha`).
   **Recomendado: privado**, se a conta permitir — o código não contém
   senha, mas o painel é interno da empresa. Se for público, qualquer
   pessoa com o link do Pages pode abrir a tela de senha (e só entra
   quem souber a senha da equipe).
3. Suba esta pasta inteira para o repositório (o `firebase-config.js`
   preenchido precisa ir junto, senão o Pages não conecta).
4. No GitHub, vá em **Settings > Pages > Build and deployment > Deploy
   from a branch**, escolha a branch `main` e a pasta `/ (root)`, e
   salve. O link fica em `https://<seu-usuario>.github.io/upe-fazendinha/`
   (ex.: `https://juarezqg1-wq.github.io/upe-fazendinha/`).
5. Aguarde 1–2 minutos e abra o link. Se aparecer a tela **“Configurar
   o Firebase”**, a configuração ainda está com os valores de exemplo —
   volte ao passo B.1.

### C. Primeira abertura (definir a senha da equipe)

1. Na primeira abertura, o painel pede para **definir a senha da equipe**
   (ao menos 4 caracteres). Escolha uma senha só da equipe e guarde-a
   fora do código.
2. Depois disso, cada abertura pede a senha. Fechar a aba trava de novo.
3. Para trocar, use o botão **Senha** no topo e preencha a senha atual
   e a nova. A troca fica registrada na auditoria.
4. Se a senha for esquecida: apague o nó `meta/admin` no console do
   Firebase (Realtime Database > Dados) e, na próxima abertura, defina
   uma senha nova. Não há recuperação por e-mail — a senha é só da equipe.

### D. Testar com dois dispositivos

1. Abra o link no celular e no PC, com a mesma senha da equipe.
2. No PC, crie um post-it no FR 01. Ele deve aparecer no celular em
   poucos segundos, sem recarregar.
3. No celular, edite o mesmo post-it. No PC, sem recarregar, abra o
   mesmo post-it para editar e tente salvar com o texto antigo: o painel
   deve mostrar **“Outra pessoa alterou este post-it enquanto você
   editava”** e não sobrescrever o texto novo.
4. Teste excluir um post-it (pede a senha) e confirmar a leitura de um
   comunicado. Confira a auditoria no botão **Auditoria**.

## Limites do plano gratuito (Spark) — verificado em 06/12/2026

| Recurso | Limite gratuito | O que acontece se passar |
|---|---|---|
| Realtime Database — armazenado | 1 GB | Escritas passam a falhar |
| Realtime Database — download | 10 GB/mês | Leituras passam a falhar até o próximo mês |
| Realtime Database — conexões simultâneas | 100 | O 101º usuário não conecta |
| Firestore (não usado aqui) | 50 mil leituras/dia, 20 mil escritas/dia, 1 GiB | — |
| Firebase Hosting (não usado aqui) | 10 GB armazenados, 360 MB/dia de transferência | — |

Para uma equipe de turno com post-its de texto, esses limites são
folgados: 1 GB cabem anos de post-its, e 100 pessoas ao mesmo tempo é
muito acima de uma reunião de turno. O risco real do gratuito é o
download: se o painel ficar aberto em muitas TVs o dia todo, cada
atualização conta — ainda assim, texto é leve e 10 GB/mês é bastante.

## Backup / exportação

- **Exportar:** botão **Excel (CSV)** no topo baixa todos os post-its
  ativos em CSV. Faça isso ao fim da semana e guarde o arquivo.
- **Backup do banco:** no console do Firebase, Realtime Database >
  Dados > ⋮ > **Exportar JSON**. Guarde uma cópia por mês. Não há
  backup automático no plano Spark.
- **Restaurar:** no mesmo menu, **Importar JSON** com o arquivo
  exportado. Cuidado: importar sobrescreve os dados atuais.

## Segurança — leia com atenção

- **O link público sozinho não é segurança.** Qualquer pessoa com o
  link abre a tela de senha, mas só entra quem souber a senha da equipe.
  Não compartilhe o link fora da equipe e não coloque dados pessoais
  sensíveis no painel.
- **As regras (`database.rules.json`) negam tudo por padrão** e só
  permitem leitura/escrita para usuários autenticados (Auth anônimo) nos
  caminhos do app, com validação mínima dos post-its. Publique-as — sem
  elas, o banco não funciona; com as regras padrão do Firebase, também não.
- **Limite honesto:** o Auth anônimo não identifica a equipe. Uma
  pessoa com o link e a configuração pode obter uma sessão anônima e
  chamar o banco diretamente, contornando a trava de senha do app. A
  senha da equipe é uma trava do aplicativo, não uma credencial do
  Firebase. Para proteção real por usuário, ative Authentication >
  Email/senha, crie um login por pessoa e troque `auth != null` nas
  regras por uma checagem de e-mail/UID autorizado — ver “Para
  endurecer depois”.
- **Nunca coloque a senha da equipe no código, no GitHub ou no chat.**
  Ela vive só como hash em `meta/admin` no Firebase.

## O que foi testado (e o que NÃO foi)

Testado localmente, sem projeto Firebase real:

- `node tests/test_logic.mjs` — **lógica pura, sem Firebase**:
  vencimento, validação, conflito de versão (Alice/Bob), dashboard,
  seed de descarga (68 marcações, 38 fornos), CSV, chave de usuário e
  hash PBKDF2. Ver o resultado na entrega.
- `node --check` em `app.js`, `logic.js` e `firebase-config.js` —
  sintaxe OK.
- Servidor estático local (`python3 -m http.server`) + `curl`: a página
  carrega e, com a configuração ainda de exemplo, mostra a tela
  **“Configurar o Firebase”** sem tentar conectar a nada.

**NÃO testado ao vivo (não foi possível aqui, e não foi alegado):**

- Não há Firebase CLI nem emulador do Firebase instalado nesta VM, e
  nenhum projeto Firebase foi criado — então **nenhum teste com
  Realtime Database real passou**. A sincronização em tempo real, a
  transação de conflito, o Auth anônimo e as regras só serão provadas
  no passo D, depois do setup.
- Nenhum teste visual em celular real ou TV foi feito (não há navegador
  disponível nesta VM). A responsividade é a mesma do protótipo
  (media queries 900px/640px), verificada só por inspeção do CSS.
- Nenhum repositório GitHub foi criado e nada foi publicado no Pages.

## O que falta / limites conhecidos

- [ ] Setup do Firebase e do GitHub Pages (passos A–C acima) — **bloqueador para uso real**.
- [ ] Login por usuário (hoje é senha compartilhada da equipe + Auth anônimo; qualquer pessoa com o link e a senha entra).
- [ ] Exportação XLSX igual à original (hoje é CSV; o conteúdo é o mesmo).
- [ ] Importação do cronograma de descarga por arquivo XLSX (hoje só dez/2026 está semeado; janeiro precisa ser importado — pode ser feito colando os dados em `discharge-seed.json` ou escrevendo em `/discharge` no console).
- [ ] Transferência automática de pendências entre dias no Plano do Dia (hoje o filtro “Vencidos” mostra as pendências).
- [ ] Envio do Plano do Dia por e-mail / Power Automate (existia na V5.8.11; não reimplementado — precisa da URL do webhook da empresa).
- [ ] Backup automático do banco (hoje é manual, ver acima).

## Para endurecer depois (quando a equipe crescer)

1. Ative **Authentication > Email/senha** e crie um usuário por pessoa.
   No `app.js`, troque o `signInAnonymously` por `signInWithEmailAndPassword`
   e a trava de senha da equipe deixa de ser necessária para abrir o painel
   (a senha de autorização para excluir/liberar pode continuar).
2. Em `database.rules.json`, troque `auth != null` por
   `auth.token.email.matches(/@arcelormittal\\.com$/)` (ou a lista de
   UIDs autorizados) nos caminhos de escrita.
3. Se o volume crescer, migre de Realtime Database para Firestore
   (mesmo projeto Spark) — a estrutura de dados é a mesma, muda só o SDK.

## Decisão que ainda falta do Juarez

1. **Criar o projeto Firebase e o repositório GitHub** (passos A–B) — ou
   me autorizar com o nome/visibilidade do repositório para eu subir o
   código por ele. Sem isso, não há link para mandar para a equipe.
2. **Quem pode excluir/liberar:** manter a senha compartilhada da
   equipe, ou passar para login por pessoa (item 1 de “Para endurecer
   depois”)?
