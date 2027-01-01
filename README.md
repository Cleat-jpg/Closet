# AI Closet & Stylist

One app that does everything from the reel: photograph your clothes, have AI "iron" each piece flat, build a digital closet with automatic tags, add an inspiration board of looks you like, pick where you're going and tap **Style me** to get a full outfit from your own clothes (shoes and accessories included), count how many outfits your closet can make, and see wardrobe gaps like "stop buying t-shirts". No separate ChatGPT, Claude or Pinterest steps.

It's a static web app (HTML, CSS and plain JavaScript, no build step). Your closet is stored on your device.

## Files

| File | What it is |
| --- | --- |
| index.html | The app |
| styles.css | Styling |
| app.js | All app logic, including the OpenAI calls |
| manifest.webmanifest, sw.js | Makes it installable and able to open offline |
| icons/ | App icons |
| README.md | This file |

## Try it right away (demo mode)

Open the app and tap **Load demo closet**. You get 22 illustrated sample pieces, 4 inspiration looks and simulated AI results, all labeled **Demo**. Demo mode needs no API key. Remove the demo items any time in Settings.

## Open it on a computer

- Easiest: unzip, then double-click `index.html`. It works straight from the folder in Chrome, Edge and Firefox.
- Or serve it locally, which also enables offline mode and installing:
  ```
  cd ai-closet
  python3 -m http.server 8000
  ```
  Then open http://localhost:8000 in your browser.

## Open it on a phone (iPhone or Android)

Phones generally won't run a web app properly straight out of a zip file. iPhone's Files app only previews HTML, and Android browsers often block local files or storage. The reliable way is to put the folder on a small web host and open the link:

1. Unzip `ai-closet.zip`.
2. Upload the `ai-closet` folder (the one containing `index.html`) to a static host. Free options include Netlify Drop (drag the folder onto app.netlify.com/drop), Cloudflare Pages, or GitHub Pages.
3. Open the https link the host gives you on your phone.
4. Install it like an app:
   - **iPhone (Safari):** tap Share, then **Add to Home Screen**.
   - **Android (Chrome):** open the menu, then **Install app** or **Add to Home screen**.

Your closet is saved in that browser on that phone. Use **Settings → Export backup** before switching phones or browsers.

## Add your OpenAI API key

1. Create a key at https://platform.openai.com/api-keys. API usage is billed separately from a ChatGPT subscription, and the account needs API credit.
2. In the app, tap the gear icon (Settings), paste the key, and tap **Save key**. **Test key** checks that it works and that the chosen models are available.
3. Add your clothes with **＋** (camera or upload). Each photo is tagged automatically. Tap **Iron it flat** on a piece, or **Iron N flat** to do every piece that doesn't have a flat render yet. You can also turn on "Iron new pieces flat automatically".

Models (change them in Settings if your account uses different ones):
- Tagging, styling, inspiration profile and gap analysis: `gpt-6-luna` through the Responses API (`POST https://api.openai.com/v1/responses`) with structured JSON output.
- Flat-lay renders: `gpt-image-2.5-flare` through the image edit endpoint (`POST https://api.openai.com/v1/images/edits`).

## Features

The app has six tabs: **Looks**, **Build**, **Closet**, **Inspo**, **Check** and **Plan**. Navigation is at the top on desktop and at the bottom on phones.

- **Looks:** outfit gallery showing how many outfits your closet can make. Switch between Gallery and Chart, filter by All / Saved / Worn, and choose layers. Tap the heart to save an outfit.
- **Outfit count:** Formula: (tops × bottoms + dresses) × shoes × (1 + outerwear) × (1 + accessories, bags and jewelry). It's a rough count of combinations.
- **Build:** choose an occasion (Everyday, Work, Dinner, Date, Errands, Flight, Workout) and weather (Hot, Mild, Cool, Rainy), add a description, and tap **Style me**. **Stop** cancels. You can turn **Use my Inspo board** on or off and choose a piece under **Build around a piece**. More options has additional occasions and a vibe. The AI picks only from your closet, by item ID.
- **Outfit detail:** open any outfit to save it, mark it **Wear today**, get an **Honest take**, change pieces, or **Restack** / **Take off** accessories.
- **Closet:** camera or multi-photo upload with a progress queue; search and filters. Tap a piece to edit its tags, switch between Original and Flat, re-tag, re-iron or delete.
- **Iron it flat:** AI turns each photo into a clean, ironed flat-lay product shot on a plain background. The original photo is kept.
- **Auto-tagging:** category (top, bottom, dress, outerwear, shoes, bag, accessory, jewelry, other), colors, pattern, material, formality, seasons and warmth.
- **Inspo:** save a link to your Pinterest board, upload or paste screenshots of looks, or paste an image link. **Rebuild from my closet** recreates a look from clothes you own. Analyzing your style extracts your palette, silhouettes and vibe. Pinterest links often can't be loaded by a web app because of browser restrictions; screenshots always work.
- **Check:** AI gap analysis (what's over-represented, what's missing, and 3–5 specific buy / stop / keep suggestions) and honest takes on outfits.
- **Plan:** calendar of worn and planned outfits.
- **Backup:** Settings → Export backup / Import backup (one JSON file with images; the API key is never included).

## Rough costs

Prices change, so check https://developers.openai.com/api/docs/pricing. As of January 2027:
- `gpt-6-luna`: $0.10 per million input tokens and $0.50 per million output tokens. Tagging one photo, styling one outfit or one gap analysis costs a small fraction of a cent to a few cents.
- `gpt-image-2.5-flare`: image input $8 and image output $30 per million tokens. Flat renders are the most expensive step, and higher quality costs more. Use "low" quality in Settings for cheaper drafts.

For a closet of about 40 pieces, expect the flat renders to be the bulk of the cost.

## Privacy

- Your API key is stored only in this browser's local storage on your device. It never leaves the device except in requests sent directly from your browser to OpenAI (api.openai.com). Remove it on shared devices.
- Photos, tags, inspiration images and outfits are stored only in your browser (IndexedDB). Nothing is uploaded anywhere except the photos and closet details sent to OpenAI when you use an AI feature.
- The app has no analytics and no server of its own.
