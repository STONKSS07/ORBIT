<p align="center">
  <img src="./public/orbit-mark.svg" alt="Logótipo ORBIT" width="76" height="76" />
</p>

<h1 align="center">ORBIT</h1>

<p align="center">
  <strong>ORBIT é uma aplicação desktop moderna de produtividade pessoal e gestão de vida para Windows, construída com React, TypeScript e Tauri.</strong>
</p>

<p align="center">
  <a href="./README.md">Read in English</a> ·
  <a href="https://github.com/KelvinStonks/ORBIT/releases/latest">Transferir v1.0.0</a> ·
  <a href="./docs/INSTALLATION.md">Instalação</a> ·
  <a href="./docs/FEATURES.md">Funcionalidades</a> ·
  <a href="./docs/BACKUP-AND-RESTORE.md">Backup e Restauro</a> ·
  <a href="./docs/DEVELOPMENT.md">Desenvolvimento</a>
</p>

---

## 1. Identidade

- **Nome:** ORBIT — Centro de Comando Pessoal
- **Versão:** `v1.0.0` (Esquema de dados `v1`)
- **Criador:** `Feito por STONKSS07` (`KelvinStonks`)
- **Arquitetura:** Aplicação desktop Windows *local-first* construída com Tauri v2, React 18, TypeScript e Rust
- **Idiomas:** Português de Moçambique (`pt-MZ`) e Inglês (`en`)

## 2. Descrição do Projeto

O ORBIT reúne tarefas, tarefas recorrentes, projetos, notas em Markdown, objetivos mensuráveis, temporizador Pomodoro de Foco baseado em timestamps, análises baseadas em dados reais e perfis locais de inteligência num único centro de comando limpo e de elevado contraste.

Por defeito, todos os dados ficam guardados localmente no computador (`IndexedDB`, com fallback em `localStorage`), **sem conta obrigatória, sem sincronização na nuvem e sem rastreamento ou telemetria**. A aplicação nativa Windows utiliza Tauri v2 com barra superior integrada, controlos nativos da janela, arranque opcional com o Windows, notificações nativas do Windows 11 e fundo personalizado (wallpaper) sem perda de qualidade.

## 3. Capturas de Ecrã

Capturas obtidas num espaço de demonstração isolado com dados de exemplo (zero dados pessoais):

| Visão Geral — Modo Vidro (Escuro) | Tarefas — Lista e Fila |
| :---: | :---: |
| ![Visão Geral do ORBIT no modo Vidro](./docs/screenshots/overview-glass.png) | ![Tarefas do ORBIT no modo Vidro](./docs/screenshots/tasks-glass.png) |

| Objetivos — Tendências Direcionais | Foco — Temporizador Pomodoro |
| :---: | :---: |
| ![Objetivos do ORBIT no modo Vidro](./docs/screenshots/goals-glass.png) | ![Foco do ORBIT no modo Vidro](./docs/screenshots/focus-glass.png) |

| Configurações — Aparência, Wallpaper, Sobre e Integração Desktop |
| :---: |
| ![Configurações do ORBIT no modo Vidro](./docs/screenshots/settings-glass.png) |

## 4. Funcionalidades

- **Visão Geral e Mercados de Desempenho:** Saudação dinâmica, indicadores KPI em tempo real (vencidas hoje, concluídas hoje, pendentes, atrasadas, foco hoje, taxa de conclusão), fila de tarefas de hoje, ritmo semanal de 7 dias e Mercados de Desempenho (`7D` / `30D` / `90D` / `1A` / `1Y`) baseados exclusivamente em histórico real.
- **Tarefas e Tarefas Recorrentes:** Prioridades, estados, datas limite, associação a projetos, filtros, ordenação, pesquisa, vistas de lista e quadro Kanban (drag-and-drop e controlos acessíveis por teclado) e recorrência diária, dias úteis, semanal, mensal ou personalizada.
- **Projetos:** Estado, prazos, arquivo/eliminação, visualizador 3D GLB opcional (Three.js) e progresso real calculado a partir das tarefas (`concluídas ÷ total`).
- **Notas:** Editor Markdown em dois painéis com gravação automática, etiquetas, afixação (*pin*) e pesquisa de texto completo.
- **Objetivos:** Metas mensuráveis com unidade, valor atual/alvo, prazos, estado de ritmo, registo de progresso e mini-gráficos direcionais de tendência (azul = subida, vermelho = descida, neutro = sem variação).
- **Foco:** Temporizador Pomodoro preciso baseado em timestamps (`25 / 5 / 15` com pausa longa a cada 4 sessões), som opcional, tarefa associada e notificações nativas do Windows 11 (ou notificações do navegador no modo web).
- **Análises:** Gráficos de dados reais para tarefas, projetos, objetivos e sessões de foco, com estados vazios honestos — nada é simulado.
- **Inteligência:** Três perfis (`Essencial`, `Inteligente`, `Avançado`) com recomendações locais e alertas proativos. A infraestrutura opcional de gateway de IA para o modo Avançado utiliza cofre de credenciais do sistema (sem chaves incluídas nem obrigatórias).
- **Aparência e Liquid Glass:** Temas escuro e claro, 5 cores de acento (`Electric`, `Mint`, `Ion`, `Solar`, `Plasma`) e 4 modos de vidro: `Desligado`, `Equilibrado`, `Imersivo` e **`Vidro` (`Glass`)** com **zero blur**.
- **Wallpaper Personalizado:** Escolha qualquer imagem local (`PNG`, `JPG/JPEG`, `WebP`, `BMP`) preservando os bytes originais e a proporção (`cover` + ajuste de enquadramento), desativando automaticamente as luzes ambientais do modo Imersivo quando há wallpaper ativo.
- **Integração Nativa Windows:** Barra superior integrada com os temas e modos Glass do ORBIT, botões nativos Minimizar / Maximizar / Restaurar / Fechar, opção **Iniciar o ORBIT com o Windows** (desligada por defeito) e notificações nativas do Windows 11.
- **Backups:** Arquivos portáteis `.orbitbackup` (dados + modelos 3D GLB + bytes do wallpaper), exportação/importação JSON validada (substituir ou combinar) e snapshot automático de segurança antes de ações destrutivas.
- **Atalhos de Teclado:** `Ctrl+K` ou `/` paleta de comandos, `C` nova tarefa, `G` seguido de `O`/`T`/`P`/`N`/`G`/`F`/`I`/`S` para navegar, `Espaço` iniciar/pausar Foco, `Esc` fechar diálogos.

Consulte [docs/FEATURES.md](./docs/FEATURES.md) para mais detalhes.

## 5. Tecnologias Utilizadas

- **Shell Desktop:** Tauri v2 (`2.13.1`), Rust, `windows` (`0.62.2`), `keyring`, `reqwest`, `serde`, `thiserror`, `zeroize`
- **Frontend:** React 18, TypeScript 5, Vite 5, Three.js (`0.187.0`), `lucide-react`
- **Fontes Offline:** `@fontsource-variable/inter`, `@fontsource/jetbrains-mono`, `@fontsource/space-grotesk`
- **Armazenamento:** IndexedDB (`orbit` / `kv`, `orbit-assets`), fallback em `localStorage`
- **Gráficos:** SVG nativo sem dependências externas de gráficos
- **Testes:** Vitest (`2.1.9`), Playwright (`1.48.2`), `cargo test`

## 6. Requisitos do Windows

- **Sistema:** Windows 10 (64 bits) ou Windows 11 (64 bits)
- **Arquitetura:** `x64`
- **WebView2:** Microsoft Edge WebView2 Runtime (já presente no Windows 11; se faltar, o `ORBIT-Setup.exe` utiliza o bootstrapper oficial da Microsoft para o instalar automaticamente)
- **Sem ferramentas de desenvolvimento:** O utilizador final **não** precisa de Node.js, npm, Rust ou Vite.

## 7. Como Descarregar e Instalar

1. Aceda ao lançamento mais recente: [github.com/KelvinStonks/ORBIT/releases/latest](https://github.com/KelvinStonks/ORBIT/releases/latest)
2. Descarregue **`ORBIT-Setup.exe`** e **`SHA256SUMS.txt`**.
3. *(Recomendado)* Valide a integridade no PowerShell:
   ```powershell
   Get-FileHash .\ORBIT-Setup.exe -Algorithm SHA256
   ```
   Compare o resultado com `SHA256SUMS.txt`.
4. Execute `ORBIT-Setup.exe` (instala em `%LOCALAPPDATA%\ORBIT\` sem exigir privilégios de administrador).

> **Aviso sobre Assinatura Digital e Windows SmartScreen:** A versão `v1.0.0` ainda **não possui certificado comercial de assinatura digital**. O Windows SmartScreen pode apresentar um aviso de *"aplicação não reconhecida"*. Avance apenas se descarregou o `ORBIT-Setup.exe` diretamente da página oficial de Releases do GitHub e confirmou o SHA-256.

Guia completo: [docs/INSTALLATION.md](./docs/INSTALLATION.md).

## 8. Como Abrir e Começar

1. Abra o **ORBIT** através do Menu Iniciar ou do atalho do ambiente de trabalho.
2. Comece com um espaço vazio e crie a primeira tarefa (`C` ou **+ Nova tarefa**), ou carregue o **Espaço de exemplo** em Configurações → Dados para explorar todas as secções sem afetar o seu histórico.
3. Utilize **`Ctrl+K`** (ou `/`) a qualquer momento para pesquisar ou executar comandos.

## 9. Arrancar com o Windows

1. Abra **Configurações**.
2. Vá a **Sobre o ORBIT** → **Aplicação Windows**.
3. Ative ou desative **Iniciar o ORBIT com o Windows**.

Por defeito a opção está **desligada**. O registo é feito apenas para o utilizador atual do Windows (sem duplicados e sem necessidade de privilégios de administrador) e consulta o estado real do sistema.

## 10. Selecionar um Wallpaper

1. Abra **Configurações → Fundo da aplicação**.
2. Clique em **Escolher Wallpaper** e selecione uma imagem `PNG`, `JPG/JPEG`, `WebP` ou `BMP`.
3. O ORBIT valida o formato real do ficheiro (assinatura binária), preserva os bytes originais sem compressão nem desfoque e enquadra a imagem em `cover` (mantendo a proporção).
4. Pode ajustar a posição do enquadramento ou clicar em **Restaurar fundo padrão**.
5. No modo **Imersivo**, as luzes ambientais do fundo são automaticamente desativadas quando há um wallpaper personalizado ativo.

## 11. Modos Liquid Glass (incluindo Vidro / Glass)

Em **Configurações → Aparência → Modo vidro**, escolha entre:

- **Desligado (`Off`):** Superfícies sólidas sem transparência.
- **Equilibrado (`Balanced`):** Transparência subtil equilibrada.
- **Imersivo (`Immersive`):** Reflexos e luzes ambientais atrás da interface (desativadas automaticamente com wallpaper personalizado).
- **Vidro (`Glass`):** Superfícies cristalinas com transparência, highlights luminosos, reflexos especulares e **zero blur**, mantendo máxima fluidez e nitidez absoluta do wallpaper.

## 12. Backup e Restauro de Dados

- **Exportação / Importação JSON:** Gera `orbit-export-YYYY-MM-DD.json` e valida o esquema antes de importar (`Substituir` ou `Combinar`).
- **Arquivo portátil `.orbitbackup`:** Guarda dados, modelos 3D GLB e bytes do wallpaper personalizado num único ficheiro.
- **Snapshot automático de segurança:** Criado antes de substituições, combinações, reset ou carregamento de dados de exemplo.
- **Pasta de dados local (Windows):** `%LOCALAPPDATA%\com.orbit.app`

Consulte [docs/BACKUP-AND-RESTORE.md](./docs/BACKUP-AND-RESTORE.md).

## 13. Funcionalidades com Serviços Externos

Todas as funcionalidades principais funcionam totalmente offline, sem pedidos de rede por defeito.

A infraestrutura opcional de chaves de fornecedores de IA (para o perfil `Avançado`) utiliza o cofre nativo de credenciais do sistema operativo e proteção Windows Hello quando disponível. **Nenhuma chave de API está incluída nem é necessária.**

## 14. Estrutura Geral do Projeto

Consulte a secção [Project Structure](./README.md#14-project-structure) no `README.md` principal.

## 15. Executar em Desenvolvimento

Pré-requisitos: **Node.js 20+**, **npm 9+**, **Rust stable** (target MSVC no Windows) e **WebView2 Runtime**.

```bash
npm install
npm run dev          # Versão web em http://localhost:5173
npm run tauri:dev    # Aplicação nativa Windows em modo desenvolvimento
npm run build        # Build web de produção
npm run tauri:build  # Executável Windows e instalador NSIS
```

## 16. Executar Testes

```bash
npm run typecheck
npm run lint
npm test
cargo test --manifest-path src-tauri/Cargo.toml
npm run e2e
```

## 17. Limitações Conhecidas

- **Dados apenas num dispositivo:** Não existe sincronização na nuvem nem contas de utilizador; utilize `.orbitbackup` ou JSON para backups e transferências.
- **Instalador sem assinatura digital:** O Windows SmartScreen pode avisar sobre aplicação não reconhecida.
- **Temporizador de Foco:** Funciona enquanto o ORBIT estiver aberto; se terminar fechado, regista a sessão ao reabrir.
- **Editor de notas:** Markdown simples sem barra WYSIWYG nem incorporação de imagens remotas.

## 18. Suporte e Contacto

Para reportar erros ou sugerir melhorias, abra uma issue em:

- **GitHub Issues:** [https://github.com/KelvinStonks/ORBIT/issues](https://github.com/KelvinStonks/ORBIT/issues)

---

## Direitos de Autor e Termos de Utilização

**Copyright © 2026 STONKSS07 (`KelvinStonks`). Todos os direitos reservados.**

Este repositório está público para consulta do código-fonte e transferência dos lançamentos oficiais. **Não é concedida nenhuma licença open-source (como MIT, Apache ou GPL) neste momento.** Consultar ou descarregar o repositório não confere automaticamente direitos de redistribuição, modificação para distribuição ou reutilização comercial sem autorização explícita do criador.

As dependências de terceiros mantêm as suas respetivas licenças — consulte [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
