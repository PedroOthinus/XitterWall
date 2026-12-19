# X-BubbleFilter

Extensão de navegador (**Manifest V3**, compatível com **Firefox / LibreWolf** e **Chrome / Chromium / Brave / Edge**) para filtrar automaticamente tweets de clickbait, ragebait e assuntos indesejados no feed do X (Twitter) com **alta performance (< 1ms/tweet)**, **zero flicker** e **proteção por bolha de confiança (1º e 2º grau)**.

---

## Como funciona (Regra de Decisão)

Um tweet só é ocultado se atender a **TODAS** as condições abaixo (`AND`):

1. **Contém termo flagged:** o texto principal ou do Quote Tweet dá match em um pack ativo ou regra personalizada (palavra com boundary, wildcard `*`, co-ocorrência `+`, grupos `(a|b)` ou `/regex/i`).
2. **Não contém termo de interesse:** o texto NÃO dá match na sua `interestWhitelist`.
3. **Fora da bolha de confiança:** o autor (ou o autor do Quote Tweet, se o termo estiver no QT) NÃO é seguido por você (1º grau) **E** não possui conexões em comum suficientes (2º grau — `minMutuals >= 1`).

---

## Arquitetura

- **Interceptação (`MAIN` world, `document_start`):** `src/injected/interceptor.js` faz patch fail-open em `window.fetch` **e** `XMLHttpRequest` (`responseText` e `response`), filtrando `HomeTimeline`, `HomeLatestTimeline`, `SearchTimeline`, `TweetDetail`, `ListLatestTweetsTimeline` e `UserTweets` antes do React renderizar.
- **Zero flicker e lista virtualizada segura:** no modo silencioso, remove os entries diretamente do JSON preservando cursores e o tweet focal de threads. No **Modo Debug**, mantém o tweet intacto no React e substitui visualmente por uma barra discreta (`[Ver]` / `[Confiar @autor]`) sem remover `cellInnerDiv`.
- **Stealth:** após o bootstrap, `globalThis.__XBF_NS__` é removido da janela global da página.
- **Compatibilidade LibreWolf / privacidade:** o **IndexedDB** do grafo (`src/core/graphCache.js`, TTL de 7 dias, limite LRU de 25.000 contas) vive na origem da extensão (`background/serviceWorker.js`), não na origem de `x.com` — preservando seu cache mesmo quando o navegador limpa dados de sites ao fechar.
- **2º Grau com rate-limit & Circuit Breaker:** `src/injected/lookupQueue.js` usa `socialContext` nativo sempre que disponível (zero request extra) e captura passivamente o `queryId` e headers de `FollowersYouKnow` sem hardcode. Se ocorrer HTTP `401`/`403`/`404`/`429`, o Circuit Breaker entra em cooldown automaticamente.

---

## Sintaxe de Regras

- Palavra ou frase simples: `redpill`, `voce nao vai acreditar` (usa boundary alfanumérico, evitando falsos positivos como `bet` em `beterraba`).
- Wildcard: `casa de aposta*`, `*pill`.
- Co-ocorrência (`+`) e grupos OR (`|`): `(homem|cara) + (mulher|esposa) + (pagar a conta|traiu)`.
- Regex: `/(tigrinho|fortune\s+tiger)/i` (com guarda anti-ReDoS).

A normalização ignora acentos, Unicode fancy (`NFKC`), zero-width chars, homógrafos cirílicos/gregos e aplica desobfuscação de leetspeak por token sem corromper termos técnicos como `css3`, `mp3`, `v3` ou anos como `2026`.

---

## Instalação

### 1. Gerar os pacotes (opcional, mas recomendado)
```bash
python3 scripts/package.py
```
Isso gera:
- `dist/firefox/` e `dist/x-bubblefilter-firefox.xpi`
- `dist/chrome/` e `dist/x-bubblefilter-chrome.zip`

### 2. LibreWolf / Firefox
1. Acesse `about:debugging#/runtime/this-firefox`.
2. Clique em **Carregar extensão temporária…** e selecione `dist/firefox/manifest.json` (ou `src/manifest.json`).
3. Abra o popup do **X-BubbleFilter** e, se aparecer o banner amarelo, clique em **Ativar** para conceder acesso a `x.com` / `twitter.com`.

### 3. Chrome / Brave / Edge
1. Acesse `chrome://extensions`.
2. Ative o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e selecione a pasta `dist/chrome/`.

---

## Testes Automatizados

Executa a suíte completa em **Firefox headless real** (normalizer, matcher, parser GraphQL 2025/2026, benchmark <1ms/tweet, interceptação `fetch`/`XHR`, barra discreta do Modo Debug, `GraphCache` IndexedDB, `LookupQueue` + circuit breaker, QTs/RTs e carregamento real da WebExtension via Marionette):

```bash
python3 scripts/package.py
python3 tests/run_tests.py
```
