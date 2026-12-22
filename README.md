# Krilluminati

Tab completion for [Krillion](https://krillion.io/).

## Install

The built userscript runs entirely in Violentmonkey. No npm, local server, or background process is required to play or sync.

1. Install Violentmonkey.
2. [Install the userscript](https://raw.githubusercontent.com/Bean0-0/krilluminati/main/dist/krillion-io-helper.user.js) and replace any older copy.
3. Reload Krillion.

Suggestions and completions use lowercase. The local log preserves the original spelling.

## Community sync

**Community sync is on by default.** Newly logged scored answers, categories, sources, and tiers are shared publicly. No GitHub account or token is required. To turn it off, open Violentmonkey on Krillion and choose **Krillion: toggle community sync**.

Upgrades preserve explicit opt-outs and direct GitHub sync settings. If you never chose a setting, existing local answers stay private. Turning sync back on through the menu asks for confirmation to include your history. Turning it off leaves published entries in place.

The [submission endpoint](https://krilluminati-community.bnasse2000.chatgpt.site) accepts batches of up to 50 answers with one-time upload permits. Custom words, AI guesses, popularity counts, chat, room IDs, and player names stay out. Pending uploads resume on later visits.

The [GitHub workflow](https://github.com/Bean0-0/krilluminati/actions/workflows/community-answers.yml) is scheduled every 15 minutes. It merges reports into [community-answers.json](https://github.com/Bean0-0/krilluminati/blob/answer-data/data/community-answers.json). Community submissions are anonymous and unverified. The helper downloads the shared list when you enable sync or reload Krillion. Suggestions marked **community ?** have no verified score and never override known answers.

For AI suggestions, add an [OpenRouter API key](https://openrouter.ai/settings/keys) through the script's Violentmonkey menu. Only free models are used; availability and quotas vary.

## Controls

- **Tab / Shift+Tab** or **↓ / ↑**: cycle suggestions.
- **Enter**: submit normally. Nothing is submitted automatically.
- **Escape**: hide the panel. In Puffer it sits inside the chat box.
- **AI guesses**: request suggestions for the current category.
- **Add words**: save your own guesses.
- **Export log** (**Export** in chat): download the answer log, learned Puffer counts, and custom words.

**Daily and packs** show verified sheet answers by lowest score first, breaking ties with higher submission counts. If the Daily sheet is missing, the helper uses that day's public submission counts for the exact prompt. These entries are labeled **popularity only** and sorted by most submissions first. Counts alone cannot confirm acceptance or rarity. When neither source is available, the helper looks for historical samples. Only scored answers qualify for the rarest box.

**Puffer** combines samples, available sheets, and observed passes. Answers marked **Puffer ✓** were accepted during play. Other catalogs may differ. Within a score tier, answers seen more often rank higher. Reconnecting during the same page session does not count replayed passes again. The helper hides observed repeats, but joining mid-round can miss earlier answers.

**AI and custom guesses** are unverified. Automatic AI waits for pending sheet and popularity requests and runs once per unknown category. You can turn it off in the Violentmonkey menu.

## Answer log

The helper saves observed sheet answers and accepted Puffer passes in the current browser's IndexedDB. It records every prompt on a received sheet, including answers outside the visible list. Each prompt and source keeps one entry per normalized answer with the latest observed tier. Daily popularity entries carry a submission count and a null tier. Saved scored answers are available again on later visits. Clearing site data removes the local log.

### Direct GitHub sync for maintainers

This separate mode requires repository write access and disables community sync. Most players can leave the default settings in place.

1. [Create a fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new) with an expiration. Choose **Only select repositories**, select **Bean0-0/krilluminati**, and set **Contents** to **Read and write**. Leave other permissions at their defaults. See [GitHub's token guide](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens).
2. On Krillion, open the Violentmonkey menu and choose **Krillion: set/remove GitHub sync token**. Enter the token there. The script stores it in Violentmonkey and sends it only to the GitHub API.
3. Play as usual. The first batch creates the [answer-data branch](https://github.com/Bean0-0/krilluminati/tree/answer-data) if needed. The script merges scored answers into `data/learned-answers.json` on that branch. It leaves `main` and any local checkout untouched.

**This repository is public.** Anyone can see the synced prompt text, answer, source, and rarity tier. The game can influence which answers the helper observes. Custom words, personal submission counts, chat, player details, AI guesses, and popularity-only entries stay out. GitHub grants the token repository-wide Contents access, so keep the token private and install only trusted versions of the script.

Sync runs while a Krillion tab is open. Previously logged scored entries are included. The helper batches changes, limits attempts to once per minute, and retries after connection failures or concurrent updates. Pending work survives closing the tab. Check the suggestion panel for sync errors. Use the same menu command with an empty value to disable sync. This preserves local data and published history.

### Manual import

For an optional offline transfer into a development checkout, click **Export log** and run these commands from the project folder with the downloaded file's path.

```sh
npm run import:answers -- "path/to/krillion-answers.json"
npm run build
```

The importer also accepts older `krillion-puffer-learned.json` files. Repeating an import does not duplicate answers.

## Privacy

Your API key stays in Violentmonkey storage, not the game or repository. OpenRouter receives the category and answer-length limit—not chat, player names, or room details. The game page can trigger requests through the helper's bridge, so use a dedicated key. Requests are limited and cached locally; OpenRouter's provider privacy policies still apply.

## Development

Building from source and running the tests require Node.js 20 or newer and Python 3 on your PATH (`python` on Windows, `python3` elsewhere).

```sh
npm ci
npx playwright install chromium
npm test
```

`npm run build` writes the standard installable script to `dist/`. `npm test` rebuilds it, checks syntax, and runs the offline tests using local fixtures and a simulated GitHub API. The tests never publish answers.

Run `npm run test:community` on Node.js 24 to test the public submission handler and scheduled import against an in-memory SQLite database and a simulated GitHub branch.

Run `npm run test:live` after building to check the public Daily and Puffer pages. This separate integration test depends on the current site and data. AI responses and party events are mocked. The tests do not submit answers or join rooms.

For the real Firefox/Violentmonkey test, install `tests/requirements-firefox.txt` and run `python3 tests/firefox-extension.py --help` for setup options. It uses a temporary profile and mocked AI responses.

## Dataset

Historical samples: KrillionHQ (2026), [Krillion Daily Dive Dataset](https://github.com/StruggleYang/krillion-dataset), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Converted to prompt-indexed suggestions with normalized tiers and invalid entries removed. Samples are incomplete. License: [`data/LICENSE`](data/LICENSE).

Unofficial project; no affiliation or endorsement.
