<div align="center">
  <img src="docs/images/hero-banner.png" alt="XitterWall Banner" width="100%" />

  <br />

  <h1>🛡️ XitterWall</h1>
  <p>
    <strong>Recupere a paz da sua timeline.</strong><br />
    Extensão <strong>Manifest V3</strong> que filtra clickbait, ragebait, golpes e "dunks" em Quote Tweets no X (Twitter) com <strong>&lt; 1ms/tweet</strong>, <strong>zero flicker</strong> e proteção pela sua <strong>bolha de confiança (1º e 2º grau)</strong>.
  </p>

  <p>
    <img src="https://img.shields.io/badge/Manifest-V3-1D9BF0?style=flat-square" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/Firefox%20%26%20LibreWolf-128%2B-FF7139?style=flat-square" alt="Firefox and LibreWolf 128+" />
    <img src="https://img.shields.io/badge/Chrome%20%C2%B7%20Brave%20%C2%B7%20Edge-MV3-4285F4?style=flat-square" alt="Chrome Brave Edge" />
    <img src="https://img.shields.io/badge/Depend%C3%AAncias-Zero-10B981?style=flat-square" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/Performance-%3C1ms%2Ftweet-A78BFA?style=flat-square" alt="Performance <1ms/tweet" />
    <img src="https://img.shields.io/badge/Licen%C3%A7a-MIT-64748B?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="#-instalação"><strong>📥 Instalar agora</strong></a> ·
    <a href="#-galeria-visual"><strong>🖼️ Ver interface</strong></a> ·
    <a href="#-como-funciona"><strong>⚙️ Como funciona</strong></a> ·
    <a href="#-sintaxe-de-regras"><strong>📝 Sintaxe de regras</strong></a> ·
    <a href="#-arquitetura--privacidade"><strong>🔒 Privacidade</strong></a>
  </p>
</div>

---

O algoritmo do X recompensa indignação, isca de engajamento e briga de gênero — e filtros comuns por palavra-chave acabam silenciando amigos, notícias legítimas e discussões sobre o que você realmente gosta.

O **XitterWall** resolve isso agindo como um **firewall inteligente na camada de rede**: ele intercepta as respostas GraphQL do X **antes do React renderizar**, entende o contexto do autor e da sua rede social (1º e 2º grau) e só oculta um tweet quando **todas** as condições de ruído forem verdadeiras.

---

## ✨ Principais Recursos

- **🧠 Regra lógica `AND` inteligente:** nunca oculta posts de quem você segue, de quem tem conexões suficientes em comum com você ou de assuntos na sua **Whitelist de Interesses**.
- **⚡ Zero flicker & lista virtualizada segura:** no modo silencioso, remove os tweets diretamente do JSON (`HomeTimeline`, `HomeLatestTimeline`, `SearchTimeline`, `TweetDetail`, `ListLatestTweetsTimeline` e `UserTweets`), preservando sempre cursores de paginação e o tweet principal de threads.
- **🔁 Proteção contra "dunk" em Quote Tweets & Retweets:** se um amigo citar um estranho falando ragebait, o filtro checa a distância social do **autor do Quote Tweet** (configurável).
- **📦 5 Packs Curados Inspecionáveis:** Clickbait & Isca de Engajamento, Briga de Gênero & Ragebait, Apostas & Golpes de Renda Extra, Fofoca & Reality (BBB) e Ragebait Político. Clique em **`Ver regras`** em qualquer pack para inspecionar cada regra, ver seu tipo (`Termo`, `Wildcard`, `Co-ocorrência`, `Regex`) e **pausar/reativar regras individuais**.
- **👁️ Modo Debug nativo:** em vez de sumir com o tweet, exibe uma barra discreta adaptada ao tema atual do X (`Lights Out`, `Dim` ou `Light`) com **`[Ver]`** / **`[Ocultar]`** e **`[Confiar @autor]`** sem quebrar o `cellInnerDiv`.
- **🧪 Testador ao Vivo & Log de Recentes:** cole qualquer frase para testar em `< 1ms` se ela seria ocultada ou liberada e veja os últimos 50 bloqueios com ação de 1 clique.
- **🛡️ Anti-evasão & anti-rate-limit:** normaliza acentos, Unicode fancy (`NFKC`), caracteres invisíveis (*zero-width*), homógrafos e *leetspeak* sem estragar termos técnicos (`css3`, `mp3`, `v3`, `2026`). Para consultas de 2º grau, usa `socialContext` nativo primeiro e aplica *token bucket* + **Circuit Breaker** automático em HTTP `401`/`403`/`404`/`429`.
- **🔒 100% Local & compatível com LibreWolf:** o cache de grafo (`IndexedDB`, TTL de 7 dias, limite LRU de 25.000 contas) fica na origem da extensão — não é apagado quando o LibreWolf limpa dados de sites ao fechar.

---

## 🖼️ Galeria Visual

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/popup-filters-expanded.png" alt="Popup XitterWall — Packs Curados Expandidos" width="340" /><br />
      <sub><strong>Packs Curados Inspecionáveis:</strong> clique em <em>Ver regras</em> para ver cada padrão e pausar regras individuais sem desligar o pack inteiro.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/popup-bubble.png" alt="Popup XitterWall — Whitelist e Bolha de Confiança" width="340" /><br />
      <sub><strong>Interesses &amp; Bolha de Confiança:</strong> whitelist de temas, mínimo de conexões em comum (2º grau) e controle de Quote Tweets / Retweets.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <br />
      <img src="docs/images/debug-bar-preview.png" alt="Barra discreta do Modo Debug no feed escuro do X" width="600" /><br />
      <sub><strong>Modo Debug no feed escuro (Lights Out):</strong> substitui o tweet filtrado por uma barra discreta com <code>[Ver]</code> e <code>[Confiar @autor]</code> preservando a lista virtualizada do X.</sub>
    </td>
  </tr>
</table>

---

## ⚙️ Como Funciona

Um tweet **só é ocultado** quando satisfaz **todas** as condições abaixo (`AND`):

1. **Contém termo flagged:** o texto principal (ou texto do Quote Tweet) dá match em um pack ativo ou regra personalizada.
2. **NÃO contém termo de interesse:** o texto não dá match na sua `interestWhitelist`.
3. **Fora da bolha de confiança:** o autor (ou o autor do Quote Tweet, se o termo estiver no QT) não é seguido por você (1º grau) **e** não tem conexões em comum suficientes (2º grau — `minMutuals >= 1`).

```mermaid
flowchart LR
  A["Resposta GraphQL<br/>(fetch / XHR)"] --> B["Normalização<br/>(NFKC, acentos, leet)"]
  B --> C{"Match em<br/>flaggedTerms?"}
  C -- "Não" --> ALLOW["✅ Liberar Tweet"]
  C -- "Sim" --> D{"Match em<br/>interestWhitelist?"}
  D -- "Sim" --> ALLOW
  D -- "Não" --> E{"1º Grau, socialContext<br/>ou Cache 2º Grau?"}
  E -- "Confiável" --> ALLOW
  E -- "Fora da bolha" --> HIDE["🚫 Ocultar / Barra Debug"]
  E -- "Cache miss + Lookup" --> F["Fila Rate-Limited<br/>(FollowersYouKnow)"]
  F -- "≥ minMutuals" --> ALLOW
  F -- "< minMutuals" --> HIDE
```

---

## 📥 Instalação

### Opção 1 — Download Pronto (Recomendado)

Baixe o pacote para o seu navegador na página de **[Releases](https://github.com/PedroOthinus/x-bubblefilter/releases/latest)**:
- **`xitterwall-chrome.zip`** → Chrome, Brave, Edge, Vivaldi e Opera
- **`xitterwall-firefox.xpi`** → LibreWolf e Firefox

#### Chrome, Brave, Edge, Vivaldi e Opera
1. Baixe e **descompacte** `xitterwall-chrome.zip` em uma pasta fixa do seu computador (não apague essa pasta depois).
2. Abra `chrome://extensions` (ou `brave://extensions` / `edge://extensions`).
3. Ative o **Modo do desenvolvedor** no canto superior direito.
4. Clique em **Carregar sem compactação**.
5. Selecione a pasta descompactada (a que contém o arquivo `manifest.json`).

#### LibreWolf e Firefox
**Teste rápido / instalação temporária:**
1. Baixe `xitterwall-firefox.xpi` (ou clone o repositório e gere `dist/firefox/`).
2. Acesse `about:debugging#/runtime/this-firefox`.
3. Clique em **Carregar extensão temporária…**.
4. Selecione o arquivo `manifest.json` dentro da pasta `dist/firefox/` (ou o `.xpi` extraído).

> **Sobre instalação permanente no Firefox/LibreWolf:** versões estáveis do Firefox exigem assinatura da Mozilla para extensões permanentes fora de `about:debugging`. No **LibreWolf**, **Firefox Developer Edition** ou **Nightly**, você pode instalar o `.xpi` permanentemente (ou assinar gratuitamente como *unlisted* no AMO se quiser distribuir para o Firefox padrão).

> **Permissão MV3:** se ao abrir o popup aparecer o aviso amarelo *"Permissão pendente para filtrar no X.com"*, clique em **Ativar** e confirme o acesso para `x.com` / `twitter.com`.

---

### Opção 2 — A partir do Código-Fonte (Desenvolvedores)

Não precisa de Node.js nem npm — apenas **Python 3**.

```bash
git clone https://github.com/PedroOthinus/x-bubblefilter.git
cd x-bubblefilter
python3 scripts/package.py
```

Os pacotes prontos serão gerados em:
- `dist/chrome/` e `dist/xitterwall-chrome.zip`
- `dist/firefox/` e `dist/xitterwall-firefox.xpi`

### 🚀 Guia Rápido de Primeiro Uso

1. **Calibre com o Modo Debug:** nos primeiros dias, ligue o botão **Debug** no topo do popup para ver o que está sendo ocultado e clicar em **`[Confiar @autor]`** sempre que quiser abrir exceção.
2. **Personalize os Packs:** na aba **Filtros**, clique em **`Ver regras`** em qualquer pack para pausar regras individuais ou adicionar as suas próprias.
3. **Proteja seus assuntos:** na aba **Bolha**, adicione seus temas favoritos na **Whitelist de Interesses** (`linux`, `programacao`, `games`, etc.).

---

## 📝 Sintaxe de Regras

| Tipo | Exemplo | Como funciona |
| :--- | :--- | :--- |
| **Termo simples** | `redpill` | Usa *word boundary* alfanumérico (evita falso positivo: `bet` não casa `beterraba`). |
| **Wildcard** | `casa de aposta*` | `*` casa qualquer sufixo/prefixo alfanumérico. |
| **Co-ocorrência (`+`)** | `renda extra + pix` | Todas as partes precisam aparecer no mesmo tweet. |
| **Grupos OR (`\|`)** | `(homem\|cara) + (pagar a conta\|traiu)` | Combina alternativas com co-ocorrência. |
| **Regex** | `/(tigrinho\|fortune\s+tiger)/i` | Regex case-insensitive com guarda automática anti-ReDoS. |

**Normalização anti-evasão:** converte Unicode fancy (`NFKC`), remove acentos e caracteres invisíveis (`\u200B`, `\uFEFF`, etc.), mapeia homógrafos cirílicos/gregos e aplica *deleet* inteligente por token (`h0m3m` → `homem`, `f3m1n1sm0` → `feminismo`, `r4g3b41t` → `ragebait`) **sem corromper** números ou termos técnicos (`2026`, `css3`, `mp3`, `v3`, `es6`).

---

## 🔒 Arquitetura & Privacidade

```text
src/
├── manifest.json            # MV3 cross-browser (Firefox/LibreWolf + Chromium)
├── core/
│   ├── constants.js         # Defaults, protocolo de mensagens e limites
│   ├── presets.js           # 5 packs curados PT-BR/EN + sugestões de whitelist
│   ├── normalizer.js        # NFKC, zero-width, homógrafos, leetspeak e stretch-collapse
│   ├── matcher.js           # Motor compilado + guarda anti-ReDoS
│   ├── parser.js            # Parser GraphQL URT 2025/2026 (fetch/XHR, QTs, RTs, note_tweet)
│   ├── pipeline.js          # Curto-circuito < 1ms/tweet
│   └── graphCache.js        # IndexedDB na origem da extensão (TTL 7d, LRU 25k)
├── injected/
│   ├── interceptor.js       # MAIN world: patch fail-open em fetch/XHR + stealth cleanup
│   └── lookupQueue.js       # Fila 2º grau com token bucket e circuit breaker
├── content/
│   ├── bridge.js            # ISOLATED world: ponte segura via window.postMessage
│   ├── domController.js     # Tema nativo do X, barra discreta [Ver]/[Confiar]
│   └── styles.css           # Design system adaptado a Lights Out, Dim e Light
├── background/
│   └── serviceWorker.js     # Storage, GraphCache, badge, log de recentes e export/import
└── popup/
    ├── popup.html / .css / .js  # Interface dark em camadas (zero inline scripts / CSP MV3)
```

| Garantia | Detalhe |
| :--- | :--- |
| **Telemetria zero** | Nenhum dado sai do seu navegador. Não há servidores externos, analytics nem rastreadores. |
| **Stealth no `MAIN` world** | `globalThis.__XBF_NS__` é removido imediatamente após o bootstrap do interceptor. |
| **Segurança de conta** | `LookupQueue` opera com intervalo `3.5s + jitter`, limite de `20 reqs / 15 min` e **Circuit Breaker** automático em `401`/`403`/`404`/`429`. |
| **Backup portátil** | Exportação/importação em JSON validado (modos *Mesclar* e *Substituir*) na aba **Config**. |
| **Zero `innerHTML` inseguro** | Toda a UI e a barra discreta usam `createElement` + `textContent`, em conformidade estrita com CSP MV3. |

---

## 🧪 Testes Automatizados

A suíte executa em **Firefox headless real**, validando normalizer, matcher, anti-ReDoS, parser GraphQL 2025/2026, benchmark `< 1ms/tweet` (1.000 tweets), interceptação `fetch`/`XHR`, barra discreta do Modo Debug com `<article>` aninhado, `GraphCache` IndexedDB real, `LookupQueue` + circuit breaker, popup interativo e carregamento real da WebExtension via Marionette:

```bash
python3 scripts/package.py
python3 tests/run_tests.py
```

---

## 📄 Licença

Distribuído sob a licença **[MIT](LICENSE)**. Sinta-se à vontade para usar, adaptar e contribuir.
