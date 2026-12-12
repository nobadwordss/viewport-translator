# Viewport Translator

**Read Reddit and other foreign-language sites in your own language, translated in place by the LLM you choose.**

[한국어](#한국어)

As you scroll, the text that comes into view is replaced with a translation. The model reads neighboring pieces of a paragraph together, including words inside links and emphasis. Translation is off on every site until you turn it on.

- **ChatGPT without an API key.** Review the request, copy it into ChatGPT and apply the reply on the original page.
- **Manual or automatic.** Press **Alt+Y** to translate the current view once without enabling auto-translate.
- **As you scroll.** When part of a text segment comes into view, the script sends the segment for translation. It can include words just outside the viewport.
- **Your model, your key.** OpenAI, Anthropic, Gemini, xAI, DeepSeek, or any OpenAI-compatible endpoint, including local models.
- **Private by default.** No translation requests until you translate manually or enable auto-translate per site. The script skips recognized login, payment and message pages. Requests omit cookies and page-address metadata. A URL written in the selected text can reach the provider.
- **Desktop and mobile.** Works in Firefox, Chromium browsers, Firefox for Android and Safari on iPhone and iPad.

On Greasy Fork the script is listed as **Visible Text Translator**.

## Install and use

1. Install the latest [Tampermonkey](https://www.tampermonkey.net/) and [install the userscript from Greasy Fork](https://greasyfork.org/en/scripts/606658-visible-text-translator).
2. Open **Translator Settings → General** and choose your target language. For manual ChatGPT translation, follow the steps below. For API translation, choose a provider and model under **API & models**. Use **Set API Key…** when your provider requires a key. Enter it in the browser prompt, which displays the input as you type.
3. Save your settings, then press **Alt+Y** (or choose **Translate Current View Once** from the userscript menu) to translate the current view without enabling auto-translate. Scrolling or newly added text requires another manual action. For automatic translation as you scroll, check **Enable auto-translate on this site** or use **Alt+Shift+T**. **Alt+T** switches between original and translated text in either mode; showing the original cancels work in progress. Manual translation does not change saved site settings, does not carry over to another page, and respects all site/path blocks and privacy exclusions. If auto-translate is already on, a manual action leaves it on.

If the page edits part of a translated paragraph, the script restores the original wording of the surrounding pieces so a link or emphasized word keeps its meaning in context. Auto-translate requests the updated paragraph when visible. In manual mode, press **Alt+Y** again to translate the change. Once a manual translation finishes, the script stops looking for new text and watches the selected blocks for edits.

Firefox users can also use the current version of [Violentmonkey](https://addons.mozilla.org/en-US/firefox/addon/violentmonkey/). This requires Firefox's privileged content-script networking. On Chromium, use Tampermonkey. On mobile, use Tampermonkey with [Firefox for Android](https://addons.mozilla.org/android/addon/tampermonkey/) or [Safari on iPhone and iPad](https://www.tampermonkey.net/index.php?browser=safari&locale=en), and open settings, translate the current view once, toggle auto-translate and switch between original and translated text from its menu.

The interface follows your browser's language preferences, with English as the fallback. Settings also offer English, Korean, Japanese, Simplified Chinese and Traditional Chinese. The target language is a separate setting.

## Use ChatGPT without an API key

1. Keep automatic translation off for this site. Choose **Save & translate with ChatGPT** in General, or **Translate with ChatGPT…** in the userscript menu.
2. Check the preview for anything you do not want to share. Choose **Copy request** and **Open ChatGPT**. Paste and send the request in a new chat. If clipboard access is unavailable, copy the preview manually.
3. Copy the entire JSON reply. Return to the original tab without scrolling or reloading, choose **Apply reply** and paste into the browser prompt. **Alt+T** toggles the original text. Start again if the view changes.

This manual workflow does not sign you in, read your ChatGPT session or send page text automatically. The prompt is on your clipboard and subject to ChatGPT's data settings once you send it. The script checks the request ID, piece counts, visibility and current permissions. Imported translations are kept in the tab only and excluded from API caches and usage totals.

## Settings

- **General** controls languages and automatic translation for the current site. **Sites** manages path rules and lets you search and revoke saved permissions or blocks. Save to apply changes. Removing a block can reactivate a previous permission.
- **API & models** loads the catalog for the selected built-in provider when you open this tab with a key. **Test connection** checks the model list without sending page content. It does not verify translation access or billing. API key edits take effect immediately.
- **Privacy** controls the persistent cache. **Usage** shows token and cache statistics. Clearing the cache or resetting usage takes effect immediately.
- **Shortcuts** lets you reassign or disable the three default shortcuts. Choose Alt or Alt+Shift with a letter. Some combinations may be reserved by your browser or operating system. Arrow keys, Home and End move between settings tabs.

## What does it cost?

Your provider sets the price, and the script adds no fee. Each request includes up to 2,800 characters of selected source text, plus translation instructions and JSON formatting. The tab cache and optional persistent cache both check the order of the selected pieces and the original text they came from. Matching translations can still appear while the provider is rate limiting new requests. The default OpenAI model is `gpt-6-luna`, a low-cost option.

Long text is split into segments of up to 460 characters, preferring nearby sentence endings. Repeated groups with identical pieces and source context are sent only once per batch. For Korean and Japanese targets, a local check skips Hangul-only groups and Japanese groups with kana, respectively. Mixed Korean and English, Han-only text and other ambiguous cases remain eligible. Other target languages keep the existing behavior.

To see what your own reading uses, open **Translator Settings → Usage**. It counts completed translation responses that report token usage, including ones whose translation could not be applied. The panel combines counts across tabs, shows up to 40 models individually and groups the rest under **Other models**. Each page that records usage keeps its own counters in userscript storage until you choose **Reset usage**.

**Last 7 days** shows active days in local time starting with v0.7.1. The daily cache hit rate is the share of displayed text pieces served from memory or persistent storage. Copies of a fresh result within the same batch count as fresh. A dash means no pieces were displayed that day. **Reset usage** clears both daily and cumulative figures.

## Sites with dedicated rules

Translation works on most sites. These sites have tuned rules:

- **Reddit:** posts and comments. Posts marked NSFW are skipped.
- **Phoronix:** headlines, summaries, review listings and article text.
- **[Arch Linux](https://archlinux.org/) and [ArchWiki](https://wiki.archlinux.org/):** news, package descriptions, wiki articles, the table of contents and notices. Commands, package names, versions and manual page names keep their original spelling. Enable each site separately.
- **[Amazon.co.jp](https://www.amazon.co.jp/):** homepage and sale cards, search result titles, product descriptions and public reviews. Prices and product identifiers keep their original values. Account, order, address, cart and checkout pages are excluded.
- **Bilibili** and **Linux.do**
- **4chan:** known worksafe boards only.

## Privacy controls

- **Always block this site** persists until you change it in settings. It overrides site consent and shortcuts. **Allow only these paths** and **Block these paths** accept one path per line, such as `/docs` or `/docs/members`. Each rule covers that path and its subpaths. Leave the allow list empty to cover the site. Block rules also match case variants. On hash-routed pages, the allow list uses the fragment path, and either path can trigger a block.
- On standard HTTPS ports, site consent and path rules retain the existing site groups, including bare and `www` hostnames, the desktop Reddit aliases, and the 4chan board aliases. HTTP and non-default ports require a separate opt-in for their origin. The permanent block covers the site group across ports and schemes. Mobile Reddit and Bilibili keep their separate site settings.
- Before observing, collecting or sending text, the script checks the current consent, route and local privacy signals. It skips recognized account, authentication, payment, chat and message pages, private DOM regions, forms and credential-like text. It skips marked Reddit posts and waits for matching post metadata on Reddit thread pages, including for comments. On 4chan, it uses a local list of known worksafe boards and skips cross-board quote previews. These checks make no classification requests. [Reddit post metadata](https://developers.reddit.com/docs/api/redditapi/models/classes/Post) · [4chan board categories](https://4chan.org/)
- **Use persistent translation cache** is off by default, including after updating from v0.5.3. While it is off, the active tab can reuse translations in memory. With persistence on, the userscript manager reuses translations for up to 24 hours when the ordered text group and source context match. Version 0.6.3 removes older cache entries at the next cleanup. Expired entries can remain in storage until the script next runs cleanup on an enabled site or you clear the cache. A browser without secure hashing, such as on most plain HTTP pages, uses the tab cache. **Clear all translation caches** drops current cached data across tabs while leaving the cache preference intact. Turning persistence off also clears cached data. Later translations can create new entries when caching is enabled.
- The script requires the userscript manager to report a non-private tab before it starts. Tampermonkey also excludes Firefox containers when applying its normal-tabs rule. Private-mode detection depends on the browser and manager reporting tab state accurately. [Tampermonkey tab scope](https://www.tampermonkey.net/documentation.php?q=run_in) · [Violentmonkey tab information](https://violentmonkey.github.io/api/gm/#gm_info)

## Providers and transmission

- Built-in providers are OpenAI, Anthropic, Gemini, xAI and DeepSeek. For OpenAI-compatible services, choose **Custom**, enter the API base URL (for example `https://openrouter.ai/api/v1` or `http://localhost:11434/v1`), and use **Refresh Models** or enter a model ID. Remote endpoints require HTTPS. Plain HTTP is limited to `localhost`, `127.0.0.1` and `[::1]`. A custom API key is optional and is sent only to its configured base URL. If you installed v0.4.0 and used a custom key, enter it again after updating.
- To translate with [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra), select **OpenAI → gpt-6.3-astra**. The script starts this model at **low** reasoning effort and **Standard** speed. Fast costs extra. If you saved this model in v0.6.6 when reasoning options were unavailable, v0.6.7 also starts it at **low**.
- For OpenAI, **Refresh Models** can discover newer Astra, Sol, Terra and Luna model IDs and their dated snapshots. Newly discovered generations use the API’s default reasoning settings until their options are known.
- A translation request contains selected visible text segments, translation instructions and model parameters. A segment can include nearby text outside the viewport. Page URLs, browsing history, input values and site credentials are never added as request fields or headers. Tampermonkey's background requests and Violentmonkey's privileged Firefox requests both omit cookies and block redirects. Model-catalog requests contain no page text. OpenAI, Gemini and xAI requests retain `store: false`. Your chosen provider's billing and retention policies apply. [Tampermonkey request behavior](https://www.tampermonkey.net/documentation.php?q=GM_xmlhttpRequest) · [Firefox privileged request behavior](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts#xhr_and_fetch)
- Press **Alt+Y** to retry failed text in the current view, even with auto-translate on. After HTTP 429, tabs sharing userscript storage pause new translations for the same provider until its `Retry-After` deadline. The userscript manager stores the deadline with the provider name or custom base URL. A missing or invalid header uses a 15-second wait. Requests already sent may still finish. Authentication, rate limit, server and connection errors have separate messages. [HTTP Retry-After](https://www.rfc-editor.org/rfc/rfc9110.html#section-10.2.3)
- API keys are stored by the userscript manager. The browser prompt keeps key entry out of the page DOM. Translation requires a browser and manager combination that can block redirects. The broad site match supports per-site opt-in, and the broad connection permission is used for custom endpoints.

Local signals cannot identify all unlabeled private or adult content on an enabled page. If a SPA keeps the old text when leaving a protected route, the script skips those existing text nodes until the page replaces them. A reload can also restore translation on the public route. Cross-tab cancellation depends on the userscript manager delivering storage changes. The script also checks the latest locally visible values before sending. Canceling a request cannot recall data the endpoint has already received.

## Development and regression tests

Edit [the userscript](viewport-translator.user.js) directly. The same file runs in the browser and ships to Greasy Fork without a build step.

- For a new site, register the host in `resolveSite` and keep selectors, path rules and element exclusions together in its adapter. Check both public and excluded content, including the site's consent scope.
- For a new provider, add an entry to `PROVIDERS` with its models, request builder, response reader and catalog handling. All providers share permission checks, transport and translation validation.

With Node.js 22 and the corresponding browser installed, run either command from the repository root.

```sh
node --test tests/privacy.test.cjs
VT_BROWSER=chromium node --test tests/privacy.test.cjs
```

The first command uses Firefox. Set `FIREFOX` or `CHROMIUM` to an executable path if needed. For Chrome, use `VT_BROWSER=chromium CHROMIUM=google-chrome node --test tests/privacy.test.cjs`. The suite uses real browser layout, DOM and navigation with temporary profiles, mock userscript storage and mock outbound requests. It calls no provider API. [GitHub Actions](.github/workflows/regression.yml) runs both browser jobs on pushes and pull requests.

Report bugs through [GitHub Issues](https://github.com/nobadwordss/viewport-translator/issues) with the site, browser, userscript manager and provider. Leave API keys and private page text out of reports.

## 한국어

**Reddit 같은 외국어 사이트를, 내가 고른 LLM으로 그 자리에서 번역해 읽습니다.**

스크롤해서 화면에 들어온 텍스트를 번역문으로 바꿉니다. LLM은 링크나 강조 표시 안의 단어도 같은 문단의 인접한 텍스트와 함께 읽습니다. 처음에는 모든 사이트에서 번역이 꺼져 있습니다.

- **API 키 없이 ChatGPT로 번역.** 요청을 확인하고 ChatGPT에 직접 복사한 뒤 답변을 원래 화면에 적용할 수 있습니다.
- **수동 또는 자동 번역.** **Alt+Y**로 자동 번역을 켜지 않고 현재 화면을 한 번 번역할 수 있습니다.
- **스크롤에 맞춰 번역합니다.** 텍스트 조각의 일부가 화면에 들어오면 해당 조각을 번역하므로 화면 밖의 인접한 단어도 함께 전송될 수 있습니다.
- **내 모델, 내 키.** OpenAI, Anthropic, Gemini, xAI, DeepSeek와 로컬 모델을 포함한 OpenAI 호환 API를 쓸 수 있습니다.
- **기본은 비공개.** 수동 번역을 실행하거나 사이트별 자동 번역을 켜기 전에는 번역 요청을 보내지 않습니다. 감지한 로그인·결제·메시지 화면은 건너뜁니다. 요청에는 쿠키와 페이지 주소를 별도로 첨부하지 않습니다. 번역할 본문에 적힌 URL은 제공자에게 전송될 수 있습니다.
- **PC와 모바일.** Firefox, Chromium 계열 브라우저, Android용 Firefox, iPhone·iPad의 Safari에서 동작합니다.

Greasy Fork에는 **화면 텍스트 번역기(Visible Text Translator)**라는 이름으로 올라가 있습니다.

### 설치와 사용

1. 최신 [Tampermonkey](https://www.tampermonkey.net/)를 설치한 뒤 [Greasy Fork에서 유저스크립트를 설치](https://greasyfork.org/ko/scripts/606658-visible-text-translator)합니다.
2. Tampermonkey 메뉴에서 **화면 번역 설정 → 일반**을 열고 번역 언어를 선택합니다. ChatGPT를 이용하려면 아래의 수동 번역 안내를 따르세요. API를 이용하려면 **API 및 모델**에서 제공자와 모델을 선택합니다. 키가 필요한 제공자는 **API 키 설정…**을 눌러 브라우저 대화상자에 입력합니다. 입력하는 키는 대화상자에 표시됩니다.
3. 설정을 저장한 뒤 **Alt+Y**를 누르거나 유저스크립트 메뉴에서 **현재 화면 한 번 번역**을 선택하면, 자동 번역을 켜지 않고 현재 화면만 번역합니다. 스크롤한 뒤나 새로 추가된 텍스트를 번역하려면 다시 실행하세요. 스크롤에 따라 계속 번역하려면 **이 사이트에서 자동 번역 켜기**를 선택하거나 **Alt+Shift+T**를 누릅니다. **Alt+T**는 두 방식 모두에서 원문·번역문을 전환하며, 원문 보기 중에는 진행 중이던 번역을 취소합니다. 수동 번역은 저장된 사이트 설정을 바꾸거나 다른 페이지로 이어지지 않으며, 사이트·경로 차단과 개인정보 보호 제외 규칙을 그대로 따릅니다. 이미 자동 번역을 켜 둔 경우에는 수동 실행 후에도 자동 번역이 유지됩니다.

웹사이트가 번역된 문단의 일부를 바꾸면 링크나 강조된 단어가 이전 문맥의 번역으로 남지 않도록 해당 문단을 원문으로 되돌립니다. 자동 번역은 화면에 보이는 수정된 문단을 다시 번역합니다. 수동 번역에서는 **Alt+Y**를 다시 누르세요. 수동 번역이 끝나면 새 번역 대상 탐색을 멈추고 선택한 문단의 편집 여부를 감시합니다.

Firefox에서는 권한이 있는 콘텐츠 스크립트로 요청을 보낼 수 있는 최신 [Violentmonkey](https://addons.mozilla.org/ko/firefox/addon/violentmonkey/)도 사용할 수 있습니다. Chromium 계열에서는 Tampermonkey를 사용하세요. 모바일에서는 [Android용 Firefox](https://addons.mozilla.org/android/addon/tampermonkey/) 또는 [iPhone·iPad용 Safari](https://www.tampermonkey.net/index.php?browser=safari&locale=en)의 Tampermonkey 메뉴에서 설정, 현재 화면 한 번 번역, 자동 번역 켜기·끄기, 원문·번역문 전환을 이용합니다.

설정 화면의 언어는 브라우저 설정을 따르며, 지원하지 않는 언어는 영어로 표시합니다. 설정에서 영어, 한국어, 일본어, 중국어 간체·번체 중 하나를 직접 고를 수도 있습니다. 번역 언어는 따로 설정합니다.

### API 키 없이 ChatGPT로 번역하기

1. 현재 사이트의 자동 번역을 끄고 **일반 → 저장 후 ChatGPT로 번역** 또는 유저스크립트 메뉴의 **ChatGPT로 번역…**을 선택합니다.
2. 미리보기에서 공유해도 되는 내용인지 확인합니다. **요청 복사 → ChatGPT 열기**를 누르고 새 대화에 붙여넣어 전송합니다. 클립보드 접근이 제한된 환경에서는 미리보기 내용을 직접 복사하세요.
3. JSON 답변 전체를 복사합니다. 원래 탭에서 스크롤하거나 새로고침하지 않고 **답변 적용**을 눌러 브라우저 대화상자에 붙여넣습니다. **Alt+T**로 원문을 다시 볼 수 있습니다. 화면 내용이 바뀌었다면 처음부터 다시 실행하세요.

이 수동 방식은 ChatGPT에 자동 로그인하거나 로그인 세션을 읽지 않으며 페이지 내용을 자동으로 전송하지 않습니다. 복사한 요청은 클립보드에 남을 수 있으며, 전송한 내용에는 ChatGPT의 데이터 설정이 적용됩니다. 스크립트는 요청 식별자와 조각 수, 현재 화면과 번역 허용 여부를 다시 확인합니다. 가져온 번역은 현재 탭에서만 유지하며 API 캐시와 사용량 집계에서 제외합니다.

### 설정 안내

- **일반**에서 번역 언어, UI 언어와 현재 사이트의 자동 번역을 설정합니다. **사이트 관리**에서는 경로 규칙을 편집하고 다른 사이트의 자동 번역 권한이나 차단을 검색해 해제할 수 있습니다. 저장해야 반영되며, 차단을 해제하면 이전에 허용했던 자동 번역이 다시 켜질 수 있습니다.
- **API 및 모델** 탭을 열면 키가 저장된 기본 제공자의 모델 목록을 조회합니다. **연결 테스트**는 페이지 본문을 보내지 않고 모델 목록 조회만 확인합니다. 번역 권한이나 결제 가능 여부는 확인하지 않습니다. API 키 변경은 즉시 반영됩니다.
- **개인정보**에서 영구 캐시를 설정하고 **사용량**에서 토큰과 캐시 통계를 확인합니다. 캐시 삭제와 사용량 초기화는 즉시 반영됩니다.
- **단축키**에서 기본 단축키 세 개를 각각 변경하거나 끌 수 있습니다. Alt 또는 Alt+Shift와 알파벳을 조합하며 브라우저나 운영체제의 예약 단축키와 충돌할 수 있습니다. 설정 탭 사이에서는 방향키와 Home, End로 이동할 수 있습니다.

### 비용은 얼마나 드나요?

요금은 제공자가 정하며 스크립트의 추가 요금은 없습니다. 요청 한 건에는 선택된 원문 최대 2,800자와 번역 지시문, JSON 형식 정보가 함께 들어갑니다. 탭 메모리 캐시와 선택적으로 사용하는 영구 캐시는 모두 번역할 조각의 순서와 해당 조각이 속한 원문을 확인합니다. API 요청 제한으로 대기하는 동안에도 일치하는 캐시가 있으면 번역문을 표시합니다. OpenAI의 기본 모델은 저가형인 `gpt-6-luna`입니다.

긴 글은 문장 끝을 우선해 최대 460자씩 나눕니다. 같은 요청 안에서 조각 순서와 원문 문맥이 모두 같은 문단은 한 번만 전송합니다. 한국어로 번역할 때는 한글로만 쓰인 문단을, 일본어로 번역할 때는 가나가 포함된 일본어 문단을 로컬에서 판별해 건너뜁니다. 한글과 영어가 섞인 문장이나 한자만 있는 문장처럼 판별하기 어려운 경우와 다른 번역 언어에서는 기존처럼 번역을 요청합니다.

실제로 얼마나 쓰는지는 **화면 번역 설정 → 사용량**에서 볼 수 있습니다. API가 토큰 사용량을 알려준 번역 응답의 요청 수와 입력·출력 토큰을 셉니다. 번역문을 페이지에 적용하지 못한 응답도 포함합니다. 여러 탭의 사용량을 합산해 최대 40개 모델을 개별 표시하고, 나머지는 **기타 모델**에 합산합니다. 사용량을 기록한 페이지마다 유저스크립트 저장소에 카운터가 생기며, **사용량 초기화**로 한꺼번에 지울 수 있습니다.

**최근 7일**에는 v0.7.1부터 사용 기록이 있는 날을 현지 날짜 기준으로 표시합니다. 일별 캐시 적중률은 화면에 표시한 번역 조각 중 메모리나 영구 캐시에서 불러온 비율입니다. 한 요청에서 새로 번역한 결과를 여러 곳에 표시한 경우는 모두 새 번역으로 셉니다. 표시한 조각이 없는 날은 ‘—’로 나타냅니다. **사용량 초기화**는 일별 통계와 누적 통계를 함께 지웁니다.

### 전용 규칙이 있는 사이트

대부분의 사이트에서 번역할 수 있으며, 아래 사이트는 따로 다듬은 규칙을 씁니다.

- **Reddit:** 게시물과 댓글. NSFW로 표시된 게시물은 건너뜁니다.
- **Phoronix:** 기사 제목과 요약, 리뷰 목록, 기사 본문.
- **[Arch Linux](https://archlinux.org/)와 [ArchWiki](https://wiki.archlinux.org/):** 뉴스, 패키지 설명, 위키 본문과 목차, 팁·주의 상자. 명령어와 패키지 이름, 버전, 매뉴얼 페이지 이름은 원문으로 유지합니다. 각 사이트에서 따로 켭니다.
- **[Amazon.co.jp](https://www.amazon.co.jp/):** 홈·세일 카드, 검색 결과의 상품명, 상품 설명과 공개 리뷰. 가격과 상품 식별번호는 원문으로 유지하며 계정·주문·주소·장바구니·결제 페이지는 제외합니다.
- **Bilibili**와 **Linux.do**
- **4chan:** 알려진 worksafe 게시판만.

### 개인정보 보호 설정

- **이 사이트 항상 차단**은 설정에서 해제할 때까지 유지되며 사이트 허용과 단축키보다 우선합니다. **다음 경로만 허용**과 **다음 경로 차단**에는 `/docs`, `/docs/members`처럼 한 줄에 경로 하나를 입력합니다. 하위 경로에도 적용하며, 허용 목록이 비어 있으면 사이트 전체가 대상입니다. 차단 규칙은 대소문자가 달라도 적용됩니다. 해시 기반 페이지에서는 해시 경로에 허용 규칙을 적용하고, 두 경로 중 하나라도 차단 규칙과 일치하면 번역을 막습니다.
- 기본 HTTPS 포트의 사이트 허용과 경로 규칙은 기존 사이트 범위를 따릅니다. 기본 호스트와 `www`, 데스크톱 Reddit의 별칭, 4chan 게시판의 별칭이 각각 같은 설정을 공유합니다. HTTP 및 기본값과 다른 포트는 주소별로 따로 허용해야 합니다. 영구 차단은 포트와 프로토콜에 관계없이 사이트 범위 전체에 적용됩니다. 모바일 Reddit과 Bilibili 설정은 각각 독립적입니다.
- DOM 감시, 텍스트 수집, 요청 전송 전에 현재 허용 상태, 경로, 로컬 개인정보 보호 신호를 확인합니다. 감지한 계정, 로그인, 결제, 채팅, 메시지 화면과 비공개 DOM 영역, 양식, 인증 정보로 보이는 텍스트를 건너뜁니다. Reddit에서는 표시된 NSFW 게시물을 제외하며, 게시물 상세 화면에서는 주소와 일치하는 게시물의 메타데이터를 확인한 뒤 댓글도 번역합니다. 4chan에서는 로컬 목록의 worksafe 게시판만 대상으로 삼고 인용 미리보기를 제외합니다. 분류에 외부 요청을 사용하지 않습니다. [Reddit 게시물 메타데이터](https://developers.reddit.com/docs/api/redditapi/models/classes/Post) · [4chan 게시판 분류](https://4chan.org/)
- **번역 캐시를 영구 저장**은 기본적으로 꺼져 있으며 v0.5.3에서 업데이트한 경우에도 같습니다. 꺼져 있으면 현재 탭의 메모리에서만 번역을 재사용합니다. 켜면 원문의 문맥과 번역 요청에 포함된 텍스트 조각의 순서가 일치할 때 최대 24시간 동안 번역을 재사용합니다. 0.6.3은 이전 형식의 캐시를 다음 정리 때 삭제합니다. 만료된 항목은 번역이 켜진 사이트에서 다음 정리가 실행되거나 직접 캐시를 삭제할 때까지 저장소에 남을 수 있습니다. 대부분의 일반 HTTP 페이지처럼 보안 해시를 사용할 수 없으면 탭 메모리만 사용합니다. **전체 번역 캐시 삭제**로 탭 메모리와 영구 캐시를 비울 수 있습니다. 영구 저장을 끌 때도 캐시를 비웁니다. 이후 영구 저장이 켜져 있으면 새 번역을 저장할 수 있습니다.
- 유저스크립트 관리자가 비공개 탭이 아니라고 확인한 환경에서만 실행합니다. Tampermonkey의 일반 탭 규칙이 적용되면 Firefox 컨테이너 탭도 제외됩니다. 시크릿 모드 감지는 브라우저와 유저스크립트 관리자가 탭 상태를 정확하게 전달하는지에 의존합니다. [Tampermonkey 탭 범위](https://www.tampermonkey.net/documentation.php?q=run_in) · [Violentmonkey 탭 정보](https://violentmonkey.github.io/api/gm/#gm_info)

### API 제공자와 전송 데이터

- OpenAI, Anthropic, Gemini, xAI, DeepSeek를 기본 지원합니다. OpenAI 호환 API를 사용하려면 **Custom**을 선택하고 Base URL과 모델 ID를 입력합니다. **모델 목록 새로고침**으로 모델을 조회할 수도 있습니다. 원격 API에는 HTTPS가 필요하며, HTTP는 `localhost`, `127.0.0.1`, `[::1]`에서만 사용할 수 있습니다. 커스텀 키는 선택 사항이며 입력한 Base URL에만 전송됩니다. v0.4.0에서 커스텀 API 키를 사용했다면 업데이트 후 다시 입력합니다.
- [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra)를 사용하려면 화면 번역 설정에서 **OpenAI → gpt-6.3-astra**를 선택하세요. 이 모델의 초기 추론 강도는 **low**, 응답 속도는 **표준**입니다. Fast를 선택하면 추가 요금이 발생합니다. 추론 강도를 선택할 수 없던 v0.6.6에서 이 모델을 저장했다면 v0.6.7에서도 **low**로 시작합니다.
- OpenAI의 **모델 목록 새로고침**은 Astra·Sol·Terra·Luna 계열의 새 세대와 날짜가 붙은 스냅샷을 인식합니다. 새 세대의 지원 옵션이 확인될 때까지 API의 기본 추론 설정을 사용합니다.
- 번역 요청에는 화면에 들어온 텍스트 구간과 번역 지시문, 모델 설정이 포함됩니다. 한 구간에 화면 밖의 인접 텍스트가 포함될 수 있습니다. 페이지 URL, 방문 기록, 입력값, 사이트 인증 정보는 별도 요청 필드나 헤더로 추가하지 않습니다. Tampermonkey의 백그라운드 요청과 Firefox에서 Violentmonkey로 보내는 요청 모두 쿠키를 제외하고 리디렉션을 차단합니다. 모델 목록을 조회할 때는 페이지 텍스트를 포함하지 않습니다. OpenAI, Gemini, xAI 요청은 `store: false`를 유지하며 요금과 데이터 보관 정책은 제공자에 따라 달라집니다. [Tampermonkey 요청 동작](https://www.tampermonkey.net/documentation.php?q=GM_xmlhttpRequest) · [Firefox의 권한 있는 요청](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts#xhr_and_fetch)
- 자동 번역 중에도 **Alt+Y**를 누르면 현재 화면에서 번역에 실패한 부분을 다시 시도합니다. HTTP 429를 받으면 유저스크립트 저장소를 공유하는 탭에서 같은 제공자로 보내는 새 번역 요청을 `Retry-After`에 지정된 시각까지 보류합니다. 유저스크립트 관리자는 대기 종료 시각과 함께 제공자 이름 또는 커스텀 API의 Base URL을 저장합니다. 헤더가 없거나 유효하지 않으면 15초를 기다립니다. 이미 전송한 요청은 완료될 수 있습니다. 인증·권한, 요청 한도, 서버 및 연결 오류를 구분해 안내합니다. [HTTP Retry-After](https://www.rfc-editor.org/rfc/rfc9110.html#section-10.2.3)
- API 키는 유저스크립트 관리자에 저장되며 키 입력은 페이지 바깥의 브라우저 대화상자에서 처리합니다. 리디렉션을 차단할 수 있는 브라우저와 관리자 조합에서 번역 요청을 보냅니다. 넓은 사이트 권한은 사이트별 허용을 지원하며, 외부 호스트 연결 권한은 사용자가 설정한 커스텀 API에 사용합니다.

로컬 URL과 DOM 신호로는 번역을 허용한 페이지에서 별도 표시 없이 나타나는 비공개·성인 콘텐츠를 모두 판별할 수 없습니다. SPA가 보호된 경로를 벗어난 직후 이전 화면의 텍스트를 유지하면 해당 텍스트는 페이지가 교체할 때까지 건너뜁니다. 공개 화면을 새로고침해 번역을 다시 시작할 수도 있습니다. 다른 탭의 변경은 유저스크립트 관리자가 전달하며, 전송 직전에도 현재 탭에서 확인 가능한 최신 값을 검사합니다. 요청을 취소해도 엔드포인트가 이미 받은 데이터는 회수할 수 없습니다.

### 개발 및 회귀 테스트

[유저스크립트](viewport-translator.user.js)를 직접 수정합니다. 별도 빌드 없이 같은 파일을 브라우저에서 실행하고 Greasy Fork에 배포합니다.

- 사이트를 추가할 때는 `resolveSite`에 호스트를 등록하고 해당 사이트의 선택자, 경로 규칙, 제외 조건을 한곳에 모읍니다. 공개 콘텐츠와 제외 대상, 사이트별 번역 허용 범위를 함께 테스트하세요.
- 제공자를 추가할 때는 `PROVIDERS`에 모델, 요청 생성, 응답 해석, 모델 목록 처리를 등록합니다. 전송 허용 여부 확인, 통신, 번역 결과 검증은 모든 제공자가 공유합니다.

Node.js 22와 해당 브라우저를 설치한 뒤 저장소 루트에서 실행합니다.

```sh
node --test tests/privacy.test.cjs
VT_BROWSER=chromium node --test tests/privacy.test.cjs
```

첫 명령은 Firefox용입니다. 필요한 경우 `FIREFOX` 또는 `CHROMIUM`에 실행 파일 경로를 지정하세요. Chrome에서는 `VT_BROWSER=chromium CHROMIUM=google-chrome node --test tests/privacy.test.cjs`로 실행합니다. 임시 프로필에서 실제 브라우저의 DOM, 레이아웃, 경로 이동을 사용하며 유저스크립트 저장소와 API 요청을 모의 처리합니다. 제공자 API에는 연결하지 않습니다. [GitHub Actions](.github/workflows/regression.yml)는 푸시와 풀 리퀘스트마다 두 브라우저에서 테스트를 실행합니다.

버그는 [GitHub Issues](https://github.com/nobadwordss/viewport-translator/issues)에 사이트, 브라우저, 유저스크립트 관리자, API 제공자와 함께 알려 주세요. API 키나 비공개 페이지 내용은 포함하지 마세요.

## License

[MIT](LICENSE)
