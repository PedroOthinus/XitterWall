# AGENTS.md — XitterWall

Memória persistente do projeto para orientar futuras sessões e alterações.

## Visão Geral
- **Projeto:** XitterWall (`v1.2.2`) — extensão **Manifest V3** cross-browser (**Firefox/LibreWolf 128+**, **Chrome/Brave/Edge** e **Android**: Firefox Gecko Android, Chromium Android e Userscript standalone `xitterwall-android.user.js`) que filtra clickbait, ragebait e golpes no X (Twitter) com `< 1ms/tweet`, zero flicker e proteção por bolha de confiança (1º e 2º grau).
- **Repositório:** `https://github.com/PedroOthinus/XitterWall` (branch `main`, ID Gecko: `xitterwall@pedroothinus.dev`).
- **Stack / Ambiente:** Vanilla JS (ES2022) + HTML + CSS puros (**zero Node.js/npm/build step**). Empacotamento e automação usam **Python 3.14** (com Pillow). O navegador padrão do usuário é o **LibreWolf 162**; testes headless usam **Firefox 162**.

## Comandos Essenciais
```bash
# Empacotar dist/chrome/ (+ .zip), dist/firefox/ (+ .xpi) e dist/xitterwall-android.user.js
# IMPORTANTE: LibreWolf carrega de dist/firefox/, não de src/
python3 scripts/package.py

# Rodar suíte completa (25 testes + validação Android + carregamento real WebExtension via Marionette)
python3 tests/run_tests.py

# Regenerar ícones 16/32/48/128 (𝕏 + muralha azul, supersampling 8x)
python3 scripts/generate_icons.py

# Regenerar banner e screenshots sintéticas de docs/images/
python3 scripts/generate_docs_assets.py
```

## Mapa de Arquivos (`src/`)
- `src/manifest.json` — MV3 cross-browser (o `package.py` gera manifestos limpos separados para Chrome e Firefox).
- `src/core/`
  - `constants.js` — Defaults, `PROTOCOL`, `CACHE_CONSTANTS` (`xitterwall_graph_v1`), `LOOKUP_CONSTANTS`, `STORAGE_KEYS` (`xbf_config_v1`, `xbf_stats_v1`, `xbf_recent_v1`).
  - `presets.js` — 5 packs curados PT-BR/EN + `WHITELIST_STARTERS`.
  - `normalizer.js` — NFKC, remoção de zero-width/bidi, homógrafos, deleet inteligente por token (preserva `2026`, `css3`, `mp3`, `v3`, `es6`) e stretch-collapse.
  - `matcher.js` — Compilação de regras: word boundary, wildcards (`*`), co-ocorrência (`+`), grupos OR (`|`) e Regex com guarda anti-ReDoS.
  - `parser.js` — Parser GraphQL URT 2025/2026 (`relationship_perspectives` + fallback `legacy`, `TweetWithVisibilityResults`, `note_tweet`, `card`, `ext_alt_text`, QTs, RTs, `TimelineTimelineModule`, `socialContext` PT-BR/EN, colheita passiva).
  - `pipeline.js` — Curto-circuito lógico `AND` (`flagged && !whitelisted && untrusted`), respeita `options.canActiveLookup`.
  - `graphCache.js` — IndexedDB (`xitterwall_graph_v1`), TTL 7 dias, cap LRU 25k, batch upserts e snapshot compacto.
- `src/injected/` (`MAIN` world, `document_start`)
  - `lookupQueue.js` — Fila de 2º grau (`FollowersYouKnow`) com captura passiva de `queryId`/headers (sem hardcode), token bucket (`3.5s + jitter`, máx. `20 reqs / 15 min`), dedupe, `canLookup()` e circuit breaker (`401`/`403`/`404`/`429`).
  - `interceptor.js` — Patch fail-open em `window.fetch` e `XMLHttpRequest`, lê `viewerId` do cookie `twid`, poda JSON no modo silencioso (preservando cursores e tweet focal).
- `src/content/` (`ISOLATED` world, `document_start`)
  - `bridge.js` — Handshake e ponte `window.postMessage` validada entre `MAIN`, `ISOLATED` e `background`.
  - `domController.js` / `styles.css` — Tema nativo X (`lights-out`, `dim`, `light`), barra discreta Modo Debug (`[Ver]`/`[Ocultar]` e `[Confiar @autor]`).
- `src/background/serviceWorker.js` — Dono do `GraphCache`, storage, badge, log dos últimos 50 bloqueios, broadcast de config e export/import JSON.
- `src/popup/popup.{html,css,js}` — UI dark em camadas (412px desktop + modo mobile/`options_ui?mode=full` responsivo), 4 abas (`Filtros`, `Bolha`, `Recentes`, `Config`), packs expansíveis com toggle individual por regra (`disabledPackRules`) e backup via Copiar/Colar JSON.
- `src/android/userscript_adapter.js` — adaptador standalone (não carregado no `manifest.json`) empacotado automaticamente pelo `package.py` em `dist/xitterwall-android.user.js` com `localStorage`, `GraphCache` IndexedDB, FAB e bottom-sheet mobile (zero `innerHTML`).

## Invariantes Críticas (Não Quebrar)
1. **IndexedDB sempre na origem da extensão:** `graphCache.js` roda exclusivamente em `background/serviceWorker.js`, nunca na origem de `x.com`. O LibreWolf limpa dados de sites ao fechar; o `MAIN` world recebe um snapshot em `Map` na memória no `document_start`.
2. **Compatibilidade Chrome/Edge SW vs Firefox Event Page + Chromium Bug `#324096753`:**
   - Em `src/background/serviceWorker.js`, manter `importScripts` condicional (`typeof importScripts === "function"`) com caminhos a partir da raiz (`"/core/..."`). No `dist/firefox/manifest.json`, `background.scripts` já carrega `core/{constants,presets,graphCache}.js` antes de `serviceWorker.js`.
   - **Nunca** compartilhar o mesmo caminho de arquivo JS entre `content_scripts` com `"world": "MAIN"` e `"world": "ISOLATED"` no build Chromium (`dist/chrome/manifest.json`): o `package.py` isola scripts compartilhados em `isolated/...` (`isolated/core/constants.js`), contornando o Chromium Bug `#324096753` que impedia `core/constants.js` de rodar no `ISOLATED` world (quebrando `bridge.js` e `domController.js` no Edge/Chrome).
3. **Interceptor & `lookupQueue`:**
   - Manter patch fail-open em `fetch` **e** `XMLHttpRequest` (`responseText` e `response`, respeitando `responseType: "" | "text" | "json"`).
   - Cobrir tanto `/i/api/graphql/` quanto `api.x.com/graphql/` (`/(?:\/i\/api)?\/graphql\/([^/?]+)\/([^/?#]+)/i`).
   - Remover `globalThis.__XBF_NS__` imediatamente após o bootstrap em `interceptor.js`.
   - Nunca gravar `mutualCount: 0` no cache de 7 dias quando o lookup falhar (`!result?.error`).
   - Sempre emitir eventos `decisions` (`pending`) **antes** de chamar `lookupQueue.enqueue(...)` para evitar race condition.
4. **DOM real do X (`domController.js`):**
   - **Nunca** chamar `.remove()` em `[data-testid="cellInnerDiv"]` (quebra a lista virtualizada do React).
   - **Nunca** assumir que `<article data-testid="tweet">` é filho direto de `cellInnerDiv` (`cellInnerDiv > div > div > article`). Checar `article.parentNode === container` e usar `container.insertBefore(bar, container.firstChild)` quando aninhado.
   - Em `revealAllByAuthor`, usar `bar.closest('[data-testid="cellInnerDiv"]') || bar.parentElement`.
   - Em `extractTweetIdFromArticle`, priorizar `a[href*="/status/"] time` para não capturar o ID do Quote Tweet citado.
5. **Popup & MV3 CSP:**
   - Manter `[hidden] { display: none !important; }` no topo de `src/popup/popup.css`.
   - Chamar `ext.permissions.request(...)` **sincronamente** no clique (sem `await` antes, para preservar o *user gesture* do Firefox) e chamar `window.close()` no Firefox/LibreWolf (evita Mozilla Bug #1798454).
   - Chamar `renderAll()` antes do primeiro `await` em `init()` para evitar flash vazio.
   - Zero `innerHTML` inseguro, zero scripts/handlers inline (usar `createElement` + `textContent`).
6. **Persistência de dados:** preservar as chaves em `STORAGE_KEYS` (`xbf_config_v1`, `xbf_stats_v1`, `xbf_recent_v1`) e o `gecko.id` (`xitterwall@pedroothinus.dev`) para não perder configurações existentes dos usuários.
7. **Android (`gecko_android`, `options_ui`, userscript) & Chromium/Edge AutoResize:**
   - Manter `options_ui.page = "popup/popup.html?mode=full"` (`open_in_tab: true`), `gecko_android.strict_min_version = "128.0"` e matches `https://mobile.x.com/*` / `https://mobile.twitter.com/*`.
   - No `popup.css`, **nunca** colocar `max-width: 100vw` ou alterar `width`/`height` de `html`/`body` via `@media (max-width: ...)` ou `@media (pointer: coarse)` sem escopo de `html.is-mobile` / `html.is-fullpage`: no Chrome/Edge desktop o `AutoResize` inicia o popup em `25×25`, o que dispara `@media (max-width: ...)` e colapsa o popup para ~`290px` com scrollbar nativa externa. Manter `color-scheme: dark` e desktop fixo em `412×580` (`min-width: 412px`).
   - No `popup.js`, nunca ativar `is-mobile` sincronamente via `window.innerWidth < 412` em popup top-level (dispara durante o bootstrap `25×25` do Chromium e por arredondamento de DPI 125%/150%); usar detecção de dispositivo mobile + frame embutido (`>= 200 && < 400`) + fallback top-level somente após estabilização (`250ms`, `< 396px`).
   - No `package.py`, `src/android/userscript_adapter.js` e `src/content/domController.js` **devem** ser concatenados **antes** de `src/injected/interceptor.js` (pois este deleta `globalThis.__XBF_NS__`).

## Checklist de Nova Versão (Release)
1. Atualizar a versão em `src/manifest.json`, rodapé de `src/popup/popup.html` e eyebrow em `scripts/generate_docs_assets.py` (se regenerar o banner).
2. Rodar `python3 scripts/package.py && python3 tests/run_tests.py` (confirmar 100% PASS + Marionette).
3. Commitar e dar `git push origin main`.
4. Publicar/atualizar release com os artefatos de `dist/`:
   ```bash
   gh release create vX.Y.Z dist/xitterwall-chrome.zip dist/xitterwall-firefox.xpi --title "XitterWall vX.Y.Z"
   ```

## Convenções & Privacidade
- UI, mensagens e `README.md` em **PT-BR** acessível ao público geral (detalhes técnicos ficam no `<details>` colapsável do README).
- **Nunca** commitar cookies, perfis do LibreWolf/Firefox, `dist/` (gitignored) ou screenshots do feed real do usuário. Usar apenas fixtures/HTML sintéticos em `tests/` e `docs/images/`.
