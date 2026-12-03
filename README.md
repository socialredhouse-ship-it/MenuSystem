# Red House Catering — Server

Node/Express API backed by Supabase, deployed on Render.

## Pages
| URL | File | What it is |
|---|---|---|
| `/` | `frontend/index.html` | Landing page (link in bio): logo, text, 4 s autoplay video, MENU / المنيو / 菜单 buttons. One 9:16 screen, dark only. |
| `/menu` (or `/menu-page.html?lang=ar`) | `frontend/menu-page.html` | Logo + single poster image (9:16, no video, no language boxes) sized so logo + poster always make exactly one screen height on every device (the poster box takes `100svh` minus the logo bar; the whole image is fitted into it by width or height, never cropped, and the rest of the box is black), with a round down-arrow button in its bottom-left corner (bottom-right in Arabic / Urdu; icon only, tap to jump to the menu), then straight into the nine scrolling category boxes (left to right, incl. Dine In and Outside Catering; swipe on touch, drag or mouse wheel on desktop), items and basket. Language is carried over from the landing page. The scrolling Special (video) section is commented out for now (planned to return in about 3 months): its HTML is wrapped in a comment and its script lines start with `//~ `; nothing is loaded and `/api/special` is not requested. To bring it back, remove the HTML comment wrapper ("SPECIAL SECTION PAUSED"), strip every `//~ ` prefix, and delete the two code lines marked `SPECIAL-PAUSED` (the replacement `Promise.all` line that leaves out `loadSpecialData()`, and the empty `scheduleLive` stand-in). Menu items are 3-layer cards, see below. |
| `/homepage.html` | Redirects to `/menu` | The previous single-page app has a retired checkout; old links now open the active menu and payment flow. |

Images to replace with the high-resolution originals (same file names): `frontend/images/page1-logo.png` (A) and
`frontend/images/page2img.jpeg` (D). Text B is in `index.html` (`.sec-b`).

## 1. Set up the database
Run these four files in Supabase → **SQL Editor** → New query, **in this order** (all are safe to re-run; a database that is already set up does not need them again):
1. `db/01_tables.sql` — **tables**: categories, menu items (with the card image, layout, display order columns), profiles, orders, order items, carts, site settings and the Special section tables.
2. `db/02_relations.sql` — **relations**: foreign keys between the tables, indexes and uniqueness (including the unique dish display order), the public order number (`RH-YYMMDD-NNNN`, e.g. `RH-260928-0042`, built by a database trigger; admin can search by it with `GET /api/admin/orders?q=RH-2609` for a month or `?date=2026-09-28` for a day), and row-level security.
3. `db/03_menu_and_categories.sql` — **menu**: the nine category boxes and the 17 dishes (actual prices, display order 1–17, images). Re-running it resets those 17 dishes (matched by English name) to this data; dishes added in the admin and picture position settings are left alone.
4. `db/04_site_data.sql` — **site data**: contact phone numbers, address and map link, and the menu texts / language font settings ("This meal automatically includes" text in four languages, Arabic +2 px). Values already saved from the admin are never overwritten.

The old numbered scripts (`01`–`14`) were merged into these four on 13/10/2026.

### 13/10/2026 menu update
- **Dish order** — the menu page default sort is now *Menu order* (new first option of the sort box), following `display_order`. Set it per dish in Admin → Menu items → *Display order (unique)*; a number already used by another dish is refused and names that dish. Empty on a new dish = added at the end; dishes without a number are listed last. The *Most Popular* box keeps its best-sellers-first order.
- **Prices** — shown without trailing zeros (39, not 39.00) on the menu, cart and WhatsApp message. A price with real cents keeps two decimals (39.50). The stored prices are not changed by the page code: they come from `db/03_menu_and_categories.sql` (the actual prices) or from Admin → Menu items.
- **"This meal automatically includes" text** — now *Seaweed Soup, Fried Egg Rice, Noodles, Salad & Water* in English, Arabic, Urdu and Chinese (the Arabic, Urdu and Chinese texts are drafts to be confirmed by a native speaker). Each language can be edited in Admin → Menu design → *"This meal automatically includes" text*; an empty box falls back to the built-in text. The title line is unchanged. From 16/10/2026 it shows only on dishes marked as a meal (see below).
- **Font size per language** — every text size on the menu page gets a per-language extra size (`--lang-add`, in px). Arabic starts at +2 px; change it, and pick a font per language, in Admin → Menu design → *Language font and size*. Both are stored in `site_settings` (key `menu_design`, no new SQL).

### 16/10/2026 admin update (client points 2 to 8)

**One-time setup (developer).** In Supabase → **SQL Editor** run `db/01_tables.sql` once (safe to run again). It adds the new columns to `menu_items` and, the first time only, ticks "meal" on the Beef, Chicken and Shrimp Meal dishes. Do **not** re-run `db/03_menu_and_categories.sql` on the live database (it resets the 17 dishes); it is only for new installs and now also sets the meal flag. Run the SQL first, then deploy the code.

**How to read the numbers.** Every number box has a normal value, shown in the instructions below. Plus numbers move a thing right or down, minus numbers move it left or up, and 0 means "the normal place". In Arabic and Urdu the card is mirrored, so left and right moves of the price and the button are mirrored too, and the dish looks the same in every language. Always look at **Live menu preview** (top right of the form) while you type. The settings of a dish are saved only when you click **Save menu item** (or **Create menu item** for a new dish).

#### Point 2: Set the price position on the white card
1. Click **Menu items** in the left menu.
2. Find the dish and click **Edit**.
3. In **Text style** for the selected language, find **Food price**. Use the language buttons above the name fields to switch languages.
4. Set **Move left / right (%)** and **Move up / down (%)** from -50 to 50. 0 = the normal place under the name. Set each language separately if the price should stay in the same place in every language.
5. Look at **Live menu preview**. When it looks right, click **Save menu item**.
6. Refresh the menu page to see it.

An empty position uses the normal place unless the dish has an older shared price offset, which remains as a fallback. Set 0 to override that fallback and return the price to its normal place. If the price disappears, it is hidden behind the dish picture; type a smaller number to bring it back.

#### Point 3: Make the Add to cart button bigger or smaller, or move it
1. **Menu items** → **Edit** next to the dish.
2. Scroll down to the box **Add to cart button**.
3. **Size (%)**: 100 = normal, 150 = one and a half times bigger, 50 = half the size.
4. **Move left / right (%)** and **Move up / down (%)**: numbers from -50 to 50, 0 = the normal place (bottom corner).
5. Click **Save menu item**.

#### Point 4: Change the dish picture and the white card
1. **Menu items** → **Edit** next to the dish.
2. To change the **dish picture**, select the language above the name fields, then use the **Food picture** controls in that language's design:
   - **Size (%)** makes the whole dish bigger or smaller (100 = normal).
   - **Width only (%)** makes the dish wider or thinner and does not change its height (100 = normal; the dish is stretched, so keep it near 100 for a natural look).
   - **Height (%)** changes the visible food image height (90 = normal).
   - **Move left / right (%)** and **Move up / down (%)** move the dish (0 = normal place).
   - Each language has independent food picture settings. Applying one language's design to all items does not change the other languages.
3. To change the **white background with the text**, use the box **White card (name and price)**:
   - **Width (%)**: bigger = wider white card and less room for the picture on the left (67 = normal; from 40 to 85).
   - **Height (%)**: 100 = the card covers the full height (from 60 to 100).
   - **Color**: the color of the white card.
4. Click **Save menu item**.

The box **Background picture** controls the photo behind the dish (size and position). Only the part that is not covered by the white card can be seen.

#### Point 5: Outline around the category boxes (any color)
1. Click **Menu design** in the left menu.
2. Scroll down to **Category boxes: outline**.
3. Tick **Show a colored outline**.
4. Click **Outline color** and choose any color. Set **Outline thickness (px, 1 to 4)**.
5. Click **Save style settings**, then refresh the menu page.

The outline is the same for all category boxes (Beef Meal, Chicken Meal ...). To go back to the thin grey line, untick **Show a colored outline** and click **Save style settings**.

#### Point 6: "This meal automatically includes" only on the meals
The text (soup, salad, rice, noodles and water) now shows only on dishes that are marked as a meal.
1. **Menu items** → **Edit** next to the dish.
2. Tick or untick **This dish is a meal (shows "This meal automatically includes")**.
3. Click **Save menu item**. For a new dish, tick it before you click **Create menu item**.

After the setup above, the dishes in Beef Meal, Chicken Meal and Shrimp Meal are ticked and all other dishes are not. To change the words of the text itself: **Menu design** → "This meal automatically includes" text → **Save language settings**.

#### Point 7: Cancelled orders (delete or keep)
1. Click **Orders** in the left menu.
2. On the order, choose **Canceled** in the status list. It saves by itself.
3. The button **Delete order** appears next to the status list. Click it and confirm to delete the order for good. It cannot be brought back.
4. To keep the order for reference, do nothing. Cancelled orders stay in the list. Click the filter button **Cancelled** at the top of the page to see only the cancelled orders.

Only cancelled orders can be deleted. The server refuses to delete any other order.

#### Point 8: Make text bold
1. Click **Menu design** in the left menu and scroll down to **Bold text**.
2. Tick a text to make it bold, untick it to make it normal: **Dish name on the card**, **Price on the card**, **Add to cart button**, **Category boxes**, **Dish description (pop-up)**, **"This meal automatically includes" text (pop-up)**.
3. Click **Save style settings**, then refresh the menu page.

Until you save, the menu page keeps its old look (dish name, price, Add to cart button and category boxes bold, the other two normal).

To make **only some words** bold, type two stars before and after them, for example `**Seaweed Soup**`. This works in the dish description (**Menu items** → **Edit** → Description) and in the "This meal automatically includes" text (**Menu design**).

#### Developer notes (16/10/2026)
- New `menu_items` columns: `food_width`, `card_width`, `card_height`, `price_x`, `price_y`, `add_scale`, `add_x`, `add_y`, `includes_meal` (all empty = the old look; `includes_meal` defaults to false). Validation ranges are in `routes/admin.js` (`layoutFields`).
- The menu page sets them as CSS variables on each card (`--food-width`, `--card-w`, `--card-h`, `--price-x/y`, `--add-x/y`, `--add-scale`). X offsets of the price and button are multiplied by `--dir` (-1 in right-to-left languages). `food_x` is not mirrored (unchanged from before).
- If the API does not return `includes_meal` (database not updated yet), the pop-up behaves as before and shows the text on every dish.
- Category outline and bold settings are stored in `site_settings` (key `menu_design`: `chip_outline_color`, `chip_outline_width`, `bold`), no new table. Route: `PUT /api/admin/design/style`. The menu page applies them as `--chip-line`, `--chip-line-w` and `--bold-*` variables.
- `DELETE /api/admin/orders/:ref` deletes a cancelled order (its items are removed by the database).
- Checked in a headless browser with a mocked API (English and Arabic): moved/resized card, mirrored offsets, meal-only box, bold stars, outline, Delete order only on cancelled orders, edit form values.

### 17/10/2026 text styles per language + card border

**One-time setup (developer).** Run `db/01_tables.sql` in Supabase → SQL Editor once (safe to run again). It adds the column `menu_items.card_style` (jsonb). Run the SQL first, then deploy the code. Until the SQL is run, everything keeps working; saving a dish that uses the new styles shows "The database has no card_style column yet".

**What the admin can set for each dish** (Admin → Menu items → Edit):
- **Text style box for English, Arabic and Chinese** (follows the language buttons above the name fields). For **Food name** and **Food price**: Font, Size (%), Color, Move left / right (%), Move up / down (%). Hindi is not a menu language in this app, so it has no box.
- **White card box**: *Card color* (as before) plus Font, Size (%), Border width (px, 0 hides the line) and Border color. Card Font is the fallback for the name, price and Add to cart button. Card Size scales the name and price; language-specific name/price fonts replace the card font, while their Size multipliers compound with Card Size.
- **Bold text** in Menu design changes font weight independently of the per-item font, size, color and position settings. Per-item card Size and language-specific name/price Size are multipliers, so the percentages compound.
- Empty style boxes (or the **Normal** button next to a color) use the normal look. An empty price-position field falls back to an older dish's shared offset, if present. A language box only affects the menu when it is shown in that language; set price position in that language's **Food price** style box.
- Older dishes keep their shared price position as a fallback; a position set in a language's **Food price** style box takes precedence for that language.
- Size 100 = normal; 50 to 250 allowed. Moves are -50 to 50 and mirrored in Arabic like the existing price / button moves. Fonts: Poppins, Cinzel, Cormorant Garamond, Georgia, Arial, Noto Naskh (Arabic), Noto Nastaliq (Urdu), Noto Sans SC (Chinese), and the uploaded custom font.
- **Live menu preview** shows the language you selected, so switch language and watch it change.

**Display order warning.** Typing a display order number that another dish already has now shows a red warning right under the field (naming that dish and the next free number), outlines the box in red and stops the save. A note under the field explains the rule. The server still refuses it with 409 as before. Editing a dish never warns about its own number.

**Developer notes.** `card_style` shape: `{ card:{font,size,border_w,border_color}, en|ar|zh:{ food:{scale,width,height,x,y}, name:{font,size,color,x,y}, price:{font,size,color,x,y} } }`, validated in `routes/admin.js` (`cardStyleValue`) and re-checked by the renderers, which set `--cs-*` CSS variables for the language being shown. Existing shared food layout columns remain fallbacks for dishes without language-specific overrides. `GET /api/menu` already returns `card_style` (`select *`). Also fixed: switching the language buttons in the dish form did not refresh the live preview (`form.id` was the hidden `id` input).

### Auto-translate (Arabic + Chinese)
In Admin, **Menu items**, **Categories** and **Menu design → "This meal automatically includes" text** have an **Auto-translate from English (Arabic + Chinese)** button. Type the English text, press the button, and the Arabic and Chinese boxes are filled in. **Nothing is saved by the button**: read the text, fix anything wrong, then press the normal save button. If Arabic or Chinese text is already there, you are asked before it is replaced. Urdu is not translated (it is hidden in the admin).
- Needs `GEMINI_API_KEY` in the server's environment (Render → Environment). Get a key in Google AI Studio. The free tier is enough for a menu this size; on the free tier Google may use the text sent to improve its products, so only menu text is sent (never customer data).
- `POST /api/admin/translate` — `{ "texts": { "name": "Kung Pao Chicken" } }` → `{ "translations": { "name": { "ar": "...", "zh": "..." } } }`. Admin only, up to 10 texts of 600 characters, 30 calls a minute. The code is in `db/translate.js`.
- Machine translation can be wrong (especially Arabic wording for dishes), so have an Arabic and a Chinese reader check new dishes.

### Category boxes (menu page)
*(Current order after `db/03_menu_and_categories.sql`: Beef Meal, Chicken Meal, Shrimp Meal, Tofu, Dumpling, Rice Noodles, Side Orders, **Most Popular**, Dine In, Outside Catering. The paragraph below describes the earlier nine-box version.)*
The category dropdown is now one horizontally scrolling row of nine boxes, in this order: Beef Meal, Chicken Meal, Shrimp Meal, Tofu Noodle, Soup Rice, Salad Appetizer, **Most Popular**, Dine In, Outside Catering. Nothing selected shows every dish; tap a box to filter and tap it again to clear. *Most Popular* is not a database category: it lists the 8 best-selling dishes (`POPULAR_COUNT` in `menu-page.html`). *Dine In* and *Outside Catering* are normal categories and start empty — give dishes to them in Admin → Menu items (a dish belongs to one category). The Arabic / Urdu / Chinese names of those two are drafts to be confirmed by a native speaker.

### Menu page poster (editable in admin)
The image at the top of `/menu`, under the logo, is set in Admin → **Menu poster**: upload a PNG, JPG or WEBP, replace it any time, or press *Use default poster* to go back to `frontend/images/page2img.jpeg`. Use it for the current offer. The banner fits the page width and its height follows the image itself, so any ratio works and nothing is cropped. Files under 4.5 MB are stored as uploaded; larger ones are converted to JPG automatically (the `videos` bucket has a 5 MB limit). The file is stored at `poster/menu-poster-<time>.<ext>` in the `videos` bucket and described in `site_settings` (key `menu_poster`, needs `db/06_site_settings.sql`; no new SQL). The server puts the image URL straight into the menu page HTML (`/menu` and `/menu-page.html`), so there is no flash of the old poster, and falls back to the default if nothing is set. Routes: `GET /api/poster` (public), `POST /api/admin/poster` (field `image`), `DELETE /api/admin/poster`.

### Background music (index + menu pages)
Admin → **Music** sets one track per page (landing page `index`, and `menu`). The file is converted to a 96 kbps MP3 (first 5 minutes, looped), stored in the `videos` bucket at `music/index.mp3` / `music/menu.mp3`, and described in `site_settings` (key `music`, needs `db/06_site_settings.sql`). Each track can be switched off without deleting it, replaced, or removed.
On the public pages `frontend/music.js` adds a small music button (bottom-left on the landing page, in the floating buttons on the menu page). Browsers block sound until the visitor taps, so playback starts straight away when the browser allows it, otherwise on the first tap. The visitor's on/off choice is remembered (`localStorage` key `redhouse_music`) and shared by both pages. No track set = no button.

### Menu cards (3 layers)
Each menu item on `/menu` is a short 2.5:1 card built from three layers:
1. **Background** — `bg_image_url`, fills the card (the left third shows; no image = the same dark brown on every card).
2. **Card** — the parchment panel covering the right two thirds: item name, price and an *Add to cart* button.
3. **Food PNG** — `food_png_url`, a transparent PNG right-aligned against the card edge and drawn over both the background and the card.

Both images are set per item in Admin → Menu items. If an item has no food PNG, its normal image (`image_path`) is used in layer 3, so existing items keep working. Tapping the card opens the item; *Add to cart* adds one. The look is tuned by `--card-w` (default `66.6667%`) and `--food-overlap` (default `20%`) on `.row` in `frontend/menu-page.html`.

### Food image sizes (what to upload)
Measured from the card layout at its widest (448 px card, so 2.5:1 = 448 x 179 px):
| Image | Shown on the card | Upload | Format / weight |
|---|---|---|---|
| **Food PNG** (layer 3) | up to 239 x 161 px; the item pop-up shows it ~340 px tall | **1200 x 1200 px**, tightly cropped cutout, transparent background | PNG or lossless WebP, ideally under 500 KB (max 5 MB) |
| **Card background** (layer 1) | 149 x 179 px strip (5:6 portrait); the pop-up shows it full width | **1080 x 1296 px** (5:6) | JPG or WebP, quality ~80, under 250 KB |
Sharp on 3x phone screens needs about 3x the displayed size, which is what these numbers give. More pixels than this only makes the page slower.
Uploads now keep the original file: the server stores ImgBB's `url`, not `display_url` (the resized viewer copy).

### Homepage video storage
Create a **public** Supabase Storage bucket named `videos` with a **5 MB maximum file size**.
The **hero** clip (landing page) is trimmed to **4 seconds**, muted and re-encoded without shrinking
(max 720 px wide, faststart MP4); its first frame is stored as the poster (`homepage/hero.jpg`) and shown
until the video loads. The bundled default is `demo/hero.mp4` + `demo/hero-poster.jpg`.
Category clips are converted to 360p H.264 at 30 fps with every frame keyframed and trimmed to 10 seconds.
Encoded files at 4.5 MB or larger are rejected. The hero is stored at
`homepage/hero.mp4`; category clips use `special/<category-key>.mp4`. Special food selections
are saved as references to existing menu item rows, not copied names. New categories appear
automatically and can be configured from Admin → Banner.

### Making someone an admin
There's no signup flow for staff — just flip the flag on an existing account, in
Supabase's SQL Editor:
```sql
update profiles set is_admin = true where id = '<their-auth-user-uuid>';
```
Find the UUID in **Authentication → Users**. They can then sign in at `/admin` with
their normal email/password.

## 2. Get your Supabase keys
Project → **Settings → API**:
- `Project URL` → `SUPABASE_URL`
- `service_role` secret key → `SUPABASE_SERVICE_ROLE_KEY` (⚠️ never expose this in frontend code — server-side only)
- `anon` `public` key → `SUPABASE_ANON_KEY` (used only to verify login credentials on an isolated client — see `db/supabase-auth-client.js`)

## 3. Environment variables
```bash
cp .env.example .env
```
| Variable | Required | Purpose |
|---|---|---|
| `SUPABASE_URL` | yes | Your project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Server-side only, bypasses RLS |
| `SUPABASE_ANON_KEY` | yes | Used only to verify login credentials on a client isolated from the service-role one (prevents a logged-in user's session from leaking into other requests) |
| `IMGBB_API_KEY` | no | Optional backup for admin menu image uploads. Images are stored in the Supabase `videos` bucket under `menu/`; Imgbb is only tried if that fails. Never exposed to the browser |
| `PORT` | no (default 3000) | Local port |
| `APP_URL` | yes | Used for the keep-alive pinger **and** as the base for the password-reset redirect link (see below) |
| `ALLOWED_ORIGINS` | recommended | Comma-separated list of origins allowed to call this API cross-origin, e.g. `https://your-service.onrender.com,https://yourdomain.com`. Falls back to `APP_URL` alone if unset. Requests with no `Origin` header (curl, same-origin page loads) are always allowed regardless. |
| `BRANCH_NAME` | no (default "Red House Trading") | Shown in the WhatsApp message and checkout screen |
| `DELIVERY_FEE` | no (default `20`) | Initial delivery fee before it is saved in Admin → Delivery. The saved admin setting is used by `POST /api/orders` and `GET /api/config` |
| `DELIVERY_FEE_ENABLED` | no (default enabled) | Initial switch for charging a delivery fee before it is saved in Admin → Delivery (`0` disables the fee) |
| `MOYASAR_PUBLISHABLE_KEY` | yes for online payments | Public `pk_test_...` or `pk_live_...` key. The frontend uses it to load Moyasar's secure payment form |
| `MOYASAR_SECRET_KEY` | yes for online payments | Secret `sk_test_...` or `sk_live_...` key. Server-side only; used to retrieve and verify completed payments |
| `MOYASAR_WEBHOOK_SECRET` | yes for webhooks | Must exactly match the webhook's **Secret Token** in Moyasar. Moyasar sends it in the JSON body's `secret_token` field; keep it secret |
| `PAYMENT_DEBUG` | no (default on) | Prints payment-flow diagnostics without logging payment keys or customer data. Set to `0` to silence them |
| `CURRENCY` | no (default `SAR`) | ISO currency code used for Moyasar payments and order verification |
| `GEMINI_API_KEY` | no | Turns on the admin **Auto-translate from English** buttons (Gemini API, server-side only). Without it the buttons show "GEMINI_API_KEY is not configured on the server." and everything else works as before |
| `GEMINI_MODEL` | no (default `gemini-flash-lite-latest`) | Gemini model used for translation. `-latest` follows Google's newest Flash-Lite; set a fixed name here if you want it to never change |
| `MAP_TILE_URL`, `MAP_TILE_ATTRIBUTION` | no | Map pictures for the admin pin picker and the tracking page. Default is free OpenStreetMap tiles, fine for light traffic. To switch to another provider's free tier, set a raster tile URL with `{z}/{x}/{y}` and the credit text it requires. Served to the pages via `GET /api/config` |
| `GOOGLE_MAP_API` | no | Google Maps JavaScript API key for the checkout maps. When configured, Google Maps is the default base layer and the map selector offers Google Maps and satellite; if Google Maps fails, checkout switches back to the street-map fallback. The key is necessarily sent to the browser, so enable Maps JavaScript API and restrict the key to your website's HTTP referrers in Google Cloud |
| `GEOAPIFY_API_KEY` | no | Geoapify key for the internal English-map layer. That layer is not currently offered in the checkout map selector. The key is sent to the browser through `GET /api/config`, so restrict it to your domain in the Geoapify dashboard |
| `ROUTING_URL` | no (default `https://router.project-osrm.org`) | OSRM-compatible server used to draw the road route. The default is a free shared demo server (cached here, so it is only asked once per route); point this at your own OSRM or a hosted one if traffic grows |
| `GEOCODER_USER_AGENT` | no | Identifies this site to OpenStreetMap's address search (their usage policy asks for it). Default is built from `APP_URL` |

## 4. Supabase Auth setup for password reset
The app uses Supabase Auth's built-in "send password recovery email" flow — no separate
email service needed, but Supabase's dashboard needs to know where to send people back to:

1. Supabase dashboard → **Authentication → URL Configuration**.
2. Set **Site URL** to your deployed `APP_URL` (e.g. `https://your-service.onrender.com`).
3. Add `https://your-service.onrender.com/reset-password.html` to **Redirect URLs**
   (this is `${APP_URL}/reset-password.html` — must match exactly, including protocol).
4. If testing locally, also add `http://localhost:3000/reset-password.html` here, and set
   `APP_URL=http://localhost:3000` in your local `.env` while testing.
5. **Authentication → Providers → Email** must be enabled (it is by default).

Flow: person taps "Forgot password?" in the profile panel → enters their email →
`POST /api/auth/request-password-reset` triggers Supabase's recovery email → the email
links to `/reset-password.html#access_token=...&type=recovery` → that page reads the
token from the URL and posts a new password to `POST /api/auth/reset-password`, which
verifies the token and updates the password via the service-role admin API. No anon key
or client-side Supabase SDK is needed anywhere in this flow.

**Note:** Supabase's built-in email sending has a low rate limit and uses a shared
sender domain — fine for testing, but for production traffic, configure a custom SMTP
provider under **Authentication → Settings → SMTP Settings**.

## 5. Run locally
```bash
npm install
npm run dev
```
Test:
```bash
curl http://localhost:3000/health
curl http://localhost:3000/api/config
curl http://localhost:3000/api/categories
curl "http://localhost:3000/api/menu?category=beef&sort=price"
```

## 6. Deploy to Render
1. Push this folder to a GitHub repo.
2. Render → New → Web Service → connect the repo.
3. Build command: `npm install`
4. Start command: `npm start`
5. Add all the environment variables from section 3 in Render's dashboard.
6. Deploy. Your API (and the frontend, served statically) will be at `https://your-service.onrender.com`.

### Moyasar payment setup
1. In the Moyasar dashboard, copy the **test** publishable and secret keys into `MOYASAR_PUBLISHABLE_KEY` and `MOYASAR_SECRET_KEY` (local `.env` or your host's environment settings, such as Hostinger's Node.js app variables). Keep the secret key server-side; only the publishable key is sent to the browser.
2. Run `db/06_moyasar_payments.sql` once in Supabase → SQL Editor to add the payment ID and private payment-reference columns with their uniqueness constraints.
3. Set `MOYASAR_WEBHOOK_SECRET` in the server environment and enter the exact same value in Moyasar's webhook **Secret Token** field. Register `https://<your-domain>/api/orders/payment/webhook` as a **POST** webhook. Moyasar includes the token as top-level `secret_token` in the JSON body. When verifying the webhook, the server logs the code from `data.verification_code` and responds successfully; enter that code in Moyasar within 30 minutes. `APP_URL` and `ALLOWED_ORIGINS` do not control server-to-server webhook delivery. Moyasar's **Allowed IPs** are for outbound calls made by your server using its Moyasar secret key: allowlist the Hostinger server's public outbound IP for the matching test/live environment, not the website URL or Moyasar's webhook sender IP. The webhook is only a notification; for payment events, the server still fetches the payment from Moyasar and verifies its order reference, amount and currency before updating the order.
4. Test checkout over HTTPS (or with Moyasar test keys), including the return from any 3-D Secure challenge. Verify the order shows as paid in Admin before switching both keys to their live versions. Do not accept live payments until the Moyasar account and payment methods are enabled.

The menu uses Moyasar's JavaScript Payment Form. Card details are submitted directly from the browser to Moyasar and never pass through this server. The server retrieves each returned or webhook-notified payment using the secret key and checks its status, amount, currency, and order reference before updating the order. `MOYASAR_PUBLISHABLE_KEY` and `MOYASAR_SECRET_KEY` must both be test keys or both be live keys; startup logs report missing or malformed configuration without printing key values.

The delivery fee can be enabled or disabled and edited in **Admin → Delivery**. Changes are saved in the existing `site_settings` table and immediately affect new orders and the public checkout configuration; pickup remains free.

## API
**Public**
- `GET /health`
- `GET /api/config` — `{ whatsappNumber, branchName, deliveryFee, deliveryFeeEnabled, currency, moyasarEnabled, moyasarPublishableKey }`, read by the frontend instead of hardcoding these. `whatsappNumber` = Admin "orders" number, else Admin WhatsApp number 1. Only the Moyasar publishable key is public.
- `GET /api/track/:orderNumber` — slim order status for the tracking page (no name/phone/address). Needs `?token=` (from checkout), `?phone=` (phone used on the order) or the signed-in owner.
- `GET /api/track/:orderNumber/map` — `{ restaurant, destination, route }` for the delivery route map (all three can be `null`). Home-delivery orders only. Needs `?token=` or the signed-in owner; **a phone number is not enough**, because this reveals where the customer lives.
- `GET /api/categories`
- `GET /api/menu?category=<key>&sort=popular|name|time|offer|price`
- `GET /api/menu/:id`
- `GET /api/banner` and `GET /api/special` — public video URLs and category-specific featured menu references.
- `GET /api/music` — `{ index, menu }`, each `null` or `{ url, name, enabled }`; read by `music.js` on the public pages.
- `POST /api/orders` — rate-limited (20/15min/IP). Requires `payment_method: 'moyasar'`, re-checks every item's price server-side (never trusts client prices), computes subtotal/delivery fee/total, and creates an order with `payment_status='pending'`. Returns the order details and Moyasar payment-form configuration values; requires both Moyasar keys.
- `POST /api/orders/payment/confirm` — `{ payment_id, order_token }`. Retrieves the payment from Moyasar using the secret key and only confirms the order if the payment is paid, the private order token matches, and the amount, currency, and random payment reference match.
- `POST /api/orders/payment/webhook` — requires Moyasar's `secret_token` to match `MOYASAR_WEBHOOK_SECRET` (also accepts the legacy `Authorization: Bearer ...` form). Logs and acknowledges webhook-verification codes; re-fetches payment events with the server-side secret key before synchronizing order status.
- `GET /api/admin/delivery-settings`, `PUT /api/admin/delivery-settings` — read and save the delivery-fee switch and amount. Admin authentication required.
- **Keep `order_token` client-side** — it's the only way to look this order up again without an account.
- `GET /api/orders/:id?token=<order_token>` — order + line items. Requires the matching `order_token`, or a signed-in request from the order's own `user_id`, or an admin. Otherwise `403`. (Ids are small sequential integers, so without this check anyone could just walk them and read other customers' names/phones/addresses.)

**Auth** (`/api/auth`, login/register/reset-request rate-limited at 20/15min/IP)
- `POST /register`, `POST /login`
- `GET /me`, `PATCH /me` — Bearer token required
- `GET /orders` — signed-in user's own order history
- `POST /request-password-reset` — `{ email }`, always returns `{ ok:true }` (doesn't reveal whether the email is registered)
- `POST /reset-password` — `{ access_token, new_password }`, called by `reset-password.html`

**Cart** (`/api/cart`, Bearer token required — guests use localStorage client-side instead)
- `GET /cart`
- `POST /cart` — `{ menu_item_id, quantity }`, upserts (quantity ≤ 0 deletes the line)
- `DELETE /cart/:menuItemId`
- `POST /cart/merge` — `{ items:[{menu_item_id, quantity}] }`, called once right after login to fold a guest's cart into their account (adds on top of anything already saved, doesn't overwrite)

**Admin** (`/api/admin`, Bearer token from an account with `profiles.is_admin = true`)
- `GET /categories`, `POST /categories`, `PATCH /categories/:id`, `DELETE /categories/:id`
- `GET /menu`, `POST /menu`, `PATCH /menu/:id`, `DELETE /menu/:id` — items accept optional `bg_image_url` / `food_png_url` (http/https links; empty clears them)
- `POST /images` — text/plain image data URL; uploads through Imgbb and returns `{ url }`
- `GET /special`, `POST /banner`, `POST /banner/reset`, `POST /special/:categoryKey` — manage the homepage hero and per-category video/five menu references.
- `POST /music/:page` (multipart field `audio`), `PATCH /music/:page` (`{ enabled }`), `DELETE /music/:page` — background music for `index` or `menu`.
- `GET /geocode?q=<text>` — place search for the pin picker in Admin → Contact. `{ results: [{ label, lat, lng }] }`
- `PUT /contact` — also takes `lat` and `lng` (the restaurant pin; both or neither)
- `GET /orders?status=<confirmed|out_for_delivery|completed|cancelled>` — omit `status` for all orders
- `GET /orders/:id`
- `PATCH /orders/:id/status` — `{ status }`

## Delivery route map (21/10/2026)
Default maps, no API keys: Leaflet (served from `/vendor/leaflet`), OpenStreetMap tiles, OpenStreetMap address search (Nominatim) and OSRM for the road route. The checkout can use Google Maps instead when `GOOGLE_MAP_API` is configured.

- **Admin → Contact → Restaurant location.** Search for the place or click the map, then drag the pin to the exact spot (or type the latitude/longitude, or use "Use my current location" while standing at the restaurant). Press **Save contact details**. The pin is stored in the `contact` row of `site_settings` as `lat` / `lng`. If the Map link is left empty, saving fills it with a Google Maps link to the pin so the customers' location button keeps working.
- **Tracking page (`/track`).** For home-delivery orders it shows the road route from the restaurant pin to the delivery address, with the distance and the normal driving time. This is a fixed picture of the route, **not live driver tracking**. It only appears when the page is opened from the order's own link (or a signed-in account), and not after a phone-number lookup, and only once the restaurant pin exists.
- **How the delivery point is found.** The delivery address is free text typed at checkout, so the server looks it up the first time the order is tracked (long addresses are retried without their first parts, e.g. the apartment) and saves the result in `orders.delivery_lat` / `delivery_lng`. Run `db/01_tables.sql` again once to add those two columns; until then the lookup still works but is only remembered in server memory. Because it comes from text, the dot can be off by some distance, and the page says so. Orders placed with the checkout pin (see "Delivery zone and checkout pin" below) already carry an exact spot, which the tracking page uses instead of guessing.
- **Limits of the free services.** OpenStreetMap's address search allows 1 request per second (the server spaces its calls) and OpenStreetMap's tile server and the OSRM demo server are shared, best-effort services meant for light use. Routes are cached for 6 hours and a failed address lookup is not retried for 10 minutes. If traffic grows, set `MAP_TILE_URL` and `ROUTING_URL`.

## Cart boxes and checkout (14/11/2026, client "MENU_2_POINTS_CHANGE")

- **Cart:** the pick-up/delivery toggle is now two big outlined boxes: **Home Delivery** (left, selected when the page opens) and **Pick Up** (right). The customer's choice is kept while the page stays open.
- **Edit the box texts:** Admin -> **Cart boxes**. Pick a language (English / Arabic / Urdu / Chinese), type the title and three lines of each box, and watch the live preview. The outline colour is there too. An empty field uses the built-in text. Stored in `site_settings` key `cart_boxes` (no SQL to run), served in `GET /api/config` as `cartBoxes`, saved with `GET/PUT /api/admin/cart-boxes`.
- **Checkout is two steps:** step 1 "Your order" (items, total, name, mobile, Next), step 2 a big map page (delivery pin + GPS + search + address, or the branch map for Pick Up) with the totals and the pay button; the back arrow goes from the map to step 1. The basket text is 17px and the whole basket scrolls as one page.
- **Delete a meal** on checkout step 1 (trash icon per row); removing the last one returns to the basket. **Maps** (delivery and branch) offer Google Maps (when `GOOGLE_MAP_API` is configured) and satellite. If Google Maps is unavailable, the map switches back to the OpenStreetMap street-map fallback.
- **Checkout (details):** the lines "Red House Trading", "Request type" and "Customer contact information" are removed; the map comes right after name and mobile number. For **Pick Up** the map shows the branch pin from Admin -> Contact (without a pin only the address is shown). "By continuing you agree to..." now appears on the card-payment step, as plain text.

## Customers, WhatsApp opt-in, promo codes, opening hours, kitchen ticket (18/11/2026)

**One-time SQL:** run `db/07_customers_promos.sql` in the Supabase SQL Editor (safe to re-run). It adds `whatsapp_optin`, `promo_code` and `discount` to `orders`. Until it is run the site keeps working: orders are saved without those three columns (the charged total still includes the discount) and Admin -> Customers shows a note.

- **Customers (Admin -> Customers):** built from **paid** orders only, one row per mobile number (`0501234567`, `+966 50 123 4567` and `00966501234567` are the same person). Shows name, mobile, WhatsApp opt-in, number of orders, total spent, last order and last address. Search by name or mobile. **Export customers (CSV)** and **Export orders (CSV)** (optional From/To dates, Saudi time; also a button on the Orders tab). Files are UTF-8 with a BOM so Excel shows Arabic/Urdu/Chinese correctly, and cells that start with `= + - @` are neutralised against spreadsheet formula injection. Endpoints: `GET /api/admin/customers`, `GET /api/admin/export/customers.csv`, `GET /api/admin/export/orders.csv?from=&to=` (admin login required).
- **WhatsApp opt-in:** checked-by-default checkbox at checkout step 1 ("Send me menu updates & offers on WhatsApp", 4 languages); customers can untick it before ordering. The selection is saved on the order as `whatsapp_optin` and shown as a badge on the order card and a column in the exports. A customer who opted in on any order stays "opted in". `privacy.html` describes the default. Sending the messages is up to the restaurant (the list is the export).
- **Promo codes (Admin -> Promo codes):** code, percent or fixed amount, minimum order, max uses (0 = unlimited), expiry date, active, and a "used" counter (paid orders). Stored in `site_settings` key `promo_codes` (no SQL). The promo box appears at checkout only while at least one code is active. The discount applies to the **food only, never the delivery fee**, always leaves at least 1 SAR to pay, and is **recomputed on the server** when the order is placed (`POST /api/promo/validate` is only for the customer's preview; a bad code at order time returns `400 PROMO_INVALID`). The order stores subtotal, discount, promo code and the discounted total, which is what Moyasar charges.
- **Opening hours (Admin -> Opening hours):** three modes: *Always taking orders* (default, nothing changes), *Follow the weekly hours*, *Closed now* (one-tap pause). Times are Saudi time (Riyadh); a closing time earlier than the opening time means after midnight; each day can be marked closed; optional message per language. When closed the menu page shows a bar, the basket's checkout button is disabled, and the server refuses orders (`403 CLOSED`) even if the page is stale. If the database can not be read the shop stays open. Stored in `site_settings` key `opening_hours`; `GET /api/open-status` and `/api/config` (`openStatus`, `promoEnabled`).
- **Kitchen ticket:** every order card has **Print ticket**: a narrow (80 mm) English ticket with order number, time, pick-up/delivery, customer, mobile, address, items with quantities, notes, totals and payment status, printed through the browser's print dialog.
- Not built (needs details from the client): tracking pixels (Meta / TikTok / Google Analytics need their IDs and a cookie banner) and the Moyasar live keys / webhook set-up (an operations task; the webhook code already exists).

## SUNMI NT311 cloud printer: bills for orders (30/11/2026)

Flow: customer pays -> Moyasar sends `payment_paid` to `/api/orders/payment/webhook` (or the customer's browser confirms) -> the server verifies the payment, marks the order paid, and **once** builds the bill and pushes it to the printer through the SUNMI Cloud Print API -> the NT311 prints it. Printing runs in the background: a printer problem can never fail a payment.

**Set up (once)**
1. Supabase SQL Editor: run `db/08_printer.sql` (the print log). Printing works without it, but Admin cannot list jobs.
2. In your SUNMI Cloud Print account, create an app (App ID + App key) and bind the printer's serial number (the SN on the label under the NT311).
3. Admin -> **Printer**: enter App ID, App key, SN. Choose *Delivery orders only* (default), *All paid orders* or *Off*, copies, and 80 mm / 58 mm paper. Save.
4. Press **Check connection** (does SUNMI accept the credentials, is the printer online?), then **Print test bill**.
5. Make sure `MOYASAR_WEBHOOK_SECRET` is set and the webhook URL shown in the Printer tab is registered in Moyasar for `payment_paid`.

`SUNMI_APP_ID`, `SUNMI_APP_KEY`, `SUNMI_PRINTER_SN` in the environment fill anything left empty in Admin. The App key is write-only: it is never sent back to the browser.

**What prints.** A bill per order: order number and DELIVERY / PICK UP in large type, time (Riyadh), customer name, mobile and address, items with quantities and line totals, subtotal, discount (with promo code), delivery fee, total, payment state and the customer's note. The delivery fee is not stored on the order, so it is worked out as `total - (subtotal - discount)`.

**Admin.** Orders tab: **Bill** (opens the printable bill) and **Kitchen printer** (prints or re-prints any order, whatever its type or status). Printer tab: setup, webhook address, connection check, test bill, and the last 30 print jobs with **Reprint** and **Check** (asks SUNMI what happened to a job).

| Endpoint (admin only) | Does |
|---|---|
| `GET/PUT /api/admin/printer` | read / save settings (App key never returned; empty key = keep) |
| `POST /api/admin/printer/check` | check credentials + online state |
| `POST /api/admin/printer/test` | print the made-up test bill |
| `POST /api/admin/printer/jobs/:id/status` | ask SUNMI about one job (the job list comes with `GET /printer`) |
| `GET /api/admin/orders/:id/bill` | bill as `{ bill, text, html }` |
| `POST /api/admin/orders/:id/print` | print an order now |

**Developer notes**
- Code: `db/sunmi-printer.js` (settings, signing, API calls, jobs), `db/bill.js` (bill + three renderings), `db/escpos.js` (ESC/POS builder). Hook: `updateOrderFromPayment` in `routes/orders.js`.
- Tests: `npm test` (mock SUNMI server + in-memory database; includes the real Moyasar webhook route printing exactly once).
- **Verify against your real account.** SUNMI's own signing page could not be fetched while building this, so the request signing (`Sunmi-Appid / Timestamp / Nonce / Sign` headers, HMAC-SHA256 of body + appid + timestamp + nonce), the field names (`sn`, `trade_no`, `content` as hex, `count`, `order_type`) and the success codes (`SUCCESS_CODES` in `db/sunmi-printer.js`) follow SUNMI's v2 open API as documented in its SDKs. The tests prove the code is consistent with that rule, not that SUNMI agrees. **Check connection** shows SUNMI's own answer, so a mismatch is visible immediately and is a one-line change in that file.
- **Arabic / Chinese text.** The bill is sent as UTF-8 text. English bills are safe; whether Arabic or Chinese customer names and addresses print correctly depends on the NT311's own character handling. The test bill has one line of each: look at it before relying on it. If Arabic comes out wrong, the fix is to send those lines as an image.
- Admin texts for the new Printer tab are English only for now (other languages fall back to English).

## Location link and checkout maps (15/11/2026)
- **Location button.** The Map link (Admin -> Contact) should be the Google Maps *Share* link (`https://maps.app.goo.gl/...`), never a screenshot, so each customer sees Google Maps in their own phone language. Language parameters (`hl`, `lang`, `language`) are now removed automatically when the link is saved, and from links saved earlier when they are read (`stripLanguageParams` in `routes/contact.js`). Other parts of the link are left alone.
- **Google Maps.** Set `GOOGLE_MAP_API` in Render to use Google Maps as the default checkout map in English and Arabic. The map selector offers Google Maps and satellite; the street map is used as a fallback if Google Maps cannot load. The key is delivered to the browser for the Maps JavaScript API; restrict it to your website's HTTP referrers in Google Cloud.

## Delivery zone and checkout pin (08/11/2026)
Home delivery is only accepted inside a delivery zone, and the customer proves where they are with a map pin. The delivery-zone check is built in; checkout map tiles use OpenStreetMap by default or Google Maps when configured.

- **Checkout.** Choosing Home delivery shows a map with the zone outlined. The browser asks for the customer's location as soon as this page opens (once; if they refuse, or it fails, nothing keeps asking). They can also tap **Use my current location for delivery**, or tap/drag the pin. There is no street search and no required address box any more. The **pay button stays locked until the pin is inside the zone**. Outside the zone a red message appears with a one-tap **Switch to pick-up** button. If GPS is denied the customer gets a clear message and taps the map instead. The text box under the map is now an **optional note** (building / villa, apartment, floor, landmark). All texts exist in en / ar / ur / zh. (If the delivery area is switched off in Admin there is no map pin, and the box goes back to being the required delivery address.)
- **The server is the lock.** `POST /api/orders` requires `delivery_lat` and `delivery_lng` for home delivery and refuses anything outside the zone *before* an order row or payment exists: `400 LOCATION_REQUIRED`, `422 OUT_OF_ZONE`, or `503 ZONE_UNAVAILABLE` if the zone file is broken (it fails closed). The browser check is only instant feedback from the same polygon (served in `GET /api/config` as `deliveryZone`).
- **The zone is switched in Admin, not in environment variables.** The starting area is stored in `db/delivery-zone.json` as real latitude/longitude corners (GeoJSON, `[longitude, latitude]`), so it stays put wherever the restaurant pin is. The on/off switch is **Admin → Delivery settings → "Only deliver inside the delivery area"** (**off by default**: switch it on once you have checked the outline on the Admin → Delivery map). Rules: switched on = customers must drop a pin inside the area; switched off = delivery is accepted from anywhere. (An older metres-from-the-restaurant file, `"anchor": "restaurant"`, is still understood; that kind follows the pin, and while the switch is on but no pin is saved it is not restricted until the pin is saved.) Changes apply to the next order.
- **The outline is edited in Admin (10/11/2026).** **Admin → Delivery** has a map of the delivery area with the restaurant pin (blue dot). Drag the numbered corners, click a **+** on an edge to add a corner, right-click (long-press on a phone) a corner to remove it, edit or add rows in the coordinates table, or paste one `latitude, longitude` pair per line. **Test a location** shows whether a clicked spot is inside or outside. **Save delivery area** stores the corners as real latitude/longitude in `site_settings` under the key `delivery_zone` (no SQL to run), so moving the restaurant pin no longer moves the area, and it applies to the next order. It is one polygon with 3 to 100 corners; the server rejects crossing lines, repeated corners and areas wider than 100 km. **Reset to original shape** deletes the saved boundary and goes back to `db/delivery-zone.json`. Until a boundary is saved, the starting shape from that file is used and shown in the editor as editable corners (it no longer needs the restaurant pin). API: `GET / PUT / DELETE /api/admin/delivery-zone`.
- **The shape is traced from the client's screenshot (corrected 11/11/2026).** Six corners: Al Hamra Corniche (north-west), Palestine Rd / Al Andalus Rd at Chili's (north-east), a bend in Al Andalus Rd beside Chinese Bistro, Al Andalus Rd (south-east), and two along the southern edge. The first trace assumed the screenshot was at Google zoom 16; checking it against the real positions of Chili's, InterContinental Jeddah and Nafoura (which agree to about 5 m) showed it was zoom 17, so the old outline was twice too wide and ran far into the sea. The corners are now placed from those landmarks and are good to roughly 10–25 m, but the file still carries `"approximate": true`: compare the outline with the client's drawing in **Admin → Delivery**, adjust corners there if needed and click **Save delivery area** (that stores them in the database and replaces the file's shape). If a boundary was already saved from the old outline, click **Reset to original shape** to load this corrected one. A plain GeoJSON file from https://geojson.io is also accepted.
- **Cart note.** When Home delivery is chosen, the cart shows a short note (en / ar / ur / zh) that delivery covers the Al-Hamra'a area only, and that the exact area appears on the map at checkout.
- **Street name from the pin.** `GET /api/reverse-geocode?lat=<n>&lng=<n>` (public) returns `{ street }`, a short English street / area name such as "Al Mansourah St, Al Balad, Jeddah" (empty if the pin is outside the zone or nothing is found). The checkout asks for it a moment after the pin settles and puts it into the delivery address after the customer's optional note, so the bill, WhatsApp message and Admin → Orders show something readable. It is cached by position for a day, limited to 20 lookups a minute per visitor, and shares the one-request-per-second queue in `db/geo.js`. If it cannot be found the server saves `Map pin: <lat>, <lng>` instead, so an order is never blocked by it.
- **Address search (no longer used by the checkout).** `GET /api/geocode?q=<text>&lang=en|ar|ur|zh` (public) still exists: Saudi Arabia only, biased to the zone, each result flagged `inside` true/false, cached for five minutes, limited to 15 searches a minute per visitor.
- **What staff see.** The confirmed pin is saved in `orders.delivery_lat` / `delivery_lng` (run `db/01_tables.sql` once if the columns are missing; until then orders still work and are only checked, not stored). Admin → Orders shows an **Open customer pin in Maps** link, and the WhatsApp order message includes a Maps link to the pin.
- **Caveat.** The street name comes from OpenStreetMap data, which can be thin for individual buildings. That is why the pin is the real address and the street name is only a helper for staff.

## Admin dashboard
`frontend/admin.html`, served at `/admin`. Staff sign in with their normal email/password
(must have `is_admin = true` — see section 1). The dashboard manages orders, categories,
and menu items; category and item names/descriptions support English, Arabic, Urdu, and
Chinese. Menu image uploads are stored in the Supabase `videos` bucket (`menu/`); `IMGBB_API_KEY` is an optional backup. Category deletion is
blocked while it contains menu items, and menu item deletion keeps existing order snapshots.

## Order + WhatsApp flow (as built)
1. Customer browses the live menu (fetched from Supabase via `/api/categories` + `/api/menu`) → taps an item → item detail modal.
2. Basket tab / cart icon opens the cart overlay → **Pickup** (free) or **Home delivery** (+`DELIVERY_FEE`, from `/api/config`). Cart is saved to Supabase (`cart_items`) if signed in, or to `localStorage` as a guest — logging in merges a guest cart into the account automatically.
3. "Complete your order now" → checkout form (name, phone, address if delivery).
4. Continue to secure payment → `POST /api/orders` creates an unpaid order using server-verified prices, then Moyasar's JavaScript form collects the card details directly in the browser. The server verifies the returned payment ID against Moyasar and the order's private token before marking the order paid.
5. After successful verification, the customer sees the order confirmation and can open the WhatsApp message (`https://wa.me/<WHATSAPP_NUMBER>?text=...`) for the branch.
6. The confirmation shows the order number and a **Track my order** button (`/track`). The tracking link is also in the WhatsApp message, and the order is remembered on the device.
7. Staff move the order through its stages from `/admin`.

Order statuses: `confirmed` (shown as "Confirmed & preparing", the status every new order starts with) `→ out_for_delivery` (delivery orders only) `→ completed`, or `cancelled` at any point. Run `db/05_order_status_simplify.sql` once to convert old pending / preparing / ready orders. Labels for all four languages live in `frontend/order-status.js`.

WhatsApp numbers (Admin → Contact) must be in international format (`+` and the country code, any country). Local numbers starting with `0` are rejected, because without a country code WhatsApp can not open the chat.

## Security notes
- **Rate limiting**: login, register, password-reset-request, order creation, and payment verification are limited per-IP via `express-rate-limit`.
- **CORS**: locked to `ALLOWED_ORIGINS` (see section 3) instead of wide open.
- **`helmet`** is enabled for standard security headers (CSP is left off since the frontend is single-file with inline `<script>`/`<style>` — worth tightening if you split those out later).
- **RLS** is enabled on `profiles`, `orders`, `order_items`, and `cart_items` (see `db/02_relations.sql`). The server always uses the `service_role` key, which bypasses RLS entirely — these policies are defense-in-depth for if anything ever queries Supabase directly with the anon key.

## Next up
- Translated (ar/ur/zh) menu item descriptions — only English descriptions exist today.
- Real-time order updates in `/admin` (currently polls every 25s) via Supabase Realtime.
