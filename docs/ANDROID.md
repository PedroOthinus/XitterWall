# 📱 Como instalar o XitterWall no Android

O **XitterWall** funciona no Android de **3 maneiras diferentes**, dependendo do navegador que você usa. Todas mantêm o mesmo motor de filtragem (`< 1ms/tweet`), proteção por bolha de confiança (1º e 2º grau) e privacidade 100% local.

---

## 📦 Qual arquivo baixar?

Acesse a página de **[Releases / Downloads](https://github.com/PedroOthinus/XitterWall/releases/latest)** e baixe **um** dos arquivos abaixo:

| Seu navegador no Android | Arquivo para baixar |
| :--- | :--- |
| **Firefox Nightly, Iceraven, Waterfox, Fennec F-Droid, IronFox** | `xitterwall-firefox.xpi` |
| **Lemur, Mises, Quetta, Edge Android (Canary)** | `xitterwall-chrome.zip` |
| **Firefox Estável (+ Violentmonkey/Tampermonkey), Via, Cromite, Soul, AdGuard** | `xitterwall-android.user.js` |

---

## Opção 1 — Firefox para Android (`.xpi`)

> **Importante:** o **Firefox Estável** (da Play Store) só instala extensões assinadas pela Mozilla. Para instalar um arquivo `.xpi` local diretamente, use **Firefox Nightly**, **Iceraven**, **Waterfox**, **Fennec F-Droid** ou **IronFox**. *(Se preferir continuar no Firefox Estável, use a [Opção 3 — Userscript](#opção-3--userscript-xitterwall-androiduserjs) com a extensão Violentmonkey ou Tampermonkey.)*

1. Baixe o arquivo **`xitterwall-firefox.xpi`** no celular.
2. Abra o navegador (ex.: Firefox Nightly / Iceraven / Waterfox).
3. Se o menu de instalação local ainda estiver oculto, ative o menu de depuração:
   - Vá em **Configurações → Sobre o [navegador]**.
   - Toque **5 vezes** seguidas no logotipo do navegador até aparecer a mensagem de que o menu de depuração foi ativado.
4. Volte em **Configurações** e toque em **Instalar extensão de arquivo** (*Install extension from file*).
5. Selecione o arquivo **`xitterwall-firefox.xpi`** que você baixou e confirme.
6. Abra o menu de **Extensões → XitterWall**.
7. Se aparecer um **aviso amarelo** no topo dizendo que a permissão está pendente, toque em **Ativar** e confirme o acesso para `x.com` / `mobile.x.com`.
8. **Dica:** toque no ícone de **Tela cheia** (no canto superior do painel) ou abra as **Configurações da extensão** para editar seus filtros com muito mais conforto no celular.

---

## Opção 2 — Navegadores Chromium no Android (`.zip`)

Funciona em navegadores Android baseados em Chromium com suporte a extensões, como **Lemur Browser**, **Mises Browser**, **Quetta Browser** e **Microsoft Edge Canary**.

1. Baixe o arquivo **`xitterwall-chrome.zip`** no celular.
2. Abra o menu de **Extensões** do navegador (ou digite `chrome://extensions` na barra de endereços, quando suportado).
3. Ative a chave **Modo do desenvolvedor** (*Developer mode*).
4. Carregue a extensão:
   - **Lemur / Mises / Quetta:** toque em **+ (de arquivo .zip / .crx)** e selecione diretamente o **`xitterwall-chrome.zip`**.
   - **Se o navegador pedir pasta:** descompacte o `.zip` em uma pasta fixa no armazenamento do celular, toque em **Carregar sem compactação** (*Load unpacked*) e escolha essa pasta.
5. Abra `https://x.com` (ou `https://mobile.x.com`) no navegador. O filtro já começa ativo!

---

## Opção 3 — Userscript (`xitterwall-android.user.js`)

Ideal para quem usa **Firefox Estável** (com *Violentmonkey* ou *Tampermonkey*), **Via Browser**, **Cromite**, **Soul Browser** ou **AdGuard**.

1. Baixe o arquivo **`xitterwall-android.user.js`** (ou copie o link direto dele na página de Releases).
2. Importe o script no seu navegador ou gerenciador:
   - **Firefox Estável + Violentmonkey / Tampermonkey:** abra o menu da extensão → **+ Novo script / Importar de arquivo** → selecione `xitterwall-android.user.js` e confirme a instalação.
   - **Via Browser / Soul Browser:** vá em **Configurações → Scripts / Geral → Adicionar script** e importe o arquivo (ou cole o conteúdo).
   - **Cromite / AdGuard:** adicione o arquivo na seção de **Userscripts** do navegador/app.
3. Abra **`https://x.com`** ou **`https://mobile.x.com`**.
4. Um **botão flutuante com ícone de escudo** aparecerá no canto inferior direito (logo acima da barra inferior do X).
5. Toque no escudo para abrir o painel mobile com:
   - **Filtros:** ligar/desligar packs prontos e criar regras personalizadas.
   - **Bolha:** whitelist de interesses, mínimo de conexões em comum e autores confiáveis.
   - **Recentes:** ver últimos posts ocultados e confiar em qualquer conta com 1 toque.
   - **Backup:** copiar/colar JSON e limpar o cache da bolha.

---

## 🔄 Como sincronizar suas regras do PC para o Android

Você não precisa reconfigurar tudo no celular:

1. **No computador:** abra o XitterWall → aba **Config** → clique em **Copiar JSON**.
2. Envie o texto copiado para o seu celular (ex.: mensagem para você mesmo, Telegram, WhatsApp ou KDE Connect).
3. **No Android:**
   - **Extensão (`.xpi` / `.zip`):** abra o XitterWall → aba **Config** → **Colar JSON** → cole o texto → toque em **Mesclar** ou **Substituir**.
   - **Userscript (`.user.js`):** toque no escudo → aba **Backup** → cole o texto na caixa → toque em **Mesclar** ou **Substituir**.

---

## 💡 Dicas e solução de problemas

- **Os links do X abrem o aplicativo oficial em vez do navegador:**
  Digite `https://x.com` diretamente na barra de endereços do navegador (ou desative a opção *Abrir links em aplicativos* nas configurações do seu navegador Android).
- **Aviso amarelo de permissão pendente no Firefox Android:**
  Toque em **Ativar** dentro do painel do XitterWall e confirme o acesso a `x.com` e `mobile.x.com`. Recarregue a aba do X logo em seguida.
- **Recomendações para os primeiros dias:**
  Ative o botão **Debug** no topo do painel. Assim, no lugar de um post filtrado, aparece uma barra discreta adaptada ao toque com os botões **Ver** e **Confiar @conta** — ótimo para calibrar seus interesses e sua bolha sem medo de perder nada.
- **Múltiplos idiomas na whitelist:**
  A whitelist é local e não traduz palavras automaticamente. Para liberar um assunto tanto em inglês quanto em português, você pode usar vírgulas ou `|`:
  `game*, jogo*, videogame*, steam, nintendo, playstation, xbox`

---

Voltar para o **[README principal](../README.md)**.
