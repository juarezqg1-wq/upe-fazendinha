# UPE Fazendinha — Gestão Integrada (painel original V5.8.10, multiusuário Firebase)

Link público: **https://juarezqg1-wq.github.io/upe-fazendinha/**

Esta é a **versão original do painel (V5.8.10)** portada para sincronização
multiusuário no Firebase Realtime Database, **sem a opção "Salvar no Arquivo"**.
A versão anterior publicada aqui era uma reescrita simplificada; esta versão
traz de volta todo o painel original — mesmos 4 painéis, mesmas telas, mesmo
visual — com o salvamento em nuvem no lugar do arquivo HTML local.

## O que foi mantido do original

- 4 painéis: **Quadro Principal** (FR 01–FR 38 + QM + EXT 01–09), **Plano do Dia**
  (por data e turma A/B/C/D/Administrativo; setores Civil, Elétrica, Mecânica,
  Operação, Segurança), **Kanban de Produção** (semanal) e **Comunicações**
  (ciência/leitura).
- Arrastar post-its entre fornos, restrições/interdições de forno, prazo
  individual por post-it, vencimento com faixa de alerta, busca, KPIs, Modo TV.
- Dashboard / **Indicadores**, **Histórico / Lista**, **Dados & Auditoria**,
  **Configurações** (prazo padrão, tipos de forno, alerta de descarga,
  webhook do Power Automate, e-mail de fallback, tabela de áreas).
- **Restaurar Padrão** (protegido por senha), carry-forward de itens pendentes,
  exportação Excel real (.xlsx) via SheetJS (CDN) e CSV, e-mail do plano do dia
  via webhook do Power Automate e via Outlook (mailto).
- Cronograma de descarga de **dezembro/2026** (68 marcações, 38 fornos) e
  importação de novo cronograma por XLSX.
- A senha de autorização **não fica no código**: é definida no primeiro uso de
  uma ação protegida (mín. 4 caracteres) e guardada no Firebase só como hash
  PBKDF2 (200.000 iterações, SHA-256) em `meta/admin` — a mesma senha que a
  equipe já definiu continua valendo.

## O que foi removido

- **"💾 Salvar no Arquivo"** — removido por completo: sem botão, sem
  `saveHtmlFileOffline()`, sem prompts de "salvar uma cópia" ao fechar, sem
  backup automático em arquivo HTML.
- Backup automático em IndexedDB e snapshots locais — removidos; o Firebase é
  a fonte única de verdade e cada alteração já é persistida na hora.
- O painel não carrega mais dados embutidos no HTML (`embedded-board-data` era
  `{}` vazio no original) nem agenda download de HTML.

## Como o salvamento funciona agora

- Cada alteração (criar/editar/excluir post-it, mover entre fornos, restringir
  forno, mudar configuração compartilhada) é escrita no **Firebase Realtime
  Database** (projeto `upe-fazendinha`, plano Spark gratuito) e aparece para
  toda a equipe em **tempo real** (listeners `onValue`).
- **Concorrência otimista**: cada post-it tem um campo `version`; ao editar um
  registro que outra pessoa alterou no meio do caminho, o painel avisa antes
  de sobrescrever.
- **Exportar pacote JSON** (em Dados & Auditoria) continua disponível para
  cópia externa sob demanda; importar pacote mescla por ID, preferindo a
  versão com atualização mais recente.
- **Só neste navegador** (localStorage, nunca vai para o Firebase): URL do
  webhook do Power Automate, e-mail de fallback, envio automático, nome do
  operador e identificador do dispositivo.

## Nós do banco (regras em database.rules.json)

```
panel/notes            post-its do Quadro Principal (mapa id -> nota, com version)
panel/boards/production    itens do Kanban de Produção
panel/boards/communications itens de Comunicações (com ciência/leitura)
panel/restrictions     interdições { active: bool, reason, ... }
panel/furnaceTypes     sobrescritas de tipos de forno { type, updatedAt, updatedBy }
panel/discharge        cronograma de descarga { months: { "2026-12": { plannedByDate } } }
panel/settings         { deadlineDays (1–365), dischargeAlert, areas, defaultShift }
panel/emailConfig      { to, cc } (destinatários do plano do dia)
panel/audit            trilha de auditoria (últimos 200 ouvidos; 2.500 no original)
meta/admin             hash PBKDF2 da senha da equipe
```

Regras: negação total por padrão, `auth != null` em todos os nós, validação
de texto (1–2000 caracteres), `version >= 1`, prazo 1–365, tipo de forno
1–120 caracteres. **As regras ainda precisam ser publicadas no Console do
Firebase** (Realtime Database → Regras) — esta versão foi publicada sem
alterar as regras que já estavam lá; publique `database.rules.json` antes de
usar os novos nós `panel/*` (as regras antigas de `notes/restrictions/meta/
admin/audit/discharge/acks` foram mantidas).

## Arquivos

| Arquivo | Papel |
|---|---|
| `index.html` | Estrutura do painel (corpo original V5.8.10) |
| `style.css` | CSS original |
| `app.js` | JS original (5.960 linhas), com persistência trocada para Firebase |
| `firebase-bridge.js` | Módulo ES: SDK v10.14.1, Auth anônimo, hash PBKDF2, seed de descarga, listeners |
| `logic.js` | Lógica pura (prazo/vencimento, validação, sanitização) — testada |
| `firebase-config.js` | Config real do projeto upe-fazendinha (identificadores públicos do app web) |
| `database.rules.json` | Regras do Realtime Database (publicar no Console) |
| `furnace-types.json` | Rótulos padrão dos 38 fornos |
| `discharge-seed.json` | Cronograma dez/2026 (68 marcações) |
| `manifest.json`, `icon.svg`, `sw.js` | PWA (service worker v3, network-first no app shell) |
| `tests/test_logic.mjs` | Testes da lógica pura |

## Publicar novamente (GitHub Pages)

```bash
git add -A && git commit -m "..." && git push origin main
# O GitHub Pages publica automaticamente a branch main (raiz).
```

## Testes

```bash
node tests/test_logic.mjs        # 28 testes da lógica pura
for f in app.js logic.js firebase-bridge.js firebase-config.js sw.js; do node --check $f; done
```
