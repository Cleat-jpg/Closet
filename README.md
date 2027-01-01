# AI Closet & Stylist (Free On-Device Edition)

A completely free, private, offline-capable digital closet and stylist web app. No paid API keys, no accounts, and no usage limits — everything runs right in your browser.

## What It Does
- **Clean product-shot cutouts**: Removes backgrounds on your device using [Transformers.js](https://huggingface.co/docs/transformers.js) with `onnx-community/ormbg-ONNX` (Apache-2.0) on WebGPU/WASM, automatically falling back to `Xenova/modnet` (Apache-2.0) if needed. Centers each piece on a light-gray tile with a soft shadow and keeps your original photo with a toggle. *(Note: background removal cleans up the backdrop, but cannot literally iron out fabric wrinkles.)*
- **Auto-tagging**: Extracts dominant garment colors from the photo and runs on-device CLIP zero-shot classification (`Xenova/clip-vit-base-patch32`, MIT license) for category, formality, season, pattern, and vibe. Every tag is editable.
- **Style me & Build**: Local stylist engine scores outfits on occasion, formality, weather & warmth, color harmony, pattern balance, your inspiration profile, recently worn items, and accessory stacking. Supports **Build around a piece**, **Change pieces**, **Restack / Take off** accessories, and **Honest take**.
- **Inspo**: Upload or paste inspiration photos, save a link to your Pinterest board, build an on-device style profile, and **Rebuild from my closet** using color, category, and CLIP image similarity.
- **Check**: Rule-based wardrobe gap analysis comparing your closet to a balanced capsule wardrobe and your inspo profile, with concrete **Buy / Stop / Keep** advice.
- **Plan & Demo mode**: Plan outfits on a calendar, track worn dates, explore with the built-in Demo closet, and export/import your full closet as JSON.

## Put It Online with GitHub Pages (Use on Your Phone)
1. Upload all files in this folder (`index.html`, `styles.css`, `app.js`, `manifest.webmanifest`, `sw.js`, `README.md`, and the icon files) to the **root** of your GitHub repository.
2. In your repository on GitHub, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Source: Deploy from a branch**.
4. Select branch **`main`** and folder **`/ (root)`**, then click **Save**.
5. Wait 1–2 minutes for GitHub Pages to publish your link (`https://<username>.github.io/<repo>/`).
6. Open that link on your phone and tap **Share → Add to Home Screen** (iOS) or **Install app** (Android) to use it like a native app.

## First-Visit Model Downloads & Phone Performance
The app works immediately with zero downloads for styling, browsing, color tagging, and gap checks. The first time you run on-device background removal or CLIP auto-tagging, your browser downloads and caches the quantized ONNX models once:
- **Background removal (`onnx-community/ormbg-ONNX`, quantized)**: ~42.3 MB (fallback `Xenova/modnet` quantized: ~6.3 MB).
- **CLIP auto-tagging & visual matching (`Xenova/clip-vit-base-patch32`, quantized)**: ~146 MB total (vision ~85 MB + text ~61 MB).

After that first download, models stay cached in browser storage and work offline.
- **Phone tips**: On older phones or mobile Safari/Chrome with tight memory limits, the first background removal or CLIP run can take 5–20 seconds. If a large model hits memory limits, the app automatically falls back to the lighter 6.3 MB `modnet` cutout model or instant color + heuristic tagging.

## Optional: Free Google Gemini API Key
You do **not** need any API key to use this app. If you'd like richer wording for outfit notes, Honest takes, gap summaries, or vision tag suggestions:
1. Create a free API key at [Google AI Studio](https://aistudio.google.com/apikey) (free tier has daily rate limits).
2. Open **Settings** in the app and paste your Gemini key (uses `gemini-3.6-flash` by default, or `gemini-3.5-flash-lite`).
3. If you hit a rate limit, go offline, or get an error, the app silently falls back to the local on-device engine.

## Privacy
Your photos, closet tags, outfits, and calendar live only in your browser's local storage and IndexedDB. Nothing is uploaded to a server. (If you choose to add an optional Gemini key, only the text or photo you explicitly ask Gemini to describe is sent to Google's Gemini API.)
